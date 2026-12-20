"use client";

import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState } from "react";

import { CloseIcon, UploadIcon } from "@/components/mobile/icons";
import { useOnline } from "@/components/mobile/useOnline";
import type { ReceiptQueue } from "@/components/mobile/useReceiptQueue";
import { type Locale } from "@/lib/i18n/locale";
import { formatBytes } from "@/lib/mobile/imageSizing";

const copy = {
  en: {
    waiting: (n: number) => (n === 1 ? "1 receipt waiting to upload" : `${n} receipts waiting to upload`),
    failed: (n: number) => (n === 1 ? "1 receipt could not upload" : `${n} receipts could not upload`),
    signIn: "Sign in again to upload your saved receipts",
    uploading: "Uploading saved receipts",
    uploaded: (n: number) => (n === 1 ? "1 saved receipt uploaded" : `${n} saved receipts uploaded`),
    title: "Upload queue",
    intro: "These photos are kept on this phone only until they reach Akunta.",
    offline: "You are offline. Uploads start by themselves when the connection is back.",
    statusWaiting: "Waiting to upload",
    statusOffline: "Waiting for a connection",
    statusFailed: "Could not upload",
    taken: "Taken",
    retry: "Try again",
    remove: "Remove",
    removeConfirm: "Remove this photo from the phone? It has not been uploaded to Akunta.",
    uploadNow: "Upload now",
    close: "Close",
    dismiss: "Hide message"
  },
  sv: {
    waiting: (n: number) => (n === 1 ? "1 kvitto väntar på uppladdning" : `${n} kvitton väntar på uppladdning`),
    failed: (n: number) => (n === 1 ? "1 kvitto kunde inte laddas upp" : `${n} kvitton kunde inte laddas upp`),
    signIn: "Logga in igen för att ladda upp sparade kvitton",
    uploading: "Laddar upp sparade kvitton",
    uploaded: (n: number) => (n === 1 ? "1 sparat kvitto uppladdat" : `${n} sparade kvitton uppladdade`),
    title: "Uppladdningskö",
    intro: "Fotona finns bara kvar på telefonen tills de har kommit fram till Akunta.",
    offline: "Du är offline. Uppladdningen börjar av sig själv när anslutningen är tillbaka.",
    statusWaiting: "Väntar på uppladdning",
    statusOffline: "Väntar på anslutning",
    statusFailed: "Kunde inte laddas upp",
    taken: "Taget",
    retry: "Försök igen",
    remove: "Ta bort",
    removeConfirm: "Ta bort fotot från telefonen? Det har inte laddats upp till Akunta.",
    uploadNow: "Ladda upp nu",
    close: "Stäng",
    dismiss: "Dölj meddelandet"
  }
} as const;

/**
 * A small pill above the tab bar while photos wait on the phone, and a sheet
 * that lists them. Shows nothing when the queue is empty.
 */
export function ReceiptQueueIndicator({ locale, queue }: { locale: Locale; queue: ReceiptQueue }) {
  const t = copy[locale];
  const online = useOnline();
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const { entries, justUploaded, clearJustUploaded, loadThumbnails } = queue;

  // Hide the "uploaded" confirmation after a few seconds.
  useEffect(() => {
    if (!justUploaded) return;
    const timer = window.setTimeout(clearJustUploaded, 5000);
    return () => window.clearTimeout(timer);
  }, [justUploaded, clearJustUploaded]);

  const entryIds = entries.map((entry) => entry.id).join(",");
  useEffect(() => {
    if (!open) return;
    let urls: Record<string, string> = {};
    let cancelled = false;
    void loadThumbnails().then((loaded) => {
      urls = loaded;
      if (cancelled) Object.values(loaded).forEach((url) => URL.revokeObjectURL(url));
      else setThumbs(loaded);
    });
    return () => {
      cancelled = true;
      Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [open, entryIds, loadThumbnails]);

  // Close the sheet once the last photo has gone, so it does not reopen by itself later.
  if (open && entries.length === 0) setOpen(false);
  const sheetOpen = open && entries.length > 0;

  useEffect(() => {
    if (!sheetOpen) return;
    document.documentElement.classList.add("mobileSheetLock");
    sheetRef.current?.focus();
    return () => document.documentElement.classList.remove("mobileSheetLock");
  }, [sheetOpen]);
  const failed = entries.filter((entry) => entry.status === "failed").length;
  const formatTime = (value: number) =>
    new Intl.DateTimeFormat(locale === "sv" ? "sv-SE" : "en-GB", { dateStyle: "short", timeStyle: "short" }).format(value);

  if (entries.length === 0) {
    if (!justUploaded) return null;
    return (
      <div className="queuePill queuePillDone" role="status">
        <span>{t.uploaded(justUploaded)}</span>
        <button type="button" className="mobileIconButton" onClick={clearJustUploaded} aria-label={t.dismiss}>
          <CloseIcon size={18} />
        </button>
      </div>
    );
  }

  const pillText = queue.flushing
    ? t.uploading
    : queue.needsSignIn
      ? t.signIn
      : failed > 0
        ? t.failed(failed)
        : t.waiting(entries.length);

  const remove = async (id: string) => {
    if (!window.confirm(t.removeConfirm)) return;
    await queue.remove(id);
  };

  return (
    <>
      <button
        type="button"
        className={`queuePill${failed > 0 || queue.needsSignIn ? " queuePillWarn" : ""}`}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <UploadIcon size={18} />
        <span role="status">{pillText}</span>
      </button>

      {sheetOpen ? createPortal(
        <>
          <div className="mobileSheetBackdrop" aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            ref={sheetRef}
            className="mobileSheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "Escape") setOpen(false);
            }}
          >
            <div className="mobileSheetHeader">
              <h2 id={titleId} className="mobileSheetTitle">
                {t.title}
              </h2>
              <button type="button" className="mobileIconButton" onClick={() => setOpen(false)} aria-label={t.close}>
                <CloseIcon />
              </button>
            </div>
            <p className="note">{online ? t.intro : t.offline}</p>

            <ul className="queueList">
              {entries.map((entry) => (
                <li key={entry.id} className="queueItem">
                  {thumbs[entry.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="queueThumb" src={thumbs[entry.id]} alt="" />
                  ) : (
                    <span className="queueThumb" aria-hidden="true" />
                  )}
                  <div className="queueItemBody">
                    <p className="queueItemTitle">
                      {t.taken} {formatTime(entry.createdAt)}
                    </p>
                    <p className="note">
                      {entry.status === "failed"
                        ? `${t.statusFailed}${entry.lastError ? `. ${entry.lastError}` : ""}`
                        : online
                          ? t.statusWaiting
                          : t.statusOffline}
                      {" · "}
                      {formatBytes(entry.size)}
                    </p>
                    <div className="queueItemActions">
                      {entry.status === "failed" ? (
                        <button type="button" className="secondary" onClick={() => void queue.retry(entry.id)} disabled={!online}>
                          {t.retry}
                        </button>
                      ) : null}
                      <button type="button" className="tertiary" onClick={() => void remove(entry.id)}>
                        {t.remove}
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            <div className="mobileSheetActions">
              <button type="button" onClick={() => void queue.flush()} disabled={!online || queue.flushing}>
                {queue.flushing ? t.uploading : t.uploadNow}
              </button>
              <button type="button" className="tertiary" onClick={() => setOpen(false)}>
                {t.close}
              </button>
            </div>
          </div>
        </>,
        document.body
      ) : null}
    </>
  );
}
