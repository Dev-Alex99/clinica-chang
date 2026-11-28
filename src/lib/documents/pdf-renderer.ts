import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import type { ClinicalDocumentType } from "@/db/schema/enums";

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
  readonly targetSpecialty?: string | undefined;
  readonly destination?: string | undefined;
  readonly examTitle?: string | undefined;
  readonly technique?: string | undefined;
  readonly findings?: string | undefined;
  readonly impression?: string | undefined;
  readonly items?: readonly PdfPrescriptionItem[] | undefined;
  readonly exams?: readonly string[] | undefined;
  readonly observations?: string | undefined;
}

export interface RenderClinicalDocumentPdfInput {
  readonly documentType: ClinicalDocumentType;
  readonly verificationCode: string;
  readonly issuedAt: Date;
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
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, " - ")
    .replace(/\u2022/g, "-")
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

function formatBirthDatePtBr(birthDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate.trim());
  if (match === null) {
    return birthDate;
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
          // Break unusually long token cleanly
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

function buildBodySections(
  documentType: ClinicalDocumentType,
  payload: PdfDocumentPayload,
): BodySection[] {
  const sections: BodySection[] = [];

  if (documentType === "ULTRASOUND_REPORT") {
    if (payload.examTitle !== undefined && payload.examTitle.trim().length > 0) {
      sections.push({ heading: "Exame", lines: [payload.examTitle.trim()] });
    }
    if (payload.technique !== undefined && payload.technique.trim().length > 0) {
      sections.push({ heading: "Técnica", lines: [payload.technique.trim()] });
    }
    if (payload.findings !== undefined && payload.findings.trim().length > 0) {
      sections.push({ heading: "Achados", lines: [payload.findings.trim()] });
    }
    if (payload.body.trim().length > 0) {
      sections.push({
        heading: payload.findings !== undefined ? "Descrição Complementar" : "Descrição do Exame",
        lines: [payload.body.trim()],
      });
    }
    if (payload.impression !== undefined && payload.impression.trim().length > 0) {
      sections.push({ heading: "Impressão Diagnóstica", lines: [payload.impression.trim()] });
    }
  } else if (documentType === "PRESCRIPTION") {
    if (payload.items !== undefined && payload.items.length > 0) {
      const formattedItems = payload.items.map((item, idx) => {
        const parts = [`${idx + 1}. ${item.medication}`];
        if (item.dosage !== undefined && item.dosage.trim().length > 0) {
          parts.push(`— ${item.dosage.trim()}`);
        }
        const details: string[] = [];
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
          ? `${parts.join(" ")}\n   ${details.join(" | ")}`
          : parts.join(" ");
      });
      sections.push({ heading: "Prescrição", lines: formattedItems });
    }
    if (payload.body.trim().length > 0) {
      sections.push({
        heading: payload.items !== undefined && payload.items.length > 0 ? "Orientações Gerais" : "Prescrição",
        lines: [payload.body.trim()],
      });
    }
  } else if (documentType === "MEDICAL_CERTIFICATE") {
    if (payload.body.trim().length > 0) {
      sections.push({ lines: [payload.body.trim()] });
    }
    if (payload.daysOff !== undefined) {
      const unit = payload.daysOff === 1 ? "dia" : "dias";
      sections.push({
        heading: "Período de Afastamento",
        lines: [`${payload.daysOff} ${unit} a partir da data de emissão.`],
      });
    }
    if (
      payload.includeCid10 === true &&
      payload.cid10Code !== undefined &&
      payload.cid10Code.trim().length > 0
    ) {
      sections.push({
        heading: "CID-10 (com autorização expressa do paciente)",
        lines: [payload.cid10Code.trim()],
      });
    }
  } else if (documentType === "REFERRAL") {
    const target = payload.targetSpecialty ?? payload.destination;
    if (target !== undefined && target.trim().length > 0) {
      sections.push({ heading: "Especialidade / Destino", lines: [target.trim()] });
    }
    if (payload.body.trim().length > 0) {
      sections.push({ heading: "Justificativa Clínica", lines: [payload.body.trim()] });
    }
  } else if (documentType === "EXAM_REQUEST") {
    if (payload.exams !== undefined && payload.exams.length > 0) {
      sections.push({
        heading: "Exames Solicitados",
        lines: payload.exams.map((exam, idx) => `${idx + 1}. ${exam}`),
      });
    }
    if (payload.body.trim().length > 0) {
      sections.push({ heading: "Indicação Clínica", lines: [payload.body.trim()] });
    }
  } else {
    // PSYCHOLOGY_DECLARATION
    if (payload.body.trim().length > 0) {
      sections.push({ lines: [payload.body.trim()] });
    }
  }

  if (payload.observations !== undefined && payload.observations.trim().length > 0) {
    sections.push({ heading: "Observações", lines: [payload.observations.trim()] });
  }

  return sections;
}

function drawHeader(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
): number {
  const headerHeight = 76;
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

  // Clinic brand mark & text
  page.drawText(sanitizeWinAnsi("CLÍNICA CHANG"), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 34,
    size: 18,
    font: fontBold,
    color: WHITE,
  });

  page.drawText(
    sanitizeWinAnsi("Medicina  •  Ultrassonografia  •  Alergologia  •  Psicologia"),
    {
      x: MARGIN_X,
      y: PAGE_HEIGHT - 52,
      size: 9,
      font: fontRegular,
      color: BRAND_AQUA,
    },
  );

  const locationText = sanitizeWinAnsi("Salvador / Bahia — Brasil");
  const locationWidth = fontRegular.widthOfTextAtSize(locationText, 9);
  page.drawText(locationText, {
    x: PAGE_WIDTH - MARGIN_X - locationWidth,
    y: PAGE_HEIGHT - 32,
    size: 9,
    font: fontRegular,
    color: WHITE,
  });

  const subtitleRight = sanitizeWinAnsi("Atendimento Clínico Multidisciplinar");
  const subtitleWidth = fontRegular.widthOfTextAtSize(subtitleRight, 8);
  page.drawText(subtitleRight, {
    x: PAGE_WIDTH - MARGIN_X - subtitleWidth,
    y: PAGE_HEIGHT - 46,
    size: 8,
    font: fontRegular,
    color: BRAND_AQUA,
  });

  return headerY - 28;
}

function drawFooter(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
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

  page.drawText(
    sanitizeWinAnsi(
      "Documento emitido eletronicamente pela Clínica Chang (Salvador/BA). Válido mediante conferência do código acima.",
    ),
    {
      x: MARGIN_X,
      y: lineY - 26,
      size: 7.5,
      font: fontRegular,
      color: TEXT_MUTED,
    },
  );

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

/**
 * Generates a branded `application/pdf` binary (`Uint8Array`) for a Clínica Chang
 * clinical document using `pdf-lib` with zero native binary dependencies.
 */
export async function renderClinicalDocumentPdfBytes(
  input: RenderClinicalDocumentPdfInput,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const titlePt =
    input.payload.title !== undefined && input.payload.title.trim().length > 0
      ? input.payload.title.trim().toUpperCase()
      : DOCUMENT_TITLE_PT[input.documentType];

  pdfDoc.setTitle(sanitizeWinAnsi(`${titlePt} - Clínica Chang`));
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
    const cursorY = drawHeader(page, fontRegular, fontBold);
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
  cursorY -= 20;

  // Patient Identification Box
  const displayPatientName =
    input.patient.socialName !== null && input.patient.socialName.trim().length > 0
      ? input.patient.socialName.trim()
      : input.patient.fullName.trim();

  const boxHeight = 56;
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
    y: cursorY - 15,
    size: 7.5,
    font: fontBold,
    color: TEXT_MUTED,
  });

  page.drawText(sanitizeWinAnsi(displayPatientName), {
    x: MARGIN_X + 14,
    y: cursorY - 29,
    size: 11,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const cpfFormatted = formatCpfPtBr(input.patient.cpf);
  const birthFormatted = formatBirthDatePtBr(input.patient.birthDate);
  page.drawText(
    sanitizeWinAnsi(`CPF: ${cpfFormatted}    |    Data de Nascimento: ${birthFormatted}`),
    {
      x: MARGIN_X + 14,
      y: cursorY - 45,
      size: 9,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  cursorY = boxBottomY - 24;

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

  // Date & Signature Block
  const signatureBlockHeight = 110;
  ensureSpace(signatureBlockHeight);

  cursorY -= 16;
  const issuedAtBahia = formatDateTimeBahiaPtBr(input.issuedAt);
  page.drawText(sanitizeWinAnsi(`Salvador/BA, ${issuedAtBahia}`), {
    x: MARGIN_X,
    y: cursorY,
    size: 9.5,
    font: fontRegular,
    color: TEXT_MUTED,
  });

  cursorY -= 44;

  // Centered signature line
  const sigLineWidth = 240;
  const sigLineX = (PAGE_WIDTH - sigLineWidth) / 2;
  page.drawRectangle({
    x: sigLineX,
    y: cursorY,
    width: sigLineWidth,
    height: 0.9,
    color: BRAND_NAVY,
  });

  cursorY -= 14;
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
      drawFooter(p, fontRegular, fontBold, input.verificationCode, i + 1, totalPages);
    }
  }

  return pdfDoc.save();
}
