import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import type { PaymentMethod, PaymentStatus } from "@/db/schema/enums";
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
const DANGER_BG: RGB = rgb(0xfe / 255, 0xf2 / 255, 0xf2 / 255);
const DANGER_TEXT: RGB = rgb(0x99 / 255, 0x1b / 255, 0x1b / 255);
const WHITE: RGB = rgb(1, 1, 1);

const PAGE_WIDTH = 595.28; // A4 portrait (pt)
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

export const PAYMENT_METHOD_LABELS_PT: Readonly<Record<PaymentMethod, string>> = {
  PIX: "PIX",
  CREDIT_CARD: "Cartão de Crédito",
  DEBIT_CARD: "Cartão de Débito",
  CASH: "Dinheiro",
  TRANSFER: "Transferência Bancária",
};

export const PAYMENT_STATUS_LABELS_PT: Readonly<Record<PaymentStatus, string>> = {
  PAID: "Pago",
  PENDING: "Pendente",
  CANCELLED: "Cancelado",
};

export interface ReceiptClinicProfile {
  readonly clinicName: string;
  readonly address: string;
  readonly city: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly cnpj: string | null;
  readonly cnes: string | null;
}

export interface RenderPaymentReceiptPdfInput {
  readonly receiptNumber: string;
  readonly serviceName: string;
  readonly amountCents: number;
  readonly paymentMethod: PaymentMethod;
  readonly status: PaymentStatus;
  readonly notes: string | null;
  readonly paidAt: Date;
  readonly cancelledAt?: Date | null | undefined;
  readonly cancellationReason?: string | null | undefined;
  readonly patient: {
    readonly fullName: string;
    readonly socialName: string | null;
    readonly cpf: string | null;
  };
  readonly receivedByName: string;
  readonly clinic?: ReceiptClinicProfile | undefined;
}

/**
 * Formats integer cents into Brazilian Real currency string (e.g. `15000` -> `R$ 150,00`).
 * Uses ASCII space so PDF WinAnsi rendering and CSV exports stay clean.
 */
export function formatBrlCents(amountCents: number): string {
  const isNegative = amountCents < 0;
  const absCents = Math.abs(Math.round(amountCents));
  const reais = Math.floor(absCents / 100);
  const cents = absCents % 100;
  const reaisFormatted = reais
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const centsFormatted = cents.toString().padStart(2, "0");
  return `${isNegative ? "-" : ""}R$ ${reaisFormatted},${centsFormatted}`;
}

/**
 * Formats integer cents as Brazilian decimal without currency prefix (e.g. `15000` -> `150,00`).
 */
export function formatBrlDecimalCents(amountCents: number): string {
  const isNegative = amountCents < 0;
  const absCents = Math.abs(Math.round(amountCents));
  const reais = Math.floor(absCents / 100);
  const cents = absCents % 100;
  const reaisFormatted = reais
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const centsFormatted = cents.toString().padStart(2, "0");
  return `${isNegative ? "-" : ""}${reaisFormatted},${centsFormatted}`;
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
  if (cpf === null) {
    return "Não informado";
  }
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) {
    return cpf;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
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
    hour12: false,
  }).format(date);

  return `${datePart} às ${timePart} (Horário da Bahia)`;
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

function resolveEffectiveClinic(clinic?: ReceiptClinicProfile): ReceiptClinicProfile {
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
    phone: clinic.phone !== null && clinic.phone.trim().length > 0 ? clinic.phone.trim() : (envDefaults.phone ?? null),
    email: clinic.email !== null && clinic.email.trim().length > 0 ? clinic.email.trim() : (envDefaults.email ?? null),
    cnpj: clinic.cnpj !== null && clinic.cnpj.trim().length > 0 ? clinic.cnpj.trim() : envDefaults.cnpj,
    cnes: clinic.cnes !== null && clinic.cnes.trim().length > 0 ? clinic.cnes.trim() : (envDefaults.cnes ?? null),
  };
}

function buildClinicLegalLine(clinic: ReceiptClinicProfile): string {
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

function resolvePatientDisplayName(patient: RenderPaymentReceiptPdfInput["patient"]): string {
  const social = patient.socialName?.trim() ?? "";
  if (social.length > 0 && social.toLowerCase() !== patient.fullName.trim().toLowerCase()) {
    return `${social} (${patient.fullName.trim()})`;
  }
  return patient.fullName.trim();
}

/**
 * Generates an official, branded Clínica Chang payment receipt PDF (`RECIBO DE PAGAMENTO`)
 * using `pdf-lib` with Pau Brasil / CNPJ fallback settings.
 */
export async function renderPaymentReceiptPdf(
  input: RenderPaymentReceiptPdfInput,
): Promise<Uint8Array> {
  const clinic = resolveEffectiveClinic(input.clinic);
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(sanitizeWinAnsi(`Recibo ${input.receiptNumber} - ${clinic.clinicName}`));
  pdfDoc.setAuthor(sanitizeWinAnsi(clinic.clinicName));
  pdfDoc.setSubject(sanitizeWinAnsi("Recibo de Pagamento - Atendimento Particular"));
  pdfDoc.setCreator("Clínica Chang");
  pdfDoc.setCreationDate(input.paidAt);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);

  // 1. Header Band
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

  let cursorY = headerY - 34;

  // 2. Title & Receipt Number Banner
  const titleText = sanitizeWinAnsi("RECIBO DE PAGAMENTO");
  page.drawText(titleText, {
    x: MARGIN_X,
    y: cursorY,
    size: 16,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const receiptBadgeText = sanitizeWinAnsi(`Recibo Nº ${input.receiptNumber}`);
  const receiptBadgeWidth = fontBold.widthOfTextAtSize(receiptBadgeText, 10.5) + 20;
  const receiptBadgeX = PAGE_WIDTH - MARGIN_X - receiptBadgeWidth;

  page.drawRectangle({
    x: receiptBadgeX,
    y: cursorY - 5,
    width: receiptBadgeWidth,
    height: 24,
    color: SURFACE_SOFT,
    borderColor: BRAND_AQUA,
    borderWidth: 1.2,
  });

  page.drawText(receiptBadgeText, {
    x: receiptBadgeX + 10,
    y: cursorY + 3,
    size: 10.5,
    font: fontBold,
    color: BRAND_NAVY,
  });

  cursorY -= 14;
  page.drawRectangle({
    x: MARGIN_X,
    y: cursorY,
    width: CONTENT_WIDTH,
    height: 1.5,
    color: BRAND_AQUA,
  });

  cursorY -= 20;

  // Optional Cancelled Banner
  if (input.status === "CANCELLED") {
    const cancelReason =
      input.cancellationReason !== undefined &&
      input.cancellationReason !== null &&
      input.cancellationReason.trim().length > 0
        ? ` Motivo: ${input.cancellationReason.trim()}`
        : "";
    const cancelDate =
      input.cancelledAt !== undefined && input.cancelledAt !== null
        ? ` em ${formatDateTimeBahiaPtBr(input.cancelledAt)}`
        : "";
    const cancelLines = wrapParagraph(
      `RECIBO CANCELADO${cancelDate}.${cancelReason}`,
      fontBold,
      9.5,
      CONTENT_WIDTH - 24,
    );
    const boxHeight = cancelLines.length * 13 + 16;

    page.drawRectangle({
      x: MARGIN_X,
      y: cursorY - boxHeight,
      width: CONTENT_WIDTH,
      height: boxHeight,
      color: DANGER_BG,
      borderColor: DANGER_TEXT,
      borderWidth: 1,
    });

    let cancelY = cursorY - 16;
    for (const line of cancelLines) {
      page.drawText(line, {
        x: MARGIN_X + 12,
        y: cancelY,
        size: 9.5,
        font: fontBold,
        color: DANGER_TEXT,
      });
      cancelY -= 13;
    }

    cursorY -= boxHeight + 18;
  }

  // 3. Amount Highlight Box
  const amountFormatted = formatBrlCents(input.amountCents);
  const methodPt = PAYMENT_METHOD_LABELS_PT[input.paymentMethod];
  const statusPt = PAYMENT_STATUS_LABELS_PT[input.status];
  const paidAtFormatted = formatDateTimeBahiaPtBr(input.paidAt);

  const summaryBoxHeight = 64;
  page.drawRectangle({
    x: MARGIN_X,
    y: cursorY - summaryBoxHeight,
    width: CONTENT_WIDTH,
    height: summaryBoxHeight,
    color: SURFACE_SOFT,
    borderColor: BORDER_LIGHT,
    borderWidth: 1,
  });

  page.drawText(sanitizeWinAnsi("VALOR RECEBIDO"), {
    x: MARGIN_X + 16,
    y: cursorY - 20,
    size: 8.5,
    font: fontBold,
    color: TEXT_MUTED,
  });

  page.drawText(sanitizeWinAnsi(amountFormatted), {
    x: MARGIN_X + 16,
    y: cursorY - 46,
    size: 20,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const rightMetaX = MARGIN_X + CONTENT_WIDTH * 0.52;
  page.drawText(sanitizeWinAnsi(`Forma de Pagamento: ${methodPt}`), {
    x: rightMetaX,
    y: cursorY - 22,
    size: 9.5,
    font: fontBold,
    color: TEXT_DARK,
  });

  page.drawText(sanitizeWinAnsi(`Status: ${statusPt}`), {
    x: rightMetaX,
    y: cursorY - 37,
    size: 9,
    font: fontRegular,
    color: TEXT_MUTED,
  });

  page.drawText(sanitizeWinAnsi(`Data/Hora: ${paidAtFormatted}`), {
    x: rightMetaX,
    y: cursorY - 51,
    size: 8.5,
    font: fontRegular,
    color: TEXT_MUTED,
  });

  cursorY -= summaryBoxHeight + 24;

  // 4. Formal Declaration Paragraph
  const patientDisplay = resolvePatientDisplayName(input.patient);
  const patientCpf = formatCpfPtBr(input.patient.cpf);
  const declarationText = `Recebemos de ${patientDisplay}, portador(a) do CPF ${patientCpf}, a importância de ${amountFormatted}, referente ao serviço particular de "${input.serviceName.trim()}", liquidado por meio de ${methodPt}.`;

  const declarationLines = wrapParagraph(declarationText, fontRegular, 10.5, CONTENT_WIDTH);
  for (const line of declarationLines) {
    page.drawText(line, {
      x: MARGIN_X,
      y: cursorY,
      size: 10.5,
      font: fontRegular,
      color: TEXT_DARK,
    });
    cursorY -= 16;
  }

  cursorY -= 14;

  // 5. Structured Details Card (Patient, Service, Clinic, Notes)
  const detailRows: Array<{ readonly label: string; readonly value: string }> = [
    { label: "Paciente", value: patientDisplay },
    { label: "CPF do Paciente", value: patientCpf },
    { label: "Serviço / Procedimento", value: input.serviceName.trim() },
    { label: "Forma de Pagamento", value: methodPt },
    { label: "Valor Pago", value: amountFormatted },
    { label: "Emitente", value: `${clinic.clinicName}${clinic.cnpj !== null ? ` — CNPJ ${clinic.cnpj}` : ""}` },
    { label: "Endereço da Clínica", value: clinic.address },
    { label: "Recebido por", value: input.receivedByName.trim() },
  ];

  if (input.notes !== null && input.notes.trim().length > 0) {
    detailRows.push({ label: "Observações", value: input.notes.trim() });
  }

  const labelColWidth = 148;
  const valueColWidth = CONTENT_WIDTH - labelColWidth - 24;
  const rowFontSize = 9.2;
  const rowLineHeight = 13;

  const renderedRows = detailRows.map((row) => ({
    label: sanitizeWinAnsi(row.label),
    valueLines: wrapParagraph(row.value, fontRegular, rowFontSize, valueColWidth),
  }));

  const detailsBoxHeight =
    renderedRows.reduce((acc, row) => acc + Math.max(1, row.valueLines.length) * rowLineHeight + 8, 0) +
    14;

  page.drawRectangle({
    x: MARGIN_X,
    y: cursorY - detailsBoxHeight,
    width: CONTENT_WIDTH,
    height: detailsBoxHeight,
    color: WHITE,
    borderColor: BORDER_LIGHT,
    borderWidth: 1,
  });

  let rowY = cursorY - 18;
  for (let i = 0; i < renderedRows.length; i += 1) {
    const row = renderedRows[i];
    if (row === undefined) {
      continue;
    }

    page.drawText(row.label, {
      x: MARGIN_X + 12,
      y: rowY,
      size: rowFontSize,
      font: fontBold,
      color: BRAND_NAVY,
    });

    let lineY = rowY;
    for (const valLine of row.valueLines) {
      page.drawText(valLine, {
        x: MARGIN_X + 12 + labelColWidth,
        y: lineY,
        size: rowFontSize,
        font: fontRegular,
        color: TEXT_DARK,
      });
      lineY -= rowLineHeight;
    }

    rowY -= Math.max(1, row.valueLines.length) * rowLineHeight + 8;

    if (i < renderedRows.length - 1) {
      page.drawLine({
        start: { x: MARGIN_X + 12, y: rowY + 12 },
        end: { x: MARGIN_X + CONTENT_WIDTH - 12, y: rowY + 12 },
        thickness: 0.5,
        color: BORDER_LIGHT,
      });
    }
  }

  cursorY -= detailsBoxHeight + 34;

  // 6. Location, Date & Receiver Signature Line
  const cityDateText = sanitizeWinAnsi(`${clinic.city}, ${formatFormalDateBahiaPtBr(input.paidAt)}.`);
  const cityDateWidth = fontRegular.widthOfTextAtSize(cityDateText, 10);
  page.drawText(cityDateText, {
    x: (PAGE_WIDTH - cityDateWidth) / 2,
    y: cursorY,
    size: 10,
    font: fontRegular,
    color: TEXT_DARK,
  });

  cursorY -= 54;

  const sigLineWidth = 260;
  const sigLineX = (PAGE_WIDTH - sigLineWidth) / 2;
  page.drawLine({
    start: { x: sigLineX, y: cursorY },
    end: { x: sigLineX + sigLineWidth, y: cursorY },
    thickness: 1,
    color: BRAND_NAVY,
  });

  const receiverNameText = sanitizeWinAnsi(input.receivedByName.trim());
  const receiverNameWidth = fontBold.widthOfTextAtSize(receiverNameText, 10);
  page.drawText(receiverNameText, {
    x: (PAGE_WIDTH - receiverNameWidth) / 2,
    y: cursorY - 15,
    size: 10,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const clinicSigSub = sanitizeWinAnsi(
    clinic.cnpj !== null ? `${clinic.clinicName}  •  CNPJ ${clinic.cnpj}` : clinic.clinicName,
  );
  const clinicSigSubWidth = fontRegular.widthOfTextAtSize(clinicSigSub, 8.5);
  page.drawText(clinicSigSub, {
    x: (PAGE_WIDTH - clinicSigSubWidth) / 2,
    y: cursorY - 28,
    size: 8.5,
    font: fontRegular,
    color: TEXT_MUTED,
  });

  // 7. Footer
  const footerLineY = 58;
  page.drawRectangle({
    x: MARGIN_X,
    y: footerLineY,
    width: CONTENT_WIDTH,
    height: 1.5,
    color: BRAND_AQUA,
  });

  page.drawText(sanitizeWinAnsi(`Recibo Nº ${input.receiptNumber}`), {
    x: MARGIN_X,
    y: footerLineY - 14,
    size: 8.2,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const footerNotice = wrapParagraph(
    `Comprovante de pagamento particular emitido eletronicamente por ${clinic.clinicName}${clinic.cnpj !== null ? ` (CNPJ ${clinic.cnpj})` : ""}. Este recibo não substitui Nota Fiscal de Serviços Eletrônica (NFS-e) quando exigida.`,
    fontRegular,
    7.2,
    CONTENT_WIDTH,
  );

  let footerY = footerLineY - 26;
  for (const line of footerNotice) {
    page.drawText(line, {
      x: MARGIN_X,
      y: footerY,
      size: 7.2,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    footerY -= 9;
  }

  return pdfDoc.save();
}
