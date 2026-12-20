import { NextResponse } from "next/server";
import { z } from "zod";

import { reconciliationErrorResponse } from "@/app/api/reconciliation/errors";
import { writeLedgerAudit } from "@/lib/accounting/ledger";
import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { dedupeKeys } from "@/lib/reconciliation/dedupe";
import { ReconciliationError } from "@/lib/reconciliation/errors";
import { loadWorkspace } from "@/lib/reconciliation/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const lineSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().trim().min(1).max(500),
  amount: z.number().finite().refine((value) => value !== 0, "The amount cannot be zero."),
  reference: z.string().trim().max(120).optional(),
  counterparty: z.string().trim().max(200).optional()
});

/** GET /api/reconciliation/lines: the whole reconciliation workspace (lines, suggestions, progress, balance check). */
export async function GET() {
  try {
    const { businessId } = await requireAuthContext();
    return NextResponse.json(await loadWorkspace(businessId));
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}

/** POST /api/reconciliation/lines: add one statement line by hand (for a bank that has no export). */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const parsed = lineSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ReconciliationError("INPUT", parsed.error.issues[0]?.message ?? "Invalid request.");
    const { date, description, amount, reference, counterparty } = parsed.data;
    const day = new Date(`${date}T00:00:00.000Z`);

    // Same fingerprint as an import, so the line is not added twice by a later import.
    const sameDay = await prisma.bankStatementLine.count({
      where: { businessId, bookingDate: day, amount, description }
    });
    const key = dedupeKeys(Array.from({ length: sameDay + 1 }, () => ({ date: day, amount, description }))).pop()!;

    const exists = await prisma.bankStatementLine.findFirst({ where: { businessId, dedupeKey: key }, select: { id: true } });
    if (exists) throw new ReconciliationError("INPUT", "A line with that date, text and amount is already there.", 409);

    const line = await prisma.bankStatementLine.create({
      data: {
        businessId,
        txnDate: day,
        bookingDate: day,
        description,
        amount,
        reference: reference || null,
        counterparty: counterparty || null,
        currency: "SEK",
        dedupeKey: key,
        status: "UNMATCHED"
      }
    });
    await writeLedgerAudit(prisma, {
      businessId,
      userId,
      entityType: "BankStatementLine",
      entityId: line.id,
      action: "CREATE",
      after: { date, description, amount }
    });
    return NextResponse.json({ id: line.id }, { status: 201 });
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}
