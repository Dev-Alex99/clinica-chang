import { describe, expect, it } from "vitest";
import { withoutImageMetadata } from "./image-metadata";

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));

/** A JPEG segment: marker, big-endian length (including itself) and payload. */
function segment(marker: number, payload: readonly number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
const APP0_JFIF = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const APP1_EXIF = segment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("GPS -12.97 -38.50 Samsung")]);
const APP1_XMP = segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/ <x:xmpmeta/>"));
const APP2_ICC = segment(0xe2, [...ascii("ICC_PROFILE"), 0, 1, 1]);
const APP13_IPTC = segment(0xed, ascii("Photoshop 3.0 author"));
const COMMENT = segment(0xfe, ascii("Maria da Silva"));
const DQT = segment(0xdb, [0, ...Array.from({ length: 64 }, (_, index) => index + 1)]);
// The scan: its header, then entropy-coded data with a stuffed 0xFF00 and a restart marker.
const SOS = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56];

function jpeg(...parts: number[][]): Uint8Array {
  return Uint8Array.from(parts.flat());
}

/** A PNG chunk: big-endian length, type, data and a (here unchecked) CRC. */
function chunk(type: string, data: readonly number[]): number[] {
  const length = data.length;
  return [
    length >>> 24,
    (length >> 16) & 0xff,
    (length >> 8) & 0xff,
    length & 0xff,
    ...ascii(type),
    ...data,
    1,
    2,
    3,
    4,
  ];
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
const IDAT = chunk("IDAT", [0x78, 0x9c, 0x63, 0x60, 0x00]);
const IEND = chunk("IEND", []);

function png(...parts: number[][]): Uint8Array {
  return Uint8Array.from(parts.flat());
}

describe("withoutImageMetadata (review N15)", () => {
  it("drops a JPEG's EXIF, XMP, IPTC and comments and keeps the image, its ICC profile and the scan byte for byte", () => {
    const original = jpeg(
      SOI,
      APP0_JFIF,
      APP1_EXIF,
      APP2_ICC,
      APP1_XMP,
      APP13_IPTC,
      COMMENT,
      DQT,
      SOS,
      EOI,
    );

    expect(withoutImageMetadata(original, "image/jpeg")).toEqual(
      jpeg(SOI, APP0_JFIF, APP2_ICC, DQT, SOS, EOI),
    );
  });

  it("returns a JPEG without metadata unchanged", () => {
    const original = jpeg(SOI, APP0_JFIF, DQT, SOS, EOI);

    expect(withoutImageMetadata(original, "image/jpeg")).toEqual(original);
  });

  it("drops a PNG's text, EXIF and time chunks and keeps the image chunks", () => {
    const original = png(
      PNG_SIGNATURE,
      IHDR,
      chunk("tEXt", [...ascii("Author"), 0, ...ascii("Maria")]),
      chunk("eXIf", ascii("MM GPS")),
      chunk("iTXt", ascii("XML:com.adobe.xmp")),
      chunk("zTXt", ascii("Comment")),
      chunk("tIME", [7, 234, 12, 11, 10, 0, 0]),
      IDAT,
      IEND,
    );

    expect(withoutImageMetadata(original, "image/png")).toEqual(
      png(PNG_SIGNATURE, IHDR, IDAT, IEND),
    );
  });

  it("refuses a truncated or malformed file instead of storing it unchecked", () => {
    const truncatedSegment = jpeg(SOI, APP0_JFIF, [0xff, 0xe1, 0x40, 0x00, 0x01]);
    const noScan = jpeg(SOI, APP0_JFIF, DQT);
    const garbage = jpeg(SOI, [0x00, 0x11, 0x22]);
    const truncatedChunk = png(PNG_SIGNATURE, IHDR, [0, 0, 0x10, 0, ...ascii("IDAT"), 1]);
    const noEnd = png(PNG_SIGNATURE, IHDR, IDAT);

    for (const file of [truncatedSegment, noScan, garbage]) {
      expect(withoutImageMetadata(file, "image/jpeg")).toBeNull();
    }
    for (const file of [truncatedChunk, noEnd]) {
      expect(withoutImageMetadata(file, "image/png")).toBeNull();
    }
  });
});
