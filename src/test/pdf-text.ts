import { inflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";

/**
 * Extracts decompressed PDF content stream text (decoding pdf-lib `<HEX> Tj` strings)
 * so tests can assert exact presence of medical data and total absence of segregated
 * psychological data (CFP Res. 01/2009).
 */
export async function extractPdfRawStreamText(pdfBytes: Uint8Array): Promise<string> {
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [];

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const filter = obj.dict.get(PDFName.of("Filter"));
      const raw = obj.getContents();
      let streamStr: string;
      if (filter !== undefined && filter.toString().includes("FlateDecode")) {
        try {
          streamStr = inflateSync(Buffer.from(raw)).toString("latin1");
        } catch {
          streamStr = Buffer.from(raw).toString("latin1");
        }
      } else {
        streamStr = Buffer.from(raw).toString("latin1");
      }

      chunks.push(streamStr);

      // Decode `<HEX> Tj` WinAnsi/Latin-1 text operators produced by pdf-lib
      const hexMatches = streamStr.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g);
      for (const match of hexMatches) {
        const hex = match[1];
        if (hex !== undefined && hex.length % 2 === 0) {
          chunks.push(Buffer.from(hex, "hex").toString("latin1"));
        }
      }
    }
  }

  return chunks.join("\n");
}
