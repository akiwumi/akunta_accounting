/**
 * Accrual-basis posting (fakturametoden).
 * Revenue is recognised when invoiced; expenses when incurred, regardless of cash movement.
 *
 * Key differences from cash-basis:
 *  - Income posting creates an Accounts Receivable entry (1510) instead of hitting bank (1930).
 *  - Expense posting creates an Accounts Payable entry (2440) instead of hitting bank (1930).
 *  - A separate "settlement" posting moves the amount from AR/AP to bank when cash actually moves.
 */

import { type Prisma, type PrismaClient } from "@prisma/client";

import { assertDateNotLocked, writeLedgerAudit } from "@/lib/accounting/ledger";
import { prisma } from "@/lib/db";
import { round2 } from "@/lib/accounting/math";
import { EntrySources, TransactionDirections, type EntrySource, type TransactionDirection } from "@/lib/domain/enums";
import { convertToSekAtDate, normalizeCurrency, type SupportedCurrency } from "@/lib/fx/sek";

type CreateAccrualTransactionInput = {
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
  /** Override the default AR/AP counterparty account */
  counterpartyAccountCode?: string;
  paidInvoiceId?: string;
};

type SettlementInput = {
  businessId: string;
  txnDate: Date;
  description: string;
  direction: TransactionDirection;
  grossAmount: number;
  bankAccountCode?: string;
  /** AR account (income settlement) or AP account (expense settlement) */
  counterpartyAccountCode?: string;
  source: EntrySource;
  reference?: string;
  paidInvoiceId?: string;
};

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** Post income/expense recognition without touching bank. */
export const createAccrualTransaction = async (input: CreateAccrualTransactionInput) => {
  await assertDateNotLocked(prisma, input.businessId, input.txnDate);
  const arAccountCode = input.counterpartyAccountCode ?? (input.direction === TransactionDirections.INCOME ? "1510" : "2440");
  const incomeAccountCode = input.incomeAccountCode ?? "3001";
  const expenseAccountCode = input.expenseAccountCode ?? "6110";

  const requiredCodes =
    input.direction === TransactionDirections.INCOME
      ? [arAccountCode, "2610", incomeAccountCode]
      : [arAccountCode, "2641", expenseAccountCode];

  const accounts = await prisma.account.findMany({
    where: { businessId: input.businessId, code: { in: requiredCodes } }
  });
  const lookup = new Map(accounts.map((a) => [a.code, a]));
  for (const code of requiredCodes) {
    if (!lookup.get(code)) throw new Error(`Missing account ${code}. Ensure chart of accounts is initialised.`);
  }

  const providedCurrency = normalizeCurrency(input.currency);
  let gross = round2(input.grossAmount);
  let net = input.netAmount !== undefined ? round2(input.netAmount) : undefined;
  let vat = input.vatAmount !== undefined ? round2(input.vatAmount) : undefined;

  if (providedCurrency !== "SEK") {
    const converted = await convertToSekAtDate({ currency: providedCurrency, date: input.txnDate, grossAmount: gross, netAmount: net, vatAmount: vat });
    gross = converted.grossAmountSek;
    net = converted.netAmountSek;
    vat = converted.vatAmountSek;
  }

  if (net === undefined && vat === undefined) {
    const rate = input.vatRate !== undefined ? round4(Math.max(0, input.vatRate)) : 0;
    net = rate > 0 ? round2(gross / (1 + rate)) : gross;
    vat = round2(gross - net);
  } else if (net === undefined) {
    net = round2(gross - vat!);
  } else if (vat === undefined) {
    vat = round2(gross - net);
  }

  const vatRate = input.vatRate !== undefined ? round4(Math.max(0, input.vatRate)) : net! > 0 ? round4(vat! / net!) : 0;

  const lines: { accountId: string; debit: number; credit: number; note?: string }[] = [];

  if (input.direction === TransactionDirections.INCOME) {
    // DR Accounts Receivable (1510), CR Revenue + Output VAT
    lines.push({ accountId: lookup.get(arAccountCode)!.id, debit: gross, credit: 0, note: "counterparty_ar" });
    lines.push({ accountId: lookup.get(incomeAccountCode)!.id, debit: 0, credit: net! });
    if (vat! > 0) lines.push({ accountId: lookup.get("2610")!.id, debit: 0, credit: vat! });
  } else {
    // DR Expense + Input VAT, CR Accounts Payable (2440)
    lines.push({ accountId: lookup.get(expenseAccountCode)!.id, debit: net!, credit: 0 });
    if (vat! > 0) lines.push({ accountId: lookup.get("2641")!.id, debit: vat!, credit: 0 });
    lines.push({ accountId: lookup.get(arAccountCode)!.id, debit: 0, credit: gross, note: "counterparty_ap" });
  }

  const txData: Prisma.TransactionCreateInput = {
    business: { connect: { id: input.businessId } },
    receipt: input.receiptId ? { connect: { id: input.receiptId } } : undefined,
    paidInvoice: input.paidInvoiceId ? { connect: { id: input.paidInvoiceId } } : undefined,
    txnDate: input.txnDate,
    description: input.description,
    direction: input.direction,
    grossAmount: gross,
    netAmount: net!,
    vatAmount: vat!,
    vatRate,
    currency: "SEK",
    source: input.source,
    reference: input.reference,
    lines: { create: lines.map((l) => ({ account: { connect: { id: l.accountId } }, debit: l.debit, credit: l.credit, note: l.note })) }
  };

  return prisma.transaction.create({ data: txData, include: { lines: { include: { account: true } } } });
};

/** Settle a receivable or payable when cash moves to/from bank. */
export const createSettlementTransaction = async (input: SettlementInput) => {
  await assertDateNotLocked(prisma, input.businessId, input.txnDate);
  const bankCode = input.bankAccountCode ?? "1930";
  const counterpartyCode = input.counterpartyAccountCode ?? (input.direction === TransactionDirections.INCOME ? "1510" : "2440");

  const accounts = await prisma.account.findMany({
    where: { businessId: input.businessId, code: { in: [bankCode, counterpartyCode] } }
  });
  const lookup = new Map(accounts.map((a) => [a.code, a]));
  if (!lookup.get(bankCode)) throw new Error(`Missing account ${bankCode}.`);
  if (!lookup.get(counterpartyCode)) throw new Error(`Missing account ${counterpartyCode}.`);

  const gross = round2(input.grossAmount);

  const lines =
    input.direction === TransactionDirections.INCOME
      ? [
          { accountId: lookup.get(bankCode)!.id, debit: gross, credit: 0, note: "bank_settlement" },
          { accountId: lookup.get(counterpartyCode)!.id, debit: 0, credit: gross }
        ]
      : [
          { accountId: lookup.get(counterpartyCode)!.id, debit: gross, credit: 0 },
          { accountId: lookup.get(bankCode)!.id, debit: 0, credit: gross, note: "bank_settlement" }
        ];

  const txData: Prisma.TransactionCreateInput = {
    business: { connect: { id: input.businessId } },
    paidInvoice: input.paidInvoiceId ? { connect: { id: input.paidInvoiceId } } : undefined,
    txnDate: input.txnDate,
    description: input.description,
    direction: input.direction,
    grossAmount: gross,
    netAmount: gross,
    vatAmount: 0,
    vatRate: 0,
    currency: "SEK",
    source: input.source,
    reference: input.reference,
    lines: { create: lines.map((l) => ({ account: { connect: { id: l.accountId } }, debit: l.debit, credit: l.credit, note: l.note })) }
  };

  return prisma.transaction.create({ data: txData, include: { lines: { include: { account: true } } } });
};

export { EntrySources, TransactionDirections };

// ─── Invoice entries under fakturametoden ────────────────────────────────────
//
// The functions above use the shared client and fixed lines. Invoice entries
// need several lines on accounts that depend on the VAT rate, and must be
// written inside the caller's database transaction together with the invoice
// row they belong to. lib/invoices/accrual.ts decides the lines; this writes
// them.

type InvoiceDb = Prisma.TransactionClient | PrismaClient;

/** One journal line by account code. Exactly one of debit and credit is above zero. */
export type AccrualLine = { code: string; debit: number; credit: number; note?: string };

/**
 * BAS accounts invoice entries use that the default chart may lack. Created
 * for the business the first time one is needed (kontoplan BAS 2026, bas.se).
 */
const INVOICE_ACCOUNT_SEEDS: Record<string, { name: string; type: string }> = {
  "1510": { name: "Kundfordringar (Accounts Receivable)", type: "ASSET" },
  "1513": { name: "Kundfordringar - delad faktura (Receivables, ROT/RUT part due from Skatteverket)", type: "ASSET" },
  "1930": { name: "Bankkonto (Business Bank Account)", type: "ASSET" },
  "2610": { name: "Utgående moms 25% (Output VAT 25%)", type: "LIABILITY" },
  "2620": { name: "Utgående moms 12% (Output VAT 12%)", type: "LIABILITY" },
  "2630": { name: "Utgående moms 6% (Output VAT 6%)", type: "LIABILITY" },
  "3001": { name: "Försäljning 25% moms (Sales 25% VAT)", type: "INCOME" },
  "3041": { name: "Försäljning 12% moms (Sales 12% VAT)", type: "INCOME" },
  "3046": { name: "Försäljning 6% moms (Sales 6% VAT)", type: "INCOME" },
  "3051": { name: "Försäljning utan moms (Sales 0% VAT)", type: "INCOME" },
  "3960": { name: "Valutakursvinster på fordringar och skulder av rörelsekaraktär (Exchange gains)", type: "INCOME" },
  "6351": { name: "Konstaterade förluster på kundfordringar (Confirmed bad debts)", type: "EXPENSE" },
  "7960": { name: "Valutakursförluster på fordringar och skulder av rörelsekaraktär (Exchange losses)", type: "EXPENSE" }
};

const INVOICE_VAT_CODES: Record<string, string> = {
  "2610": "OUT_25",
  "2620": "OUT_12",
  "2630": "OUT_06",
  "3001": "OUT_25",
  "3041": "OUT_12",
  "3046": "OUT_06"
};

/** Sales and output VAT accounts for a VAT rate (BAS: 3001/2610, 3041/2620, 3046/2630, 3051 without VAT). */
export const invoiceSalesAccounts = (rate: number): { sales: string; vat: string | null } => {
  const percent = Math.round((rate > 1 ? rate : rate * 100) * 100) / 100;
  if (percent === 0) return { sales: "3051", vat: null };
  if (percent === 12) return { sales: "3041", vat: "2620" };
  if (percent === 6) return { sales: "3046", vat: "2630" };
  // 25 %, and any other rate: the VAT return lists an unusual rate for the user to look at.
  return { sales: "3001", vat: "2610" };
};

/** The business's accounts for these codes, creating missing ones from the list above. */
export const ensureInvoiceAccounts = async (db: InvoiceDb, businessId: string, codes: string[]) => {
  const wanted = [...new Set(codes)];
  const existing = await db.account.findMany({ where: { businessId, code: { in: wanted } }, select: { id: true, code: true } });
  const byCode = new Map(existing.map((account) => [account.code, account.id]));
  for (const code of wanted) {
    if (byCode.has(code)) continue;
    const seed = INVOICE_ACCOUNT_SEEDS[code];
    if (!seed) throw new Error(`Missing account ${code}. Add it in the chart of accounts first.`);
    const created = await db.account.create({
      data: { businessId, code, name: seed.name, type: seed.type, vatCode: INVOICE_VAT_CODES[code] ?? null },
      select: { id: true }
    });
    await writeLedgerAudit(db as Prisma.TransactionClient, {
      businessId,
      entityType: "Account",
      entityId: created.id,
      action: "CREATE",
      after: { code, name: seed.name, type: seed.type, reason: "Needed by an invoice entry" }
    });
    byCode.set(code, created.id);
  }
  return byCode;
};

/**
 * Writes one balanced invoice entry inside the caller's transaction. Lines on
 * the same account and side are merged and zero lines dropped. The
 * transaction fields (direction, net, VAT, rate) are what the VAT return reads.
 */
export const postInvoiceEntry = async (
  db: InvoiceDb,
  input: {
    businessId: string;
    txnDate: Date;
    description: string;
    direction: TransactionDirection;
    grossAmount: number;
    netAmount: number;
    vatAmount: number;
    vatRate: number;
    reference?: string | null;
    lines: AccrualLine[];
    sourceCurrency?: string | null;
    fxRateToSek?: number | null;
    fxRateDate?: Date | null;
    paidInvoiceId?: string;
    source?: EntrySource;
  }
) => {
  await assertDateNotLocked(db as Prisma.TransactionClient, input.businessId, input.txnDate);

  const merged = new Map<string, AccrualLine>();
  for (const line of input.lines) {
    const debit = round2(line.debit);
    const credit = round2(line.credit);
    if (debit < 0 || credit < 0) throw new Error("A journal line cannot be negative.");
    if (debit === 0 && credit === 0) continue;
    const key = `${line.code}:${debit > 0 ? "D" : "C"}:${line.note ?? ""}`;
    const current = merged.get(key);
    merged.set(key, current ? { ...current, debit: round2(current.debit + debit), credit: round2(current.credit + credit) } : { ...line, debit, credit });
  }
  const lines = [...merged.values()];
  if (lines.length === 0) throw new Error("An entry needs at least one line.");
  const debit = round2(lines.reduce((sum, line) => sum + line.debit, 0));
  const credit = round2(lines.reduce((sum, line) => sum + line.credit, 0));
  if (debit !== credit) throw new Error(`Invoice entry is not balanced (debit ${debit}, credit ${credit}).`);

  const accounts = await ensureInvoiceAccounts(db, input.businessId, lines.map((line) => line.code));

  return db.transaction.create({
    data: {
      businessId: input.businessId,
      paidInvoiceId: input.paidInvoiceId,
      txnDate: input.txnDate,
      description: input.description.slice(0, 200),
      direction: input.direction,
      grossAmount: round2(input.grossAmount),
      netAmount: round2(input.netAmount),
      vatAmount: round2(input.vatAmount),
      vatRate: round4(input.vatRate),
      currency: "SEK",
      sourceCurrency: input.sourceCurrency ?? undefined,
      fxRateToSek: input.fxRateToSek ?? undefined,
      fxRateDate: input.fxRateDate ?? undefined,
      source: input.source ?? EntrySources.INVOICE_PAYMENT,
      reference: input.reference ?? undefined,
      lines: {
        create: lines.map((line) => ({
          accountId: accounts.get(line.code) as string,
          debit: line.debit,
          credit: line.credit,
          note: line.note
        }))
      }
    },
    include: { lines: { include: { account: true } } }
  });
};
