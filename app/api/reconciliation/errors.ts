import { NextResponse } from "next/server";

import { AccountError } from "@/lib/accounting/accounts";
import { JournalError } from "@/lib/accounting/journal";
import { ledgerErrorResponse } from "@/lib/accounting/ledger";
import { ForbiddenError, UnauthorizedError } from "@/lib/auth/context";
import { InvoicePaymentError } from "@/lib/invoices/payments";
import { ReconciliationError } from "@/lib/reconciliation/errors";

/**
 * Maps a failure to a JSON response. `code` lets the page show the message in
 * the user's language; `error` is the English fallback.
 */
export const reconciliationErrorResponse = (error: unknown) => {
  if (error instanceof UnauthorizedError) return NextResponse.json({ error: "Unauthorized", code: "AUTH" }, { status: 401 });
  if (error instanceof ForbiddenError) {
    return NextResponse.json({ error: error.message, code: "FORBIDDEN" }, { status: 403 });
  }
  if (error instanceof ReconciliationError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof JournalError) {
    return NextResponse.json({ error: error.message, code: `JOURNAL_${error.code}` }, { status: error.status });
  }
  if (error instanceof AccountError) {
    return NextResponse.json({ error: error.message, code: `ACCOUNT_${error.code}` }, { status: error.status });
  }
  if (error instanceof InvoicePaymentError) {
    return NextResponse.json({ error: error.message, code: `INVOICE_${error.code}` }, { status: error.status });
  }
  const ledger = ledgerErrorResponse(error);
  if (ledger) {
    return NextResponse.json(
      { error: ledger.message, code: ledger.message.includes("locked") ? "LOCKED" : "LEDGER" },
      { status: ledger.status }
    );
  }
  console.error("[reconciliation]", error);
  return NextResponse.json({ error: "Something went wrong. Nothing was booked.", code: "SERVER" }, { status: 500 });
};
