-- Bank reconciliation (bankavstämning).
--
-- Statement lines get what a reconciliation needs: the import they came from,
-- the reference and counterparty the bank gives, the running balance, a
-- fingerprint that keeps a re-imported line from being added twice, and how
-- the line was settled. Two new tables hold the closing balance a statement
-- shows and the remembered booking choices.
--
-- Nothing here touches "Transaction" or "JournalLine": a statement line only
-- points at the verification that books it.

-- AlterTable
ALTER TABLE "BankImportBatch"
  ADD COLUMN "duplicateRows" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "format" TEXT NOT NULL DEFAULT 'CSV',
  ADD COLUMN "bankName" TEXT,
  ADD COLUMN "accountIban" TEXT,
  ADD COLUMN "periodStart" TIMESTAMP(3),
  ADD COLUMN "periodEnd" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "BankStatementLine"
  ADD COLUMN "importBatchId" TEXT,
  ADD COLUMN "counterparty" TEXT,
  ADD COLUMN "reference" TEXT,
  ADD COLUMN "balanceAfter" DECIMAL(18,2),
  ADD COLUMN "dedupeKey" TEXT,
  ADD COLUMN "matchKind" TEXT,
  ADD COLUMN "matchedInvoiceId" TEXT,
  ADD COLUMN "matchedReceiptId" TEXT,
  ADD COLUMN "ignoreReason" TEXT,
  ADD COLUMN "resolvedAt" TIMESTAMP(3),
  ADD COLUMN "resolvedByUserId" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Prisma sets updatedAt itself; the default only filled the existing rows.
ALTER TABLE "BankStatementLine" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- Lines matched by the old CSV import were matched to the entry it booked.
UPDATE "BankStatementLine"
   SET "matchKind" = 'TRANSACTION', "resolvedAt" = "createdAt"
 WHERE "status" = 'MATCHED' AND "matchedTransactionId" IS NOT NULL;

-- A verification settles at most one statement line. Older data could in
-- theory point two lines at one entry: keep the first and reopen the others.
UPDATE "BankStatementLine" l
   SET "status" = 'UNMATCHED', "matchedTransactionId" = NULL, "matchKind" = NULL, "resolvedAt" = NULL
 WHERE l."matchedTransactionId" IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM "BankStatementLine" o
      WHERE o."matchedTransactionId" = l."matchedTransactionId"
        AND (o."createdAt", o."id") < (l."createdAt", l."id")
   );

-- CreateTable
CREATE TABLE "BankStatementBalance" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL DEFAULT '1930',
    "balanceDate" TIMESTAMP(3) NOT NULL,
    "closingBalance" DECIMAL(18,2) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "importBatchId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BankStatementBalance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BankRule" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "pattern" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "accountCode" TEXT NOT NULL,
    "vatRate" DECIMAL(9,6) NOT NULL DEFAULT 0,
    "timesUsed" INTEGER NOT NULL DEFAULT 1,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankStatementLine_matchedTransactionId_key" ON "BankStatementLine"("matchedTransactionId");

-- CreateIndex
CREATE INDEX "BankStatementLine_importBatchId_idx" ON "BankStatementLine"("importBatchId");

-- CreateIndex
CREATE UNIQUE INDEX "BankStatementLine_businessId_dedupeKey_key" ON "BankStatementLine"("businessId", "dedupeKey");

-- CreateIndex
CREATE INDEX "BankStatementBalance_businessId_balanceDate_idx" ON "BankStatementBalance"("businessId", "balanceDate");

-- CreateIndex
CREATE INDEX "BankRule_businessId_idx" ON "BankRule"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "BankRule_businessId_pattern_flow_key" ON "BankRule"("businessId", "pattern", "flow");

-- AddForeignKey
ALTER TABLE "BankStatementLine" ADD CONSTRAINT "BankStatementLine_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "BankImportBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankStatementBalance" ADD CONSTRAINT "BankStatementBalance_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankRule" ADD CONSTRAINT "BankRule_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row level security for the new tables (see 20261115120000_ledger_hardening).
ALTER TABLE "BankStatementBalance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BankRule" ENABLE ROW LEVEL SECURITY;
