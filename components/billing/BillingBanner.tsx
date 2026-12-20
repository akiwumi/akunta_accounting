"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { billingCopy } from "@/lib/billing/messages";
import type { BillingBannerKind } from "@/lib/billing/plans";
import type { Locale } from "@/lib/i18n/locale";

type Status = { banner: BillingBannerKind | null; isOwner: boolean; trialDaysLeft: number | null };

const STORAGE_KEY = "akunta.billingBanner.dismissed";

// Dismissing hides the banner for the rest of the day. It comes back
// tomorrow, or straight away if the situation changes.
const dismissKey = (kind: BillingBannerKind) => `${kind}:${new Date().toISOString().slice(0, 10)}`;

const readDismissed = () => {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
};

/**
 * A quiet line above the page when the subscription needs attention: a
 * failed payment, an ended subscription or a trial about to end. It never
 * blocks anything. Reading and exporting the books always works.
 *
 * Mount it once in the app shell. It asks /api/billing/subscription itself
 * and shows nothing while loading, on error, or when all is well.
 */
export function BillingBanner({ locale }: { locale: Locale }) {
  const copy = billingCopy(locale).banner;
  const pathname = usePathname();
  const [status, setStatus] = useState<Status | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/billing/subscription", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: Status | null) => {
        if (cancelled || !data) return;
        setDismissed(readDismissed());
        setStatus({ banner: data.banner, isOwner: data.isOwner, trialDaysLeft: data.trialDaysLeft });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const kind = status?.banner ?? null;
  if (!kind || dismissed === dismissKey(kind)) return null;
  // The billing page says all of this in full already.
  if (pathname === "/billing") return null;

  const message = kind === "trial_ending" ? copy.trial_ending(status?.trialDaysLeft ?? 0) : copy[kind];

  const dismiss = () => {
    const key = dismissKey(kind);
    try {
      window.localStorage.setItem(STORAGE_KEY, key);
    } catch {
      // Private windows: the banner just hides until the next page load.
    }
    setDismissed(key);
  };

  return (
    <div
      role="status"
      className="row"
      style={{
        gap: 16,
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "10px 24px",
        borderBottom: "1px solid var(--outline-variant)",
        color: kind === "past_due" ? "var(--warn)" : "var(--text)"
      }}
    >
      <p style={{ margin: 0 }}>
        {message}{" "}
        {status?.isOwner ? (
          <Link className="textLink" href="/billing">
            {copy.ownerAction}
          </Link>
        ) : (
          <span className="note">{copy.askOwner}</span>
        )}
      </p>
      <button type="button" className="button tertiary" onClick={dismiss}>
        {copy.dismiss}
      </button>
    </div>
  );
}
