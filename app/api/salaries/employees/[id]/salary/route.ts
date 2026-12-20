import { NextResponse } from "next/server";

import { requireAuthContext } from "@/lib/auth/context";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady } from "@/lib/db";
import { payrollErrorResponse, readJson, serializeEntry } from "@/lib/payroll/http";
import { createSalaryDraft, salaryItemsSchema } from "@/lib/payroll/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST /api/salaries/employees/[id]/salary
 * Creates a draft salary. Tax, contributions and holiday pay are worked out
 * from the employee's settings, the personnummer and the payment date.
 */
export async function POST(request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await context.params;
    const items = salaryItemsSchema.parse(await readJson(request));
    const { entry } = await createSalaryDraft({ businessId, employeeId: id, items });
    return NextResponse.json({ salaryEntry: serializeEntry(entry) }, { status: 201 });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
