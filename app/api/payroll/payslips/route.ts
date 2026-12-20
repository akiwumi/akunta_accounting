import { NextResponse } from "next/server";
import { z } from "zod";

import { asNumber } from "@/lib/accounting/math";
import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { payrollErrorResponse, readJson } from "@/lib/payroll/http";
import { recordPayslip } from "@/lib/payroll/payslips";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const generateSchema = z.object({ salaryEntryId: z.string().min(1) });

/** GET /api/payroll/payslips: payslips of this business, newest first. */
export async function GET() {
  try {
    const { businessId } = await requireAuthContext();
    const payslips = await prisma.payslip.findMany({ where: { businessId }, orderBy: { paymentDate: "desc" }, take: 500 });
    return NextResponse.json({
      payslips: payslips.map((payslip) => ({
        id: payslip.id,
        salaryEntryId: payslip.salaryEntryId,
        employeeId: payslip.employeeId,
        paymentDate: payslip.paymentDate.toISOString().slice(0, 10),
        taxableGross: asNumber(payslip.taxableGross),
        taxWithheld: asNumber(payslip.taxWithheld),
        netSalary: asNumber(payslip.netSalary),
        pdfUrl: `/api/payroll/payslips/${payslip.salaryEntryId}?format=pdf`
      }))
    });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** POST /api/payroll/payslips: records that a payslip was issued for a salary. The PDF is made on download. */
export async function POST(request: Request) {
  try {
    const { businessId } = await requireAuthContext();
    const { salaryEntryId } = generateSchema.parse(await readJson(request));
    const payslip = await recordPayslip(salaryEntryId, businessId);
    return NextResponse.json(
      { payslipId: payslip.id, salaryEntryId, pdfUrl: `/api/payroll/payslips/${salaryEntryId}?format=pdf` },
      { status: 201 }
    );
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
