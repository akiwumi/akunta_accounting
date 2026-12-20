/**
 * POST /api/invoices/[id]/cancel
 *
 * Makulering: cancels an invoice nothing has been paid, credited, written
 * off or requested on. Under fakturametoden its issue entries are cancelled
 * with reversing entries; nothing is deleted. A sent invoice is normally
 * corrected with a credit note instead. See cancelInvoice in
 * lib/invoices/accrual.ts.
 */

import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/lib/db";
import { cancelInvoice } from "@/lib/invoices/accrual";
import {
  accrualErrorResponse,
  authOrNull,
  jsonError,
  postingErrorResponse,
  requestText,
  unauthorized,
  zodMessage
} from "@/lib/invoices/http";

const schema = z.object({ reason: z.string().trim().max(500).optional() });

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const auth = await authOrNull();
  if (!auth) return unauthorized();
  const t = await requestText();

  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return jsonError(zodMessage(parsed.error), 422);

  try {
    const result = await cancelInvoice(prisma, {
      businessId: auth.businessId,
      invoiceId: (await props.params).id,
      userId: auth.userId,
      reason: parsed.data.reason
    });
    return NextResponse.json(result);
  } catch (error) {
    const mapped = accrualErrorResponse(error, t) ?? postingErrorResponse(error, t);
    if (mapped) return mapped;
    throw error;
  }
}
