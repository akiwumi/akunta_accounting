/**
 * Invoices under fakturametoden: the invoice is booked when it is issued, and
 * every later event (payment, credit note, refund, bad debt, Skatteverket's
 * ROT/RUT payout, cancelling) moves the receivable it created.
 *
 * Which invoices: those with Invoice.ledgerMethod "fakturametoden", set when
 * the invoice is created by a business using that method. The method is fixed
 * per invoice, so changing the business's method later never rewrites
 * anything: invoices from before the change go on being booked when paid,
 * invoices booked when issued go on being settled against their receivable.
 *
 * The entries (BAS, kontoplan 2026; Skatteverket and BFN as cited):
 *
 *   Issue, on the invoice date, one entry per VAT rate:
 *     1510 Kundfordringar         debit   the customer's part
 *     1513 Kundfordringar - delad faktura  debit  ROT/RUT: Skatteverket's part
 *     30xx Försäljning            credit  net (3001 25 %, 3041 12 %, 3046 6 %, 3051 no VAT)
 *     26x0 Utgående moms          credit  VAT (2610, 2620, 2630)
 *   The whole VAT, including the VAT in Skatteverket's part, falls in the
 *   period of the invoice date: "Företag som har faktureringsmetoden
 *   redovisar hela momsen när fakturan skickas och bokförs" (Skatteverket,
 *   Så fungerar rotavdraget, example "Räkna ut rotavdrag och redovisa moms").
 *
 *   Payment, on the payment date: 1930 debit, 1510 credit. Nothing goes to
 *   sales or VAT again. In another currency the receivable is cleared at the
 *   rate it was booked at and the difference to what reached the bank goes
 *   to 3960 (exchange gain) or 7960 (exchange loss) on receivables of an
 *   operating nature.
 *
 *   Overpayment: the extra stays on 1510 as the customer's credit until it
 *   is paid back (1510 debit, 1930 credit).
 *
 *   Credit note, on its date: sales and VAT debit, 1510 (and 1513 for the
 *   part Skatteverket has not paid) credit, so the VAT falls in the credit
 *   note's period. Money paid back: 1510 debit, 1930 credit, on the day it
 *   leaves the account.
 *
 *   Konstaterad kundförlust (bad debt): 6351 debit (net), 26x0 debit (the
 *   VAT), 1510 credit. The VAT return lowers taxable sales (box 05) and
 *   output VAT (boxes 10 to 12) in the period the loss is established
 *   (Skatteverket, "Kundförluster - om kunden inte kan betala").
 *   https://www.skatteverket.se/foretag/moms/sarskildamomsregler/kundforlusteromkundenintekanbetala.4.5c1163881590be297b58d10.html
 *
 *   ROT/RUT payout: 1930 debit, 1513 credit on what arrived. A part
 *   Skatteverket refuses moves to the customer: 1510 debit, 1513 credit. If
 *   the customer then cannot pay it either, it is a bad debt like any other.
 *
 *   Cancelling an issued invoice (makulering): the issue entries are
 *   cancelled with reversing entries (voidTransaction). Only while nothing
 *   has been paid, credited or requested; a sent invoice is normally
 *   corrected with a credit note instead.
 */

import { type Prisma, type PrismaClient } from "@prisma/client";

import { ACTIVE_TRANSACTION, voidTransaction } from "@/lib/accounting/ledger";
import { asNumber, round2 } from "@/lib/accounting/math";
import { type AccrualLine, invoiceSalesAccounts, postInvoiceEntry } from "@/lib/accounting/posting-accrual";
import { TransactionDirections } from "@/lib/domain/enums";
import { convertToSekAtDate, normalizeCurrency } from "@/lib/fx/sek";
import { invoiceAmounts, invoiceBalanceInclude, storedStatusFor } from "@/lib/invoices/balance";
import { isRotRutType, splitWholeKronor } from "@/lib/invoices/rotrut";

type Db = Prisma.TransactionClient | PrismaClient;

export const ACCRUAL_METHOD = "fakturametoden";

export const isAccrualInvoice = (invoice: { ledgerMethod?: string | null }) => invoice.ledgerMethod === ACCRUAL_METHOD;

export type AccrualErrorCode =
  | "not_found"
  | "void"
  | "cash_method"
  | "has_payments"
  | "has_credits"
  | "rot_rut_requested"
  | "written_off"
  | "not_written_off"
  | "nothing_to_write_off"
  | "nothing_to_refund"
  | "fx_rate";

export class AccrualError extends Error {
  constructor(
    public readonly code: AccrualErrorCode,
    public readonly status: number = 409
  ) {
    super(accrualErrorText(code, "en"));
    this.name = "AccrualError";
  }
}

export function accrualErrorText(code: AccrualErrorCode, locale: "sv" | "en"): string {
  const sv = locale === "sv";
  switch (code) {
    case "not_found":
      return sv ? "Fakturan hittades inte." : "Invoice not found.";
    case "void":
      return sv ? "Fakturan är redan makulerad." : "The invoice is already cancelled.";
    case "cash_method":
      return sv
        ? "Fakturan bokförs när den betalas (kontantmetoden), så det finns ingen kundfordran att skriva av. Kreditera fakturan om kunden inte ska betala."
        : "This invoice is booked when it is paid (cash method), so there is no receivable to write off. Credit the invoice if the customer is not going to pay.";
    case "has_payments":
      return sv
        ? "Kunden har betalat på fakturan. Ångra betalningen först, eller kreditera fakturan i stället."
        : "The customer has paid on this invoice. Undo the payment first, or credit the invoice instead.";
    case "has_credits":
      return sv
        ? "Fakturan har en kreditfaktura och kan inte makuleras. Kreditera resten i stället."
        : "This invoice has a credit note and cannot be cancelled. Credit the rest instead.";
    case "rot_rut_requested":
      return sv
        ? "Begäran till Skatteverket är markerad som skickad. Ta tillbaka begäran och ångra markeringen först."
        : "The request to Skatteverket is marked as sent. Withdraw it and undo the mark first.";
    case "written_off":
      return sv ? "Fakturan är redan avskriven som kundförlust." : "This invoice is already written off as a bad debt.";
    case "not_written_off":
      return sv ? "Fakturan är inte avskriven." : "This invoice is not written off.";
    case "nothing_to_write_off":
      return sv ? "Kunden är inte skyldig något på fakturan." : "The customer owes nothing on this invoice.";
    case "nothing_to_refund":
      return sv ? "Kunden har inte betalat för mycket på fakturan." : "The customer has not overpaid on this invoice.";
    case "fx_rate":
      return sv
        ? "Valutakursen kunde inte hämtas. Ange beloppet i kronor som kom in på kontot."
        : "The exchange rate could not be fetched. Enter the amount in kronor that reached the account.";
  }
}

// ─── Amounts per VAT rate ────────────────────────────────────────────────────

type ItemRow = { vatRate: unknown; netAmount: unknown; vatAmount: unknown; totalAmount: unknown; rotRutLabour?: boolean };

export type RateGroup = { rate: number; net: number; vat: number; gross: number; labour: number };

const rateKey = (rate: number) => Math.round(rate * 10_000) / 10_000;

/** The invoice lines summed per VAT rate, highest rate first. */
export const invoiceRateGroups = (items: ItemRow[]): RateGroup[] => {
  const groups = new Map<number, RateGroup>();
  for (const item of items) {
    const rate = rateKey(asNumber(item.vatRate));
    const group = groups.get(rate) ?? { rate, net: 0, vat: 0, gross: 0, labour: 0 };
    group.net = round2(group.net + asNumber(item.netAmount));
    group.vat = round2(group.vat + asNumber(item.vatAmount));
    group.gross = round2(group.gross + asNumber(item.totalAmount));
    if (item.rotRutLabour) group.labour = round2(group.labour + asNumber(item.totalAmount));
    groups.set(rate, group);
  }
  return [...groups.values()].filter((group) => group.gross > 0).sort((a, b) => b.rate - a.rate);
};

/**
 * Part of an invoice (a credit, a bad debt) split over its VAT rates in
 * proportion to each rate's share of the total. The VAT in each part keeps
 * the invoice's own ratio, so crediting the whole invoice gives back exactly
 * what was booked.
 */
export const splitAcrossRates = (amount: number, groups: RateGroup[]) => {
  const total = round2(groups.reduce((sum, group) => sum + group.gross, 0));
  if (total <= 0 || groups.length === 0) return [];
  let left = round2(amount);
  return groups.map((group, index) => {
    const gross = index === groups.length - 1 ? left : round2((amount * group.gross) / total);
    left = round2(left - gross);
    const whole = Math.abs(gross - group.gross) < 0.005;
    const vat = whole ? group.vat : round2((gross * group.vat) / group.gross);
    return { rate: group.rate, gross, vat, net: round2(gross - vat), labour: group.labour };
  });
};

/** Skatteverket's part of each rate: the reduction follows the labour lines. */
const skatteverketPerRate = (deduction: number, groups: { labour: number }[]) => {
  const whole = Math.floor(deduction + 1e-9);
  const weights = groups.map((group) => group.labour);
  if (whole <= 0 || weights.every((weight) => weight <= 0)) return groups.map(() => 0);
  const parts = splitWholeKronor(whole, weights);
  // Öre in the reduction (not expected, it is whole kronor) go on the first labour rate.
  const first = weights.findIndex((weight) => weight > 0);
  parts[first] = round2(parts[first] + round2(deduction - whole));
  return parts;
};

// ─── Currency ────────────────────────────────────────────────────────────────

/** The rate to SEK on a day. Null for SEK. Throws AccrualError("fx_rate") when it cannot be fetched. */
export const fxRateOn = async (currency: string, date: Date, override?: number | null): Promise<number | null> => {
  if (normalizeCurrency(currency) === "SEK") return null;
  if (override && Number.isFinite(override) && override > 0) return override;
  try {
    const converted = await convertToSekAtDate({ currency, date, grossAmount: 1 });
    if (!converted.fxRateToSek) throw new Error("no rate");
    return converted.fxRateToSek;
  } catch {
    throw new AccrualError("fx_rate", 502);
  }
};

const sek = (amount: number, fx: number | null) => (fx ? round2(amount * fx) : round2(amount));

const fxFields = (currency: string, fx: number | null, date: Date) =>
  fx ? { sourceCurrency: normalizeCurrency(currency), fxRateToSek: fx, fxRateDate: date } : {};

// ─── What is on the receivable accounts for one invoice ──────────────────────

/**
 * What the ledger holds for the invoice on 1510 (customer) and 1513
 * (Skatteverket), in SEK, from every entry in force that belongs to it.
 */
export const invoiceReceivables = async (db: Db, invoiceId: string) => {
  const invoice = await db.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      rotRutPayoutTransactionId: true,
      ledgerEntries: { select: { transactionId: true } },
      payments: { select: { transactionId: true } },
      creditNotes: { select: { transactionId: true } }
    }
  });
  if (!invoice) return { customer: 0, skatteverket: 0 };
  const ids = [
    invoice.rotRutPayoutTransactionId,
    ...invoice.ledgerEntries.map((row) => row.transactionId),
    ...invoice.payments.map((row) => row.transactionId),
    ...invoice.creditNotes.map((row) => row.transactionId)
  ].filter((id): id is string => Boolean(id));
  if (ids.length === 0) return { customer: 0, skatteverket: 0 };
  const lines = await db.journalLine.findMany({
    where: { transactionId: { in: ids }, transaction: ACTIVE_TRANSACTION, account: { code: { in: ["1510", "1513"] } } },
    select: { debit: true, credit: true, account: { select: { code: true } } }
  });
  let customer = 0;
  let skatteverket = 0;
  for (const line of lines) {
    const value = asNumber(line.debit) - asNumber(line.credit);
    if (line.account.code === "1510") customer += value;
    else skatteverket += value;
  }
  return { customer: round2(customer), skatteverket: round2(skatteverket) };
};

// ─── Issue ───────────────────────────────────────────────────────────────────

const texts = (locale: string | null | undefined) => {
  const sv = locale === "sv";
  return {
    issue: (number: string, customer: string) => (sv ? `Faktura ${number}, ${customer}` : `Invoice ${number}, ${customer}`),
    payment: (number: string) => (sv ? `Betalning faktura ${number}` : `Payment on invoice ${number}`),
    credit: (note: string, number: string) =>
      sv ? `Kreditfaktura ${note} för faktura ${number}` : `Credit note ${note} for invoice ${number}`,
    refund: (number: string) => (sv ? `Återbetalning till kund, faktura ${number}` : `Refund to customer, invoice ${number}`),
    badDebt: (number: string, customer: string) =>
      sv ? `Konstaterad kundförlust, faktura ${number}, ${customer}` : `Confirmed bad debt, invoice ${number}, ${customer}`,
    payout: (type: string, number: string) =>
      sv
        ? `${type === "ROT" ? "Rot" : "Rut"}utbetalning från Skatteverket, faktura ${number}`
        : `${type} payout from Skatteverket, invoice ${number}`,
    refused: (type: string, number: string) =>
      sv
        ? `${type === "ROT" ? "Rot" : "Rut"}avdrag som Skatteverket inte betalade, flyttas till kunden, faktura ${number}`
        : `${type} reduction Skatteverket did not pay, moved to the customer, invoice ${number}`
  };
};

type IssueInvoice = {
  id: string;
  businessId: string;
  invoiceNumber: string;
  customerName: string;
  issueDate: Date;
  currency: string;
  rotRutType: string | null;
  rotRutDeduction: unknown;
  items: ItemRow[];
};

/**
 * Books a newly created invoice on its invoice date: one entry per VAT rate.
 * Runs in the caller's transaction, with the invoice row.
 */
export const bookInvoiceIssue = async (
  db: Db,
  input: { invoice: IssueInvoice; locale: string | null | undefined; fxRateToSek: number | null }
) => {
  const { invoice } = input;
  const text = texts(input.locale);
  const groups = invoiceRateGroups(invoice.items);
  const deduction = isRotRutType(invoice.rotRutType) ? asNumber(invoice.rotRutDeduction ?? 0) : 0;
  const skatteverket = skatteverketPerRate(deduction, groups);
  const transactions = [];
  for (const [index, group] of groups.entries()) {
    const net = sek(group.net, input.fxRateToSek);
    const vat = sek(group.vat, input.fxRateToSek);
    const gross = round2(net + vat);
    const accounts = invoiceSalesAccounts(group.rate);
    const skv = skatteverket[index];
    const lines: AccrualLine[] = [
      { code: "1510", debit: round2(gross - skv), credit: 0 },
      { code: "1513", debit: skv, credit: 0 },
      { code: accounts.sales, debit: 0, credit: accounts.vat ? net : gross },
      ...(accounts.vat ? [{ code: accounts.vat, debit: 0, credit: vat }] : [])
    ];
    const transaction = await postInvoiceEntry(db, {
      businessId: invoice.businessId,
      txnDate: invoice.issueDate,
      description: text.issue(invoice.invoiceNumber, invoice.customerName),
      direction: TransactionDirections.INCOME,
      grossAmount: gross,
      netAmount: accounts.vat ? net : gross,
      vatAmount: accounts.vat ? vat : 0,
      vatRate: accounts.vat ? group.rate : 0,
      reference: invoice.invoiceNumber,
      lines,
      ...fxFields(invoice.currency, input.fxRateToSek, invoice.issueDate)
    });
    await db.invoiceLedgerEntry.create({
      data: { businessId: invoice.businessId, invoiceId: invoice.id, transactionId: transaction.id, kind: "ISSUE" }
    });
    transactions.push(transaction);
  }
  return transactions;
};

// ─── Payment, overpayment and refund ─────────────────────────────────────────

type SettleInvoice = {
  id: string;
  businessId: string;
  invoiceNumber: string;
  currency: string;
  fxRateToSek: unknown;
};

/**
 * A customer payment on an invoice booked when issued: bank against the
 * receivable, with any exchange difference. `final` clears what is left of
 * the receivable, so rounding never leaves öre behind.
 */
export const bookInvoiceSettlement = async (
  db: Db,
  input: {
    invoice: SettleInvoice;
    amount: number;
    paymentDate: Date;
    description: string;
    reference: string;
    final: boolean;
    /** Foreign currency: what reached the bank, in SEK. Left out: the day's rate. */
    amountSek?: number | null;
    bankAccountCode?: string;
    paidInvoiceId?: string;
  }
) => {
  const { invoice } = input;
  const bank = input.bankAccountCode ?? "1930";
  const foreign = normalizeCurrency(invoice.currency) !== "SEK";
  if (!foreign) {
    const amount = round2(input.amount);
    return postInvoiceEntry(db, {
      businessId: invoice.businessId,
      txnDate: input.paymentDate,
      description: input.description,
      direction: TransactionDirections.INCOME,
      grossAmount: amount,
      netAmount: amount,
      vatAmount: 0,
      vatRate: 0,
      reference: input.reference,
      paidInvoiceId: input.paidInvoiceId,
      lines: [
        { code: bank, debit: amount, credit: 0, note: "counterparty_bank" },
        { code: "1510", debit: 0, credit: amount }
      ]
    });
  }

  const paymentRate =
    input.amountSek && input.amountSek > 0 ? round2(input.amountSek) / input.amount : await fxRateOn(invoice.currency, input.paymentDate);
  const bankSek = input.amountSek && input.amountSek > 0 ? round2(input.amountSek) : sek(input.amount, paymentRate);
  const bookedRate = invoice.fxRateToSek ? asNumber(invoice.fxRateToSek) : paymentRate;
  const left = input.final ? (await invoiceReceivables(db, invoice.id)).customer : 0;
  const cleared = input.final && left > 0 ? left : sek(input.amount, bookedRate);
  const difference = round2(bankSek - cleared);
  return postInvoiceEntry(db, {
    businessId: invoice.businessId,
    txnDate: input.paymentDate,
    description: input.description,
    direction: TransactionDirections.INCOME,
    grossAmount: bankSek,
    netAmount: bankSek,
    vatAmount: 0,
    vatRate: 0,
    reference: input.reference,
    paidInvoiceId: input.paidInvoiceId,
    lines: [
      { code: bank, debit: bankSek, credit: 0, note: "counterparty_bank" },
      { code: "1510", debit: 0, credit: cleared },
      ...(difference > 0 ? [{ code: "3960", debit: 0, credit: difference }] : []),
      ...(difference < 0 ? [{ code: "7960", debit: -difference, credit: 0 }] : [])
    ],
    ...fxFields(invoice.currency, paymentRate, input.paymentDate)
  });
};

/** Money paid back to the customer: the receivable against the bank. Booked at the invoice's own rate. */
export const bookInvoiceRefund = async (
  db: Db,
  input: { invoice: SettleInvoice; amount: number; date: Date; locale: string | null | undefined; reference?: string }
) => {
  const { invoice } = input;
  const fx = invoice.fxRateToSek ? asNumber(invoice.fxRateToSek) : null;
  const amount = sek(input.amount, fx);
  return postInvoiceEntry(db, {
    businessId: invoice.businessId,
    txnDate: input.date,
    description: texts(input.locale).refund(invoice.invoiceNumber),
    direction: TransactionDirections.EXPENSE,
    grossAmount: amount,
    netAmount: amount,
    vatAmount: 0,
    vatRate: 0,
    reference: input.reference ?? invoice.invoiceNumber,
    lines: [
      { code: "1510", debit: amount, credit: 0 },
      { code: "1930", debit: 0, credit: amount, note: "counterparty_bank" }
    ],
    ...fxFields(invoice.currency, fx, input.date)
  });
};

// ─── Credit note and bad debt ────────────────────────────────────────────────

type ReverseInvoice = SettleInvoice & { customerName: string; rotRutType: string | null; rotRutDeduction: unknown; items: ItemRow[] };

/**
 * Takes part of the invoice back out of sales and output VAT, against the
 * receivable: a credit note (creditNoteId set, kind CREDIT) or a bad debt
 * (expense account 6351, kind BAD_DEBT). `skatteverketPart` is the part of a
 * ROT/RUT credit that cancels Skatteverket's share (1513).
 */
const bookReversal = async (
  db: Db,
  input: {
    invoice: ReverseInvoice;
    amount: number;
    date: Date;
    description: string;
    kind: "CREDIT" | "BAD_DEBT";
    creditNoteId?: string;
    skatteverketPart?: number;
    reference: string;
  }
) => {
  const { invoice } = input;
  const fx = invoice.fxRateToSek ? asNumber(invoice.fxRateToSek) : null;
  const groups = invoiceRateGroups(invoice.items);
  const parts = splitAcrossRates(input.amount, groups);
  const skatteverket = skatteverketPerRate(input.skatteverketPart ?? 0, parts);
  const transactions = [];
  for (const [index, part] of parts.entries()) {
    if (part.gross <= 0) continue;
    const net = sek(part.net, fx);
    const vat = sek(part.vat, fx);
    const gross = round2(net + vat);
    const accounts = invoiceSalesAccounts(part.rate);
    const skv = Math.min(gross, skatteverket[index]);
    const debitNet = accounts.vat ? net : gross;
    const lines: AccrualLine[] = [
      { code: input.kind === "BAD_DEBT" ? "6351" : accounts.sales, debit: debitNet, credit: 0 },
      ...(accounts.vat ? [{ code: accounts.vat, debit: vat, credit: 0 }] : []),
      { code: "1513", debit: 0, credit: skv },
      { code: "1510", debit: 0, credit: round2(gross - skv) }
    ];
    // Negative sales: the VAT return lowers boxes 05 and 10 to 12 in this period.
    const transaction = await postInvoiceEntry(db, {
      businessId: invoice.businessId,
      txnDate: input.date,
      description: input.description,
      direction: TransactionDirections.INCOME,
      grossAmount: -gross,
      netAmount: -debitNet,
      vatAmount: accounts.vat ? -vat : 0,
      vatRate: accounts.vat ? part.rate : 0,
      reference: input.reference,
      lines,
      ...fxFields(invoice.currency, fx, input.date)
    });
    await db.invoiceLedgerEntry.create({
      data: {
        businessId: invoice.businessId,
        invoiceId: invoice.id,
        transactionId: transaction.id,
        kind: input.kind,
        creditNoteId: input.creditNoteId ?? null
      }
    });
    transactions.push(transaction);
  }
  return transactions;
};

export const bookInvoiceCredit = (
  db: Db,
  input: {
    invoice: ReverseInvoice;
    amount: number;
    date: Date;
    creditNoteId: string;
    creditNoteNumber: string;
    skatteverketPart: number;
    locale: string | null | undefined;
  }
) =>
  bookReversal(db, {
    invoice: input.invoice,
    amount: input.amount,
    date: input.date,
    description: texts(input.locale).credit(input.creditNoteNumber, input.invoice.invoiceNumber),
    kind: "CREDIT",
    creditNoteId: input.creditNoteId,
    skatteverketPart: input.skatteverketPart,
    reference: input.creditNoteNumber
  });

// ─── Actions on an invoice ───────────────────────────────────────────────────

const loadForAction = async (db: Db, businessId: string, invoiceId: string) => {
  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId, businessId },
    include: { ...invoiceBalanceInclude, items: true, business: { select: { locale: true } } }
  });
  if (!invoice) throw new AccrualError("not_found", 404);
  return invoice;
};

/**
 * Konstaterad kundförlust: writes off what the customer still owes on an
 * invoice booked when issued. The VAT on it is reversed in the period of
 * `date`. Only the customer's part; Skatteverket's ROT/RUT part is settled by
 * its payout.
 */
export const writeOffInvoice = async (
  db: PrismaClient,
  input: { businessId: string; invoiceId: string; date: Date; userId?: string | null; reason?: string | null }
) =>
  db.$transaction(async (tx) => {
    const invoice = await loadForAction(tx, input.businessId, input.invoiceId);
    if (invoice.status === "VOID") throw new AccrualError("void");
    if (!isAccrualInvoice(invoice)) throw new AccrualError("cash_method");
    if (asNumber(invoice.writtenOffAmount) > 0) throw new AccrualError("written_off");
    const amounts = invoiceAmounts(invoice);
    const amount = amounts.remainingAmount;
    if (amount <= 0) throw new AccrualError("nothing_to_write_off");

    const transactions = await bookReversal(tx, {
      invoice,
      amount,
      date: input.date,
      description: texts(invoice.business.locale).badDebt(invoice.invoiceNumber, invoice.customerName),
      kind: "BAD_DEBT",
      reference: invoice.invoiceNumber
    });
    const status = storedStatusFor({ ...amounts, writtenOffAmount: amount });
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { writtenOffAmount: amount, writtenOffAt: input.date, status }
    });
    await tx.auditLog.create({
      data: {
        businessId: input.businessId,
        userId: input.userId ?? undefined,
        entityType: "Invoice",
        entityId: invoice.id,
        action: "WRITE_OFF",
        afterJson: JSON.stringify({ amount, date: input.date, reason: input.reason ?? null })
      }
    });
    return { amount, transactions };
  });

/** Takes a write-off back: its entries are cancelled with reversing entries. */
export const undoWriteOff = async (db: PrismaClient, input: { businessId: string; invoiceId: string; userId?: string | null }) =>
  db.$transaction(async (tx) => {
    const invoice = await loadForAction(tx, input.businessId, input.invoiceId);
    if (asNumber(invoice.writtenOffAmount) <= 0) throw new AccrualError("not_written_off");
    const entries = await tx.invoiceLedgerEntry.findMany({ where: { invoiceId: invoice.id, kind: "BAD_DEBT" } });
    const active = await tx.transaction.findMany({
      where: { id: { in: entries.map((entry) => entry.transactionId) }, ...ACTIVE_TRANSACTION },
      select: { id: true }
    });
    for (const row of active) {
      await voidTransaction(tx, {
        businessId: input.businessId,
        transactionId: row.id,
        userId: input.userId,
        reason: `Bad debt on invoice ${invoice.invoiceNumber} undone`
      });
    }
    const amounts = invoiceAmounts({ ...invoice, writtenOffAmount: 0, status: "UNPAID" });
    const status = storedStatusFor(amounts);
    await tx.invoice.update({
      where: { id: invoice.id },
      data: { writtenOffAmount: 0, writtenOffAt: null, status, ...(status === "PAID" ? {} : { paidAt: null }) }
    });
    return { reversed: active.length };
  });

/**
 * Pays back what the customer paid beyond what they owed. Booked as a
 * negative payment on the invoice, so the paid total is right again.
 */
export const refundOverpayment = async (
  db: PrismaClient,
  input: { businessId: string; invoiceId: string; paidOn: Date }
) =>
  db.$transaction(async (tx) => {
    const invoice = await loadForAction(tx, input.businessId, input.invoiceId);
    if (!isAccrualInvoice(invoice)) throw new AccrualError("cash_method");
    const amounts = invoiceAmounts(invoice);
    if (amounts.overpaidAmount <= 0) throw new AccrualError("nothing_to_refund");
    const transaction = await bookInvoiceRefund(tx, {
      invoice,
      amount: amounts.overpaidAmount,
      date: input.paidOn,
      locale: invoice.business.locale
    });
    const payment = await tx.invoicePayment.create({
      data: {
        businessId: input.businessId,
        invoiceId: invoice.id,
        transactionId: transaction.id,
        paymentDate: input.paidOn,
        amount: -amounts.overpaidAmount,
        currency: invoice.currency,
        notes: invoice.business.locale === "sv" ? "Återbetalning av överbetalning" : "Refund of overpayment"
      }
    });
    return { amount: amounts.overpaidAmount, transaction, payment };
  });

/**
 * Makulering: cancels an invoice nothing has happened to yet. An invoice
 * booked when issued gets its issue entries reversed; one booked when paid
 * had nothing booked, so only its status changes. The invoice and its number
 * stay, marked as cancelled.
 */
export const cancelInvoice = async (
  db: PrismaClient,
  input: { businessId: string; invoiceId: string; userId?: string | null; reason?: string | null }
) =>
  db.$transaction(async (tx) => {
    const invoice = await loadForAction(tx, input.businessId, input.invoiceId);
    if (invoice.status === "VOID") throw new AccrualError("void");
    const amounts = invoiceAmounts(invoice);
    if (amounts.paidAmount !== 0 || invoice.payments.some((row) => !row.transaction?.voidedAt)) throw new AccrualError("has_payments");
    if (amounts.creditedAmount > 0) throw new AccrualError("has_credits");
    if (asNumber(invoice.writtenOffAmount) > 0) throw new AccrualError("written_off");
    if (invoice.rotRutRequestedAt || invoice.rotRutPaidOutAt) throw new AccrualError("rot_rut_requested");

    let reversals = 0;
    if (isAccrualInvoice(invoice)) {
      const entries = await tx.invoiceLedgerEntry.findMany({ where: { invoiceId: invoice.id } });
      const active = await tx.transaction.findMany({
        where: { id: { in: entries.map((entry) => entry.transactionId) }, ...ACTIVE_TRANSACTION },
        select: { id: true }
      });
      for (const row of active) {
        await voidTransaction(tx, {
          businessId: input.businessId,
          transactionId: row.id,
          userId: input.userId,
          reason: (input.reason?.trim() || `Invoice ${invoice.invoiceNumber} cancelled`).slice(0, 500)
        });
        reversals += 1;
      }
    }
    await tx.invoice.update({ where: { id: invoice.id }, data: { status: "VOID" } });
    await tx.auditLog.create({
      data: {
        businessId: input.businessId,
        userId: input.userId ?? undefined,
        entityType: "Invoice",
        entityId: invoice.id,
        action: "CANCEL",
        afterJson: JSON.stringify({ reason: input.reason ?? null, reversals })
      }
    });
    return { reversals };
  });

/**
 * Skatteverket's ROT/RUT payout on an invoice booked when issued: what arrived
 * clears its part on 1513, and a refused part moves to the customer on 1510.
 * One entry, so undoing the payout is one reversal.
 */
export const bookRotRutPayoutAccrual = async (
  db: Db,
  input: {
    invoice: SettleInvoice & { rotRutType: string };
    amount: number;
    shortfall: number;
    paidOn: Date;
    locale: string | null | undefined;
  }
) => {
  const text = texts(input.locale);
  const amount = round2(input.amount);
  const shortfall = round2(input.shortfall);
  const lines: AccrualLine[] = [
    { code: "1930", debit: amount, credit: 0, note: "counterparty_bank" },
    { code: "1513", debit: 0, credit: amount },
    { code: "1510", debit: shortfall, credit: 0 },
    { code: "1513", debit: 0, credit: shortfall }
  ];
  const description =
    amount > 0 ? text.payout(input.invoice.rotRutType, input.invoice.invoiceNumber) : text.refused(input.invoice.rotRutType, input.invoice.invoiceNumber);
  return postInvoiceEntry(db, {
    businessId: input.invoice.businessId,
    txnDate: input.paidOn,
    description,
    // Money in from Skatteverket is a bank receipt (no VAT: that was reported at issue). Only a move between receivables is a transfer.
    direction: amount > 0 ? TransactionDirections.INCOME : TransactionDirections.TRANSFER,
    grossAmount: amount > 0 ? amount : shortfall,
    netAmount: amount > 0 ? amount : shortfall,
    vatAmount: 0,
    vatRate: 0,
    reference: input.invoice.invoiceNumber,
    lines
  });
};

export { texts as accrualTexts };
