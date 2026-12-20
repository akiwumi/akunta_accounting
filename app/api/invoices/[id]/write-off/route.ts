/**
 * POST /api/invoices/[id]/write-off
 *
 * Konstaterad kundförlust on an invoice booked when issued (fakturametoden):
 * writes off what the customer still owes, with the VAT on it, on `date`.
 * DELETE takes the write-off back with reversing entries. See writeOffInvoice
 * in lib/invoices/accrual.ts.
 */

import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/lib/db";
import { undoWriteOff, writeOffInvoice } from "@/lib/invoices/accrual";
import { parseIsoDate, stockholmToday } from "@/lib/invoices/dates";
import {
  accrualErrorResponse,
  authOrNull,
  jsonError,
  postingErrorResponse,
  requestText,
  unauthorized,
  zodMessage
} from "@/lib/invoices/http";

const schema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().max(500).optional()
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const auth = await authOrNull();
  if (!auth) return unauthorized();
  const t = await requestText();

  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return jsonError(zodMessage(parsed.error), 422);
  const date = parseIsoDate(parsed.data.date);
  if (!date) return jsonError(t("Ogiltigt datum.", "Invalid date."), 400);
  if (date > stockholmToday()) {
    return jsonError(t("Datumet kan inte ligga i framtiden.", "The date cannot be in the future."), 400);
  }

  try {
    const result = await writeOffInvoice(prisma, {
      businessId: auth.businessId,
      invoiceId: (await props.params).id,
      date,
      userId: auth.userId,
      reason: parsed.data.reason
    });
    return NextResponse.json({ amount: result.amount, verificationNumbers: result.transactions.map((row) => row.verificationNumber) }, { status: 201 });
  } catch (error) {
    const mapped = accrualErrorResponse(error, t) ?? postingErrorResponse(error, t);
    if (mapped) return mapped;
    throw error;
  }
}

export async function DELETE(_request: Request, props: { params: Promise<{ id: string }> }) {
  const auth = await authOrNull();
  if (!auth) return unauthorized();
  const t = await requestText();
  try {
    return NextResponse.json(
      await undoWriteOff(prisma, { businessId: auth.businessId, invoiceId: (await props.params).id, userId: auth.userId })
    );
  } catch (error) {
    const mapped = accrualErrorResponse(error, t) ?? postingErrorResponse(error, t);
    if (mapped) return mapped;
    throw error;
  }
}
