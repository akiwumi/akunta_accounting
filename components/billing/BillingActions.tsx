"use client";

import { useState } from "react";

import { billingCopy } from "@/lib/billing/messages";
import type { BillingState } from "@/lib/billing/plans";
import type { Locale } from "@/lib/i18n/locale";

type Props = {
  locale: Locale;
  state: BillingState;
  hasStripeSubscription: boolean;
  hasCustomer: boolean;
  interval: "month" | "year" | null;
  cancelAtPeriodEnd: boolean;
  stripeConfigured: boolean;
  canCheckout: { month: boolean; year: boolean };
  /** Price lines already formatted by the page, e.g. "125 kr per month excl. moms". */
  prices: { month: string; year: string };
};

type Request =
  | { path: "/api/billing/checkout"; body: { interval: "month" | "year" } }
  | { path: "/api/billing/portal"; body: { action: "manage" | "payment_method" | "cancel" | "switch"; interval?: "month" | "year" } }
  | { path: "/api/billing/resume"; body: Record<string, never> };

export function BillingActions(props: Props) {
  const copy = billingCopy(props.locale);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (key: string, request: Request) => {
    setBusy(key);
    setError(null);
    try {
      const response = await fetch(request.path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.body)
      });
      const data = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!response.ok) {
        setError(data.error ?? copy.errors.generic);
        setBusy(null);
        return;
      }
      if (data.url) {
        window.location.assign(data.url);
        return;
      }
      window.location.reload();
    } catch {
      setError(copy.errors.generic);
      setBusy(null);
    }
  };

  const disabled = !props.stripeConfigured || busy !== null;
  const label = (key: string, text: string) => (busy === key ? copy.working : text);
  const live = props.hasStripeSubscription && ["trial", "active", "past_due", "cancelling"].includes(props.state);

  if (!live) {
    return (
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
          <button
            type="button"
            className="button"
            disabled={disabled || !props.canCheckout.month}
            onClick={() => run("month", { path: "/api/billing/checkout", body: { interval: "month" } })}
          >
            {label("month", copy.subscribeMonthly)}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={disabled || !props.canCheckout.year}
            onClick={() => run("year", { path: "/api/billing/checkout", body: { interval: "year" } })}
          >
            {label("year", copy.subscribeAnnual)}
          </button>
          {props.hasCustomer ? (
            <button
              type="button"
              className="button tertiary"
              disabled={disabled}
              onClick={() => run("manage", { path: "/api/billing/portal", body: { action: "manage" } })}
            >
              {label("manage", copy.manage)}
            </button>
          ) : null}
        </div>
        <p className="note" style={{ margin: 0 }}>
          {props.prices.month}. {props.prices.year}, {copy.annualSaving.toLowerCase()}.
        </p>
        {error ? <p role="alert" style={{ margin: 0, color: "var(--danger)" }}>{error}</p> : null}
      </div>
    );
  }

  const switchTo = props.interval === "year" ? "month" : "year";

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
        <button
          type="button"
          className="button secondary"
          disabled={disabled}
          onClick={() => run("card", { path: "/api/billing/portal", body: { action: "payment_method" } })}
        >
          {label("card", copy.updateCard)}
        </button>
        {!props.cancelAtPeriodEnd ? (
          <button
            type="button"
            className="button secondary"
            disabled={disabled || !props.canCheckout[switchTo]}
            onClick={() => run("switch", { path: "/api/billing/portal", body: { action: "switch", interval: switchTo } })}
          >
            {label("switch", switchTo === "year" ? copy.switchToAnnual : copy.switchToMonthly)}
          </button>
        ) : null}
        <button
          type="button"
          className="button tertiary"
          disabled={disabled}
          onClick={() => run("manage", { path: "/api/billing/portal", body: { action: "manage" } })}
        >
          {label("manage", copy.manage)}
        </button>
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 12, alignItems: "center" }}>
        {props.cancelAtPeriodEnd ? (
          <button
            type="button"
            className="button"
            disabled={disabled}
            onClick={() => run("resume", { path: "/api/billing/resume", body: {} })}
          >
            {label("resume", copy.resume)}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="button secondary"
              disabled={disabled}
              onClick={() => run("cancel", { path: "/api/billing/portal", body: { action: "cancel" } })}
            >
              {label("cancel", copy.cancel)}
            </button>
            <span className="note">{copy.cancelHelp}</span>
          </>
        )}
      </div>
      {error ? <p role="alert" style={{ margin: 0, color: "var(--danger)" }}>{error}</p> : null}
    </div>
  );
}
