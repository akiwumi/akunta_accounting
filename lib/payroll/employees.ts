/**
 * Employee settings: the input schema shared by the create and update
 * routes, and the checks that make a payroll possible.
 */

import { z } from "zod";

import { parsePersonnummer } from "@/lib/payroll/personnummer";
import { HOLIDAY_PAY_MODES, SALARY_TYPES, TAX_MODES } from "@/lib/payroll/rules";

const optionalText = (max: number) => z.string().trim().max(max).optional().nullable();
const money = z.number().finite().min(0).max(100_000_000);

export const employeeFields = {
  employeeNumber: optionalText(40),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(120).optional().nullable().or(z.literal("")),
  phone: optionalText(60),
  personalNumber: z
    .string()
    .trim()
    .min(10)
    .max(20)
    .refine((value) => parsePersonnummer(value) !== null, {
      message: "The personnummer is not valid. Write it as YYYYMMDD-NNNN."
    }),
  addressLine1: optionalText(180),
  addressLine2: optionalText(180),
  postalCode: optionalText(20),
  city: optionalText(80),
  country: z.string().trim().max(80).optional(),
  salaryType: z.enum(SALARY_TYPES).optional(),
  monthlySalary: money.optional().nullable(),
  hourlyRate: money.optional().nullable(),
  taxMode: z.enum(TAX_MODES).optional(),
  taxTable: z
    .string()
    .trim()
    .regex(/^(29|3\d|4[0-2])$/, "The tax table is a number from 29 to 42.")
    .optional()
    .nullable()
    .or(z.literal("")),
  taxColumn: z.number().int().min(1).max(6).optional().nullable(),
  taxAdjustmentRate: z.number().min(0).max(1).optional().nullable(),
  taxAdjustmentAmount: money.optional().nullable(),
  taxDecisionReference: optionalText(120),
  holidayPayMode: z.enum(HOLIDAY_PAY_MODES).optional(),
  holidayPayRate: z.number().min(0).max(0.5).optional(),
  pensionRate: z.number().min(0).max(1).optional(),
  workplaceAddress: optionalText(50),
  workplaceCity: optionalText(50),
  employmentStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable().or(z.literal("")),
  bankAccountName: optionalText(120),
  bankClearingNumber: optionalText(20),
  bankAccountNumber: optionalText(40),
  iban: optionalText(40),
  bic: optionalText(20)
};

export const createEmployeeSchema = z.object(employeeFields);
export const updateEmployeeSchema = z.object(employeeFields).partial().extend({
  status: z.enum(["ACTIVE", "INACTIVE"]).optional()
});

type EmployeeInput = Partial<z.infer<typeof createEmployeeSchema>> & { status?: "ACTIVE" | "INACTIVE" };

const blank = (value: string | null | undefined) => (value === undefined ? undefined : value?.trim() ? value.trim() : null);

/** Prisma data from validated input. Only the fields that were sent. */
export const employeeData = (input: EmployeeInput) => {
  const data: Record<string, unknown> = {};
  const set = (key: string, value: unknown) => {
    if (value !== undefined) data[key] = value;
  };
  set("employeeNumber", blank(input.employeeNumber));
  set("firstName", input.firstName?.trim());
  set("lastName", input.lastName?.trim());
  set("email", blank(input.email ?? undefined));
  set("phone", blank(input.phone));
  if (input.personalNumber !== undefined) {
    // Stored in the twelve-digit form with a hyphen, the form the AGI and the payslip use.
    const parsed = parsePersonnummer(input.personalNumber);
    set("personalNumber", parsed ? `${parsed.twelveDigits.slice(0, 8)}-${parsed.twelveDigits.slice(8)}` : input.personalNumber.trim());
  }
  set("addressLine1", blank(input.addressLine1));
  set("addressLine2", blank(input.addressLine2));
  set("postalCode", blank(input.postalCode));
  set("city", blank(input.city));
  set("country", input.country?.trim() || undefined);
  set("salaryType", input.salaryType);
  set("monthlySalary", input.monthlySalary);
  set("hourlyRate", input.hourlyRate);
  set("taxMode", input.taxMode);
  set("taxTable", input.taxTable === undefined ? undefined : input.taxTable || null);
  set("taxColumn", input.taxColumn);
  set("taxAdjustmentRate", input.taxAdjustmentRate);
  set("taxAdjustmentAmount", input.taxAdjustmentAmount);
  set("taxDecisionReference", blank(input.taxDecisionReference));
  set("holidayPayMode", input.holidayPayMode);
  set("holidayPayRate", input.holidayPayRate);
  set("pensionRate", input.pensionRate);
  set("workplaceAddress", blank(input.workplaceAddress));
  set("workplaceCity", blank(input.workplaceCity));
  if (input.employmentStart !== undefined) {
    set("employmentStart", input.employmentStart ? new Date(`${input.employmentStart}T00:00:00.000Z`) : null);
  }
  set("bankAccountName", blank(input.bankAccountName));
  set("bankClearingNumber", blank(input.bankClearingNumber));
  set("bankAccountNumber", blank(input.bankAccountNumber));
  set("iban", blank(input.iban));
  set("bic", blank(input.bic));
  set("status", input.status);
  return data;
};

/** What is missing before this employee can be paid, in plain words. */
export const employeeReadiness = (employee: {
  salaryType: string;
  monthlySalary: unknown;
  hourlyRate: unknown;
  taxMode: string;
  taxTable: string | null;
  taxAdjustmentRate: unknown;
  taxAdjustmentAmount: unknown;
  bankAccountNumber: string | null;
  iban: string | null;
  workplaceAddress: string | null;
}) => {
  const missing: Array<{ sv: string; en: string }> = [];
  if (employee.salaryType === "HOURLY" ? employee.hourlyRate === null : employee.monthlySalary === null) {
    missing.push({ sv: "Lön saknas", en: "Pay is missing" });
  }
  if (employee.taxMode === "TABLE" && !employee.taxTable) missing.push({ sv: "Skattetabell saknas", en: "Tax table is missing" });
  if (employee.taxMode === "ADJUSTED_PERCENT" && employee.taxAdjustmentRate === null) missing.push({ sv: "Procent från jämkningsbeslutet saknas", en: "Rate from the adjustment decision is missing" });
  if (employee.taxMode === "ADJUSTED_AMOUNT" && employee.taxAdjustmentAmount === null) missing.push({ sv: "Belopp från jämkningsbeslutet saknas", en: "Amount from the adjustment decision is missing" });
  if (!employee.bankAccountNumber && !employee.iban) missing.push({ sv: "Bankkonto saknas", en: "Bank account is missing" });
  return missing;
};
