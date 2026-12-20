/**
 * Skatteverket's tax tables for monthly pay (allmänna tabeller, månadslön).
 *
 * The rows are never typed in by hand. They come from Skatteverket's open
 * data, the dataset "Skattetabeller" in the EntryScape row store:
 *   https://skatteverket.entryscape.net/rowstore/dataset/88320397-5c32-4c16-ae79-d36d95b17b95
 * One row per income interval with the fields "år", "tabellnr", "antal dgr",
 * "inkomst fr.o.m.", "inkomst t.o.m." and "kolumn 1" to "kolumn 7".
 * "antal dgr" is "30B" when the columns are kronor (monthly pay up to
 * 80 000 kr) and "30%" when they are percent of the whole income (above
 * 80 000 kr). See SKV 433 2026, section 5, "Inkomstintervaller i tabellerna".
 *
 * A year is imported by scripts/import-tax-tables.ts or, on first use, by
 * ensureTaxTables(). The rows are shared by every business.
 */

import { type Prisma, type PrismaClient } from "@prisma/client";

import { prisma } from "@/lib/db";

type Db = PrismaClient | Prisma.TransactionClient;

export const TAX_TABLE_DATASET_URL =
  "https://skatteverket.entryscape.net/rowstore/dataset/88320397-5c32-4c16-ae79-d36d95b17b95/json";

/** One row as the row store returns it. Every value is a string. */
export type RowstoreRow = Record<string, string | undefined>;

export type ParsedTaxRow = {
  year: number;
  tableNumber: number;
  kind: "B" | "P";
  incomeFrom: number;
  incomeTo: number | null;
  columns: Array<number | null>;
};

export class TaxTableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaxTableError";
  }
}

const int = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) ? parsed : null;
};

/** Monthly rows only. Returns null for rows of other kinds or with missing fields. */
export const parseRowstoreRow = (row: RowstoreRow): ParsedTaxRow | null => {
  const kindRaw = (row["antal dgr"] ?? "").trim();
  const kind = kindRaw === "30B" ? "B" : kindRaw === "30%" ? "P" : null;
  const year = int(row["år"]);
  const tableNumber = int(row["tabellnr"]);
  const incomeFrom = int(row["inkomst fr.o.m."]);
  if (!kind || year === null || tableNumber === null || incomeFrom === null) return null;
  return {
    year,
    tableNumber,
    kind,
    incomeFrom,
    incomeTo: int(row["inkomst t.o.m."]),
    columns: [1, 2, 3, 4, 5, 6, 7].map((column) => int(row[`kolumn ${column}`]))
  };
};

type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/** Reads every monthly row for a year (optionally one table) from the open data API. */
export const fetchTaxTableRows = async (
  year: number,
  options: { tableNumber?: number; fetchImpl?: FetchLike; pageSize?: number } = {}
): Promise<ParsedTaxRow[]> => {
  const fetchImpl: FetchLike = options.fetchImpl ?? ((url) => fetch(url, { headers: { Accept: "application/json" } }));
  const pageSize = options.pageSize ?? 500;
  const rows: ParsedTaxRow[] = [];
  let offset = 0;

  for (let page = 0; page < 200; page += 1) {
    const params = new URLSearchParams({ "år": String(year), _limit: String(pageSize), _offset: String(offset) });
    if (options.tableNumber !== undefined) params.set("tabellnr", String(options.tableNumber));
    const response = await fetchImpl(`${TAX_TABLE_DATASET_URL}?${params.toString()}`);
    if (!response.ok) {
      throw new TaxTableError(`Skatteverket's open data answered ${response.status} when fetching the ${year} tax tables.`);
    }
    const body = (await response.json()) as { results?: RowstoreRow[]; resultCount?: number };
    const results = body.results ?? [];
    for (const raw of results) {
      const parsed = parseRowstoreRow(raw);
      if (parsed && parsed.year === year) rows.push(parsed);
    }
    offset += results.length;
    if (results.length === 0 || offset >= (body.resultCount ?? 0)) break;
  }
  return rows;
};

/** Replaces the stored rows for a year (or one table) with the given rows. */
export const storeTaxTableRows = async (
  year: number,
  rows: ParsedTaxRow[],
  options: { tableNumber?: number; source?: string; db?: PrismaClient } = {}
) => {
  const db = options.db ?? prisma;
  if (rows.length === 0) {
    throw new TaxTableError(`Skatteverket has not published any monthly tax tables for ${year}.`);
  }
  await db.$transaction(async (tx) => {
    await tx.taxTableRow.deleteMany({
      where: { year, ...(options.tableNumber !== undefined ? { tableNumber: options.tableNumber } : {}) }
    });
    for (let index = 0; index < rows.length; index += 1000) {
      await tx.taxTableRow.createMany({
        data: rows.slice(index, index + 1000).map((row) => ({
          year: row.year,
          tableNumber: row.tableNumber,
          kind: row.kind,
          incomeFrom: row.incomeFrom,
          incomeTo: row.incomeTo,
          column1: row.columns[0],
          column2: row.columns[1],
          column3: row.columns[2],
          column4: row.columns[3],
          column5: row.columns[4],
          column6: row.columns[5],
          column7: row.columns[6]
        })),
        skipDuplicates: true
      });
    }
    if (options.tableNumber === undefined) {
      const source = options.source ?? TAX_TABLE_DATASET_URL;
      await tx.taxTableImport.upsert({
        where: { year },
        create: { year, rowCount: rows.length, source },
        update: { rowCount: rows.length, source, importedAt: new Date() }
      });
    }
  }, { timeout: 120_000 });
  return rows.length;
};

/** Fetches and stores a whole year. */
export const importTaxTables = async (year: number, options: { fetchImpl?: FetchLike; db?: PrismaClient } = {}) => {
  const rows = await fetchTaxTableRows(year, { fetchImpl: options.fetchImpl });
  return storeTaxTableRows(year, rows, { db: options.db });
};

const importsInFlight = new Map<number, Promise<number>>();

/** Makes sure a year's tables are stored, importing them on first use. */
export const ensureTaxTables = async (year: number): Promise<{ year: number; rowCount: number; importedAt: Date }> => {
  const existing = await prisma.taxTableImport.findUnique({ where: { year } });
  if (existing) return existing;
  let pending = importsInFlight.get(year);
  if (!pending) {
    pending = importTaxTables(year).finally(() => importsInFlight.delete(year));
    importsInFlight.set(year, pending);
  }
  await pending;
  return prisma.taxTableImport.findUniqueOrThrow({ where: { year } });
};

export const taxTableStatus = async (year: number) => prisma.taxTableImport.findUnique({ where: { year } });

/** Table numbers available for a year, for the employee form. */
export const listTaxTableNumbers = async (year: number, db: Db = prisma): Promise<number[]> => {
  const rows = await db.taxTableRow.findMany({
    where: { year },
    distinct: ["tableNumber"],
    select: { tableNumber: true },
    orderBy: { tableNumber: "asc" }
  });
  return rows.map((row) => row.tableNumber);
};

export type TaxTableHit = {
  year: number;
  tableNumber: number;
  column: number;
  /** The income the table was read with: whole kronor, öre dropped. */
  income: number;
  incomeFrom: number;
  incomeTo: number | null;
  kind: "B" | "P";
  /** Kronor for "B", percent for "P". */
  value: number;
  /** Tax to withhold in whole kronor. */
  tax: number;
};

/**
 * Preliminary tax on a monthly income from table and column.
 *
 * Above 80 000 kr the table gives a percent of the whole income. The result
 * is rounded down to whole kronor, as tax is withheld in whole kronor.
 */
export const lookupTableTax = async (
  params: { year: number; tableNumber: number; column: number; income: number },
  db: Db = prisma
): Promise<TaxTableHit> => {
  if (params.column < 1 || params.column > 7) throw new TaxTableError("The tax table column must be between 1 and 6.");
  const income = Math.max(0, Math.floor(params.income));
  if (income === 0) {
    return { year: params.year, tableNumber: params.tableNumber, column: params.column, income, incomeFrom: 0, incomeTo: 0, kind: "B", value: 0, tax: 0 };
  }
  const row = await db.taxTableRow.findFirst({
    where: { year: params.year, tableNumber: params.tableNumber, incomeFrom: { lte: income } },
    orderBy: { incomeFrom: "desc" }
  });
  if (!row || (row.incomeTo !== null && row.incomeTo < income)) {
    const any = await db.taxTableRow.findFirst({ where: { year: params.year, tableNumber: params.tableNumber }, select: { id: true } });
    throw new TaxTableError(
      any
        ? `Tax table ${params.tableNumber} for ${params.year} has no row for ${income} kr.`
        : `Tax table ${params.tableNumber} does not exist for ${params.year}. The tables run from 29 to 42.`
    );
  }
  const columnValue = [row.column1, row.column2, row.column3, row.column4, row.column5, row.column6, row.column7][params.column - 1];
  if (columnValue === null || columnValue === undefined) {
    throw new TaxTableError(`Tax table ${params.tableNumber} has no column ${params.column} for ${params.year}.`);
  }
  const kind = row.kind === "P" ? "P" : "B";
  const tax = kind === "P" ? Math.floor((income * columnValue) / 100) : columnValue;
  return {
    year: params.year,
    tableNumber: params.tableNumber,
    column: params.column,
    income,
    incomeFrom: row.incomeFrom,
    incomeTo: row.incomeTo,
    kind,
    value: columnValue,
    tax
  };
};
