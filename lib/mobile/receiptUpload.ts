/**
 * Browser-only: sends one photo to the existing receipt upload API
 * (POST /api/receipts/upload, form field "file") and reports the outcome.
 */

import { outcomeFromResponse, type UploadOutcome } from "@/lib/mobile/receiptQueue";

export async function uploadReceiptPhoto(blob: Blob, name: string, type: string): Promise<UploadOutcome> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { kind: "offline" };

  const body = new FormData();
  body.append("file", new File([blob], name, { type: type || blob.type || "image/jpeg" }));

  let response: Response;
  try {
    response = await fetch("/api/receipts/upload", { method: "POST", body, credentials: "same-origin" });
  } catch {
    return { kind: "offline" };
  }

  // A redirect to the sign-in page means the session has ended.
  if (response.redirected && new URL(response.url).pathname.startsWith("/login")) return { kind: "auth" };

  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return outcomeFromResponse(response.status, json);
}
