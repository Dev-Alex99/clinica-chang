import type { PDFDocument, PDFFont, PDFImage, PDFPage } from "pdf-lib";
import { MAX_REPORT_PDF_IMAGES } from "@/lib/clinical/report-images/report-image-schemas";
import type { PdfReportImage } from "@/lib/clinical/report-images/report-images-pdf-source";
import {
  BORDER_LIGHT,
  BRAND_NAVY,
  CONTENT_WIDTH,
  FOOTER_SAFE_Y,
  MARGIN_X,
  PAGE_WIDTH,
  sanitizeWinAnsi,
  TEXT_DARK,
  wrapParagraph,
} from "./pdf-primitives";

/** The tallest an image is drawn: two fit on a page with their captions. */
const MAX_IMAGE_HEIGHT = 270;
const CAPTION_SIZE = 9;
const CAPTION_LINE_HEIGHT = 12;

/** A new page with the document's header, and where its body starts. */
export type NewPdfPage = () => { readonly page: PDFPage; readonly cursorY: number };

async function embed(pdfDoc: PDFDocument, image: PdfReportImage): Promise<PDFImage> {
  return image.mimeType === "image/png"
    ? pdfDoc.embedPng(image.bytes)
    : pdfDoc.embedJpg(image.bytes);
}

function captionLines(index: number, image: PdfReportImage, font: PDFFont): string[] {
  const caption =
    image.caption === null
      ? `Figura ${String(index + 1)}`
      : `Figura ${String(index + 1)} - ${image.caption}`;
  return wrapParagraph(caption, font, CAPTION_SIZE, CONTENT_WIDTH);
}

/**
 * Appends the laudo's chosen images (spec 04, D8) on pages of their own after the signature, under
 * "Imagens do exame", each scaled to the page and numbered with its caption. JPEGs are embedded as
 * they are (already compressed by the browser), and never more than {@link MAX_REPORT_PDF_IMAGES}.
 */
export async function appendReportImagePages(
  pdfDoc: PDFDocument,
  images: readonly PdfReportImage[],
  newPage: NewPdfPage,
  fonts: { readonly regular: PDFFont; readonly bold: PDFFont },
): Promise<void> {
  const chosen = images.slice(0, MAX_REPORT_PDF_IMAGES);
  if (chosen.length === 0) {
    return;
  }
  let { page, cursorY } = newPage();
  page.drawText(sanitizeWinAnsi("IMAGENS DO EXAME"), {
    x: MARGIN_X,
    y: cursorY,
    size: 9,
    font: fonts.bold,
    color: BRAND_NAVY,
  });
  cursorY -= 18;

  for (const [index, image] of chosen.entries()) {
    const embedded = await embed(pdfDoc, image);
    const scale = Math.min(CONTENT_WIDTH / embedded.width, MAX_IMAGE_HEIGHT / embedded.height, 1);
    const width = embedded.width * scale;
    const height = embedded.height * scale;
    const lines = captionLines(index, image, fonts.regular);
    const needed = height + 8 + lines.length * CAPTION_LINE_HEIGHT + 16;
    if (cursorY - needed < FOOTER_SAFE_Y) {
      ({ page, cursorY } = newPage());
    }
    const x = (PAGE_WIDTH - width) / 2;
    page.drawImage(embedded, { x, y: cursorY - height, width, height });
    page.drawRectangle({
      x,
      y: cursorY - height,
      width,
      height,
      borderColor: BORDER_LIGHT,
      borderWidth: 0.6,
    });
    cursorY -= height + 8 + CAPTION_SIZE;
    for (const line of lines) {
      page.drawText(line, {
        x: MARGIN_X,
        y: cursorY,
        size: CAPTION_SIZE,
        font: fonts.regular,
        color: TEXT_DARK,
      });
      cursorY -= CAPTION_LINE_HEIGHT;
    }
    cursorY -= 16;
  }
}
