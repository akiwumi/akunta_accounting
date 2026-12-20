"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState } from "react";

import { CameraIcon, CloseIcon } from "@/components/mobile/icons";
import { useOnline } from "@/components/mobile/useOnline";
import type { ReceiptQueue } from "@/components/mobile/useReceiptQueue";
import { type Locale } from "@/lib/i18n/locale";
import { preparePhoto } from "@/lib/mobile/compressImage";
import { formatBytes } from "@/lib/mobile/imageSizing";
import { uploadReceiptPhoto } from "@/lib/mobile/receiptUpload";

const copy = {
  en: {
    snap: "Snap receipt",
    snapShort: "Snap",
    readOnly: "Your role cannot add receipts",
    title: "New receipt",
    previewAlt: "Photo of the receipt",
    upload: "Upload receipt",
    save: "Save on this phone",
    retake: "Retake",
    cancel: "Cancel",
    close: "Close",
    preparing: "Preparing photo",
    uploading: "Uploading",
    offlineNote: "You are offline. The photo stays on this phone and uploads by itself when you are back online.",
    doneTitle: "Receipt uploaded",
    doneBody: "Akunta is reading it now. You can check the details in a moment.",
    review: "Review receipt",
    another: "Snap another",
    done: "Done",
    queuedTitle: "Saved on this phone",
    queuedBody: "It uploads by itself when you are back online. You can see it in the upload queue.",
    queuedSignIn: "Your session has ended. The photo is saved on this phone and uploads after you sign in again.",
    errorTitle: "The receipt did not upload",
    saveFailed: "The photo could not be saved on this phone. Try again when you are online.",
    tryAgain: "Try again",
    size: (from: string, to: string) => `Reduced from ${from} to ${to}`
  },
  sv: {
    snap: "Fota kvitto",
    snapShort: "Fota",
    readOnly: "Din roll kan inte lägga till kvitton",
    title: "Nytt kvitto",
    previewAlt: "Foto av kvittot",
    upload: "Ladda upp kvittot",
    save: "Spara på telefonen",
    retake: "Ta om",
    cancel: "Avbryt",
    close: "Stäng",
    preparing: "Förbereder fotot",
    uploading: "Laddar upp",
    offlineNote: "Du är offline. Fotot sparas på telefonen och laddas upp av sig självt när du är online igen.",
    doneTitle: "Kvittot är uppladdat",
    doneBody: "Akunta läser av det nu. Du kan kontrollera uppgifterna om en liten stund.",
    review: "Granska kvittot",
    another: "Fota ett till",
    done: "Klar",
    queuedTitle: "Sparat på telefonen",
    queuedBody: "Det laddas upp av sig självt när du är online igen. Du ser det i uppladdningskön.",
    queuedSignIn: "Du har loggats ut. Fotot är sparat på telefonen och laddas upp när du loggar in igen.",
    errorTitle: "Kvittot laddades inte upp",
    saveFailed: "Fotot kunde inte sparas på telefonen. Försök igen när du är online.",
    tryAgain: "Försök igen",
    size: (from: string, to: string) => `Förminskat från ${from} till ${to}`
  }
} as const;

type Phase =
  | { name: "idle" }
  | { name: "preview" }
  | { name: "working"; step: "preparing" | "uploading" }
  | { name: "done"; receiptId: string | null; sizeNote: string | null }
  | { name: "queued"; signIn: boolean }
  | { name: "error"; message: string };

export function SnapReceipt({
  locale,
  queue,
  disabled
}: {
  locale: Locale;
  queue: ReceiptQueue;
  disabled?: boolean;
}) {
  const t = copy[locale];
  const router = useRouter();
  const online = useOnline();
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: "idle" });

  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const open = phase.name !== "idle";

  useEffect(() => {
    if (!open) return;
    document.documentElement.classList.add("mobileSheetLock");
    dialogRef.current?.focus();
    return () => document.documentElement.classList.remove("mobileSheetLock");
  }, [open]);

  const openCamera = () => inputRef.current?.click();

  const reset = () => {
    setFile(null);
    setPreviewUrl(null);
    setPhase({ name: "idle" });
  };

  const onPick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null;
    // Clear the input so the same photo can be chosen again after a cancel.
    event.target.value = "";
    if (!picked) return;
    setFile(picked);
    setPreviewUrl(URL.createObjectURL(picked));
    setPhase({ name: "preview" });
  };

  const saveForLater = async (photo: Awaited<ReturnType<typeof preparePhoto>>, signIn: boolean) => {
    const saved = await queue.enqueue(photo);
    setPhase(saved ? { name: "queued", signIn } : { name: "error", message: t.saveFailed });
  };

  const send = async () => {
    if (!file) return;
    setPhase({ name: "working", step: "preparing" });
    const photo = await preparePhoto(file);
    const sizeNote = photo.compressed ? t.size(formatBytes(file.size), formatBytes(photo.blob.size)) : null;

    if (!navigator.onLine) {
      await saveForLater(photo, false);
      return;
    }

    setPhase({ name: "working", step: "uploading" });
    const outcome = await uploadReceiptPhoto(photo.blob, photo.name, photo.type);
    if (outcome.kind === "ok") {
      setPhase({ name: "done", receiptId: outcome.receiptId, sizeNote });
      router.refresh();
      return;
    }
    if (outcome.kind === "offline" || outcome.kind === "auth") {
      await saveForLater(photo, outcome.kind === "auth");
      return;
    }
    setPhase({ name: "error", message: outcome.message });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && phase.name !== "working") reset();
  };

  return (
    <>
      <button
        type="button"
        className="mobileTab mobileTabSnap"
        onClick={openCamera}
        disabled={disabled}
        title={disabled ? t.readOnly : undefined}
        aria-label={t.snap}
      >
        <span className="mobileTabSnapCircle">
          <CameraIcon size={26} />
        </span>
        <span className="mobileTabLabel" aria-hidden="true">
          {t.snapShort}
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="srOnlyInput"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onPick}
      />

      {open ? createPortal(
        <>
          <div className="mobileSheetBackdrop" aria-hidden="true" onClick={phase.name === "working" ? undefined : reset} />
          <div
            ref={dialogRef}
            className="mobileSheet snapSheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            onKeyDown={onKeyDown}
          >
            <div className="mobileSheetHeader">
              <h2 id={titleId} className="mobileSheetTitle">
                {phase.name === "done"
                  ? t.doneTitle
                  : phase.name === "queued"
                    ? t.queuedTitle
                    : phase.name === "error"
                      ? t.errorTitle
                      : t.title}
              </h2>
              {phase.name !== "working" ? (
                <button type="button" className="mobileIconButton" onClick={reset} aria-label={t.close}>
                  <CloseIcon />
                </button>
              ) : null}
            </div>

            {previewUrl && (phase.name === "preview" || phase.name === "working" || phase.name === "error") ? (
              // A local object URL: next/image cannot optimise it, and it never leaves the phone.
              // eslint-disable-next-line @next/next/no-img-element
              <img className="snapPreview" src={previewUrl} alt={t.previewAlt} />
            ) : null}

            {phase.name === "preview" ? (
              <>
                {!online ? <p className="note">{t.offlineNote}</p> : null}
                <div className="mobileSheetActions">
                  <button type="button" onClick={() => void send()}>
                    {online ? t.upload : t.save}
                  </button>
                  <button type="button" className="secondary" onClick={openCamera}>
                    {t.retake}
                  </button>
                  <button type="button" className="tertiary" onClick={reset}>
                    {t.cancel}
                  </button>
                </div>
              </>
            ) : null}

            {phase.name === "working" ? (
              <p className="snapStatus" role="status" aria-live="polite">
                <span className="snapSpinner" aria-hidden="true" />
                {phase.step === "preparing" ? t.preparing : t.uploading}
              </p>
            ) : null}

            {phase.name === "done" ? (
              <>
                <p className="note" role="status">
                  {t.doneBody}
                </p>
                {phase.sizeNote ? <p className="note">{phase.sizeNote}</p> : null}
                <div className="mobileSheetActions">
                  <button type="button" onClick={() => { reset(); openCamera(); }}>
                    {t.another}
                  </button>
                  {phase.receiptId ? (
                    <Link className="button secondary" href={`/review/receipts/${phase.receiptId}`} onClick={reset}>
                      {t.review}
                    </Link>
                  ) : null}
                  <button type="button" className="tertiary" onClick={reset}>
                    {t.done}
                  </button>
                </div>
              </>
            ) : null}

            {phase.name === "queued" ? (
              <>
                <p className="note" role="status">
                  {phase.signIn ? t.queuedSignIn : t.queuedBody}
                </p>
                <div className="mobileSheetActions">
                  <button type="button" onClick={() => { reset(); openCamera(); }}>
                    {t.another}
                  </button>
                  <button type="button" className="tertiary" onClick={reset}>
                    {t.done}
                  </button>
                </div>
              </>
            ) : null}

            {phase.name === "error" ? (
              <>
                <p className="error" role="alert">
                  {phase.message}
                </p>
                <div className="mobileSheetActions">
                  {file ? (
                    <button type="button" onClick={() => void send()}>
                      {t.tryAgain}
                    </button>
                  ) : null}
                  <button type="button" className="tertiary" onClick={reset}>
                    {t.cancel}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </>,
        document.body
      ) : null}
    </>
  );
}
