"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { PreparedPhoto } from "@/lib/mobile/compressImage";
import { getQueueStore } from "@/lib/mobile/idbQueueStore";
import {
  createQueueItem,
  flushQueue,
  listForOwner,
  removeItem,
  retryItem,
  toEntry,
  type QueueEntry
} from "@/lib/mobile/receiptQueue";
import { uploadReceiptPhoto } from "@/lib/mobile/receiptUpload";

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export type ReceiptQueue = {
  entries: QueueEntry[];
  flushing: boolean;
  /** Set when the last run stopped because the session has ended. */
  needsSignIn: boolean;
  /** How many photos the last run uploaded, for a short confirmation. */
  justUploaded: number;
  clearJustUploaded: () => void;
  enqueue: (photo: PreparedPhoto) => Promise<boolean>;
  flush: () => Promise<void>;
  retry: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Object URLs for thumbnails. The caller must revoke them. */
  loadThumbnails: () => Promise<Record<string, string>>;
};

/**
 * The signed-in person's offline receipt queue. Uploads waiting photos on
 * mount, when the phone comes back online and when the app returns to the
 * foreground. owner is null until the session is known, and then nothing runs.
 */
export function useReceiptQueue(owner: string | null, onUploaded?: (count: number) => void): ReceiptQueue {
  const [entries, setEntries] = useState<QueueEntry[]>([]);
  const [flushing, setFlushing] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [justUploaded, setJustUploaded] = useState(0);
  const busy = useRef(false);
  const onUploadedRef = useRef(onUploaded);

  useEffect(() => {
    onUploadedRef.current = onUploaded;
  }, [onUploaded]);

  const reload = useCallback(async () => {
    if (!owner) return;
    try {
      const items = await listForOwner(getQueueStore(), owner);
      setEntries(items.map(toEntry));
    } catch {
      setEntries([]);
    }
  }, [owner]);

  const flush = useCallback(async () => {
    if (!owner || busy.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    busy.current = true;
    setFlushing(true);
    try {
      const store = getQueueStore();
      const waiting = (await listForOwner(store, owner)).some((item) => item.status === "pending");
      if (!waiting) return;
      const result = await flushQueue(store, owner, (item) =>
        uploadReceiptPhoto(new Blob([item.data], { type: item.type }), item.name, item.type)
      );
      setNeedsSignIn(result.stoppedBy === "auth");
      if (result.uploaded.length > 0) {
        setJustUploaded(result.uploaded.length);
        onUploadedRef.current?.(result.uploaded.length);
      }
    } catch {
      /* storage unavailable; the next trigger tries again */
    } finally {
      busy.current = false;
      setFlushing(false);
      await reload();
    }
  }, [owner, reload]);

  useEffect(() => {
    if (!owner) return;
    let cancelled = false;
    listForOwner(getQueueStore(), owner)
      .then((items) => {
        if (cancelled) return;
        setEntries(items.map(toEntry));
        void flush();
      })
      .catch(() => {
        /* storage unavailable: nothing to show */
      });
    const onOnline = () => void flush();
    const onVisible = () => {
      if (document.visibilityState === "visible") void flush();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [owner, flush]);

  const enqueue = useCallback(
    async (photo: PreparedPhoto) => {
      if (!owner) return false;
      try {
        const data = await photo.blob.arrayBuffer();
        await getQueueStore().put(
          createQueueItem({ id: newId(), owner, name: photo.name, type: photo.type, data, now: Date.now() })
        );
        await reload();
        return true;
      } catch {
        return false;
      }
    },
    [owner, reload]
  );

  const retry = useCallback(
    async (id: string) => {
      if (!owner) return;
      await retryItem(getQueueStore(), owner, id);
      await reload();
      await flush();
    },
    [owner, reload, flush]
  );

  const remove = useCallback(
    async (id: string) => {
      if (!owner) return;
      await removeItem(getQueueStore(), owner, id);
      await reload();
    },
    [owner, reload]
  );

  const loadThumbnails = useCallback(async () => {
    if (!owner) return {};
    const urls: Record<string, string> = {};
    try {
      for (const item of await listForOwner(getQueueStore(), owner)) {
        urls[item.id] = URL.createObjectURL(new Blob([item.data], { type: item.type }));
      }
    } catch {
      /* thumbnails are a nicety */
    }
    return urls;
  }, [owner]);

  const clearJustUploaded = useCallback(() => setJustUploaded(0), []);

  return {
    entries: owner ? entries : [],
    flushing,
    needsSignIn,
    justUploaded,
    clearJustUploaded,
    enqueue,
    flush,
    retry,
    remove,
    loadThumbnails
  };
}
