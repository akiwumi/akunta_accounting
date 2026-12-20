/**
 * Reconciliation matching engine. Pure: the caller loads the candidates.
 *
 * A bank line can be settled by
 *   - an entry already booked on account 1930 (same amount, near in time),
 *   - an unpaid invoice (money in, matched on OCR or invoice number, amount,
 *     customer name), which then registers the payment,
 *   - a receipt that has not been booked yet (money out, matched on amount,
 *     date and shop name), which is then booked on the bank date.
 *
 * Every candidate is scored on amount, reference, date and text. Each
 * candidate is offered as the first suggestion for at most one line, so two
 * identical card payments do not both point at the same entry.
 */

import { round2 } from "@/lib/accounting/math";
import { extractReferences, normalizeReference, textSimilarity } from "@/lib/reconciliation/text";

export type MatchLine = {
  id: string;
  date: Date;
  amount: number;
  description: string;
  counterparty: string | null;
  reference: string | null;
};

export type TransactionCandidate = {
  kind: "transaction";
  id: string;
  date: Date;
  /** Effect on account 1930: debit minus credit. Positive is money in. */
  bankAmount: number;
  description: string;
  reference: string | null;
  verificationNumber: number;
};

export type InvoiceCandidate = {
  kind: "invoice";
  id: string;
  invoiceNumber: string;
  ocrReference: string | null;
  customerName: string;
  issueDate: Date;
  dueDate: Date | null;
  /** What the customer has left to pay. */
  remaining: number;
  currency: string;
};

export type ReceiptCandidate = {
  kind: "receipt";
  id: string;
  date: Date | null;
  /** Amount in SEK as far as it is known. */
  amount: number;
  /** True when the receipt is in another currency, so the SEK amount is approximate. */
  foreign: boolean;
  vendor: string | null;
  label: string;
  receiptNumber: string | null;
};

export type Candidate = TransactionCandidate | InvoiceCandidate | ReceiptCandidate;

export type Confidence = "high" | "medium" | "low";

export type MatchSuggestion = {
  lineId: string;
  kind: Candidate["kind"];
  candidateId: string;
  score: number;
  confidence: Confidence;
  /** Short machine-readable reasons; the page turns them into words. */
  reasons: MatchReason[];
  /** For an invoice paid in part: what the payment leaves to pay. */
  leavesToPay?: number;
};

export type MatchReason =
  | "amount_exact"
  | "amount_close"
  | "amount_part"
  | "reference"
  | "same_day"
  | "near_date"
  | "text"
  | "due_date";

const DAY = 24 * 60 * 60 * 1000;
const daysBetween = (a: Date, b: Date) => Math.round(Math.abs(a.getTime() - b.getTime()) / DAY);
const sameAmount = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);

const lineReferences = (line: MatchLine) =>
  new Set([...normalizeReference(line.reference), ...extractReferences(line.description, line.reference)]);

const referenceHit = (refs: Set<string>, ...values: Array<string | null | undefined>) =>
  values.some((value) => normalizeReference(value).some((ref) => refs.has(ref)));

/** How many days apart a booked entry may be and still be suggested. */
export const TRANSACTION_WINDOW_DAYS = 10;

const confidenceFor = (score: number): Confidence => (score >= 85 ? "high" : score >= 65 ? "medium" : "low");

export const MIN_SCORE = 50;

export const scoreTransaction = (line: MatchLine, txn: TransactionCandidate): MatchSuggestion | null => {
  if (!sameAmount(line.amount, txn.bankAmount)) return null;
  const days = daysBetween(line.date, txn.date);
  const refs = lineReferences(line);
  const hasRef = referenceHit(refs, txn.reference);
  if (days > TRANSACTION_WINDOW_DAYS && !hasRef) return null;
  if (days > 45) return null;
  const reasons: MatchReason[] = ["amount_exact"];
  let score = 55;
  if (days === 0) {
    score += 25;
    reasons.push("same_day");
  } else if (days <= 3) {
    score += 20 - days * 2;
    reasons.push("near_date");
  } else if (days <= TRANSACTION_WINDOW_DAYS) {
    score += 8 - Math.floor(days / 2);
    reasons.push("near_date");
  }
  if (hasRef) {
    score += 20;
    reasons.push("reference");
  }
  const similarity = Math.max(textSimilarity(line.description, txn.description), textSimilarity(line.counterparty, txn.description));
  if (similarity > 0) {
    score += Math.round(similarity * 15);
    if (similarity >= 0.5) reasons.push("text");
  }
  score = Math.min(100, score);
  return { lineId: line.id, kind: "transaction", candidateId: txn.id, score, confidence: confidenceFor(score), reasons };
};

export const scoreInvoice = (line: MatchLine, invoice: InvoiceCandidate): MatchSuggestion | null => {
  if (line.amount <= 0 || invoice.remaining <= 0) return null;
  const refs = lineReferences(line);
  const hasRef = referenceHit(refs, invoice.ocrReference, invoice.invoiceNumber);
  const exact = sameAmount(line.amount, invoice.remaining);
  const part = !exact && line.amount < invoice.remaining;
  if (!exact && !(part && hasRef)) return null;
  // Money cannot pay an invoice before it was issued (allow a day for time zones).
  if (line.date.getTime() < invoice.issueDate.getTime() - DAY) return null;

  const reasons: MatchReason[] = [exact ? "amount_exact" : "amount_part"];
  let score = exact ? 45 : 30;
  if (hasRef) {
    score += 45;
    reasons.push("reference");
  }
  const similarity = Math.max(textSimilarity(line.description, invoice.customerName), textSimilarity(line.counterparty, invoice.customerName));
  if (similarity > 0) {
    score += Math.round(similarity * 20);
    if (similarity >= 0.5) reasons.push("text");
  }
  if (invoice.dueDate && daysBetween(line.date, invoice.dueDate) <= 10) {
    score += 10;
    reasons.push("due_date");
  } else if (daysBetween(line.date, invoice.issueDate) > 120) {
    score -= 15;
  }
  score = Math.min(100, score);
  return {
    lineId: line.id,
    kind: "invoice",
    candidateId: invoice.id,
    score,
    confidence: confidenceFor(score),
    reasons,
    ...(part ? { leavesToPay: round2(invoice.remaining - line.amount) } : {})
  };
};

export const scoreReceipt = (line: MatchLine, receipt: ReceiptCandidate): MatchSuggestion | null => {
  if (line.amount >= 0 || receipt.amount <= 0) return null;
  const paid = Math.abs(line.amount);
  const exact = sameAmount(paid, receipt.amount);
  const close = !exact && receipt.foreign && Math.abs(paid - receipt.amount) / receipt.amount <= 0.04;
  if (!exact && !close) return null;
  const days = receipt.date ? daysBetween(line.date, receipt.date) : null;
  if (days !== null && days > 30) return null;

  const reasons: MatchReason[] = [exact ? "amount_exact" : "amount_close"];
  let score = exact ? 50 : 35;
  if (days === 0) {
    score += 20;
    reasons.push("same_day");
  } else if (days !== null && days <= 5) {
    score += 15 - days * 2;
    reasons.push("near_date");
  } else if (days !== null && days <= 30) {
    score += 2;
  }
  const similarity = Math.max(
    textSimilarity(line.description, receipt.vendor ?? receipt.label),
    textSimilarity(line.counterparty, receipt.vendor ?? receipt.label)
  );
  if (similarity > 0) {
    score += Math.round(similarity * 25);
    if (similarity >= 0.5) reasons.push("text");
  }
  if (referenceHit(lineReferences(line), receipt.receiptNumber)) {
    score += 10;
    reasons.push("reference");
  }
  score = Math.min(100, score);
  return { lineId: line.id, kind: "receipt", candidateId: receipt.id, score, confidence: confidenceFor(score), reasons };
};

export const scoreCandidate = (line: MatchLine, candidate: Candidate): MatchSuggestion | null => {
  if (candidate.kind === "transaction") return scoreTransaction(line, candidate);
  if (candidate.kind === "invoice") return scoreInvoice(line, candidate);
  return scoreReceipt(line, candidate);
};

const candidateKey = (s: Pick<MatchSuggestion, "kind" | "candidateId">) => `${s.kind}:${s.candidateId}`;

/**
 * Suggestions for every line, best first, at most `perLine` each.
 *
 * Greedy assignment: the strongest pair in the whole set is settled first, so
 * a candidate is suggested for at most one line. An invoice may be part-paid
 * by several lines, so it is not reserved.
 */
export const suggestMatches = (
  lines: MatchLine[],
  candidates: Candidate[],
  perLine = 3
): Map<string, MatchSuggestion[]> => {
  const all: MatchSuggestion[] = [];
  for (const line of lines) {
    for (const candidate of candidates) {
      const suggestion = scoreCandidate(line, candidate);
      if (suggestion && suggestion.score >= MIN_SCORE) all.push(suggestion);
    }
  }
  all.sort((a, b) => b.score - a.score || a.lineId.localeCompare(b.lineId));

  const topFor = new Map<string, MatchSuggestion>();
  const reserved = new Set<string>();
  for (const suggestion of all) {
    if (topFor.has(suggestion.lineId)) continue;
    const key = candidateKey(suggestion);
    if (suggestion.kind !== "invoice" && reserved.has(key)) continue;
    topFor.set(suggestion.lineId, suggestion);
    reserved.add(key);
  }

  const result = new Map<string, MatchSuggestion[]>();
  for (const line of lines) {
    const top = topFor.get(line.id);
    const rest = all.filter(
      (s) => s.lineId === line.id && (!top || candidateKey(s) !== candidateKey(top)) && (s.kind === "invoice" || !reserved.has(candidateKey(s)))
    );
    const list = [...(top ? [top] : []), ...rest].slice(0, perLine);
    result.set(line.id, list);
  }
  return result;
};
