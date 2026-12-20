"use client";

import { useCallback, useSyncExternalStore } from "react";

import { CloseIcon, ShareIcon } from "@/components/mobile/icons";
import { type Locale } from "@/lib/i18n/locale";
import {
  detectInstallPlatform,
  INSTALL_HINT_DISMISSED_KEY,
  shouldShowInstallHint,
  type InstallPlatform
} from "@/lib/mobile/installHint";
import { getInstallPrompt, isStandalone, promptInstall, subscribeInstallPrompt } from "@/lib/mobile/installPrompt";

const copy = {
  en: {
    title: "Add Akunta to your home screen",
    android: "Open it like an app and snap receipts in a tap.",
    iosBefore: "Tap",
    iosShare: "Share",
    iosAfter: "then Add to Home Screen.",
    add: "Add",
    dismiss: "Not now"
  },
  sv: {
    title: "Lägg till Akunta på hemskärmen",
    android: "Öppna den som en app och fota kvitton med ett tryck.",
    iosBefore: "Tryck på",
    iosShare: "Dela",
    iosAfter: "och sedan Lägg till på hemskärmen.",
    add: "Lägg till",
    dismiss: "Inte nu"
  }
} as const;

const DISMISS_EVENT = "akunta:install-hint-dismissed";

const readDismissed = () => {
  try {
    return window.localStorage.getItem(INSTALL_HINT_DISMISSED_KEY);
  } catch {
    return null;
  }
};

const subscribe = (onChange: () => void) => {
  const unsubscribe = subscribeInstallPrompt(onChange);
  window.addEventListener(DISMISS_EVENT, onChange);
  return () => {
    unsubscribe();
    window.removeEventListener(DISMISS_EVENT, onChange);
  };
};

type Snapshot = "hidden" | InstallPlatform;

const getSnapshot = (): Snapshot => {
  const platform = detectInstallPlatform(navigator.userAgent, navigator.maxTouchPoints);
  const show = shouldShowInstallHint({
    platform,
    standalone: isStandalone(),
    dismissedAt: readDismissed(),
    canPrompt: getInstallPrompt() !== null
  });
  return show ? platform : "hidden";
};

/** A quiet, dismissible hint on phones. Once dismissed it does not come back. */
export function InstallHint({ locale }: { locale: Locale }) {
  const t = copy[locale];
  const state = useSyncExternalStore(subscribe, getSnapshot, () => "hidden" as Snapshot);

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(INSTALL_HINT_DISMISSED_KEY, new Date().toISOString());
    } catch {
      /* private mode: the hint simply returns next visit */
    }
    window.dispatchEvent(new Event(DISMISS_EVENT));
  }, []);

  const install = useCallback(async () => {
    const accepted = await promptInstall();
    if (accepted) dismiss();
  }, [dismiss]);

  if (state === "hidden") return null;

  return (
    <aside className="installHint" aria-label={t.title}>
      <div className="installHintText">
        <p className="installHintTitle">{t.title}</p>
        {state === "ios" ? (
          <p className="note">
            {t.iosBefore}{" "}
            <span className="installHintShare">
              <ShareIcon size={16} />
              {t.iosShare}
            </span>{" "}
            {t.iosAfter}
          </p>
        ) : (
          <p className="note">{t.android}</p>
        )}
      </div>
      <div className="installHintActions">
        {state !== "ios" ? (
          <button type="button" onClick={() => void install()}>
            {t.add}
          </button>
        ) : null}
        <button type="button" className="mobileIconButton" onClick={dismiss} aria-label={t.dismiss} title={t.dismiss}>
          <CloseIcon size={20} />
        </button>
      </div>
    </aside>
  );
}
