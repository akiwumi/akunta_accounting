import { NextResponse } from "next/server";

import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { getRequestLocale } from "@/lib/i18n/locale";
import { payrollErrorResponse } from "@/lib/payroll/http";
import { buildPayslipData, renderPayslipPdf } from "@/lib/payroll/payslips";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/payroll/payslips/[salaryEntryId]
 * JSON by default, the PDF with ?format=pdf. ?lang=sv|en picks the language
 * of the payslip (default: the app language).
 */
export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const { businessId } = await requireAuthContext();
    const { id } = await props.params;
    const params = new URL(request.url).searchParams;
    const lang = params.get("lang");
    const locale = lang === "sv" || lang === "en" ? lang : await getRequestLocale();
    const exists = await prisma.salaryEntry.findFirst({ where: { id, businessId }, select: { id: true } });
    if (!exists) return NextResponse.json({ error: "Salary entry not found." }, { status: 404 });
    const data = await buildPayslipData(id, businessId, locale);

    if (params.get("format") === "pdf") {
      const pdf = renderPayslipPdf(data, locale);
      const slug = data.employeeName.normalize("NFD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
      return new Response(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="lonebesked-${data.periodTo.slice(0, 7)}-${slug || "anstalld"}.pdf"`,
          "Cache-Control": "private, no-store"
        }
      });
    }
    return NextResponse.json({ payslip: data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
