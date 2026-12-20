import { NextResponse } from "next/server";

import { reconciliationErrorResponse } from "@/app/api/reconciliation/errors";
import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { buildSuggestions, releaseCancelledMatches } from "@/lib/reconciliation/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/reconciliation/suggestions[?lineId=...]
 *
 * Suggested matches for the open bank lines (or one of them): booked entries
 * on 1930, unpaid invoices and unbooked receipts, best first.
 */
export async function GET(request: Request) {
  try {
    const { businessId } = await requireAuthContext();
    const lineId = new URL(request.url).searchParams.get("lineId");
    await releaseCancelledMatches(businessId);
    const rows = await prisma.bankStatementLine.findMany({
      where: { businessId, status: "UNMATCHED", ...(lineId ? { id: lineId } : {}) },
      orderBy: [{ bookingDate: "asc" }, { txnDate: "asc" }],
      take: 1000
    });
    const suggestions = await buildSuggestions(businessId, rows);
    return NextResponse.json({
      lines: rows.map((row) => ({ lineId: row.id, suggestions: suggestions.get(row.id) ?? [] }))
    });
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}
