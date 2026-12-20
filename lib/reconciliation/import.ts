/**
 * Imports a bank statement file as statement lines waiting to be reconciled.
 *
 * Nothing is booked here. Each line is later matched to an entry, an invoice
 * or a receipt, or booked from the reconciliation screen, so an import can
 * never put the same money into the books twice. Lines already imported are
 * recognised by their fingerprint and skipped.
 */

import { writeLedgerAudit } from "@/lib/accounting/ledger";
import { prisma } from "@/lib/db";
import { dedupeKeys } from "@/lib/reconciliation/dedupe";
import { ReconciliationError } from "@/lib/reconciliation/errors";
import { parseStatementFile, StatementParseError, type ParsedStatement, type SkippedRow } from "@/lib/reconciliation/parse";

export const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;

export type ImportResult = {
  batchId: string;
  format: ParsedStatement["format"];
  bankName: string | null;
  /** Lines found in the file. */
  found: number;
  added: number;
  duplicates: number;
  skipped: SkippedRow[];
  periodStart: string | null;
  periodEnd: string | null;
  closingBalance: { date: string; amount: number } | null;
};

const iso = (date: Date) => date.toISOString().slice(0, 10);

export const importStatement = async (input: {
  businessId: string;
  userId?: string | null;
  fileName: string;
  bytes: Uint8Array;
}): Promise<ImportResult> => {
  if (input.bytes.length > MAX_STATEMENT_BYTES) {
    throw new ReconciliationError("FILE", "The file is larger than 5 MB. Export a shorter period.", 413);
  }

  let parsed: ParsedStatement;
  try {
    parsed = parseStatementFile(input.bytes, input.fileName);
  } catch (error) {
    if (error instanceof StatementParseError) throw new ReconciliationError("FILE", error.message);
    throw new ReconciliationError("FILE", "The file could not be read. Export it from the bank as CSV or camt.053.");
  }

  const keys = dedupeKeys(parsed.lines);
  const existing = new Set(
    (
      await prisma.bankStatementLine.findMany({
        where: { businessId: input.businessId, dedupeKey: { in: keys } },
        select: { dedupeKey: true }
      })
    ).map((row) => row.dedupeKey)
  );

  const fresh = parsed.lines.map((line, index) => ({ line, key: keys[index] })).filter(({ key }) => !existing.has(key));
  const dates = parsed.lines.map((line) => line.date.getTime());
  const periodStart = dates.length ? new Date(Math.min(...dates)) : null;
  const periodEnd = dates.length ? new Date(Math.max(...dates)) : null;

  const batchId = await prisma.$transaction(async (tx) => {
    const batch = await tx.bankImportBatch.create({
      data: {
        businessId: input.businessId,
        fileName: input.fileName.slice(0, 200),
        format: parsed.format,
        bankName: parsed.bankName,
        accountIban: parsed.iban,
        importedRows: parsed.lines.length,
        acceptedRows: fresh.length,
        duplicateRows: parsed.lines.length - fresh.length,
        rejectedRows: parsed.skipped.length,
        periodStart,
        periodEnd
      }
    });

    if (fresh.length > 0) {
      await tx.bankStatementLine.createMany({
        data: fresh.map(({ line, key }) => ({
          businessId: input.businessId,
          importBatchId: batch.id,
          txnDate: line.transactionDate ?? line.date,
          bookingDate: line.date,
          description: line.description,
          counterparty: line.counterparty,
          reference: line.reference,
          amount: line.amount,
          balanceAfter: line.balanceAfter,
          currency: line.currency,
          externalId: line.bankEntryId,
          dedupeKey: key,
          status: "UNMATCHED"
        })),
        // Two imports at the same moment: the unique fingerprint keeps one copy.
        skipDuplicates: true
      });
    }

    await tx.bankImportRow.createMany({
      data: parsed.lines.map((line, index) => ({
        batchId: batch.id,
        rowNumber: line.rowNumber,
        txnDate: line.date,
        description: line.description,
        amount: line.amount,
        status: existing.has(keys[index]) ? "duplicate" : "imported"
      }))
    });

    if (parsed.closingBalance) {
      await tx.bankStatementBalance.create({
        data: {
          businessId: input.businessId,
          balanceDate: parsed.closingBalance.date,
          closingBalance: parsed.closingBalance.amount,
          source: "FILE",
          importBatchId: batch.id,
          createdByUserId: input.userId ?? null
        }
      });
    }

    await writeLedgerAudit(tx, {
      businessId: input.businessId,
      userId: input.userId,
      entityType: "BankImportBatch",
      entityId: batch.id,
      action: "IMPORT",
      after: {
        fileName: input.fileName,
        format: parsed.format,
        lines: parsed.lines.length,
        added: fresh.length,
        duplicates: parsed.lines.length - fresh.length,
        skipped: parsed.skipped.length
      }
    });

    return batch.id;
  });

  return {
    batchId,
    format: parsed.format,
    bankName: parsed.bankName,
    found: parsed.lines.length,
    added: fresh.length,
    duplicates: parsed.lines.length - fresh.length,
    skipped: parsed.skipped.slice(0, 50),
    periodStart: periodStart ? iso(periodStart) : null,
    periodEnd: periodEnd ? iso(periodEnd) : null,
    closingBalance: parsed.closingBalance
      ? { date: iso(parsed.closingBalance.date), amount: parsed.closingBalance.amount }
      : null
  };
};
