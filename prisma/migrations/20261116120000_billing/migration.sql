-- Billing: subscription state needed by the /billing screen and plan checks,
-- and a log of applied Stripe webhook events for idempotency.

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN "billingInterval" TEXT,
ADD COLUMN "paymentFailedAt" TIMESTAMP(3),
ADD COLUMN "lastStripeEventAt" TIMESTAMP(3);

-- A row is created as soon as a Stripe customer exists, before anything is
-- paid. "active" as the default made such rows look like paying customers.
ALTER TABLE "Subscription" ALTER COLUMN "status" SET DEFAULT 'none';
UPDATE "Subscription" SET "status" = 'none'
WHERE "stripeSubscriptionId" IS NULL AND "status" = 'active';

-- CreateTable
CREATE TABLE "StripeWebhookEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "businessId" TEXT,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StripeWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StripeWebhookEvent_processedAt_idx" ON "StripeWebhookEvent"("processedAt");

-- Row level security for the new table (see 20261115120000_ledger_hardening).
ALTER TABLE "StripeWebhookEvent" ENABLE ROW LEVEL SECURITY;
