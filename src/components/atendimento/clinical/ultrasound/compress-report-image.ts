/** The longest edge an uploaded report image keeps: sharp on an A4 page, a few hundred kilobytes. */
const MAX_EDGE_PX = 1600;
/** The server's per-image limit (`REPORT_IMAGE_MAX_BYTES`). */
const MAX_BYTES = 1024 * 1024;
const QUALITIES = [0.85, 0.75, 0.6] as const;

function jpegName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, "");
  return `${base.length > 0 ? base : "imagem"}.jpg`;
}

/**
 * Compresses an image in the browser before it is uploaded to a report (spec 04, D8): decoded with
 * `createImageBitmap` (which applies the EXIF orientation), scaled to {@link MAX_EDGE_PX} and
 * re-encoded as JPEG on an `OffscreenCanvas`, lowering the quality until it fits the server's limit.
 * Where the browser cannot decode or encode it, the original file goes as is and the server decides.
 */
export async function compressReportImage(file: File): Promise<File> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas === "undefined") {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const context = canvas.getContext("2d");
    if (context === null) {
      bitmap.close();
      return file;
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    let blob: Blob | null = null;
    for (const quality of QUALITIES) {
      blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
      if (blob.size <= MAX_BYTES) {
        break;
      }
    }
    return blob === null ? file : new File([blob], jpegName(file.name), { type: "image/jpeg" });
  } catch {
    return file;
  }
}
