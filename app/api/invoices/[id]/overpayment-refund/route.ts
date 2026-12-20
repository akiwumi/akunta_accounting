/**
 * POST /api/invoices/[id]/overpayment-refund
 *
 * Registers that what the customer paid beyond the invoice has been paid
 * back, on `paidOn` (fakturametoden: 1510 against the bank). See
 * refundOverpayment in lib/invoices/accrual.ts.
 */

import { NextResponse } from "next/server";
import { z } from "zod";

import { prisma } from "@/lib/db";
import { refundOverpayment } from "@/lib/invoices/accrual";
import { parseIsoDate, stockholmToday } from "@/lib/invoices/dates";
import { accrualErrorResponse, authOrNull, jsonError, postingErrorResponse, requestText, unauthorized } from "@/lib/invoices/http";

const schema = z.object({ paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const auth = await authOrNull();
  if (!auth) return unauthorized();
  const t = await requestText();

  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  const paidOn = parsed.success ? parseIsoDate(parsed.data.paidOn) : null;
  if (!paidOn) return jsonError(t("Ogiltigt datum.", "Invalid date."), 400);
  if (paidOn > stockholmToday()) {
    return jsonError(t("Utbetalningsdatumet kan inte ligga i framtiden.", "The payout date cannot be in the future."), 400);
  }

  try {
    const result = await refundOverpayment(prisma, { businessId: auth.businessId, invoiceId: (await props.params).id, paidOn });
    return NextResponse.json({ amount: result.amount, verificationNumber: result.transaction.verificationNumber }, { status: 201 });
  } catch (error) {
    const mapped = accrualErrorResponse(error, t) ?? postingErrorResponse(error, t);
    if (mapped) return mapped;
    throw error;
  }
}
