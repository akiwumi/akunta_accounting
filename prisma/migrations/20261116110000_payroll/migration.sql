-- Payroll for Swedish employers: tax tables, age-based employer contributions,
-- salary types, holiday pay, allowances, AGI periods and the payment of tax
-- and contributions to Skatteverket. See lib/payroll/*.

-- AlterTable
ALTER TABLE "Employee" ALTER COLUMN "pensionRate" SET DEFAULT 0,
ADD COLUMN     "salaryType" TEXT NOT NULL DEFAULT 'MONTHLY',
ADD COLUMN     "monthlySalary" DECIMAL(18,2),
ADD COLUMN     "hourlyRate" DECIMAL(18,2),
ADD COLUMN     "taxMode" TEXT NOT NULL DEFAULT 'TABLE',
ADD COLUMN     "taxColumn" INTEGER,
ADD COLUMN     "taxAdjustmentRate" DECIMAL(9,6),
ADD COLUMN     "taxAdjustmentAmount" DECIMAL(18,2),
ADD COLUMN     "taxDecisionReference" TEXT,
ADD COLUMN     "holidayPayMode" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "holidayPayRate" DECIMAL(9,6) NOT NULL DEFAULT 0.12,
ADD COLUMN     "workplaceAddress" TEXT,
ADD COLUMN     "workplaceCity" TEXT,
ADD COLUMN     "employmentStart" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SalaryEntry" ADD COLUMN     "periodYear" INTEGER,
ADD COLUMN     "periodMonth" INTEGER,
ADD COLUMN     "hours" DECIMAL(10,2),
ADD COLUMN     "hourlyRate" DECIMAL(18,2),
ADD COLUMN     "holidayPayAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxableMileageAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxableTravelAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxFreeMileageAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxFreeTravelAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "oneOffTaxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
ADD COLUMN     "taxMode" TEXT,
ADD COLUMN     "taxTable" TEXT,
ADD COLUMN     "taxColumn" INTEGER,
ADD COLUMN     "contributionCategory" TEXT,
ADD COLUMN     "calculationJson" TEXT;

-- Existing entries belong to the month they were paid in.
UPDATE "SalaryEntry"
SET "periodYear" = EXTRACT(YEAR FROM "payrollDate")::INTEGER,
    "periodMonth" = EXTRACT(MONTH FROM "payrollDate")::INTEGER
WHERE "periodYear" IS NULL;

-- AlterTable
ALTER TABLE "EmployerDeclaration" ADD COLUMN     "paymentTransactionId" TEXT,
ADD COLUMN     "paidAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "TaxTableRow" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "tableNumber" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "incomeFrom" INTEGER NOT NULL,
    "incomeTo" INTEGER,
    "column1" INTEGER,
    "column2" INTEGER,
    "column3" INTEGER,
    "column4" INTEGER,
    "column5" INTEGER,
    "column6" INTEGER,
    "column7" INTEGER,

    CONSTRAINT "TaxTableRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaxTableImport" (
    "year" INTEGER NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaxTableImport_pkey" PRIMARY KEY ("year")
);

-- CreateIndex
CREATE INDEX "SalaryEntry_businessId_periodYear_periodMonth_idx" ON "SalaryEntry"("businessId", "periodYear", "periodMonth");

-- CreateIndex
CREATE INDEX "TaxTableRow_year_tableNumber_incomeFrom_idx" ON "TaxTableRow"("year", "tableNumber", "incomeFrom");

-- CreateIndex
CREATE UNIQUE INDEX "TaxTableRow_year_tableNumber_incomeFrom_key" ON "TaxTableRow"("year", "tableNumber", "incomeFrom");

-- CreateIndex
CREATE UNIQUE INDEX "EmployerDeclaration_paymentTransactionId_key" ON "EmployerDeclaration"("paymentTransactionId");

-- Row level security for the new tables (see 20261115120000_ledger_hardening).
ALTER TABLE "TaxTableRow" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaxTableImport" ENABLE ROW LEVEL SECURITY;
