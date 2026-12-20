import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAuthContext } from "@/lib/auth/context";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady, prisma } from "@/lib/db";
import { payrollErrorResponse, readJson } from "@/lib/payroll/http";
import { voidSalaryPayment } from "@/lib/payroll/posting";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

const schema = z.object({ reason: z.string().trim().min(3).max(500) });

/**
 * POST /api/salaries/salary/[id]/void
 * Cancels a booked salary. The original verification stays in the ledger and
 * a reversing verification is booked. The salary goes back to draft.
 */
export async function POST(request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId, userId } = await requireAuthContext();
    const { id } = await context.params;
    const { reason } = schema.parse(await readJson(request));
    const result = await prisma.$transaction((tx) => voidSalaryPayment(tx, { businessId, userId, salaryEntryId: id, reason }));
    return NextResponse.json({
      reversalId: result.reversal.id,
      reversalVerificationNumber: result.reversal.verificationNumber
    });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
