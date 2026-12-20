import { NextResponse } from "next/server";
import { z } from "zod";

import { reconciliationErrorResponse } from "@/app/api/reconciliation/errors";
import { requireAuthContext } from "@/lib/auth/context";
import { ReconciliationError } from "@/lib/reconciliation/errors";
import { saveStatementBalance } from "@/lib/reconciliation/finalize";
import { buildBalanceCheck } from "@/lib/reconciliation/workspace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  closingBalance: z.number().finite().min(-1_000_000_000).max(1_000_000_000)
});

/** GET /api/reconciliation/balance: bank per statement against account 1930, with the difference explained. */
export async function GET() {
  try {
    const { businessId } = await requireAuthContext();
    return NextResponse.json({ balance: await buildBalanceCheck(businessId) });
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}

/** POST /api/reconciliation/balance: the closing balance the statement shows for a date. */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ReconciliationError("INPUT", parsed.error.issues[0]?.message ?? "Invalid request.");
    const date = new Date(`${parsed.data.date}T00:00:00.000Z`);
    if (Number.isNaN(date.valueOf())) throw new ReconciliationError("INPUT", "Choose a valid date.");
    await saveStatementBalance({ businessId, userId, date, closingBalance: parsed.data.closingBalance });
    return NextResponse.json({ balance: await buildBalanceCheck(businessId) }, { status: 201 });
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}
