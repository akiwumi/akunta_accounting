import { NextResponse } from "next/server";

import { authErrorResponse, requireOwner } from "@/lib/auth/context";
import { billingLocale } from "@/lib/billing/locale";
import { billingCopy } from "@/lib/billing/messages";
import { getStripe } from "@/lib/billing/stripe";
import { applySubscription } from "@/lib/billing/webhook";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Undoes a cancellation that has not taken effect yet. */
export async function POST() {
  const locale = await billingLocale();
  const copy = billingCopy(locale);
  try {
    const { businessId } = await requireOwner();

    const stripe = getStripe();
    if (!stripe) return NextResponse.json({ error: copy.errors.notConfigured, code: "not_configured" }, { status: 503 });

    const sub = await prisma.subscription.findUnique({ where: { businessId } });
    if (!sub?.stripeSubscriptionId) return NextResponse.json({ error: copy.errors.noSubscription }, { status: 404 });

    const current = await stripe.subscriptions.retrieve(sub.stripeSubscriptionId);
    const updated = await stripe.subscriptions.update(
      current.id,
      current.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: "" }
    );

    // Show the change at once. The webhook that follows carries the same
    // state, and passing no event time leaves it free to apply.
    await prisma.$transaction((tx) => applySubscription(tx, updated, { at: null, deleted: false, isCreated: false }));

    return NextResponse.json({ ok: true });
  } catch (error) {
    const denied = authErrorResponse(error, locale);
    if (denied) return denied;
    console.error("[billing] resume failed:", error);
    return NextResponse.json({ error: copy.errors.generic }, { status: 500 });
  }
}
