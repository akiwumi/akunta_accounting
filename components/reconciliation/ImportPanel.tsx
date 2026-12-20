"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { sendForm } from "@/components/reconciliation/api";
import { errorMessage, reconciliationCopy } from "@/components/reconciliation/copy";
import { formatMoney } from "@/lib/data/format";
import { type Locale } from "@/lib/i18n/locale";
import type { ImportResult } from "@/lib/reconciliation/import";
import type { ImportSummaryView } from "@/lib/reconciliation/workspace";

type ImportPanelProps = {
  locale: Locale;
  canWrite: boolean;
  imports: ImportSummaryView[];
};

/** Step 1: choose the statement file and import it. */
export const ImportPanel = ({ locale, canWrite, imports }: ImportPanelProps) => {
  const copy = reconciliationCopy(locale);
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const money = (value: number) => formatMoney(value, "SEK", locale === "sv" ? "sv-SE" : "en-GB");

  const upload = async () => {
    const file = input.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    const form = new FormData();
    form.append("file", file);
    const response = await sendForm<ImportResult>("/api/imports/bank-csv", form);
    setBusy(false);
    if (!response.ok) {
      setError(errorMessage(copy, locale, response.body));
      return;
    }
    setResult(response.data);
    setFileName(null);
    if (input.current) input.current.value = "";
    router.refresh();
  };

  return (
    <article className="card stack" id="import" style={{ gap: 14, padding: 24 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h2 style={{ margin: 0 }}>{copy.importTitle}</h2>
        <p className="note" style={{ maxWidth: "76ch" }}>{copy.importHelp}</p>
      </div>

      {canWrite ? (
        <div className="row" style={{ alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <label className="button secondary" style={{ cursor: "pointer" }}>
            {copy.chooseFile}
            <input
              ref={input}
              type="file"
              accept=".csv,.txt,.tsv,.xml,.053,.xlsx,.xls,text/csv,application/xml,text/xml"
              style={{ position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden" }}
              onChange={(event) => setFileName(event.target.files?.[0]?.name ?? null)}
            />
          </label>
          {fileName ? <span className="note">{fileName}</span> : null}
          <button type="button" onClick={upload} disabled={!fileName || busy}>
            {busy ? copy.importing : copy.importButton}
          </button>
        </div>
      ) : (
        <p className="note">{copy.notAllowed}</p>
      )}
      <p className="note">{copy.importAgain}</p>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="stack" role="status" style={{ gap: 6 }}>
          <p className="success" style={{ margin: 0 }}>
            {copy.imported(result.added, result.found)}
            {result.bankName ? ` (${result.bankName})` : ""}
          </p>
          {result.duplicates > 0 ? <p className="note" style={{ margin: 0 }}>{copy.duplicates(result.duplicates)}</p> : null}
          {result.closingBalance ? (
            <p className="note" style={{ margin: 0 }}>
              {copy.closingFromFile(money(result.closingBalance.amount), result.closingBalance.date)}
            </p>
          ) : null}
          {result.skipped.length > 0 ? (
            <details>
              <summary className="note">{copy.skipped(result.skipped.length)}</summary>
              <ul className="note" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {result.skipped.map((row) => (
                  <li key={row.rowNumber}>{copy.skippedRow(row.rowNumber, row.reason)}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}

      {imports.length > 0 ? (
        <details>
          <summary className="note">{copy.recentImports}</summary>
          <ul className="note" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {imports.map((batch) => (
              <li key={batch.id}>
                {batch.createdAt.slice(0, 10)} · {copy.importLine(batch.fileName, batch.added, batch.duplicates)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </article>
  );
};
