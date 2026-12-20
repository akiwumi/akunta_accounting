/**
 * What the user does with a statement line.
 *
 *   matchToTransaction  the money is already booked: link the line to that entry
 *   payInvoice          a customer paid an invoice: register the payment
 *                       (lib/invoices/payments.ts books it on the bank date)
 *   bookReceipt         a receipt waiting to be booked: book it on the bank date
 *   bookLine            nothing to match: book it from a plain-language choice
 *   ignoreLine          leave it out of the books, with a reason
 *   reopenLine          undo. A booking made here is cancelled with a
 *                       correcting entry (voidTransaction), never deleted.
 *
 * A line is claimed (UNMATCHED -> MATCHED in one conditional update) before
 * anything is booked, so a double click or two people at once cannot book the
 * same money twice. If the booking then fails, the claim is released.
 */

import { Prisma } from "@prisma/client";

import { ensureStandardAccounts } from "@/lib/accounting/accounts";
import { createJournalEntry } from "@/lib/accounting/journal";
import { ACTIVE_TRANSACTION, assertDateNotLocked, voidTransaction, writeLedgerAudit } from "@/lib/accounting/ledger";
import { asNumber, round2 } from "@/lib/accounting/math";
import { createCashMethodTransaction } from "@/lib/accounting/posting";
import { prisma } from "@/lib/db";
import { EntrySources, TransactionDirections } from "@/lib/domain/enums";
import { InvoicePaymentError, registerInvoicePayment } from "@/lib/invoices/payments";
import { accountCodeForCategory, normalizeReceiptCategory } from "@/lib/receipts/mapper";
import {
  choiceById,
  isForbiddenCounterAccount,
  PURCHASE_ACCOUNTS,
  saleAccountForVat,
  VAT_RATES,
  type ChoiceId
} from "@/lib/reconciliation/choices";
import { ReconciliationError } from "@/lib/reconciliation/errors";
import { rememberRule } from "@/lib/reconciliation/rules";
import { BANK_ACCOUNT_CODE, buildSuggestions, lineDate } from "@/lib/reconciliation/workspace";

type Actor = { businessId: string; userId?: string | null };

const OPEN_LINE = {
  status: "UNMATCHED",
  matchKind: null,
  matchedTransactionId: null,
  matchedInvoiceId: null,
  matchedReceiptId: null,
  ignoreReason: null,
  resolvedAt: null,
  resolvedByUserId: null
} as const;

const getLine = async (db: Prisma.TransactionClient, businessId: string, lineId: string) => {
  const line = await db.bankStatementLine.findFirst({ where: { id: lineId, businessId } });
  if (!line) throw new ReconciliationError("NOT_FOUND", "The bank line was not found.", 404);
  return line;
};

const getOpenLine = async (db: Prisma.TransactionClient, businessId: string, lineId: string) => {
  const line = await getLine(db, businessId, lineId);
  if (line.status !== "UNMATCHED") {
    throw new ReconciliationError("LINE_DONE", "This line has already been handled. Reload the page to see what was done.", 409);
  }
  return line;
};

/** UNMATCHED -> MATCHED, only if nobody got there first. */
const claim = async (
  db: Prisma.TransactionClient,
  actor: Actor,
  lineId: string,
  data: Prisma.BankStatementLineUpdateManyMutationInput & { matchKind: string }
) => {
  try {
    const result = await db.bankStatementLine.updateMany({
      where: { id: lineId, businessId: actor.businessId, status: "UNMATCHED" },
      data: { ...data, status: "MATCHED", resolvedAt: new Date(), resolvedByUserId: actor.userId ?? null }
    });
    if (result.count !== 1) {
      throw new ReconciliationError("LINE_DONE", "This line has already been handled. Reload the page to see what was done.", 409);
    }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new ReconciliationError("ALREADY_LINKED", "That entry is already matched to another bank line.", 409);
    }
    throw error;
  }
};

const release = (lineId: string) => prisma.bankStatementLine.update({ where: { id: lineId }, data: OPEN_LINE });

const audit = (db: Prisma.TransactionClient, actor: Actor, lineId: string, action: string, after: Record<string, unknown>) =>
  writeLedgerAudit(db, {
    businessId: actor.businessId,
    userId: actor.userId,
    entityType: "BankStatementLine",
    entityId: lineId,
    action,
    after
  });

const bankEffect = (lines: Array<{ debit: unknown; credit: unknown }>) =>
  round2(lines.reduce((sum, line) => sum + asNumber(line.debit) - asNumber(line.credit), 0));

// ─── Match to an entry already booked ────────────────────────────────────────

export const matchToTransaction = async (actor: Actor & { lineId: string; transactionId: string }) => {
  const line = await getOpenLine(prisma, actor.businessId, actor.lineId);
  const txn = await prisma.transaction.findFirst({
    where: { id: actor.transactionId, businessId: actor.businessId, ...ACTIVE_TRANSACTION },
    select: {
      id: true,
      verificationNumber: true,
      lines: { where: { account: { code: BANK_ACCOUNT_CODE } }, select: { debit: true, credit: true } }
    }
  });
  if (!txn) throw new ReconciliationError("CANDIDATE_GONE", "The entry was not found, or it has been cancelled.", 404);
  if (txn.lines.length === 0) {
    throw new ReconciliationError("AMOUNT_DIFFERS", "That entry is not booked on the bank account (1930).");
  }
  if (Math.round(bankEffect(txn.lines) * 100) !== Math.round(asNumber(line.amount) * 100)) {
    throw new ReconciliationError(
      "AMOUNT_DIFFERS",
      "The entry's amount on the bank account is not the same as the bank line. Choose another entry, or book the line instead."
    );
  }
  const taken = await prisma.bankStatementLine.findFirst({ where: { matchedTransactionId: txn.id }, select: { id: true } });
  if (taken) throw new ReconciliationError("ALREADY_LINKED", "That entry is already matched to another bank line.", 409);

  await prisma.$transaction(async (tx) => {
    await claim(tx, actor, line.id, { matchKind: "TRANSACTION", matchedTransactionId: txn.id });
    await audit(tx, actor, line.id, "RECONCILE_MATCH", { transactionId: txn.id, verificationNumber: txn.verificationNumber });
  });
  return { transactionId: txn.id, verificationNumber: txn.verificationNumber };
};

// ─── Customer payment on an invoice ──────────────────────────────────────────

export const payInvoice = async (actor: Actor & { lineId: string; invoiceId: string }) => {
  const line = await getOpenLine(prisma, actor.businessId, actor.lineId);
  const amount = asNumber(line.amount);
  if (amount <= 0) throw new ReconciliationError("WRONG_DIRECTION", "Only money received can pay an invoice.");
  if (line.currency !== "SEK") throw new ReconciliationError("CURRENCY", "Only bank lines in SEK can be matched to an invoice.");
  const invoice = await prisma.invoice.findFirst({
    where: { id: actor.invoiceId, businessId: actor.businessId },
    select: { id: true, invoiceNumber: true, currency: true }
  });
  if (!invoice) throw new ReconciliationError("CANDIDATE_GONE", "The invoice was not found.", 404);
  if (invoice.currency !== line.currency) {
    throw new ReconciliationError("CURRENCY", `The invoice is in ${invoice.currency} and the bank line in ${line.currency}.`);
  }
  const date = lineDate(line);
  await assertDateNotLocked(prisma, actor.businessId, date);

  await claim(prisma, actor, line.id, { matchKind: "INVOICE", matchedInvoiceId: invoice.id });
  let result: Awaited<ReturnType<typeof registerInvoicePayment>>;
  try {
    result = await registerInvoicePayment(prisma, {
      businessId: actor.businessId,
      invoiceId: invoice.id,
      amount,
      paymentDate: date,
      reference: line.reference ?? invoice.invoiceNumber,
      notes: "Bank reconciliation"
    });
  } catch (error) {
    await release(line.id);
    if (error instanceof InvoicePaymentError && error.code === "too_much") {
      throw new ReconciliationError(
        "AMOUNT_DIFFERS",
        `The customer paid more than is left on the invoice (${error.limit.toFixed(2)}). Book the line as a sale instead, or check the invoice first.`
      );
    }
    if (error instanceof InvoicePaymentError) throw new ReconciliationError("CANDIDATE_GONE", error.message, error.status);
    throw error;
  }
  await prisma.bankStatementLine.update({ where: { id: line.id }, data: { matchedTransactionId: result.transaction.id } });
  await audit(prisma, actor, line.id, "RECONCILE_INVOICE", {
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    transactionId: result.transaction.id,
    verificationNumber: result.transaction.verificationNumber,
    fullyPaid: result.fullyPaid
  });
  return {
    transactionId: result.transaction.id,
    verificationNumber: result.transaction.verificationNumber,
    fullyPaid: result.fullyPaid,
    remaining: result.remaining
  };
};

// ─── Receipt waiting to be booked ────────────────────────────────────────────

export const bookReceipt = async (actor: Actor & { lineId: string; receiptId: string }) => {
  const line = await getOpenLine(prisma, actor.businessId, actor.lineId);
  const paid = round2(Math.abs(asNumber(line.amount)));
  if (asNumber(line.amount) >= 0) throw new ReconciliationError("WRONG_DIRECTION", "Only money paid out can match a receipt.");
  const receipt = await prisma.receipt.findFirst({
    where: { id: actor.receiptId, businessId: actor.businessId, deletedAt: null },
    include: { transactions: { select: { id: true } } }
  });
  if (!receipt || receipt.grossAmount === null) throw new ReconciliationError("CANDIDATE_GONE", "The receipt was not found.", 404);
  if (receipt.transactions.length > 0) {
    throw new ReconciliationError("CANDIDATE_GONE", "That receipt has already been booked. Match the line to its entry instead.", 409);
  }

  const gross = asNumber(receipt.grossAmount);
  const inSek = receipt.currency === "SEK" && !receipt.sourceCurrency;
  if (inSek && Math.round(gross * 100) !== Math.round(paid * 100)) {
    throw new ReconciliationError("AMOUNT_DIFFERS", "The receipt's amount is not the same as the bank line. Correct the receipt first.");
  }
  // The receipt's VAT as it was read, scaled to what the bank actually took (it differs on a foreign receipt).
  const receiptVat =
    receipt.vatAmount !== null
      ? asNumber(receipt.vatAmount)
      : inSek
        ? round2(gross - gross / (1 + (receipt.vatRate !== null ? asNumber(receipt.vatRate) : 0.25)))
        : 0;
  const vat = inSek ? round2(receiptVat) : round2(gross > 0 ? (paid * receiptVat) / gross : 0);
  const category = normalizeReceiptCategory(receipt.category);
  const expenseAccountCode = accountCodeForCategory(category === "sales" ? "other" : category, TransactionDirections.EXPENSE);
  const date = lineDate(line);
  await assertDateNotLocked(prisma, actor.businessId, date);

  await claim(prisma, actor, line.id, { matchKind: "RECEIPT", matchedReceiptId: receipt.id });
  let txn: Awaited<ReturnType<typeof createCashMethodTransaction>>;
  try {
    txn = await createCashMethodTransaction({
      businessId: actor.businessId,
      txnDate: date,
      description: (receipt.itemPurchased?.trim() || receipt.vendor?.trim() || line.description).slice(0, 200),
      direction: TransactionDirections.EXPENSE,
      grossAmount: paid,
      vatAmount: vat,
      netAmount: round2(paid - vat),
      source: EntrySources.RECEIPT,
      receiptId: receipt.id,
      reference: receipt.receiptNumber?.trim() || line.reference || undefined,
      expenseAccountCode
    });
  } catch (error) {
    await release(line.id);
    throw error;
  }
  await prisma.$transaction(async (tx) => {
    await tx.bankStatementLine.update({ where: { id: line.id }, data: { matchedTransactionId: txn.id } });
    // Matching it to the bank is the user's confirmation of the receipt.
    await tx.receipt.update({ where: { id: receipt.id }, data: { needsReview: false } });
    await audit(tx, actor, line.id, "RECONCILE_RECEIPT", {
      receiptId: receipt.id,
      transactionId: txn.id,
      verificationNumber: txn.verificationNumber
    });
  });
  return { transactionId: txn.id, verificationNumber: txn.verificationNumber };
};

// ─── Book from a plain-language choice ───────────────────────────────────────

export type BookLineInput = Actor & {
  lineId: string;
  choice: ChoiceId;
  accountCode?: string | null;
  vatRate?: number | null;
  description?: string | null;
  /** Remember the choice for the next line from the same payee. Default true. */
  remember?: boolean;
};

export const bookLine = async (input: BookLineInput) => {
  const line = await getOpenLine(prisma, input.businessId, input.lineId);
  const amount = asNumber(line.amount);
  const flow = amount > 0 ? "IN" : "OUT";
  const choice = choiceById(input.choice);
  if (!choice) throw new ReconciliationError("INPUT", "Choose what the money was for.");
  if (choice.flow !== flow) {
    throw new ReconciliationError(
      "WRONG_DIRECTION",
      flow === "IN" ? "This line is money received. Choose one of the choices for money in." : "This line is money paid out. Choose one of the choices for money out."
    );
  }

  const business = await prisma.business.findUnique({ where: { id: input.businessId }, select: { vatRegistered: true } });
  const requestedVat = input.vatRate ?? choice.defaultVatRate;
  let vatRate = VAT_RATES.includes(requestedVat) && choice.vatRates.includes(requestedVat) ? requestedVat : choice.defaultVatRate;
  if (business && !business.vatRegistered) vatRate = 0;

  let accountCode: string;
  if (choice.id === "sale") accountCode = saleAccountForVat(vatRate);
  else if (choice.accountCode) accountCode = choice.accountCode;
  else if (choice.id === "purchase") accountCode = input.accountCode?.trim() || PURCHASE_ACCOUNTS[0].code;
  else if (input.accountCode?.trim()) accountCode = input.accountCode.trim();
  else throw new ReconciliationError("ACCOUNT", "Choose the account to book on.");
  if (!/^\d{4}$/.test(accountCode) || isForbiddenCounterAccount(accountCode)) {
    throw new ReconciliationError("ACCOUNT", "That account cannot be used here. The bank account and the VAT accounts are booked automatically.");
  }

  // Accounts from the standard chart are added if the business does not have them yet.
  const existing = await prisma.account.findUnique({
    where: { businessId_code: { businessId: input.businessId, code: accountCode } },
    select: { id: true, type: true, isActive: true }
  });
  if (existing && !existing.isActive) {
    throw new ReconciliationError("ACCOUNT", `Account ${accountCode} is inactive. Reactivate it in the chart of accounts or choose another account.`);
  }
  const accountType =
    existing?.type ??
    (await ensureStandardAccounts(prisma, { businessId: input.businessId, userId: input.userId, codes: [accountCode] })).get(accountCode)!.type;

  let mechanism: "cash" | "journal" = choice.mechanism === "journal" ? "journal" : "cash";
  if (choice.mechanism === "any") {
    mechanism = (flow === "OUT" && accountType === "EXPENSE") || (flow === "IN" && accountType === "INCOME") ? "cash" : "journal";
  }
  if (mechanism === "cash" && choice.id === "purchase" && accountType !== "EXPENSE") {
    throw new ReconciliationError("ACCOUNT", "Choose a cost account (class 4 to 8) for a purchase.");
  }
  if (mechanism === "journal" && vatRate > 0) {
    throw new ReconciliationError(
      "VAT_ACCOUNT",
      "VAT can only be booked on a sale or a cost. Choose 0% VAT, or choose an income or cost account."
    );
  }
  if (mechanism === "journal" && line.currency !== "SEK") {
    throw new ReconciliationError("CURRENCY", "A line in another currency can only be booked as a sale or a purchase.");
  }

  const date = lineDate(line);
  await assertDateNotLocked(prisma, input.businessId, date);
  const description = (input.description?.trim() || line.counterparty?.trim() || line.description).replace(/\s+/g, " ").slice(0, 200);
  const gross = round2(Math.abs(amount));
  const ruleLine = { amount, description: line.description, counterparty: line.counterparty };

  let transactionId: string;
  let verificationNumber: number;

  if (mechanism === "journal") {
    const created = await prisma.$transaction(async (tx) => {
      await claim(tx, input, line.id, { matchKind: "BOOKED" });
      const accounts = await ensureStandardAccounts(tx, {
        businessId: input.businessId,
        userId: input.userId,
        codes: [BANK_ACCOUNT_CODE, accountCode]
      });
      const bankId = accounts.get(BANK_ACCOUNT_CODE)!.id;
      const otherId = accounts.get(accountCode)!.id;
      const entry = await createJournalEntry(tx, {
        businessId: input.businessId,
        userId: input.userId,
        txnDate: date,
        description,
        reference: line.reference,
        template: `reconciliation:${choice.id}`,
        lines:
          flow === "OUT"
            ? [
                { accountId: otherId, debit: gross, credit: 0 },
                { accountId: bankId, debit: 0, credit: gross, note: "counterparty_bank" }
              ]
            : [
                { accountId: bankId, debit: gross, credit: 0, note: "counterparty_bank" },
                { accountId: otherId, debit: 0, credit: gross }
              ]
      });
      await tx.bankStatementLine.update({ where: { id: line.id }, data: { matchedTransactionId: entry.id } });
      return entry;
    });
    transactionId = created.id;
    verificationNumber = created.verificationNumber;
  } else {
    await ensureStandardAccounts(prisma, {
      businessId: input.businessId,
      userId: input.userId,
      codes: [BANK_ACCOUNT_CODE, flow === "IN" ? "2610" : "2641"]
    });
    await claim(prisma, input, line.id, { matchKind: "BOOKED" });
    let txn: Awaited<ReturnType<typeof createCashMethodTransaction>>;
    try {
      txn = await createCashMethodTransaction({
        businessId: input.businessId,
        txnDate: date,
        description,
        direction: flow === "IN" ? TransactionDirections.INCOME : TransactionDirections.EXPENSE,
        grossAmount: gross,
        vatRate,
        source: EntrySources.BANK_IMPORT,
        reference: line.reference ?? undefined,
        currency: line.currency,
        ...(flow === "IN" ? { incomeAccountCode: accountCode } : { expenseAccountCode: accountCode })
      });
    } catch (error) {
      await release(line.id);
      throw error;
    }
    // If this update failed the entry would stay booked without its line. The
    // line would then be offered that same entry as an exact match.
    await prisma.bankStatementLine.update({ where: { id: line.id }, data: { matchedTransactionId: txn.id } });
    transactionId = txn.id;
    verificationNumber = txn.verificationNumber;
  }

  if (input.remember !== false) {
    await rememberRule(prisma, { businessId: input.businessId, line: ruleLine, kind: choice.id, accountCode, vatRate });
  }
  await audit(prisma, input, line.id, "RECONCILE_BOOK", {
    choice: choice.id,
    accountCode,
    vatRate,
    transactionId,
    verificationNumber
  });
  return { transactionId, verificationNumber, accountCode, vatRate };
};

// ─── Ignore and undo ─────────────────────────────────────────────────────────

export const ignoreLine = async (actor: Actor & { lineId: string; reason: string }) => {
  const reason = actor.reason.replace(/\s+/g, " ").trim();
  if (reason.length < 3) throw new ReconciliationError("REASON", "Write a short reason, so you and your accountant know why later.");
  await getOpenLine(prisma, actor.businessId, actor.lineId);
  await prisma.$transaction(async (tx) => {
    const result = await tx.bankStatementLine.updateMany({
      where: { id: actor.lineId, businessId: actor.businessId, status: "UNMATCHED" },
      data: { status: "IGNORED", ignoreReason: reason.slice(0, 300), resolvedAt: new Date(), resolvedByUserId: actor.userId ?? null }
    });
    if (result.count !== 1) throw new ReconciliationError("LINE_DONE", "This line has already been handled.", 409);
    await audit(tx, actor, actor.lineId, "RECONCILE_IGNORE", { reason });
  });
};

/**
 * Puts a line back on the to-do list.
 *  - ignored, or matched to an entry that was already there: just unlinked
 *  - booked here: the entry is cancelled with a correcting entry
 *  - an invoice payment or a receipt: refused. Those are cancelled from the
 *    invoice or the ledger, and the line then comes back by itself.
 */
export const reopenLine = async (actor: Actor & { lineId: string }) => {
  const line = await getLine(prisma, actor.businessId, actor.lineId);
  if (line.status === "UNMATCHED") throw new ReconciliationError("LINE_OPEN", "This line is already on the to-do list.", 409);

  if (line.status === "MATCHED" && (line.matchKind === "INVOICE" || line.matchKind === "RECEIPT")) {
    throw new ReconciliationError(
      "REOPEN_PAYMENT",
      line.matchKind === "INVOICE"
        ? "This line registered a payment on an invoice. Cancel the payment from the invoice and the line comes back here."
        : "This line booked a receipt. Cancel the entry from the ledger and the line comes back here.",
      409
    );
  }

  return prisma.$transaction(async (tx) => {
    let reversal: { id: string; verificationNumber: number } | null = null;
    if (line.status === "MATCHED" && line.matchKind === "BOOKED" && line.matchedTransactionId) {
      const booked = await tx.transaction.findFirst({
        where: { id: line.matchedTransactionId, businessId: actor.businessId },
        select: { voidedAt: true }
      });
      if (booked && !booked.voidedAt) {
        const result = await voidTransaction(tx, {
          businessId: actor.businessId,
          transactionId: line.matchedTransactionId,
          userId: actor.userId,
          reason: "Bank line reopened in the bank reconciliation"
        });
        reversal = { id: result.reversal.id, verificationNumber: result.reversal.verificationNumber };
      }
    }
    const updated = await tx.bankStatementLine.updateMany({
      where: { id: line.id, businessId: actor.businessId, status: line.status },
      data: OPEN_LINE
    });
    if (updated.count !== 1) throw new ReconciliationError("LINE_OPEN", "The line changed meanwhile. Reload the page.", 409);
    await audit(tx, actor, line.id, "RECONCILE_REOPEN", {
      previousStatus: line.status,
      previousMatchKind: line.matchKind,
      previousTransactionId: line.matchedTransactionId,
      reversalVerificationNumber: reversal?.verificationNumber ?? null
    });
    return { reversal };
  });
};

// ─── Accept every sure match at once ─────────────────────────────────────────

/** Accepts the first suggestion of every open line where it is a high-confidence match. */
export const acceptSureMatches = async (actor: Actor) => {
  const rows = await prisma.bankStatementLine.findMany({ where: { businessId: actor.businessId, status: "UNMATCHED" }, take: 1000 });
  const suggestions = await buildSuggestions(actor.businessId, rows);
  let accepted = 0;
  const failed: Array<{ lineId: string; message: string }> = [];
  for (const row of rows) {
    const top = suggestions.get(row.id)?.[0];
    if (!top || top.confidence !== "high") continue;
    try {
      if (top.kind === "transaction") await matchToTransaction({ ...actor, lineId: row.id, transactionId: top.candidateId });
      else if (top.kind === "invoice") await payInvoice({ ...actor, lineId: row.id, invoiceId: top.candidateId });
      else await bookReceipt({ ...actor, lineId: row.id, receiptId: top.candidateId });
      accepted += 1;
    } catch (error) {
      failed.push({ lineId: row.id, message: error instanceof Error ? error.message : "Error" });
    }
  }
  return { accepted, failed };
};

// ─── Statement balance ───────────────────────────────────────────────────────

export const saveStatementBalance = async (actor: Actor & { date: Date; closingBalance: number }) => {
  const row = await prisma.bankStatementBalance.create({
    data: {
      businessId: actor.businessId,
      balanceDate: actor.date,
      closingBalance: round2(actor.closingBalance),
      source: "MANUAL",
      createdByUserId: actor.userId ?? null
    }
  });
  await writeLedgerAudit(prisma, {
    businessId: actor.businessId,
    userId: actor.userId,
    entityType: "BankStatementBalance",
    entityId: row.id,
    action: "CREATE",
    after: { date: actor.date.toISOString().slice(0, 10), closingBalance: round2(actor.closingBalance) }
  });
  return row;
};
