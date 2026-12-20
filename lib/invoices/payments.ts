/**
 * The one place a customer payment on an invoice is registered and booked.
 * Used by the pay and part-payment routes on the invoice and by "payment
 * received" when its reference matches an invoice, so every payment leaves an
 * InvoicePayment row, is booked on its payment date and never settles more
 * than the customer has left to pay (unless an overpayment is accepted).
 *
 * How it is booked follows the invoice, not today's setting of the business:
 * - Booked when paid (kontantmetoden, and every invoice from before the
 *   business moved to fakturametoden): bank against sales and output VAT.
 * - Booked when issued (Invoice.ledgerMethod "fakturametoden"): bank against
 *   the receivable 1510, with an exchange difference on 3960 or 7960 for an
 *   invoice in another currency (lib/invoices/accrual.ts). An overpayment
 *   can be accepted there: the extra stays on 1510 as the customer's credit
 *   until it is paid back (refundOverpayment).
 *
 * On an invoice with ROT or RUT the customer's part is the invoice minus the
 * tax reduction; Skatteverket's part is booked when it is paid out
 * (lib/invoices/rotrut-actions.ts).
 */

import { type PrismaClient } from "@prisma/client";

import { asNumber, round2 } from "@/lib/accounting/math";
import { createCashMethodTransaction } from "@/lib/accounting/posting";
import { EntrySources, TransactionDirections } from "@/lib/domain/enums";
import { bookInvoiceSettlement, isAccrualInvoice } from "@/lib/invoices/accrual";
import { invoiceAmounts, invoiceBalanceInclude, storedStatusFor } from "@/lib/invoices/balance";

export class InvoicePaymentError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: "not_found" | "void" | "already_paid" | "too_much",
    /** For too_much: what the customer has left to pay. */
    public readonly limit = 0
  ) {
    super(message);
    this.name = "InvoicePaymentError";
  }
}

export const registerInvoicePayment = async (
  db: PrismaClient,
  input: {
    businessId: string;
    invoiceId: string;
    amount: number;
    paymentDate: Date;
    reference?: string | null;
    notes?: string | null;
    /** Text for the ledger entry. Left out: taken from the invoice. */
    description?: string | null;
    incomeAccountCode?: string;
    /** Bank account the money arrived on. Default 1930. */
    bankAccountCode?: string;
    /** Invoice in another currency: what reached the bank, in SEK. Left out: the day's rate. */
    amountSek?: number | null;
    /** Fakturametoden only: book a payment above what is left, keeping the extra as the customer's credit. */
    acceptOverpayment?: boolean;
  }
) => {
  const invoice = await db.invoice.findFirst({
    where: { id: input.invoiceId, businessId: input.businessId },
    include: invoiceBalanceInclude
  });
  if (!invoice) throw new InvoicePaymentError("Invoice not found.", 404, "not_found");
  if (invoice.status === "VOID") throw new InvoicePaymentError("Invoice is voided.", 409, "void");

  const amounts = invoiceAmounts(invoice);
  const remaining = amounts.remainingAmount;
  const amount = round2(input.amount);
  const accrual = isAccrualInvoice(invoice);
  const overpaymentAllowed = accrual && Boolean(input.acceptOverpayment);
  if (remaining <= 0 && !overpaymentAllowed) throw new InvoicePaymentError("This invoice is already paid.", 409, "already_paid");
  if (amount > round2(remaining + 0.01) && !overpaymentAllowed) {
    throw new InvoicePaymentError(
      `The amount ${amount} is more than what remains to be paid (${remaining}).`,
      422,
      "too_much",
      remaining
    );
  }

  const vatRate = asNumber(invoice.vatRate);
  // The first payment, for all the customer owes: the invoice is paid in one go.
  const untouched = amounts.paidAmount === 0 && amounts.creditedAmount === 0 && amounts.skatteverketReceived === 0;
  const inOneGo = untouched && Math.abs(amount - remaining) < 0.005;
  // An ordinary invoice paid in one go keeps its own net and VAT to the öre. Anything else is split at the invoice's rate.
  const exact = inOneGo && amounts.skatteverketAmount === 0;
  const rawNet = exact ? asNumber(invoice.subtotalAmount) : 0;
  const rawVat = exact ? asNumber(invoice.vatAmount) : 0;
  const netAmount = rawNet > 0 ? rawNet : vatRate > 0 ? round2(amount / (1 + vatRate)) : amount;
  const vatAmount = rawVat > 0 ? rawVat : round2(amount - netAmount);

  const description =
    input.description?.trim() ||
    (inOneGo
      ? invoice.description?.trim() || invoice.projectName?.trim() || `Invoice ${invoice.invoiceNumber} payment from ${invoice.customerName}`
      : `Partial payment on invoice ${invoice.invoiceNumber}`);
  const reference = input.reference?.trim() || invoice.invoiceNumber;
  const paymentRow = (transactionId: string) => ({
    businessId: input.businessId,
    invoiceId: invoice.id,
    transactionId,
    paymentDate: input.paymentDate,
    amount,
    currency: invoice.currency,
    reference: input.reference?.trim() || undefined,
    notes: input.notes?.trim() || undefined
  });

  let transaction;
  let payment;
  if (accrual) {
    // Booked when issued: the payment only moves the receivable to the bank.
    ({ transaction, payment } = await db.$transaction(async (tx) => {
      const booked = await bookInvoiceSettlement(tx, {
        invoice,
        amount,
        paymentDate: input.paymentDate,
        description,
        reference,
        final: amount >= remaining - 0.005,
        amountSek: input.amountSek,
        bankAccountCode: input.bankAccountCode,
        paidInvoiceId: inOneGo ? invoice.id : undefined
      });
      return { transaction: booked, payment: await tx.invoicePayment.create({ data: paymentRow(booked.id) }) };
    }));
  } else {
    // Booked when paid. Called directly rather than through the dispatcher: an invoice from before a move to
    // fakturametoden was never booked as a sale, so its payment must be, whatever the business uses today.
    // Another currency with the amount in SEK known: book what reached the bank, split at the invoice's VAT ratio.
    const sekKnown = invoice.currency !== "SEK" && input.amountSek && input.amountSek > 0 ? round2(input.amountSek) : null;
    const sekNet = sekKnown !== null ? round2((sekKnown * netAmount) / amount) : null;
    transaction = await createCashMethodTransaction({
      businessId: input.businessId,
      txnDate: input.paymentDate,
      description,
      direction: TransactionDirections.INCOME,
      grossAmount: sekKnown ?? amount,
      netAmount: sekNet ?? netAmount,
      vatAmount: sekKnown !== null && sekNet !== null ? round2(sekKnown - sekNet) : vatAmount,
      vatRate,
      source: EntrySources.INVOICE_PAYMENT,
      reference,
      currency: sekKnown !== null ? "SEK" : invoice.currency,
      ...(sekKnown !== null ? { sourceCurrency: invoice.currency, fxRateToSek: sekKnown / amount, fxRateDate: input.paymentDate } : {}),
      incomeAccountCode: input.incomeAccountCode ?? "3001",
      bankAccountCode: input.bankAccountCode,
      paidInvoiceId: inOneGo ? invoice.id : undefined
    });
    payment = await db.invoicePayment.create({ data: paymentRow(transaction.id) });
  }

  const status = storedStatusFor({ ...amounts, paidAmount: round2(amounts.paidAmount + amount) });
  await db.invoice.update({
    where: { id: invoice.id },
    data: status === "PAID" ? { status, paidAt: input.paymentDate } : { status }
  });

  return {
    invoice: { id: invoice.id, invoiceNumber: invoice.invoiceNumber, currency: invoice.currency },
    transaction,
    payment,
    status,
    fullyPaid: status === "PAID",
    remaining: Math.max(0, round2(remaining - amount)),
    /** Accepted overpayment: what the customer paid beyond what they owed. */
    overpaid: Math.max(0, round2(amount - remaining))
  };
};

/**
 * Money received with a reference. When the reference is the number or OCR
 * reference of an invoice the customer still has something to pay on, the
 * payment is registered on that invoice, up to what is left; anything beyond
 * that is returned as `excess` and not booked. Returns null when no such
 * invoice exists (the caller then books the money as ordinary income).
 */
export const registerPaymentByReference = async (
  db: PrismaClient,
  input: {
    businessId: string;
    reference: string | null | undefined;
    amount: number;
    currency: string;
    paymentDate: Date;
    description?: string | null;
    incomeAccountCode?: string;
    /** Bank account the money arrived on. Default 1930. */
    bankAccountCode?: string;
    /** Invoice in another currency: what reached the bank, in SEK. Left out: the day's rate. */
    amountSek?: number | null;
    /** Fakturametoden only: book a payment above what is left, keeping the extra as the customer's credit. */
    acceptOverpayment?: boolean;
  }
) => {
  const reference = input.reference?.trim();
  if (!reference) return null;
  const invoice = await db.invoice.findFirst({
    where: {
      businessId: input.businessId,
      status: { in: ["UNPAID", "PARTIAL"] },
      OR: [{ invoiceNumber: reference }, { ocrReference: reference }]
    },
    include: invoiceBalanceInclude
  });
  const remaining = invoice ? invoiceAmounts(invoice).remainingAmount : 0;
  if (!invoice || remaining <= 0) return null;
  if (input.currency !== invoice.currency) {
    return { ok: false as const, reason: "currency" as const, invoiceNumber: invoice.invoiceNumber, currency: invoice.currency };
  }

  const received = round2(input.amount);
  const matched = Math.min(received, remaining);
  const result = await registerInvoicePayment(db, {
    businessId: input.businessId,
    invoiceId: invoice.id,
    amount: matched,
    paymentDate: input.paymentDate,
    description: input.description,
    incomeAccountCode: input.incomeAccountCode
  });
  return { ok: true as const, ...result, matched, excess: round2(received - matched) };
};
