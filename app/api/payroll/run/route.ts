import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { payrollErrorResponse, readJson } from "@/lib/payroll/http";
import { recordPayslip } from "@/lib/payroll/payslips";
import { bookSalaryPayment } from "@/lib/payroll/posting";
import { getPayrollMonth } from "@/lib/payroll/run";
import { approveSalary, createMonthDrafts } from "@/lib/payroll/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const periodSchema = z.object({
  year: z.coerce.number().int().min(2020).max(2099),
  month: z.coerce.number().int().min(1).max(12)
});

/** GET /api/payroll/run?year=2026&month=11: the month's payroll. */
export async function GET(request: Request) {
  try {
    const { businessId } = await requireAuthContext();
    const params = new URL(request.url).searchParams;
    const { year, month } = periodSchema.parse({ year: params.get("year"), month: params.get("month") });
    return NextResponse.json(await getPayrollMonth(businessId, year, month));
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

const actionSchema = z.discriminatedUnion("action", [
  periodSchema.extend({ action: z.literal("create_drafts"), payDay: z.number().int().min(1).max(31).default(25) }),
  periodSchema.extend({ action: z.literal("approve_all") }),
  periodSchema.extend({ action: z.literal("pay_all"), paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })
]);

/**
 * POST /api/payroll/run
 *  create_drafts: a draft for each active employee without a salary this month
 *  approve_all:   approve every draft
 *  pay_all:       book every approved salary as paid
 */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const input = actionSchema.parse(await readJson(request));
    const errors: Array<{ salaryEntryId?: string; employeeId?: string; message: string }> = [];

    if (input.action === "create_drafts") {
      const result = await createMonthDrafts({ businessId, year: input.year, month: input.month, payDay: input.payDay });
      errors.push(...result.skipped.map((skip) => ({ employeeId: skip.employeeId, message: skip.reason })));
    } else {
      const status = input.action === "approve_all" ? "DRAFT" : "APPROVED";
      const entries = await prisma.salaryEntry.findMany({
        where: { businessId, periodYear: input.year, periodMonth: input.month, status },
        select: { id: true }
      });
      for (const entry of entries) {
        try {
          if (input.action === "approve_all") {
            await approveSalary({ businessId, salaryEntryId: entry.id });
          } else {
            const paymentDate = input.paymentDate ? new Date(`${input.paymentDate}T00:00:00.000Z`) : undefined;
            await prisma.$transaction((tx) => bookSalaryPayment(tx, { businessId, userId, salaryEntryId: entry.id, paymentDate }));
            await recordPayslip(entry.id, businessId);
          }
        } catch (error) {
          errors.push({ salaryEntryId: entry.id, message: error instanceof Error ? error.message : "Failed." });
        }
      }
    }

    return NextResponse.json({ ...(await getPayrollMonth(businessId, input.year, input.month)), errors });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
