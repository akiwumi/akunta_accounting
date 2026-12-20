import { NextResponse } from "next/server";

import { authErrorResponse, requireAuthContext } from "@/lib/auth/context";
import { isOwnerRole } from "@/lib/auth/roles";
import { bannerFor, getPlanUsage } from "@/lib/billing/plans";
import { isStripeConfigured } from "@/lib/billing/stripe";

export const dynamic = "force-dynamic";

/**
 * The subscription state from the database, for any member. The billing
 * banner in the app shell reads this. No Stripe call is made here.
 */
export async function GET() {
  try {
    const { businessId, role } = await requireAuthContext();
    const usage = await getPlanUsage(businessId);
    const { status } = usage;

    return NextResponse.json({
      plan: status.plan.key,
      planName: status.plan.name,
      state: status.state,
      interval: status.interval,
      canWrite: status.canWrite,
      trialEndsAt: status.trialEndsAt,
      trialDaysLeft: status.trialDaysLeft,
      periodEndsAt: status.periodEndsAt,
      cancelAtPeriodEnd: status.cancelAtPeriodEnd,
      limits: status.plan.limits,
      usage: usage.items,
      enforced: usage.enforced,
      stripeConfigured: isStripeConfigured(),
      banner: usage.enforced ? bannerFor(status) : null,
      isOwner: isOwnerRole(role)
    });
  } catch (error) {
    const denied = authErrorResponse(error);
    if (denied) return denied;
    return NextResponse.json({ error: "Error" }, { status: 500 });
  }
}
