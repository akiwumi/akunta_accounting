import { NextResponse } from "next/server";

import { requireAuthContext } from "@/lib/auth/context";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady, prisma } from "@/lib/db";
import { createEmployeeSchema, employeeData, employeeReadiness } from "@/lib/payroll/employees";
import { payrollErrorResponse, readJson, serializeEmployee } from "@/lib/payroll/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/salaries/employees: the business's employees, personnummer masked. */
export async function GET() {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const employees = await prisma.employee.findMany({
      where: { businessId },
      orderBy: [{ status: "asc" }, { lastName: "asc" }, { firstName: "asc" }]
    });
    return NextResponse.json({
      employees: employees.map((employee) => ({ ...serializeEmployee(employee), missing: employeeReadiness(employee) }))
    });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** POST /api/salaries/employees: add an employee. */
export async function POST(request: Request) {
  if (!isPayrollPrismaReady()) return NextResponse.json({ error: PAYROLL_PRISMA_NOT_READY }, { status: 503 });
  try {
    const { businessId } = await requireAuthContext();
    const input = createEmployeeSchema.parse(await readJson(request));
    const data = employeeData(input);
    const employee = await prisma.employee.create({
      data: {
        businessId,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        personalNumber: String(data.personalNumber),
        ...data
      }
    });
    return NextResponse.json(
      { employee: { ...serializeEmployee(employee), missing: employeeReadiness(employee) } },
      { status: 201 }
    );
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
