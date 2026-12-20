/**
 * Browser-only: scales a large camera photo down and re-encodes it as JPEG.
 * Falls back to the original file whenever anything fails (an image the
 * browser cannot decode, no canvas, or a result that is not smaller).
 */

import { planCompression, snapFileName } from "@/lib/mobile/imageSizing";

export type PreparedPhoto = { blob: Blob; name: string; type: string; compressed: boolean };

const loadImage = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not decode image"));
    image.src = url;
  });

const canvasToBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

export async function preparePhoto(file: File, now = new Date()): Promise<PreparedPhoto> {
  const extension = (file.name.split(".").pop() || "jpg").toLowerCase();
  const original: PreparedPhoto = {
    blob: file,
    name: snapFileName(now, extension),
    type: file.type || "image/jpeg",
    compressed: false
  };

  if (typeof document === "undefined" || !file.type.startsWith("image/")) return original;

  const url = URL.createObjectURL(file);
  try {
    // Drawing an <img> onto a canvas applies the EXIF orientation in current
    // Safari, Chrome and Firefox, so portrait receipts stay upright.
    const image = await loadImage(url);
    const plan = planCompression({
      bytes: file.size,
      width: image.naturalWidth,
      height: image.naturalHeight,
      type: file.type
    });
    if (!plan.compress) return original;

    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    const context = canvas.getContext("2d");
    if (!context) return original;
    // JPEG has no transparency: paint white first so PNG screenshots stay readable.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, plan.width, plan.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, plan.width, plan.height);

    const blob = await canvasToBlob(canvas, plan.quality);
    if (!blob || blob.size >= file.size) return original;
    return { blob, name: snapFileName(now, "jpg"), type: "image/jpeg", compressed: true };
  } catch {
    return original;
  } finally {
    URL.revokeObjectURL(url);
  }
}
