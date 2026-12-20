-- Fakturametoden for invoices, and ROT/RUT with several buyers (hand-written).
--
-- Existing invoices keep "ledgerMethod" NULL: they were not booked when issued,
-- so their payments go on being booked as sales (kontantmetoden), whatever the
-- business uses today. Nothing already booked is touched.
-- Several ROT/RUT buyers live in "Invoice"."rotRutDetailsJson" (version 2), so
-- no column is needed for them.

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "ledgerMethod" TEXT,
ADD COLUMN     "fxRateToSek" DECIMAL(18,8),
ADD COLUMN     "writtenOffAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "writtenOffAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "InvoiceLedgerEntry" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "creditNoteId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InvoiceLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InvoiceLedgerEntry_transactionId_key" ON "InvoiceLedgerEntry"("transactionId");

-- CreateIndex
CREATE INDEX "InvoiceLedgerEntry_invoiceId_idx" ON "InvoiceLedgerEntry"("invoiceId");

-- CreateIndex
CREATE INDEX "InvoiceLedgerEntry_businessId_kind_idx" ON "InvoiceLedgerEntry"("businessId", "kind");

-- AddForeignKey
ALTER TABLE "InvoiceLedgerEntry" ADD CONSTRAINT "InvoiceLedgerEntry_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row level security for the new table (see 20261115120000_ledger_hardening).
ALTER TABLE "InvoiceLedgerEntry" ENABLE ROW LEVEL SECURITY;
