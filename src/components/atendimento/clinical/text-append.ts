/** Appends a dictated chunk to a text field, separated by a single space. */
export function appendDictatedText(current: string | null | undefined, chunk: string): string {
  const cleanChunk = chunk.trim();
  const base = current ?? "";
  if (cleanChunk.length === 0) {
    return base;
  }
  if (base.trim().length === 0) {
    return cleanChunk;
  }
  return /\s$/.test(base) ? `${base}${cleanChunk}` : `${base} ${cleanChunk}`;
}

/** Appends a line (for example a calculator result) to a text field, on its own line. */
export function appendObjectiveLine(current: string, line: string): string {
  const cleanLine = line.trim();
  if (cleanLine.length === 0) {
    return current;
  }
  if (current.trim().length === 0) {
    return cleanLine;
  }
  return current.endsWith("\n") ? `${current}${cleanLine}` : `${current}\n${cleanLine}`;
}
