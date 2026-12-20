// The one place that says what each plan includes and whether a business may
// use a feature right now.
//
// What the pricing page promises (components/public/PricingPageClient.tsx):
// one plan, "Akunta", every feature included, 125 SEK a month or 1 250 SEK a
// year, prices exclusive of 25% moms, a 7-day free trial, no card needed to
// start, cancel any time and keep access to the end of the paid period.
// So the paid plan has no count limits. What changes with the subscription
// is whether new bookkeeping can be added.
//
// Reading and exporting the books is never gated. Bokföringslagen (1999:1078)
// 7 kap. requires the records to be kept available, so a lapsed subscription
// may stop new work but must never hide what is already there.

import type { Subscription } from "@prisma/client";

import { prisma } from "@/lib/db";
import { isStripeConfigured } from "@/lib/billing/stripe";

// ─── Plans ────────────────────────────────────────────────────────────────────

export const VAT_RATE = 0.25;
export const TRIAL_DAYS = 7;

export type PlanKey = "akunta";

/** Features that add to the books. Reading and exporting are always allowed. */
export type PlanFeature =
  | "read"
  | "export"
  | "receipt"
  | "invoice"
  | "bankImport"
  | "journal"
  | "payroll"
  | "employee"
  | "member"
  | "vatReturn"
  | "yearEnd";

/** Never gated, whatever the subscription says. */
export const ALWAYS_ALLOWED: ReadonlySet<PlanFeature> = new Set(["read", "export"]);

/** null means unlimited. */
export type PlanLimits = {
  receiptsPerMonth: number | null;
  invoicesPerMonth: number | null;
  employees: number | null;
  members: number | null;
};

export type PlanDefinition = {
  key: PlanKey;
  name: string;
  /** Prices in SEK, exclusive of moms. */
  price: { month: number; year: number };
  currency: "SEK";
  limits: PlanLimits;
};

export const PLANS: Record<PlanKey, PlanDefinition> = {
  akunta: {
    key: "akunta",
    name: "Akunta",
    price: { month: 125, year: 1250 },
    currency: "SEK",
    limits: { receiptsPerMonth: null, invoicesPerMonth: null, employees: null, members: null }
  }
};

/** Older rows say "starter", "pro" or "free". Every paid plan is now Akunta. */
export const resolvePlanKey = (): PlanKey => "akunta";

/** Which limit a feature counts against, if any. */
const LIMIT_FOR: Partial<Record<PlanFeature, keyof PlanLimits>> = {
  receipt: "receiptsPerMonth",
  invoice: "invoicesPerMonth",
  employee: "employees",
  member: "members"
};

export const priceWithVat = (exVat: number) => {
  const vat = Math.round(exVat * VAT_RATE * 100) / 100;
  return { exVat, vat, total: Math.round((exVat + vat) * 100) / 100 };
};

// ─── Subscription state ───────────────────────────────────────────────────────

export type BillingState =
  /** In the free trial, with or without a card on file. */
  | "trial"
  | "active"
  /** Cancelled, still paid up until the end of the period. */
  | "cancelling"
  /** A payment failed. Stripe keeps retrying, everything still works. */
  | "past_due"
  /** Had a subscription that has ended or stopped being paid. */
  | "expired"
  /** Never subscribed and the trial is over. */
  | "none";

export type BillingStatus = {
  state: BillingState;
  plan: PlanDefinition;
  /** A Stripe subscription exists (in any state). */
  hasStripeSubscription: boolean;
  interval: "month" | "year" | null;
  trialEndsAt: Date | null;
  trialDaysLeft: number | null;
  /** End of the current paid period, or when a cancelled subscription stops. */
  periodEndsAt: Date | null;
  cancelAtPeriodEnd: boolean;
  paymentFailedAt: Date | null;
  /** May add new bookkeeping. Reading and exporting do not depend on this. */
  canWrite: boolean;
};

type SubscriptionLike = Pick<
  Subscription,
  | "plan"
  | "status"
  | "stripeSubscriptionId"
  | "billingInterval"
  | "currentPeriodEnd"
  | "cancelAtPeriodEnd"
  | "trialEndsAt"
  | "paymentFailedAt"
>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Without a Stripe subscription the trial runs from the day the business was created. */
export const implicitTrialEnd = (businessCreatedAt: Date) => new Date(businessCreatedAt.getTime() + TRIAL_DAYS * DAY_MS);

const daysLeft = (end: Date, now: Date) => Math.max(0, Math.ceil((end.getTime() - now.getTime()) / DAY_MS));

/** Pure: what the subscription row means today. */
export const deriveBillingStatus = (
  sub: SubscriptionLike | null,
  businessCreatedAt: Date,
  now: Date = new Date()
): BillingStatus => {
  const plan = PLANS[resolvePlanKey()];
  const interval: BillingStatus["interval"] = sub?.billingInterval === "month" || sub?.billingInterval === "year" ? sub.billingInterval : null;
  const base = {
    plan,
    interval,
    hasStripeSubscription: Boolean(sub?.stripeSubscriptionId),
    periodEndsAt: sub?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
    paymentFailedAt: sub?.paymentFailedAt ?? null
  };

  const implicit = (): BillingStatus => {
    const end = implicitTrialEnd(businessCreatedAt);
    const inTrial = now < end;
    return {
      ...base,
      state: inTrial ? "trial" : "none",
      trialEndsAt: end,
      trialDaysLeft: inTrial ? daysLeft(end, now) : 0,
      canWrite: inTrial
    };
  };

  if (!sub?.stripeSubscriptionId) return implicit();

  switch (sub.status) {
    case "trialing": {
      const end = sub.trialEndsAt ?? implicitTrialEnd(businessCreatedAt);
      return { ...base, state: "trial", trialEndsAt: end, trialDaysLeft: daysLeft(end, now), canWrite: true };
    }
    case "active":
      return {
        ...base,
        state: sub.cancelAtPeriodEnd ? "cancelling" : "active",
        trialEndsAt: null,
        trialDaysLeft: null,
        canWrite: true
      };
    case "past_due":
      return { ...base, state: "past_due", trialEndsAt: null, trialDaysLeft: null, canWrite: true };
    case "incomplete":
      // The first payment has not gone through yet: nothing has been paid,
      // so the person is where they were before checkout.
      return implicit();
    default:
      // canceled, unpaid, incomplete_expired, paused
      return { ...base, state: "expired", trialEndsAt: null, trialDaysLeft: null, canWrite: false };
  }
};

export const getBillingStatus = async (businessId: string, now: Date = new Date()): Promise<BillingStatus> => {
  const [sub, business] = await Promise.all([
    prisma.subscription.findUnique({ where: { businessId } }),
    prisma.business.findUnique({ where: { id: businessId }, select: { createdAt: true } })
  ]);
  return deriveBillingStatus(sub, business?.createdAt ?? now, now);
};

// ─── Enforcement ──────────────────────────────────────────────────────────────

/**
 * Plan checks apply only where payments are set up, so local development
 * without Stripe keys is never blocked. BILLING_ENFORCE=1 or 0 overrides.
 */
export const isBillingEnforced = () => {
  if (process.env.BILLING_ENFORCE === "1") return true;
  if (process.env.BILLING_ENFORCE === "0") return false;
  return isStripeConfigured();
};

export type PlanErrorCode = "subscription_inactive" | "plan_limit";

export class PlanLimitError extends Error {
  readonly status = 402;
  readonly code: PlanErrorCode;
  readonly feature: PlanFeature;
  constructor(code: PlanErrorCode, feature: PlanFeature) {
    super(planErrorMessage(code, "en"));
    this.name = "PlanLimitError";
    this.code = code;
    this.feature = feature;
  }
}

export const planErrorMessage = (code: PlanErrorCode, locale: string | null | undefined) => {
  const sv = locale === "sv";
  if (code === "subscription_inactive") {
    return sv
      ? "Prenumerationen är inte aktiv, så inget nytt kan läggas till. Du kan fortfarande se och exportera all bokföring. Starta prenumerationen under Prenumeration."
      : "Your subscription is not active, so nothing new can be added. You can still view and export all your books. Restart it under Billing.";
  }
  return sv
    ? "Du har nått gränsen för din plan. Byt plan under Prenumeration för att lägga till fler."
    : "You have reached the limit of your plan. Change plan under Billing to add more.";
};

/** Header that tells the app shell a request was refused for billing reasons. */
export const PLAN_DENIED_HEADER = "x-akunta-plan";

/**
 * Throws PlanLimitError when the business may not use this feature now.
 * Call it at the top of a route that adds to the books, after the auth check:
 *
 *   const { businessId } = await requireBookkeeper();
 *   await assertWithinPlan(businessId, "invoice");
 *
 * and turn the error into a response with planErrorResponse() in the catch.
 */
export const assertWithinPlan = async (
  businessId: string,
  feature: PlanFeature,
  options: { now?: Date } = {}
): Promise<void> => {
  if (ALWAYS_ALLOWED.has(feature)) return;
  if (!isBillingEnforced()) return;

  const now = options.now ?? new Date();
  const status = await getBillingStatus(businessId, now);
  if (!status.canWrite) throw new PlanLimitError("subscription_inactive", feature);

  const limitKey = LIMIT_FOR[feature];
  if (!limitKey) return;
  const limit = status.plan.limits[limitKey];
  if (limit === null) return;
  const used = await countUsage(businessId, limitKey, now);
  if (used >= limit) throw new PlanLimitError("plan_limit", feature);
};

/** A 402 JSON response for a PlanLimitError, null for anything else. */
export const planErrorResponse = (error: unknown, locale?: string | null): Response | null => {
  if (!(error instanceof PlanLimitError)) return null;
  return Response.json(
    { error: planErrorMessage(error.code, locale), code: error.code, feature: error.feature },
    { status: 402, headers: { [PLAN_DENIED_HEADER]: error.code } }
  );
};

// ─── Usage ────────────────────────────────────────────────────────────────────

/** First instant of the current month in Sweden, as a UTC Date. */
export const stockholmMonthStart = (now: Date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit"
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  // Midnight in Stockholm is 22:00 or 23:00 UTC the day before. Find the offset for that day.
  const guess = new Date(Date.UTC(year, month - 1, 1));
  const offsetHours = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Stockholm", hour: "2-digit", hour12: false }).format(guess)
  );
  return new Date(guess.getTime() - offsetHours * 60 * 60 * 1000);
};

const countUsage = async (businessId: string, key: keyof PlanLimits, now: Date): Promise<number> => {
  const monthStart = stockholmMonthStart(now);
  switch (key) {
    case "receiptsPerMonth":
      return prisma.receipt.count({ where: { businessId, createdAt: { gte: monthStart } } });
    case "invoicesPerMonth":
      return prisma.invoice.count({ where: { businessId, createdAt: { gte: monthStart } } });
    case "employees":
      return prisma.employee.count({ where: { businessId, status: "ACTIVE" } });
    case "members":
      return prisma.membership.count({ where: { businessId } });
  }
};

export type UsageItem = { key: keyof PlanLimits; used: number; limit: number | null };

export type PlanUsage = {
  status: BillingStatus;
  enforced: boolean;
  items: UsageItem[];
};

export const getPlanUsage = async (businessId: string, now: Date = new Date()): Promise<PlanUsage> => {
  const status = await getBillingStatus(businessId, now);
  const keys: (keyof PlanLimits)[] = ["receiptsPerMonth", "invoicesPerMonth", "employees", "members"];
  const counts = await Promise.all(keys.map((key) => countUsage(businessId, key, now)));
  return {
    status,
    enforced: isBillingEnforced(),
    items: keys.map((key, index) => ({ key, used: counts[index], limit: status.plan.limits[key] }))
  };
};

// ─── Banner ───────────────────────────────────────────────────────────────────

export type BillingBannerKind = "past_due" | "expired" | "trial_over" | "trial_ending";

/** Which banner, if any, the app shell should show. */
export const bannerFor = (status: BillingStatus): BillingBannerKind | null => {
  if (status.state === "past_due") return "past_due";
  if (status.state === "expired") return "expired";
  if (status.state === "none") return "trial_over";
  if (status.state === "trial" && !status.hasStripeSubscription && (status.trialDaysLeft ?? 0) <= 2) {
    return "trial_ending";
  }
  return null;
};
