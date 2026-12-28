import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import type { PatientPrivacyRecord, patients } from "@/db/schema";
import type { ClinicBranding } from "@/lib/clinic/clinic-branding";
import { formatDateTimeBahiaPtBr, formatFormalDateBahiaPtBr } from "@/lib/documents/pdf-renderer";
import {
  ART19_ORIGIN_PARAGRAPH,
  ART19_PURPOSES_ITEMS,
  ART19_RETENTION_ITEMS,
  ART19_SEGREGATION_BODY,
  ART19_SEGREGATION_TITLE,
  art19SharingItems,
  BIOLOGICAL_SEX_PT,
  buildPatientAddress,
  formatCnsPtBr,
  formatCpfPtBr,
  formatDatePtBr,
  PRIVACY_ACTION_PT,
  PRIVACY_CHANNEL_PT,
  PRIVACY_DECLARANT_PT,
  RACE_COLOR_PT,
} from "./art19-declaration-content";
import { PRIVACY_SUBJECT_LABELS } from "./privacy-consent-texts";
import { privacyNoticeContact } from "./privacy-notice-content";
import type { PrivacyNoticeClinic } from "./privacy-notice-service";
import { PRIVACY_RECORD_SUBJECTS } from "./privacy-record-kinds";

const BRAND_NAVY: RGB = rgb(0x26 / 255, 0x35 / 255, 0x47 / 255);
const BRAND_AQUA: RGB = rgb(0x9e / 255, 0xd8 / 255, 0xdf / 255);
const BRAND_TEAL: RGB = rgb(0x1e / 255, 0x7a / 255, 0x84 / 255);
const TEXT_DARK: RGB = rgb(0x1e / 255, 0x29 / 255, 0x3b / 255);
const TEXT_MUTED: RGB = rgb(0x47 / 255, 0x55 / 255, 0x69 / 255);
const SURFACE_WARN: RGB = rgb(0xff / 255, 0xfb / 255, 0xeb / 255);
const BORDER_WARN: RGB = rgb(0xf5 / 255, 0x9e / 255, 0x0b / 255);
const WHITE: RGB = rgb(1, 1, 1);

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 44;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const FOOTER_SAFE_Y = 74;

export interface RenderArt19Input {
  readonly clinic: ClinicBranding;
  readonly noticeClinic: PrivacyNoticeClinic;
  readonly platformName: string;
  readonly patient: typeof patients.$inferSelect;
  readonly privacyRecords: readonly PatientPrivacyRecord[];
  readonly exportedAt: Date;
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
    if (code === undefined) continue;
    result +=
      code === 0x0a || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)
        ? char
        : "?";
  }
  return result;
}

function wrapParagraph(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const wrapped: string[] = [];
  for (const rawLine of sanitizeWinAnsi(text).split("\n")) {
    const trimmed = rawLine.trimEnd();
    if (trimmed.length === 0) {
      wrapped.push("");
      continue;
    }
    let current = "";
    for (const word of trimmed.split(/\s+/)) {
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else if (current.length > 0) {
        wrapped.push(current);
        current = word;
      } else {
        let chunk = "";
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) chunk += ch;
          else {
            if (chunk.length > 0) wrapped.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      }
    }
    if (current.length > 0) wrapped.push(current);
  }
  return wrapped;
}

function drawHeader(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  clinic: ClinicBranding,
  patientDisplayName: string,
): number {
  const headerHeight = 76;
  const headerY = PAGE_HEIGHT - headerHeight;
  page.drawRectangle({
    x: 0,
    y: headerY,
    width: PAGE_WIDTH,
    height: headerHeight,
    color: BRAND_NAVY,
  });
  page.drawRectangle({ x: 0, y: headerY - 5, width: PAGE_WIDTH, height: 5, color: BRAND_AQUA });

  page.drawText(sanitizeWinAnsi(clinic.name.toUpperCase()), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 28,
    size: 14,
    font: fontBold,
    color: WHITE,
  });

  const rightLabel = sanitizeWinAnsi("DECLARAÇÃO COMPLETA · LGPD ART. 19, II");
  page.drawText(rightLabel, {
    x: PAGE_WIDTH - MARGIN_X - fontBold.widthOfTextAtSize(rightLabel, 8),
    y: PAGE_HEIGHT - 27,
    size: 8,
    font: fontBold,
    color: BRAND_AQUA,
  });

  page.drawText(sanitizeWinAnsi(`Titular: ${patientDisplayName}`), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 44,
    size: 8.5,
    font: fontRegular,
    color: BRAND_AQUA,
  });

  const clinicLine = [
    clinic.address,
    clinic.cnpj.length > 0 ? `CNPJ: ${clinic.cnpj}` : "",
    clinic.cnes ? `CNES: ${clinic.cnes}` : "",
  ]
    .filter((part) => part.length > 0)
    .join("  •  ");
  page.drawText(sanitizeWinAnsi(clinicLine), {
    x: MARGIN_X,
    y: PAGE_HEIGHT - 59,
    size: 7.3,
    font: fontRegular,
    color: WHITE,
  });

  return headerY - 22;
}

function drawFooter(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  clinic: ClinicBranding,
  exportedAt: Date,
  pageNumber: number,
  totalPages: number,
): void {
  const lineY = 52;
  page.drawRectangle({
    x: MARGIN_X,
    y: lineY,
    width: CONTENT_WIDTH,
    height: 1.2,
    color: BRAND_AQUA,
  });
  page.drawText(
    sanitizeWinAnsi(
      `LGPD (Lei nº 13.709/2018, Art. 18 e Art. 19, II)  •  Emitida em ${formatDateTimeBahiaPtBr(exportedAt)}`,
    ),
    { x: MARGIN_X, y: lineY - 12, size: 7.4, font: fontBold, color: BRAND_NAVY },
  );
  const pageLabel = sanitizeWinAnsi(`Página ${pageNumber} de ${totalPages}`);
  page.drawText(pageLabel, {
    x: PAGE_WIDTH - MARGIN_X - fontBold.widthOfTextAtSize(pageLabel, 7.8),
    y: lineY - 12,
    size: 7.8,
    font: fontBold,
    color: BRAND_NAVY,
  });
  const note =
    `Declaração administrativa emitida por ${clinic.name}. Não contém dados clínicos, médicos ou registros de psicologia. ${clinic.privacyNoticeLine ?? ""}`.trim();
  let y = lineY - 23;
  for (const line of wrapParagraph(note, fontRegular, 6.8, CONTENT_WIDTH)) {
    page.drawText(line, { x: MARGIN_X, y, size: 6.8, font: fontRegular, color: TEXT_MUTED });
    y -= 8.2;
  }
}

export async function renderArt19DeclarationPdfBytes(input: RenderArt19Input): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fullName = input.patient.fullName.trim();
  const socialName = input.patient.socialName?.trim() ?? "";
  const hasDistinctSocialName = socialName.length > 0 && socialName !== fullName;
  const displayPatientName = hasDistinctSocialName ? socialName : fullName;

  pdfDoc.setTitle(sanitizeWinAnsi(`DECLARAÇÃO COMPLETA LGPD ART. 19 II - ${input.clinic.name}`));
  pdfDoc.setAuthor(sanitizeWinAnsi(input.clinic.name));
  pdfDoc.setCreator(sanitizeWinAnsi(input.platformName));
  pdfDoc.setProducer("PDF Engine (LGPD Art. 19, II)");
  pdfDoc.setCreationDate(input.exportedAt);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pages: PDFPage[] = [];
  const createPage = (): { page: PDFPage; cursorY: number } => {
    const p = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(p);
    return {
      page: p,
      cursorY: drawHeader(p, fontRegular, fontBold, input.clinic, displayPatientName),
    };
  };

  let { page, cursorY } = createPage();
  const ensureSpace = (needed: number): void => {
    if (cursorY - needed < FOOTER_SAFE_Y) {
      const next = createPage();
      page = next.page;
      cursorY = next.cursorY;
    }
  };

  const drawSection = (num: string, title: string): void => {
    ensureSpace(34);
    cursorY -= 4;
    const h = 20;
    const bottomY = cursorY - h;
    page.drawRectangle({
      x: MARGIN_X,
      y: bottomY,
      width: CONTENT_WIDTH,
      height: h,
      color: BRAND_NAVY,
    });
    page.drawRectangle({ x: MARGIN_X, y: bottomY, width: 4, height: h, color: BRAND_AQUA });
    page.drawText(sanitizeWinAnsi(`${num}  ${title.toUpperCase()}`), {
      x: MARGIN_X + 12,
      y: bottomY + 6.5,
      size: 8.8,
      font: fontBold,
      color: WHITE,
    });
    cursorY = bottomY - 12;
  };

  const drawKeyValue = (label: string, value: string): void => {
    const fontSize = 8.6;
    const lineHeight = 12.2;
    const wrapped = wrapParagraph(`${label}: ${value}`, fontRegular, fontSize, CONTENT_WIDTH - 8);
    for (let i = 0; i < wrapped.length; i += 1) {
      const line = wrapped[i] ?? "";
      ensureSpace(lineHeight);
      if (i === 0) {
        const prefix = sanitizeWinAnsi(`${label}: `);
        const prefixW = fontBold.widthOfTextAtSize(prefix, fontSize);
        page.drawText(prefix, {
          x: MARGIN_X + 4,
          y: cursorY,
          size: fontSize,
          font: fontBold,
          color: BRAND_NAVY,
        });
        const rest = line.slice(prefix.length);
        if (rest.length > 0) {
          page.drawText(rest, {
            x: MARGIN_X + 4 + prefixW,
            y: cursorY,
            size: fontSize,
            font: fontRegular,
            color: TEXT_DARK,
          });
        }
      } else if (line.length > 0) {
        page.drawText(line, {
          x: MARGIN_X + 4,
          y: cursorY,
          size: fontSize,
          font: fontRegular,
          color: TEXT_DARK,
        });
      }
      cursorY -= lineHeight;
    }
  };

  const drawParagraph = (text: string, color: RGB = TEXT_DARK): void => {
    for (const line of wrapParagraph(text, fontRegular, 8.6, CONTENT_WIDTH - 8)) {
      ensureSpace(12);
      if (line.length > 0) {
        page.drawText(line, { x: MARGIN_X + 4, y: cursorY, size: 8.6, font: fontRegular, color });
      }
      cursorY -= 12;
    }
    cursorY -= 3;
  };

  const drawBullet = (title: string, detail: string): void => {
    const titleLines = wrapParagraph(`• ${title}`, fontBold, 8.5, CONTENT_WIDTH - 8);
    const detailLines = wrapParagraph(`  ${detail}`, fontRegular, 8.1, CONTENT_WIDTH - 12);
    ensureSpace((titleLines.length + detailLines.length) * 11.5 + 4);
    for (const line of titleLines) {
      page.drawText(line, {
        x: MARGIN_X + 4,
        y: cursorY,
        size: 8.5,
        font: fontBold,
        color: BRAND_NAVY,
      });
      cursorY -= 11.5;
    }
    for (const line of detailLines) {
      page.drawText(line, {
        x: MARGIN_X + 8,
        y: cursorY,
        size: 8.1,
        font: fontRegular,
        color: TEXT_MUTED,
      });
      cursorY -= 10.8;
    }
    cursorY -= 3;
  };

  const mainTitle = sanitizeWinAnsi("DECLARAÇÃO COMPLETA DE TRATAMENTO DE DADOS PESSOAIS");
  page.drawText(mainTitle, {
    x: (PAGE_WIDTH - fontBold.widthOfTextAtSize(mainTitle, 12.5)) / 2,
    y: cursorY,
    size: 12.5,
    font: fontBold,
    color: BRAND_NAVY,
  });
  cursorY -= 14;
  const subTitle = sanitizeWinAnsi(
    "Lei Geral de Proteção de Dados Pessoais — Lei nº 13.709/2018, Art. 18 e Art. 19, II",
  );
  page.drawText(subTitle, {
    x: (PAGE_WIDTH - fontRegular.widthOfTextAtSize(subTitle, 8.5)) / 2,
    y: cursorY,
    size: 8.5,
    font: fontRegular,
    color: BRAND_TEAL,
  });
  cursorY -= 16;

  drawSection("1.", "Identificação Civil do Titular");
  drawKeyValue(hasDistinctSocialName ? "Nome Social" : "Nome Completo", displayPatientName);
  if (hasDistinctSocialName) drawKeyValue("Nome Civil", fullName);
  drawKeyValue(
    "CPF / CNS",
    `CPF: ${formatCpfPtBr(input.patient.cpf)}  |  CNS: ${formatCnsPtBr(input.patient.cns)}`,
  );
  drawKeyValue(
    "Nascimento / Sexo / Raça-Cor",
    `${formatDatePtBr(input.patient.birthDate)}  |  Sexo: ${BIOLOGICAL_SEX_PT[input.patient.biologicalSex]}  |  Raça/Cor: ${RACE_COLOR_PT[input.patient.raceColor]}`,
  );
  drawKeyValue("Nome da Mãe", input.patient.motherName?.trim() || "Não informado");
  drawKeyValue(
    "Contato",
    `Telefone: ${input.patient.phone}${input.patient.phoneIsWhatsapp ? " (WhatsApp)" : ""}${input.patient.email?.trim() ? `  |  E-mail: ${input.patient.email.trim()}` : ""}`,
  );
  drawKeyValue("Endereço", buildPatientAddress(input.patient));
  if (input.patient.guardianName?.trim()) {
    const rel = input.patient.guardianRelationship?.trim()
      ? ` (${input.patient.guardianRelationship.trim()})`
      : "";
    drawKeyValue(
      "Responsável Legal",
      `${input.patient.guardianName.trim()}${rel}${input.patient.guardianCpf ? `  |  CPF: ${formatCpfPtBr(input.patient.guardianCpf)}` : ""}`,
    );
  }
  if (input.patient.emergencyContactName?.trim()) {
    drawKeyValue(
      "Contato de Emergência",
      `${input.patient.emergencyContactName.trim()}${input.patient.emergencyContactPhone?.trim() ? ` — ${input.patient.emergencyContactPhone.trim()}` : ""}`,
    );
  }
  drawKeyValue("Cadastro na Clínica desde", formatDateTimeBahiaPtBr(input.patient.createdAt));
  cursorY -= 4;

  drawSection("2.", "Controladora, Operadora e Encarregado (DPO)");
  drawKeyValue("Controladora", input.noticeClinic.legalName);
  drawKeyValue("Nome Fantasia", input.noticeClinic.displayName);
  drawKeyValue("CNPJ", input.noticeClinic.cnpj ?? "Não informado");
  drawKeyValue("Endereço", input.noticeClinic.address || "Não informado");
  drawKeyValue(
    "Operadora da Plataforma",
    `${input.platformName} (atua sob contrato de operador nos termos do Art. 39 da LGPD, exclusivamente segundo as instruções da Controladora).`,
  );
  const contact = privacyNoticeContact(input.noticeClinic);
  drawKeyValue(
    "Encarregado (DPO)",
    contact.isClinicFallback
      ? "A Clínica ainda não designou encarregado específico; o canal de privacidade é atendido diretamente pela Clínica."
      : (contact.name ?? "Canal de Encarregado da Clínica"),
  );
  drawKeyValue(
    "Canais de Atendimento ao Titular",
    [
      contact.email ? `E-mail: ${contact.email}` : "",
      contact.phone ? `Telefone/WhatsApp: ${contact.phone}` : "",
      "Presencial: na recepção da Clínica",
    ]
      .filter((s) => s.length > 0)
      .join("  |  "),
  );
  cursorY -= 4;

  drawSection("3.", "Origem dos Dados Tratados");
  drawParagraph(ART19_ORIGIN_PARAGRAPH);

  drawSection("4.", "Critérios, Finalidades e Bases Legais do Tratamento");
  for (const [title, detail] of ART19_PURPOSES_ITEMS) drawBullet(title, detail);

  drawSection("5.", "Prazos de Guarda e Retenção");
  for (const [title, detail] of ART19_RETENTION_ITEMS) drawBullet(title, detail);

  drawSection("6.", "Registros de Ciência e Consentimentos do Titular");
  if (input.privacyRecords.length === 0) {
    drawParagraph(
      "Sem registro formal de ciência ou consentimento opcional na base atual para este titular.",
      TEXT_MUTED,
    );
  } else {
    for (const subject of PRIVACY_RECORD_SUBJECTS) {
      const latest = input.privacyRecords.find((record) => record.subject === subject);
      const label = PRIVACY_SUBJECT_LABELS[subject];
      drawKeyValue(
        label,
        latest === undefined
          ? "Sem registro"
          : `${PRIVACY_ACTION_PT[latest.action]} em ${formatDateTimeBahiaPtBr(latest.recordedAt)} (${PRIVACY_CHANNEL_PT[latest.channel]} · ${PRIVACY_DECLARANT_PT[latest.declarant]} · versão ${latest.textVersion})`,
      );
    }
    cursorY -= 4;
    drawParagraph(
      `Histórico completo de declarações registradas (${input.privacyRecords.length}):`,
      TEXT_MUTED,
    );
    for (const record of input.privacyRecords) {
      drawBullet(
        `${PRIVACY_SUBJECT_LABELS[record.subject]} — ${PRIVACY_ACTION_PT[record.action]}`,
        `${formatDateTimeBahiaPtBr(record.recordedAt)}  |  Canal: ${PRIVACY_CHANNEL_PT[record.channel]}  |  Declarante: ${PRIVACY_DECLARANT_PT[record.declarant]}  |  Versão: ${record.textVersion}`,
      );
    }
  }

  drawSection("7.", "Categorias de Compartilhamento");
  for (const [title, detail] of art19SharingItems(input.platformName)) drawBullet(title, detail);

  const segLines = wrapParagraph(ART19_SEGREGATION_BODY, fontRegular, 8.1, CONTENT_WIDTH - 20);
  const segHeight = 26 + segLines.length * 11;
  ensureSpace(segHeight + 36);
  const segBottom = cursorY - segHeight;
  page.drawRectangle({
    x: MARGIN_X,
    y: segBottom,
    width: CONTENT_WIDTH,
    height: segHeight,
    color: SURFACE_WARN,
    borderColor: BORDER_WARN,
    borderWidth: 0.8,
  });
  page.drawText(sanitizeWinAnsi(ART19_SEGREGATION_TITLE), {
    x: MARGIN_X + 10,
    y: cursorY - 14,
    size: 8.3,
    font: fontBold,
    color: BRAND_NAVY,
  });
  let segY = cursorY - 26;
  for (const line of segLines) {
    page.drawText(line, {
      x: MARGIN_X + 10,
      y: segY,
      size: 8.1,
      font: fontRegular,
      color: TEXT_DARK,
    });
    segY -= 11;
  }
  cursorY = segBottom - 16;

  ensureSpace(24);
  const place = input.clinic.city.length > 0 ? `${input.clinic.city}, ` : "";
  page.drawText(sanitizeWinAnsi(`${place}${formatFormalDateBahiaPtBr(input.exportedAt)}`), {
    x: MARGIN_X,
    y: cursorY,
    size: 8.8,
    font: fontRegular,
    color: TEXT_DARK,
  });

  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i += 1) {
    const p = pages[i];
    if (p !== undefined) {
      drawFooter(p, fontRegular, fontBold, input.clinic, input.exportedAt, i + 1, totalPages);
    }
  }

  return pdfDoc.save();
}
