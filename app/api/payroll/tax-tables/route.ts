import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAuthContext } from "@/lib/auth/context";
import { payrollErrorResponse, readJson } from "@/lib/payroll/http";
import { importTaxTables, listTaxTableNumbers, taxTableStatus, TAX_TABLE_DATASET_URL } from "@/lib/payroll/tax-tables";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const yearSchema = z.coerce.number().int().min(2020).max(2099);

/** GET /api/payroll/tax-tables?year=2026: whether the year's tables are stored. */
export async function GET(request: Request) {
  try {
    await requireAuthContext();
    const year = yearSchema.parse(new URL(request.url).searchParams.get("year") ?? new Date().getUTCFullYear());
    const status = await taxTableStatus(year);
    return NextResponse.json({
      year,
      imported: Boolean(status),
      rowCount: status?.rowCount ?? 0,
      importedAt: status?.importedAt.toISOString() ?? null,
      tables: status ? await listTaxTableNumbers(year) : [],
      source: TAX_TABLE_DATASET_URL
    });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

/** POST /api/payroll/tax-tables {year}: fetch (or refresh) the year's tables from Skatteverket's open data. */
export async function POST(request: Request) {
  try {
    await requireAuthContext();
    const body = (await readJson(request)) as { year?: unknown };
    const year = yearSchema.parse(body.year);
    const rowCount = await importTaxTables(year);
    return NextResponse.json({ year, rowCount }, { status: 201 });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
