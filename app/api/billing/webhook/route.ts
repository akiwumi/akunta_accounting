import { NextResponse } from "next/server";
import type Stripe from "stripe";

import { constructWebhookEvent } from "@/lib/billing/stripe";
import { processStripeEvent } from "@/lib/billing/webhook";

export const dynamic = "force-dynamic";

// Called by Stripe, not by a signed-in person: the proxy lets this path
// through without a session and lib/auth/roles.ts exempts it from the owner
// check. The Stripe signature is the only authentication, so nothing is
// read or written before it verifies.
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    console.error("[webhook] STRIPE_WEBHOOK_SECRET not set");
    return NextResponse.json({ error: "Webhook secret not configured." }, { status: 503 });
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Missing stripe-signature header." }, { status: 400 });

  // The signature covers the exact bytes Stripe sent, so read the raw text.
  const body = await request.text();

  let event: Stripe.Event;
  try {
    event = constructWebhookEvent(body, signature, secret);
  } catch {
    return NextResponse.json({ error: "Webhook signature verification failed." }, { status: 400 });
  }

  try {
    const outcome = await processStripeEvent(event);
    return NextResponse.json({ received: true, duplicate: outcome.duplicate });
  } catch (err) {
    // A 5xx makes Stripe retry. Nothing was recorded, so the retry applies it.
    console.error(`[webhook] handling ${event.type} ${event.id} failed:`, err);
    return NextResponse.json({ error: "Webhook handler failed." }, { status: 500 });
  }
}
