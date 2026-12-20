import { LedgerError } from "@/lib/accounting/ledger";

export type ReconciliationErrorCode =
  | "NOT_FOUND"
  | "LINE_DONE"
  | "LINE_OPEN"
  | "CANDIDATE_GONE"
  | "ALREADY_LINKED"
  | "AMOUNT_DIFFERS"
  | "WRONG_DIRECTION"
  | "ACCOUNT"
  | "VAT_ACCOUNT"
  | "CURRENCY"
  | "REASON"
  | "REOPEN_PAYMENT"
  | "FILE"
  | "INPUT";

/**
 * A reconciliation request that cannot be carried out. `code` lets the page
 * show the message in the user's language; the message is the English fallback.
 */
export class ReconciliationError extends LedgerError {
  constructor(
    public readonly code: ReconciliationErrorCode,
    message: string,
    status = 422
  ) {
    super(message, status);
    this.name = "ReconciliationError";
  }
}
