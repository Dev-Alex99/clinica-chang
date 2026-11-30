import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import type { ClinicProfile } from "@/lib/env";
import { getClinicProfile } from "@/lib/env";

/**
 * Clínica Chang brand palette (CODING_STANDARDS.md / Brand Identity).
 * - Deep Slate Navy: #263547
 * - Coastal Aqua:    #9ED8DF
 */
const BRAND_NAVY: RGB = rgb(0x26 / 255, 0x35 / 255, 0x47 / 255);
const BRAND_AQUA: RGB = rgb(0x9e / 255, 0xd8 / 255, 0xdf / 255);
const TEXT_DARK: RGB = rgb(0x1e / 255, 0x29 / 255, 0x3b / 255);
const TEXT_MUTED: RGB = rgb(0x47 / 255, 0x55 / 255, 0x69 / 255);
const SURFACE_SOFT: RGB = rgb(0xf4 / 255, 0xf8 / 255, 0xfa / 255);
const BORDER_LIGHT: RGB = rgb(0xcb / 255, 0xd5 / 255, 0xe1 / 255);
const WHITE: RGB = rgb(1, 1, 1);

const PAGE_WIDTH = 595.28; // A4 portrait (pt)
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const FOOTER_SAFE_Y = 82;

const PNG_DATA_URL_PREFIX = "data:image/png;base64,";

export interface ConsentClinicProfile {
  readonly clinicName: string;
  readonly address: string;
  readonly city: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly cnpj: string | null;
  readonly cnes: string | null;
}

export interface RenderConsentTermPdfInput {
  readonly consentId: string;
  readonly templateKey: string;
  readonly title: string;
  readonly bodyText: string;
  readonly signerName: string;
  readonly signerCpf: string | null;
  readonly signerIp: string | null;
  readonly signatureDataUrl: string;
  readonly contentHash: string;
  readonly signedAt: Date;
  readonly patient: {
    readonly fullName: string;
    readonly socialName: string | null;
    readonly cpf: string | null;
    readonly birthDate: string;
  };
  readonly professional: {
    readonly fullName: string;
    readonly signatureTitlePt: string;
    readonly councilType: string;
    readonly councilNumber: string;
    readonly councilUf: string;
    readonly rqeNumber: string | null;
  };
  readonly clinic?: ConsentClinicProfile | undefined;
}

function sanitizeWinAnsi(input: string): string {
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

function formatCpfPtBr(cpf: string | null): string {
  if (cpf === null || cpf.trim().length === 0) {
    return "Não informado";
  }
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) {
    return cpf.trim();
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

function formatDatePtBr(rawDate: string): string {
  const trimmed = rawDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match === null) {
    return trimmed;
  }
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatCouncilRegistration(
  councilType: string,
  councilNumber: string,
  councilUf: string,
): string {
  const typeUpper = councilType.trim().toUpperCase();
  const ufUpper = councilUf.trim().toUpperCase();
  const num = councilNumber.trim();

  if (typeUpper === "CRP" && ufUpper === "BA") {
    return num.startsWith("03/") ? `CRP-${num}` : `CRP-03/${num}`;
  }
  return `${typeUpper}-${ufUpper} ${num}`;
}

function formatDateTimeBahiaPtBr(date: Date): string {
  const datePart = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);

  const timePart = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);

  return `${datePart} às ${timePart} (America/Bahia)`;
}

function formatFormalDateBahiaPtBr(date: Date): string {
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).formatToParts(date);

  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  const month = (parts.find((p) => p.type === "month")?.value ?? "janeiro").toLowerCase();
  const year = parts.find((p) => p.type === "year")?.value ?? "2026";

  return `${day} de ${month} de ${year}`;
}

function wrapParagraph(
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

function drawStethoscopeLogoMark(page: PDFPage, centerX: number, centerY: number): void {
  page.drawCircle({
    x: centerX,
    y: centerY,
    size: 18,
    color: WHITE,
    borderColor: BRAND_AQUA,
    borderWidth: 1.4,
  });

  page.drawCircle({ x: centerX - 6.5, y: centerY + 9, size: 1.9, color: BRAND_NAVY });
  page.drawCircle({ x: centerX + 6.5, y: centerY + 9, size: 1.9, color: BRAND_NAVY });

  page.drawLine({
    start: { x: centerX - 6.5, y: centerY + 9 },
    end: { x: centerX - 7.5, y: centerY + 2 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX - 7.5, y: centerY + 2 },
    end: { x: centerX - 4, y: centerY - 3 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX - 4, y: centerY - 3 },
    end: { x: centerX, y: centerY - 4.5 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });

  page.drawLine({
    start: { x: centerX + 6.5, y: centerY + 9 },
    end: { x: centerX + 7.5, y: centerY + 2 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX + 7.5, y: centerY + 2 },
    end: { x: centerX + 4, y: centerY - 3 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX + 4, y: centerY - 3 },
    end: { x: centerX, y: centerY - 4.5 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });

  page.drawLine({
    start: { x: centerX, y: centerY - 4.5 },
    end: { x: centerX, y: centerY - 9.5 },
    thickness: 1.8,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX, y: centerY - 9.5 },
    end: { x: centerX + 4.5, y: centerY - 11 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX + 4.5, y: centerY - 11 },
    end: { x: centerX + 8.5, y: centerY - 7.5 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX + 8.5, y: centerY - 7.5 },
    end: { x: centerX + 8.5, y: centerY - 3.5 },
    thickness: 1.7,
    color: BRAND_NAVY,
  });

  page.drawEllipse({
    x: centerX + 8.5,
    y: centerY - 1.5,
    xScale: 3.6,
    yScale: 3.6,
    color: BRAND_AQUA,
    borderColor: BRAND_NAVY,
    borderWidth: 1.6,
  });
  page.drawCircle({
    x: centerX + 8.5,
    y: centerY - 1.5,
    size: 1.2,
    color: BRAND_NAVY,
  });
}

function resolveEffectiveClinic(clinic?: ConsentClinicProfile): ConsentClinicProfile {
  const envDefaults: ClinicProfile = getClinicProfile();
  if (clinic === undefined) {
    return {
      clinicName: envDefaults.name,
      address: envDefaults.address,
      city: envDefaults.city,
      phone: envDefaults.phone ?? null,
      email: envDefaults.email ?? null,
      cnpj: envDefaults.cnpj,
      cnes: envDefaults.cnes ?? null,
    };
  }

  return {
    clinicName: clinic.clinicName.trim().length > 0 ? clinic.clinicName.trim() : envDefaults.name,
    address: clinic.address.trim().length > 0 ? clinic.address.trim() : envDefaults.address,
    city: clinic.city.trim().length > 0 ? clinic.city.trim() : envDefaults.city,
    phone:
      clinic.phone !== null && clinic.phone.trim().length > 0
        ? clinic.phone.trim()
        : (envDefaults.phone ?? null),
    email:
      clinic.email !== null && clinic.email.trim().length > 0
        ? clinic.email.trim()
        : (envDefaults.email ?? null),
    cnpj:
      clinic.cnpj !== null && clinic.cnpj.trim().length > 0
        ? clinic.cnpj.trim()
        : envDefaults.cnpj,
    cnes:
      clinic.cnes !== null && clinic.cnes.trim().length > 0
        ? clinic.cnes.trim()
        : (envDefaults.cnes ?? null),
  };
}

function buildClinicLegalLine(clinic: ConsentClinicProfile): string {
  const parts: string[] = [clinic.address];
  if (clinic.phone !== null) {
    parts.push(`Tel: ${clinic.phone}`);
  }
  if (clinic.email !== null) {
    parts.push(`E-mail: ${clinic.email}`);
  }
  if (clinic.cnpj !== null) {
    parts.push(`CNPJ: ${clinic.cnpj}`);
  }
  if (clinic.cnes !== null) {
    parts.push(`CNES: ${clinic.cnes}`);
  }
  return parts.join("  •  ");
}

function drawHeader(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  clinic: ConsentClinicProfile,
): number {
  const textStartX = MARGIN_X + 46;
  const legalFontSize = 7.5;
  const legalLineHeight = 10;
  const maxLegalWidth = PAGE_WIDTH - MARGIN_X - textStartX;
  const legalLines = wrapParagraph(
    buildClinicLegalLine(clinic),
    fontRegular,
    legalFontSize,
    maxLegalWidth,
  );
  const extraHeaderHeight = Math.max(0, legalLines.length - 1) * legalLineHeight;
  const headerHeight = 88 + extraHeaderHeight;
  const headerY = PAGE_HEIGHT - headerHeight;

  page.drawRectangle({
    x: 0,
    y: headerY,
    width: PAGE_WIDTH,
    height: headerHeight,
    color: BRAND_NAVY,
  });

  page.drawRectangle({
    x: 0,
    y: headerY - 6,
    width: PAGE_WIDTH,
    height: 6,
    color: BRAND_AQUA,
  });

  drawStethoscopeLogoMark(page, MARGIN_X + 18, headerY + headerHeight / 2);

  page.drawText(sanitizeWinAnsi(clinic.clinicName.toUpperCase()), {
    x: textStartX,
    y: PAGE_HEIGHT - 32,
    size: 17,
    font: fontBold,
    color: WHITE,
  });

  page.drawText(
    sanitizeWinAnsi("Medicina  •  Ultrassonografia  •  Alergologia  •  Psicologia"),
    {
      x: textStartX,
      y: PAGE_HEIGHT - 48,
      size: 8.5,
      font: fontRegular,
      color: BRAND_AQUA,
    },
  );

  let legalY = PAGE_HEIGHT - 63;
  for (const line of legalLines) {
    page.drawText(line, {
      x: textStartX,
      y: legalY,
      size: legalFontSize,
      font: fontRegular,
      color: WHITE,
    });
    legalY -= legalLineHeight;
  }

  const subtitleRight = sanitizeWinAnsi("Atendimento Clínico Multidisciplinar");
  const subtitleWidth = fontRegular.widthOfTextAtSize(subtitleRight, 8);
  page.drawText(subtitleRight, {
    x: PAGE_WIDTH - MARGIN_X - subtitleWidth,
    y: PAGE_HEIGHT - 32,
    size: 8,
    font: fontRegular,
    color: BRAND_AQUA,
  });

  return headerY - 26;
}

function drawFooter(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  clinic: ConsentClinicProfile,
  contentHash: string,
  pageNumber: number,
  totalPages: number,
): void {
  const lineY = 58;

  page.drawRectangle({
    x: MARGIN_X,
    y: lineY,
    width: CONTENT_WIDTH,
    height: 1.5,
    color: BRAND_AQUA,
  });

  const shortHash = contentHash.slice(0, 20).toUpperCase();
  page.drawText(sanitizeWinAnsi(`Hash de Verificação: ${shortHash}...`), {
    x: MARGIN_X,
    y: lineY - 13,
    size: 7.8,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const pageLabel = sanitizeWinAnsi(`Página ${pageNumber} de ${totalPages}`);
  const pageLabelWidth = fontRegular.widthOfTextAtSize(pageLabel, 8);
  page.drawText(pageLabel, {
    x: PAGE_WIDTH - MARGIN_X - pageLabelWidth,
    y: lineY - 13,
    size: 8,
    font: fontRegular,
    color: TEXT_MUTED,
  });

  const footerNoticeLines = wrapParagraph(
    `Termo de Consentimento Livre e Esclarecido assinado eletronicamente em ${clinic.clinicName}${clinic.cnpj !== null ? ` (CNPJ ${clinic.cnpj})` : ""}. Registro íntegro protegido por SHA-256 (LGPD - Lei nº 13.709/2018; Lei nº 14.063/2020).`,
    fontRegular,
    6.9,
    CONTENT_WIDTH,
  );

  let footerY = lineY - 24;
  for (const line of footerNoticeLines) {
    page.drawText(line, {
      x: MARGIN_X,
      y: footerY,
      size: 6.9,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    footerY -= 8.5;
  }
}

function decodePngDataUrl(dataUrl: string): Uint8Array {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new Error("Signature data URL must be a base64-encoded PNG image");
  }
  const base64Payload = dataUrl.slice(PNG_DATA_URL_PREFIX.length).trim();
  const decoded = Buffer.from(base64Payload, "base64");
  return new Uint8Array(decoded);
}

/**
 * Generates a branded, multi-page Clínica Chang TCLE PDF (`TERMO DE CONSENTIMENTO LIVRE E ESCLARECIDO`)
 * with the patient's embedded touch-drawn PNG signature and professional identification block.
 */
export async function renderConsentTermPdfBytes(
  input: RenderConsentTermPdfInput,
): Promise<Uint8Array> {
  const clinic = resolveEffectiveClinic(input.clinic);
  const pdfDoc = await PDFDocument.create();

  pdfDoc.setTitle(sanitizeWinAnsi(`TCLE - ${input.title} - ${clinic.clinicName}`));
  pdfDoc.setAuthor(sanitizeWinAnsi(input.professional.fullName));
  pdfDoc.setSubject(sanitizeWinAnsi("Termo de Consentimento Livre e Esclarecido"));
  pdfDoc.setCreator("Clínica Chang EHR");
  pdfDoc.setProducer("Clínica Chang TCLE PDF Engine");
  pdfDoc.setCreationDate(input.signedAt);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const signaturePngBytes = decodePngDataUrl(input.signatureDataUrl);
  const signatureImage = await pdfDoc.embedPng(signaturePngBytes);

  const pages: PDFPage[] = [];

  const createNewPage = (): { page: PDFPage; cursorY: number } => {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(page);
    const cursorY = drawHeader(page, fontRegular, fontBold, clinic);
    return { page, cursorY };
  };

  let { page, cursorY } = createNewPage();

  const ensureSpace = (neededHeight: number): void => {
    if (cursorY - neededHeight < FOOTER_SAFE_Y) {
      const next = createNewPage();
      page = next.page;
      cursorY = next.cursorY;
    }
  };

  // 1. Document Main Title Banner
  const mainTitle = sanitizeWinAnsi("TERMO DE CONSENTIMENTO LIVRE E ESCLARECIDO");
  const mainTitleWidth = fontBold.widthOfTextAtSize(mainTitle, 13.5);
  page.drawText(mainTitle, {
    x: (PAGE_WIDTH - mainTitleWidth) / 2,
    y: cursorY,
    size: 13.5,
    font: fontBold,
    color: BRAND_NAVY,
  });
  cursorY -= 8;

  page.drawRectangle({
    x: MARGIN_X + 90,
    y: cursorY,
    width: CONTENT_WIDTH - 180,
    height: 1.5,
    color: BRAND_AQUA,
  });
  cursorY -= 16;

  // Specific TCLE Subtitle (wrapped, centered)
  const subtitleLines = wrapParagraph(input.title.trim(), fontBold, 10.5, CONTENT_WIDTH - 24);
  for (const line of subtitleLines) {
    const lineWidth = fontBold.widthOfTextAtSize(line, 10.5);
    page.drawText(line, {
      x: (PAGE_WIDTH - lineWidth) / 2,
      y: cursorY,
      size: 10.5,
      font: fontBold,
      color: TEXT_DARK,
    });
    cursorY -= 14;
  }
  cursorY -= 6;

  // 2. Patient Identification Box
  const trimmedFullName = input.patient.fullName.trim();
  const trimmedSocialName = input.patient.socialName?.trim() ?? "";
  const hasDistinctSocialName =
    trimmedSocialName.length > 0 &&
    trimmedSocialName.toLowerCase() !== trimmedFullName.toLowerCase();
  const displayPatientName = hasDistinctSocialName ? trimmedSocialName : trimmedFullName;

  const cpfFormatted = formatCpfPtBr(input.patient.cpf);
  const birthFormatted = formatDatePtBr(input.patient.birthDate);

  const patientBoxHeight = hasDistinctSocialName ? 64 : 50;
  ensureSpace(patientBoxHeight + 16);

  const patientBoxBottomY = cursorY - patientBoxHeight;
  page.drawRectangle({
    x: MARGIN_X,
    y: patientBoxBottomY,
    width: CONTENT_WIDTH,
    height: patientBoxHeight,
    color: SURFACE_SOFT,
    borderColor: BORDER_LIGHT,
    borderWidth: 0.9,
  });

  let infoY = cursorY - 16;
  page.drawText(sanitizeWinAnsi(`Paciente: ${displayPatientName}`), {
    x: MARGIN_X + 12,
    y: infoY,
    size: 10,
    font: fontBold,
    color: BRAND_NAVY,
  });
  infoY -= 14;

  if (hasDistinctSocialName) {
    page.drawText(sanitizeWinAnsi(`Nome Civil: ${trimmedFullName}`), {
      x: MARGIN_X + 12,
      y: infoY,
      size: 8.8,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    infoY -= 14;
  }

  page.drawText(
    sanitizeWinAnsi(`CPF: ${cpfFormatted}   |   Data de Nascimento: ${birthFormatted}`),
    {
      x: MARGIN_X + 12,
      y: infoY,
      size: 8.8,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  cursorY = patientBoxBottomY - 18;

  // 3. Full Wrapped TCLE Body Text (multi-page)
  const bodyFontSize = 9.6;
  const bodyLineHeight = 13.8;
  const bodyLines = wrapParagraph(input.bodyText.trim(), fontRegular, bodyFontSize, CONTENT_WIDTH);

  for (const line of bodyLines) {
    if (line.length === 0) {
      cursorY -= 7;
      continue;
    }

    const isHeading = /^\d+\.\s+[A-ZÀ-Ú0-9\s/()\-]+$/.test(line);
    ensureSpace(isHeading ? bodyLineHeight * 2.5 : bodyLineHeight + 2);

    page.drawText(line, {
      x: MARGIN_X,
      y: cursorY,
      size: isHeading ? 9.8 : bodyFontSize,
      font: isHeading ? fontBold : fontRegular,
      color: isHeading ? BRAND_NAVY : TEXT_DARK,
    });
    cursorY -= isHeading ? 15.5 : bodyLineHeight;
  }

  cursorY -= 14;

  // 4. Patient Embedded Touch Signature Frame + Audit Metadata
  const sigSectionHeight = 178;
  const profSectionHeight = 98;
  ensureSpace(sigSectionHeight + 16);

  const sigBoxBottomY = cursorY - sigSectionHeight;
  page.drawRectangle({
    x: MARGIN_X,
    y: sigBoxBottomY,
    width: CONTENT_WIDTH,
    height: sigSectionHeight,
    color: SURFACE_SOFT,
    borderColor: BRAND_NAVY,
    borderWidth: 1,
  });

  // Frame Header
  page.drawRectangle({
    x: MARGIN_X,
    y: cursorY - 22,
    width: CONTENT_WIDTH,
    height: 22,
    color: BRAND_NAVY,
  });

  page.drawText(
    sanitizeWinAnsi("ASSINATURA ELETRÔNICA DO PACIENTE / RESPONSÁVEL LEGAL"),
    {
      x: MARGIN_X + 12,
      y: cursorY - 14.5,
      size: 8.5,
      font: fontBold,
      color: WHITE,
    },
  );

  // Inner white signature canvas frame
  const canvasPaddingX = 14;
  const canvasWidth = 220;
  const canvasHeight = 76;
  const canvasX = MARGIN_X + canvasPaddingX;
  const canvasY = cursorY - 22 - 12 - canvasHeight;

  page.drawRectangle({
    x: canvasX,
    y: canvasY,
    width: canvasWidth,
    height: canvasHeight,
    color: WHITE,
    borderColor: BORDER_LIGHT,
    borderWidth: 0.8,
  });

  // Draw signature image scaled cleanly inside the white canvas
  const innerPad = 6;
  const maxImgW = canvasWidth - innerPad * 2;
  const maxImgH = canvasHeight - innerPad * 2;
  const imgDims = signatureImage.scale(1);
  const safeImgW = Math.max(1, imgDims.width);
  const safeImgH = Math.max(1, imgDims.height);
  const scale = Math.min(maxImgW / safeImgW, maxImgH / safeImgH);
  const drawW = safeImgW * scale;
  const drawH = safeImgH * scale;
  const drawX = canvasX + (canvasWidth - drawW) / 2;
  const drawY = canvasY + (canvasHeight - drawH) / 2;

  page.drawImage(signatureImage, {
    x: drawX,
    y: drawY,
    width: drawW,
    height: drawH,
  });

  // Baseline inside canvas
  page.drawLine({
    start: { x: canvasX + 12, y: canvasY + 10 },
    end: { x: canvasX + canvasWidth - 12, y: canvasY + 10 },
    thickness: 0.5,
    color: BORDER_LIGHT,
  });

  // Metadata column to the right of the signature canvas
  const metaX = canvasX + canvasWidth + 16;
  const metaMaxWidth = MARGIN_X + CONTENT_WIDTH - metaX - 12;
  let metaY = cursorY - 38;

  const signerCpfFormatted = formatCpfPtBr(input.signerCpf);
  const signedAtFormatted = formatDateTimeBahiaPtBr(input.signedAt);
  const signerIpLabel =
    input.signerIp !== null && input.signerIp.trim().length > 0
      ? input.signerIp.trim()
      : "Não registrado";

  const metaEntries: Array<{ readonly label: string; readonly value: string }> = [
    { label: "Assinado por", value: input.signerName.trim() },
    { label: "CPF", value: signerCpfFormatted },
    { label: "Data/Hora (America/Bahia)", value: signedAtFormatted },
    { label: "IP", value: signerIpLabel },
  ];

  for (const entry of metaEntries) {
    const labelText = sanitizeWinAnsi(`${entry.label}:`);
    page.drawText(labelText, {
      x: metaX,
      y: metaY,
      size: 7.8,
      font: fontBold,
      color: BRAND_NAVY,
    });
    metaY -= 10.5;

    const valueLines = wrapParagraph(entry.value, fontRegular, 8.3, metaMaxWidth);
    for (const valLine of valueLines) {
      page.drawText(valLine, {
        x: metaX,
        y: metaY,
        size: 8.3,
        font: fontRegular,
        color: TEXT_DARK,
      });
      metaY -= 10.5;
    }
    metaY -= 2;
  }

  // Full SHA-256 verification hash bar at the bottom of the signature frame
  const hashLabelY = sigBoxBottomY + 34;
  page.drawLine({
    start: { x: MARGIN_X + 12, y: hashLabelY + 12 },
    end: { x: MARGIN_X + CONTENT_WIDTH - 12, y: hashLabelY + 12 },
    thickness: 0.6,
    color: BORDER_LIGHT,
  });

  page.drawText(sanitizeWinAnsi("Hash de Verificação (SHA-256):"), {
    x: MARGIN_X + 14,
    y: hashLabelY,
    size: 7.5,
    font: fontBold,
    color: BRAND_NAVY,
  });

  page.drawText(sanitizeWinAnsi(input.contentHash), {
    x: MARGIN_X + 14,
    y: hashLabelY - 11.5,
    size: 7.2,
    font: fontRegular,
    color: TEXT_MUTED,
  });

  page.drawText(
    sanitizeWinAnsi(
      `Identificador do Termo: ${input.consentId}  •  Aceite expresso registrado eletronicamente.`,
    ),
    {
      x: MARGIN_X + 14,
      y: hashLabelY - 22.5,
      size: 7.1,
      font: fontRegular,
      color: TEXT_MUTED,
    },
  );

  cursorY = sigBoxBottomY - 22;

  // 5. Location/Date & Professional Signature Block
  ensureSpace(profSectionHeight);

  const cityDateText = sanitizeWinAnsi(`${clinic.city}, ${formatFormalDateBahiaPtBr(input.signedAt)}.`);
  const cityDateWidth = fontRegular.widthOfTextAtSize(cityDateText, 9.5);
  page.drawText(cityDateText, {
    x: (PAGE_WIDTH - cityDateWidth) / 2,
    y: cursorY,
    size: 9.5,
    font: fontRegular,
    color: TEXT_DARK,
  });

  cursorY -= 38;

  const sigLineWidth = 260;
  const sigLineX = (PAGE_WIDTH - sigLineWidth) / 2;
  page.drawLine({
    start: { x: sigLineX, y: cursorY },
    end: { x: sigLineX + sigLineWidth, y: cursorY },
    thickness: 0.9,
    color: BRAND_NAVY,
  });

  const profName = sanitizeWinAnsi(input.professional.fullName.trim());
  const profNameWidth = fontBold.widthOfTextAtSize(profName, 9.8);
  page.drawText(profName, {
    x: (PAGE_WIDTH - profNameWidth) / 2,
    y: cursorY - 14,
    size: 9.8,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const councilText = formatCouncilRegistration(
    input.professional.councilType,
    input.professional.councilNumber,
    input.professional.councilUf,
  );
  const rqeSuffix =
    input.professional.rqeNumber !== null && input.professional.rqeNumber.trim().length > 0
      ? `  •  RQE ${input.professional.rqeNumber.trim()}`
      : "";
  const credentialsLine = sanitizeWinAnsi(`${councilText}${rqeSuffix}`);
  const credentialsWidth = fontRegular.widthOfTextAtSize(credentialsLine, 8.6);
  page.drawText(credentialsLine, {
    x: (PAGE_WIDTH - credentialsWidth) / 2,
    y: cursorY - 27,
    size: 8.6,
    font: fontRegular,
    color: TEXT_DARK,
  });

  const titleLine = sanitizeWinAnsi(input.professional.signatureTitlePt.trim());
  if (titleLine.length > 0) {
    const titleLineWidth = fontRegular.widthOfTextAtSize(titleLine, 8.2);
    page.drawText(titleLine, {
      x: (PAGE_WIDTH - titleLineWidth) / 2,
      y: cursorY - 39,
      size: 8.2,
      font: fontRegular,
      color: TEXT_MUTED,
    });
  }

  // 6. Draw Footers with Page Numbers on All Pages
  const totalPages = pages.length;
  for (let idx = 0; idx < totalPages; idx += 1) {
    const targetPage = pages[idx];
    if (targetPage === undefined) {
      continue;
    }
    drawFooter(targetPage, fontRegular, fontBold, clinic, input.contentHash, idx + 1, totalPages);
  }

  return pdfDoc.save();
}
