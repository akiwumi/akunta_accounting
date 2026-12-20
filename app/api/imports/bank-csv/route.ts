import { NextResponse } from "next/server";

import { reconciliationErrorResponse } from "@/app/api/reconciliation/errors";
import { requireAuthContext } from "@/lib/auth/context";
import { importStatement, MAX_STATEMENT_BYTES } from "@/lib/reconciliation/import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/imports/bank-csv (multipart, field "file")
 *
 * Imports a bank statement: CSV or Excel from any of the big Swedish banks,
 * or ISO 20022 camt.053 XML. The lines wait on /reconciliation to be matched
 * or booked. Nothing is booked by the import itself, and lines imported
 * before are skipped.
 */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const formData = await request.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Choose a statement file to import.", code: "FILE" }, { status: 400 });
    }
    if (file.size > MAX_STATEMENT_BYTES) {
      return NextResponse.json({ error: "The file is larger than 5 MB. Export a shorter period.", code: "FILE" }, { status: 413 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await importStatement({ businessId, userId, fileName: file.name || "statement", bytes });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return reconciliationErrorResponse(error);
  }
}
