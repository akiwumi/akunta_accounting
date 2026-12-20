import { NextResponse } from "next/server";

import { reconciliationErrorResponse } from "@/app/api/reconciliation/errors";
import { writeLedgerAudit } from "@/lib/accounting/ledger";
import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { ReconciliationError } from "@/lib/reconciliation/errors";
import { toRuleView } from "@/lib/reconciliation/rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/reconciliation/rules: the remembered booking choices. */
export async function GET() {
  try {
    const { businessId } = await requireAuthContext();
    const rules = await prisma.bankRule.findMany({ where: { businessId }, orderBy: [{ timesUsed: "desc" }, { pattern: "asc" }] });
    return NextResponse.json({ rules: rules.map(toRuleView) });
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}

/** DELETE /api/reconciliation/rules?id=...: forget a remembered choice. Nothing booked is changed. */
export async function DELETE(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new ReconciliationError("INPUT", "Which rule should be forgotten?");
    const rule = await prisma.bankRule.findFirst({ where: { id, businessId } });
    if (!rule) throw new ReconciliationError("NOT_FOUND", "The rule was not found.", 404);
    await prisma.$transaction(async (tx) => {
      await tx.bankRule.delete({ where: { id: rule.id } });
      await writeLedgerAudit(tx, {
        businessId,
        userId,
        entityType: "BankRule",
        entityId: rule.id,
        action: "DELETE",
        before: toRuleView(rule)
      });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}
