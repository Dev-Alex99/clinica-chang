/**
 * Server-side removal of the metadata an uploaded image may carry (review N15): EXIF (camera, GPS,
 * dates), XMP, IPTC and comments. The browser re-encodes report images before upload, which drops
 * them too, but falls back to the original file when it cannot; this is the guarantee.
 *
 * Only the metadata containers are removed: the image data is copied byte for byte, never
 * re-encoded. The EXIF orientation goes with the EXIF, so a phone photo the browser could not
 * re-encode may show rotated; a re-encoded one already has its orientation applied.
 */

export type MetadataStrippableMimeType = "image/jpeg" | "image/png";

/**
 * JPEG segments kept: APP0 (JFIF), APP2 (ICC colour profile) and APP14 (Adobe colour transform),
 * which the decoder needs. Every other APPn (APP1 EXIF/XMP, APP13 IPTC…) and COM are dropped.
 */
const KEPT_JPEG_APP_MARKERS: ReadonlySet<number> = new Set([0xe0, 0xe2, 0xee]);
const JPEG_COMMENT = 0xfe;
const JPEG_START_OF_SCAN = 0xda;
const JPEG_END_OF_IMAGE = 0xd9;

/** PNG ancillary chunks that hold text, EXIF or the modification time. */
const DROPPED_PNG_CHUNKS: ReadonlySet<string> = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);
const PNG_SIGNATURE_LENGTH = 8;

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function isJpegStandaloneMarker(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

function isDroppedJpegSegment(marker: number): boolean {
  return (
    marker === JPEG_COMMENT ||
    (marker >= 0xe0 && marker <= 0xef && !KEPT_JPEG_APP_MARKERS.has(marker))
  );
}

/** The JPEG without its metadata segments; everything from the start of scan on is kept as is. */
function jpegWithoutMetadata(data: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [data.subarray(0, 2)];
  let position = 2;
  while (position < data.length) {
    if (data[position] !== 0xff) {
      return null;
    }
    // Any number of 0xFF fill bytes may precede a marker.
    while (data[position] === 0xff && position < data.length) {
      position += 1;
    }
    const marker = data[position];
    if (marker === undefined || marker === JPEG_END_OF_IMAGE) {
      return null;
    }
    position += 1;
    if (isJpegStandaloneMarker(marker)) {
      parts.push(Uint8Array.of(0xff, marker));
      continue;
    }
    const high = data[position];
    const low = data[position + 1];
    if (high === undefined || low === undefined) {
      return null;
    }
    const length = (high << 8) | low;
    const end = position + length;
    if (length < 2 || end > data.length) {
      return null;
    }
    if (marker === JPEG_START_OF_SCAN) {
      parts.push(Uint8Array.of(0xff, marker), data.subarray(position));
      return concat(parts);
    }
    if (!isDroppedJpegSegment(marker)) {
      parts.push(Uint8Array.of(0xff, marker), data.subarray(position, end));
    }
    position = end;
  }
  return null;
}

function chunkType(data: Uint8Array, position: number): string {
  return String.fromCharCode(...data.subarray(position, position + 4));
}

/** The PNG without its text, EXIF and time chunks; it ends at `IEND`. */
function pngWithoutMetadata(data: Uint8Array): Uint8Array | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const parts: Uint8Array[] = [data.subarray(0, PNG_SIGNATURE_LENGTH)];
  let position = PNG_SIGNATURE_LENGTH;
  while (position + 8 <= data.length) {
    const length = view.getUint32(position);
    const type = chunkType(data, position + 4);
    const end = position + 12 + length;
    if (end > data.length) {
      return null;
    }
    if (!DROPPED_PNG_CHUNKS.has(type)) {
      parts.push(data.subarray(position, end));
    }
    if (type === "IEND") {
      return concat(parts);
    }
    position = end;
  }
  return null;
}

/**
 * The image without its metadata, or `null` when the file is not a well-formed JPEG or PNG (the
 * caller refuses it: a file that cannot be walked cannot be cleaned either). The caller has already
 * checked the file signature against the MIME type.
 */
export function withoutImageMetadata(
  data: Uint8Array,
  mimeType: MetadataStrippableMimeType,
): Uint8Array | null {
  return mimeType === "image/jpeg" ? jpegWithoutMetadata(data) : pngWithoutMetadata(data);
}
