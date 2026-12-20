/**
 * Tests for the mobile app logic: photo sizing before upload, the offline
 * receipt queue and when to show the install hint.
 *
 * Pure logic, no database. Runs with the rest of the suite (scripts/test.sh).
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { fitWithin, formatBytes, planCompression, snapFileName, COMPRESSION } from "@/lib/mobile/imageSizing";
import { detectInstallPlatform, shouldShowInstallHint } from "@/lib/mobile/installHint";
import {
  createMemoryStore,
  createQueueItem,
  flushQueue,
  listForOwner,
  MAX_ATTEMPTS,
  outcomeFromResponse,
  ownerKey,
  removeItem,
  retryItem,
  toEntry,
  type QueueItem,
  type UploadOutcome
} from "@/lib/mobile/receiptQueue";

// ── Image sizing ────────────────────────────────────────────────────────────

test("fitWithin scales the longest edge down and keeps the aspect ratio", () => {
  assert.deepEqual(fitWithin(4032, 3024, 2000), { width: 2000, height: 1500, scaled: true });
  assert.deepEqual(fitWithin(3024, 4032, 2000), { width: 1500, height: 2000, scaled: true });
  assert.deepEqual(fitWithin(1200, 800, 2000), { width: 1200, height: 800, scaled: false });
  assert.deepEqual(fitWithin(2000, 2000, 2000), { width: 2000, height: 2000, scaled: false });
});

test("fitWithin never returns a zero edge for a very thin image", () => {
  const result = fitWithin(10000, 3, 2000);
  assert.equal(result.width, 2000);
  assert.equal(result.height, 1);
});

test("fitWithin handles nonsense input without scaling", () => {
  assert.equal(fitWithin(0, 0, 2000).scaled, false);
  assert.equal(fitWithin(Number.NaN, 100, 2000).scaled, false);
});

test("planCompression shrinks a large camera photo", () => {
  const plan = planCompression({ bytes: 4_500_000, width: 4032, height: 3024, type: "image/jpeg" });
  assert.deepEqual(plan, { compress: true, width: 2000, height: 1500, quality: COMPRESSION.quality });
});

test("planCompression re-encodes a heavy photo that is already small in pixels", () => {
  const plan = planCompression({ bytes: 3_000_000, width: 1800, height: 1200, type: "image/png" });
  assert.deepEqual(plan, { compress: true, width: 1800, height: 1200, quality: COMPRESSION.quality });
});

test("planCompression leaves small photos alone", () => {
  assert.deepEqual(planCompression({ bytes: 400_000, width: 1600, height: 1200, type: "image/jpeg" }), {
    compress: false,
    reason: "small"
  });
});

test("planCompression leaves files it cannot re-encode alone", () => {
  assert.deepEqual(planCompression({ bytes: 9_000_000, width: 5000, height: 5000, type: "application/pdf" }), {
    compress: false,
    reason: "type"
  });
  assert.deepEqual(planCompression({ bytes: 9_000_000, width: 5000, height: 5000, type: "image/gif" }), {
    compress: false,
    reason: "type"
  });
});

test("planCompression honours custom limits", () => {
  const plan = planCompression({ bytes: 100, width: 1000, height: 500, type: "image/webp" }, { maxEdge: 500 });
  assert.deepEqual(plan, { compress: true, width: 500, height: 250, quality: COMPRESSION.quality });
});

test("snapFileName stamps local date and time", () => {
  assert.equal(snapFileName(new Date(2026, 10, 5, 9, 3, 7)), "receipt-20261105-090307.jpg");
  assert.equal(snapFileName(new Date(2026, 0, 1, 0, 0, 0), ".png"), "receipt-20260101-000000.png");
});

test("formatBytes reads naturally", () => {
  assert.equal(formatBytes(0), "0 KB");
  assert.equal(formatBytes(512), "1 KB");
  assert.equal(formatBytes(240_000), "240 KB");
  assert.equal(formatBytes(2_400_000), "2.4 MB");
});

// ── Offline queue ───────────────────────────────────────────────────────────

const OWNER = "anna@example.se|biz_1";
const OTHER = "bo@example.se|biz_2";

const item = (id: string, owner: string, createdAt: number, extra: Partial<QueueItem> = {}): QueueItem => ({
  ...createQueueItem({ id, owner, name: `${id}.jpg`, type: "image/jpeg", data: new ArrayBuffer(10), now: createdAt }),
  ...extra
});

test("ownerKey needs both an email and a business, and ignores case", () => {
  assert.equal(ownerKey(" Anna@Example.SE ", "biz_1"), OWNER);
  assert.equal(ownerKey(null, "biz_1"), null);
  assert.equal(ownerKey("anna@example.se", undefined), null);
  assert.equal(ownerKey("", ""), null);
});

test("createQueueItem starts pending with no attempts and records the size", () => {
  const created = createQueueItem({ id: "a", owner: OWNER, name: "a.jpg", type: "", data: new ArrayBuffer(42), now: 5 });
  assert.equal(created.status, "pending");
  assert.equal(created.attempts, 0);
  assert.equal(created.size, 42);
  assert.equal(created.type, "image/jpeg");
  assert.equal("data" in toEntry(created), false);
});

test("listForOwner never shows another person's photos and sorts oldest first", async () => {
  const store = createMemoryStore([item("b", OWNER, 20), item("x", OTHER, 5), item("a", OWNER, 10)]);
  const listed = await listForOwner(store, OWNER);
  assert.deepEqual(
    listed.map((entry) => entry.id),
    ["a", "b"]
  );
});

test("flushQueue uploads oldest first and removes uploaded photos", async () => {
  const store = createMemoryStore([item("b", OWNER, 20), item("a", OWNER, 10)]);
  const order: string[] = [];
  const result = await flushQueue(store, OWNER, async (queued) => {
    order.push(queued.id);
    return { kind: "ok", receiptId: `r_${queued.id}` };
  });
  assert.deepEqual(order, ["a", "b"]);
  assert.deepEqual(result, { uploaded: ["r_a", "r_b"], stoppedBy: null, remaining: 0 });
  assert.equal((await store.list()).length, 0);
});

test("flushQueue never uploads another person's photos", async () => {
  const store = createMemoryStore([item("mine", OWNER, 1), item("theirs", OTHER, 2)]);
  const seen: string[] = [];
  await flushQueue(store, OWNER, async (queued) => {
    seen.push(queued.id);
    return { kind: "ok", receiptId: null };
  });
  assert.deepEqual(seen, ["mine"]);
  assert.deepEqual(
    (await store.list()).map((entry) => entry.id),
    ["theirs"]
  );
});

test("flushQueue stops when the connection drops, without counting an attempt", async () => {
  const store = createMemoryStore([item("a", OWNER, 1), item("b", OWNER, 2)]);
  let calls = 0;
  const result = await flushQueue(store, OWNER, async (): Promise<UploadOutcome> => {
    calls += 1;
    return calls === 1 ? { kind: "ok", receiptId: "r_a" } : { kind: "offline" };
  });
  assert.equal(result.stoppedBy, "offline");
  assert.equal(result.remaining, 1);
  const [left] = await store.list();
  assert.equal(left.id, "b");
  assert.equal(left.attempts, 0);
  assert.equal(left.status, "pending");
});

test("flushQueue treats a thrown upload as offline", async () => {
  const store = createMemoryStore([item("a", OWNER, 1)]);
  const result = await flushQueue(store, OWNER, async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal(result.stoppedBy, "offline");
  assert.equal((await store.list())[0].attempts, 0);
});

test("flushQueue stops and keeps everything when the session has ended", async () => {
  const store = createMemoryStore([item("a", OWNER, 1), item("b", OWNER, 2)]);
  const result = await flushQueue(store, OWNER, async () => ({ kind: "auth" }));
  assert.equal(result.stoppedBy, "auth");
  assert.equal(result.remaining, 2);
});

test("a rejected photo counts an attempt, keeps its error and lets the next one through", async () => {
  const store = createMemoryStore([item("bad", OWNER, 1), item("good", OWNER, 2)]);
  const result = await flushQueue(store, OWNER, async (queued) =>
    queued.id === "bad" ? { kind: "rejected", message: "Receipt upload failed." } : { kind: "ok", receiptId: "r_good" }
  );
  assert.deepEqual(result.uploaded, ["r_good"]);
  const [bad] = await store.list();
  assert.equal(bad.attempts, 1);
  assert.equal(bad.lastError, "Receipt upload failed.");
  assert.equal(bad.status, "pending");
});

test("after MAX_ATTEMPTS rejections a photo is marked failed and skipped", async () => {
  const store = createMemoryStore([item("bad", OWNER, 1, { attempts: MAX_ATTEMPTS - 1 })]);
  await flushQueue(store, OWNER, async () => ({ kind: "rejected", message: "HTTP 500" }));
  const [bad] = await store.list();
  assert.equal(bad.status, "failed");

  let called = false;
  await flushQueue(store, OWNER, async () => {
    called = true;
    return { kind: "ok", receiptId: null };
  });
  assert.equal(called, false);
});

test("retryItem puts a failed photo back in line, removeItem deletes only the owner's", async () => {
  const store = createMemoryStore([
    item("bad", OWNER, 1, { attempts: MAX_ATTEMPTS, status: "failed", lastError: "HTTP 500" }),
    item("theirs", OTHER, 2)
  ]);
  await retryItem(store, OWNER, "bad");
  const retried = (await listForOwner(store, OWNER))[0];
  assert.equal(retried.status, "pending");
  assert.equal(retried.attempts, 0);
  assert.equal(retried.lastError, null);

  await removeItem(store, OWNER, "theirs");
  assert.equal((await store.list()).length, 2);
  await removeItem(store, OWNER, "bad");
  assert.deepEqual(
    (await store.list()).map((entry) => entry.id),
    ["theirs"]
  );
});

test("outcomeFromResponse maps the upload API's answers", () => {
  assert.deepEqual(outcomeFromResponse(200, { receipt: { id: "rc_1" }, queued: true }), {
    kind: "ok",
    receiptId: "rc_1"
  });
  assert.deepEqual(outcomeFromResponse(200, null), { kind: "ok", receiptId: null });
  assert.deepEqual(outcomeFromResponse(401, { error: "Unauthorized. Please log in." }), { kind: "auth" });
  assert.deepEqual(outcomeFromResponse(403, {}), { kind: "auth" });
  assert.deepEqual(outcomeFromResponse(500, { error: "Receipt upload failed." }), {
    kind: "rejected",
    message: "Receipt upload failed."
  });
  assert.deepEqual(outcomeFromResponse(413, "<html>"), { kind: "rejected", message: "HTTP 413" });
});

// ── Install hint ────────────────────────────────────────────────────────────

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const PIXEL =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

test("detectInstallPlatform tells iPhone, iPad, Android and desktop apart", () => {
  assert.equal(detectInstallPlatform(IPHONE), "ios");
  assert.equal(detectInstallPlatform(IPAD_DESKTOP_MODE, 5), "ios");
  assert.equal(detectInstallPlatform(IPAD_DESKTOP_MODE, 0), "other");
  assert.equal(detectInstallPlatform(PIXEL), "android");
});

test("shouldShowInstallHint stays away once installed or dismissed", () => {
  const base = { platform: "ios" as const, standalone: false, dismissedAt: null, canPrompt: false };
  assert.equal(shouldShowInstallHint(base), true);
  assert.equal(shouldShowInstallHint({ ...base, standalone: true }), false);
  assert.equal(shouldShowInstallHint({ ...base, dismissedAt: "2026-11-15T10:00:00.000Z" }), false);
});

test("shouldShowInstallHint on Android needs the browser's install prompt", () => {
  const base = { platform: "android" as const, standalone: false, dismissedAt: null };
  assert.equal(shouldShowInstallHint({ ...base, canPrompt: false }), false);
  assert.equal(shouldShowInstallHint({ ...base, canPrompt: true }), true);
  assert.equal(shouldShowInstallHint({ ...base, platform: "other", canPrompt: false }), false);
});
