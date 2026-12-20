/**
 * Integration tests for bank reconciliation (bankavstämning).
 *
 * The parser tests are pure. The rest run against a real PostgreSQL database
 * built from prisma/migrations (see scripts/test.sh), so the ledger triggers
 * (immutability, period locks, balance) are part of what is tested.
 *
 * Safety: refuses to run unless the database name ends in "_test".
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import * as XLSX from "xlsx";

import { swedishSoleTraderDefaultAccounts } from "@/lib/accounting/chartOfAccounts";
import { voidTransaction } from "@/lib/accounting/ledger";
import { createCashMethodTransaction } from "@/lib/accounting/posting";
import { prisma } from "@/lib/db";
import { EntrySources, TransactionDirections } from "@/lib/domain/enums";
import { guessChoice } from "@/lib/reconciliation/choices";
import { dedupeKeys } from "@/lib/reconciliation/dedupe";
import { ReconciliationError, type ReconciliationErrorCode } from "@/lib/reconciliation/errors";
import {
  bookLine,
  bookReceipt,
  ignoreLine,
  matchToTransaction,
  payInvoice,
  reopenLine,
  acceptSureMatches,
  saveStatementBalance
} from "@/lib/reconciliation/finalize";
import { importStatement } from "@/lib/reconciliation/import";
import { suggestMatches } from "@/lib/reconciliation/matcher";
import { parseAmountText, parseDateText, parseStatementFile } from "@/lib/reconciliation/parse";
import { counterpartyKey, patternMatches } from "@/lib/reconciliation/text";
import { loadWorkspace } from "@/lib/reconciliation/workspace";

const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.endsWith("_test")) {
  throw new Error(`Refusing to run reconciliation tests against "${dbName}". Use a database whose name ends in _test.`);
}

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const utf8 = (text: string) => new TextEncoder().encode(text);
const iso = (date: Date) => date.toISOString().slice(0, 10);

const seedAccounts = () =>
  swedishSoleTraderDefaultAccounts.map((a) => ({
    code: a.code,
    name: a.name,
    type: a.type,
    vatCode: a.vatCode,
    isSystem: a.isSystem ?? false
  }));

const newBusiness = async (name: string, extra: { vatRegistered?: boolean } = {}) =>
  (
    await prisma.business.create({
      data: { name, fiscalYearStart: day("2043-01-01"), locale: "en", accounts: { create: seedAccounts() }, ...extra }
    })
  ).id;

/** Debit minus credit on one account over all entries. */
const netDebit = async (businessId: string, code: string) => {
  const sum = await prisma.journalLine.aggregate({
    where: { account: { businessId, code } },
    _sum: { debit: true, credit: true }
  });
  return Math.round((Number(sum._sum.debit ?? 0) - Number(sum._sum.credit ?? 0)) * 100) / 100;
};

const lineByText = async (businessId: string, text: string) =>
  prisma.bankStatementLine.findFirstOrThrow({ where: { businessId, description: { contains: text } } });

const rejectsWith = (promise: Promise<unknown>, code: ReconciliationErrorCode) =>
  assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ReconciliationError, `expected a ReconciliationError, got ${String(error)}`);
    assert.equal(error.code, code);
    return true;
  });

const csvImport = (businessId: string, csv: string, fileName = "statement.csv") =>
  importStatement({ businessId, fileName, bytes: utf8(csv) });

after(async () => {
  await prisma.$disconnect();
});

// ─── Parsing ─────────────────────────────────────────────────────────────────

describe("statement parsing", () => {
  test("amounts: decimal comma, thousands, minus signs and currency", () => {
    assert.equal(parseAmountText("-1 234,56", true), -1234.56);
    assert.equal(parseAmountText("1.234,56", true), 1234.56);
    assert.equal(parseAmountText("1,234.56", false), 1234.56);
    assert.equal(parseAmountText("−99,00 kr", true), -99);
    assert.equal(parseAmountText("250.00-", false), -250);
    assert.equal(parseAmountText("(45,50)", true), -45.5);
    assert.equal(parseAmountText("12 500", true), 12500);
    assert.equal(parseAmountText("", true), null);
    assert.equal(parseAmountText("abc", true), null);
  });

  test("dates: ISO, slashes, compact, short year and day first", () => {
    assert.equal(iso(parseDateText("2043-11-05")!), "2043-11-05");
    assert.equal(iso(parseDateText("2043/11/05")!), "2043-11-05");
    assert.equal(iso(parseDateText("20431105")!), "2043-11-05");
    assert.equal(iso(parseDateText("43-11-05")!), "2043-11-05");
    assert.equal(iso(parseDateText("05.11.2043")!), "2043-11-05");
    assert.equal(iso(parseDateText("5/11/2043")!), "2043-11-05");
    assert.equal(parseDateText("2043-13-01"), null);
    assert.equal(parseDateText("2043-02-30"), null);
  });

  test("Swedbank: comma separated with a title row above the header", () => {
    const csv = [
      "* Transaktionsrapport Period 2043-11-01 - 2043-11-30 Skapad 2043-12-01",
      "Radnummer,Clearingnummer,Kontonummer,Produkt,Valuta,Bokföringsdag,Transaktionsdag,Valutadag,Referens,Beskrivning,Belopp,Bokfört saldo",
      '1,8327,1234567,Företagskonto,SEK,2043-11-03,2043-11-02,2043-11-03,"Spotify","KORTKÖP 431102 SPOTIFY","-119.00","9881.00"',
      '2,8327,1234567,Företagskonto,SEK,2043-11-01,2043-11-01,2043-11-01,"","INSÄTTNING","10000.00","10000.00"'
    ].join("\n");
    const parsed = parseStatementFile(utf8(csv), "swedbank.csv");
    assert.equal(parsed.bankName, "Swedbank");
    assert.equal(parsed.lines.length, 2);
    const spotify = parsed.lines[0];
    assert.equal(spotify.amount, -119);
    assert.equal(iso(spotify.date), "2043-11-03", "the booking date is the day the money moved");
    assert.equal(iso(spotify.transactionDate!), "2043-11-02");
    assert.match(spotify.description, /SPOTIFY/);
    assert.deepEqual(parsed.closingBalance && { date: iso(parsed.closingBalance.date), amount: parsed.closingBalance.amount }, {
      date: "2043-11-03",
      amount: 9881
    });
  });

  test("Handelsbanken: semicolon, decimal comma, newest first, Windows-1252", () => {
    const csv = [
      "Reskontradatum;Transaktionsdatum;Text;Belopp;Saldo",
      "2043-11-05;2043-11-05;Månadsavgift;-25,00;12 475,00",
      "2043-11-04;2043-11-04;Bg 5050-1055 Kund Åkesson;2 500,00;12 500,00"
    ].join("\r\n");
    // Encode as Windows-1252: å, ä, ö are single bytes.
    const bytes = Uint8Array.from([...csv].map((char) => ({ å: 0xe5, ä: 0xe4, ö: 0xf6, Å: 0xc5 })[char as "å"] ?? char.charCodeAt(0)));
    const parsed = parseStatementFile(bytes, "shb.csv");
    assert.equal(parsed.bankName, "Handelsbanken");
    assert.equal(parsed.lines[0].description, "Månadsavgift");
    assert.equal(parsed.lines[1].amount, 2500);
    assert.equal(parsed.closingBalance?.amount, 12475, "newest first: the first row is the latest balance");
  });

  test("Nordea: semicolon, slashes in dates, name and heading columns", () => {
    const csv = [
      "Bokföringsdag;Belopp;Avsändare;Mottagare;Namn;Rubrik;Saldo;Valuta",
      "2043/11/10;-1250,00;;5050-1055;Kontorsbolaget AB;Faktura 7781;8750,00;SEK",
      "2043/11/11;800,00;;;;Swish från Anna;9550,00;SEK"
    ].join("\n");
    const parsed = parseStatementFile(utf8(csv));
    assert.equal(parsed.bankName, "Nordea");
    assert.equal(parsed.lines[0].amount, -1250);
    assert.equal(parsed.lines[0].counterparty, "Kontorsbolaget AB");
    assert.match(parsed.lines[0].description, /Faktura 7781/);
    assert.equal(iso(parsed.lines[1].date), "2043-11-11");
  });

  test("Danske Bank: quoted values and dot thousands", () => {
    const csv = [
      '"Datum";"Kategori";"Underkategori";"Text";"Belopp";"Saldo";"Status";"Avstämt"',
      '"2043-11-12";"Övrigt";"Övrigt";"Hyra november";"-4.500,00";"5.050,00";"Utförd";"Nej"'
    ].join("\n");
    const parsed = parseStatementFile(utf8(csv));
    assert.equal(parsed.bankName, "Danske Bank");
    assert.equal(parsed.lines[0].amount, -4500);
    assert.equal(parsed.lines[0].description, "Hyra november");
  });

  test("ICA Banken and separate in and out columns", () => {
    const ica = ["Datum;Text;Typ;Budgetgrupp;Belopp;Saldo", "2043-11-13;Clas Ohlson;Korttransaktion;Hem;-99,00 kr;4 951,00 kr"].join("\n");
    const parsedIca = parseStatementFile(utf8(ica));
    assert.equal(parsedIca.bankName, "ICA Banken");
    assert.equal(parsedIca.lines[0].amount, -99);

    const inOut = ["Datum\tBeskrivning\tInsättning\tUttag", "2043-11-14\tRänta\t12,34\t", "2043-11-15\tAvgift\t\t30,00"].join("\n");
    const parsed = parseStatementFile(utf8(inOut));
    assert.deepEqual(
      parsed.lines.map((line) => line.amount),
      [12.34, -30]
    );
  });

  test("rows that are not transactions are skipped, not guessed", () => {
    const csv = [
      "Datum;Text;Belopp",
      "2043-11-01;Ingående saldo;1000,00",
      "2043-11-02;Lunch;-120,00",
      "Summa;;-120,00",
      "inte ett datum;Konstig rad;5,00"
    ].join("\n");
    const parsed = parseStatementFile(utf8(csv));
    assert.equal(parsed.lines.length, 1);
    assert.equal(parsed.skipped.length, 1);
    assert.equal(parsed.skipped[0].rowNumber, 5);
  });

  test("Excel export (SEB style)", () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ["Bokföringsdatum", "Valutadatum", "Verifikationsnummer", "Text/mottagare", "Belopp", "Saldo"],
      ["2043-11-20", "2043-11-20", "5484381724", "LÄNSFÖRS SAKFÖRS", "-412,00", "7 588,00"]
    ]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Kontoutdrag");
    const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const parsed = parseStatementFile(bytes, "seb.xlsx");
    assert.equal(parsed.format, "XLSX");
    assert.equal(parsed.bankName, "SEB");
    assert.equal(parsed.lines[0].amount, -412);
  });

  test("camt.053: entries, OCR reference, closing balance, pending entries skipped", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <Stmt>
      <Id>1</Id>
      <Acct><Id><IBAN>SE4550000000058398257466</IBAN></Id></Acct>
      <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="SEK">1000.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2043-11-01</Dt></Dt></Bal>
      <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="SEK">2125.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2043-11-30</Dt></Dt></Bal>
      <Ntry>
        <Amt Ccy="SEK">1250.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
        <BookgDt><Dt>2043-11-15</Dt></BookgDt><ValDt><Dt>2043-11-15</Dt></ValDt>
        <AcctSvcrRef>ENTRY-1</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <RltdPties><Dbtr><Nm>Kund &amp; Co AB</Nm></Dbtr></RltdPties>
          <RmtInf><Strd><CdtrRefInf><Ref>4433221</Ref></CdtrRefInf></Strd></RmtInf>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="SEK">125.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts>
        <BookgDt><DtTm>2043-11-16T10:00:00</DtTm></BookgDt>
        <AddtlNtryInf>Paketavgift</AddtlNtryInf>
      </Ntry>
      <Ntry>
        <Amt Ccy="SEK">50.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>PDNG</Sts>
        <BookgDt><Dt>2043-11-30</Dt></BookgDt>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;
    const parsed = parseStatementFile(utf8(xml), "statement.xml");
    assert.equal(parsed.format, "CAMT053");
    assert.equal(parsed.iban, "SE4550000000058398257466");
    assert.equal(parsed.lines.length, 2);
    assert.equal(parsed.lines[0].amount, 1250);
    assert.equal(parsed.lines[0].reference, "4433221");
    assert.equal(parsed.lines[0].counterparty, "Kund & Co AB");
    assert.equal(parsed.lines[0].bankEntryId, "ENTRY-1");
    assert.equal(parsed.lines[1].amount, -125);
    assert.equal(iso(parsed.lines[1].date), "2043-11-16");
    assert.equal(parsed.skipped.length, 1, "the pending entry is not imported");
    assert.equal(parsed.closingBalance?.amount, 2125);
    assert.equal(iso(parsed.closingBalance!.date), "2043-11-30");
  });

  test("a file without a date and an amount column is refused with a clear message", () => {
    assert.throws(() => parseStatementFile(utf8("Namn;Adress\nAnna;Gatan 1")), /No column with a date/);
  });
});

describe("text helpers and matching", () => {
  test("the payee key drops what the bank adds", () => {
    assert.equal(counterpartyKey("KORTKÖP 431102 SPOTIFY P1A2B3"), "spotify");
    assert.equal(counterpartyKey("Bg 5050-1055 Kontorsbolaget AB"), "kontorsbolaget");
    assert.ok(patternMatches("spotify", "Kortköp 431203 Spotify Stockholm"));
    assert.ok(!patternMatches("spotify", "Kortköp Netflix"));
  });

  test("first guesses for common bank texts", () => {
    assert.equal(guessChoice(-25, "Månadsavgift företagspaket").choice, "bank_fee");
    assert.equal(guessChoice(-5000, "Skatteverket 16 5567").choice, "tax_payment");
    assert.equal(guessChoice(-300, "Clas Ohlson").choice, "purchase");
    assert.equal(guessChoice(800, "Swish från Anna").choice, "sale");
    assert.equal(guessChoice(3.5, "Ränta").choice, "interest_income");
  });

  test("one entry is the first suggestion for only one of two identical lines", () => {
    const lines = [
      { id: "a", date: day("2043-11-03"), amount: -45, description: "Café", counterparty: null, reference: null },
      { id: "b", date: day("2043-11-03"), amount: -45, description: "Café", counterparty: null, reference: null }
    ];
    const candidate = {
      kind: "transaction" as const,
      id: "t1",
      date: day("2043-11-03"),
      bankAmount: -45,
      description: "Café",
      reference: null,
      verificationNumber: 1
    };
    const result = suggestMatches(lines, [candidate]);
    const tops = [...result.values()].filter((list) => list.length > 0);
    assert.equal(tops.length, 1);
  });

  test("dedupe keys tell identical lines on one day apart and are stable", () => {
    const line = { date: day("2043-11-03"), amount: -45, description: "Café" };
    const [a, b] = dedupeKeys([line, line]);
    assert.notEqual(a, b);
    assert.deepEqual(dedupeKeys([line, line]), [a, b]);
  });
});

// ─── Database ────────────────────────────────────────────────────────────────

describe("reconciliation against the books", () => {
  let businessId = "";

  before(async () => {
    businessId = await newBusiness("Reconciliation Test");
  });

  test("import adds lines without booking anything, and a re-import adds nothing", async () => {
    const csv = [
      "Bokföringsdag;Text;Belopp;Saldo",
      "2043-03-01;Insättning eget kapital;20000,00;20000,00",
      "2043-03-02;Kortköp 430302 Kontorsvaruhuset;-500,00;19500,00",
      "2043-03-03;Månadsavgift;-30,00;19470,00",
      "2043-03-03;Kafé Linnea;-45,00;19425,00",
      "2043-03-03;Kafé Linnea;-45,00;19380,00"
    ].join("\n");
    const before = await prisma.transaction.count({ where: { businessId } });
    const first = await csvImport(businessId, csv);
    assert.equal(first.added, 5);
    assert.equal(first.duplicates, 0);
    assert.equal(first.closingBalance?.amount, 19380);
    assert.equal(await prisma.transaction.count({ where: { businessId } }), before, "importing books nothing");

    const again = await csvImport(businessId, csv);
    assert.equal(again.added, 0);
    assert.equal(again.duplicates, 5);

    const overlapping = await csvImport(
      businessId,
      ["Bokföringsdag;Text;Belopp;Saldo", "2043-03-03;Kafé Linnea;-45,00;19380,00", "2043-03-04;Spotify AB;-119,00;19261,00"].join("\n")
    );
    assert.equal(overlapping.added, 1, "only the new Spotify line is added");
    assert.equal(await prisma.bankStatementLine.count({ where: { businessId } }), 6);
  });

  test("a booked entry with the same amount is suggested and can be matched", async () => {
    const entry = await createCashMethodTransaction({
      businessId,
      txnDate: day("2043-03-01"),
      description: "Kontorsvaruhuset pärmar",
      direction: TransactionDirections.EXPENSE,
      grossAmount: 500,
      vatRate: 0.25,
      source: EntrySources.MANUAL,
      expenseAccountCode: "6110"
    });
    const workspace = await loadWorkspace(businessId);
    const line = workspace.todo.find((row) => row.description.includes("Kontorsvaruhuset"))!;
    const top = line.suggestions[0];
    assert.equal(top.kind, "transaction");
    assert.equal(top.candidateId, entry.id);
    assert.ok(top.confidence === "high" || top.confidence === "medium");

    const other = await lineByText(businessId, "Månadsavgift");
    await rejectsWith(matchToTransaction({ businessId, lineId: other.id, transactionId: entry.id }), "AMOUNT_DIFFERS");

    await matchToTransaction({ businessId, lineId: line.id, transactionId: entry.id });
    const after = await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: line.id } });
    assert.equal(after.status, "MATCHED");
    assert.equal(after.matchKind, "TRANSACTION");
    await rejectsWith(matchToTransaction({ businessId, lineId: line.id, transactionId: entry.id }), "LINE_DONE");
  });

  test("booking from a plain choice: bank fee and owner deposit", async () => {
    const fee = await lineByText(businessId, "Månadsavgift");
    const result = await bookLine({ businessId, lineId: fee.id, choice: "bank_fee" });
    const txn = await prisma.transaction.findUniqueOrThrow({
      where: { id: result.transactionId },
      include: { lines: { include: { account: true } } }
    });
    const shape = txn.lines.map((l) => `${l.account.code}:${Number(l.debit)}:${Number(l.credit)}`).sort();
    assert.deepEqual(shape, ["1930:0:30", "6570:30:0"]);
    assert.equal(Number(txn.vatAmount), 0);
    assert.equal(iso(txn.txnDate), "2043-03-03", "booked on the day the money moved");

    const deposit = await lineByText(businessId, "Insättning eget kapital");
    await rejectsWith(bookLine({ businessId, lineId: deposit.id, choice: "owner_withdrawal" }), "WRONG_DIRECTION");
    const booked = await bookLine({ businessId, lineId: deposit.id, choice: "owner_deposit" });
    const entry = await prisma.transaction.findUniqueOrThrow({
      where: { id: booked.transactionId },
      include: { lines: { include: { account: true } } }
    });
    assert.equal(entry.source, EntrySources.JOURNAL);
    assert.deepEqual(entry.lines.map((l) => `${l.account.code}:${Number(l.debit)}:${Number(l.credit)}`).sort(), [
      "1930:20000:0",
      "2018:0:20000"
    ]);
  });

  test("a booking choice is remembered for the same payee", async () => {
    const spotify = await lineByText(businessId, "Spotify");
    await bookLine({ businessId, lineId: spotify.id, choice: "purchase", accountCode: "6540", vatRate: 0.25 });
    assert.equal(await netDebit(businessId, "6540"), 95.2);
    assert.equal(await netDebit(businessId, "2641") >= 23.8, true);
    const rule = await prisma.bankRule.findFirstOrThrow({ where: { businessId, pattern: "spotify" } });
    assert.equal(rule.accountCode, "6540");

    await csvImport(businessId, ["Bokföringsdag;Text;Belopp", "2043-04-04;KORTKÖP 430403 SPOTIFY P9X8;-119,00"].join("\n"));
    const workspace = await loadWorkspace(businessId);
    const next = workspace.todo.find((line) => line.description.includes("SPOTIFY"))!;
    assert.equal(next.booking?.source, "rule");
    assert.equal(next.booking?.accountCode, "6540");
    assert.equal(next.booking?.choice, "purchase");

    await bookLine({ businessId, lineId: next.id, choice: "purchase", accountCode: "6540", vatRate: 0.25 });
    const updated = await prisma.bankRule.findFirstOrThrow({ where: { businessId, pattern: "spotify" } });
    assert.equal(updated.timesUsed, 2);
  });

  test("a line cannot be booked twice, even at the same moment", async () => {
    const [cafe] = await prisma.bankStatementLine.findMany({
      where: { businessId, description: "Kafé Linnea", status: "UNMATCHED" },
      orderBy: { createdAt: "asc" }
    });
    const attempts = await Promise.allSettled([
      bookLine({ businessId, lineId: cafe.id, choice: "purchase", accountCode: "6900", vatRate: 0.12 }),
      bookLine({ businessId, lineId: cafe.id, choice: "purchase", accountCode: "6900", vatRate: 0.12 })
    ]);
    assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
    assert.equal(await prisma.bankStatementLine.count({ where: { matchedTransactionId: { not: null }, id: cafe.id } }), 1);
    const expenses = await prisma.transaction.count({ where: { businessId, description: "Kafé Linnea" } });
    assert.equal(expenses, 1);
  });

  test("ignore needs a reason, and reopening a booked line cancels its entry", async () => {
    const lines = await prisma.bankStatementLine.findMany({
      where: { businessId, description: "Kafé Linnea", status: "UNMATCHED" }
    });
    const second = lines[0];
    await rejectsWith(ignoreLine({ businessId, lineId: second.id, reason: " " }), "REASON");
    await ignoreLine({ businessId, lineId: second.id, reason: "Paid privately by mistake, refunded" });
    assert.equal((await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: second.id } })).status, "IGNORED");
    await reopenLine({ businessId, lineId: second.id });
    assert.equal((await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: second.id } })).status, "UNMATCHED");

    const fee = await lineByText(businessId, "Månadsavgift");
    const bookedId = fee.matchedTransactionId!;
    const { reversal } = await reopenLine({ businessId, lineId: fee.id });
    assert.ok(reversal, "a correcting entry was booked");
    const original = await prisma.transaction.findUniqueOrThrow({ where: { id: bookedId } });
    assert.ok(original.voidedAt, "the original entry is kept and marked cancelled");
    assert.equal(await netDebit(businessId, "6570"), 0);
    const reopened = await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: fee.id } });
    assert.equal(reopened.status, "UNMATCHED");
    assert.equal(reopened.matchedTransactionId, null);
  });

  test("a line whose entry is cancelled in the ledger comes back to the to-do list", async () => {
    const fee = await lineByText(businessId, "Månadsavgift");
    const booked = await bookLine({ businessId, lineId: fee.id, choice: "bank_fee" });
    await prisma.$transaction((tx) => voidTransaction(tx, { businessId, transactionId: booked.transactionId, reason: "Test" }));
    const workspace = await loadWorkspace(businessId);
    assert.ok(workspace.todo.some((line) => line.id === fee.id));
    await bookLine({ businessId, lineId: fee.id, choice: "bank_fee" });
  });

  test("nothing is booked into a locked period and the line stays open", async () => {
    await csvImport(businessId, ["Bokföringsdag;Text;Belopp", "2043-03-10;Avgift mars;-30,00"].join("\n"));
    const line = await lineByText(businessId, "Avgift mars");
    const lock = await prisma.periodLock.create({
      data: { businessId, periodStart: day("2043-03-05"), periodEnd: day("2043-03-31") }
    });
    await assert.rejects(bookLine({ businessId, lineId: line.id, choice: "bank_fee" }), /locked/);
    assert.equal((await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: line.id } })).status, "UNMATCHED");
    await prisma.periodLock.delete({ where: { id: lock.id } });
    await bookLine({ businessId, lineId: line.id, choice: "bank_fee" });
  });

  test("balance check: bank per statement against 1930, the difference explained", async () => {
    await saveStatementBalance({ businessId, date: day("2043-03-04"), closingBalance: 19261 });
    let workspace = await loadWorkspace(businessId);
    const balance = workspace.balance!;
    assert.equal(balance.date, "2043-03-04");
    assert.equal(balance.statementBalance, 19261);
    // Still open: one Kafé Linnea line (-45). Lines after the balance date do not count.
    assert.equal(balance.unmatched.count, 1);
    assert.equal(balance.unmatched.sum, -45);
    assert.equal(balance.difference, -45);
    assert.equal(balance.unexplained, 0, `unexplained ${balance.unexplained}`);

    const open = workspace.todo.find((line) => line.date <= "2043-03-04")!;
    await bookLine({ businessId, lineId: open.id, choice: "purchase", accountCode: "6900", vatRate: 0.12 });
    workspace = await loadWorkspace(businessId);
    assert.equal(workspace.balance!.difference, 0);
    assert.equal(workspace.balance!.unexplained, 0);
  });

  test("progress counts every line", async () => {
    const workspace = await loadWorkspace(businessId);
    const total = await prisma.bankStatementLine.count({ where: { businessId } });
    assert.equal(workspace.stats.total, total);
    assert.equal(workspace.stats.done + workspace.stats.todo, total);
  });
});

describe("invoices and receipts", () => {
  let businessId = "";

  before(async () => {
    businessId = await newBusiness("Reconciliation Invoices");
  });

  test("a customer payment with the OCR number pays the invoice", async () => {
    const invoice = await prisma.invoice.create({
      data: {
        businessId,
        invoiceNumber: "INV-2043-0007",
        customerName: "Kund & Co AB",
        issueDate: day("2043-05-01"),
        dueDate: day("2043-05-31"),
        subtotalAmount: 1000,
        vatAmount: 250,
        grossAmount: 1250,
        vatRate: 0.25,
        ocrReference: "4433221",
        status: "UNPAID",
        sentAt: day("2043-05-01")
      }
    });
    await csvImport(
      businessId,
      ["Bokföringsdag;Text;Referens;Belopp", "2043-05-29;BG Kund & Co AB;4433221;1250,00", "2043-05-30;Clas Ohlson;;-99,00"].join("\n")
    );
    const workspace = await loadWorkspace(businessId);
    const line = workspace.todo.find((row) => row.amount === 1250)!;
    const top = line.suggestions[0];
    assert.equal(top.kind, "invoice");
    assert.equal(top.candidateId, invoice.id);
    assert.equal(top.confidence, "high");
    assert.ok(top.reasons.includes("reference"));

    const result = await payInvoice({ businessId, lineId: line.id, invoiceId: invoice.id });
    assert.equal(result.fullyPaid, true);
    const paid = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    assert.equal(paid.status, "PAID");
    assert.equal(iso(paid.paidAt!), "2043-05-29");
    assert.equal(await netDebit(businessId, "1930"), 1250);
    const settled = await prisma.bankStatementLine.findUniqueOrThrow({ where: { id: line.id } });
    assert.equal(settled.matchKind, "INVOICE");
    assert.equal(settled.matchedTransactionId, result.transactionId);
    await rejectsWith(reopenLine({ businessId, lineId: line.id }), "REOPEN_PAYMENT");
  });

  test("an unbooked receipt is booked on the bank date", async () => {
    const receipt = await prisma.receipt.create({
      data: {
        businessId,
        originalFileName: "kvitto.jpg",
        mimeType: "image/jpeg",
        filePath: "test/kvitto.jpg",
        vendor: "Clas Ohlson",
        receiptDate: day("2043-05-28"),
        grossAmount: 99,
        vatAmount: 19.8,
        netAmount: 79.2,
        vatRate: 0.25,
        category: "office",
        needsReview: true
      }
    });
    const workspace = await loadWorkspace(businessId);
    const line = workspace.todo.find((row) => row.amount === -99)!;
    assert.equal(line.suggestions[0]?.kind, "receipt");
    assert.equal(line.suggestions[0]?.candidateId, receipt.id);

    // Accept-all takes the sure matches.
    const { accepted } = await acceptSureMatches({ businessId });
    assert.equal(accepted, 1);
    const booked = await prisma.transaction.findFirstOrThrow({ where: { businessId, receiptId: receipt.id } });
    assert.equal(iso(booked.txnDate), "2043-05-30");
    assert.equal(Number(booked.vatAmount), 19.8);
    assert.equal(await netDebit(businessId, "6110"), 79.2);
    assert.equal((await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id } })).needsReview, false);

    // The receipt is booked now: it cannot be booked again from another line.
    await csvImport(businessId, ["Bokföringsdag;Text;Belopp", "2043-05-31;Clas Ohlson igen;-99,00"].join("\n"));
    const again = await lineByText(businessId, "Clas Ohlson igen");
    await rejectsWith(bookReceipt({ businessId, lineId: again.id, receiptId: receipt.id }), "CANDIDATE_GONE");
  });

  test("a business without VAT registration books no VAT", async () => {
    const noVat = await newBusiness("No VAT", { vatRegistered: false });
    await csvImport(noVat, ["Bokföringsdag;Text;Belopp", "2043-06-01;Swish från Anna;800,00"].join("\n"));
    const line = await lineByText(noVat, "Swish");
    const result = await bookLine({ businessId: noVat, lineId: line.id, choice: "sale", vatRate: 0.25 });
    assert.equal(result.vatRate, 0);
    assert.equal(result.accountCode, "3051");
    assert.equal(await netDebit(noVat, "2610"), 0);
  });
});

describe("schema", () => {
  test("the new tables have row level security enabled", async () => {
    const rows = await prisma.$queryRaw<Array<{ tablename: string; rowsecurity: boolean }>>`
      SELECT tablename, rowsecurity FROM pg_tables
       WHERE schemaname = 'public' AND tablename IN ('BankRule', 'BankStatementBalance')`;
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.rowsecurity));
  });
});
