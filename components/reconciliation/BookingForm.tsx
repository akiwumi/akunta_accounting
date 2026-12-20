"use client";

import { useState } from "react";

import { reconciliationCopy } from "@/components/reconciliation/copy";
import { type Locale } from "@/lib/i18n/locale";
import { BOOKING_CHOICES, PURCHASE_ACCOUNTS, type ChoiceId } from "@/lib/reconciliation/choices";
import { counterpartyKey } from "@/lib/reconciliation/text";
import type { BookingSuggestion, WorkspaceLine } from "@/lib/reconciliation/workspace";

export type CounterAccount = { code: string; name: string; type: string };

export type BookingRequest = {
  choice: ChoiceId;
  accountCode: string | null;
  vatRate: number;
  description: string;
  remember: boolean;
};

type BookingFormProps = {
  locale: Locale;
  line: WorkspaceLine;
  suggestion: BookingSuggestion | null;
  accounts: CounterAccount[];
  vatRegistered: boolean;
  busy: boolean;
  onBook: (request: BookingRequest) => void;
  onIgnore: (reason: string) => void;
};

const percent = (rate: number) => `${Math.round(rate * 100)} %`;

/** The plain-language choices for a line that matches nothing, and "skip" with a reason. */
export const BookingForm = ({ locale, line, suggestion, accounts, vatRegistered, busy, onBook, onIgnore }: BookingFormProps) => {
  const copy = reconciliationCopy(locale);
  const flow = line.amount > 0 ? "IN" : "OUT";
  const choices = BOOKING_CHOICES.filter((choice) => choice.flow === flow);
  const initial = choices.find((choice) => choice.id === suggestion?.choice) ?? choices[0];

  const [choiceId, setChoiceId] = useState<ChoiceId>(initial.id);
  const choice = choices.find((c) => c.id === choiceId) ?? initial;
  const [purchaseAccount, setPurchaseAccount] = useState(
    suggestion?.choice === "purchase" && suggestion.accountCode ? suggestion.accountCode : PURCHASE_ACCOUNTS[0].code
  );
  const [otherAccount, setOtherAccount] = useState(
    suggestion && (suggestion.choice === "other_in" || suggestion.choice === "other_out") ? suggestion.accountCode ?? "" : ""
  );
  const [vatByChoice, setVatByChoice] = useState<Record<string, number>>(
    suggestion ? { [suggestion.choice]: suggestion.vatRate } : {}
  );
  const [description, setDescription] = useState(line.counterparty ?? line.description);
  const payee = counterpartyKey(line.description, line.counterparty);
  const [remember, setRemember] = useState(payee !== "");
  const [ignoring, setIgnoring] = useState(false);
  const [ignoreChoice, setIgnoreChoice] = useState(0);
  const [ignoreText, setIgnoreText] = useState("");

  const vatRate = vatRegistered ? (vatByChoice[choice.id] ?? choice.defaultVatRate) : 0;
  const showVat = vatRegistered && choice.vatRates.length > 1;
  const otherType = accounts.find((account) => account.code === otherAccount)?.type;
  const otherIsResult = (flow === "OUT" && otherType === "EXPENSE") || (flow === "IN" && otherType === "INCOME");
  const vatBlocked = choice.mechanism === "any" && vatRate > 0 && otherAccount !== "" && !otherIsResult;
  const missingAccount = choice.mechanism === "any" && otherAccount === "";

  const accountCode =
    choice.id === "purchase" ? purchaseAccount : choice.mechanism === "any" ? otherAccount || null : choice.accountCode;
  const purchaseLabel = (code: string) => PURCHASE_ACCOUNTS.find((a) => a.code === code)?.label[locale] ?? code;
  const otherReason = ignoreChoice === copy.ignoreReasons.length - 1;
  const ignoreReason = otherReason ? ignoreText.trim() : copy.ignoreReasons[ignoreChoice];

  if (ignoring) {
    return (
      <fieldset className="stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
        <legend className="label" style={{ marginBottom: 6 }}>{copy.ignoreTitle}</legend>
        {copy.ignoreReasons.map((reason, index) => (
          <label key={reason} className="row" style={{ gap: 8, alignItems: "center" }}>
            <input type="radio" name={`ignore-${line.id}`} checked={ignoreChoice === index} onChange={() => setIgnoreChoice(index)} />
            <span>{reason}</span>
          </label>
        ))}
        {otherReason ? (
          <input
            aria-label={copy.ignoreOther}
            placeholder={copy.ignoreOther}
            value={ignoreText}
            maxLength={300}
            onChange={(event) => setIgnoreText(event.target.value)}
          />
        ) : null}
        <div className="row" style={{ gap: 8 }}>
          <button type="button" disabled={busy || ignoreReason.length < 3} onClick={() => onIgnore(ignoreReason)}>
            {copy.ignoreConfirm}
          </button>
          <button type="button" className="tertiary" onClick={() => setIgnoring(false)}>
            {copy.cancel}
          </button>
        </div>
      </fieldset>
    );
  }

  return (
    <form
      className="stack"
      style={{ gap: 12 }}
      onSubmit={(event) => {
        event.preventDefault();
        onBook({ choice: choice.id, accountCode, vatRate, description, remember });
      }}
    >
      {suggestion?.source === "rule" && suggestion.pattern ? (
        <p className="note" style={{ margin: 0 }}>{copy.ruleHint(suggestion.pattern, suggestion.timesUsed ?? 1)}</p>
      ) : suggestion?.source === "guess" ? (
        <p className="note" style={{ margin: 0 }}>{copy.guessHint}</p>
      ) : null}

      <fieldset className="stack" style={{ gap: 6, border: 0, padding: 0, margin: 0 }}>
        {choices.map((option) => (
          <label key={option.id} className="row" style={{ gap: 10, alignItems: "flex-start" }}>
            <input
              type="radio"
              name={`choice-${line.id}`}
              checked={option.id === choice.id}
              onChange={() => setChoiceId(option.id)}
              style={{ marginTop: 4 }}
            />
            <span className="stack" style={{ gap: 0 }}>
              <span style={{ fontWeight: 600 }}>{option.label[locale]}</span>
              <span className="note">{option.help[locale]}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
        {choice.id === "purchase" ? (
          <label className="stack" style={{ gap: 4 }}>
            <span className="label">{copy.account}</span>
            <select value={purchaseAccount} onChange={(event) => setPurchaseAccount(event.target.value)}>
              {!PURCHASE_ACCOUNTS.some((a) => a.code === purchaseAccount) ? (
                <option value={purchaseAccount}>{`${purchaseAccount} ${accounts.find((a) => a.code === purchaseAccount)?.name ?? ""}`}</option>
              ) : null}
              {PURCHASE_ACCOUNTS.map((account) => (
                <option key={account.code} value={account.code}>
                  {purchaseLabel(account.code)} ({account.code})
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {choice.mechanism === "any" ? (
          <label className="stack" style={{ gap: 4 }}>
            <span className="label">{copy.anyAccount}</span>
            <select value={otherAccount} onChange={(event) => setOtherAccount(event.target.value)} required>
              <option value="">...</option>
              {accounts.map((account) => (
                <option key={account.code} value={account.code}>
                  {account.code} {account.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {showVat ? (
          <label className="stack" style={{ gap: 4 }}>
            <span className="label">{copy.vat}</span>
            <select
              value={String(vatRate)}
              onChange={(event) => setVatByChoice((current) => ({ ...current, [choice.id]: Number(event.target.value) }))}
            >
              {choice.vatRates.map((rate) => (
                <option key={rate} value={String(rate)}>
                  {rate === 0 ? copy.vatNone : percent(rate)}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="stack" style={{ gap: 4, flex: "1 1 220px" }}>
          <span className="label">{copy.description}</span>
          <input value={description} maxLength={200} onChange={(event) => setDescription(event.target.value)} />
        </label>
      </div>

      {vatBlocked ? (
        <p className="error" role="alert" style={{ margin: 0 }}>
          {copy.vatOnlyOnResult}
        </p>
      ) : null}

      {payee ? (
        <label className="row" style={{ gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          <span className="note">{copy.remember(payee)}</span>
        </label>
      ) : null}

      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="submit" disabled={busy || vatBlocked || missingAccount || description.trim() === ""}>
          {busy ? copy.booking : copy.book}
        </button>
        <button type="button" className="secondary" onClick={() => setIgnoring(true)} disabled={busy}>
          {copy.ignore}
        </button>
      </div>
    </form>
  );
};
