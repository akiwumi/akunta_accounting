/**
 * Everything the reconciliation screen shows, computed on the server:
 * the lines still to do with their suggestions, the lines done, progress,
 * and the balance check (bank per statement against account 1930).
 */

import { ACTIVE_TRANSACTION } from "@/lib/accounting/ledger";
import { asNumber, round2 } from "@/lib/accounting/math";
import { prisma } from "@/lib/db";
import { invoiceAmounts, invoiceBalanceInclude } from "@/lib/invoices/balance";
import { guessChoice, type ChoiceId } from "@/lib/reconciliation/choices";
import {
  suggestMatches,
  type Candidate,
  type InvoiceCandidate,
  type MatchLine,
  type MatchSuggestion,
  type ReceiptCandidate,
  type TransactionCandidate
} from "@/lib/reconciliation/matcher";
import { findRule, toRuleView } from "@/lib/reconciliation/rules";

export const BANK_ACCOUNT_CODE = "1930";

const DAY = 24 * 60 * 60 * 1000;
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** The day the money moved on the account. */
export const lineDate = (line: { bookingDate: Date | null; txnDate: Date }) => line.bookingDate ?? line.txnDate;

export type SuggestionView = MatchSuggestion & {
  title: string;
  detail: string | null;
  date: string | null;
  amount: number;
  href: string | null;
};

export type BookingSuggestion = {
  choice: ChoiceId;
  accountCode: string | null;
  vatRate: number;
  source: "rule" | "guess";
  pattern?: string;
  timesUsed?: number;
};

export type WorkspaceLine = {
  id: string;
  date: string;
  description: string;
  counterparty: string | null;
  reference: string | null;
  amount: number;
  currency: string;
  balanceAfter: number | null;
  status: "UNMATCHED" | "MATCHED" | "IGNORED";
  matchKind: "TRANSACTION" | "INVOICE" | "RECEIPT" | "BOOKED" | null;
  ignoreReason: string | null;
  resolvedAt: string | null;
  /** For a line done: what settled it. */
  settledBy: { verificationNumber: number | null; transactionId: string | null; label: string | null } | null;
  suggestions: SuggestionView[];
  booking: BookingSuggestion | null;
};

export type BalanceCheck = {
  date: string;
  statementBalance: number;
  source: "MANUAL" | "FILE";
  booksBalance: number;
  difference: number;
  unmatched: { count: number; sum: number };
  ignored: { count: number; sum: number };
  booksWithoutLine: {
    count: number;
    sum: number;
    items: Array<{ id: string; verificationNumber: number; date: string; description: string; amount: number }>;
  };
  /** What the lines do not explain. Usually means the statement does not cover the whole period. */
  unexplained: number;
  periodStart: string | null;
};

export type ImportSummaryView = {
  id: string;
  createdAt: string;
  fileName: string;
  format: string;
  bankName: string | null;
  added: number;
  duplicates: number;
  skipped: number;
};

export type Workspace = {
  todo: WorkspaceLine[];
  done: WorkspaceLine[];
  stats: { total: number; done: number; todo: number; matched: number; booked: number; ignored: number };
  balance: BalanceCheck | null;
  imports: ImportSummaryView[];
  vatRegistered: boolean;
  ruleCount: number;
};

/**
 * A line matched to an entry that was later cancelled (in the ledger, or by
 * cancelling the invoice payment) is open again: the money is no longer in the books.
 */
export const releaseCancelledMatches = async (businessId: string): Promise<number> => {
  const matched = await prisma.bankStatementLine.findMany({
    where: { businessId, status: "MATCHED", matchedTransactionId: { not: null } },
    select: { id: true, matchedTransactionId: true }
  });
  if (matched.length === 0) return 0;
  const cancelled = await prisma.transaction.findMany({
    where: { businessId, id: { in: matched.map((line) => line.matchedTransactionId!) }, voidedAt: { not: null } },
    select: { id: true }
  });
  if (cancelled.length === 0) return 0;
  const ids = new Set(cancelled.map((txn) => txn.id));
  const result = await prisma.bankStatementLine.updateMany({
    where: { businessId, id: { in: matched.filter((line) => ids.has(line.matchedTransactionId!)).map((line) => line.id) } },
    data: {
      status: "UNMATCHED",
      matchKind: null,
      matchedTransactionId: null,
      matchedInvoiceId: null,
      matchedReceiptId: null,
      resolvedAt: null,
      resolvedByUserId: null
    }
  });
  return result.count;
};

const bankAccountId = async (businessId: string) =>
  (await prisma.account.findUnique({ where: { businessId_code: { businessId, code: BANK_ACCOUNT_CODE } }, select: { id: true } }))?.id ??
  null;

/** Balance of account 1930 in the books at the end of a day (opening balance of the year included). */
export const booksBalanceAt = async (businessId: string, date: Date): Promise<number> => {
  const accountId = await bankAccountId(businessId);
  if (!accountId) return 0;
  const year = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) + DAY);
  // Opening balances, once a year has been closed, already contain everything before the year.
  const anyOpening = (await prisma.openingBalance.count({ where: { businessId, fiscalYear: year } })) > 0;
  const opening = anyOpening
    ? asNumber(
        (await prisma.openingBalance.findUnique({
          where: { businessId_accountId_fiscalYear: { businessId, accountId, fiscalYear: year } },
          select: { amount: true }
        }))?.amount ?? 0
      )
    : 0;
  const sums = await prisma.journalLine.aggregate({
    where: { accountId, transaction: { businessId, txnDate: { lt: end, ...(anyOpening ? { gte: yearStart } : {}) } } },
    _sum: { debit: true, credit: true }
  });
  return round2(opening + asNumber(sums._sum.debit ?? 0) - asNumber(sums._sum.credit ?? 0));
};

/** Bank per statement against the books, with the difference explained line by line. */
export const buildBalanceCheck = async (businessId: string): Promise<BalanceCheck | null> => {
  const latest = await prisma.bankStatementBalance.findFirst({
    where: { businessId, accountCode: BANK_ACCOUNT_CODE },
    orderBy: [{ balanceDate: "desc" }, { createdAt: "desc" }]
  });
  if (!latest) return null;
  const date = latest.balanceDate;
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) + DAY);

  const lines = await prisma.bankStatementLine.findMany({
    where: { businessId, OR: [{ bookingDate: { lt: end } }, { bookingDate: null, txnDate: { lt: end } }] },
    select: { amount: true, status: true, bookingDate: true, txnDate: true, matchedTransactionId: true }
  });
  const sumOf = (rows: typeof lines) => round2(rows.reduce((sum, row) => sum + asNumber(row.amount), 0));
  const unmatched = lines.filter((line) => line.status === "UNMATCHED");
  const ignored = lines.filter((line) => line.status === "IGNORED");
  const firstLine = lines.length ? new Date(Math.min(...lines.map((line) => lineDate(line).getTime()))) : null;

  const accountId = await bankAccountId(businessId);
  const booksBalance = await booksBalanceAt(businessId, date);

  let booksWithoutLine: BalanceCheck["booksWithoutLine"] = { count: 0, sum: 0, items: [] };
  if (accountId && firstLine) {
    const entries = await prisma.transaction.findMany({
      where: { businessId, txnDate: { gte: firstLine, lt: end }, lines: { some: { accountId } } },
      select: {
        id: true,
        verificationNumber: true,
        txnDate: true,
        description: true,
        voidedAt: true,
        reversesTransactionId: true,
        lines: { where: { accountId }, select: { debit: true, credit: true } }
      },
      orderBy: { txnDate: "asc" }
    });
    const linked = new Set(
      (
        await prisma.bankStatementLine.findMany({
          where: { businessId, matchedTransactionId: { in: entries.map((entry) => entry.id) } },
          select: { matchedTransactionId: true }
        })
      ).map((row) => row.matchedTransactionId)
    );
    const effect = (entry: (typeof entries)[number]) =>
      round2(entry.lines.reduce((sum, line) => sum + asNumber(line.debit) - asNumber(line.credit), 0));
    const open = entries.filter((entry) => !linked.has(entry.id));
    // A cancelled entry and its correction cancel out, so both are summed but neither is listed.
    const sum = round2(open.reduce((total, entry) => total + effect(entry), 0));
    const listed = open.filter((entry) => !entry.voidedAt && !entry.reversesTransactionId && effect(entry) !== 0);
    booksWithoutLine = {
      count: listed.length,
      sum,
      items: listed.slice(0, 20).map((entry) => ({
        id: entry.id,
        verificationNumber: entry.verificationNumber,
        date: iso(entry.txnDate),
        description: entry.description,
        amount: effect(entry)
      }))
    };
  }

  const statementBalance = asNumber(latest.closingBalance);
  const difference = round2(statementBalance - booksBalance);
  const explained = round2(sumOf(unmatched) + sumOf(ignored) - booksWithoutLine.sum);
  return {
    date: iso(date),
    statementBalance,
    source: latest.source === "FILE" ? "FILE" : "MANUAL",
    booksBalance,
    difference,
    unmatched: { count: unmatched.length, sum: sumOf(unmatched) },
    ignored: { count: ignored.length, sum: sumOf(ignored) },
    booksWithoutLine,
    unexplained: round2(difference - explained),
    periodStart: firstLine ? iso(firstLine) : null
  };
};

/** Candidates for the open lines: booked entries on 1930, unpaid invoices, unbooked receipts. */
export const loadCandidates = async (businessId: string, lines: MatchLine[]): Promise<Candidate[]> => {
  if (lines.length === 0) return [];
  const times = lines.map((line) => line.date.getTime());
  const from = new Date(Math.min(...times) - 45 * DAY);
  const to = new Date(Math.max(...times) + 45 * DAY);
  const accountId = await bankAccountId(businessId);

  const [entries, invoices, receipts] = await Promise.all([
    accountId
      ? prisma.transaction.findMany({
          where: { businessId, ...ACTIVE_TRANSACTION, txnDate: { gte: from, lte: to }, lines: { some: { accountId } } },
          select: {
            id: true,
            txnDate: true,
            description: true,
            reference: true,
            verificationNumber: true,
            lines: { where: { accountId }, select: { debit: true, credit: true } }
          }
        })
      : Promise.resolve([]),
    lines.some((line) => line.amount > 0)
      ? prisma.invoice.findMany({
          where: { businessId, status: { in: ["UNPAID", "PARTIAL"] } },
          include: invoiceBalanceInclude,
          orderBy: { issueDate: "desc" },
          take: 500
        })
      : Promise.resolve([]),
    lines.some((line) => line.amount < 0)
      ? prisma.receipt.findMany({
          where: { businessId, deletedAt: null, grossAmount: { not: null }, transactions: { none: {} } },
          orderBy: { createdAt: "desc" },
          take: 500
        })
      : Promise.resolve([])
  ]);

  const linked = new Set(
    (
      await prisma.bankStatementLine.findMany({
        where: { businessId, matchedTransactionId: { in: entries.map((entry) => entry.id) } },
        select: { matchedTransactionId: true }
      })
    ).map((row) => row.matchedTransactionId)
  );

  const transactionCandidates: TransactionCandidate[] = entries
    .filter((entry) => !linked.has(entry.id))
    .map((entry) => ({
      kind: "transaction" as const,
      id: entry.id,
      date: entry.txnDate,
      bankAmount: round2(entry.lines.reduce((sum, line) => sum + asNumber(line.debit) - asNumber(line.credit), 0)),
      description: entry.description,
      reference: entry.reference,
      verificationNumber: entry.verificationNumber
    }))
    .filter((candidate) => candidate.bankAmount !== 0);

  const invoiceCandidates: InvoiceCandidate[] = invoices
    .map((invoice) => ({
      kind: "invoice" as const,
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      ocrReference: invoice.ocrReference,
      customerName: invoice.customerName,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      remaining: invoiceAmounts(invoice).remainingAmount,
      currency: invoice.currency
    }))
    .filter((invoice) => invoice.remaining > 0 && invoice.currency === "SEK");

  const receiptCandidates: ReceiptCandidate[] = receipts.flatMap((receipt) => {
    const gross = asNumber(receipt.grossAmount);
    const inSek = receipt.currency === "SEK" && !receipt.sourceCurrency;
    const fx = receipt.fxRateToSek ? asNumber(receipt.fxRateToSek) : null;
    if (!inSek && !fx) return [];
    return [
      {
        kind: "receipt" as const,
        id: receipt.id,
        date: receipt.receiptDate,
        amount: inSek ? gross : round2(gross * (fx as number)),
        foreign: !inSek,
        vendor: receipt.vendor,
        label: receipt.itemPurchased?.trim() || receipt.vendor?.trim() || receipt.originalFileName,
        receiptNumber: receipt.receiptNumber
      }
    ];
  });

  return [...transactionCandidates, ...invoiceCandidates, ...receiptCandidates];
};

const describeCandidate = (candidate: Candidate): Omit<SuggestionView, keyof MatchSuggestion> => {
  if (candidate.kind === "transaction") {
    return {
      title: candidate.description,
      detail: `${candidate.verificationNumber}`,
      date: iso(candidate.date),
      amount: candidate.bankAmount,
      href: `/review/transactions/${candidate.id}`
    };
  }
  if (candidate.kind === "invoice") {
    return {
      title: candidate.customerName,
      detail: candidate.invoiceNumber,
      date: candidate.dueDate ? iso(candidate.dueDate) : iso(candidate.issueDate),
      amount: candidate.remaining,
      href: `/invoices/${candidate.id}`
    };
  }
  return {
    title: candidate.label,
    detail: candidate.receiptNumber,
    date: candidate.date ? iso(candidate.date) : null,
    amount: -candidate.amount,
    href: "/receipts"
  };
};

type LineRow = Awaited<ReturnType<typeof loadLineRows>>[number];

const loadLineRows = (businessId: string, where: object, take?: number, newestFirst = false) =>
  prisma.bankStatementLine.findMany({
    where: { businessId, ...where },
    orderBy: newestFirst ? [{ resolvedAt: "desc" }, { txnDate: "desc" }] : [{ bookingDate: "asc" }, { txnDate: "asc" }, { createdAt: "asc" }],
    take
  });

const toView = (
  row: LineRow,
  extra: Pick<WorkspaceLine, "settledBy" | "suggestions" | "booking">
): WorkspaceLine => ({
  id: row.id,
  date: iso(lineDate(row)),
  description: row.description,
  counterparty: row.counterparty,
  reference: row.reference,
  amount: asNumber(row.amount),
  currency: row.currency,
  balanceAfter: row.balanceAfter === null ? null : asNumber(row.balanceAfter),
  status: row.status === "MATCHED" ? "MATCHED" : row.status === "IGNORED" ? "IGNORED" : "UNMATCHED",
  matchKind: (row.matchKind as WorkspaceLine["matchKind"]) ?? (row.status === "MATCHED" ? "TRANSACTION" : null),
  ignoreReason: row.ignoreReason,
  resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  ...extra
});

export const toMatchLine = (row: {
  id: string;
  bookingDate: Date | null;
  txnDate: Date;
  amount: unknown;
  description: string;
  counterparty: string | null;
  reference: string | null;
}): MatchLine => ({
  id: row.id,
  date: lineDate(row),
  amount: asNumber(row.amount),
  description: row.description,
  counterparty: row.counterparty,
  reference: row.reference
});

/** Suggestions for the given open lines, keyed by line id. */
export const buildSuggestions = async (businessId: string, rows: LineRow[]) => {
  const matchLines = rows.map(toMatchLine);
  const candidates = await loadCandidates(businessId, matchLines);
  const byKey = new Map(candidates.map((candidate) => [`${candidate.kind}:${candidate.id}`, candidate]));
  const suggestions = suggestMatches(matchLines, candidates);
  const views = new Map<string, SuggestionView[]>();
  for (const [lineId, list] of suggestions) {
    views.set(
      lineId,
      list.map((suggestion) => ({
        ...suggestion,
        ...describeCandidate(byKey.get(`${suggestion.kind}:${suggestion.candidateId}`)!)
      }))
    );
  }
  return views;
};

export const loadWorkspace = async (businessId: string, options: { doneLimit?: number } = {}): Promise<Workspace> => {
  await releaseCancelledMatches(businessId);

  const [business, todoRows, doneRows, counts, booked, rules, batches] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId }, select: { vatRegistered: true } }),
    loadLineRows(businessId, { status: "UNMATCHED" }, 1000),
    loadLineRows(businessId, { status: { in: ["MATCHED", "IGNORED"] } }, options.doneLimit ?? 150, true),
    prisma.bankStatementLine.groupBy({ by: ["status"], where: { businessId }, _count: { _all: true } }),
    prisma.bankStatementLine.count({ where: { businessId, status: "MATCHED", matchKind: { in: ["BOOKED", "RECEIPT", "INVOICE"] } } }),
    prisma.bankRule.findMany({ where: { businessId } }),
    prisma.bankImportBatch.findMany({ where: { businessId }, orderBy: { createdAt: "desc" }, take: 10 })
  ]);

  const suggestions = await buildSuggestions(businessId, todoRows);
  const ruleViews = rules.map(toRuleView);

  const doneTransactionIds = doneRows.map((row) => row.matchedTransactionId).filter((id): id is string => Boolean(id));
  const settled = new Map(
    (
      await prisma.transaction.findMany({
        where: { businessId, id: { in: doneTransactionIds } },
        select: { id: true, verificationNumber: true, description: true }
      })
    ).map((txn) => [txn.id, txn])
  );

  const todo = todoRows.map((row) => {
    const line = toMatchLine(row);
    const rule = findRule(ruleViews, line);
    const booking: BookingSuggestion = rule
      ? { choice: rule.kind, accountCode: rule.accountCode, vatRate: rule.vatRate, source: "rule", pattern: rule.pattern, timesUsed: rule.timesUsed }
      : { ...guessChoice(line.amount, `${line.description} ${line.counterparty ?? ""}`), source: "guess" };
    if (business && !business.vatRegistered) booking.vatRate = 0;
    return toView(row, { settledBy: null, suggestions: suggestions.get(row.id) ?? [], booking });
  });

  const done = doneRows.map((row) => {
    const txn = row.matchedTransactionId ? settled.get(row.matchedTransactionId) : undefined;
    return toView(row, {
      settledBy: txn ? { verificationNumber: txn.verificationNumber, transactionId: txn.id, label: txn.description } : null,
      suggestions: [],
      booking: null
    });
  });

  const count = (status: string) => counts.find((row) => row.status === status)?._count._all ?? 0;
  const matched = count("MATCHED");
  const ignored = count("IGNORED");
  const open = count("UNMATCHED");

  return {
    todo,
    done,
    stats: {
      total: matched + ignored + open,
      done: matched + ignored,
      todo: open,
      matched: matched - booked,
      booked,
      ignored
    },
    balance: await buildBalanceCheck(businessId),
    imports: batches.map((batch) => ({
      id: batch.id,
      createdAt: batch.createdAt.toISOString(),
      fileName: batch.fileName,
      format: batch.format,
      bankName: batch.bankName,
      added: batch.acceptedRows,
      duplicates: batch.duplicateRows,
      skipped: batch.rejectedRows
    })),
    vatRegistered: business?.vatRegistered ?? true,
    ruleCount: rules.length
  };
};
