import type { Metadata } from "next";

import { getRequestLocale } from "@/lib/i18n/locale";

import { OfflineRetry } from "./OfflineRetry";

export const metadata: Metadata = {
  title: "Offline | Akunta",
  robots: { index: false, follow: false }
};

const copy = {
  en: {
    title: "You are offline",
    body: "Akunta needs a connection to show your books. Nothing from your accounts is stored on this device.",
    receipts:
      "Receipts you snap while offline wait on this phone and upload by themselves once you are back online.",
    retry: "Try again"
  },
  sv: {
    title: "Du är offline",
    body: "Akunta behöver en anslutning för att visa din bokföring. Ingenting från dina konton sparas på den här enheten.",
    receipts: "Kvitton du fotar offline väntar på telefonen och laddas upp av sig själva när du är online igen.",
    retry: "Försök igen"
  }
} as const;

/**
 * Public and identical for everyone: the service worker fetches it without
 * cookies and serves it when a page cannot load. It must hold no account data.
 */
export default async function OfflinePage() {
  const locale = await getRequestLocale();
  const t = copy[locale];

  return (
    <section className="offlinePage">
      {/* A plain <img>: /_next/image is not cached, /icons/ is. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="Akunta" width={72} height={72} className="offlineLogo" />
      <h1 className="offlineTitle">{t.title}</h1>
      <p className="offlineBody">{t.body}</p>
      <p className="note">{t.receipts}</p>
      <OfflineRetry label={t.retry} />
    </section>
  );
}
