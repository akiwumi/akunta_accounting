import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { z } from "zod";

import { authErrorResponse, requireOwner } from "@/lib/auth/context";
import { billingLocale } from "@/lib/billing/locale";
import { billingCopy } from "@/lib/billing/messages";
import { implicitTrialEnd } from "@/lib/billing/plans";
import { appUrl, getOrCreateStripeCustomer, getStripe, priceIdFor, taxSetup } from "@/lib/billing/stripe";
import { requireBusiness } from "@/lib/data/business";
import { prisma } from "@/lib/db";

// Return URLs are fixed on the server: taking them from the request body
// would let anyone build a checkout link that sends the owner elsewhere.
const checkoutSchema = z.object({
  interval: z.enum(["month", "year"])
});

export const dynamic = "force-dynamic";

const LIVE = new Set(["trialing", "active", "past_due"]);
// Stripe Checkout needs a trial end at least 48 hours away.
const MIN_TRIAL_MS = 48 * 60 * 60 * 1000;

export async function POST(request: Request) {
  const locale = await billingLocale();
  const copy = billingCopy(locale);
  try {
    const { businessId, userId } = await requireOwner();

    const parsed = checkoutSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: copy.errors.badRequest }, { status: 422 });
    const { interval } = parsed.data;

    const stripe = getStripe();
    const priceId = priceIdFor(interval);
    if (!stripe || !priceId) {
      return NextResponse.json({ error: copy.errors.notConfigured, code: "not_configured" }, { status: 503 });
    }

    const [business, user, existing] = await Promise.all([
      requireBusiness(businessId),
      prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
      prisma.subscription.findUnique({ where: { businessId } })
    ]);
    if (!user) return NextResponse.json({ error: copy.errors.generic }, { status: 404 });

    // Changing plan on a running subscription goes through the portal, which
    // prorates. A second checkout would charge twice.
    if (existing?.stripeSubscriptionId && LIVE.has(existing.status)) {
      return NextResponse.json({ error: copy.errors.alreadySubscribed, code: "has_subscription" }, { status: 409 });
    }

    const customerId = await getOrCreateStripeCustomer(stripe, businessId, business.name, user.email);

    // The 7-day trial starts when the business is created, without a card.
    // Subscribing during it keeps the days that are left. Nobody gets a
    // second trial, and nobody is charged before their trial is over.
    const trialEnd = implicitTrialEnd(business.createdAt);
    const neverSubscribed = !existing?.stripeSubscriptionId;
    const keepTrial = neverSubscribed && trialEnd.getTime() - Date.now() >= MIN_TRIAL_MS;

    const tax = taxSetup();
    type LineItem = NonNullable<NonNullable<Parameters<Stripe["checkout"]["sessions"]["create"]>[0]>["line_items"]>[number];
    const lineItem: LineItem = { price: priceId, quantity: 1 };
    if (tax.taxRateId) lineItem.tax_rates = [tax.taxRateId];

    const base = appUrl();
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      client_reference_id: businessId,
      mode: "subscription",
      locale: locale === "sv" ? "sv" : "en",
      line_items: [lineItem],
      success_url: `${base}/billing?checkout=success`,
      cancel_url: `${base}/billing?checkout=cancelled`,
      metadata: { businessId, plan: "akunta", interval },
      subscription_data: {
        metadata: { businessId, plan: "akunta" },
        ...(keepTrial ? { trial_end: Math.floor(trialEnd.getTime() / 1000) } : {}),
        ...(tax.taxRateId ? { default_tax_rates: [tax.taxRateId] } : {})
      },
      ...(tax.automatic ? { automatic_tax: { enabled: true } } : {}),
      // Moms on Akunta's invoice needs the buyer's address, and a business
      // may want its VAT number on it.
      billing_address_collection: "required",
      customer_update: { address: "auto", name: "auto" },
      tax_id_collection: { enabled: true },
      allow_promotion_codes: true
    });

    return NextResponse.json({ url: session.url }, { status: 201 });
  } catch (error) {
    const denied = authErrorResponse(error, locale);
    if (denied) return denied;
    console.error("[billing] checkout failed:", error);
    return NextResponse.json({ error: copy.errors.generic }, { status: 500 });
  }
}
