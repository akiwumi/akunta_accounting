import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAuthContext } from "@/lib/auth/context";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady, prisma } from "@/lib/db";
import { payrollErrorResponse, readJson, serializeEntry } from "@/lib/payroll/http";
import { bookSalaryPayment } from "@/lib/payroll/posting";
import { recordPayslip } from "@/lib/payroll/payslips";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const paySchema = z.object({
  paymentReference: z.string().trim().max(120).optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
});

/**
 * POST /api/salaries/salary/[id]/pay
 * Books an approved salary as paid: one verification with salary cost,
 * employer contributions, withheld tax and the net pay from 1930.
 */
export async function POST(request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId, userId } = await requireAuthContext();
    const { id } = await context.params;
    const payload = paySchema.parse(await readJson(request));
    const result = await prisma.$transaction((tx) =>
      bookSalaryPayment(tx, {
        businessId,
        userId,
        salaryEntryId: id,
        paymentDate: payload.paymentDate ? new Date(`${payload.paymentDate}T00:00:00.000Z`) : undefined,
        reference: payload.paymentReference
      })
    );
    await recordPayslip(id, businessId);
    return NextResponse.json({ salaryEntry: serializeEntry(result.entry), transactionId: result.transactionId });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
