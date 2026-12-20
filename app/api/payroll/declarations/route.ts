import { NextResponse } from "next/server";
import { z } from "zod";

import { asNumber } from "@/lib/accounting/math";
import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { buildDeclaration, saveDeclarationDraft } from "@/lib/payroll/declarations";
import { payrollErrorResponse, readJson } from "@/lib/payroll/http";
import { maskPersonnummer } from "@/lib/payroll/personnummer";
import { agiDueDate } from "@/lib/payroll/rules";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const draftSchema = z.object({
  year: z.number().int().min(2020).max(2099),
  month: z.number().int().min(1).max(12)
});

/** GET /api/payroll/declarations: every AGI month, newest first, with its due date. */
export async function GET() {
  try {
    const { businessId } = await requireAuthContext();
    const declarations = await prisma.employerDeclaration.findMany({
      where: { businessId },
      orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }]
    });
    return NextResponse.json({
      declarations: declarations.map((declaration) => ({
        id: declaration.id,
        periodYear: declaration.periodYear,
        periodMonth: declaration.periodMonth,
        status: declaration.status,
        totalGross: asNumber(declaration.totalGross),
        totalTax: asNumber(declaration.totalTax),
        totalContrib: asNumber(declaration.totalContrib),
        dueDate: agiDueDate(declaration.periodYear, declaration.periodMonth).toISOString().slice(0, 10),
        submittedAt: declaration.submittedAt?.toISOString() ?? null,
        paidAt: declaration.paidAt?.toISOString() ?? null
      }))
    });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** POST /api/payroll/declarations: build or refresh the AGI draft for a month. Personnummer are masked in the answer. */
export async function POST(request: Request) {
  try {
    const { businessId } = await requireAuthContext();
    const { year, month } = draftSchema.parse(await readJson(request));
    const declarationId = await saveDeclarationDraft(businessId, year, month);
    const payload = await buildDeclaration(businessId, year, month);
    return NextResponse.json(
      {
        declarationId,
        payload: { ...payload, lines: payload.lines.map((line) => ({ ...line, personalNumber: maskPersonnummer(line.personalNumber) })) }
      },
      { status: 201 }
    );
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
