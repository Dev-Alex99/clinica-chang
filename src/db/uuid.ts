import { randomBytes } from "node:crypto";

/**
 * Generates an RFC 9562 UUIDv7 string (chronologically sortable, 48-bit ms timestamp + 74 bits of randomness).
 * Uses Node's cryptographically secure CSPRNG with zero external dependencies.
 */
export function generateUuidV7(nowMs: number = Date.now()): string {
  const bytes = randomBytes(16);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const timestamp = BigInt(Math.trunc(nowMs));
  // 48-bit big-endian Unix timestamp in milliseconds across bytes 0..5
  view.setUint32(0, Number((timestamp >> 16n) & 0xffffffffn), false);
  view.setUint16(4, Number(timestamp & 0xffffn), false);

  // Set version 7 (0111) in the high nibble of byte 6
  const byte6 = view.getUint8(6);
  view.setUint8(6, (byte6 & 0x0f) | 0x70);

  // Set RFC 9562 variant (10xx) in the top 2 bits of byte 8
  const byte8 = view.getUint8(8);
  view.setUint8(8, (byte8 & 0x3f) | 0x80);

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
