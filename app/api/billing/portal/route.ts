import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { z } from "zod";

import { authErrorResponse, requireOwner } from "@/lib/auth/context";
import { billingLocale } from "@/lib/billing/locale";
import { billingCopy } from "@/lib/billing/messages";
import { appUrl, getStripe, priceIdFor } from "@/lib/billing/stripe";
import { prisma } from "@/lib/db";

// Opens the Stripe Customer Portal, straight at the step the owner asked for.
// Cancelling is one click here and one confirmation at Stripe, the same
// effort as subscribing.
const portalSchema = z.object({
  action: z.enum(["manage", "payment_method", "cancel", "switch"]).default("manage"),
  interval: z.enum(["month", "year"]).optional()
});

export const dynamic = "force-dynamic";

type PortalParams = NonNullable<Parameters<Stripe["billingPortal"]["sessions"]["create"]>[0]>;
type FlowData = NonNullable<PortalParams["flow_data"]>;

export async function POST(request: Request) {
  const locale = await billingLocale();
  const copy = billingCopy(locale);
  try {
    const { businessId } = await requireOwner();

    const parsed = portalSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: copy.errors.badRequest }, { status: 422 });
    const { action, interval } = parsed.data;

    const stripe = getStripe();
    if (!stripe) return NextResponse.json({ error: copy.errors.notConfigured, code: "not_configured" }, { status: 503 });

    const sub = await prisma.subscription.findUnique({ where: { businessId } });
    if (!sub?.stripeCustomerId) return NextResponse.json({ error: copy.errors.noCustomer }, { status: 404 });

    const returnUrl = `${appUrl()}/billing`;
    const afterCompletion: FlowData["after_completion"] = {
      type: "redirect",
      redirect: { return_url: `${returnUrl}?portal=done` }
    };

    let flowData: FlowData | undefined;
    if (action === "payment_method") {
      flowData = { type: "payment_method_update", after_completion: afterCompletion };
    } else if (action === "cancel" || action === "switch") {
      if (!sub.stripeSubscriptionId) return NextResponse.json({ error: copy.errors.noSubscription }, { status: 404 });
      if (action === "cancel") {
        flowData = {
          type: "subscription_cancel",
          subscription_cancel: { subscription: sub.stripeSubscriptionId },
          after_completion: afterCompletion
        };
      } else {
        const priceId = interval ? priceIdFor(interval) : null;
        if (!priceId) return NextResponse.json({ error: copy.errors.notConfigured, code: "not_configured" }, { status: 503 });
        const live = await stripe.subscriptions.retrieve(sub.stripeSubscriptionId);
        const item = live.items.data[0];
        if (!item) return NextResponse.json({ error: copy.errors.noSubscription }, { status: 404 });
        flowData = {
          type: "subscription_update_confirm",
          subscription_update_confirm: {
            subscription: live.id,
            items: [{ id: item.id, price: priceId, quantity: 1 }]
          },
          after_completion: afterCompletion
        };
      }
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: sub.stripeCustomerId,
      return_url: returnUrl,
      locale: locale === "sv" ? "sv" : "en",
      ...(flowData ? { flow_data: flowData } : {})
    });

    return NextResponse.json({ url: session.url });
  } catch (error) {
    const denied = authErrorResponse(error, locale);
    if (denied) return denied;
    console.error("[billing] portal failed:", error);
    return NextResponse.json({ error: copy.errors.generic }, { status: 500 });
  }
}
