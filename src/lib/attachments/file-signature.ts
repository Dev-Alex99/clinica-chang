const SIGNATURES: Readonly<Record<string, (data: Uint8Array) => boolean>> = {
  "image/jpeg": (data) => startsWith(data, [0xff, 0xd8, 0xff]),
  "image/png": (data) => startsWith(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/webp": (data) =>
    startsWith(data, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(data.subarray(8), [0x57, 0x45, 0x42, 0x50]),
  "application/pdf": (data) => startsWith(data, [0x25, 0x50, 0x44, 0x46, 0x2d]),
};

function startsWith(data: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((byte, index) => data[index] === byte);
}

/** Checks that the file content matches the MIME type declared by the client. */
export function matchesFileSignature(data: Uint8Array, mimeType: string): boolean {
  return SIGNATURES[mimeType]?.(data) ?? false;
}
