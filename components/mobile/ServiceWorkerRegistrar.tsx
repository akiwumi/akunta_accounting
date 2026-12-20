"use client";

import { useEffect, useRef, useState } from "react";

// Side effect: starts listening for beforeinstallprompt as early as possible.
import "@/lib/mobile/installPrompt";
import { type Locale } from "@/lib/i18n/locale";

const copy = {
  en: { ready: "A new version of Akunta is ready.", reload: "Reload", later: "Later" },
  sv: { ready: "En ny version av Akunta finns.", reload: "Ladda om", later: "Senare" }
} as const;

/**
 * Registers /sw.js in production builds and offers a reload when a new
 * version has been installed. In development it removes any worker left from
 * a production build, so hot reloading is never served stale files.
 */
export function ServiceWorkerRegistrar({ locale, version }: { locale: Locale; version: string }) {
  const t = copy[locale];
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const reloadRequested = useRef(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const container = navigator.serviceWorker;

    if (process.env.NODE_ENV !== "production") {
      void container.getRegistrations().then((registrations) => registrations.forEach((r) => void r.unregister()));
      return;
    }

    let registration: ServiceWorkerRegistration | null = null;
    let cancelled = false;

    const offerUpdate = (worker: ServiceWorker | null) => {
      // Without a controller this is the first install, not an update.
      if (worker && container.controller && !cancelled) setWaiting(worker);
    };

    const watch = (reg: ServiceWorkerRegistration) => {
      registration = reg;
      offerUpdate(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const installing = reg.installing;
        installing?.addEventListener("statechange", () => {
          if (installing.state === "installed") offerUpdate(installing);
        });
      });
    };

    const onControllerChange = () => {
      if (reloadRequested.current) window.location.reload();
    };
    container.addEventListener("controllerchange", onControllerChange);

    const register = () => {
      container
        .register(`/sw.js?v=${encodeURIComponent(version)}`, { scope: "/" })
        .then(watch)
        .catch(() => {
          /* no service worker: the app still works, just without the offline page */
        });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });

    const onVisible = () => {
      if (document.visibilityState === "visible") void registration?.update().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      window.removeEventListener("load", register);
      container.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [version]);

  if (!waiting) return null;

  const reload = () => {
    reloadRequested.current = true;
    waiting.postMessage({ type: "SKIP_WAITING" });
    // If the new worker takes over without a controllerchange event, reload anyway.
    window.setTimeout(() => window.location.reload(), 3000);
  };

  return (
    <div className="pwaUpdateToast" role="status" aria-live="polite">
      <span>{t.ready}</span>
      <div className="pwaUpdateActions">
        <button type="button" onClick={reload}>
          {t.reload}
        </button>
        <button type="button" className="tertiary" onClick={() => setWaiting(null)}>
          {t.later}
        </button>
      </div>
    </div>
  );
}
