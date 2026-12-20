import { NextResponse } from "next/server";

import { requireAuthContext } from "@/lib/auth/context";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady } from "@/lib/db";
import { payrollErrorResponse, serializeEntry } from "@/lib/payroll/http";
import { approveSalary, reopenSalary } from "@/lib/payroll/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/** POST: approve a draft, which freezes its amounts. */
export async function POST(_request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await context.params;
    const entry = await approveSalary({ businessId, salaryEntryId: id });
    return NextResponse.json({ salaryEntry: serializeEntry(entry) });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** DELETE: take back the approval of a salary that is not paid yet. */
export async function DELETE(_request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await context.params;
    const entry = await reopenSalary({ businessId, salaryEntryId: id });
    return NextResponse.json({ salaryEntry: serializeEntry(entry) });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
