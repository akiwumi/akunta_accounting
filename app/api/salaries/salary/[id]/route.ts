import { NextResponse } from "next/server";

import { requireAuthContext } from "@/lib/auth/context";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady, prisma } from "@/lib/db";
import { payrollErrorResponse, readJson, serializeEntry } from "@/lib/payroll/http";
import { deleteSalaryDraft, salaryItemsSchema, updateSalaryDraft } from "@/lib/payroll/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await context.params;
    const entry = await prisma.salaryEntry.findFirst({ where: { id, businessId } });
    if (!entry) return NextResponse.json({ error: "Salary entry not found." }, { status: 404 });
    return NextResponse.json({ salaryEntry: serializeEntry(entry) });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** PATCH /api/salaries/salary/[id]: change a draft. It is recalculated. */
export async function PATCH(request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await context.params;
    const items = salaryItemsSchema.partial().parse(await readJson(request));
    const { entry } = await updateSalaryDraft({ businessId, salaryEntryId: id, items });
    return NextResponse.json({ salaryEntry: serializeEntry(entry) });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** DELETE /api/salaries/salary/[id]: remove a draft that was never booked. */
export async function DELETE(_request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await context.params;
    await deleteSalaryDraft({ businessId, salaryEntryId: id });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
