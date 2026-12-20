"use client";

import Link from "next/link";
import { useState } from "react";

import { sendJson } from "@/components/reconciliation/api";
import { BookingForm, type BookingRequest, type CounterAccount } from "@/components/reconciliation/BookingForm";
import { errorMessage, reconciliationCopy } from "@/components/reconciliation/copy";
import { formatMoney } from "@/lib/data/format";
import { type Locale } from "@/lib/i18n/locale";
import type { SuggestionView, WorkspaceLine } from "@/lib/reconciliation/workspace";

type LineCardProps = {
  locale: Locale;
  line: WorkspaceLine;
  canWrite: boolean;
  accounts: CounterAccount[];
  vatRegistered: boolean;
  /** Called after a change, so the page reloads its data. */
  onChanged: () => void;
};

const badgeClass = (confidence: SuggestionView["confidence"]) =>
  confidence === "high" ? "badge good" : confidence === "medium" ? "badge" : "badge warn";

export const LineCard = ({ locale, line, canWrite, accounts, vatRegistered, onChanged }: LineCardProps) => {
  const copy = reconciliationCopy(locale);
  const money = (value: number) => formatMoney(value, line.currency, locale === "sv" ? "sv-SE" : "en-GB");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAlternatives, setShowAlternatives] = useState(false);
  const [showBooking, setShowBooking] = useState(line.suggestions.length === 0);
  const incoming = line.amount > 0;

  const run = async (url: string, body: unknown) => {
    setBusy(true);
    setError(null);
    const response = await sendJson(url, body);
    setBusy(false);
    if (!response.ok) {
      setError(errorMessage(copy, locale, response.body));
      return;
    }
    onChanged();
  };

  const accept = (suggestion: SuggestionView) => {
    if (suggestion.kind === "transaction") {
      return run("/api/reconciliation/match", { action: "transaction", lineId: line.id, transactionId: suggestion.candidateId });
    }
    if (suggestion.kind === "invoice") {
      return run("/api/reconciliation/match", { action: "invoice", lineId: line.id, invoiceId: suggestion.candidateId });
    }
    return run("/api/reconciliation/match", { action: "receipt", lineId: line.id, receiptId: suggestion.candidateId });
  };

  const book = (request: BookingRequest) => run("/api/reconciliation/book", { lineId: line.id, ...request });
  const ignore = (reason: string) => run("/api/reconciliation/match", { action: "ignore", lineId: line.id, reason });
  const reopen = () => {
    if (line.matchKind === "BOOKED" && !window.confirm(copy.undoBookedConfirm)) return;
    void run("/api/reconciliation/match", { action: "reopen", lineId: line.id });
  };

  const suggestionText = (suggestion: SuggestionView) => {
    if (suggestion.kind === "transaction") return copy.suggestionTransaction(suggestion.detail ?? "", suggestion.title);
    if (suggestion.kind === "invoice") return copy.suggestionInvoice(suggestion.detail ?? "", suggestion.title);
    return copy.suggestionReceipt(suggestion.title);
  };
  const acceptLabel = (suggestion: SuggestionView) =>
    suggestion.kind === "transaction" ? copy.acceptTransaction : suggestion.kind === "invoice" ? copy.acceptInvoice : copy.acceptReceipt;

  const renderSuggestion = (suggestion: SuggestionView, primary: boolean) => (
    <div
      key={`${suggestion.kind}:${suggestion.candidateId}`}
      className="stack"
      style={{
        gap: 6,
        padding: 12,
        borderRadius: 12,
        background: primary ? "var(--surface-container-low)" : "transparent",
        border: primary ? "none" : "1px solid var(--outline-variant)"
      }}
    >
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span className={badgeClass(suggestion.confidence)}>{copy.confidence[suggestion.confidence]}</span>
        <span style={{ fontWeight: 600 }}>{suggestionText(suggestion)}</span>
      </div>
      <span className="note">
        {[suggestion.date, money(suggestion.amount), suggestion.reasons.map((reason) => copy.reasons[reason]).filter(Boolean).join(", ")]
          .filter(Boolean)
          .join(" · ")}
      </span>
      {suggestion.leavesToPay !== undefined ? <span className="note">{copy.leavesToPay(money(suggestion.leavesToPay))}</span> : null}
      <div className="row" style={{ gap: 8, alignItems: "center" }}>
        {canWrite ? (
          <button type="button" className={primary ? undefined : "secondary"} disabled={busy} onClick={() => void accept(suggestion)}>
            {acceptLabel(suggestion)}
          </button>
        ) : null}
        {suggestion.href ? (
          <Link className="textLink" href={suggestion.href} target="_blank">
            {copy.open}
          </Link>
        ) : null}
      </div>
    </div>
  );

  const doneText = () => {
    const ver = line.settledBy?.verificationNumber ? String(line.settledBy.verificationNumber) : "";
    if (line.status === "IGNORED") return copy.doneIgnored(line.ignoreReason ?? "");
    if (line.matchKind === "INVOICE") return copy.doneInvoice(ver);
    if (line.matchKind === "RECEIPT") return copy.doneReceipt(ver);
    if (line.matchKind === "BOOKED") return copy.doneBooked(ver);
    return copy.doneMatched(ver);
  };

  const done = line.status !== "UNMATCHED";
  const [primary, ...alternatives] = line.suggestions;

  return (
    <li className="card stack" style={{ gap: 12, padding: 18, listStyle: "none" }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 16, alignItems: "flex-start" }}>
        <div className="stack" style={{ gap: 2, minWidth: 0 }}>
          <span className="note" style={{ fontVariantNumeric: "tabular-nums" }}>{line.date}</span>
          <span style={{ fontWeight: 620, overflowWrap: "anywhere" }}>{line.description}</span>
          {line.counterparty && !line.description.includes(line.counterparty) ? <span className="note">{line.counterparty}</span> : null}
          {line.reference ? (
            <span className="note">
              {copy.reference}: {line.reference}
            </span>
          ) : null}
        </div>
        <div className="stack" style={{ gap: 2, alignItems: "flex-end", flexShrink: 0 }}>
          <span className="note">{incoming ? copy.moneyIn : copy.moneyOut}</span>
          <span
            style={{
              fontWeight: 680,
              fontSize: "1.05rem",
              fontVariantNumeric: "tabular-nums",
              color: incoming ? "var(--good)" : "var(--text)",
              whiteSpace: "nowrap"
            }}
          >
            {money(line.amount)}
          </span>
        </div>
      </div>

      {done ? (
        <div className="row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span className={line.status === "IGNORED" ? "badge warn" : "badge good"}>{doneText()}</span>
          {line.settledBy?.transactionId ? (
            <Link className="textLink" href={`/review/transactions/${line.settledBy.transactionId}`}>
              {copy.open}
            </Link>
          ) : null}
          {canWrite && line.matchKind !== "INVOICE" && line.matchKind !== "RECEIPT" ? (
            <button type="button" className="tertiary" disabled={busy} onClick={reopen}>
              {copy.undo}
            </button>
          ) : null}
          {line.matchKind === "INVOICE" || line.matchKind === "RECEIPT" ? <span className="note">{copy.undoPaymentHint}</span> : null}
        </div>
      ) : (
        <>
          {primary ? (
            <div className="stack" style={{ gap: 8 }}>
              <span className="label">{copy.suggested}</span>
              {renderSuggestion(primary, true)}
              {alternatives.length > 0 ? (
                showAlternatives ? (
                  alternatives.map((suggestion) => renderSuggestion(suggestion, false))
                ) : (
                  <button type="button" className="tertiary" style={{ alignSelf: "flex-start" }} onClick={() => setShowAlternatives(true)}>
                    {copy.otherMatches(alternatives.length)}
                  </button>
                )
              ) : null}
            </div>
          ) : null}

          {canWrite ? (
            showBooking ? (
              <div className="stack" style={{ gap: 8, paddingTop: primary ? 4 : 0 }}>
                <span className="label">{primary ? copy.bookTitleWithSuggestion : copy.bookTitle}</span>
                <BookingForm
                  locale={locale}
                  line={line}
                  suggestion={line.booking}
                  accounts={accounts}
                  vatRegistered={vatRegistered}
                  busy={busy}
                  onBook={(request) => void book(request)}
                  onIgnore={(reason) => void ignore(reason)}
                />
              </div>
            ) : (
              <button type="button" className="tertiary" style={{ alignSelf: "flex-start" }} onClick={() => setShowBooking(true)}>
                {copy.bookTitleWithSuggestion}
              </button>
            )
          ) : null}
        </>
      )}

      {error ? (
        <p className="error" role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      ) : null}
    </li>
  );
};
