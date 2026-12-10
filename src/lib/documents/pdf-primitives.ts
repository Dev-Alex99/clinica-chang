import { rgb } from "pdf-lib";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";

/** Drawing primitives shared by the clinical document PDFs. */

/**
 * Clínica Chang brand palette (CODING_STANDARDS.md / Brand Identity).
 * - Deep Slate Navy: #263547
 * - Coastal Aqua:    #9ED8DF
 */
export const BRAND_NAVY: RGB = rgb(0x26 / 255, 0x35 / 255, 0x47 / 255);
export const BRAND_AQUA: RGB = rgb(0x9e / 255, 0xd8 / 255, 0xdf / 255);
export const TEXT_DARK: RGB = rgb(0x1e / 255, 0x29 / 255, 0x3b / 255);
export const TEXT_MUTED: RGB = rgb(0x47 / 255, 0x55 / 255, 0x69 / 255);
export const SURFACE_SOFT: RGB = rgb(0xf4 / 255, 0xf8 / 255, 0xfa / 255);
export const BORDER_LIGHT: RGB = rgb(0xcb / 255, 0xd5 / 255, 0xe1 / 255);
export const WHITE: RGB = rgb(1, 1, 1);

export const PAGE_WIDTH = 595.28; // A4 portrait (pt)
export const PAGE_HEIGHT = 841.89;
export const MARGIN_X = 48;
export const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
export const FOOTER_SAFE_Y = 80;

/**
 * Standard PDF Type1 fonts use WinAnsi encoding (CP1252).
 * Preserves all Portuguese Latin-1 diacritics while safely replacing
 * unsupported Unicode symbols (e.g., emojis) so PDF generation never throws.
 */
export function sanitizeWinAnsi(input: string): string {
  const normalized = input
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\t/g, "    ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, " - ")
    .replace(/\u2022/g, "\u00B7")
    .replace(/\u00A0/g, " ");

  let result = "";
  for (const char of normalized) {
    const code = char.codePointAt(0);
    if (code === undefined) {
      continue;
    }
    if (code === 0x0a || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      result += char;
    } else {
      result += "?";
    }
  }
  return result;
}

export function wrapParagraph(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const safe = sanitizeWinAnsi(text);
  const rawLines = safe.split("\n");
  const wrapped: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trimEnd();
    if (trimmed.length === 0) {
      wrapped.push("");
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = "";

    for (const word of words) {
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current.length > 0) {
          wrapped.push(current);
          current = word;
        } else {
          let chunk = "";
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk.length > 0) {
                wrapped.push(chunk);
              }
              chunk = ch;
            }
          }
          current = chunk;
        }
      }
    }

    if (current.length > 0) {
      wrapped.push(current);
    }
  }

  return wrapped;
}

export function drawNoticeCallout(
  page: PDFPage,
  fontRegular: PDFFont,
  cursorY: number,
  text: string,
): number {
  const fontSize = 8.5;
  const lineHeight = 12;
  const paddingX = 12;
  const paddingY = 8;
  const lines = wrapParagraph(text, fontRegular, fontSize, CONTENT_WIDTH - paddingX * 2);
  const boxHeight = lines.length * lineHeight + paddingY * 2;
  const boxBottomY = cursorY - boxHeight;

  page.drawRectangle({
    x: MARGIN_X,
    y: boxBottomY,
    width: CONTENT_WIDTH,
    height: boxHeight,
    color: SURFACE_SOFT,
    borderColor: BORDER_LIGHT,
    borderWidth: 0.7,
  });

  let textY = cursorY - paddingY - fontSize + 1;
  for (const line of lines) {
    page.drawText(line, {
      x: MARGIN_X + paddingX,
      y: textY,
      size: fontSize,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    textY -= lineHeight;
  }

  return boxBottomY - 14;
}

export function drawViaBadge(
  page: PDFPage,
  fontBold: PDFFont,
  cursorY: number,
  label: string,
): number {
  const badgeHeight = 20;
  const badgeBottomY = cursorY - badgeHeight;

  page.drawRectangle({
    x: MARGIN_X,
    y: badgeBottomY,
    width: CONTENT_WIDTH,
    height: badgeHeight,
    color: BRAND_NAVY,
    borderColor: BRAND_AQUA,
    borderWidth: 1,
  });

  const safeLabel = sanitizeWinAnsi(label);
  const labelWidth = fontBold.widthOfTextAtSize(safeLabel, 8.5);
  page.drawText(safeLabel, {
    x: (PAGE_WIDTH - labelWidth) / 2,
    y: badgeBottomY + 6.5,
    size: 8.5,
    font: fontBold,
    color: WHITE,
  });

  return badgeBottomY - 14;
}
