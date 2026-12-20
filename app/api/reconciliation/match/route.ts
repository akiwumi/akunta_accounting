import { NextResponse } from "next/server";
import { z } from "zod";

import { reconciliationErrorResponse } from "@/app/api/reconciliation/errors";
import { requireAuthContext } from "@/lib/auth/context";
import {
  acceptSureMatches,
  bookReceipt,
  ignoreLine,
  matchToTransaction,
  payInvoice,
  reopenLine
} from "@/lib/reconciliation/finalize";
import { ReconciliationError } from "@/lib/reconciliation/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const id = z.string().min(1).max(64);

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("transaction"), lineId: id, transactionId: id }),
  z.object({ action: z.literal("invoice"), lineId: id, invoiceId: id }),
  z.object({ action: z.literal("receipt"), lineId: id, receiptId: id }),
  z.object({ action: z.literal("ignore"), lineId: id, reason: z.string().trim().min(1).max(300) }),
  z.object({ action: z.literal("reopen"), lineId: id }),
  z.object({ action: z.literal("accept_sure") })
]);

/**
 * POST /api/reconciliation/match
 *
 *   transaction  link the line to an entry already booked on 1930
 *   invoice      register the line as a payment on an unpaid invoice
 *   receipt      book an unbooked receipt on the line's date
 *   ignore       leave the line out of the books, with a reason
 *   reopen       put the line back on the to-do list (a booking made from the
 *                line is cancelled with a correcting entry)
 *   accept_sure  accept every high-confidence suggestion at once
 */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ReconciliationError("INPUT", parsed.error.issues[0]?.message ?? "Invalid request.");
    const body = parsed.data;
    const actor = { businessId, userId };

    switch (body.action) {
      case "transaction":
        return NextResponse.json(await matchToTransaction({ ...actor, lineId: body.lineId, transactionId: body.transactionId }));
      case "invoice":
        return NextResponse.json(await payInvoice({ ...actor, lineId: body.lineId, invoiceId: body.invoiceId }), { status: 201 });
      case "receipt":
        return NextResponse.json(await bookReceipt({ ...actor, lineId: body.lineId, receiptId: body.receiptId }), { status: 201 });
      case "ignore":
        await ignoreLine({ ...actor, lineId: body.lineId, reason: body.reason });
        return NextResponse.json({ ok: true });
      case "reopen":
        return NextResponse.json(await reopenLine({ ...actor, lineId: body.lineId }));
      case "accept_sure":
        return NextResponse.json(await acceptSureMatches(actor));
    }
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}
