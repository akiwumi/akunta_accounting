// Applies verified Stripe webhook events to the Subscription row.
//
// - Idempotent: every event id is recorded in StripeWebhookEvent in the same
//   transaction as its effect, so a redelivery does nothing and a failed
//   attempt leaves no record and is applied when Stripe retries.
// - Order-safe: Stripe does not promise delivery order. Subscription events
//   carry the whole subscription, and one older than the newest applied is
//   skipped. Invoice events only nudge the status and never move it back.
// - Never trusts a business id it cannot tie to our own records: the
//   businessId in metadata was written by our checkout route, and the
//   customer id is matched against the stored one.

import type { Prisma, Subscription } from "@prisma/client";
import type Stripe from "stripe";

import { prisma } from "@/lib/db";
import { legacyPriceIds, priceIdFor } from "@/lib/billing/stripe";

type Tx = Prisma.TransactionClient;

export type WebhookOutcome = {
  duplicate: boolean;
  /** The business the event changed, or null when it was ignored. */
  businessId: string | null;
  note?: string;
};

export const HANDLED_EVENT_TYPES = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.trial_will_end",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed"
] as const;

const LIVE_STATUSES = new Set(["trialing", "active", "past_due"]);
const ENDED_STATUSES = new Set(["canceled", "incomplete_expired"]);

const idOf = (value: string | { id: string } | null | undefined) =>
  value == null ? null : typeof value === "string" ? value : value.id;

const toDate = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

export const processStripeEvent = async (event: Stripe.Event): Promise<WebhookOutcome> => {
  return prisma.$transaction(async (tx) => {
    // ON CONFLICT DO NOTHING: a concurrent delivery of the same event waits
    // for this transaction and then inserts nothing.
    const { count } = await tx.stripeWebhookEvent.createMany({
      data: [{ id: event.id, type: event.type }],
      skipDuplicates: true
    });
    if (count === 0) return { duplicate: true, businessId: null };

    const outcome = await applyEvent(tx, event);
    if (outcome.businessId) {
      await tx.stripeWebhookEvent.update({ where: { id: event.id }, data: { businessId: outcome.businessId } });
    }
    return { duplicate: false, ...outcome };
  });
};

const applyEvent = async (tx: Tx, event: Stripe.Event): Promise<Omit<WebhookOutcome, "duplicate">> => {
  const at = new Date(event.created * 1000);
  switch (event.type) {
    case "checkout.session.completed":
      return applyCheckoutCompleted(tx, event.data.object);
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.trial_will_end":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      return applySubscription(tx, event.data.object, { at, deleted: false, isCreated: event.type.endsWith(".created") });
    case "customer.subscription.deleted":
      return applySubscription(tx, event.data.object, { at, deleted: true, isCreated: false });
    case "invoice.paid":
      return applyInvoice(tx, event.data.object, at, "paid");
    case "invoice.payment_failed":
      return applyInvoice(tx, event.data.object, at, "failed");
    default:
      return { businessId: null, note: "ignored event type" };
  }
};

// ─── Checkout ─────────────────────────────────────────────────────────────────

const applyCheckoutCompleted = async (tx: Tx, session: Stripe.Checkout.Session) => {
  if (session.mode !== "subscription") return { businessId: null, note: "not a subscription checkout" };
  const businessId = session.metadata?.businessId ?? session.client_reference_id ?? null;
  const customerId = idOf(session.customer);
  const subscriptionId = idOf(session.subscription);
  if (!businessId || !customerId) return { businessId: null, note: "no business on session" };

  const business = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
  if (!business) return { businessId: null, note: "unknown business" };

  const row = await tx.subscription.findUnique({ where: { businessId } });
  if (row?.stripeCustomerId && row.stripeCustomerId !== customerId) {
    return { businessId: null, note: "customer does not match the business" };
  }

  // Only link the ids. Status, period and trial come from the subscription
  // events, which carry the real values (a checkout with a trial is not "active").
  const keepExistingSubscription = row?.stripeSubscriptionId && LIVE_STATUSES.has(row.status);
  await tx.subscription.upsert({
    where: { businessId },
    create: { businessId, stripeCustomerId: customerId, stripeSubscriptionId: subscriptionId, plan: "akunta", status: "incomplete" },
    update: {
      stripeCustomerId: customerId,
      ...(keepExistingSubscription || !subscriptionId ? {} : { stripeSubscriptionId: subscriptionId, plan: "akunta" })
    }
  });
  return { businessId };
};

// ─── Subscription ─────────────────────────────────────────────────────────────

export const planForPrice = (priceId: string | null): "akunta" | null => {
  if (!priceId) return null;
  const known = [priceIdFor("month"), priceIdFor("year"), ...legacyPriceIds()].filter(Boolean);
  // Akunta sells one product. An unknown price is still Akunta, but worth a log line.
  if (!known.includes(priceId)) console.warn(`[billing] subscription uses an unknown price ${priceId}`);
  return "akunta";
};

const findRowForSubscription = async (tx: Tx, sub: Stripe.Subscription): Promise<Subscription | null> => {
  const bySub = await tx.subscription.findUnique({ where: { stripeSubscriptionId: sub.id } });
  if (bySub) return bySub;
  const customerId = idOf(sub.customer);
  if (customerId) {
    const byCustomer = await tx.subscription.findUnique({ where: { stripeCustomerId: customerId } });
    if (byCustomer) return byCustomer;
  }
  const businessId = sub.metadata?.businessId;
  if (businessId) return tx.subscription.findUnique({ where: { businessId } });
  return null;
};

export const applySubscription = async (
  tx: Tx,
  sub: Stripe.Subscription,
  options: { at: Date | null; deleted: boolean; isCreated: boolean }
): Promise<Omit<WebhookOutcome, "duplicate">> => {
  const customerId = idOf(sub.customer);
  const row = await findRowForSubscription(tx, sub);
  const businessId = row?.businessId ?? sub.metadata?.businessId ?? null;
  if (!businessId) return { businessId: null, note: "subscription is not tied to a business" };

  if (!row) {
    const business = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
    if (!business) return { businessId: null, note: "unknown business" };
  } else if (row.stripeCustomerId && customerId && row.stripeCustomerId !== customerId) {
    return { businessId: null, note: "customer does not match the business" };
  }

  const sameSubscription = !row?.stripeSubscriptionId || row.stripeSubscriptionId === sub.id;
  if (!sameSubscription) {
    // An older subscription of the same business ending must not end the current one.
    if (options.deleted || ENDED_STATUSES.has(sub.status)) {
      return { businessId: null, note: "event for a replaced subscription" };
    }
    if (row && LIVE_STATUSES.has(row.status)) {
      console.warn(`[billing] business ${businessId} has more than one live subscription (${row.stripeSubscriptionId}, ${sub.id})`);
    }
  } else if (options.at && row?.lastStripeEventAt) {
    if (options.at < row.lastStripeEventAt) return { businessId: null, note: "older than the state already applied" };
    // Same second: a "created" snapshot is never newer than an "updated" one.
    if (options.isCreated && options.at.getTime() === row.lastStripeEventAt.getTime()) {
      return { businessId: null, note: "created event after a newer update" };
    }
  }

  const item = sub.items?.data?.[0];
  const priceId = item?.price?.id ?? null;
  const interval = item?.price?.recurring?.interval;
  const periodStart = toDate(item?.current_period_start);
  const periodEnd = toDate(item?.current_period_end);
  const status = options.deleted ? "canceled" : sub.status;
  // The portal can schedule a cancellation with cancel_at instead of the flag.
  const scheduledEnd = !options.deleted && (sub.cancel_at_period_end || sub.cancel_at) ? toDate(sub.cancel_at) ?? periodEnd : null;

  const data = {
    stripeCustomerId: customerId,
    stripeSubscriptionId: sub.id,
    stripePriceId: priceId,
    plan: planForPrice(priceId) ?? "akunta",
    status,
    billingInterval: interval === "month" || interval === "year" ? interval : null,
    currentPeriodStart: periodStart,
    currentPeriodEnd: options.deleted ? toDate(sub.ended_at) ?? periodEnd : scheduledEnd ?? periodEnd,
    cancelAtPeriodEnd: !options.deleted && Boolean(sub.cancel_at_period_end || sub.cancel_at),
    trialEndsAt: toDate(sub.trial_end),
    ...(status === "active" || status === "trialing" ? { paymentFailedAt: null } : {}),
    ...(options.at ? { lastStripeEventAt: options.at } : {})
  };

  await tx.subscription.upsert({ where: { businessId }, create: { businessId, ...data }, update: data });
  return { businessId };
};

// ─── Invoices ─────────────────────────────────────────────────────────────────

const subscriptionIdOfInvoice = (invoice: Stripe.Invoice) =>
  idOf(invoice.parent?.subscription_details?.subscription ?? null);

const applyInvoice = async (tx: Tx, invoice: Stripe.Invoice, at: Date, kind: "paid" | "failed") => {
  const subscriptionId = subscriptionIdOfInvoice(invoice);
  if (!subscriptionId) return { businessId: null, note: "not a subscription invoice" };
  const row = await tx.subscription.findUnique({ where: { stripeSubscriptionId: subscriptionId } });
  if (!row) return { businessId: null, note: "unknown subscription" };
  // A subscription snapshot newer than this invoice already has the right status.
  if (row.lastStripeEventAt && at < row.lastStripeEventAt) return { businessId: null, note: "older than the state already applied" };

  if (kind === "paid") {
    if (row.status !== "past_due" && row.status !== "unpaid" && !row.paymentFailedAt) return { businessId: row.businessId };
    await tx.subscription.update({
      where: { id: row.id },
      data: { paymentFailedAt: null, ...(row.status === "past_due" || row.status === "unpaid" ? { status: "active" } : {}) }
    });
    return { businessId: row.businessId };
  }

  await tx.subscription.update({
    where: { id: row.id },
    data: {
      paymentFailedAt: at,
      // Never revives an ended subscription. Stripe sends the final status in
      // customer.subscription.updated as well.
      ...(row.status === "active" || row.status === "trialing" ? { status: "past_due" } : {})
    }
  });
  return { businessId: row.businessId };
};
