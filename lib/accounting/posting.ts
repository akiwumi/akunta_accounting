import { type Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";
import { assertDateNotLocked } from "@/lib/accounting/ledger";
import { round2 } from "@/lib/accounting/math";
import { EntrySources, TransactionDirections, type EntrySource, type TransactionDirection } from "@/lib/domain/enums";
import { convertToSekAtDate, normalizeCurrency, type SupportedCurrency } from "@/lib/fx/sek";

type CreateCashTransactionInput = {
  businessId: string;
  txnDate: Date;
  description: string;
  direction: TransactionDirection;
  grossAmount: number;
  vatRate?: number;
  netAmount?: number;
  vatAmount?: number;
  source: EntrySource;
  receiptId?: string;
  reference?: string;
  currency?: string;
  sourceCurrency?: SupportedCurrency;
  fxRateToSek?: number;
  fxRateDate?: Date;
  incomeAccountCode?: string;
  expenseAccountCode?: string;
  bankAccountCode?: string;
  paidInvoiceId?: string;
};

type DraftLine = {
  accountId: string;
  debit: number;
  credit: number;
  note?: string;
};

const round4 = (value: number) => Math.round(value * 10000) / 10000;

const rebalanceLines = (lines: DraftLine[]) => {
  const debit = round2(lines.reduce((sum, line) => sum + line.debit, 0));
  const credit = round2(lines.reduce((sum, line) => sum + line.credit, 0));
  const diff = round2(debit - credit);

  if (diff === 0) return lines;

  const bankLineIndex = lines.findIndex((line) => line.note === "counterparty_bank");
  if (bankLineIndex === -1) {
    throw new Error(`Journal lines are not balanced (diff=${diff}) and no bank line was found.`);
  }

  if (diff > 0) {
    lines[bankLineIndex].credit = round2(lines[bankLineIndex].credit + diff);
  } else {
    lines[bankLineIndex].debit = round2(lines[bankLineIndex].debit + Math.abs(diff));
  }

  return lines;
};

/**
 * BAS output VAT account for a rate: 2610 (25 %), 2620 (12 %), 2630 (6 %).
 * The VAT return classifies by rate whichever output account is used, but the
 * ledger and the VAT settlement need each rate on its own account.
 */
const outputVatCode = (rate: number) => {
  const normalized = rate > 1 ? rate / 100 : rate;
  if (Math.abs(normalized - 0.12) < 0.005) return "2620";
  if (Math.abs(normalized - 0.06) < 0.005) return "2630";
  return "2610";
};

/** Older charts may lack 2620 or 2630: they then keep all output VAT on 2610, as before. */
const outputVatAccount = <T>(lookup: Map<string, T>, rate: number): T => lookup.get(outputVatCode(rate)) ?? lookup.get("2610")!;

export const createCashMethodTransaction = async (input: CreateCashTransactionInput) => {
  // Checked here as well as in the dispatcher: several routes call this directly.
  await assertDateNotLocked(prisma, input.businessId, input.txnDate);

  const bankAccountCode = input.bankAccountCode ?? "1930";
  const incomeAccountCode = input.incomeAccountCode ?? "3001";
  const expenseAccountCode = input.expenseAccountCode ?? "6110";

  const requiredCodes =
    input.direction === TransactionDirections.INCOME
      ? [bankAccountCode, "2610", incomeAccountCode]
      : [bankAccountCode, "2641", expenseAccountCode];

  const accounts = await prisma.account.findMany({
    where: {
      businessId: input.businessId,
      code: { in: [...requiredCodes, "2620", "2630"] }
    }
  });

  const lookup = new Map(accounts.map((account) => [account.code, account]));
  for (const code of requiredCodes) {
    if (!lookup.get(code)) {
      throw new Error(`Missing account ${code}. Ensure chart of accounts is initialized.`);
    }
  }

  const providedCurrency = normalizeCurrency(input.currency);
  let gross = round2(input.grossAmount);
  let net = input.netAmount !== undefined ? round2(input.netAmount) : undefined;
  let vat = input.vatAmount !== undefined ? round2(input.vatAmount) : undefined;
  let sourceCurrency: SupportedCurrency | null = input.sourceCurrency ?? null;
  let fxRateToSek = input.fxRateToSek ?? null;
  let fxRateDate = input.fxRateDate ?? null;

  if (providedCurrency !== "SEK") {
    const converted = await convertToSekAtDate({
      currency: providedCurrency,
      date: input.txnDate,
      grossAmount: gross,
      netAmount: net,
      vatAmount: vat
    });
    gross = converted.grossAmountSek;
    net = converted.netAmountSek;
    vat = converted.vatAmountSek;
    sourceCurrency = converted.sourceCurrency;
    fxRateToSek = converted.fxRateToSek;
    fxRateDate = converted.fxDate;
  }

  if (net === undefined && vat === undefined) {
    const configuredRate = input.vatRate !== undefined ? round4(Math.max(0, input.vatRate)) : 0;
    net = configuredRate > 0 ? round2(gross / (1 + configuredRate)) : gross;
    vat = round2(gross - net);
  } else if (net === undefined && vat !== undefined) {
    net = round2(gross - vat);
  } else if (net !== undefined && vat === undefined) {
    vat = round2(gross - net);
  }

  if (net === undefined || vat === undefined || net < 0 || vat < 0) {
    throw new Error("Invalid financial amounts for transaction posting.");
  }

  const residual = round2(gross - (net + vat));
  if (residual !== 0) {
    if (Math.abs(residual) <= 0.05) {
      vat = round2(vat + residual);
    } else if (input.vatAmount !== undefined) {
      net = round2(gross - vat);
    } else {
      vat = round2(gross - net);
    }
  }

  const vatRate =
    input.vatRate !== undefined
      ? round4(Math.max(0, input.vatRate))
      : net > 0
        ? round4(vat / net)
        : 0;

  const lines: DraftLine[] = [];

  if (input.direction === TransactionDirections.INCOME) {
    lines.push({
      accountId: lookup.get(bankAccountCode)!.id,
      debit: gross,
      credit: 0,
      note: "counterparty_bank"
    });
    lines.push({
      accountId: lookup.get(incomeAccountCode)!.id,
      debit: 0,
      credit: net
    });
    if (vat > 0) {
      lines.push({
        accountId: outputVatAccount(lookup, vatRate).id,
        debit: 0,
        credit: vat
      });
    }
  } else {
    lines.push({
      accountId: lookup.get(expenseAccountCode)!.id,
      debit: net,
      credit: 0
    });
    if (vat > 0) {
      lines.push({
        accountId: lookup.get("2641")!.id,
        debit: vat,
        credit: 0
      });
    }
    lines.push({
      accountId: lookup.get(bankAccountCode)!.id,
      debit: 0,
      credit: gross,
      note: "counterparty_bank"
    });
  }

  rebalanceLines(lines);

  const txData: Prisma.TransactionCreateInput = {
    business: { connect: { id: input.businessId } },
    receipt: input.receiptId ? { connect: { id: input.receiptId } } : undefined,
    paidInvoice: input.paidInvoiceId ? { connect: { id: input.paidInvoiceId } } : undefined,
    txnDate: input.txnDate,
    description: input.description,
    direction: input.direction,
    grossAmount: gross,
    netAmount: net,
    vatAmount: vat,
    vatRate,
    currency: "SEK",
    sourceCurrency: sourceCurrency ?? undefined,
    fxRateToSek: fxRateToSek ?? undefined,
    fxRateDate: fxRateDate ?? undefined,
    source: input.source,
    reference: input.reference,
    lines: {
      create: lines.map((line) => ({
        account: { connect: { id: line.accountId } },
        debit: line.debit,
        credit: line.credit,
        note: line.note
      }))
    }
  };

  return prisma.transaction.create({
    data: txData,
    include: {
      lines: {
        include: {
          account: true
        }
      }
    }
  });
};

/**
 * Money paid back to a customer (the refund behind a credit note).
 *
 * Booked as negative sales, not as a purchase: debit the income account and
 * output VAT (2610, 2620 or 2630 by rate), credit the bank. The entry keeps direction INCOME with
 * negative amounts, so the VAT return lowers box 05 and the output VAT boxes
 * instead of inflating input VAT in box 48.
 */
export const createSalesRefundTransaction = async (input: {
  businessId: string;
  txnDate: Date;
  description: string;
  /** Positive amount paid back, including VAT. */
  grossAmount: number;
  vatRate: number;
  source: EntrySource;
  reference?: string;
  currency?: string;
  incomeAccountCode?: string;
  bankAccountCode?: string;
}) => {
  await assertDateNotLocked(prisma, input.businessId, input.txnDate);

  const bankAccountCode = input.bankAccountCode ?? "1930";
  const incomeAccountCode = input.incomeAccountCode ?? "3001";
  const codes = [bankAccountCode, incomeAccountCode, "2610"];
  const accounts = await prisma.account.findMany({
    where: { businessId: input.businessId, code: { in: [...codes, "2620", "2630"] } }
  });
  const lookup = new Map(accounts.map((account) => [account.code, account]));
  for (const code of codes) {
    if (!lookup.get(code)) throw new Error(`Missing account ${code}. Ensure chart of accounts is initialized.`);
  }

  let gross = round2(Math.abs(input.grossAmount));
  let sourceCurrency: SupportedCurrency | null = null;
  let fxRateToSek: number | null = null;
  let fxRateDate: Date | null = null;
  const currency = normalizeCurrency(input.currency);
  if (currency !== "SEK") {
    const converted = await convertToSekAtDate({ currency, date: input.txnDate, grossAmount: gross });
    gross = converted.grossAmountSek;
    sourceCurrency = converted.sourceCurrency;
    fxRateToSek = converted.fxRateToSek;
    fxRateDate = converted.fxDate;
  }

  const vatRate = round4(Math.max(0, input.vatRate));
  const net = vatRate > 0 ? round2(gross / (1 + vatRate)) : gross;
  const vat = round2(gross - net);

  return prisma.transaction.create({
    data: {
      businessId: input.businessId,
      txnDate: input.txnDate,
      description: input.description,
      direction: TransactionDirections.INCOME,
      grossAmount: -gross,
      netAmount: -net,
      vatAmount: -vat,
      vatRate,
      currency: "SEK",
      sourceCurrency: sourceCurrency ?? undefined,
      fxRateToSek: fxRateToSek ?? undefined,
      fxRateDate: fxRateDate ?? undefined,
      source: input.source,
      reference: input.reference,
      lines: {
        create: [
          { accountId: lookup.get(incomeAccountCode)!.id, debit: net, credit: 0 },
          ...(vat > 0 ? [{ accountId: outputVatAccount(lookup, vatRate).id, debit: vat, credit: 0 }] : []),
          { accountId: lookup.get(bankAccountCode)!.id, debit: 0, credit: gross, note: "counterparty_bank" }
        ]
      }
    },
    include: { lines: { include: { account: true } } }
  });
};

export const isBalanced = (lines: { debit: number; credit: number }[]) => {
  const debit = round2(lines.reduce((sum, line) => sum + line.debit, 0));
  const credit = round2(lines.reduce((sum, line) => sum + line.credit, 0));
  return debit === credit;
};

export const parseDirectionFromAmount = (amount: number): TransactionDirection => {
  if (amount < 0) return TransactionDirections.EXPENSE;
  return TransactionDirections.INCOME;
};

export const normalizeGrossAmount = (amount: number) => round2(Math.abs(amount));

export { EntrySources, TransactionDirections };
