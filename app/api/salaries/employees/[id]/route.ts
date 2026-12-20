import { NextResponse } from "next/server";

import { requireAuthContext } from "@/lib/auth/context";
import { Roles } from "@/lib/auth/roles";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady, prisma } from "@/lib/db";
import { employeeData, employeeReadiness, updateEmployeeSchema } from "@/lib/payroll/employees";
import { payrollErrorResponse, readJson, serializeEmployee, serializeEntry } from "@/lib/payroll/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET /api/salaries/employees/[id]
 * ?full=1 returns the full personnummer and bank account, for the edit form.
 * Viewers always get them masked.
 */
export async function GET(request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId, role } = await requireAuthContext();
    const { id } = await context.params;
    const full = new URL(request.url).searchParams.get("full") === "1" && role !== Roles.VIEWER;
    const employee = await prisma.employee.findFirst({
      where: { id, businessId },
      include: { salaryEntries: { orderBy: [{ payrollDate: "desc" }, { createdAt: "desc" }] } }
    });
    if (!employee) return NextResponse.json({ error: "Employee not found." }, { status: 404 });
    return NextResponse.json({
      employee: { ...serializeEmployee(employee, { full }), missing: employeeReadiness(employee) },
      salaryEntries: employee.salaryEntries.map(serializeEntry)
    });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** PATCH /api/salaries/employees/[id]: change settings. Already approved salaries keep their amounts. */
export async function PATCH(request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await context.params;
    const input = updateEmployeeSchema.parse(await readJson(request));
    const existing = await prisma.employee.findFirst({ where: { id, businessId }, select: { id: true } });
    if (!existing) return NextResponse.json({ error: "Employee not found." }, { status: 404 });
    const employee = await prisma.employee.update({ where: { id }, data: employeeData(input) });
    return NextResponse.json({ employee: { ...serializeEmployee(employee), missing: employeeReadiness(employee) } });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** DELETE /api/salaries/employees/[id]: only for an employee who was never paid. */
export async function DELETE(_request: Request, context: RouteContext) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await context.params;
    const employee = await prisma.employee.findFirst({
      where: { id, businessId },
      select: { id: true, _count: { select: { salaryEntries: true, expenses: true } } }
    });
    if (!employee) return NextResponse.json({ error: "Employee not found." }, { status: 404 });
    if (employee._count.salaryEntries > 0 || employee._count.expenses > 0) {
      return NextResponse.json(
        { error: "The employee has salaries or expenses, which must be kept. Set the employee to inactive instead." },
        { status: 409 }
      );
    }
    await prisma.employee.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
