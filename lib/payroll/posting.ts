/**
 * Booking payroll in the ledger with BAS accounts.
 *
 * A salary is booked on the day it is paid, as one verification:
 *
 *   Debit  7010 Löner till tjänstemän          (monthly staff) or
 *          7210 Löner till kollektivanställda   (hourly staff): salary, overtime, bonus
 *   Debit  7082 / 7285 Semesterlöner            holiday pay (semesterersättning)
 *   Debit  7332 / 7322 Skattepliktiga bil- och traktamentsersättningar
 *   Debit  7331 / 7321 Skattefria bilersättningar och traktamenten
 *   Debit  7510 Arbetsgivaravgifter
 *   Debit  7412 Premier för individuella pensionsförsäkringar (if a pension is agreed)
 *   Credit 2710 Personalskatt                   withheld preliminary tax
 *   Credit 2731 Avräkning lagstadgade sociala avgifter
 *   Credit 2740 Avtalade sociala avgifter       pension premium to pay
 *   Credit 1930 Företagskonto                   net pay to the employee
 *
 * Taxable benefits are not booked here. What the benefit cost the business
 * was booked when it was bought. The benefit only raises the tax withheld and
 * the contributions, which are booked above.
 *
 * The month's tax and contributions are paid to Skatteverket in one payment,
 * booked as its own verification: debit 2710 and 2731, credit 1930 (or 1630
 * Skattekonto if the business books its tax account). The AGI rounds the
 * contributions down to whole kronor, so a few öre may differ from what was
 * booked. That difference goes to 3740 Öres- och kronutjämning.
 *
 * Every entry follows the ledger rules in lib/accounting/ledger.ts: the date
 * may not be locked, the lines must balance, and a booked verification is
 * never changed. A mistake is corrected with voidTransaction.
 */

import { type Prisma } from "@prisma/client";

import { ensureStandardAccounts } from "@/lib/accounting/accounts";
import { checkJournalLines, JournalError } from "@/lib/accounting/journal";
import { assertDateNotLocked, LedgerError, voidTransaction, writeLedgerAudit } from "@/lib/accounting/ledger";
import { AccountTypes, TransactionDirections, type AccountType } from "@/lib/domain/enums";

type Db = Prisma.TransactionClient;

export const PAYROLL_SOURCE = "SALARY";

/** BAS accounts payroll books on, with the names used when one has to be created. */
export const PAYROLL_ACCOUNTS: Record<string, { name: string; type: AccountType }> = {
  "1630": { name: "Skattekonto (Tax Account)", type: AccountTypes.ASSET },
  "1930": { name: "Bankkonto (Business Bank Account)", type: AccountTypes.ASSET },
  "2710": { name: "Personalskatt (Withheld Employee Tax)", type: AccountTypes.LIABILITY },
  "2731": { name: "Avräkning lagstadgade sociala avgifter (Employer Contributions Payable)", type: AccountTypes.LIABILITY },
  "2740": { name: "Avtalade sociala avgifter (Pension Premiums Payable)", type: AccountTypes.LIABILITY },
  "7010": { name: "Löner till tjänstemän (Employee Salaries)", type: AccountTypes.EXPENSE },
  "7082": { name: "Semesterlöner till tjänstemän (Holiday Pay - Salaried Staff)", type: AccountTypes.EXPENSE },
  "7210": { name: "Löner till kollektivanställda (Wages - Hourly Workers)", type: AccountTypes.EXPENSE },
  "7285": { name: "Semesterlöner till kollektivanställda (Holiday Pay - Hourly Workers)", type: AccountTypes.EXPENSE },
  "7321": { name: "Skattefria traktamenten, Sverige (Tax-free Travel Allowances)", type: AccountTypes.EXPENSE },
  "7322": { name: "Skattepliktiga traktamenten, Sverige (Taxable Travel Allowances)", type: AccountTypes.EXPENSE },
  "7331": { name: "Skattefria bilersättningar (Tax-free Mileage Allowances)", type: AccountTypes.EXPENSE },
  "7332": { name: "Skattepliktiga bilersättningar (Taxable Mileage Allowances)", type: AccountTypes.EXPENSE },
  "7412": { name: "Premier för individuella pensionsförsäkringar (Pension Premiums)", type: AccountTypes.EXPENSE },
  "7510": { name: "Arbetsgivaravgifter 31,42 % (Employer Contributions)", type: AccountTypes.EXPENSE }
};

/**
 * Names the default chart gave accounts that mean something else in BAS.
 * Renamed to the BAS name on first payroll use if nothing is booked on them.
 */
const LEGACY_NAMES: Record<string, string> = {
  "7510": "Hälsovård och sjukvård (Healthcare Costs)"
};

export class PayrollError extends LedgerError {
  constructor(message: string, status = 409) {
    super(message, status);
    this.name = "PayrollError";
  }
}

/** Makes sure every account exists and is active. Creates missing ones with the BAS name. */
export const ensurePayrollAccounts = async (
  db: Db,
  params: { businessId: string; userId?: string | null; codes: string[] }
) => {
  const codes = [...new Set(params.codes)];
  const standardCodes = codes.filter((code) => !PAYROLL_ACCOUNTS[code]);
  const byCode = standardCodes.length
    ? await ensureStandardAccounts(db, { businessId: params.businessId, userId: params.userId, codes: standardCodes })
    : new Map();

  const payrollCodes = codes.filter((code) => PAYROLL_ACCOUNTS[code]);
  const existing = await db.account.findMany({ where: { businessId: params.businessId, code: { in: payrollCodes } } });
  const found = new Map(existing.map((account) => [account.code, account]));

  for (const code of payrollCodes) {
    const bas = PAYROLL_ACCOUNTS[code];
    let account = found.get(code);
    if (!account) {
      account = await db.account.create({ data: { businessId: params.businessId, code, name: bas.name, type: bas.type } });
      await writeLedgerAudit(db, {
        businessId: params.businessId,
        userId: params.userId,
        entityType: "Account",
        entityId: account.id,
        action: "CREATE",
        after: { code, name: bas.name, type: bas.type, reason: "Needed by payroll" }
      });
    } else if (LEGACY_NAMES[code] === account.name) {
      const used = await db.journalLine.count({ where: { accountId: account.id } });
      if (used === 0) {
        const before = { name: account.name, type: account.type };
        account = await db.account.update({ where: { id: account.id }, data: { name: bas.name, type: bas.type } });
        await writeLedgerAudit(db, {
          businessId: params.businessId,
          userId: params.userId,
          entityType: "Account",
          entityId: account.id,
          action: "RENAME",
          before,
          after: { name: bas.name, type: bas.type, reason: "Aligned with the BAS chart on first payroll use" }
        });
      }
    }
    if (!account.isActive) {
      throw new PayrollError(`Account ${code} ${account.name} is inactive. Reactivate it in the chart of accounts before running payroll.`);
    }
    byCode.set(code, account);
  }
  return byCode as Map<string, { id: string; code: string; name: string }>;
};

export type PayrollLine = { code: string; debit: number; credit: number; note: string };

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export type SalaryAmountsForBooking = {
  salaryType: string;
  baseSalary: number;
  overtimeAmount: number;
  bonusAmount: number;
  holidayPayAmount: number;
  taxableMileageAmount: number;
  taxableTravelAmount: number;
  taxFreeMileageAmount: number;
  taxFreeTravelAmount: number;
  taxAmount: number;
  contributionAmount: number;
  pensionAmount: number;
  netPay: number;
};

/** The lines of a salary verification. Pure, so the balance can be tested. */
export const buildSalaryLines = (amounts: SalaryAmountsForBooking): PayrollLine[] => {
  const hourly = amounts.salaryType === "HOURLY";
  const lines: PayrollLine[] = [
    { code: hourly ? "7210" : "7010", debit: round2(amounts.baseSalary + amounts.overtimeAmount + amounts.bonusAmount), credit: 0, note: "salary" },
    { code: hourly ? "7285" : "7082", debit: amounts.holidayPayAmount, credit: 0, note: "holiday_pay" },
    { code: "7332", debit: amounts.taxableMileageAmount, credit: 0, note: "taxable_mileage" },
    { code: "7322", debit: amounts.taxableTravelAmount, credit: 0, note: "taxable_travel" },
    { code: "7331", debit: amounts.taxFreeMileageAmount, credit: 0, note: "tax_free_mileage" },
    { code: "7321", debit: amounts.taxFreeTravelAmount, credit: 0, note: "tax_free_travel" },
    { code: "7510", debit: amounts.contributionAmount, credit: 0, note: "employer_contributions" },
    { code: "7412", debit: amounts.pensionAmount, credit: 0, note: "pension" },
    { code: "2710", debit: 0, credit: amounts.taxAmount, note: "withheld_tax" },
    { code: "2731", debit: 0, credit: amounts.contributionAmount, note: "employer_contributions_payable" },
    { code: "2740", debit: 0, credit: amounts.pensionAmount, note: "pension_payable" },
    { code: "1930", debit: 0, credit: amounts.netPay, note: "net_pay" }
  ];
  return lines.filter((line) => round2(line.debit) > 0 || round2(line.credit) > 0).map((line) => ({
    ...line,
    debit: round2(line.debit),
    credit: round2(line.credit)
  }));
};

/** Writes one payroll verification with the checks createJournalEntry makes. */
const createPayrollTransaction = async (
  db: Db,
  params: {
    businessId: string;
    userId?: string | null;
    txnDate: Date;
    description: string;
    reference?: string | null;
    direction: string;
    lines: PayrollLine[];
    auditAction: string;
    auditExtra?: Record<string, unknown>;
  }
) => {
  try {
    checkJournalLines(params.lines);
  } catch (error) {
    if (error instanceof JournalError) throw new PayrollError(`Payroll entry: ${error.message}`, 500);
    throw error;
  }
  await assertDateNotLocked(db, params.businessId, params.txnDate);
  const accounts = await ensurePayrollAccounts(db, {
    businessId: params.businessId,
    userId: params.userId,
    codes: params.lines.map((line) => line.code)
  });
  const total = round2(params.lines.reduce((sum, line) => sum + line.debit, 0));

  const transaction = await db.transaction.create({
    data: {
      businessId: params.businessId,
      txnDate: params.txnDate,
      description: params.description.slice(0, 200),
      direction: params.direction,
      grossAmount: total,
      netAmount: total,
      vatAmount: 0,
      vatRate: 0,
      currency: "SEK",
      source: PAYROLL_SOURCE,
      reference: params.reference?.trim() || null,
      lines: {
        create: params.lines.map((line) => ({
          accountId: accounts.get(line.code)!.id,
          debit: line.debit,
          credit: line.credit,
          note: line.note
        }))
      }
    }
  });

  await writeLedgerAudit(db, {
    businessId: params.businessId,
    userId: params.userId,
    entityType: "Transaction",
    entityId: transaction.id,
    action: params.auditAction,
    after: {
      verificationNumber: transaction.verificationNumber,
      txnDate: params.txnDate.toISOString().slice(0, 10),
      description: params.description,
      lines: params.lines.map((line) => ({ account: line.code, debit: line.debit, credit: line.credit })),
      ...params.auditExtra
    }
  });
  return transaction;
};

const num = (value: unknown) => Number(value ?? 0);

/**
 * Books an approved salary as paid on `paymentDate` and marks it PAID.
 * The payment date decides the AGI month, so it must be in the entry's month.
 */
export const bookSalaryPayment = async (
  db: Db,
  params: { businessId: string; userId?: string | null; salaryEntryId: string; paymentDate?: Date; reference?: string | null }
) => {
  const entry = await db.salaryEntry.findFirst({
    where: { id: params.salaryEntryId, businessId: params.businessId },
    include: { employee: { select: { firstName: true, lastName: true, salaryType: true } } }
  });
  if (!entry) throw new PayrollError("Salary entry not found.", 404);
  if (entry.status === "PAID" && entry.transactionId) return { entry, transactionId: entry.transactionId, alreadyBooked: true };
  if (entry.status !== "APPROVED") throw new PayrollError("Approve the salary before you book it as paid.");

  const paymentDate = params.paymentDate ?? entry.payrollDate;
  if (paymentDate.getUTCFullYear() !== entry.periodYear || paymentDate.getUTCMonth() + 1 !== entry.periodMonth) {
    throw new PayrollError(
      "The payment date must be in the same month as the salary, because the month of payment decides which AGI it belongs to. Change the salary's payment date first.",
      422
    );
  }

  const lines = buildSalaryLines({
    salaryType: entry.employee.salaryType,
    baseSalary: num(entry.grossSalary),
    overtimeAmount: num(entry.overtimeAmount),
    bonusAmount: num(entry.bonusAmount),
    holidayPayAmount: num(entry.holidayPayAmount),
    taxableMileageAmount: num(entry.taxableMileageAmount),
    taxableTravelAmount: num(entry.taxableTravelAmount),
    taxFreeMileageAmount: num(entry.taxFreeMileageAmount),
    taxFreeTravelAmount: num(entry.taxFreeTravelAmount),
    taxAmount: num(entry.preliminaryTaxAmount),
    contributionAmount: num(entry.employerContributionAmount),
    pensionAmount: num(entry.pensionAmount),
    netPay: num(entry.netSalary)
  });

  const name = `${entry.employee.firstName} ${entry.employee.lastName}`.trim();
  const business = await db.business.findUnique({ where: { id: params.businessId }, select: { locale: true } });
  const period = `${entry.periodYear}-${String(entry.periodMonth).padStart(2, "0")}`;
  const description = business?.locale === "sv" ? `Lön ${period} ${name}` : `Salary ${period} ${name}`;

  const transaction = await createPayrollTransaction(db, {
    businessId: params.businessId,
    userId: params.userId,
    txnDate: paymentDate,
    description,
    reference: params.reference ?? entry.paymentReference ?? `LON-${period}`,
    direction: TransactionDirections.EXPENSE,
    lines,
    auditAction: "PAYROLL_SALARY",
    auditExtra: { salaryEntryId: entry.id }
  });

  const updated = await db.salaryEntry.update({
    where: { id: entry.id },
    data: {
      status: "PAID",
      paidAt: paymentDate,
      payrollDate: paymentDate,
      paymentReference: params.reference?.trim() || entry.paymentReference,
      transactionId: transaction.id
    }
  });
  return { entry: updated, transactionId: transaction.id, alreadyBooked: false };
};

/**
 * Cancels a booked salary by booking its reversal (the original stays in the
 * ledger) and puts the salary back to draft so it can be corrected.
 */
export const voidSalaryPayment = async (
  db: Db,
  params: { businessId: string; userId?: string | null; salaryEntryId: string; reason: string }
) => {
  const entry = await db.salaryEntry.findFirst({ where: { id: params.salaryEntryId, businessId: params.businessId } });
  if (!entry) throw new PayrollError("Salary entry not found.", 404);
  if (!entry.transactionId) throw new PayrollError("This salary has not been booked.");
  const declaration = await db.employerDeclaration.findUnique({
    where: { businessId_periodYear_periodMonth: { businessId: params.businessId, periodYear: entry.periodYear ?? 0, periodMonth: entry.periodMonth ?? 0 } }
  });
  if (declaration?.paymentTransactionId) {
    throw new PayrollError(
      "The tax for this month has already been booked as paid. Cancel that payment in the ledger first, then the salary."
    );
  }
  const result = await voidTransaction(db, {
    businessId: params.businessId,
    transactionId: entry.transactionId,
    userId: params.userId,
    reason: params.reason
  });
  await db.salaryEntry.update({
    where: { id: entry.id },
    data: { status: "DRAFT", approvedAt: null, paidAt: null, transactionId: null }
  });
  return result;
};

/** Lines for paying a month's tax and contributions to Skatteverket. */
export const buildTaxPaymentLines = (params: {
  bookedTax: number;
  bookedContributions: number;
  amountToPay: number;
  fromAccount: "1930" | "1630";
}): PayrollLine[] => {
  const tax = round2(params.bookedTax);
  const contributions = round2(params.bookedContributions);
  const pay = round2(params.amountToPay);
  const diff = round2(pay - tax - contributions);
  const lines: PayrollLine[] = [
    { code: "2710", debit: tax, credit: 0, note: "withheld_tax_paid" },
    { code: "2731", debit: contributions, credit: 0, note: "employer_contributions_paid" },
    { code: params.fromAccount, debit: 0, credit: pay, note: "payment_to_skatteverket" }
  ];
  if (diff > 0) lines.push({ code: "3740", debit: diff, credit: 0, note: "rounding" });
  if (diff < 0) lines.push({ code: "3740", debit: 0, credit: -diff, note: "rounding" });
  return lines.filter((line) => line.debit > 0 || line.credit > 0);
};

/** Books the payment of tax and contributions for one AGI month. */
export const bookTaxPayment = async (
  db: Db,
  params: {
    businessId: string;
    userId?: string | null;
    periodYear: number;
    periodMonth: number;
    paymentDate: Date;
    fromAccount: "1930" | "1630";
    bookedTax: number;
    bookedContributions: number;
    amountToPay: number;
  }
) => {
  const declaration = await db.employerDeclaration.findUnique({
    where: { businessId_periodYear_periodMonth: { businessId: params.businessId, periodYear: params.periodYear, periodMonth: params.periodMonth } }
  });
  if (!declaration) throw new PayrollError("Create the AGI for the month first.", 409);
  if (declaration.paymentTransactionId) throw new PayrollError("The payment for this month is already booked.");
  if (params.amountToPay <= 0) throw new PayrollError("There is nothing to pay for this month.", 422);

  const lines = buildTaxPaymentLines(params);
  const period = `${params.periodYear}-${String(params.periodMonth).padStart(2, "0")}`;
  const business = await db.business.findUnique({ where: { id: params.businessId }, select: { locale: true } });
  const transaction = await createPayrollTransaction(db, {
    businessId: params.businessId,
    userId: params.userId,
    txnDate: params.paymentDate,
    description:
      business?.locale === "sv"
        ? `Personalskatt och arbetsgivaravgifter ${period} till Skatteverket`
        : `Employee tax and employer contributions ${period} to Skatteverket`,
    reference: `AGI-${period}`,
    direction: TransactionDirections.TRANSFER,
    lines,
    auditAction: "PAYROLL_TAX_PAYMENT",
    auditExtra: { periodYear: params.periodYear, periodMonth: params.periodMonth }
  });
  await db.employerDeclaration.update({
    where: { id: declaration.id },
    data: { paymentTransactionId: transaction.id, paidAt: params.paymentDate }
  });
  return transaction;
};
