import { NextResponse } from "next/server";

import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { writeLedgerAudit } from "@/lib/accounting/ledger";
import { payrollErrorResponse } from "@/lib/payroll/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/payroll/declarations/[id]/submit
 *
 * Records that the AGI has been filed in Skatteverket's e-service. Akunta
 * does not send it itself: Skatteverket's API for the AGI needs an agreement
 * and testing that Akunta does not have yet. The user uploads the XML file
 * (or types the figures) at skatteverket.se and then marks it filed here.
 * DELETE takes the mark back.
 */
export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const { id } = await props.params;
    const declaration = await prisma.employerDeclaration.findFirst({ where: { id, businessId } });
    if (!declaration) return NextResponse.json({ error: "Declaration not found." }, { status: 404 });
    if (declaration.status === "FILED" || declaration.status === "SUBMITTED") {
      return NextResponse.json({ error: "Already marked as filed." }, { status: 409 });
    }
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.employerDeclaration.update({
        where: { id: declaration.id },
        data: { status: "FILED", submittedAt: new Date() }
      });
      await writeLedgerAudit(tx, {
        businessId,
        userId,
        entityType: "EmployerDeclaration",
        entityId: row.id,
        action: "AGI_FILED",
        after: { periodYear: row.periodYear, periodMonth: row.periodMonth, totalTax: row.totalTax.toString(), totalContrib: row.totalContrib.toString() }
      });
      return row;
    });
    return NextResponse.json({ id: updated.id, status: updated.status, submittedAt: updated.submittedAt?.toISOString() ?? null });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

export async function DELETE(_request: Request, props: { params: Promise<{ id: string }> }) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const { id } = await props.params;
    const declaration = await prisma.employerDeclaration.findFirst({ where: { id, businessId } });
    if (!declaration) return NextResponse.json({ error: "Declaration not found." }, { status: 404 });
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.employerDeclaration.update({ where: { id }, data: { status: "DRAFT", submittedAt: null } });
      await writeLedgerAudit(tx, { businessId, userId, entityType: "EmployerDeclaration", entityId: id, action: "AGI_UNFILED" });
      return row;
    });
    return NextResponse.json({ id: updated.id, status: updated.status });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
