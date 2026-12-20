/**
 * Tests for billing: plan state, plan checks, usage, moms on Akunta's own
 * invoices and the Stripe webhook.
 *
 * Webhook events are built here and signed with the test secret, so nothing
 * reaches Stripe. The database tests run against a real PostgreSQL database
 * built from prisma/migrations (see scripts/test.sh).
 *
 * Safety: refuses to run unless the database name ends in "_test".
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import Stripe from "stripe";

import { POST as checkoutPost } from "@/app/api/billing/checkout/route";
import { GET as subscriptionGet } from "@/app/api/billing/subscription/route";
import { POST as webhookPost } from "@/app/api/billing/webhook/route";
import { runWithRequestInfo } from "@/lib/auth/requestInfo";
import { createSession } from "@/lib/auth/session";
import { estimateNextCharge, summariseInvoice } from "@/lib/billing/overview";
import {
  assertWithinPlan,
  bannerFor,
  deriveBillingStatus,
  getBillingStatus,
  getPlanUsage,
  PlanLimitError,
  planErrorResponse,
  priceWithVat,
  stockholmMonthStart
} from "@/lib/billing/plans";
import { processStripeEvent } from "@/lib/billing/webhook";
import { prisma } from "@/lib/db";

const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.endsWith("_test")) {
  throw new Error(`Refusing to run billing tests against "${dbName}". Use a database whose name ends in _test.`);
}

// No test may reach Stripe: without a key the client is never created.
for (const key of ["STRIPE_SECRET_KEY", "STRIPE_PRICE_MONTHLY", "STRIPE_PRICE_ANNUAL", "BILLING_ENFORCE"]) {
  delete process.env[key];
}
const WEBHOOK_SECRET = "whsec_test_billing_only";
process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.STRIPE_PRICE_MONTHLY = "price_month_test";
process.env.STRIPE_PRICE_ANNUAL = "price_year_test";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-11-15T12:00:00.000Z");
const sec = (date: Date) => Math.floor(date.getTime() / 1000);

let seq = 0;
const unique = (label: string) => `${label}-${Date.now()}-${(seq += 1)}`;

const makeBusiness = (createdAt = new Date()) =>
  prisma.business.create({
    data: { name: unique("Billing AB"), fiscalYearStart: new Date("2026-01-01T00:00:00.000Z"), createdAt }
  });

const createdIds: string[] = [];
before(async () => {
  await prisma.$connect();
});
after(async () => {
  await prisma.business.deleteMany({ where: { id: { in: createdIds } } });
  await prisma.$disconnect();
});
const business = async (createdAt?: Date) => {
  const b = await makeBusiness(createdAt);
  createdIds.push(b.id);
  return b;
};

// ─── Building Stripe objects ──────────────────────────────────────────────────

type SubInput = {
  id: string;
  customer: string;
  businessId?: string;
  status: Stripe.Subscription.Status;
  price?: string;
  interval?: "month" | "year";
  periodStart?: Date;
  periodEnd?: Date;
  trialEnd?: Date | null;
  cancelAtPeriodEnd?: boolean;
  cancelAt?: Date | null;
  endedAt?: Date | null;
};

const subscriptionObject = (input: SubInput) =>
  ({
    id: input.id,
    object: "subscription",
    customer: input.customer,
    status: input.status,
    metadata: input.businessId ? { businessId: input.businessId, plan: "akunta" } : {},
    cancel_at_period_end: input.cancelAtPeriodEnd ?? false,
    cancel_at: input.cancelAt ? sec(input.cancelAt) : null,
    ended_at: input.endedAt ? sec(input.endedAt) : null,
    trial_end: input.trialEnd ? sec(input.trialEnd) : null,
    items: {
      object: "list",
      data: [
        {
          id: `si_${input.id}`,
          price: { id: input.price ?? "price_month_test", recurring: { interval: input.interval ?? "month" } },
          current_period_start: sec(input.periodStart ?? NOW),
          current_period_end: sec(input.periodEnd ?? new Date(NOW.getTime() + 30 * DAY))
        }
      ]
    }
  }) as unknown as Stripe.Subscription;

const event = (type: string, object: unknown, created: Date, id = unique("evt")) =>
  ({ id, object: "event", type, created: sec(created), data: { object }, livemode: false }) as unknown as Stripe.Event;

const invoiceObject = (subscription: string, customer: string, extra: Record<string, unknown> = {}) =>
  ({
    id: unique("in"),
    object: "invoice",
    customer,
    parent: { type: "subscription_details", subscription_details: { subscription, metadata: {} } },
    ...extra
  }) as unknown as Stripe.Invoice;

const rowFor = (businessId: string) => prisma.subscription.findUniqueOrThrow({ where: { businessId } });

// ─── Plan state (pure) ────────────────────────────────────────────────────────

test("without a Stripe subscription the 7-day trial runs from when the business was created", () => {
  const created = new Date(NOW.getTime() - 3 * DAY);
  const inTrial = deriveBillingStatus(null, created, NOW);
  assert.equal(inTrial.state, "trial");
  assert.equal(inTrial.trialDaysLeft, 4);
  assert.equal(inTrial.canWrite, true);

  const over = deriveBillingStatus(null, new Date(NOW.getTime() - 8 * DAY), NOW);
  assert.equal(over.state, "none");
  assert.equal(over.canWrite, false);
  assert.equal(bannerFor(over), "trial_over");

  // A row with only a customer (checkout opened, never finished) is not a subscription.
  const customerOnly = deriveBillingStatus(
    {
      plan: "free",
      status: "active",
      stripeSubscriptionId: null,
      billingInterval: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      trialEndsAt: null,
      paymentFailedAt: null
    },
    new Date(NOW.getTime() - 30 * DAY),
    NOW
  );
  assert.equal(customerOnly.state, "none");
});

test("Stripe statuses map to what the owner sees, and only an ended subscription stops new work", () => {
  const base = {
    plan: "akunta",
    stripeSubscriptionId: "sub_1",
    billingInterval: "month",
    currentPeriodEnd: new Date(NOW.getTime() + 10 * DAY),
    cancelAtPeriodEnd: false,
    trialEndsAt: null,
    paymentFailedAt: null
  };
  const created = new Date(NOW.getTime() - 100 * DAY);
  const state = (over: Partial<typeof base> & { status: string }) => deriveBillingStatus({ ...base, ...over }, created, NOW);

  assert.equal(state({ status: "active" }).state, "active");
  assert.equal(state({ status: "active", cancelAtPeriodEnd: true }).state, "cancelling");
  assert.equal(state({ status: "active", cancelAtPeriodEnd: true }).canWrite, true);
  const trialing = state({ status: "trialing", trialEndsAt: new Date(NOW.getTime() + 2.5 * DAY) } as never);
  assert.equal(trialing.state, "trial");
  assert.equal(trialing.trialDaysLeft, 3);
  const pastDue = state({ status: "past_due" });
  assert.equal(pastDue.state, "past_due");
  assert.equal(pastDue.canWrite, true, "a failed payment is a grace period, not a lock-out");
  assert.equal(bannerFor(pastDue), "past_due");
  for (const status of ["canceled", "unpaid", "incomplete_expired", "paused"]) {
    assert.equal(state({ status }).state, "expired", status);
    assert.equal(state({ status }).canWrite, false, status);
  }
  // First payment still pending: back to the implicit trial, which is long over here.
  assert.equal(state({ status: "incomplete" }).state, "none");
  assert.equal(bannerFor(state({ status: "active" })), null);
});

test("prices and moms: 125 kr a month and 1 250 kr a year, plus 25% moms", () => {
  assert.deepEqual(priceWithVat(125), { exVat: 125, vat: 31.25, total: 156.25 });
  assert.deepEqual(priceWithVat(1250), { exVat: 1250, vat: 312.5, total: 1562.5 });
});

test("Akunta's invoices show moms separately, from Stripe's own figures", () => {
  const invoice = {
    id: "in_1",
    number: "AKU-0001",
    status: "paid",
    created: sec(NOW),
    status_transitions: { finalized_at: sec(NOW) },
    currency: "sek",
    total: 15625,
    total_excluding_tax: 12500,
    total_taxes: [{ amount: 3125, tax_behavior: "exclusive", type: "tax_rate_details" }],
    invoice_pdf: "https://pay.stripe.com/invoice/x/pdf",
    hosted_invoice_url: "https://invoice.stripe.com/i/x",
    lines: { data: [{ period: { start: sec(NOW), end: sec(new Date(NOW.getTime() + 30 * DAY)) } }] }
  } as unknown as Stripe.Invoice;
  const summary = summariseInvoice(invoice);
  assert.ok(summary);
  assert.equal(summary.exVat, 125);
  assert.equal(summary.vat, 31.25);
  assert.equal(summary.total, 156.25);
  assert.equal(summary.vatPercent, 25);
  assert.equal(summary.currency, "SEK");
  assert.equal(summary.pdfUrl, "https://pay.stripe.com/invoice/x/pdf");

  // Without moms set up in Stripe the page shows 0 moms, never an invented figure.
  const noTax = summariseInvoice({ ...invoice, total: 12500, total_excluding_tax: 12500, total_taxes: [] } as Stripe.Invoice);
  assert.equal(noTax?.vat, 0);
  assert.equal(noTax?.vatPercent, null);

  // Drafts are not invoices yet.
  assert.equal(summariseInvoice({ ...invoice, status: "draft" } as Stripe.Invoice), null);
});

test("the month for usage starts at midnight in Stockholm", () => {
  assert.equal(stockholmMonthStart(new Date("2026-11-15T12:00:00Z")).toISOString(), "2026-10-31T23:00:00.000Z");
  assert.equal(stockholmMonthStart(new Date("2026-07-10T12:00:00Z")).toISOString(), "2026-06-30T22:00:00.000Z");
  // 00:30 on 1 December in Stockholm is still 30 November in UTC.
  assert.equal(stockholmMonthStart(new Date("2026-11-30T23:30:00Z")).toISOString(), "2026-11-30T23:00:00.000Z");
});

// ─── Webhook route: signature ─────────────────────────────────────────────────

const signedRequest = (payload: string, secret = WEBHOOK_SECRET) =>
  new Request("http://localhost/api/billing/webhook", {
    method: "POST",
    headers: { "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload, secret }) },
    body: payload
  });

test("the webhook refuses unsigned, wrongly signed and tampered requests", async () => {
  const b = await business();
  const payload = JSON.stringify(
    event("customer.subscription.created", subscriptionObject({ id: unique("sub"), customer: unique("cus"), businessId: b.id, status: "active" }), NOW)
  );

  const unsigned = await webhookPost(new Request("http://localhost/api/billing/webhook", { method: "POST", body: payload }));
  assert.equal(unsigned.status, 400);

  const wrongSecret = await webhookPost(signedRequest(payload, "whsec_someone_else"));
  assert.equal(wrongSecret.status, 400);

  const good = signedRequest(payload);
  const tampered = new Request(good.url, {
    method: "POST",
    headers: good.headers,
    body: payload.replace('"active"', '"trialing"')
  });
  assert.equal((await webhookPost(tampered)).status, 400);

  assert.equal(await prisma.subscription.count({ where: { businessId: b.id } }), 0, "nothing was written");

  const saved = process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  try {
    assert.equal((await webhookPost(signedRequest(payload))).status, 503);
  } finally {
    process.env.STRIPE_WEBHOOK_SECRET = saved;
  }
});

test("a correctly signed event is applied once, and a redelivery changes nothing", async () => {
  const b = await business();
  const subId = unique("sub");
  const customer = unique("cus");
  const evt = event("customer.subscription.created", subscriptionObject({ id: subId, customer, businessId: b.id, status: "active", interval: "year", price: "price_year_test" }), NOW);
  const payload = JSON.stringify(evt);

  const first = await webhookPost(signedRequest(payload));
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { received: true, duplicate: false });
  const row = await rowFor(b.id);
  assert.equal(row.status, "active");
  assert.equal(row.billingInterval, "year");
  assert.equal(row.stripeSubscriptionId, subId);

  // Change the row by hand, then redeliver: an applied event is not applied again.
  await prisma.subscription.update({ where: { businessId: b.id }, data: { status: "past_due" } });
  const again = await webhookPost(signedRequest(payload));
  assert.equal(again.status, 200);
  assert.deepEqual(await again.json(), { received: true, duplicate: true });
  assert.equal((await rowFor(b.id)).status, "past_due");

  const logged = await prisma.stripeWebhookEvent.findUniqueOrThrow({ where: { id: evt.id } });
  assert.equal(logged.businessId, b.id);
});

test("two deliveries of the same event at the same moment apply it once", async () => {
  const b = await business();
  const evt = event("customer.subscription.created", subscriptionObject({ id: unique("sub"), customer: unique("cus"), businessId: b.id, status: "trialing", trialEnd: new Date(NOW.getTime() + 5 * DAY) }), NOW);
  const results = await Promise.all([processStripeEvent(evt), processStripeEvent(evt)]);
  assert.deepEqual(results.map((r) => r.duplicate).sort(), [false, true]);
  assert.equal(await prisma.stripeWebhookEvent.count({ where: { id: evt.id } }), 1);
});

// ─── Webhook: subscription lifecycle ──────────────────────────────────────────

test("checkout links the ids but leaves the status to the subscription events", async () => {
  const b = await business(new Date(NOW.getTime() - 2 * DAY));
  const subId = unique("sub");
  const customer = unique("cus");
  await processStripeEvent(
    event(
      "checkout.session.completed",
      { id: unique("cs"), object: "checkout.session", mode: "subscription", customer, subscription: subId, metadata: { businessId: b.id }, client_reference_id: b.id },
      NOW
    )
  );
  let row = await rowFor(b.id);
  assert.equal(row.stripeCustomerId, customer);
  assert.equal(row.stripeSubscriptionId, subId);
  assert.notEqual(row.status, "active", "a checkout with a trial is not an active subscription");

  const trialEnd = new Date(NOW.getTime() + 5 * DAY);
  await processStripeEvent(event("customer.subscription.created", subscriptionObject({ id: subId, customer, businessId: b.id, status: "trialing", trialEnd }), new Date(NOW.getTime() + 1000)));
  row = await rowFor(b.id);
  assert.equal(row.status, "trialing");
  assert.equal(row.trialEndsAt?.toISOString(), new Date(sec(trialEnd) * 1000).toISOString());
  assert.equal((await getBillingStatus(b.id, NOW)).state, "trial");
});

test("a checkout for a business whose stored customer differs is ignored", async () => {
  const b = await business();
  await prisma.subscription.create({ data: { businessId: b.id, stripeCustomerId: unique("cus_real") } });
  const outcome = await processStripeEvent(
    event(
      "checkout.session.completed",
      { id: unique("cs"), object: "checkout.session", mode: "subscription", customer: unique("cus_other"), subscription: unique("sub"), metadata: { businessId: b.id } },
      NOW
    )
  );
  assert.equal(outcome.businessId, null);
  assert.equal((await rowFor(b.id)).stripeSubscriptionId, null);
});

test("trial end, failed payment, recovery, cancellation at period end and deletion", async () => {
  const b = await business(new Date(NOW.getTime() - 20 * DAY));
  const subId = unique("sub");
  const customer = unique("cus");
  const t = (minutes: number) => new Date(NOW.getTime() + minutes * 60 * 1000);
  const periodEnd = new Date(NOW.getTime() + 30 * DAY);

  await processStripeEvent(event("customer.subscription.created", subscriptionObject({ id: subId, customer, businessId: b.id, status: "trialing", trialEnd: t(60) }), t(0)));

  // Three days before the trial ends Stripe says so. The trial end date is refreshed.
  const newTrialEnd = t(120);
  await processStripeEvent(event("customer.subscription.trial_will_end", subscriptionObject({ id: subId, customer, businessId: b.id, status: "trialing", trialEnd: newTrialEnd }), t(1)));
  assert.equal((await rowFor(b.id)).trialEndsAt?.getTime(), sec(newTrialEnd) * 1000);

  // Trial ends, the first charge fails.
  await processStripeEvent(event("invoice.payment_failed", invoiceObject(subId, customer), t(2)));
  let row = await rowFor(b.id);
  assert.equal(row.status, "past_due");
  assert.ok(row.paymentFailedAt);
  assert.equal((await getBillingStatus(b.id, NOW)).canWrite, true);

  // The card is updated and the invoice is paid.
  await processStripeEvent(event("invoice.paid", invoiceObject(subId, customer), t(3)));
  row = await rowFor(b.id);
  assert.equal(row.status, "active");
  assert.equal(row.paymentFailedAt, null);

  await processStripeEvent(event("customer.subscription.updated", subscriptionObject({ id: subId, customer, businessId: b.id, status: "active", periodEnd }), t(4)));

  // Cancelled in the portal: active until the period ends.
  await processStripeEvent(event("customer.subscription.updated", subscriptionObject({ id: subId, customer, businessId: b.id, status: "active", periodEnd, cancelAtPeriodEnd: true }), t(5)));
  row = await rowFor(b.id);
  assert.equal(row.cancelAtPeriodEnd, true);
  assert.equal(row.currentPeriodEnd?.getTime(), sec(periodEnd) * 1000, "the period end, not the cancel date, is the period end");
  assert.equal((await getBillingStatus(b.id, NOW)).state, "cancelling");

  // The portal's newer style: cancel_at set, flag false.
  const cancelAt = new Date(NOW.getTime() + 20 * DAY);
  await processStripeEvent(event("customer.subscription.updated", subscriptionObject({ id: subId, customer, businessId: b.id, status: "active", periodEnd, cancelAt }), t(6)));
  row = await rowFor(b.id);
  assert.equal(row.cancelAtPeriodEnd, true);
  assert.equal(row.currentPeriodEnd?.getTime(), sec(cancelAt) * 1000);

  // The period ends.
  await processStripeEvent(event("customer.subscription.deleted", subscriptionObject({ id: subId, customer, businessId: b.id, status: "canceled", endedAt: cancelAt }), t(7)));
  row = await rowFor(b.id);
  assert.equal(row.status, "canceled");
  assert.equal(row.cancelAtPeriodEnd, false);
  const status = await getBillingStatus(b.id, NOW);
  assert.equal(status.state, "expired");
  assert.equal(status.canWrite, false);
  assert.equal(bannerFor(status), "expired");
});

test("events that arrive out of order never move the state backwards", async () => {
  const b = await business();
  const subId = unique("sub");
  const customer = unique("cus");
  const t = (s: number) => new Date(NOW.getTime() + s * 1000);

  await processStripeEvent(event("customer.subscription.updated", subscriptionObject({ id: subId, customer, businessId: b.id, status: "active" }), t(10)));
  // The older "trialing" snapshot arrives late.
  const late = await processStripeEvent(event("customer.subscription.created", subscriptionObject({ id: subId, customer, businessId: b.id, status: "trialing", trialEnd: t(100) }), t(5)));
  assert.equal(late.businessId, null);
  assert.equal((await rowFor(b.id)).status, "active");

  // A "created" in the same second as an applied update is the older of the two.
  const sameSecond = await processStripeEvent(event("customer.subscription.created", subscriptionObject({ id: subId, customer, businessId: b.id, status: "trialing" }), t(10)));
  assert.equal(sameSecond.businessId, null);

  // A failed-payment event older than the applied snapshot changes nothing.
  await processStripeEvent(event("invoice.payment_failed", invoiceObject(subId, customer), t(1)));
  assert.equal((await rowFor(b.id)).status, "active");
});

test("the end of an old subscription does not end the one that replaced it", async () => {
  const b = await business();
  const customer = unique("cus");
  const oldSub = unique("sub_old");
  const newSub = unique("sub_new");
  const t = (s: number) => new Date(NOW.getTime() + s * 1000);

  await processStripeEvent(event("customer.subscription.created", subscriptionObject({ id: oldSub, customer, businessId: b.id, status: "active" }), t(0)));
  await processStripeEvent(event("customer.subscription.created", subscriptionObject({ id: newSub, customer, businessId: b.id, status: "active", interval: "year", price: "price_year_test" }), t(5)));
  assert.equal((await rowFor(b.id)).stripeSubscriptionId, newSub);

  await processStripeEvent(event("customer.subscription.deleted", subscriptionObject({ id: oldSub, customer, businessId: b.id, status: "canceled" }), t(10)));
  const row = await rowFor(b.id);
  assert.equal(row.stripeSubscriptionId, newSub);
  assert.equal(row.status, "active");
});

test("a subscription event finds the business by customer when metadata is missing, and ignores strangers", async () => {
  const b = await business();
  const customer = unique("cus");
  await prisma.subscription.create({ data: { businessId: b.id, stripeCustomerId: customer } });
  await processStripeEvent(event("customer.subscription.created", subscriptionObject({ id: unique("sub"), customer, status: "active" }), NOW));
  assert.equal((await rowFor(b.id)).status, "active");

  const stranger = await processStripeEvent(event("customer.subscription.created", subscriptionObject({ id: unique("sub"), customer: unique("cus"), status: "active" }), NOW));
  assert.equal(stranger.businessId, null);

  const unknownBusiness = await processStripeEvent(
    event("customer.subscription.created", subscriptionObject({ id: unique("sub"), customer: unique("cus"), businessId: "no-such-business", status: "active" }), NOW)
  );
  assert.equal(unknownBusiness.businessId, null);

  const ignored = await processStripeEvent(event("customer.created", { id: unique("cus") }, NOW));
  assert.equal(ignored.businessId, null);
  assert.equal(ignored.duplicate, false);
});

// ─── Plan checks and usage ────────────────────────────────────────────────────

test("assertWithinPlan stops new work after the trial but never reading or exporting", async () => {
  const lapsed = await business(new Date(Date.now() - 30 * DAY));
  const fresh = await business(new Date());

  // Not enforced without Stripe keys, so local development is never blocked.
  await assertWithinPlan(lapsed.id, "invoice");

  process.env.BILLING_ENFORCE = "1";
  try {
    await assert.rejects(assertWithinPlan(lapsed.id, "invoice"), (error: unknown) => {
      assert.ok(error instanceof PlanLimitError);
      assert.equal(error.code, "subscription_inactive");
      return true;
    });
    await assertWithinPlan(lapsed.id, "read");
    await assertWithinPlan(lapsed.id, "export");
    await assertWithinPlan(fresh.id, "invoice");
    await assertWithinPlan(fresh.id, "receipt");

    await prisma.subscription.create({
      data: { businessId: lapsed.id, stripeCustomerId: unique("cus"), stripeSubscriptionId: unique("sub"), plan: "akunta", status: "past_due" }
    });
    await assertWithinPlan(lapsed.id, "invoice");

    const response = planErrorResponse(new PlanLimitError("subscription_inactive", "invoice"), "sv");
    assert.ok(response);
    assert.equal(response.status, 402);
    const body = (await response.json()) as { error: string; code: string };
    assert.equal(body.code, "subscription_inactive");
    assert.match(body.error, /exportera/);
    assert.equal(planErrorResponse(new Error("other")), null);
  } finally {
    delete process.env.BILLING_ENFORCE;
  }
});

test("usage counts what the business uses, against an unlimited plan", async () => {
  const b = await business();
  const user = await prisma.user.create({ data: { email: `${unique("owner")}@example.test`, fullName: "Owner", emailVerifiedAt: new Date() } });
  await prisma.membership.create({ data: { userId: user.id, businessId: b.id, role: "owner" } });

  const usage = await getPlanUsage(b.id);
  const members = usage.items.find((item) => item.key === "members");
  assert.equal(members?.used, 1);
  assert.equal(members?.limit, null);
  assert.ok(usage.items.every((item) => item.limit === null), "the pricing page promises everything included");
  assert.equal(usage.enforced, false);
  assert.equal(estimateNextCharge(usage), null, "no subscription, no charge");

  await prisma.user.delete({ where: { id: user.id } });
});

test("the next charge without Stripe is the plan price plus moms on the renewal date", async () => {
  const b = await business();
  const periodEnd = new Date(NOW.getTime() + 30 * DAY);
  await prisma.subscription.create({
    data: { businessId: b.id, stripeSubscriptionId: unique("sub"), plan: "akunta", status: "active", billingInterval: "year", currentPeriodEnd: periodEnd }
  });
  const next = estimateNextCharge(await getPlanUsage(b.id, NOW));
  assert.ok(next);
  assert.equal(next.date.getTime(), periodEnd.getTime());
  assert.equal(next.total, 1562.5);
  assert.equal(next.vat, 312.5);
  assert.equal(next.estimated, true);
});

// ─── Routes without Stripe ────────────────────────────────────────────────────

test("checkout is owner-only and answers calmly when Stripe is not set up", async () => {
  const b = await business();
  const owner = await prisma.user.create({ data: { email: `${unique("o")}@example.test`, fullName: "O", emailVerifiedAt: new Date() } });
  const accountant = await prisma.user.create({ data: { email: `${unique("a")}@example.test`, fullName: "A", emailVerifiedAt: new Date() } });
  await prisma.membership.create({ data: { userId: owner.id, businessId: b.id, role: "owner" } });
  await prisma.membership.create({ data: { userId: accountant.id, businessId: b.id, role: "accountant" } });
  const ownerToken = await createSession(owner.id, b.id);
  const accountantToken = await createSession(accountant.id, b.id);

  const post = (token: string) =>
    runWithRequestInfo({ sessionToken: token, method: "POST", pathname: "/api/billing/checkout" }, () =>
      checkoutPost(new Request("http://localhost/api/billing/checkout", { method: "POST", body: JSON.stringify({ interval: "month" }) }))
    );

  assert.equal((await post(accountantToken)).status, 403);
  const response = await post(ownerToken);
  assert.equal(response.status, 503);
  assert.equal(((await response.json()) as { code: string }).code, "not_configured");

  // Any member can read the state, which is what the banner uses.
  const state = await runWithRequestInfo({ sessionToken: accountantToken, method: "GET", pathname: "/api/billing/subscription" }, () =>
    subscriptionGet()
  );
  assert.equal(state.status, 200);
  const body = (await state.json()) as { state: string; isOwner: boolean; banner: string | null; stripeConfigured: boolean };
  assert.equal(body.state, "trial");
  assert.equal(body.isOwner, false);
  assert.equal(body.stripeConfigured, false);
  assert.equal(body.banner, null, "no banner where billing is not enforced");

  await prisma.user.deleteMany({ where: { id: { in: [owner.id, accountant.id] } } });
});
