/**
 * Offline queue for snapped receipts.
 *
 * A photo taken without a connection is kept on the phone (IndexedDB, see
 * idbQueueStore.ts) and uploaded through POST /api/receipts/upload when the
 * phone is back online. The logic here is storage-agnostic so it can be
 * tested with an in-memory store.
 *
 * Every item records whose it is (signed-in email plus business). A queued
 * photo is only ever uploaded, or shown, while that same person is signed in
 * to that same business, so a shared phone never files one person's receipt
 * in someone else's books.
 */

export type QueueItemStatus = "pending" | "failed";

export type QueueItem = {
  id: string;
  /** ownerKey() of the person and business the photo was taken for. */
  owner: string;
  name: string;
  type: string;
  /** Raw bytes. Stored as an ArrayBuffer because older iOS Safari could not keep Blobs in IndexedDB. */
  data: ArrayBuffer;
  size: number;
  createdAt: number;
  attempts: number;
  lastError: string | null;
  status: QueueItemStatus;
};

/** Metadata only, for lists in the UI. */
export type QueueEntry = Omit<QueueItem, "data">;

export interface QueueStore {
  list(): Promise<QueueItem[]>;
  put(item: QueueItem): Promise<void>;
  remove(id: string): Promise<void>;
}

/** What one upload attempt came to. */
export type UploadOutcome =
  | { kind: "ok"; receiptId: string | null }
  /** No connection. Try again later, without counting an attempt. */
  | { kind: "offline" }
  /** Signed out or no access. Stop and wait for the person to sign in. */
  | { kind: "auth" }
  /** The server answered with an error. Counts as an attempt. */
  | { kind: "rejected"; message: string };

export const MAX_ATTEMPTS = 5;

export function ownerKey(email: string | null | undefined, businessId: string | null | undefined): string | null {
  const cleanEmail = email?.trim().toLowerCase();
  const cleanBusiness = businessId?.trim();
  if (!cleanEmail || !cleanBusiness) return null;
  return `${cleanEmail}|${cleanBusiness}`;
}

export function createQueueItem(input: {
  id: string;
  owner: string;
  name: string;
  type: string;
  data: ArrayBuffer;
  now: number;
}): QueueItem {
  return {
    id: input.id,
    owner: input.owner,
    name: input.name,
    type: input.type || "image/jpeg",
    data: input.data,
    size: input.data.byteLength,
    createdAt: input.now,
    attempts: 0,
    lastError: null,
    status: "pending"
  };
}

export function toEntry(item: QueueItem): QueueEntry {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { data, ...entry } = item;
  return entry;
}

/** The owner's items, oldest first. Items of anyone else are never returned. */
export async function listForOwner(store: QueueStore, owner: string): Promise<QueueItem[]> {
  const all = await store.list();
  return all.filter((item) => item.owner === owner).sort((a, b) => a.createdAt - b.createdAt);
}

export type FlushResult = {
  /** Receipt ids (or null when the server sent none) of the photos uploaded in this run. */
  uploaded: Array<string | null>;
  /** Why the run stopped early, if it did. */
  stoppedBy: "offline" | "auth" | null;
  /** Items still waiting for this owner after the run. */
  remaining: number;
};

/**
 * Uploads the owner's pending photos one at a time, oldest first.
 * Uploaded photos are removed from the phone. A rejected photo keeps its
 * place, and after MAX_ATTEMPTS rejections it is marked failed and left for
 * the person to retry or remove.
 */
export async function flushQueue(
  store: QueueStore,
  owner: string,
  upload: (item: QueueItem) => Promise<UploadOutcome>,
  options: { maxAttempts?: number } = {}
): Promise<FlushResult> {
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;
  const uploaded: Array<string | null> = [];
  let stoppedBy: FlushResult["stoppedBy"] = null;

  const items = (await listForOwner(store, owner)).filter((item) => item.status === "pending");

  for (const item of items) {
    let outcome: UploadOutcome;
    try {
      outcome = await upload(item);
    } catch {
      outcome = { kind: "offline" };
    }

    if (outcome.kind === "ok") {
      await store.remove(item.id);
      uploaded.push(outcome.receiptId);
      continue;
    }
    if (outcome.kind === "offline" || outcome.kind === "auth") {
      stoppedBy = outcome.kind;
      break;
    }

    const attempts = item.attempts + 1;
    await store.put({
      ...item,
      attempts,
      lastError: outcome.message,
      status: attempts >= maxAttempts ? "failed" : "pending"
    });
  }

  const remaining = (await listForOwner(store, owner)).length;
  return { uploaded, stoppedBy, remaining };
}

/** Puts a failed photo back in line with a fresh set of attempts. */
export async function retryItem(store: QueueStore, owner: string, id: string): Promise<void> {
  const item = (await listForOwner(store, owner)).find((candidate) => candidate.id === id);
  if (!item) return;
  await store.put({ ...item, attempts: 0, lastError: null, status: "pending" });
}

/** Removes one of the owner's photos from the phone. */
export async function removeItem(store: QueueStore, owner: string, id: string): Promise<void> {
  const item = (await listForOwner(store, owner)).find((candidate) => candidate.id === id);
  if (!item) return;
  await store.remove(id);
}

/** Maps an HTTP answer from the upload API to an outcome. */
export function outcomeFromResponse(status: number, body: unknown): UploadOutcome {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (status >= 200 && status < 300) {
    const receipt = record.receipt && typeof record.receipt === "object" ? (record.receipt as Record<string, unknown>) : null;
    return { kind: "ok", receiptId: typeof receipt?.id === "string" ? receipt.id : null };
  }
  if (status === 401 || status === 403) return { kind: "auth" };
  const message = typeof record.error === "string" && record.error.trim() ? record.error : `HTTP ${status}`;
  return { kind: "rejected", message };
}

/** In-memory store, for tests and for browsers without IndexedDB. */
export function createMemoryStore(initial: QueueItem[] = []): QueueStore {
  const items = new Map(initial.map((item) => [item.id, item]));
  return {
    async list() {
      return [...items.values()];
    },
    async put(item) {
      items.set(item.id, item);
    },
    async remove(id) {
      items.delete(id);
    }
  };
}
