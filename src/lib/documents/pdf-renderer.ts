import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import { getClinicProfile } from "@/lib/env";
import type { ClinicProfile } from "@/lib/env";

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
const FOOTER_SAFE_Y = 74;

const CFM_CID10_AUTH_TEXT =
  "Autorizo expressamente a inserção do código CID-10 neste atestado, nos termos da Resolução CFM nº 1.658/2002.";

const CBR_CORRELATION_DISCLAIMER =
  "Este exame é método complementar de diagnóstico e deve ser interpretado pelo médico assistente em correlação com os dados clínicos e demais exames do paciente.";

const CFP_DECLARATION_NOTICE =
  "Declaração emitida conforme Resolução CFP nº 06/2019, sem registro de diagnóstico, sintomas ou estados psicológicos.";

export const DOCUMENT_TITLE_PT: Readonly<Record<ClinicalDocumentType, string>> = {
  PRESCRIPTION: "RECEITUÁRIO MÉDICO",
  MEDICAL_CERTIFICATE: "ATESTADO MÉDICO",
  REFERRAL: "ENCAMINHAMENTO",
  EXAM_REQUEST: "SOLICITAÇÃO DE EXAMES",
  ULTRASOUND_REPORT: "LAUDO DE ULTRASSONOGRAFIA",
  PSYCHOLOGY_DECLARATION: "DECLARAÇÃO PSICOLÓGICA",
};

export interface PdfPrescriptionItem {
  readonly medication: string;
  readonly dosage?: string | undefined;
  readonly route?: string | undefined;
  readonly quantity?: string | undefined;
  readonly frequency?: string | undefined;
  readonly duration?: string | undefined;
  readonly instructions?: string | undefined;
}

export interface PdfDocumentPayload {
  readonly title?: string | undefined;
  readonly body: string;
  readonly cid10Code?: string | undefined;
  readonly includeCid10?: boolean | undefined;
  readonly daysOff?: number | undefined;
  readonly startDate?: string | undefined;
  readonly purpose?: string | undefined;
  readonly targetSpecialty?: string | undefined;
  readonly destination?: string | undefined;
  readonly examTitle?: string | undefined;
  readonly clinicalIndication?: string | undefined;
  readonly requestingPhysician?: string | undefined;
  readonly technique?: string | undefined;
  readonly findings?: string | readonly string[] | undefined;
  readonly impression?: string | undefined;
  readonly items?: readonly PdfPrescriptionItem[] | undefined;
  readonly exams?: readonly string[] | undefined;
  readonly attendanceDate?: string | undefined;
  readonly startTime?: string | undefined;
  readonly endTime?: string | undefined;
  readonly observations?: string | undefined;
}

export interface RenderClinicalDocumentPdfInput {
  readonly documentType: ClinicalDocumentType;
  readonly verificationCode: string;
  readonly issuedAt: Date;
  readonly clinic?: ClinicProfile | undefined;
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
  readonly payload: PdfDocumentPayload;
}

/**
 * Standard PDF Type1 fonts use WinAnsi encoding (CP1252).
 * Preserves all Portuguese Latin-1 diacritics while safely replacing
 * unsupported Unicode symbols (e.g., emojis) so PDF generation never throws.
 */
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

function formatDatePtBr(rawDate: string): string {
  const trimmed = rawDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match === null) {
    return trimmed;
  }
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Formats an instant strictly in `America/Bahia` (UTC-3, no DST) per CODING_STANDARDS.md §4.3.
 */
export function formatDateTimeBahiaPtBr(date: Date): string {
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

/**
 * Formats a formal Brazilian date ("DD de <mês> de AAAA") in `America/Bahia`.
 */
export function formatFormalDateBahiaPtBr(date: Date): string {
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

interface BodySection {
  readonly heading?: string;
  readonly lines: readonly string[];
}

function normalizeFindingsLines(
  findings: string | readonly string[] | undefined,
): string[] {
  if (findings === undefined) {
    return [];
  }
  if (typeof findings === "string") {
    const trimmed = findings.trim();
    return trimmed.length > 0 ? [trimmed] : [];
  }
  return findings.map((item) => item.trim()).filter((item) => item.length > 0);
}

function buildBodySections(
  documentType: ClinicalDocumentType,
  payload: PdfDocumentPayload,
): BodySection[] {
  const sections: BodySection[] = [];
  const trimmedBody = payload.body.trim();

  if (documentType === "ULTRASOUND_REPORT") {
    if (payload.examTitle !== undefined && payload.examTitle.trim().length > 0) {
      sections.push({ heading: "Exame", lines: [payload.examTitle.trim()] });
    }
    if (
      payload.requestingPhysician !== undefined &&
      payload.requestingPhysician.trim().length > 0
    ) {
      sections.push({
        heading: "Médico Solicitante",
        lines: [payload.requestingPhysician.trim()],
      });
    }
    if (
      payload.clinicalIndication !== undefined &&
      payload.clinicalIndication.trim().length > 0
    ) {
      sections.push({
        heading: "Indicação Clínica",
        lines: [payload.clinicalIndication.trim()],
      });
    }
    if (payload.technique !== undefined && payload.technique.trim().length > 0) {
      sections.push({ heading: "Técnica", lines: [payload.technique.trim()] });
    }

    const findingLines = normalizeFindingsLines(payload.findings);
    if (findingLines.length > 0) {
      sections.push({ heading: "Achados", lines: findingLines });
    }

    const trimmedImpression = payload.impression?.trim() ?? "";
    const bodyDuplicatesStructured =
      trimmedBody.length > 0 &&
      (findingLines.includes(trimmedBody) || trimmedBody === trimmedImpression);

    if (trimmedBody.length > 0 && !bodyDuplicatesStructured) {
      sections.push({
        heading: findingLines.length > 0 ? "Descrição Complementar" : "Descrição do Exame",
        lines: [trimmedBody],
      });
    }

    if (trimmedImpression.length > 0) {
      sections.push({ heading: "Impressão Diagnóstica", lines: [trimmedImpression] });
    }
  } else if (documentType === "PRESCRIPTION") {
    if (payload.items !== undefined && payload.items.length > 0) {
      const formattedItems = payload.items.map((item, idx) => {
        const headerParts = [`${idx + 1}. ${item.medication.trim()}`];
        if (item.dosage !== undefined && item.dosage.trim().length > 0) {
          headerParts.push(`— ${item.dosage.trim()}`);
        }
        if (item.quantity !== undefined && item.quantity.trim().length > 0) {
          headerParts.push(`(${item.quantity.trim()})`);
        }

        const details: string[] = [];
        if (item.route !== undefined && item.route.trim().length > 0) {
          details.push(`Via: ${item.route.trim()}`);
        }
        if (item.frequency !== undefined && item.frequency.trim().length > 0) {
          details.push(`Posologia: ${item.frequency.trim()}`);
        }
        if (item.duration !== undefined && item.duration.trim().length > 0) {
          details.push(`Duração: ${item.duration.trim()}`);
        }
        if (item.instructions !== undefined && item.instructions.trim().length > 0) {
          details.push(`Orientações: ${item.instructions.trim()}`);
        }

        return details.length > 0
          ? `${headerParts.join(" ")}\n    ${details.join("  •  ")}`
          : headerParts.join(" ");
      });
      sections.push({ heading: "Prescrição", lines: formattedItems });
    }
    if (trimmedBody.length > 0) {
      sections.push({
        heading:
          payload.items !== undefined && payload.items.length > 0
            ? "Orientações Gerais"
            : "Prescrição",
        lines: [trimmedBody],
      });
    }
  } else if (documentType === "MEDICAL_CERTIFICATE") {
    if (payload.purpose !== undefined && payload.purpose.trim().length > 0) {
      sections.push({ heading: "Finalidade", lines: [payload.purpose.trim()] });
    }
    if (trimmedBody.length > 0) {
      sections.push({ lines: [trimmedBody] });
    }
    if (payload.daysOff !== undefined) {
      const unit = payload.daysOff === 1 ? "dia" : "dias";
      const fromText =
        payload.startDate !== undefined && payload.startDate.trim().length > 0
          ? `a partir de ${formatDatePtBr(payload.startDate)}`
          : "a partir da data de emissão";
      sections.push({
        heading: "Período de Afastamento",
        lines: [`${payload.daysOff} ${unit} ${fromText}.`],
      });
    }
  } else if (documentType === "REFERRAL") {
    const referralLines: string[] = [];
    if (payload.targetSpecialty !== undefined && payload.targetSpecialty.trim().length > 0) {
      referralLines.push(`Especialidade: ${payload.targetSpecialty.trim()}`);
    }
    if (payload.destination !== undefined && payload.destination.trim().length > 0) {
      referralLines.push(`Destino / Serviço: ${payload.destination.trim()}`);
    }
    if (referralLines.length > 0) {
      sections.push({ heading: "Especialidade / Destino", lines: referralLines });
    }
    if (trimmedBody.length > 0) {
      sections.push({ heading: "Justificativa Clínica", lines: [trimmedBody] });
    }
  } else if (documentType === "EXAM_REQUEST") {
    if (payload.exams !== undefined && payload.exams.length > 0) {
      sections.push({
        heading: "Exames Solicitados",
        lines: payload.exams.map((exam, idx) => `${idx + 1}. ${exam.trim()}`),
      });
    }
    if (trimmedBody.length > 0) {
      sections.push({ heading: "Indicação Clínica", lines: [trimmedBody] });
    }
  } else {
    // PSYCHOLOGY_DECLARATION (CFP Res. 06/2019)
    if (payload.purpose !== undefined && payload.purpose.trim().length > 0) {
      sections.push({ heading: "Finalidade", lines: [payload.purpose.trim()] });
    }

    const attendanceParts: string[] = [];
    if (payload.attendanceDate !== undefined && payload.attendanceDate.trim().length > 0) {
      attendanceParts.push(`Data do atendimento: ${formatDatePtBr(payload.attendanceDate)}`);
    }
    const start = payload.startTime?.trim();
    const end = payload.endTime?.trim();
    if (start !== undefined && start.length > 0 && end !== undefined && end.length > 0) {
      attendanceParts.push(`Horário: das ${start} às ${end}`);
    } else if (start !== undefined && start.length > 0) {
      attendanceParts.push(`Horário de início: ${start}`);
    } else if (end !== undefined && end.length > 0) {
      attendanceParts.push(`Horário de término: ${end}`);
    }
    if (attendanceParts.length > 0) {
      sections.push({ heading: "Registro de Comparecimento", lines: attendanceParts });
    }

    if (trimmedBody.length > 0) {
      sections.push({ lines: [trimmedBody] });
    }
  }

  if (payload.observations !== undefined && payload.observations.trim().length > 0) {
    sections.push({ heading: "Observações", lines: [payload.observations.trim()] });
  }

  return sections;
}

/**
 * Draws the official Clínica Chang vector stethoscope logo mark in `#263547`
 * inside a clean white/aqua circular emblem using `pdf-lib` primitives.
 */
function drawStethoscopeLogoMark(page: PDFPage, centerX: number, centerY: number): void {
  // High-contrast circular badge so the #263547 stethoscope stands out on the Navy band
  page.drawCircle({
    x: centerX,
    y: centerY,
    size: 18,
    color: WHITE,
    borderColor: BRAND_AQUA,
    borderWidth: 1.4,
  });

  // Binaural earpieces
  page.drawCircle({
    x: centerX - 6.5,
    y: centerY + 9,
    size: 1.9,
    color: BRAND_NAVY,
  });
  page.drawCircle({
    x: centerX + 6.5,
    y: centerY + 9,
    size: 1.9,
    color: BRAND_NAVY,
  });

  // Left binaural tube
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

  // Right binaural tube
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

  // Acoustic stem & lower U-curve to chestpiece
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

  // Chestpiece diaphragm (ellipse + inner dot)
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

function buildClinicLegalLine(clinic: ClinicProfile): string {
  const parts: string[] = [clinic.address];
  if (clinic.phone !== undefined) {
    parts.push(`Tel: ${clinic.phone}`);
  }
  if (clinic.cnpj.length > 0) {
    parts.push(`CNPJ: ${clinic.cnpj}`);
  }
  if (clinic.cnes !== undefined) {
    parts.push(`CNES: ${clinic.cnes}`);
  }
  return parts.join("  •  ");
}

function drawHeader(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  clinic: ClinicProfile,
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

  // Deep Slate Navy header band
  page.drawRectangle({
    x: 0,
    y: headerY,
    width: PAGE_WIDTH,
    height: headerHeight,
    color: BRAND_NAVY,
  });

  // Coastal Aqua accent bar
  page.drawRectangle({
    x: 0,
    y: headerY - 6,
    width: PAGE_WIDTH,
    height: 6,
    color: BRAND_AQUA,
  });

  // Official vector stethoscope emblem
  drawStethoscopeLogoMark(page, MARGIN_X + 18, headerY + headerHeight / 2);

  // Clinic brand name
  page.drawText(sanitizeWinAnsi(clinic.name.toUpperCase()), {
    x: textStartX,
    y: PAGE_HEIGHT - 32,
    size: 17,
    font: fontBold,
    color: WHITE,
  });

  // Specialties line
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

  // Legal / contact metadata lines under brand name (wrapped so long addresses never clip)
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
  clinic: ClinicProfile,
  verificationCode: string,
  pageNumber: number,
  totalPages: number,
): void {
  const lineY = 52;

  page.drawRectangle({
    x: MARGIN_X,
    y: lineY,
    width: CONTENT_WIDTH,
    height: 1.5,
    color: BRAND_AQUA,
  });

  const verificationLabel = sanitizeWinAnsi(`Código de Verificação: ${verificationCode}`);
  page.drawText(verificationLabel, {
    x: MARGIN_X,
    y: lineY - 14,
    size: 8.5,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const footerNoticeFontSize = 7.2;
  const footerNoticeLines = wrapParagraph(
    `Documento emitido eletronicamente por ${clinic.name} (${clinic.address}). Válido mediante conferência do código acima.`,
    fontRegular,
    footerNoticeFontSize,
    CONTENT_WIDTH,
  );
  let footerNoticeY = lineY - 25;
  for (const line of footerNoticeLines) {
    page.drawText(line, {
      x: MARGIN_X,
      y: footerNoticeY,
      size: footerNoticeFontSize,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    footerNoticeY -= 9;
  }

  const pageLabel = sanitizeWinAnsi(`Página ${pageNumber} de ${totalPages}`);
  const pageLabelWidth = fontRegular.widthOfTextAtSize(pageLabel, 8);
  page.drawText(pageLabel, {
    x: PAGE_WIDTH - MARGIN_X - pageLabelWidth,
    y: lineY - 14,
    size: 8,
    font: fontRegular,
    color: TEXT_MUTED,
  });
}

function drawNoticeCallout(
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

/**
 * Generates a branded `application/pdf` binary (`Uint8Array`) for a Clínica Chang
 * clinical document using `pdf-lib` with zero native binary dependencies.
 */
export async function renderClinicalDocumentPdfBytes(
  input: RenderClinicalDocumentPdfInput,
): Promise<Uint8Array> {
  const clinic = input.clinic ?? getClinicProfile();
  const pdfDoc = await PDFDocument.create();
  const titlePt =
    input.payload.title !== undefined && input.payload.title.trim().length > 0
      ? input.payload.title.trim().toUpperCase()
      : DOCUMENT_TITLE_PT[input.documentType];

  pdfDoc.setTitle(sanitizeWinAnsi(`${titlePt} - ${clinic.name}`));
  pdfDoc.setAuthor(sanitizeWinAnsi(input.professional.fullName));
  pdfDoc.setCreator("Clínica Chang EHR");
  pdfDoc.setProducer("Clínica Chang PDF Engine");
  pdfDoc.setCreationDate(input.issuedAt);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pages: PDFPage[] = [];

  const createNewPage = (): { page: PDFPage; cursorY: number } => {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(page);
    const cursorY = drawHeader(page, fontRegular, fontBold, clinic);
    return { page, cursorY };
  };

  let { page, cursorY } = createNewPage();

  // Document Title Banner
  const safeTitle = sanitizeWinAnsi(titlePt);
  const titleWidth = fontBold.widthOfTextAtSize(safeTitle, 14);
  page.drawText(safeTitle, {
    x: (PAGE_WIDTH - titleWidth) / 2,
    y: cursorY,
    size: 14,
    font: fontBold,
    color: BRAND_NAVY,
  });
  cursorY -= 8;

  // Thin decorative underline under title
  page.drawRectangle({
    x: MARGIN_X + 120,
    y: cursorY,
    width: CONTENT_WIDTH - 240,
    height: 2,
    color: BRAND_AQUA,
  });
  cursorY -= 18;

  // Patient Identification Box (Portaria MS nº 1.820/2009 — Social Name)
  const trimmedFullName = input.patient.fullName.trim();
  const trimmedSocialName = input.patient.socialName?.trim() ?? "";
  const hasDistinctSocialName =
    trimmedSocialName.length > 0 && trimmedSocialName !== trimmedFullName;
  const displayPatientName = hasDistinctSocialName ? trimmedSocialName : trimmedFullName;

  const boxHeight = hasDistinctSocialName ? 68 : 56;
  const boxBottomY = cursorY - boxHeight;

  page.drawRectangle({
    x: MARGIN_X,
    y: boxBottomY,
    width: CONTENT_WIDTH,
    height: boxHeight,
    color: SURFACE_SOFT,
    borderColor: BORDER_LIGHT,
    borderWidth: 0.8,
  });

  // Left accent bar on patient box
  page.drawRectangle({
    x: MARGIN_X,
    y: boxBottomY,
    width: 4,
    height: boxHeight,
    color: BRAND_NAVY,
  });

  page.drawText(sanitizeWinAnsi("PACIENTE"), {
    x: MARGIN_X + 14,
    y: cursorY - 14,
    size: 7.5,
    font: fontBold,
    color: TEXT_MUTED,
  });

  page.drawText(sanitizeWinAnsi(displayPatientName), {
    x: MARGIN_X + 14,
    y: cursorY - 28,
    size: 11,
    font: fontBold,
    color: BRAND_NAVY,
  });

  if (hasDistinctSocialName) {
    page.drawText(sanitizeWinAnsi(`(Nome civil: ${trimmedFullName})`), {
      x: MARGIN_X + 14,
      y: cursorY - 41,
      size: 8.5,
      font: fontRegular,
      color: TEXT_MUTED,
    });
  }

  const cpfFormatted = formatCpfPtBr(input.patient.cpf);
  const birthFormatted = formatDatePtBr(input.patient.birthDate);
  page.drawText(
    sanitizeWinAnsi(`CPF: ${cpfFormatted}    |    Data de Nascimento: ${birthFormatted}`),
    {
      x: MARGIN_X + 14,
      y: hasDistinctSocialName ? cursorY - 56 : cursorY - 44,
      size: 9,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  cursorY = boxBottomY - 22;

  // Body Sections with automatic pagination
  const ensureSpace = (neededHeight: number): void => {
    if (cursorY - neededHeight < FOOTER_SAFE_Y) {
      const next = createNewPage();
      page = next.page;
      cursorY = next.cursorY - 8;
    }
  };

  const sections = buildBodySections(input.documentType, input.payload);
  const bodyFontSize = 10.5;
  const lineHeight = 15.5;

  for (const section of sections) {
    if (section.heading !== undefined) {
      ensureSpace(26);
      page.drawText(sanitizeWinAnsi(section.heading.toUpperCase()), {
        x: MARGIN_X,
        y: cursorY,
        size: 9,
        font: fontBold,
        color: BRAND_NAVY,
      });
      cursorY -= 14;
    }

    for (const block of section.lines) {
      const wrappedLines = wrapParagraph(block, fontRegular, bodyFontSize, CONTENT_WIDTH);
      for (const line of wrappedLines) {
        ensureSpace(lineHeight);
        if (line.length > 0) {
          page.drawText(line, {
            x: MARGIN_X,
            y: cursorY,
            size: bodyFontSize,
            font: fontRegular,
            color: TEXT_DARK,
          });
        }
        cursorY -= lineHeight;
      }
      cursorY -= 4;
    }

    cursorY -= 8;
  }

  // Atestado Médico: CID-10 Box with explicit CFM Res. 1.658/2002 patient authorization
  if (
    input.documentType === "MEDICAL_CERTIFICATE" &&
    input.payload.includeCid10 === true &&
    input.payload.cid10Code !== undefined &&
    input.payload.cid10Code.trim().length > 0
  ) {
    const authLines = wrapParagraph(CFM_CID10_AUTH_TEXT, fontRegular, 8.5, CONTENT_WIDTH - 24);
    const cidBoxHeight = 76 + authLines.length * 12;
    ensureSpace(cidBoxHeight + 12);

    const cidBoxBottomY = cursorY - cidBoxHeight;
    page.drawRectangle({
      x: MARGIN_X,
      y: cidBoxBottomY,
      width: CONTENT_WIDTH,
      height: cidBoxHeight,
      color: SURFACE_SOFT,
      borderColor: BORDER_LIGHT,
      borderWidth: 0.8,
    });

    page.drawText(
      sanitizeWinAnsi(`CID-10: ${input.payload.cid10Code.trim().toUpperCase()}`),
      {
        x: MARGIN_X + 12,
        y: cursorY - 18,
        size: 10,
        font: fontBold,
        color: BRAND_NAVY,
      },
    );

    let authY = cursorY - 33;
    for (const line of authLines) {
      page.drawText(line, {
        x: MARGIN_X + 12,
        y: authY,
        size: 8.5,
        font: fontRegular,
        color: TEXT_DARK,
      });
      authY -= 12;
    }

    const patientSigLineY = cidBoxBottomY + 22;
    page.drawRectangle({
      x: MARGIN_X + 12,
      y: patientSigLineY,
      width: 240,
      height: 0.8,
      color: BRAND_NAVY,
    });

    page.drawText(sanitizeWinAnsi("Assinatura do Paciente ou Responsável Legal"), {
      x: MARGIN_X + 12,
      y: patientSigLineY - 11,
      size: 7.8,
      font: fontRegular,
      color: TEXT_MUTED,
    });

    cursorY = cidBoxBottomY - 16;
  }

  // Laudo de Ultrassonografia: CBR clinical correlation disclaimer
  if (input.documentType === "ULTRASOUND_REPORT") {
    ensureSpace(54);
    cursorY = drawNoticeCallout(page, fontRegular, cursorY, CBR_CORRELATION_DISCLAIMER);
  }

  // Declaração Psicológica: CFP Res. 06/2019 notice
  if (input.documentType === "PSYCHOLOGY_DECLARATION") {
    ensureSpace(50);
    cursorY = drawNoticeCallout(page, fontRegular, cursorY, CFP_DECLARATION_NOTICE);
  }

  // Formal pt-BR Date & Signature Block with subtle Carimbo e Assinatura area
  const signatureBlockHeight = 148;
  ensureSpace(signatureBlockHeight);

  cursorY -= 10;
  const formalDateBahia = formatFormalDateBahiaPtBr(input.issuedAt);
  page.drawText(sanitizeWinAnsi(`${clinic.city}, ${formalDateBahia}`), {
    x: MARGIN_X,
    y: cursorY,
    size: 9.5,
    font: fontRegular,
    color: TEXT_DARK,
  });

  cursorY -= 18;

  // Subtle dashed/bordered Carimbo e Assinatura box centered above signature line
  const stampBoxWidth = 260;
  const stampBoxHeight = 52;
  const stampBoxX = (PAGE_WIDTH - stampBoxWidth) / 2;
  const stampBoxBottomY = cursorY - stampBoxHeight;

  page.drawRectangle({
    x: stampBoxX,
    y: stampBoxBottomY,
    width: stampBoxWidth,
    height: stampBoxHeight,
    borderColor: BORDER_LIGHT,
    borderWidth: 0.8,
    borderDashArray: [3, 3],
  });

  const stampLabel = sanitizeWinAnsi("Carimbo e Assinatura");
  const stampLabelWidth = fontRegular.widthOfTextAtSize(stampLabel, 7.5);
  page.drawText(stampLabel, {
    x: (PAGE_WIDTH - stampLabelWidth) / 2,
    y: stampBoxBottomY + stampBoxHeight - 12,
    size: 7.5,
    font: fontRegular,
    color: TEXT_MUTED,
  });

  // Solid signature line at bottom of stamp box
  const sigLineWidth = 230;
  const sigLineX = (PAGE_WIDTH - sigLineWidth) / 2;
  const sigLineY = stampBoxBottomY + 10;
  page.drawRectangle({
    x: sigLineX,
    y: sigLineY,
    width: sigLineWidth,
    height: 0.9,
    color: BRAND_NAVY,
  });

  cursorY = stampBoxBottomY - 14;
  const profName = sanitizeWinAnsi(input.professional.fullName);
  const profNameWidth = fontBold.widthOfTextAtSize(profName, 10.5);
  page.drawText(profName, {
    x: (PAGE_WIDTH - profNameWidth) / 2,
    y: cursorY,
    size: 10.5,
    font: fontBold,
    color: BRAND_NAVY,
  });

  cursorY -= 13;
  const sigTitle = sanitizeWinAnsi(input.professional.signatureTitlePt);
  const sigTitleWidth = fontRegular.widthOfTextAtSize(sigTitle, 9);
  page.drawText(sigTitle, {
    x: (PAGE_WIDTH - sigTitleWidth) / 2,
    y: cursorY,
    size: 9,
    font: fontRegular,
    color: TEXT_DARK,
  });

  cursorY -= 13;
  const rqePart =
    input.professional.rqeNumber !== null && input.professional.rqeNumber.trim().length > 0
      ? `  •  RQE ${input.professional.rqeNumber.trim()}`
      : "";
  const councilLine = sanitizeWinAnsi(
    `${input.professional.councilType}-${input.professional.councilUf.trim()} ${input.professional.councilNumber.trim()}${rqePart}`,
  );
  const councilWidth = fontBold.widthOfTextAtSize(councilLine, 9);
  page.drawText(councilLine, {
    x: (PAGE_WIDTH - councilWidth) / 2,
    y: cursorY,
    size: 9,
    font: fontBold,
    color: BRAND_NAVY,
  });

  // Render footers with page counts across all pages
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i += 1) {
    const p = pages[i];
    if (p !== undefined) {
      drawFooter(p, fontRegular, fontBold, clinic, input.verificationCode, i + 1, totalPages);
    }
  }

  return pdfDoc.save();
}
