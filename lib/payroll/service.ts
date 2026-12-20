/**
 * Salary entries: work them out from the employee's settings and save them.
 *
 * A salary goes DRAFT -> APPROVED -> PAID. A draft can be changed and is
 * recalculated every time. Approving freezes the amounts. Paying books the
 * verification (lib/payroll/posting.ts). A paid salary is corrected by
 * cancelling it, which books a reversal and returns it to draft.
 */

import { type Employee, type Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";

import { calculatePayroll, type PayrollResult, type PayrollTaxSettings } from "@/lib/payroll/calculate";
import { parsePersonnummer } from "@/lib/payroll/personnummer";
import { PayrollError } from "@/lib/payroll/posting";
import { type SalaryType, type TaxMode, TAX_MODES } from "@/lib/payroll/rules";
import { ensureTaxTables, lookupTableTax } from "@/lib/payroll/tax-tables";
import { prisma } from "@/lib/db";

type Db = PrismaClient | Prisma.TransactionClient;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const amount = z.number().finite().min(0).max(100_000_000);

/** What the user enters for one salary. Rates and tax settings come from the employee. */
export const salaryItemsSchema = z.object({
  payrollDate: isoDate,
  periodFrom: isoDate.optional().nullable(),
  periodTo: isoDate.optional().nullable(),
  monthlySalary: amount.optional().nullable(),
  hours: z.number().finite().min(0).max(744).optional().nullable(),
  hourlyRate: amount.optional().nullable(),
  overtimeAmount: amount.optional(),
  bonusAmount: amount.optional(),
  benefitsAmount: amount.optional(),
  taxableMileageAmount: amount.optional(),
  taxableTravelAmount: amount.optional(),
  taxFreeMileageAmount: amount.optional(),
  taxFreeTravelAmount: amount.optional(),
  notes: z.string().trim().max(2000).optional().nullable()
});
export type SalaryItems = z.infer<typeof salaryItemsSchema>;

const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

export const taxSettingsOf = (employee: Employee): PayrollTaxSettings => ({
  mode: (TAX_MODES as readonly string[]).includes(employee.taxMode) ? (employee.taxMode as TaxMode) : "TABLE",
  table: employee.taxTable && /^\d+$/.test(employee.taxTable.trim()) ? Number(employee.taxTable.trim()) : null,
  column: employee.taxColumn ?? null,
  adjustmentRate: num(employee.taxAdjustmentRate),
  adjustmentAmount: num(employee.taxAdjustmentAmount)
});

/** Youth-rate base already used by other salaries to the same person in the month. */
const youthBaseUsedInMonth = async (
  db: Db,
  params: { employeeId: string; periodYear: number; periodMonth: number; excludeEntryId?: string }
) => {
  const others = await db.salaryEntry.findMany({
    where: {
      employeeId: params.employeeId,
      periodYear: params.periodYear,
      periodMonth: params.periodMonth,
      contributionCategory: "YOUTH",
      ...(params.excludeEntryId ? { id: { not: params.excludeEntryId } } : {})
    },
    select: { taxableGross: true }
  });
  return others.reduce((sum, entry) => sum + Number(entry.taxableGross), 0);
};

export const calculateForEmployee = async (
  db: Db,
  employee: Employee,
  items: SalaryItems,
  options: { excludeEntryId?: string } = {}
): Promise<PayrollResult> => {
  const payrollDate = day(items.payrollDate);
  const periodYear = payrollDate.getUTCFullYear();
  const periodMonth = payrollDate.getUTCMonth() + 1;
  const tax = taxSettingsOf(employee);
  if (tax.mode === "TABLE") await ensureTaxTables(periodYear);
  const salaryType: SalaryType = employee.salaryType === "HOURLY" ? "HOURLY" : "MONTHLY";

  return calculatePayroll(
    {
      periodYear,
      periodMonth,
      birthDate: parsePersonnummer(employee.personalNumber, payrollDate)?.birthDate ?? null,
      salaryType,
      monthlySalary: items.monthlySalary ?? num(employee.monthlySalary),
      hours: items.hours ?? null,
      hourlyRate: items.hourlyRate ?? num(employee.hourlyRate),
      overtimeAmount: items.overtimeAmount,
      bonusAmount: items.bonusAmount,
      benefitsAmount: items.benefitsAmount,
      taxableMileageAmount: items.taxableMileageAmount,
      taxableTravelAmount: items.taxableTravelAmount,
      taxFreeMileageAmount: items.taxFreeMileageAmount,
      taxFreeTravelAmount: items.taxFreeTravelAmount,
      holidayPayRate: employee.holidayPayMode === "PERCENT_12" ? Number(employee.holidayPayRate) : 0,
      pensionRate: Number(employee.pensionRate),
      tax,
      youthBaseUsed: await youthBaseUsedInMonth(db, { employeeId: employee.id, periodYear, periodMonth, excludeEntryId: options.excludeEntryId })
    },
    (params) => lookupTableTax(params, db)
  );
};

/** The SalaryEntry columns for a calculation. */
export const entryDataFrom = (result: PayrollResult, items: SalaryItems) => {
  const payrollDate = day(items.payrollDate);
  return {
    payrollDate,
    periodFrom: items.periodFrom ? day(items.periodFrom) : null,
    periodTo: items.periodTo ? day(items.periodTo) : null,
    periodYear: payrollDate.getUTCFullYear(),
    periodMonth: payrollDate.getUTCMonth() + 1,
    grossSalary: result.baseSalary,
    hours: result.hours,
    hourlyRate: result.hourlyRate,
    bonusAmount: result.bonusAmount,
    overtimeAmount: result.overtimeAmount,
    benefitsAmount: result.benefitsAmount,
    holidayPayAmount: result.holidayPayAmount,
    taxableMileageAmount: result.taxableMileageAmount,
    taxableTravelAmount: result.taxableTravelAmount,
    taxFreeMileageAmount: result.taxFreeMileageAmount,
    taxFreeTravelAmount: result.taxFreeTravelAmount,
    taxableGross: result.taxableGross,
    preliminaryTaxRate: Math.round(result.effectiveTaxRate * 1_000_000) / 1_000_000,
    preliminaryTaxAmount: result.taxAmount,
    oneOffTaxAmount: result.oneOffTaxAmount,
    taxMode: result.taxMode,
    taxTable: result.taxTable !== null ? String(result.taxTable) : null,
    taxColumn: result.taxColumn,
    employerContributionRate: Math.round(result.contributionRate * 1_000_000) / 1_000_000,
    employerContributionAmount: result.contributionAmount,
    contributionCategory: result.contributionCategory,
    pensionRate: result.pensionRate,
    pensionAmount: result.pensionAmount,
    netSalary: result.netPay,
    calculationJson: JSON.stringify({ explanation: result.explanation, warnings: result.warnings }),
    notes: items.notes?.trim() || null
  };
};

/** The items a saved entry was made from, so it can be recalculated. */
export const itemsOfEntry = (entry: {
  payrollDate: Date;
  periodFrom: Date | null;
  periodTo: Date | null;
  grossSalary: unknown;
  hours: unknown;
  hourlyRate: unknown;
  overtimeAmount: unknown;
  bonusAmount: unknown;
  benefitsAmount: unknown;
  taxableMileageAmount: unknown;
  taxableTravelAmount: unknown;
  taxFreeMileageAmount: unknown;
  taxFreeTravelAmount: unknown;
  notes: string | null;
}): SalaryItems => ({
  payrollDate: entry.payrollDate.toISOString().slice(0, 10),
  periodFrom: entry.periodFrom?.toISOString().slice(0, 10) ?? null,
  periodTo: entry.periodTo?.toISOString().slice(0, 10) ?? null,
  monthlySalary: num(entry.grossSalary),
  hours: num(entry.hours),
  hourlyRate: num(entry.hourlyRate),
  overtimeAmount: num(entry.overtimeAmount) ?? 0,
  bonusAmount: num(entry.bonusAmount) ?? 0,
  benefitsAmount: num(entry.benefitsAmount) ?? 0,
  taxableMileageAmount: num(entry.taxableMileageAmount) ?? 0,
  taxableTravelAmount: num(entry.taxableTravelAmount) ?? 0,
  taxFreeMileageAmount: num(entry.taxFreeMileageAmount) ?? 0,
  taxFreeTravelAmount: num(entry.taxFreeTravelAmount) ?? 0,
  notes: entry.notes
});

export const createSalaryDraft = async (params: { businessId: string; employeeId: string; items: SalaryItems }, db: PrismaClient = prisma) => {
  const employee = await db.employee.findFirst({ where: { id: params.employeeId, businessId: params.businessId } });
  if (!employee) throw new PayrollError("Employee not found.", 404);
  if (employee.status !== "ACTIVE") throw new PayrollError("The employee is inactive.");
  const result = await calculateForEmployee(db, employee, params.items);
  const entry = await db.salaryEntry.create({
    data: { businessId: params.businessId, employeeId: employee.id, status: "DRAFT", ...entryDataFrom(result, params.items) }
  });
  return { entry, result };
};

export const updateSalaryDraft = async (
  params: { businessId: string; salaryEntryId: string; items: Partial<SalaryItems> },
  db: PrismaClient = prisma
) => {
  const entry = await db.salaryEntry.findFirst({
    where: { id: params.salaryEntryId, businessId: params.businessId },
    include: { employee: true }
  });
  if (!entry) throw new PayrollError("Salary entry not found.", 404);
  if (entry.status !== "DRAFT") throw new PayrollError("Only a draft can be changed. Approved and paid salaries are fixed.");
  const items = { ...itemsOfEntry(entry), ...params.items } as SalaryItems;
  if (entry.employee.salaryType === "HOURLY") items.monthlySalary = null;
  const result = await calculateForEmployee(db, entry.employee, items, { excludeEntryId: entry.id });
  const updated = await db.salaryEntry.update({ where: { id: entry.id }, data: entryDataFrom(result, items) });
  return { entry: updated, result };
};

export const approveSalary = async (params: { businessId: string; salaryEntryId: string }, db: PrismaClient = prisma) => {
  const entry = await db.salaryEntry.findFirst({ where: { id: params.salaryEntryId, businessId: params.businessId } });
  if (!entry) throw new PayrollError("Salary entry not found.", 404);
  if (entry.status === "PAID") throw new PayrollError("The salary is already paid.");
  if (entry.status === "APPROVED") return entry;
  return db.salaryEntry.update({ where: { id: entry.id }, data: { status: "APPROVED", approvedAt: new Date() } });
};

/** Back to draft, for an approved salary that is not paid yet. */
export const reopenSalary = async (params: { businessId: string; salaryEntryId: string }, db: PrismaClient = prisma) => {
  const entry = await db.salaryEntry.findFirst({ where: { id: params.salaryEntryId, businessId: params.businessId } });
  if (!entry) throw new PayrollError("Salary entry not found.", 404);
  if (entry.status !== "APPROVED") throw new PayrollError("Only an approved salary that is not paid can be reopened.");
  return db.salaryEntry.update({ where: { id: entry.id }, data: { status: "DRAFT", approvedAt: null } });
};

export const deleteSalaryDraft = async (params: { businessId: string; salaryEntryId: string }, db: PrismaClient = prisma) => {
  const entry = await db.salaryEntry.findFirst({ where: { id: params.salaryEntryId, businessId: params.businessId } });
  if (!entry) throw new PayrollError("Salary entry not found.", 404);
  if (entry.status !== "DRAFT" || entry.transactionId) throw new PayrollError("Only a draft that was never booked can be deleted.");
  await db.payslip.deleteMany({ where: { salaryEntryId: entry.id } });
  await db.salaryEntry.delete({ where: { id: entry.id } });
};

const lastDayOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0));
const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Creates a draft for every active employee who has no salary in the month
 * yet, using their usual monthly salary (hourly staff get 0 hours to fill in).
 */
export const createMonthDrafts = async (
  params: { businessId: string; year: number; month: number; payDay: number },
  db: PrismaClient = prisma
) => {
  const employees = await db.employee.findMany({ where: { businessId: params.businessId, status: "ACTIVE" } });
  const existing = await db.salaryEntry.findMany({
    where: { businessId: params.businessId, periodYear: params.year, periodMonth: params.month },
    select: { employeeId: true }
  });
  const has = new Set(existing.map((entry) => entry.employeeId));
  const last = lastDayOfMonth(params.year, params.month).getUTCDate();
  const payDay = Math.min(Math.max(1, params.payDay), last);
  const created: string[] = [];
  const skipped: Array<{ employeeId: string; reason: string }> = [];

  for (const employee of employees) {
    if (has.has(employee.id)) continue;
    const items: SalaryItems = {
      payrollDate: `${params.year}-${pad(params.month)}-${pad(payDay)}`,
      periodFrom: `${params.year}-${pad(params.month)}-01`,
      periodTo: `${params.year}-${pad(params.month)}-${pad(last)}`,
      monthlySalary: employee.salaryType === "HOURLY" ? null : num(employee.monthlySalary) ?? 0,
      hours: employee.salaryType === "HOURLY" ? 0 : null,
      hourlyRate: employee.salaryType === "HOURLY" ? num(employee.hourlyRate) : null
    };
    try {
      const { entry } = await createSalaryDraft({ businessId: params.businessId, employeeId: employee.id, items }, db);
      created.push(entry.id);
    } catch (error) {
      skipped.push({ employeeId: employee.id, reason: error instanceof Error ? error.message : "Could not calculate." });
    }
  }
  return { created, skipped };
};

export type CalculationNotes = { explanation: Array<{ sv: string; en: string }>; warnings: Array<{ sv: string; en: string }> };

export const notesOf = (calculationJson: string | null): CalculationNotes => {
  if (!calculationJson) return { explanation: [], warnings: [] };
  try {
    const parsed = JSON.parse(calculationJson) as Partial<CalculationNotes>;
    return { explanation: parsed.explanation ?? [], warnings: parsed.warnings ?? [] };
  } catch {
    return { explanation: [], warnings: [] };
  }
};
