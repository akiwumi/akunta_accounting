"use client";

import Link from "next/link";
import { useState } from "react";

import { type Locale } from "@/lib/i18n/locale";

type Props = {
  locale: Locale;
  entry: { id: string; status: string; transactionId: string | null };
  canWrite: boolean;
  onChanged: () => void;
  onEdit?: () => void;
};

/** The buttons that move one salary along: approve, pay and book, cancel, payslip. */
export const SalaryEntryActions = ({ locale, entry, canWrite, onChanged, onEdit }: Props) => {
  const sv = locale === "sv";
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = async (key: string, url: string, init: RequestInit) => {
    setBusy(key);
    setError(null);
    try {
      const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? (sv ? "Det gick inte." : "That did not work."));
      onChanged();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : String(actionError));
    } finally {
      setBusy(null);
    }
  };

  const cancelPaid = () => {
    const reason = window.prompt(
      sv
        ? "Varför ska lönen makuleras? Verifikationen ligger kvar och en rättelse bokförs."
        : "Why should the salary be cancelled? The verification stays and a correction is booked."
    );
    if (reason && reason.trim().length >= 3) {
      void call("void", `/api/salaries/salary/${entry.id}/void`, { method: "POST", body: JSON.stringify({ reason: reason.trim() }) });
    }
  };

  return (
    <div className="stack" style={{ gap: 4 }}>
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {canWrite && entry.status === "DRAFT" ? (
          <>
            {onEdit ? (
              <button type="button" className="button tertiary" onClick={onEdit}>
                {sv ? "Ändra" : "Edit"}
              </button>
            ) : null}
            <button type="button" className="button secondary" disabled={busy !== null} onClick={() => call("approve", `/api/salaries/salary/${entry.id}/approve`, { method: "POST" })}>
              {busy === "approve" ? "..." : sv ? "Godkänn" : "Approve"}
            </button>
            <button
              type="button"
              className="button tertiary"
              disabled={busy !== null}
              onClick={() => {
                if (window.confirm(sv ? "Ta bort utkastet?" : "Delete the draft?")) void call("delete", `/api/salaries/salary/${entry.id}`, { method: "DELETE" });
              }}
            >
              {sv ? "Ta bort" : "Delete"}
            </button>
          </>
        ) : null}
        {canWrite && entry.status === "APPROVED" ? (
          <>
            <button type="button" className="button secondary" disabled={busy !== null} onClick={() => call("pay", `/api/salaries/salary/${entry.id}/pay`, { method: "POST", body: "{}" })}>
              {busy === "pay" ? "..." : sv ? "Betald, bokför" : "Paid, book it"}
            </button>
            <button type="button" className="button tertiary" disabled={busy !== null} onClick={() => call("reopen", `/api/salaries/salary/${entry.id}/approve`, { method: "DELETE" })}>
              {sv ? "Ångra godkännande" : "Undo approval"}
            </button>
          </>
        ) : null}
        {entry.status === "PAID" ? <span className="badge good">{sv ? "Betald" : "Paid"}</span> : null}
        <Link className="button tertiary" href={`/salaries/payslips/${entry.id}`}>
          {sv ? "Lönebesked" : "Payslip"}
        </Link>
        {entry.status === "PAID" && entry.transactionId ? (
          <Link className="textLink" href={`/review/transactions/${entry.transactionId}`}>
            {sv ? "Verifikation" : "Verification"}
          </Link>
        ) : null}
        {canWrite && entry.status === "PAID" ? (
          <button type="button" className="button tertiary" disabled={busy !== null} onClick={cancelPaid}>
            {sv ? "Makulera" : "Cancel"}
          </button>
        ) : null}
      </div>
      {error ? <p className="error" role="alert">{error}</p> : null}
    </div>
  );
};
