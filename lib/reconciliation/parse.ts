/**
 * Reads a bank statement file into plain lines.
 *
 * Handles the CSV (and Excel) exports of the big Swedish banks and ISO 20022
 * camt.053 XML. Nothing is assumed about the layout: the delimiter, the
 * decimal comma, the date format and the column names are detected from the
 * file. Pure apart from the optional Excel reader, so it is tested directly.
 *
 * Amounts are signed from the account holder's side: money in is positive,
 * money out is negative.
 */

import * as XLSX from "xlsx";

import { round2 } from "@/lib/accounting/math";
import { extractReferences } from "@/lib/reconciliation/text";

export type StatementFormat = "CSV" | "XLSX" | "CAMT053";

export type ParsedStatementLine = {
  /** Row number in the file (1-based), or entry number in a camt file. */
  rowNumber: number;
  /** Day the money moved on the account (the booking date when the bank gives both). */
  date: Date;
  /** Transaction date when the bank gives one apart from the booking date. */
  transactionDate: Date | null;
  description: string;
  counterparty: string | null;
  reference: string | null;
  amount: number;
  currency: string;
  balanceAfter: number | null;
  /** The bank's own id for the entry, when it gives one (camt AcctSvcrRef). */
  bankEntryId: string | null;
};

export type SkippedRow = { rowNumber: number; reason: string };

export type StatementBalance = { date: Date; amount: number };

export type ParsedStatement = {
  format: StatementFormat;
  /** Recognised from the column names. Display only. */
  bankName: string | null;
  iban: string | null;
  lines: ParsedStatementLine[];
  skipped: SkippedRow[];
  /** Closing balance: given by a camt file, or the running balance after the latest CSV line. */
  closingBalance: StatementBalance | null;
  openingBalance: StatementBalance | null;
};

export class StatementParseError extends Error {
  constructor(
    public readonly code: "EMPTY" | "NO_HEADER" | "NO_LINES" | "XML",
    message: string
  ) {
    super(message);
    this.name = "StatementParseError";
  }
}

// ─── Decoding ────────────────────────────────────────────────────────────────

/** UTF-8 when the bytes are valid UTF-8, otherwise Windows-1252 (what older bank exports use). */
export const decodeText = (bytes: Uint8Array): string => {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  return text.replace(/^﻿/, "");
};

const isZip = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
const isOle = (bytes: Uint8Array) => bytes.length > 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf;

/** Detects the format from the content (the file name only breaks a tie) and parses it. */
export const parseStatementFile = (bytes: Uint8Array, fileName = ""): ParsedStatement => {
  if (bytes.length === 0) throw new StatementParseError("EMPTY", "The file is empty.");
  if (isZip(bytes) || isOle(bytes) || /\.xlsx?$/i.test(fileName)) {
    const workbook = XLSX.read(bytes, { type: "array", cellDates: true });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet) throw new StatementParseError("EMPTY", "The spreadsheet has no sheets.");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, dateNF: "yyyy-mm-dd", defval: "" });
    return { ...parseRows(rows.map((row) => row.map((cell) => String(cell ?? "")))), format: "XLSX" };
  }
  const text = decodeText(bytes);
  if (/^\s*<(\?xml|[\w:]*Document)/.test(text) || /<[\w:]*BkToCstmrStmt/.test(text.slice(0, 4000))) {
    return parseCamt053(text);
  }
  return parseCsvText(text);
};

// ─── Numbers and dates ───────────────────────────────────────────────────────

const cleanNumber = (raw: string) =>
  raw
    .replace(/[   \s]/g, "")
    .replace(/[−–]/g, "-")
    .replace(/(SEK|EUR|USD|NOK|DKK|kr\.?|:-)$/i, "")
    .replace(/^(SEK|EUR|USD|kr)/i, "");

/**
 * Parses an amount. `decimalComma` says which separator the file uses for
 * decimals when a value alone cannot tell ("1,234" could be either).
 */
export const parseAmountText = (raw: string, decimalComma: boolean): number | null => {
  let value = cleanNumber(raw);
  if (value === "" || value === "-") return null;
  let negative = false;
  if (/^\(.*\)$/.test(value)) {
    negative = true;
    value = value.slice(1, -1);
  }
  if (value.endsWith("-")) {
    negative = true;
    value = value.slice(0, -1);
  }
  if (value.startsWith("+")) value = value.slice(1);
  if (value.startsWith("-")) {
    negative = !negative;
    value = value.slice(1);
  }
  const lastComma = value.lastIndexOf(",");
  const lastDot = value.lastIndexOf(".");
  let normalized: string;
  if (lastComma >= 0 && lastDot >= 0) {
    normalized =
      lastComma > lastDot ? value.replace(/\./g, "").replace(",", ".") : value.replace(/,/g, "");
  } else if (lastComma >= 0) {
    normalized = decimalComma || !/^\d{1,3}(,\d{3})+$/.test(value) ? value.replace(/,(?=.*,)/g, "").replace(",", ".") : value.replace(/,/g, "");
  } else if (lastDot >= 0) {
    normalized = !decimalComma || !/^\d{1,3}(\.\d{3})+$/.test(value) ? value.replace(/\.(?=.*\.)/g, "") : value.replace(/\./g, "");
  } else {
    normalized = value;
  }
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const parsed = round2(Number(normalized));
  return negative ? -parsed : parsed;
};

const utcDate = (year: number, month: number, day: number): Date | null => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 ? date : null;
};

const fullYear = (year: number) => (year < 100 ? 2000 + year : year);

/**
 * Swedish banks write dates as 2026-11-15, 2026/11/15, 20261115, 26-11-15 or
 * 15.11.2026. A day-first date is read as day, month, year (never American).
 */
export const parseDateText = (raw: string): Date | null => {
  const value = raw.trim().replace(/[T ].*$/, "");
  let m = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return utcDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return utcDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return utcDate(Number(m[3]), Number(m[2]), Number(m[1]));
  m = value.match(/^(\d{2})-(\d{2})-(\d{2})$/);
  if (m) return utcDate(fullYear(Number(m[1])), Number(m[2]), Number(m[3]));
  m = value.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2})$/);
  if (m) return utcDate(fullYear(Number(m[3])), Number(m[2]), Number(m[1]));
  return null;
};

// ─── CSV ─────────────────────────────────────────────────────────────────────

/** Splits CSV text into rows, honouring quotes (a doubled quote is a literal quote). */
export const splitCsv = (text: string, delimiter: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.trim() === "") {
      quoted = true;
      field = "";
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((cells) => cells.map((cell) => cell.trim()));
};

/** The delimiter that splits the most lines into the same number (above one) of columns. */
export const detectDelimiter = (text: string): string => {
  const sample = text.split(/\r?\n/).filter((line) => line.trim() !== "").slice(0, 40).join("\n");
  let best = ",";
  let bestScore = -1;
  for (const candidate of [";", "\t", ",", "|"]) {
    const counts = splitCsv(sample, candidate)
      .map((row) => row.length)
      .filter((n) => n > 1);
    if (counts.length === 0) continue;
    const frequency = new Map<number, number>();
    for (const n of counts) frequency.set(n, (frequency.get(n) ?? 0) + 1);
    const [columns, rowsWithThat] = [...frequency.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    const score = rowsWithThat * 100 + columns;
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
};

export const parseCsvText = (text: string): ParsedStatement => {
  const clean = text.replace(/^﻿/, "");
  if (clean.trim() === "") throw new StatementParseError("EMPTY", "The file is empty.");
  return { ...parseRows(splitCsv(clean, detectDelimiter(clean))), format: "CSV" };
};

type ColumnRole =
  | "bookingDate"
  | "transactionDate"
  | "valueDate"
  | "description"
  | "counterparty"
  | "reference"
  | "amount"
  | "inflow"
  | "outflow"
  | "balance"
  | "currency";

const headerKey = (value: string) =>
  value
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-zåäö]/g, "");

/** Column names seen in Swedish bank exports, normalised by headerKey(). */
const HEADER_SYNONYMS: Record<ColumnRole, string[]> = {
  bookingDate: [
    "bokföringsdag", "bokföringsdatum", "bokförd", "bokfdag", "bokfdatum", "reskontradatum", "datum", "date",
    "bookingdate", "bookeddate", "ledgerdate", "bokföringsdagen", "bokfört"
  ],
  transactionDate: ["transaktionsdag", "transaktionsdatum", "transactiondate", "köpdatum", "trandatum"],
  valueDate: ["valutadag", "valutadatum", "valuedate", "räntedag", "räntedatum"],
  description: [
    "beskrivning", "text", "textmottagare", "rubrik", "transaktion", "specifikation", "transaktionstext",
    "description", "details", "händelse", "transaktionstyp"
  ],
  counterparty: ["namn", "mottagare", "avsändare", "motpart", "payee", "counterparty", "betalningsmottagare", "name"],
  reference: ["referens", "reference", "ocr", "ocrnummer", "meddelande", "message", "verifikationsnummer", "egenreferens"],
  amount: ["belopp", "amount", "summa", "transaktionsbelopp", "beloppsek", "beloppikr", "kronor", "beloppkr"],
  inflow: ["insättning", "insättningar", "in", "kredit", "credit", "inbetalning", "inbetalningar", "insatt"],
  outflow: ["uttag", "ut", "debet", "debit", "utbetalning", "utbetalningar", "uttagen"],
  balance: ["saldo", "bokförtsaldo", "balance", "behållning", "saldosek", "kontosaldo"],
  currency: ["valuta", "currency"]
};

/** Columns that hold only descriptive text and are joined into one description. */
const DESCRIPTION_PRIORITY = ["rubrik", "textmottagare", "text", "beskrivning", "transaktion", "transaktionstext", "specifikation", "description", "details", "händelse"];

const roleOf = (header: string): ColumnRole | null => {
  const key = headerKey(header);
  if (key === "") return null;
  for (const [role, names] of Object.entries(HEADER_SYNONYMS) as Array<[ColumnRole, string[]]>) {
    if (names.includes(key)) return role;
  }
  return null;
};

const detectBank = (headers: string[]): string | null => {
  const keys = new Set(headers.map(headerKey));
  if (keys.has("radnummer") || keys.has("clearingnummer")) return "Swedbank";
  if (keys.has("reskontradatum")) return "Handelsbanken";
  if (keys.has("verifikationsnummer") || keys.has("textmottagare")) return "SEB";
  if (keys.has("avstämt") || (keys.has("underkategori") && keys.has("status"))) return "Danske Bank";
  if (keys.has("budgetgrupp")) return "ICA Banken";
  if (keys.has("rubrik") || (keys.has("avsändare") && keys.has("mottagare"))) return "Nordea";
  if (keys.has("transaktionstyp") && keys.has("meddelande")) return "Länsförsäkringar";
  if (keys.has("bokföringsdag") && keys.has("beskrivning") && keys.has("saldo") && keys.size <= 5) return "Skandia";
  return null;
};

type ColumnMap = {
  headers: string[];
  roles: Map<ColumnRole, number[]>;
};

const mapColumns = (headers: string[]): ColumnMap => {
  const roles = new Map<ColumnRole, number[]>();
  headers.forEach((header, index) => {
    const role = roleOf(header);
    if (!role) return;
    roles.set(role, [...(roles.get(role) ?? []), index]);
  });
  return { headers, roles };
};

const hasUsableColumns = (map: ColumnMap) =>
  (map.roles.has("bookingDate") || map.roles.has("transactionDate")) &&
  (map.roles.has("amount") || map.roles.has("inflow") || map.roles.has("outflow"));

const SUMMARY_ROW = /^(summa|totalt|total|ingående saldo|utgående saldo|opening balance|closing balance|saldo)/i;

/** Parses rows (from CSV or a spreadsheet): finds the header, then reads every row below it. */
export const parseRows = (allRows: string[][]): Omit<ParsedStatement, "format"> => {
  const rows = allRows.filter((row) => row.some((cell) => cell.trim() !== ""));
  if (rows.length === 0) throw new StatementParseError("EMPTY", "The file is empty.");

  let headerIndex = -1;
  let columns: ColumnMap | null = null;
  for (let i = 0; i < Math.min(rows.length, 40); i += 1) {
    const candidate = mapColumns(rows[i]);
    if (hasUsableColumns(candidate)) {
      headerIndex = i;
      columns = candidate;
      break;
    }
  }
  if (!columns) {
    throw new StatementParseError(
      "NO_HEADER",
      "No column with a date and no column with an amount was found. Export the statement as CSV with column names, or as camt.053."
    );
  }

  const pick = (role: ColumnRole) => columns!.roles.get(role) ?? [];
  // When a bank gives several date columns, the booking date is the day the money moved.
  const bookingCol = pick("bookingDate")[0];
  const transactionCol = pick("transactionDate")[0];
  const dateCol = bookingCol ?? transactionCol;
  const secondDateCol = bookingCol !== undefined ? transactionCol : undefined;
  const amountCol = pick("amount")[0];
  const inflowCol = pick("inflow")[0];
  const outflowCol = pick("outflow")[0];
  const balanceCol = pick("balance")[0];
  const currencyCol = pick("currency")[0];
  const referenceCols = pick("reference");
  const counterpartyCols = pick("counterparty");
  const descriptionCols = [...pick("description")].sort((a, b) => {
    const rank = (index: number) => {
      const position = DESCRIPTION_PRIORITY.indexOf(headerKey(columns!.headers[index]));
      return position === -1 ? 99 : position;
    };
    return rank(a) - rank(b);
  });

  const body = rows.slice(headerIndex + 1);
  const amountCells = body.flatMap((row) =>
    [amountCol, inflowCol, outflowCol, balanceCol].filter((c): c is number => c !== undefined).map((c) => row[c] ?? "")
  );
  const commaVotes = amountCells.filter((cell) => /,\d{1,2}(\D*)$/.test(cell.trim())).length;
  const dotVotes = amountCells.filter((cell) => /\.\d{1,2}(\D*)$/.test(cell.trim())).length;
  const decimalComma = commaVotes >= dotVotes;

  const lines: ParsedStatementLine[] = [];
  const skipped: SkippedRow[] = [];
  let closingFromSummary: StatementBalance | null = null;

  body.forEach((row, offset) => {
    const rowNumber = headerIndex + offset + 2;
    const cell = (index: number | undefined) => (index === undefined ? "" : (row[index] ?? "").trim());
    const rawDate = cell(dateCol);
    const date = parseDateText(rawDate);
    const textCells = descriptionCols.map(cell).filter(Boolean);
    const firstText = textCells[0] ?? row.find((value) => /[a-zåäö]/i.test(value)) ?? "";

    if (!date) {
      if (rawDate !== "" && headerKey(rawDate) === headerKey(columns!.headers[dateCol])) return;
      if (SUMMARY_ROW.test(firstText) || SUMMARY_ROW.test(rawDate)) return;
      skipped.push({ rowNumber, reason: rawDate === "" ? "No date on the row." : `The date "${rawDate}" could not be read.` });
      return;
    }

    let amount: number | null = null;
    if (amountCol !== undefined) amount = parseAmountText(cell(amountCol), decimalComma);
    if (amount === null && (inflowCol !== undefined || outflowCol !== undefined)) {
      const inflow = inflowCol !== undefined ? parseAmountText(cell(inflowCol), decimalComma) : null;
      const outflow = outflowCol !== undefined ? parseAmountText(cell(outflowCol), decimalComma) : null;
      if (inflow !== null || outflow !== null) amount = round2(Math.abs(inflow ?? 0) - Math.abs(outflow ?? 0));
    }
    if (amount === null) {
      skipped.push({ rowNumber, reason: "No amount on the row." });
      return;
    }

    const balanceAfter = balanceCol !== undefined ? parseAmountText(cell(balanceCol), decimalComma) : null;
    if (SUMMARY_ROW.test(firstText) && /utgående|closing/i.test(firstText)) {
      closingFromSummary = { date, amount: balanceAfter ?? amount };
      return;
    }
    if (SUMMARY_ROW.test(firstText)) return;
    if (amount === 0) {
      skipped.push({ rowNumber, reason: "The amount is zero." });
      return;
    }

    const counterparty =
      counterpartyCols.map(cell).find((value) => /[a-zåäö]{2}/i.test(value) && !textCells.includes(value)) ?? null;
    // A "message" column often holds text rather than a reference: then it belongs to the description.
    const referenceCells = referenceCols.map(cell).filter((value) => value !== "");
    const looksLikeText = (value: string) => value.split(/\s+/).some((word) => /^[a-zåäö]{3,}$/i.test(word));
    const description =
      [...new Set([...textCells, ...referenceCells.filter(looksLikeText)])].join(" ").replace(/\s+/g, " ").trim() ||
      counterparty ||
      "Bank";
    const explicitReference = referenceCells.find((value) => !looksLikeText(value)) ?? null;
    const reference = explicitReference ?? extractReferences(description).find((ref) => /^\d{5,}$/.test(ref)) ?? null;
    const transactionDate = secondDateCol !== undefined ? parseDateText(cell(secondDateCol)) : null;
    const currency = (cell(currencyCol) || "SEK").toUpperCase().slice(0, 3);

    lines.push({
      rowNumber,
      date,
      transactionDate,
      description: description.slice(0, 500),
      counterparty: counterparty ? counterparty.slice(0, 200) : null,
      reference: reference ? reference.slice(0, 120) : null,
      amount,
      currency: /^[A-Z]{3}$/.test(currency) ? currency : "SEK",
      balanceAfter,
      bankEntryId: null
    });
  });

  if (lines.length === 0) {
    throw new StatementParseError("NO_LINES", "The file has column names but no lines with a date and an amount.");
  }

  return {
    bankName: detectBank(columns.headers),
    iban: null,
    lines,
    skipped,
    closingBalance: closingFromSummary ?? closingFromRunningBalance(lines),
    openingBalance: null
  };
};

/**
 * The balance after the latest line. Files list lines newest first or oldest
 * first, so the order in the file decides which of several lines on the
 * latest day was the last one.
 */
const closingFromRunningBalance = (lines: ParsedStatementLine[]): StatementBalance | null => {
  const withBalance = lines.filter((line) => line.balanceAfter !== null);
  if (withBalance.length === 0) return null;
  const first = withBalance[0];
  const last = withBalance[withBalance.length - 1];
  const newestFirst = first.date.getTime() > last.date.getTime();
  const latest = Math.max(...withBalance.map((line) => line.date.getTime()));
  const onLatest = withBalance.filter((line) => line.date.getTime() === latest);
  let pick = newestFirst ? onLatest[0] : onLatest[onLatest.length - 1];
  if (onLatest.length > 1 && first.date.getTime() === last.date.getTime()) {
    // Every line on one day: the running balance tells the order.
    const chained = onLatest.find((line) => !onLatest.some((other) => other !== line && round2((line.balanceAfter ?? 0) + other.amount) === other.balanceAfter));
    if (chained) pick = chained;
  }
  return { date: pick.date, amount: pick.balanceAfter as number };
};

// ─── camt.053 ────────────────────────────────────────────────────────────────

type XmlNode = { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string };

const decodeEntities = (value: string) =>
  value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** A small XML reader: enough for camt files. Namespace prefixes are dropped. */
export const parseXml = (xml: string): XmlNode => {
  const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  const source = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner: string) => inner.replace(/&/g, "&amp;").replace(/</g, "&lt;"));
  const tag = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(source))) {
    const [, closing, rawName, rawAttrs, selfClosing, text] = match;
    const current = stack[stack.length - 1];
    if (text !== undefined) {
      if (text.trim() !== "") current.text += decodeEntities(text);
      continue;
    }
    const name = rawName.includes(":") ? rawName.split(":").pop()! : rawName;
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const attr of (rawAttrs ?? "").matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[attr[1].includes(":") ? attr[1].split(":").pop()! : attr[1]] = decodeEntities(attr[2] ?? attr[3] ?? "");
    }
    const node: XmlNode = { name, attrs, children: [], text: "" };
    current.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
};

const child = (node: XmlNode | undefined, ...path: string[]): XmlNode | undefined => {
  let current = node;
  for (const name of path) {
    current = current?.children.find((c) => c.name === name);
    if (!current) return undefined;
  }
  return current;
};

const children = (node: XmlNode | undefined, name: string) => node?.children.filter((c) => c.name === name) ?? [];

const descendants = (node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] => {
  for (const c of node.children) {
    if (c.name === name) out.push(c);
    else descendants(c, name, out);
  }
  return out;
};

const textOf = (node: XmlNode | undefined, ...path: string[]) => child(node, ...path)?.text.trim() || null;

const camtDate = (node: XmlNode | undefined): Date | null => {
  const raw = textOf(node, "Dt") ?? textOf(node, "DtTm");
  return raw ? parseDateText(raw) : null;
};

const signed = (amountText: string | null, indicator: string | null) => {
  const value = amountText ? Number(amountText) : NaN;
  if (!Number.isFinite(value)) return null;
  return round2(indicator === "DBIT" ? -Math.abs(value) : Math.abs(value));
};

export const parseCamt053 = (xml: string): ParsedStatement => {
  let root: XmlNode;
  try {
    root = parseXml(xml);
  } catch {
    throw new StatementParseError("XML", "The XML file could not be read.");
  }
  const statements = descendants(root, "Stmt");
  if (statements.length === 0) {
    throw new StatementParseError("XML", "The XML file is not a camt.053 bank statement (no Stmt element).");
  }

  const lines: ParsedStatementLine[] = [];
  const skipped: SkippedRow[] = [];
  let closing: StatementBalance | null = null;
  let opening: StatementBalance | null = null;
  let iban: string | null = null;
  let entryNumber = 0;

  for (const stmt of statements) {
    iban = iban ?? textOf(stmt, "Acct", "Id", "IBAN") ?? textOf(stmt, "Acct", "Id", "Othr", "Id");
    for (const bal of children(stmt, "Bal")) {
      const code = textOf(bal, "Tp", "CdOrPrtry", "Cd") ?? textOf(bal, "Tp", "CdOrPrtry", "Prtry");
      const amount = signed(textOf(bal, "Amt"), textOf(bal, "CdtDbtInd"));
      const date = camtDate(child(bal, "Dt"));
      if (amount === null || !date) continue;
      if (code === "CLBD" && (!closing || date >= closing.date)) closing = { date, amount };
      if ((code === "OPBD" || code === "PRCD") && (!opening || date <= opening.date)) opening = { date, amount };
    }

    for (const entry of children(stmt, "Ntry")) {
      entryNumber += 1;
      const status = textOf(entry, "Sts", "Cd") ?? textOf(entry, "Sts");
      if (status && status !== "BOOK") {
        skipped.push({ rowNumber: entryNumber, reason: "The entry is not booked yet (pending)." });
        continue;
      }
      const amountNode = child(entry, "Amt");
      const amount = signed(amountNode?.text.trim() ?? null, textOf(entry, "CdtDbtInd"));
      const date = camtDate(child(entry, "BookgDt")) ?? camtDate(child(entry, "ValDt"));
      if (amount === null || !date) {
        skipped.push({ rowNumber: entryNumber, reason: "The entry has no amount or no booking date." });
        continue;
      }
      const tx = descendants(entry, "TxDtls")[0];
      const credit = amount > 0;
      const parties = child(tx, "RltdPties");
      const partyName = (role: string) => textOf(parties, role, "Nm") ?? textOf(parties, role, "Pty", "Nm");
      const counterparty = (credit ? partyName("Dbtr") ?? partyName("UltmtDbtr") : partyName("Cdtr") ?? partyName("UltmtCdtr")) ?? null;
      const unstructured = tx ? descendants(tx, "Ustrd").map((n) => n.text.trim()).filter(Boolean) : [];
      const structuredRef = tx ? descendants(tx, "CdtrRefInf").map((n) => textOf(n, "Ref")).find(Boolean) ?? null : null;
      const endToEnd = textOf(tx, "Refs", "EndToEndId");
      const additional = textOf(entry, "AddtlNtryInf") ?? textOf(tx, "AddtlTxInf");
      const description =
        [counterparty, ...unstructured, additional].filter((v): v is string => Boolean(v)).filter((v, i, all) => all.indexOf(v) === i).join(" ").trim() ||
        "Bank";
      const reference =
        structuredRef ??
        (endToEnd && endToEnd !== "NOTPROVIDED" ? endToEnd : null) ??
        extractReferences(unstructured.join(" ")).find((ref) => /^\d{5,}$/.test(ref)) ??
        null;
      lines.push({
        rowNumber: entryNumber,
        date,
        transactionDate: camtDate(child(entry, "ValDt")),
        description: description.slice(0, 500),
        counterparty: counterparty ? counterparty.slice(0, 200) : null,
        reference: reference ? reference.slice(0, 120) : null,
        amount,
        currency: (amountNode?.attrs.Ccy ?? "SEK").toUpperCase(),
        balanceAfter: null,
        bankEntryId: textOf(entry, "AcctSvcrRef") ?? textOf(entry, "NtryRef")
      });
    }
  }

  if (lines.length === 0 && skipped.length === 0 && !closing) {
    throw new StatementParseError("NO_LINES", "The statement has no entries.");
  }

  return { format: "CAMT053", bankName: null, iban, lines, skipped, closingBalance: closing, openingBalance: opening };
};
