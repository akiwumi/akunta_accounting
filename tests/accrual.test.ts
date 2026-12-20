/**
 * Tests for invoices under fakturametoden: booked when issued, settled when
 * paid, credit notes, refunds, overpayment, bad debts, cancelling, another
 * currency, ROT/RUT with Skatteverket's part on 1513, and moving between
 * kontantmetoden and fakturametoden without rewriting anything.
 *
 * Every posting is checked for balance, its effect on the VAT return and the
 * account balances. Runs against a real PostgreSQL database built from
 * prisma/migrations (see scripts/test.sh). Each test uses its own business so
 * account balances are exactly that test's entries.
 *
 * Safety: refuses to run unless the database name ends in "_test".
 */

import assert from "node:assert/strict";
import { after, test } from "node:test";

import { swedishSoleTraderDefaultAccounts } from "@/lib/accounting/chartOfAccounts";
import { asNumber } from "@/lib/accounting/math";
import { prisma } from "@/lib/db";
import {
  AccrualError,
  cancelInvoice,
  invoiceRateGroups,
  invoiceReceivables,
  refundOverpayment,
  splitAcrossRates,
  undoWriteOff,
  writeOffInvoice
} from "@/lib/invoices/accrual";
import {
  invoiceAmounts,
  invoiceBalanceInclude,
  invoiceOpenAmounts,
  loadUnreportedInvoiceVat
} from "@/lib/invoices/balance";
import { createInvoiceRecord, type CreateInvoiceInput } from "@/lib/invoices/create";
import { createCreditNote, registerRefundPayout } from "@/lib/invoices/credit";
import { loadInvoiceForOutput } from "@/lib/invoices/load";
import { InvoicePaymentError, registerInvoicePayment } from "@/lib/invoices/payments";
import { buildRotRutRequestFile, registerRotRutPayout, undoRotRutPayout } from "@/lib/invoices/rotrut-actions";
import { computeInvoiceStatus } from "@/lib/invoices/status";
import { buildMomsdeklaration } from "@/lib/tax/momsdeklaration";

const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.endsWith("_test")) {
  throw new Error(`Refusing to run accrual tests against "${dbName}". Use a database whose name ends in _test.`);
}

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const SELLER = "19811218-9876";
const BUYER = "19121212-1212";
const SECOND_BUYER = "19800101-0001";

after(async () => {
  await prisma.$disconnect();
});

const newBusiness = async (name: string, method: "fakturametoden" | "kontantmetoden" = "fakturametoden") => {
  const business = await prisma.business.create({
    data: {
      name,
      locale: "sv",
      bookkeepingMethod: method,
      fiscalYearStart: day("2045-01-01"),
      personnummer: SELLER,
      fSkattRegistered: true,
      accounts: {
        create: swedishSoleTraderDefaultAccounts.map((a) => ({
          code: a.code,
          name: a.name,
          type: a.type,
          vatCode: a.vatCode,
          isSystem: a.isSystem ?? false
        }))
      }
    }
  });
  return business.id;
};

const plainItems = (net = 10_000): CreateInvoiceInput["items"] => [
  { description: "Konsulttjänst", quantity: 1, unitPrice: net, vatMode: "EXCLUSIVE", vatRate: 0.25 }
];

const makeInvoice = (businessId: string, issue: string, overrides: Partial<CreateInvoiceInput> = {}) =>
  prisma.$transaction((tx) =>
    createInvoiceRecord(tx, {
      businessId,
      customer: { name: "Kim Kund", email: "kim@example.se" },
      items: plainItems(),
      issueDate: day(issue),
      dueDate: null,
      ...overrides
    })
  );

/** Debit minus credit per account code for one entry. */
const linesOf = async (transactionId: string) => {
  const lines = await prisma.journalLine.findMany({ where: { transactionId }, include: { account: true } });
  const result: Record<string, number> = {};
  for (const line of lines) result[line.account.code] = Math.round(((result[line.account.code] ?? 0) + asNumber(line.debit) - asNumber(line.credit)) * 100) / 100;
  return result;
};

/** Debit minus credit per account over every entry of the business (cancelled ones net out with their corrections). */
const balances = async (businessId: string) => {
  const lines = await prisma.journalLine.findMany({ where: { transaction: { businessId } }, include: { account: true } });
  const result: Record<string, number> = {};
  for (const line of lines) result[line.account.code] = Math.round(((result[line.account.code] ?? 0) + asNumber(line.debit) - asNumber(line.credit)) * 100) / 100;
  for (const key of Object.keys(result)) if (result[key] === 0) delete result[key];
  return result;
};

/** Every entry of the business balances (the database checks it at commit; this checks the stored lines). */
const assertAllBalanced = async (businessId: string) => {
  const transactions = await prisma.transaction.findMany({ where: { businessId }, include: { lines: true } });
  for (const transaction of transactions) {
    const debit = transaction.lines.reduce((sum, line) => sum + asNumber(line.debit), 0);
    const credit = transaction.lines.reduce((sum, line) => sum + asNumber(line.credit), 0);
    assert.equal(Math.round(debit * 100), Math.round(credit * 100), `verification ${transaction.verificationNumber} does not balance`);
  }
};

const moms = (businessId: string, from: string, to: string) => buildMomsdeklaration({ businessId, from: day(from), to: day(to) });

const loadBalance = async (invoiceId: string) => {
  const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: invoiceBalanceInclude });
  return { invoice, amounts: invoiceAmounts(invoice) };
};

// ─── Pure helpers ────────────────────────────────────────────────────────────

test("an invoice is grouped per VAT rate, and a part of it splits with the invoice's own VAT ratio", () => {
  const groups = invoiceRateGroups([
    { vatRate: 0.25, netAmount: 1_000, vatAmount: 250, totalAmount: 1_250, rotRutLabour: true },
    { vatRate: 0.12, netAmount: 500, vatAmount: 60, totalAmount: 560 },
    { vatRate: 0.25, netAmount: 200, vatAmount: 50, totalAmount: 250 },
    { vatRate: 0, netAmount: 0, vatAmount: 0, totalAmount: 0 }
  ]);
  assert.deepEqual(groups, [
    { rate: 0.25, net: 1_200, vat: 300, gross: 1_500, labour: 1_250 },
    { rate: 0.12, net: 500, vat: 60, gross: 560, labour: 0 }
  ]);
  // The whole invoice gives back exactly what was booked.
  const whole = splitAcrossRates(2_060, groups);
  assert.deepEqual(whole.map((part) => [part.gross, part.net, part.vat]), [[1_500, 1_200, 300], [560, 500, 60]]);
  // A part adds up to the amount.
  const part = splitAcrossRates(1_000, groups);
  assert.equal(Math.round(part.reduce((sum, row) => sum + row.gross, 0) * 100) / 100, 1_000);
});

// ─── Issue and payment ───────────────────────────────────────────────────────

test("issuing books the receivable, sales and VAT in the invoice month; payments only move it to the bank", async () => {
  const businessId = await newBusiness("Accrual Basics");
  const invoice = await makeInvoice(businessId, "2045-03-28");
  assert.equal(invoice.ledgerMethod, "fakturametoden");

  const entries = await prisma.invoiceLedgerEntry.findMany({ where: { invoiceId: invoice.id } });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, "ISSUE");
  const issue = await prisma.transaction.findUniqueOrThrow({ where: { id: entries[0].transactionId } });
  assert.equal(issue.txnDate.toISOString().slice(0, 10), "2045-03-28");
  assert.equal(issue.direction, "INCOME");
  assert.deepEqual(
    [asNumber(issue.grossAmount), asNumber(issue.netAmount), asNumber(issue.vatAmount), asNumber(issue.vatRate)],
    [12_500, 10_000, 2_500, 0.25]
  );
  assert.deepEqual(await linesOf(issue.id), { "1510": 12_500, "3001": -10_000, "2610": -2_500 });

  // The VAT is in March, the month of the invoice date, although nothing has been paid.
  const march = await moms(businessId, "2045-03-01", "2045-03-31");
  assert.equal(march.boxes["05"], 10_000);
  assert.equal(march.boxes["10"], 2_500);
  assert.equal(march.crossCheck.ok, true);

  // A part payment, then the rest.
  const first = await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 5_000, paymentDate: day("2045-04-10") });
  assert.equal(first.status, "PARTIAL");
  assert.deepEqual(await linesOf(first.transaction.id), { "1930": 5_000, "1510": -5_000 });
  assert.equal(asNumber(first.transaction.vatAmount), 0);
  const second = await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 7_500, paymentDate: day("2045-04-20") });
  assert.equal(second.status, "PAID");
  assert.deepEqual(await linesOf(second.transaction.id), { "1930": 7_500, "1510": -7_500 });

  // Nothing for the payments in April's VAT return.
  const april = await moms(businessId, "2045-04-01", "2045-04-30");
  assert.equal(april.boxes["05"], 0);
  assert.equal(april.boxes["10"], 0);
  assert.equal(april.salesWithoutVat.amount, 0);
  assert.equal(april.crossCheck.ok, true);

  assert.deepEqual(await balances(businessId), { "1930": 12_500, "3001": -10_000, "2610": -2_500 });
  assert.deepEqual(await invoiceReceivables(prisma, invoice.id), { customer: 0, skatteverket: 0 });
  await assertAllBalanced(businessId);

  // Paid in one go: still a settlement, linked to the invoice.
  const whole = await makeInvoice(businessId, "2045-05-02");
  const paid = await registerInvoicePayment(prisma, { businessId, invoiceId: whole.id, amount: 12_500, paymentDate: day("2045-05-20") });
  assert.equal(paid.transaction.paidInvoiceId, whole.id);
  assert.deepEqual(await linesOf(paid.transaction.id), { "1930": 12_500, "1510": -12_500 });

  // The kontantmetoden year-end checks leave these invoices alone: their VAT is already reported.
  const unpaid = await makeInvoice(businessId, "2045-12-20");
  assert.deepEqual(await loadUnreportedInvoiceVat(prisma, { businessId, end: day("2045-12-31") }), { count: 0, amount: 0 });
  const stored = await prisma.invoice.findUniqueOrThrow({ where: { id: unpaid.id }, include: invoiceBalanceInclude });
  assert.deepEqual(invoiceOpenAmounts(stored, day("2045-12-31")), { customer: 12_500, skatteverket: 0, bookedAtIssue: true });
});

test("an invoice with several VAT rates is booked per rate on the right accounts and boxes", async () => {
  const businessId = await newBusiness("Accrual Rates");
  const invoice = await makeInvoice(businessId, "2045-02-10", {
    items: [
      { description: "Tjänst", quantity: 1, unitPrice: 1_000, vatMode: "EXCLUSIVE", vatRate: 0.25 },
      { description: "Livsmedel", quantity: 1, unitPrice: 500, vatMode: "EXCLUSIVE", vatRate: 0.12 },
      { description: "Bok", quantity: 1, unitPrice: 200, vatMode: "EXCLUSIVE", vatRate: 0.06 },
      { description: "Porto", quantity: 1, unitPrice: 100, vatMode: "NO_VAT", vatRate: 0 }
    ]
  });
  const entries = await prisma.invoiceLedgerEntry.findMany({ where: { invoiceId: invoice.id } });
  assert.equal(entries.length, 4);
  assert.deepEqual(await balances(businessId), {
    "1510": 2_122,
    "3001": -1_000,
    "2610": -250,
    "3041": -500,
    "2620": -60,
    "3046": -200,
    "2630": -12,
    "3051": -100
  });
  const february = await moms(businessId, "2045-02-01", "2045-02-28");
  assert.equal(february.boxes["05"], 1_700);
  assert.equal(february.boxes["10"], 250);
  assert.equal(february.boxes["11"], 60);
  assert.equal(february.boxes["12"], 12);
  assert.equal(february.unclassified.length, 0);
  assert.equal(february.crossCheck.ok, true);

  // Paid in full, the receivable is gone.
  await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 2_122, paymentDate: day("2045-03-01") });
  assert.equal((await balances(businessId))["1510"], undefined);
  await assertAllBalanced(businessId);
});

// ─── Credit notes and refunds ────────────────────────────────────────────────

test("a credit note takes sales and VAT back in its own month; a refund only moves money", async () => {
  const businessId = await newBusiness("Accrual Credit");
  const invoice = await makeInvoice(businessId, "2045-03-05");

  // Part credit of the unpaid invoice: 2 500 including VAT.
  const part = await createCreditNote(prisma, { businessId, invoiceId: invoice.id, amount: 2_500, issueDate: day("2045-04-02") });
  assert.equal(part.pendingRefund, 0);
  assert.equal(part.transaction, null);
  const creditEntries = await prisma.invoiceLedgerEntry.findMany({ where: { invoiceId: invoice.id, kind: "CREDIT" } });
  assert.equal(creditEntries.length, 1);
  assert.equal(creditEntries[0].creditNoteId, part.creditNote.id);
  assert.deepEqual(await linesOf(creditEntries[0].transactionId), { "3001": 2_000, "2610": 500, "1510": -2_500 });
  const april = await moms(businessId, "2045-04-01", "2045-04-30");
  assert.equal(april.boxes["05"], -2_000);
  assert.equal(april.boxes["10"], -500);
  assert.equal(april.crossCheck.ok, true);
  assert.equal((await loadBalance(invoice.id)).amounts.remainingAmount, 10_000);

  // The customer pays the 10 000, then gets 4 000 back on a second credit note, paid out the same day.
  await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 10_000, paymentDate: day("2045-04-15") });
  const refund = await createCreditNote(prisma, {
    businessId,
    invoiceId: invoice.id,
    amount: 4_000,
    issueDate: day("2045-05-03"),
    refundPaidOn: day("2045-05-04")
  });
  assert.equal(refund.refundPart, 4_000);
  assert.ok(refund.transaction);
  assert.deepEqual(await linesOf(refund.transaction.id), { "1510": 4_000, "1930": -4_000 });
  assert.equal(refund.transaction.direction, "EXPENSE");
  const may = await moms(businessId, "2045-05-01", "2045-05-31");
  assert.equal(may.boxes["05"], -3_200);
  assert.equal(may.boxes["10"], -800);
  assert.equal(may.boxes["48"], 0);
  assert.equal(may.crossCheck.ok, true);

  assert.deepEqual(await balances(businessId), { "1930": 6_000, "3001": -4_800, "2610": -1_200 });

  // A refund registered later.
  const later = await makeInvoice(businessId, "2045-06-01");
  await registerInvoicePayment(prisma, { businessId, invoiceId: later.id, amount: 12_500, paymentDate: day("2045-06-05") });
  const pending = await createCreditNote(prisma, { businessId, invoiceId: later.id, amount: 12_500, issueDate: day("2045-06-10") });
  assert.equal(pending.pendingRefund, 12_500);
  assert.deepEqual(await invoiceReceivables(prisma, later.id), { customer: -12_500, skatteverket: 0 });
  const payout = await registerRefundPayout(prisma, { businessId, invoiceId: later.id, paidOn: day("2045-06-20") });
  assert.equal(payout.refunded, 12_500);
  assert.deepEqual(await linesOf(payout.transactions[0].id), { "1510": 12_500, "1930": -12_500 });
  assert.deepEqual(await invoiceReceivables(prisma, later.id), { customer: 0, skatteverket: 0 });
  assert.equal((await loadBalance(later.id)).amounts.pendingRefund, 0);
  await assertAllBalanced(businessId);
});

test("an overpayment is kept as the customer's credit on 1510 until it is paid back", async () => {
  const businessId = await newBusiness("Accrual Overpaid");
  const invoice = await makeInvoice(businessId, "2045-03-05");

  await assert.rejects(
    registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 13_000, paymentDate: day("2045-03-20") }),
    (error: unknown) => error instanceof InvoicePaymentError && error.code === "too_much"
  );
  const paid = await registerInvoicePayment(prisma, {
    businessId,
    invoiceId: invoice.id,
    amount: 13_000,
    paymentDate: day("2045-03-20"),
    acceptOverpayment: true
  });
  assert.equal(paid.status, "PAID");
  assert.equal(paid.overpaid, 500);
  assert.deepEqual(await linesOf(paid.transaction.id), { "1930": 13_000, "1510": -13_000 });
  let state = await loadBalance(invoice.id);
  assert.equal(state.amounts.overpaidAmount, 500);
  assert.equal(state.amounts.remainingAmount, 0);
  assert.deepEqual(await invoiceReceivables(prisma, invoice.id), { customer: -500, skatteverket: 0 });

  const back = await refundOverpayment(prisma, { businessId, invoiceId: invoice.id, paidOn: day("2045-03-25") });
  assert.equal(back.amount, 500);
  assert.equal(asNumber(back.payment.amount), -500);
  assert.deepEqual(await linesOf(back.transaction.id), { "1510": 500, "1930": -500 });
  state = await loadBalance(invoice.id);
  assert.equal(state.amounts.overpaidAmount, 0);
  assert.equal(state.amounts.paidAmount, 12_500);
  await assert.rejects(refundOverpayment(prisma, { businessId, invoiceId: invoice.id, paidOn: day("2045-03-26") }), (error: unknown) => error instanceof AccrualError && error.code === "nothing_to_refund");

  const march = await moms(businessId, "2045-03-01", "2045-03-31");
  assert.equal(march.boxes["05"], 10_000);
  assert.equal(march.boxes["48"], 0);
  assert.deepEqual(await balances(businessId), { "1930": 12_500, "3001": -10_000, "2610": -2_500 });
  await assertAllBalanced(businessId);
});

// ─── Bad debt and cancelling ─────────────────────────────────────────────────

test("a confirmed bad debt writes off the rest with its VAT, in the month it is established, and can be undone", async () => {
  const businessId = await newBusiness("Accrual Bad Debt");
  const invoice = await makeInvoice(businessId, "2045-03-05");
  await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 2_500, paymentDate: day("2045-04-01") });

  const result = await writeOffInvoice(prisma, { businessId, invoiceId: invoice.id, date: day("2045-09-30"), reason: "Konkurs" });
  assert.equal(result.amount, 10_000);
  assert.deepEqual(await linesOf(result.transactions[0].id), { "6351": 8_000, "2610": 2_000, "1510": -10_000 });
  const september = await moms(businessId, "2045-09-01", "2045-09-30");
  assert.equal(september.boxes["05"], -8_000);
  assert.equal(september.boxes["10"], -2_000);
  assert.equal(september.crossCheck.ok, true);

  const state = await loadBalance(invoice.id);
  assert.equal(state.amounts.writtenOffAmount, 10_000);
  assert.equal(state.amounts.remainingAmount, 0);
  const status = computeInvoiceStatus({ status: state.invoice.status, ...state.amounts, dueDate: state.invoice.dueDate, sentAt: null, today: day("2045-10-01") });
  assert.equal(status.kind, "WRITTEN_OFF");
  assert.deepEqual(await balances(businessId), { "1930": 2_500, "3001": -10_000, "2610": -500, "6351": 8_000 });
  await assert.rejects(writeOffInvoice(prisma, { businessId, invoiceId: invoice.id, date: day("2045-10-01") }), (error: unknown) => error instanceof AccrualError && error.code === "written_off");

  // Undone: the write-off is cancelled with a correction and the customer owes the rest again.
  await undoWriteOff(prisma, { businessId, invoiceId: invoice.id });
  const again = await loadBalance(invoice.id);
  assert.equal(again.amounts.writtenOffAmount, 0);
  assert.equal(again.amounts.remainingAmount, 10_000);
  assert.equal(again.invoice.status, "PARTIAL");
  const septemberAfter = await moms(businessId, "2045-09-01", "2045-09-30");
  assert.equal(septemberAfter.boxes["05"], 0);
  assert.equal(septemberAfter.boxes["10"], 0);
  assert.deepEqual(await balances(businessId), { "1510": 10_000, "1930": 2_500, "3001": -10_000, "2610": -2_500 });

  // Kontantmetoden: nothing was booked, so there is nothing to write off.
  const cashBusiness = await newBusiness("Cash Bad Debt", "kontantmetoden");
  const cash = await makeInvoice(cashBusiness, "2045-03-05");
  await assert.rejects(writeOffInvoice(prisma, { businessId: cashBusiness, invoiceId: cash.id, date: day("2045-09-30") }), (error: unknown) => error instanceof AccrualError && error.code === "cash_method");
  await assertAllBalanced(businessId);
});

test("cancelling an issued invoice reverses its entries; one with a payment cannot be cancelled", async () => {
  const businessId = await newBusiness("Accrual Cancel");
  const invoice = await makeInvoice(businessId, "2045-03-05");
  const result = await cancelInvoice(prisma, { businessId, invoiceId: invoice.id, reason: "Fel kund" });
  assert.equal(result.reversals, 1);
  assert.equal((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status, "VOID");
  // The entry is still there, cancelled, with its correction: nothing deleted.
  const entry = await prisma.invoiceLedgerEntry.findFirstOrThrow({ where: { invoiceId: invoice.id } });
  const issue = await prisma.transaction.findUniqueOrThrow({ where: { id: entry.transactionId }, include: { reversedBy: true } });
  assert.ok(issue.voidedAt);
  assert.ok(issue.reversedBy);
  assert.deepEqual(await balances(businessId), {});
  const march = await moms(businessId, "2045-03-01", "2045-03-31");
  assert.equal(march.boxes["05"], 0);
  assert.equal(march.boxes["10"], 0);
  await assert.rejects(cancelInvoice(prisma, { businessId, invoiceId: invoice.id }), (error: unknown) => error instanceof AccrualError && error.code === "void");

  const paid = await makeInvoice(businessId, "2045-03-06");
  await registerInvoicePayment(prisma, { businessId, invoiceId: paid.id, amount: 100, paymentDate: day("2045-03-10") });
  await assert.rejects(cancelInvoice(prisma, { businessId, invoiceId: paid.id }), (error: unknown) => error instanceof AccrualError && error.code === "has_payments");

  // Kontantmetoden: nothing booked, only the status changes.
  const cashBusiness = await newBusiness("Cash Cancel", "kontantmetoden");
  const cash = await makeInvoice(cashBusiness, "2045-03-05");
  assert.deepEqual(await cancelInvoice(prisma, { businessId: cashBusiness, invoiceId: cash.id }), { reversals: 0 });
  assert.equal(await prisma.transaction.count({ where: { businessId: cashBusiness } }), 0);
  await assertAllBalanced(businessId);
});

// ─── Another currency ────────────────────────────────────────────────────────

test("in another currency the receivable is booked at the invoice date's rate and differences go to 3960 or 7960", async () => {
  const businessId = await newBusiness("Accrual Euro");
  // 1 000 EUR + 25 % at 11.50: 14 375 SEK.
  const invoice = await makeInvoice(businessId, "2045-03-05", { currency: "EUR", items: plainItems(1_000), fxRateToSek: 11.5 });
  assert.equal(asNumber(invoice.fxRateToSek), 11.5);
  const issueEntry = await prisma.invoiceLedgerEntry.findFirstOrThrow({ where: { invoiceId: invoice.id } });
  assert.deepEqual(await linesOf(issueEntry.transactionId), { "1510": 14_375, "3001": -11_500, "2610": -2_875 });
  const issue = await prisma.transaction.findUniqueOrThrow({ where: { id: issueEntry.transactionId } });
  assert.equal(issue.sourceCurrency, "EUR");
  assert.equal(asNumber(issue.fxRateToSek), 11.5);
  const march = await moms(businessId, "2045-03-01", "2045-03-31");
  assert.equal(march.boxes["05"], 11_500);
  assert.equal(march.boxes["10"], 2_875);

  // 500 EUR arrive as 6 000 SEK: 5 750 at the booked rate, 250 exchange gain.
  const first = await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 500, amountSek: 6_000, paymentDate: day("2045-04-01") });
  assert.deepEqual(await linesOf(first.transaction.id), { "1930": 6_000, "1510": -5_750, "3960": -250 });
  // The last 750 EUR arrive as 8 000 SEK: the 8 625 left on the receivable is cleared, 625 exchange loss.
  const last = await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 750, amountSek: 8_000, paymentDate: day("2045-04-20") });
  assert.equal(last.status, "PAID");
  assert.deepEqual(await linesOf(last.transaction.id), { "1930": 8_000, "1510": -8_625, "7960": 625 });

  const april = await moms(businessId, "2045-04-01", "2045-04-30");
  assert.equal(april.boxes["05"], 0);
  assert.equal(april.boxes["10"], 0);
  assert.equal(april.crossCheck.ok, true);
  assert.deepEqual(await balances(businessId), { "1930": 14_000, "3001": -11_500, "2610": -2_875, "3960": -250, "7960": 625 });
  await assertAllBalanced(businessId);
});

// ─── Changing method ─────────────────────────────────────────────────────────

test("changing method never rewrites an invoice: each is settled the way it was booked", async () => {
  const businessId = await newBusiness("Method Switch", "kontantmetoden");
  const cashInvoice = await makeInvoice(businessId, "2045-01-10");
  assert.equal(cashInvoice.ledgerMethod, null);
  assert.equal(await prisma.transaction.count({ where: { businessId } }), 0);

  await prisma.business.update({ where: { id: businessId }, data: { bookkeepingMethod: "fakturametoden" } });
  const accrualInvoice = await makeInvoice(businessId, "2045-02-10");
  assert.equal(accrualInvoice.ledgerMethod, "fakturametoden");

  // The invoice from before the change was never booked: its payment is a sale, VAT included.
  const cashPayment = await registerInvoicePayment(prisma, { businessId, invoiceId: cashInvoice.id, amount: 12_500, paymentDate: day("2045-02-15") });
  assert.deepEqual(await linesOf(cashPayment.transaction.id), { "1930": 12_500, "3001": -10_000, "2610": -2_500 });

  await registerInvoicePayment(prisma, { businessId, invoiceId: accrualInvoice.id, amount: 2_500, paymentDate: day("2045-02-20") });
  const before = await prisma.transaction.findMany({ where: { businessId }, orderBy: { verificationNumber: "asc" } });

  // Back to kontantmetoden: the invoice booked when issued is still settled against its receivable.
  await prisma.business.update({ where: { id: businessId }, data: { bookkeepingMethod: "kontantmetoden" } });
  const rest = await registerInvoicePayment(prisma, { businessId, invoiceId: accrualInvoice.id, amount: 10_000, paymentDate: day("2045-03-01") });
  assert.deepEqual(await linesOf(rest.transaction.id), { "1930": 10_000, "1510": -10_000 });
  const fresh = await makeInvoice(businessId, "2045-03-02");
  assert.equal(fresh.ledgerMethod, null);

  // Nothing booked earlier changed.
  const after = await prisma.transaction.findMany({ where: { businessId, id: { in: before.map((row) => row.id) } }, orderBy: { verificationNumber: "asc" } });
  assert.deepEqual(
    after.map((row) => [row.verificationNumber, row.grossAmount.toString(), row.voidedAt]),
    before.map((row) => [row.verificationNumber, row.grossAmount.toString(), row.voidedAt])
  );
  // Sales counted once per invoice.
  assert.deepEqual(await balances(businessId), { "1930": 25_000, "3001": -20_000, "2610": -5_000 });
  await assertAllBalanced(businessId);
});

// ─── ROT and RUT ─────────────────────────────────────────────────────────────

const rotItems: CreateInvoiceInput["items"] = [
  { description: "Snickeriarbete", quantity: 16, unitPrice: 625, vatMode: "EXCLUSIVE", vatRate: 0.25, rotRutLabour: true, rotRutWorkType: "BYGG", rotRutHours: 16 },
  { description: "Material", quantity: 1, unitPrice: 8000, vatMode: "EXCLUSIVE", vatRate: 0.25, rotRutLabour: false, rotRutWorkType: "BYGG" },
  { description: "Resa", quantity: 1, unitPrice: 400, vatMode: "EXCLUSIVE", vatRate: 0.25, rotRutLabour: false, rotRutWorkType: null }
];

const rotInvoice = (businessId: string, issue: string, rotRut?: CreateInvoiceInput["rotRut"]) =>
  makeInvoice(businessId, issue, {
    items: rotItems,
    rotRut: rotRut ?? { type: "ROT", personnummer: BUYER, housing: "property", propertyDesignation: "Sollentuna Eken 12" }
  });

test("ROT under fakturametoden: Skatteverket's part on 1513, the whole VAT at issue, the payout clears 1513", async () => {
  const businessId = await newBusiness("Accrual ROT");
  // 23 000 kr, labour 12 500, reduction 3 750: the customer owes 19 250.
  const invoice = await rotInvoice(businessId, "2045-03-10");
  const issueEntry = await prisma.invoiceLedgerEntry.findFirstOrThrow({ where: { invoiceId: invoice.id } });
  assert.deepEqual(await linesOf(issueEntry.transactionId), { "1510": 19_250, "1513": 3_750, "3001": -18_400, "2610": -4_600 });
  const march = await moms(businessId, "2045-03-01", "2045-03-31");
  assert.equal(march.boxes["05"], 18_400);
  assert.equal(march.boxes["10"], 4_600);
  assert.equal(march.crossCheck.ok, true);
  assert.equal((await loadBalance(invoice.id)).amounts.remainingAmount, 19_250);

  const customer = await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 19_250, paymentDate: day("2045-03-25") });
  assert.deepEqual(await linesOf(customer.transaction.id), { "1930": 19_250, "1510": -19_250 });

  // The request file works the same way.
  const file = await buildRotRutRequestFile(prisma, { businessId, today: day("2045-04-01"), invoiceId: invoice.id });
  assert.ok(file.xml.includes("<p:BegartBelopp>3750</p:BegartBelopp>"));

  const payout = await registerRotRutPayout(prisma, { businessId, invoiceId: invoice.id, paidOn: day("2045-04-20"), amount: 3_750 });
  assert.ok(payout.transaction);
  assert.deepEqual(await linesOf(payout.transaction.id), { "1930": 3_750, "1513": -3_750 });
  assert.equal(payout.status, "PAID");
  const april = await moms(businessId, "2045-04-01", "2045-04-30");
  assert.equal(april.boxes["05"], 0);
  assert.equal(april.boxes["10"], 0);
  assert.deepEqual(await balances(businessId), { "1930": 23_000, "3001": -18_400, "2610": -4_600 });

  // Undoing the payout puts Skatteverket's part back on 1513.
  await undoRotRutPayout(prisma, { businessId, invoiceId: invoice.id });
  assert.deepEqual(await invoiceReceivables(prisma, invoice.id), { customer: 0, skatteverket: 3_750 });
  await assertAllBalanced(businessId);
});

test("ROT under fakturametoden: a reduced or refused payout moves the rest to the customer", async () => {
  const businessId = await newBusiness("Accrual ROT Shortfall");
  const reduced = await rotInvoice(businessId, "2045-03-10");
  await registerInvoicePayment(prisma, { businessId, invoiceId: reduced.id, amount: 19_250, paymentDate: day("2045-03-25") });
  const payout = await registerRotRutPayout(prisma, { businessId, invoiceId: reduced.id, paidOn: day("2045-04-20"), amount: 2_000 });
  assert.equal(payout.shortfall, 1_750);
  assert.deepEqual(await linesOf(payout.transaction!.id), { "1930": 2_000, "1513": -3_750, "1510": 1_750 });
  const state = await loadBalance(reduced.id);
  assert.equal(state.amounts.remainingAmount, 1_750);
  assert.equal(state.invoice.status, "PARTIAL");
  assert.deepEqual(await invoiceReceivables(prisma, reduced.id), { customer: 1_750, skatteverket: 0 });
  // The customer pays the difference.
  await registerInvoicePayment(prisma, { businessId, invoiceId: reduced.id, amount: 1_750, paymentDate: day("2045-05-01") });
  assert.deepEqual(await invoiceReceivables(prisma, reduced.id), { customer: 0, skatteverket: 0 });

  // Skatteverket pays nothing and the customer never pays the difference: a bad debt with its VAT.
  const refused = await rotInvoice(businessId, "2045-06-10");
  await registerInvoicePayment(prisma, { businessId, invoiceId: refused.id, amount: 19_250, paymentDate: day("2045-06-20") });
  const none = await registerRotRutPayout(prisma, { businessId, invoiceId: refused.id, paidOn: day("2045-07-20"), amount: 0 });
  assert.equal(none.transaction?.direction, "TRANSFER");
  assert.deepEqual(await linesOf(none.transaction!.id), { "1510": 3_750, "1513": -3_750 });
  const loss = await writeOffInvoice(prisma, { businessId, invoiceId: refused.id, date: day("2045-12-15") });
  assert.equal(loss.amount, 3_750);
  assert.deepEqual(await linesOf(loss.transactions[0].id), { "6351": 3_000, "2610": 750, "1510": -3_750 });
  const december = await moms(businessId, "2045-12-01", "2045-12-31");
  assert.equal(december.boxes["05"], -3_000);
  assert.equal(december.boxes["10"], -750);

  const totals = await balances(businessId);
  assert.equal(totals["1510"], undefined);
  assert.equal(totals["1513"], undefined);
  assert.equal(totals["1930"], 23_000 + 19_250);
  await assertAllBalanced(businessId);
});

test("ROT under fakturametoden: crediting before the payout cancels Skatteverket's part and refunds the customer", async () => {
  const businessId = await newBusiness("Accrual ROT Credit");
  const invoice = await rotInvoice(businessId, "2045-03-10");
  await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 19_250, paymentDate: day("2045-03-25") });
  const credit = await createCreditNote(prisma, {
    businessId,
    invoiceId: invoice.id,
    amount: 23_000,
    issueDate: day("2045-04-02"),
    refundPaidOn: day("2045-04-03")
  });
  assert.equal(credit.refundPart, 19_250);
  const entry = await prisma.invoiceLedgerEntry.findFirstOrThrow({ where: { invoiceId: invoice.id, kind: "CREDIT" } });
  assert.deepEqual(await linesOf(entry.transactionId), { "3001": 18_400, "2610": 4_600, "1513": -3_750, "1510": -19_250 });
  assert.deepEqual(await linesOf(credit.transaction!.id), { "1510": 19_250, "1930": -19_250 });
  assert.deepEqual(await balances(businessId), {});
  const april = await moms(businessId, "2045-04-01", "2045-04-30");
  assert.equal(april.boxes["05"], -18_400);
  assert.equal(april.boxes["10"], -4_600);
  await assertAllBalanced(businessId);
});

test("ROT with two buyers under fakturametoden: one request case each, and the invoice shows both", async () => {
  const businessId = await newBusiness("Accrual ROT Two Buyers");
  const invoice = await rotInvoice(businessId, "2045-03-10", {
    type: "ROT",
    housing: "property",
    propertyDesignation: "Sollentuna Eken 12",
    buyers: [
      { name: "Kim Kund", personnummer: BUYER, share: 50 },
      { name: "Alex Kund", personnummer: SECOND_BUYER, share: 50 }
    ]
  });
  assert.equal(asNumber(invoice.rotRutDeduction), 3_750);
  await registerInvoicePayment(prisma, { businessId, invoiceId: invoice.id, amount: 19_250, paymentDate: day("2045-03-25") });
  const file = await buildRotRutRequestFile(prisma, { businessId, today: day("2045-04-01"), invoiceId: invoice.id });
  assert.equal((file.xml.match(/<p:Arende>/g) ?? []).length, 2);
  assert.ok(file.xml.includes("<p:Kopare>191212121212</p:Kopare>"));
  assert.ok(file.xml.includes("<p:Kopare>198001010001</p:Kopare>"));
  const loaded = await loadInvoiceForOutput({ businessId, invoiceId: invoice.id });
  assert.equal(loaded?.rotRut?.requestCases.length, 2);
  assert.deepEqual(loaded?.rotRut?.details.buyers.map((buyer) => buyer.deduction), [1_875, 1_875]);
  assert.equal(loaded?.accrual, true);
  await assertAllBalanced(businessId);
});
