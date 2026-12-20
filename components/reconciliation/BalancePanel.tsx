"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { sendJson } from "@/components/reconciliation/api";
import { errorMessage, reconciliationCopy } from "@/components/reconciliation/copy";
import { formatMoney } from "@/lib/data/format";
import { type Locale } from "@/lib/i18n/locale";
import type { BalanceCheck } from "@/lib/reconciliation/workspace";

type BalancePanelProps = {
  locale: Locale;
  canWrite: boolean;
  balance: BalanceCheck | null;
  today: string;
};

/** "1 234,50", "-1234.5" and "1.234,50" all read as numbers. */
const parseTyped = (raw: string): number | null => {
  const compact = raw.replace(/[\s ]/g, "").replace(/kr$/i, "").replace(/[−]/g, "-");
  if (compact === "" || compact === "-") return null;
  const normalized = compact.includes(",") ? compact.replace(/\./g, "").replace(",", ".") : compact;
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Number(normalized);
};

const Row = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className="row" style={{ justifyContent: "space-between", gap: 16, fontWeight: strong ? 640 : undefined }}>
    <span>{label}</span>
    <span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{value}</span>
  </div>
);

/** Step 3: bank per statement against account 1930, and what explains the difference. */
export const BalancePanel = ({ locale, canWrite, balance, today }: BalancePanelProps) => {
  const copy = reconciliationCopy(locale);
  const router = useRouter();
  const money = (value: number) => formatMoney(value, "SEK", locale === "sv" ? "sv-SE" : "en-GB");
  const [date, setDate] = useState(balance?.date ?? today);
  const [amount, setAmount] = useState(balance ? String(balance.statementBalance).replace(".", locale === "sv" ? "," : ".") : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = parseTyped(amount);

  const save = async () => {
    if (typed === null) return;
    setBusy(true);
    setError(null);
    const response = await sendJson("/api/reconciliation/balance", { date, closingBalance: typed });
    setBusy(false);
    if (!response.ok) {
      setError(errorMessage(copy, locale, response.body));
      return;
    }
    router.refresh();
  };

  const agrees = balance !== null && Math.abs(balance.difference) < 0.005;

  return (
    <article className="card stack" id="balance" style={{ gap: 14, padding: 24 }}>
      <div className="stack" style={{ gap: 4 }}>
        <h2 style={{ margin: 0 }}>{copy.balanceTitle}</h2>
        <p className="note" style={{ maxWidth: "76ch" }}>{copy.balanceHelp}</p>
      </div>

      {canWrite ? (
        <form
          className="row"
          style={{ gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label className="stack" style={{ gap: 4 }}>
            <span className="label">{copy.balanceDate}</span>
            <input type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} required />
          </label>
          <label className="stack" style={{ gap: 4 }}>
            <span className="label">{copy.balanceAmount}</span>
            <input
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              aria-invalid={amount !== "" && typed === null}
              style={{ width: 180 }}
            />
          </label>
          <button type="submit" disabled={busy || typed === null || !date}>
            {copy.balanceSave}
          </button>
        </form>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      {balance ? (
        <div className="stack" style={{ gap: 8, maxWidth: 560 }}>
          <Row
            label={`${copy.bankPerStatement(balance.date)}${balance.source === "FILE" ? ` (${copy.balanceFromFile})` : ""}`}
            value={money(balance.statementBalance)}
          />
          <Row label={copy.books} value={money(balance.booksBalance)} />
          <Row label={copy.difference} value={money(balance.difference)} strong />

          {agrees ? (
            <p className="success" role="status" style={{ margin: "6px 0 0" }}>
              {copy.agrees(balance.date)}
            </p>
          ) : (
            <div className="stack" style={{ gap: 6, marginTop: 6 }}>
              <span className="label">{copy.explainedBy}</span>
              {balance.unmatched.count > 0 ? (
                <Row label={copy.unmatchedLines(balance.unmatched.count)} value={money(balance.unmatched.sum)} />
              ) : null}
              {balance.ignored.count > 0 ? (
                <Row label={copy.ignoredLines(balance.ignored.count)} value={money(balance.ignored.sum)} />
              ) : null}
              {balance.booksWithoutLine.count > 0 ? (
                <>
                  <Row label={copy.booksWithoutLine(balance.booksWithoutLine.count)} value={money(-balance.booksWithoutLine.sum)} />
                  <details>
                    <summary className="note">{copy.showEntries}</summary>
                    <ul className="note" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                      {balance.booksWithoutLine.items.map((item) => (
                        <li key={item.id}>
                          <Link className="textLink" href={`/review/transactions/${item.id}`}>
                            {item.verificationNumber}
                          </Link>{" "}
                          {item.date} · {item.description} · {money(item.amount)}
                        </li>
                      ))}
                    </ul>
                  </details>
                </>
              ) : null}
              {Math.abs(balance.unexplained) >= 0.005 ? (
                <div className="stack" style={{ gap: 4, padding: 12, borderRadius: 12, background: "var(--warn-soft)" }}>
                  <Row label={copy.unexplained} value={money(balance.unexplained)} strong />
                  <p className="note" style={{ margin: 0 }}>{copy.unexplainedHelp}</p>
                </div>
              ) : null}
            </div>
          )}
        </div>
      ) : (
        <p className="note">{copy.noBalance}</p>
      )}
    </article>
  );
};
