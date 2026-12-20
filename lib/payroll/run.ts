/**
 * One month's payroll run, as the "Run payroll" screen shows it: every
 * employee's salary for the month, where each one stands, the AGI totals,
 * the due date and whether the tax has been paid.
 */

import { prisma } from "@/lib/db";
import { asNumber, round2 } from "@/lib/accounting/math";
import { employeeReadiness } from "@/lib/payroll/employees";
import { serializeEntry } from "@/lib/payroll/http";
import { maskPersonnummer } from "@/lib/payroll/personnummer";
import { agiDueDate, SUPPORTED_PAYROLL_YEARS } from "@/lib/payroll/rules";
import { taxTableStatus } from "@/lib/payroll/tax-tables";

export const getPayrollMonth = async (businessId: string, year: number, month: number) => {
  const [employees, entries, declaration, tables] = await Promise.all([
    prisma.employee.findMany({ where: { businessId }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] }),
    prisma.salaryEntry.findMany({
      where: { businessId, periodYear: year, periodMonth: month },
      orderBy: [{ payrollDate: "asc" }, { createdAt: "asc" }]
    }),
    prisma.employerDeclaration.findUnique({
      where: { businessId_periodYear_periodMonth: { businessId, periodYear: year, periodMonth: month } }
    }),
    taxTableStatus(year)
  ]);

  const rows = employees
    .filter((employee) => employee.status === "ACTIVE" || entries.some((entry) => entry.employeeId === employee.id))
    .map((employee) => ({
      employee: {
        id: employee.id,
        fullName: `${employee.firstName} ${employee.lastName}`.trim(),
        personalNumber: maskPersonnummer(employee.personalNumber),
        salaryType: employee.salaryType,
        taxMode: employee.taxMode,
        taxTable: employee.taxTable,
        status: employee.status,
        missing: employeeReadiness(employee)
      },
      entries: entries.filter((entry) => entry.employeeId === employee.id).map(serializeEntry)
    }));

  const counted = entries.filter((entry) => entry.status !== "CANCELLED");
  const sum = (pick: (entry: (typeof entries)[number]) => unknown) => round2(counted.reduce((total, entry) => total + asNumber(pick(entry)), 0));
  const due = agiDueDate(year, month).toISOString().slice(0, 10);

  return {
    year,
    month,
    supportedYears: SUPPORTED_PAYROLL_YEARS,
    taxTables: tables ? { rowCount: tables.rowCount, importedAt: tables.importedAt.toISOString() } : null,
    rows,
    counts: {
      draft: entries.filter((entry) => entry.status === "DRAFT").length,
      approved: entries.filter((entry) => entry.status === "APPROVED").length,
      paid: entries.filter((entry) => entry.status === "PAID").length
    },
    totals: {
      taxableGross: sum((entry) => entry.taxableGross),
      tax: sum((entry) => entry.preliminaryTaxAmount),
      contributions: sum((entry) => entry.employerContributionAmount),
      net: sum((entry) => entry.netSalary),
      pension: sum((entry) => entry.pensionAmount)
    },
    dueDate: due,
    declaration: declaration
      ? {
          id: declaration.id,
          status: declaration.status,
          totalTax: asNumber(declaration.totalTax),
          totalContrib: asNumber(declaration.totalContrib),
          submittedAt: declaration.submittedAt?.toISOString() ?? null,
          paidAt: declaration.paidAt?.toISOString() ?? null,
          paymentTransactionId: declaration.paymentTransactionId
        }
      : null
  };
};

export type PayrollMonth = Awaited<ReturnType<typeof getPayrollMonth>>;
