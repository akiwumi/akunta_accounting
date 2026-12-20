import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { payrollErrorResponse, readJson } from "@/lib/payroll/http";
import { calculateForEmployee, salaryItemsSchema } from "@/lib/payroll/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({ employeeId: z.string().min(1), salaryEntryId: z.string().optional(), items: salaryItemsSchema });

/** POST /api/payroll/preview: works out a salary without saving it. */
export async function POST(request: Request) {
  try {
    const { businessId } = await requireAuthContext();
    const input = schema.parse(await readJson(request));
    const employee = await prisma.employee.findFirst({ where: { id: input.employeeId, businessId } });
    if (!employee) return NextResponse.json({ error: "Employee not found." }, { status: 404 });
    const result = await calculateForEmployee(prisma, employee, input.items, { excludeEntryId: input.salaryEntryId });
    return NextResponse.json({ result });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
