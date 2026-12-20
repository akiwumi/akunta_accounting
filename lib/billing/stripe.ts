import Stripe from "stripe";

import { prisma } from "@/lib/db";

// The Stripe client is created on first use and only when a secret key is
// set. Local development usually has no key: every caller must cope with
// getStripe() returning null instead of making calls with a fake key.

let client: Stripe | null | undefined;

export const isStripeConfigured = () => Boolean(process.env.STRIPE_SECRET_KEY);

export const getStripe = (): Stripe | null => {
  if (client !== undefined && client !== null) return client;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  // Pinned to the version this SDK's types describe. Set the webhook endpoint
  // in the Stripe dashboard to the same version so payloads match the types.
  client = new Stripe(key, { apiVersion: "2026-03-25.dahlia" });
  return client;
};

/** For tests only. */
export const resetStripeClientForTests = () => {
  client = undefined;
};

/**
 * Signature verification needs only the webhook secret, never the API key,
 * so the webhook still verifies correctly when STRIPE_SECRET_KEY is unset.
 */
export const constructWebhookEvent = (payload: string, signature: string, secret: string): Stripe.Event =>
  Stripe.webhooks.constructEvent(payload, signature, secret);

// ─── Prices and tax ───────────────────────────────────────────────────────────

export type BillingInterval = "month" | "year";

export const priceIdFor = (interval: BillingInterval): string | null =>
  (interval === "month" ? process.env.STRIPE_PRICE_MONTHLY : process.env.STRIPE_PRICE_ANNUAL) ?? null;

/** Price ids from before the single Akunta plan. Still mapped so old subscriptions resolve. */
export const legacyPriceIds = (): string[] =>
  [process.env.STRIPE_PRICE_STARTER_MONTHLY, process.env.STRIPE_PRICE_PRO_MONTHLY].filter(
    (value): value is string => Boolean(value)
  );

/**
 * How Swedish moms (25%) is added to Akunta's own invoices. Prices are
 * exclusive of moms, as the pricing page says. Either a fixed Stripe tax
 * rate (STRIPE_TAX_RATE_ID, 25%, exclusive) or Stripe Tax
 * (STRIPE_AUTOMATIC_TAX=1). With neither, Stripe adds no moms at all, which
 * is wrong for Swedish customers, so the billing page warns about it.
 */
export const taxSetup = (): { taxRateId: string | null; automatic: boolean } => ({
  taxRateId: process.env.STRIPE_TAX_RATE_ID ?? null,
  automatic: process.env.STRIPE_AUTOMATIC_TAX === "1"
});

export const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

// ─── Customer management ──────────────────────────────────────────────────────

export const getOrCreateStripeCustomer = async (
  stripe: Stripe,
  businessId: string,
  businessName: string,
  email: string
): Promise<string> => {
  const sub = await prisma.subscription.findUnique({ where: { businessId } });
  if (sub?.stripeCustomerId) return sub.stripeCustomerId;

  const customer = await stripe.customers.create(
    {
      name: businessName,
      email,
      preferred_locales: ["sv", "en"],
      metadata: { businessId }
    },
    // Two clicks on "Subscribe" must not create two customers.
    { idempotencyKey: `akunta-customer-${businessId}` }
  );

  await prisma.subscription.upsert({
    where: { businessId },
    create: { businessId, stripeCustomerId: customer.id, plan: "free", status: "none" },
    update: { stripeCustomerId: customer.id }
  });

  return customer.id;
};
