/**
 * Sizing rules for receipt photos before upload. Pure functions, so they can
 * be tested without a browser. The canvas work lives in compressImage.ts.
 *
 * A phone camera produces 3 to 12 MB images at 4000+ px. OCR reads a receipt
 * well at 2000 px on the long edge, and the upload is far quicker on mobile
 * data, so large photos are scaled down and re-encoded as JPEG.
 */

export const COMPRESSION = {
  /** Longest edge after scaling, in pixels. */
  maxEdge: 2000,
  /** JPEG quality for the re-encoded photo. */
  quality: 0.85,
  /** Photos at or under this size and edge are sent as they are. */
  minBytes: 1_200_000
} as const;

/** Image types the browser can decode and we may re-encode. */
const COMPRESSIBLE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"]);

export type Size = { width: number; height: number };

/** Scales (width, height) down so the longest edge is at most maxEdge. Never scales up. */
export function fitWithin(width: number, height: number, maxEdge: number): Size & { scaled: boolean } {
  if (!(width > 0) || !(height > 0) || !(maxEdge > 0)) {
    return { width: Math.max(0, Math.round(width) || 0), height: Math.max(0, Math.round(height) || 0), scaled: false };
  }
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width: Math.round(width), height: Math.round(height), scaled: false };
  const ratio = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true
  };
}

export type CompressionPlan =
  | { compress: false; reason: "type" | "small" }
  | { compress: true; width: number; height: number; quality: number };

/**
 * Decides whether a photo should be re-encoded, and at what size.
 * Compresses when the file is large or the image is wider than maxEdge.
 */
export function planCompression(
  input: { bytes: number; width: number; height: number; type: string },
  options: { maxEdge?: number; quality?: number; minBytes?: number } = {}
): CompressionPlan {
  const maxEdge = options.maxEdge ?? COMPRESSION.maxEdge;
  const quality = options.quality ?? COMPRESSION.quality;
  const minBytes = options.minBytes ?? COMPRESSION.minBytes;

  if (!COMPRESSIBLE_TYPES.has(input.type.toLowerCase())) return { compress: false, reason: "type" };

  const target = fitWithin(input.width, input.height, maxEdge);
  if (!target.scaled && input.bytes <= minBytes) return { compress: false, reason: "small" };
  if (target.width === 0 || target.height === 0) return { compress: false, reason: "type" };

  return { compress: true, width: target.width, height: target.height, quality };
}

const pad = (value: number) => String(value).padStart(2, "0");

/** File name for a snapped receipt, e.g. receipt-20261115-143205.jpg (local time). */
export function snapFileName(date: Date, extension = "jpg"): string {
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `receipt-${stamp}.${extension.replace(/^\./, "")}`;
}

/** Human file size, e.g. "2.4 MB". */
export function formatBytes(bytes: number): string {
  if (!(bytes > 0)) return "0 KB";
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
