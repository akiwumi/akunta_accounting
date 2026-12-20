import { NextResponse } from "next/server";
import { z } from "zod";

import { reconciliationErrorResponse } from "@/app/api/reconciliation/errors";
import { requireAuthContext } from "@/lib/auth/context";
import { BOOKING_CHOICES, type ChoiceId } from "@/lib/reconciliation/choices";
import { ReconciliationError } from "@/lib/reconciliation/errors";
import { bookLine } from "@/lib/reconciliation/finalize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const choiceIds = BOOKING_CHOICES.map((choice) => choice.id) as [ChoiceId, ...ChoiceId[]];

const schema = z.object({
  lineId: z.string().min(1).max(64),
  choice: z.enum(choiceIds),
  accountCode: z.string().trim().regex(/^\d{4}$/).optional().nullable(),
  vatRate: z.number().min(0).max(0.25).optional().nullable(),
  description: z.string().trim().max(200).optional().nullable(),
  remember: z.boolean().default(true)
});

/**
 * POST /api/reconciliation/book
 *
 * Books a bank line that matches nothing, from a plain-language choice such
 * as "Bank fee" or "Owner withdrawal". The choice is remembered for the next
 * line from the same payee unless `remember` is false.
 */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ReconciliationError("INPUT", parsed.error.issues[0]?.message ?? "Invalid request.");
    const result = await bookLine({ businessId, userId, ...parsed.data });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}
