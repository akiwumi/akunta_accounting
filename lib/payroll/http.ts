/**
 * Shared pieces for the payroll API routes: error responses and the JSON
 * shape of employees and salary entries. Personnummer and bank account
 * numbers leave the server masked unless a route asks for the full value.
 */

import { type Employee, type SalaryEntry } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { asNumber } from "@/lib/accounting/math";
import { ledgerErrorResponse } from "@/lib/accounting/ledger";
import { ForbiddenError, UnauthorizedError } from "@/lib/auth/context";
import { AgiXmlError } from "@/lib/payroll/agi-xml";
import { PayrollInputError } from "@/lib/payroll/calculate";
import { maskAccountNumber, maskPersonnummer } from "@/lib/payroll/personnummer";
import { PayrollRuleError } from "@/lib/payroll/rules";
import { notesOf } from "@/lib/payroll/service";
import { TaxTableError } from "@/lib/payroll/tax-tables";

export const payrollErrorResponse = (error: unknown) => {
  if (error instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (error instanceof ForbiddenError) return NextResponse.json({ error: error.message, code: error.code }, { status: 403 });
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid request.", code: "INPUT" }, { status: 422 });
  }
  if (error instanceof PayrollInputError || error instanceof PayrollRuleError || error instanceof AgiXmlError) {
    return NextResponse.json({ error: error.message, code: "INPUT" }, { status: 422 });
  }
  if (error instanceof TaxTableError) {
    return NextResponse.json({ error: error.message, code: "TAX_TABLE" }, { status: 502 });
  }
  const ledger = ledgerErrorResponse(error);
  if (ledger) return NextResponse.json({ error: ledger.message }, { status: ledger.status });
  // Never log request data here: it can hold personnummer.
  console.error("[payroll]", error instanceof Error ? error.name : "error");
  return NextResponse.json({ error: "Something went wrong. Nothing was saved." }, { status: 500 });
};

export const readJson = async (request: Request) => request.json().catch(() => ({}));

export const serializeEmployee = (employee: Employee, options: { full?: boolean } = {}) => ({
  id: employee.id,
  employeeNumber: employee.employeeNumber,
  firstName: employee.firstName,
  lastName: employee.lastName,
  fullName: `${employee.firstName} ${employee.lastName}`.trim(),
  email: employee.email,
  phone: employee.phone,
  personalNumber: options.full ? employee.personalNumber : maskPersonnummer(employee.personalNumber),
  addressLine1: employee.addressLine1,
  addressLine2: employee.addressLine2,
  postalCode: employee.postalCode,
  city: employee.city,
  country: employee.country,
  salaryType: employee.salaryType,
  monthlySalary: employee.monthlySalary === null ? null : asNumber(employee.monthlySalary),
  hourlyRate: employee.hourlyRate === null ? null : asNumber(employee.hourlyRate),
  taxMode: employee.taxMode,
  taxTable: employee.taxTable,
  taxColumn: employee.taxColumn,
  taxAdjustmentRate: employee.taxAdjustmentRate === null ? null : asNumber(employee.taxAdjustmentRate),
  taxAdjustmentAmount: employee.taxAdjustmentAmount === null ? null : asNumber(employee.taxAdjustmentAmount),
  taxDecisionReference: employee.taxDecisionReference,
  holidayPayMode: employee.holidayPayMode,
  holidayPayRate: asNumber(employee.holidayPayRate),
  pensionRate: asNumber(employee.pensionRate),
  workplaceAddress: employee.workplaceAddress,
  workplaceCity: employee.workplaceCity,
  employmentStart: employee.employmentStart?.toISOString().slice(0, 10) ?? null,
  bankAccountName: employee.bankAccountName,
  bankClearingNumber: employee.bankClearingNumber,
  bankAccountNumber: options.full ? employee.bankAccountNumber : employee.bankAccountNumber ? maskAccountNumber(employee.bankAccountNumber) : null,
  iban: options.full ? employee.iban : employee.iban ? maskAccountNumber(employee.iban) : null,
  bic: employee.bic,
  status: employee.status
});

export type SerializedEmployee = ReturnType<typeof serializeEmployee>;

export const serializeEntry = (entry: SalaryEntry) => {
  const notes = notesOf(entry.calculationJson);
  return {
    id: entry.id,
    employeeId: entry.employeeId,
    payrollDate: entry.payrollDate.toISOString().slice(0, 10),
    periodFrom: entry.periodFrom?.toISOString().slice(0, 10) ?? null,
    periodTo: entry.periodTo?.toISOString().slice(0, 10) ?? null,
    periodYear: entry.periodYear,
    periodMonth: entry.periodMonth,
    grossSalary: asNumber(entry.grossSalary),
    hours: entry.hours === null ? null : asNumber(entry.hours),
    hourlyRate: entry.hourlyRate === null ? null : asNumber(entry.hourlyRate),
    overtimeAmount: asNumber(entry.overtimeAmount),
    bonusAmount: asNumber(entry.bonusAmount),
    benefitsAmount: asNumber(entry.benefitsAmount),
    holidayPayAmount: asNumber(entry.holidayPayAmount),
    taxableMileageAmount: asNumber(entry.taxableMileageAmount),
    taxableTravelAmount: asNumber(entry.taxableTravelAmount),
    taxFreeMileageAmount: asNumber(entry.taxFreeMileageAmount),
    taxFreeTravelAmount: asNumber(entry.taxFreeTravelAmount),
    taxableGross: asNumber(entry.taxableGross),
    preliminaryTaxRate: asNumber(entry.preliminaryTaxRate),
    preliminaryTaxAmount: asNumber(entry.preliminaryTaxAmount),
    oneOffTaxAmount: asNumber(entry.oneOffTaxAmount),
    taxMode: entry.taxMode,
    taxTable: entry.taxTable,
    taxColumn: entry.taxColumn,
    employerContributionRate: asNumber(entry.employerContributionRate),
    employerContributionAmount: asNumber(entry.employerContributionAmount),
    contributionCategory: entry.contributionCategory,
    pensionRate: asNumber(entry.pensionRate),
    pensionAmount: asNumber(entry.pensionAmount),
    netSalary: asNumber(entry.netSalary),
    status: entry.status,
    approvedAt: entry.approvedAt?.toISOString() ?? null,
    paidAt: entry.paidAt?.toISOString() ?? null,
    paymentReference: entry.paymentReference,
    notes: entry.notes,
    transactionId: entry.transactionId,
    explanation: notes.explanation,
    warnings: notes.warnings,
    createdAt: entry.createdAt.toISOString()
  };
};

export type SerializedEntry = ReturnType<typeof serializeEntry>;
