import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { PDFFont, PDFPage, RGB } from "pdf-lib";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  attachments,
  clinicSettings,
  clinicalDocuments,
  clinicalRecordAddendums,
  clinicalRecords,
  examOrders,
  patientAllergies,
  patientConditions,
  patientMedications,
  patients,
  professionals,
  specialties,
  users,
} from "@/db/schema";
import type {
  AllergyCategory,
  AllergySeverity,
  AllergyStatus,
  BiologicalSex,
  ClinicalDocumentType,
  ConditionStatus,
  ExamOrderStatus,
  ExamResultClassification,
  RaceColor,
} from "@/db/schema/enums";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  DOCUMENT_TITLE_PT,
  formatDateTimeBahiaPtBr,
  formatFormalDateBahiaPtBr,
} from "@/lib/documents/pdf-renderer";
import { getClinicProfile } from "@/lib/env";
import type { ClinicProfile } from "@/lib/env";
import { patientIdParamSchema } from "./patient-schemas";
import { PatientNotFoundError } from "./patient-service";

/**
 * Clínica Chang brand palette (Deep Slate Navy & Coastal Aqua).
 */
const BRAND_NAVY: RGB = rgb(0x26 / 255, 0x35 / 255, 0x47 / 255);
const BRAND_AQUA: RGB = rgb(0x9e / 255, 0xd8 / 255, 0xdf / 255);
const BRAND_TEAL: RGB = rgb(0x1e / 255, 0x7a / 255, 0x84 / 255);
const TEXT_DARK: RGB = rgb(0x1e / 255, 0x29 / 255, 0x3b / 255);
const TEXT_MUTED: RGB = rgb(0x47 / 255, 0x55 / 255, 0x69 / 255);
const SURFACE_SOFT: RGB = rgb(0xf4 / 255, 0xf8 / 255, 0xfa / 255);
const SURFACE_WARN: RGB = rgb(0xff / 255, 0xfb / 255, 0xeb / 255);
const BORDER_LIGHT: RGB = rgb(0xcb / 255, 0xd5 / 255, 0xe1 / 255);
const BORDER_WARN: RGB = rgb(0xf5 / 255, 0x9e / 255, 0x0b / 255);
const WHITE: RGB = rgb(1, 1, 1);

const PAGE_WIDTH = 595.28; // A4 portrait (pt)
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 44;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const FOOTER_SAFE_Y = 74;

/**
 * Medical-only document types. `PSYCHOLOGY_DECLARATION` is strictly excluded
 * per CFP Res. 01/2009 & CFP Res. 06/2019 segregation invariants.
 */
const MEDICAL_DOCUMENT_TYPES: readonly ClinicalDocumentType[] = [
  "PRESCRIPTION",
  "MEDICAL_CERTIFICATE",
  "REFERRAL",
  "EXAM_REQUEST",
  "ULTRASOUND_REPORT",
];

const BIOLOGICAL_SEX_PT: Readonly<Record<BiologicalSex, string>> = {
  FEMALE: "Feminino",
  MALE: "Masculino",
  INTERSEX: "Intersexo",
  UNKNOWN: "Não informado",
};

const RACE_COLOR_PT: Readonly<Record<RaceColor, string>> = {
  BRANCA: "Branca",
  PRETA: "Preta",
  PARDA: "Parda",
  AMARELA: "Amarela",
  INDIGENA: "Indígena",
  UNINFORMED: "Não informada",
};

const ALLERGY_CATEGORY_PT: Readonly<Record<AllergyCategory, string>> = {
  MEDICATION: "Medicamento",
  FOOD: "Alimento",
  ENVIRONMENTAL: "Ambiental",
  LATEX: "Látex",
  CONTRAST: "Contraste",
  OTHER: "Outro",
};

const ALLERGY_SEVERITY_PT: Readonly<Record<AllergySeverity, string>> = {
  MILD: "Leve",
  MODERATE: "Moderada",
  SEVERE: "Grave",
  LIFE_THREATENING: "Risco de vida",
};

const ALLERGY_STATUS_PT: Readonly<Record<AllergyStatus, string>> = {
  ACTIVE: "Ativa",
  RESOLVED: "Resolvida",
  REFUTED: "Descartada",
};

const CONDITION_STATUS_PT: Readonly<Record<ConditionStatus, string>> = {
  ACTIVE: "Ativa",
  REMISSION: "Em remissão",
  RESOLVED: "Resolvida",
};

const EXAM_STATUS_PT: Readonly<Record<ExamOrderStatus, string>> = {
  PENDING: "Pendente",
  RESULT_RECEIVED: "Resultado recebido",
  REVIEWED: "Revisado pelo médico",
  CANCELLED: "Cancelado",
};

const EXAM_CLASSIFICATION_PT: Readonly<Record<ExamResultClassification, string>> = {
  NORMAL: "Normal",
  ABNORMAL: "Alterado",
  INCONCLUSIVE: "Inconclusivo",
};

export interface IntegralProntuarioExportResult {
  readonly pdfBytes: Uint8Array;
  readonly filename: string;
}

interface ExportProfessionalIdentity {
  readonly fullName: string;
  readonly signatureTitlePt: string;
  readonly councilType: string;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly rqeNumber: string | null;
}

interface ExportAddendumItem {
  readonly id: string;
  readonly clinicalRecordId: string;
  readonly reason: string;
  readonly content: string;
  readonly createdAt: Date;
  readonly author: ExportProfessionalIdentity;
}

interface ExportSignedRecordItem {
  readonly id: string;
  readonly specialtyNamePt: string;
  readonly subjective: string | null;
  readonly objective: string | null;
  readonly assessment: string | null;
  readonly plan: string | null;
  readonly vitalSigns: Record<string, unknown> | null;
  readonly primaryCid10Code: string | null;
  readonly secondaryCid10Codes: readonly string[];
  readonly ciap2Codes: readonly string[];
  readonly signedAt: Date | null;
  readonly createdAt: Date;
  readonly contentHash: string | null;
  readonly professional: ExportProfessionalIdentity;
  readonly addendums: readonly ExportAddendumItem[];
}

interface ExportExamOrderItem {
  readonly id: string;
  readonly examName: string;
  readonly examCategory: string | null;
  readonly clinicalIndication: string | null;
  readonly status: ExamOrderStatus;
  readonly resultSummary: string | null;
  readonly resultClassification: ExamResultClassification | null;
  readonly resultDate: string | null;
  readonly createdAt: Date;
  readonly reviewedAt: Date | null;
  readonly requestedByName: string;
  readonly attachmentFileName: string | null;
}

interface ExportDocumentSummaryItem {
  readonly id: string;
  readonly documentType: ClinicalDocumentType;
  readonly titlePt: string;
  readonly verificationCode: string;
  readonly issuedAt: Date;
  readonly revokedAt: Date | null;
  readonly revocationReason: string | null;
  readonly professionalName: string;
  readonly councilLine: string;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function isDoctorWithActiveCrm(actor: AuthActor): boolean {
  return hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
}

/**
 * Standard PDF Type1 fonts use WinAnsi encoding (CP1252).
 * Preserves all Portuguese Latin-1 diacritics while safely replacing
 * unsupported Unicode symbols so PDF generation never throws.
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

function formatCnsPtBr(cns: string | null): string {
  if (cns === null) {
    return "Não informado";
  }
  const digits = cns.replace(/\D/g, "");
  if (digits.length !== 15) {
    return cns;
  }
  return `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7, 11)} ${digits.slice(11, 15)}`;
}

function formatDatePtBr(rawDate: string | null): string {
  if (rawDate === null) {
    return "Não informada";
  }
  const trimmed = rawDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match === null) {
    return trimmed;
  }
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function formatCepPtBr(cep: string): string {
  const digits = cep.replace(/\D/g, "");
  if (digits.length !== 8) {
    return cep.trim();
  }
  return `${digits.slice(0, 5)}-${digits.slice(5, 8)}`;
}

function computeAgePtBr(birthDateIso: string, referenceDate: Date): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDateIso.trim());
  if (match === null) {
    return null;
  }
  const birthYear = Number(match[1]);
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);
  if (!Number.isFinite(birthYear) || !Number.isFinite(birthMonth) || !Number.isFinite(birthDay)) {
    return null;
  }

  const refParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(referenceDate);

  const refYear = Number(refParts.find((p) => p.type === "year")?.value ?? "0");
  const refMonth = Number(refParts.find((p) => p.type === "month")?.value ?? "0");
  const refDay = Number(refParts.find((p) => p.type === "day")?.value ?? "0");
  if (refYear === 0 || refMonth === 0 || refDay === 0) {
    return null;
  }

  let age = refYear - birthYear;
  if (refMonth < birthMonth || (refMonth === birthMonth && refDay < birthDay)) {
    age -= 1;
  }
  if (age < 0) {
    return null;
  }
  if (age === 0) {
    return "< 1 ano";
  }
  return age === 1 ? "1 ano" : `${age} anos`;
}

function formatCouncilRegistration(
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

function formatBahiaDateCompact(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}${m}${d}`;
}

function formatVitalSignsSummary(vitalSigns: Record<string, unknown> | null): string | null {
  if (vitalSigns === null) {
    return null;
  }
  const parts: string[] = [];
  const readNum = (key: string): number | null => {
    const val = vitalSigns[key];
    return typeof val === "number" && Number.isFinite(val) ? val : null;
  };

  const sbp = readNum("systolicBpMmHg") ?? readNum("systolicBp");
  const dbp = readNum("diastolicBpMmHg") ?? readNum("diastolicBp");
  if (sbp !== null && dbp !== null) {
    parts.push(`PA: ${sbp}x${dbp} mmHg`);
  }
  const hr = readNum("heartRateBpm") ?? readNum("heartRate");
  if (hr !== null) {
    parts.push(`FC: ${hr} bpm`);
  }
  const rr = readNum("respiratoryRateRpm") ?? readNum("respiratoryRate");
  if (rr !== null) {
    parts.push(`FR: ${rr} irpm`);
  }
  const temp = readNum("temperatureC") ?? readNum("temperature");
  if (temp !== null) {
    parts.push(`Temp: ${temp.toFixed(1)} °C`);
  }
  const spo2 = readNum("spo2Pct") ?? readNum("spo2");
  if (spo2 !== null) {
    parts.push(`SpO2: ${spo2}%`);
  }
  const weight = readNum("weightKg") ?? readNum("weight");
  if (weight !== null) {
    parts.push(`Peso: ${weight} kg`);
  }
  const height = readNum("heightCm") ?? readNum("height");
  if (height !== null) {
    parts.push(`Altura: ${height} cm`);
  }
  const bmi = readNum("bmi");
  if (bmi !== null) {
    parts.push(`IMC: ${bmi.toFixed(1)} kg/m²`);
  }
  const glucose = readNum("bloodGlucoseMgDl") ?? readNum("glucose");
  if (glucose !== null) {
    parts.push(`Glicemia: ${glucose} mg/dL`);
  }

  return parts.length > 0 ? parts.join("  |  ") : null;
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
      } else if (current.length > 0) {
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
    size: 16,
    color: WHITE,
    borderColor: BRAND_AQUA,
    borderWidth: 1.3,
  });

  page.drawCircle({ x: centerX - 5.8, y: centerY + 8, size: 1.7, color: BRAND_NAVY });
  page.drawCircle({ x: centerX + 5.8, y: centerY + 8, size: 1.7, color: BRAND_NAVY });

  page.drawLine({
    start: { x: centerX - 5.8, y: centerY + 8 },
    end: { x: centerX - 6.6, y: centerY + 1.8 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX - 6.6, y: centerY + 1.8 },
    end: { x: centerX - 3.5, y: centerY - 2.8 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX - 3.5, y: centerY - 2.8 },
    end: { x: centerX, y: centerY - 4 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });

  page.drawLine({
    start: { x: centerX + 5.8, y: centerY + 8 },
    end: { x: centerX + 6.6, y: centerY + 1.8 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX + 6.6, y: centerY + 1.8 },
    end: { x: centerX + 3.5, y: centerY - 2.8 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX + 3.5, y: centerY - 2.8 },
    end: { x: centerX, y: centerY - 4 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });

  page.drawLine({
    start: { x: centerX, y: centerY - 4 },
    end: { x: centerX, y: centerY - 8.5 },
    thickness: 1.6,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX, y: centerY - 8.5 },
    end: { x: centerX + 4, y: centerY - 9.8 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX + 4, y: centerY - 9.8 },
    end: { x: centerX + 7.5, y: centerY - 6.6 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });
  page.drawLine({
    start: { x: centerX + 7.5, y: centerY - 6.6 },
    end: { x: centerX + 7.5, y: centerY - 3 },
    thickness: 1.5,
    color: BRAND_NAVY,
  });

  page.drawEllipse({
    x: centerX + 7.5,
    y: centerY - 1.3,
    xScale: 3.2,
    yScale: 3.2,
    color: BRAND_AQUA,
    borderColor: BRAND_NAVY,
    borderWidth: 1.4,
  });
  page.drawCircle({ x: centerX + 7.5, y: centerY - 1.3, size: 1.1, color: BRAND_NAVY });
}

function buildClinicLegalLine(clinic: ClinicProfile): string {
  const parts: string[] = [clinic.address];
  if (clinic.phone !== undefined && clinic.phone.trim().length > 0) {
    parts.push(`Tel: ${clinic.phone.trim()}`);
  }
  if (clinic.email !== undefined && clinic.email.trim().length > 0) {
    parts.push(`E-mail: ${clinic.email.trim()}`);
  }
  if (clinic.cnpj.trim().length > 0) {
    parts.push(`CNPJ: ${clinic.cnpj.trim()}`);
  }
  if (clinic.cnes !== undefined && clinic.cnes.trim().length > 0) {
    parts.push(`CNES: ${clinic.cnes.trim()}`);
  }
  return parts.join("  •  ");
}

function drawPageHeader(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  clinic: ClinicProfile,
  patientDisplayName: string,
): number {
  const textStartX = MARGIN_X + 42;
  const legalFontSize = 7.2;
  const legalLineHeight = 9.5;
  const maxLegalWidth = PAGE_WIDTH - MARGIN_X - textStartX;
  const legalLines = wrapParagraph(
    buildClinicLegalLine(clinic),
    fontRegular,
    legalFontSize,
    maxLegalWidth,
  );
  const extraHeight = Math.max(0, legalLines.length - 1) * legalLineHeight;
  const headerHeight = 76 + extraHeight;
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
    y: headerY - 5,
    width: PAGE_WIDTH,
    height: 5,
    color: BRAND_AQUA,
  });

  drawStethoscopeLogoMark(page, MARGIN_X + 16, headerY + headerHeight / 2);

  page.drawText(sanitizeWinAnsi(clinic.name.toUpperCase()), {
    x: textStartX,
    y: PAGE_HEIGHT - 27,
    size: 15,
    font: fontBold,
    color: WHITE,
  });

  const rightLabel = sanitizeWinAnsi("CÓPIA INTEGRAL DO PRONTUÁRIO MÉDICO");
  const rightLabelWidth = fontBold.widthOfTextAtSize(rightLabel, 7.8);
  page.drawText(rightLabel, {
    x: PAGE_WIDTH - MARGIN_X - rightLabelWidth,
    y: PAGE_HEIGHT - 26,
    size: 7.8,
    font: fontBold,
    color: BRAND_AQUA,
  });

  const patientSub = sanitizeWinAnsi(`Paciente: ${patientDisplayName}`);
  page.drawText(patientSub, {
    x: textStartX,
    y: PAGE_HEIGHT - 41,
    size: 8.2,
    font: fontRegular,
    color: BRAND_AQUA,
  });

  let legalY = PAGE_HEIGHT - 55;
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

  return headerY - 22;
}

function drawPageFooter(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  clinic: ClinicProfile,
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

  const leftTitle = sanitizeWinAnsi(
    `LGPD (Lei nº 13.709/2018, Art. 18)  •  Resolução CFM nº 1.821/2007  •  Emitido em ${formatDateTimeBahiaPtBr(exportedAt)}`,
  );
  page.drawText(leftTitle, {
    x: MARGIN_X,
    y: lineY - 12,
    size: 7.4,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const pageLabel = sanitizeWinAnsi(`Página ${pageNumber} de ${totalPages}`);
  const pageLabelWidth = fontBold.widthOfTextAtSize(pageLabel, 7.8);
  page.drawText(pageLabel, {
    x: PAGE_WIDTH - MARGIN_X - pageLabelWidth,
    y: lineY - 12,
    size: 7.8,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const legalFooterText = `Cópia integral do prontuário médico gerada por ${clinic.name}. Registros psicológicos são mantidos em sigilo segregado (Resolução CFP nº 01/2009) e não compõem esta cópia médica. Documento confidencial protegido por sigilo profissional.`;
  const footerLines = wrapParagraph(legalFooterText, fontRegular, 6.8, CONTENT_WIDTH);
  let footerY = lineY - 23;
  for (const line of footerLines) {
    page.drawText(line, {
      x: MARGIN_X,
      y: footerY,
      size: 6.8,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    footerY -= 8.2;
  }
}

async function resolveEffectiveClinicProfile(dbOrTx: DbOrTx): Promise<ClinicProfile> {
  const defaults = getClinicProfile();
  const [settings] = await dbOrTx
    .select()
    .from(clinicSettings)
    .where(eq(clinicSettings.id, "default"))
    .limit(1);

  if (settings === undefined) {
    return defaults;
  }

  const pickRequired = (value: string | null | undefined, fallback: string): string => {
    const trimmed = value?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : fallback;
  };

  const pickOptional = (
    value: string | null | undefined,
    fallback: string | undefined,
  ): string | undefined => {
    const trimmed = value?.trim() ?? "";
    return trimmed.length > 0 ? trimmed : fallback;
  };

  const phone = pickOptional(settings.phone, defaults.phone);
  const email = pickOptional(settings.email, defaults.email);
  const cnes = pickOptional(settings.cnes, defaults.cnes);

  return {
    name: pickRequired(settings.clinicName, defaults.name),
    address: pickRequired(settings.address, defaults.address),
    city: pickRequired(settings.city, defaults.city),
    cnpj: pickRequired(settings.cnpj, defaults.cnpj),
    ...(phone !== undefined ? { phone } : {}),
    ...(email !== undefined ? { email } : {}),
    ...(cnes !== undefined ? { cnes } : {}),
  };
}

function extractDocumentTitleFromPayload(
  documentType: ClinicalDocumentType,
  payload: Record<string, unknown>,
): string {
  const rawTitle = payload.title;
  if (typeof rawTitle === "string" && rawTitle.trim().length > 0) {
    return rawTitle.trim();
  }
  return DOCUMENT_TITLE_PT[documentType];
}

function buildPatientAddress(patient: {
  readonly addressStreet: string | null;
  readonly addressNumber: string | null;
  readonly addressComplement: string | null;
  readonly addressNeighborhood: string | null;
  readonly addressCity: string | null;
  readonly addressUf: string | null;
  readonly addressCep: string | null;
}): string {
  const street = patient.addressStreet?.trim() ?? "";
  const number = patient.addressNumber?.trim() ?? "";
  const complement = patient.addressComplement?.trim() ?? "";
  const neighborhood = patient.addressNeighborhood?.trim() ?? "";
  const city = patient.addressCity?.trim() ?? "";
  const uf = patient.addressUf?.trim().toUpperCase() ?? "";
  const cep = patient.addressCep?.trim() ?? "";

  const streetPart = [street, number.length > 0 ? `nº ${number}` : "", complement]
    .filter((p) => p.length > 0)
    .join(", ");
  const cityUfPart =
    city.length > 0 && uf.length > 0 ? `${city}/${uf}` : city.length > 0 ? city : "";
  const cepPart = cep.length > 0 ? `CEP ${formatCepPtBr(cep)}` : "";

  const segments = [streetPart, neighborhood, cityUfPart, cepPart].filter((s) => s.length > 0);
  return segments.length > 0 ? segments.join(" - ") : "Não informado";
}

/**
 * Exports the patient's integral medical record (`Cópia Integral do Prontuário Médico`)
 * as a branded multi-page PDF pursuant to LGPD (Lei nº 13.709/2018, Art. 18) and
 * CFM Resolution nº 1.821/2007.
 *
 * Security & Compliance Invariants:
 * - Strictly restricted to active-CRM `DOCTOR` actors. Explicitly denies `SECRETARY`,
 *   `ADMIN`-only, and `PSYCHOLOGIST` without `DOCTOR` (403 + `ACCESS_DENIED` audit log).
 * - Strictly excludes `psychology_records`, `psychology_record_addendums`, and
 *   `PSYCHOLOGY_DECLARATION` documents (CFP Resolution nº 01/2009 isolation).
 * - Includes only `SIGNED` `clinical_records` (and their append-only addendums).
 * - Records a fail-closed `PATIENT_RECORD_EXPORTED` audit log inside a PostgreSQL transaction.
 */
export async function exportPatientIntegralProntuarioPdf(
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<IntegralProntuarioExportResult> {
  const parsedPatientIdCheck = patientIdParamSchema.safeParse(rawPatientId);
  const safeAuditPatientId = parsedPatientIdCheck.success ? parsedPatientIdCheck.data : null;

  if (!isDoctorWithActiveCrm(actor)) {
    await recordAuditEvent(db, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ACCESS_DENIED",
      resourceType: "patient_integral_record",
      resourceId: safeAuditPatientId,
      patientId: safeAuditPatientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        reason: "Only active-CRM DOCTOR may export integral medical record PDF",
      },
    });

    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_records",
      action: "export",
      userMessagePtBr:
        "Acesso negado: apenas médicos com registro CRM ativo podem exportar a cópia integral do prontuário médico.",
    });
  }

  const patientId = patientIdParamSchema.parse(rawPatientId);
  const exportedAt = new Date();

  const snapshot = await db.transaction(async (tx) => {
    const [patient] = await tx
      .select()
      .from(patients)
      .where(eq(patients.id, patientId))
      .limit(1);

    if (patient === undefined) {
      throw new PatientNotFoundError(patientId);
    }

    const clinic = await resolveEffectiveClinicProfile(tx);

    // Load exporting doctor details (if professionalId is present)
    let exportingDoctor: ExportProfessionalIdentity | null = null;
    if (actor.professionalId !== null) {
      const [docRow] = await tx
        .select({
          fullName: users.fullName,
          signatureTitlePt: professionals.signatureTitlePt,
          councilType: professionals.councilType,
          councilNumber: professionals.councilNumber,
          councilUf: professionals.councilUf,
          rqeNumber: professionals.rqeNumber,
        })
        .from(professionals)
        .innerJoin(users, eq(professionals.userId, users.id))
        .where(eq(professionals.id, actor.professionalId))
        .limit(1);

      if (docRow !== undefined) {
        exportingDoctor = docRow;
      }
    }

    const allergiesRows = await tx
      .select()
      .from(patientAllergies)
      .where(eq(patientAllergies.patientId, patientId))
      .orderBy(asc(patientAllergies.status), desc(patientAllergies.recordedAt));

    const conditionsRows = await tx
      .select()
      .from(patientConditions)
      .where(eq(patientConditions.patientId, patientId))
      .orderBy(asc(patientConditions.clinicalStatus), desc(patientConditions.createdAt));

    const medicationsRows = await tx
      .select()
      .from(patientMedications)
      .where(eq(patientMedications.patientId, patientId))
      .orderBy(desc(patientMedications.isActive), desc(patientMedications.createdAt));

    // Load ONLY SIGNED medical clinical_records (never drafts, never psychology_records)
    const signedRecordRows = await tx
      .select({
        id: clinicalRecords.id,
        specialtyNamePt: specialties.namePt,
        subjective: clinicalRecords.subjective,
        objective: clinicalRecords.objective,
        assessment: clinicalRecords.assessment,
        plan: clinicalRecords.plan,
        vitalSigns: clinicalRecords.vitalSigns,
        primaryCid10Code: clinicalRecords.primaryCid10Code,
        secondaryCid10Codes: clinicalRecords.secondaryCid10Codes,
        ciap2Codes: clinicalRecords.ciap2Codes,
        signedAt: clinicalRecords.signedAt,
        createdAt: clinicalRecords.createdAt,
        contentHash: clinicalRecords.contentHash,
        profFullName: users.fullName,
        profSignatureTitlePt: professionals.signatureTitlePt,
        profCouncilType: professionals.councilType,
        profCouncilNumber: professionals.councilNumber,
        profCouncilUf: professionals.councilUf,
        profRqeNumber: professionals.rqeNumber,
      })
      .from(clinicalRecords)
      .innerJoin(specialties, eq(clinicalRecords.specialtyId, specialties.id))
      .innerJoin(professionals, eq(clinicalRecords.professionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(
        and(eq(clinicalRecords.patientId, patientId), eq(clinicalRecords.status, "SIGNED")),
      )
      .orderBy(asc(clinicalRecords.signedAt), asc(clinicalRecords.createdAt));

    const signedRecordIds = signedRecordRows.map((r) => r.id);
    const addendumsByRecordId = new Map<string, ExportAddendumItem[]>();

    if (signedRecordIds.length > 0) {
      const addendumRows = await tx
        .select({
          id: clinicalRecordAddendums.id,
          clinicalRecordId: clinicalRecordAddendums.clinicalRecordId,
          reason: clinicalRecordAddendums.reason,
          content: clinicalRecordAddendums.content,
          createdAt: clinicalRecordAddendums.createdAt,
          authorFullName: users.fullName,
          authorSignatureTitlePt: professionals.signatureTitlePt,
          authorCouncilType: professionals.councilType,
          authorCouncilNumber: professionals.councilNumber,
          authorCouncilUf: professionals.councilUf,
          authorRqeNumber: professionals.rqeNumber,
        })
        .from(clinicalRecordAddendums)
        .innerJoin(
          professionals,
          eq(clinicalRecordAddendums.authorProfessionalId, professionals.id),
        )
        .innerJoin(users, eq(professionals.userId, users.id))
        .where(inArray(clinicalRecordAddendums.clinicalRecordId, signedRecordIds))
        .orderBy(asc(clinicalRecordAddendums.createdAt));

      for (const row of addendumRows) {
        const list = addendumsByRecordId.get(row.clinicalRecordId) ?? [];
        list.push({
          id: row.id,
          clinicalRecordId: row.clinicalRecordId,
          reason: row.reason,
          content: row.content,
          createdAt: row.createdAt,
          author: {
            fullName: row.authorFullName,
            signatureTitlePt: row.authorSignatureTitlePt,
            councilType: row.authorCouncilType,
            councilNumber: row.authorCouncilNumber,
            councilUf: row.authorCouncilUf,
            rqeNumber: row.authorRqeNumber,
          },
        });
        addendumsByRecordId.set(row.clinicalRecordId, list);
      }
    }

    const signedRecords: ExportSignedRecordItem[] = signedRecordRows.map((row) => ({
      id: row.id,
      specialtyNamePt: row.specialtyNamePt,
      subjective: row.subjective,
      objective: row.objective,
      assessment: row.assessment,
      plan: row.plan,
      vitalSigns: row.vitalSigns,
      primaryCid10Code: row.primaryCid10Code,
      secondaryCid10Codes: row.secondaryCid10Codes,
      ciap2Codes: row.ciap2Codes,
      signedAt: row.signedAt,
      createdAt: row.createdAt,
      contentHash: row.contentHash,
      professional: {
        fullName: row.profFullName,
        signatureTitlePt: row.profSignatureTitlePt,
        councilType: row.profCouncilType,
        councilNumber: row.profCouncilNumber,
        councilUf: row.profCouncilUf,
        rqeNumber: row.profRqeNumber,
      },
      addendums: addendumsByRecordId.get(row.id) ?? [],
    }));

    const examOrderRows = await tx
      .select({
        id: examOrders.id,
        examName: examOrders.examName,
        examCategory: examOrders.examCategory,
        clinicalIndication: examOrders.clinicalIndication,
        status: examOrders.status,
        resultSummary: examOrders.resultSummary,
        resultClassification: examOrders.resultClassification,
        resultDate: examOrders.resultDate,
        createdAt: examOrders.createdAt,
        reviewedAt: examOrders.reviewedAt,
        requestedByName: users.fullName,
        attachmentFileName: attachments.fileName,
      })
      .from(examOrders)
      .innerJoin(professionals, eq(examOrders.requestedByProfessionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .leftJoin(attachments, eq(examOrders.resultAttachmentId, attachments.id))
      .where(eq(examOrders.patientId, patientId))
      .orderBy(desc(examOrders.createdAt));

    // Strictly exclude PSYCHOLOGY_DECLARATION documents (CFP Res. 01/2009 & 06/2019)
    const documentRows = await tx
      .select({
        id: clinicalDocuments.id,
        documentType: clinicalDocuments.documentType,
        payload: clinicalDocuments.payload,
        verificationCode: clinicalDocuments.verificationCode,
        issuedAt: clinicalDocuments.issuedAt,
        revokedAt: clinicalDocuments.revokedAt,
        revocationReason: clinicalDocuments.revocationReason,
        profFullName: users.fullName,
        profCouncilType: professionals.councilType,
        profCouncilNumber: professionals.councilNumber,
        profCouncilUf: professionals.councilUf,
      })
      .from(clinicalDocuments)
      .innerJoin(professionals, eq(clinicalDocuments.professionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(
        and(
          eq(clinicalDocuments.patientId, patientId),
          inArray(clinicalDocuments.documentType, [...MEDICAL_DOCUMENT_TYPES]),
          ne(clinicalDocuments.documentType, "PSYCHOLOGY_DECLARATION"),
        ),
      )
      .orderBy(desc(clinicalDocuments.issuedAt));

    const medicalDocuments: ExportDocumentSummaryItem[] = documentRows.map((row) => ({
      id: row.id,
      documentType: row.documentType,
      titlePt: extractDocumentTitleFromPayload(row.documentType, row.payload),
      verificationCode: row.verificationCode,
      issuedAt: row.issuedAt,
      revokedAt: row.revokedAt,
      revocationReason: row.revocationReason,
      professionalName: row.profFullName,
      councilLine: formatCouncilRegistration(
        row.profCouncilType,
        row.profCouncilNumber,
        row.profCouncilUf,
      ),
    }));

    const pdfBytes = await renderIntegralProntuarioPdfBytes({
      clinic,
      patient,
      exportingDoctor,
      exportedAt,
      allergies: allergiesRows,
      conditions: conditionsRows,
      medications: medicationsRows,
      signedRecords,
      examOrders: examOrderRows,
      documents: medicalDocuments,
    });

    const totalAddendums = signedRecords.reduce((acc, rec) => acc + rec.addendums.length, 0);
    const pdfSha256 = createHash("sha256").update(pdfBytes).digest("hex");

    // Fail-closed audit log inside the same transaction (CODING_STANDARDS.md §3.3)
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_RECORD_EXPORTED",
      resourceType: "patient_integral_record",
      resourceId: patient.id,
      patientId: patient.id,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        exportFormat: "PDF",
        legalBasis: "LGPD_ART_18_CFM_1821_2007",
        excludedPsychologyRecords: true,
        allergiesCount: allergiesRows.length,
        conditionsCount: conditionsRows.length,
        medicationsCount: medicationsRows.length,
        signedRecordsCount: signedRecords.length,
        addendumsCount: totalAddendums,
        examOrdersCount: examOrderRows.length,
        documentsCount: medicalDocuments.length,
        pdfSha256,
      },
    });

    const dateCompact = formatBahiaDateCompact(exportedAt);
    const safeIdPrefix = patient.id.replace(/[^a-f0-9-]/gi, "").slice(0, 8);
    const filename = `prontuario-integral-${safeIdPrefix}-${dateCompact}.pdf`;

    return { pdfBytes, filename };
  });

  return snapshot;
}

interface RenderIntegralProntuarioInput {
  readonly clinic: ClinicProfile;
  readonly patient: typeof patients.$inferSelect;
  readonly exportingDoctor: ExportProfessionalIdentity | null;
  readonly exportedAt: Date;
  readonly allergies: readonly (typeof patientAllergies.$inferSelect)[];
  readonly conditions: readonly (typeof patientConditions.$inferSelect)[];
  readonly medications: readonly (typeof patientMedications.$inferSelect)[];
  readonly signedRecords: readonly ExportSignedRecordItem[];
  readonly examOrders: readonly ExportExamOrderItem[];
  readonly documents: readonly ExportDocumentSummaryItem[];
}

async function renderIntegralProntuarioPdfBytes(
  input: RenderIntegralProntuarioInput,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const trimmedFullName = input.patient.fullName.trim();
  const trimmedSocialName = input.patient.socialName?.trim() ?? "";
  const hasDistinctSocialName =
    trimmedSocialName.length > 0 && trimmedSocialName !== trimmedFullName;
  const displayPatientName = hasDistinctSocialName ? trimmedSocialName : trimmedFullName;

  pdfDoc.setTitle(sanitizeWinAnsi(`CÓPIA INTEGRAL DO PRONTUÁRIO MÉDICO - ${input.clinic.name}`));
  pdfDoc.setAuthor(
    sanitizeWinAnsi(input.exportingDoctor?.fullName ?? input.clinic.name),
  );
  pdfDoc.setCreator("Clínica Chang EHR");
  pdfDoc.setProducer("Clínica Chang PDF Engine (LGPD Art. 18 / CFM 1.821/2007)");
  pdfDoc.setCreationDate(input.exportedAt);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pages: PDFPage[] = [];

  const createNewPage = (): { page: PDFPage; cursorY: number } => {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(page);
    const cursorY = drawPageHeader(
      page,
      fontRegular,
      fontBold,
      input.clinic,
      displayPatientName,
    );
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

  const drawSectionBanner = (indexLabel: string, title: string): void => {
    ensureSpace(34);
    cursorY -= 4;
    const bannerHeight = 20;
    const bannerBottomY = cursorY - bannerHeight;

    page.drawRectangle({
      x: MARGIN_X,
      y: bannerBottomY,
      width: CONTENT_WIDTH,
      height: bannerHeight,
      color: BRAND_NAVY,
    });
    page.drawRectangle({
      x: MARGIN_X,
      y: bannerBottomY,
      width: 4,
      height: bannerHeight,
      color: BRAND_AQUA,
    });

    page.drawText(sanitizeWinAnsi(`${indexLabel}  ${title.toUpperCase()}`), {
      x: MARGIN_X + 12,
      y: bannerBottomY + 6.5,
      size: 9,
      font: fontBold,
      color: WHITE,
    });

    cursorY = bannerBottomY - 12;
  };

  const drawKeyValueLines = (
    entries: readonly { readonly label: string; readonly value: string }[],
    fontSize = 8.8,
  ): void => {
    const lineHeight = fontSize + 4;
    for (const entry of entries) {
      const fullText = `${entry.label}: ${entry.value}`;
      const wrapped = wrapParagraph(fullText, fontRegular, fontSize, CONTENT_WIDTH - 8);
      for (let idx = 0; idx < wrapped.length; idx += 1) {
        const line = wrapped[idx] ?? "";
        ensureSpace(lineHeight);
        if (idx === 0) {
          const prefix = sanitizeWinAnsi(`${entry.label}: `);
          const prefixWidth = fontBold.widthOfTextAtSize(prefix, fontSize);
          page.drawText(prefix, {
            x: MARGIN_X + 4,
            y: cursorY,
            size: fontSize,
            font: fontBold,
            color: BRAND_NAVY,
          });
          const remainder = line.slice(prefix.length);
          if (remainder.length > 0) {
            page.drawText(remainder, {
              x: MARGIN_X + 4 + prefixWidth,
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
    }
  };

  const drawEmptyNotice = (message: string): void => {
    ensureSpace(18);
    page.drawText(sanitizeWinAnsi(message), {
      x: MARGIN_X + 6,
      y: cursorY,
      size: 8.8,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    cursorY -= 16;
  };

  // --- Cover / Title Block ---
  const mainTitle = sanitizeWinAnsi("CÓPIA INTEGRAL DO PRONTUÁRIO MÉDICO");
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
    x: MARGIN_X + 110,
    y: cursorY,
    width: CONTENT_WIDTH - 220,
    height: 2,
    color: BRAND_AQUA,
  });
  cursorY -= 14;

  // Legal Basis Notice Box
  const legalNotice =
    "Documento emitido em atendimento ao direito de acesso do titular (LGPD — Lei nº 13.709/2018, Art. 18) e às normas do Conselho Federal de Medicina (Resolução CFM nº 1.821/2007). Em cumprimento ao sigilo profissional regulamentado pela Resolução CFP nº 01/2009, registros psicológicos são mantidos em base segregada e não integram esta cópia médica.";
  const noticeLines = wrapParagraph(legalNotice, fontRegular, 8, CONTENT_WIDTH - 20);
  const noticeBoxHeight = noticeLines.length * 11 + 14;
  const noticeBottomY = cursorY - noticeBoxHeight;

  page.drawRectangle({
    x: MARGIN_X,
    y: noticeBottomY,
    width: CONTENT_WIDTH,
    height: noticeBoxHeight,
    color: SURFACE_SOFT,
    borderColor: BORDER_LIGHT,
    borderWidth: 0.7,
  });
  let noticeY = cursorY - 14;
  for (const line of noticeLines) {
    page.drawText(line, {
      x: MARGIN_X + 10,
      y: noticeY,
      size: 8,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    noticeY -= 11;
  }
  cursorY = noticeBottomY - 14;

  // --- SECTION 1: Patient Demographics ---
  drawSectionBanner("1.", "Identificação do Paciente");

  const ageText = computeAgePtBr(input.patient.birthDate, input.exportedAt);
  const birthLine =
    ageText !== null
      ? `${formatDatePtBr(input.patient.birthDate)} (${ageText})`
      : formatDatePtBr(input.patient.birthDate);

  const demographicEntries: { readonly label: string; readonly value: string }[] = [
    {
      label: hasDistinctSocialName ? "Nome Social" : "Nome Completo",
      value: displayPatientName,
    },
    ...(hasDistinctSocialName ? [{ label: "Nome Civil", value: trimmedFullName }] : []),
    {
      label: "CPF / CNS",
      value: `CPF: ${formatCpfPtBr(input.patient.cpf)}  |  CNS: ${formatCnsPtBr(input.patient.cns)}`,
    },
    {
      label: "Nascimento / Sexo / Raça-Cor",
      value: `${birthLine}  |  Sexo: ${BIOLOGICAL_SEX_PT[input.patient.biologicalSex]}  |  Raça/Cor: ${RACE_COLOR_PT[input.patient.raceColor]}`,
    },
    ...(input.patient.genderIdentity !== null && input.patient.genderIdentity.trim().length > 0
      ? [{ label: "Identidade de Gênero", value: input.patient.genderIdentity.trim() }]
      : []),
    {
      label: "Nome da Mãe",
      value: input.patient.motherName?.trim() || "Não informado",
    },
    {
      label: "Contato",
      value: `Telefone: ${input.patient.phone}${input.patient.phoneIsWhatsapp ? " (WhatsApp)" : ""}${input.patient.email !== null && input.patient.email.trim().length > 0 ? `  |  E-mail: ${input.patient.email.trim()}` : ""}`,
    },
    {
      label: "Endereço",
      value: buildPatientAddress(input.patient),
    },
  ];

  if (
    (input.patient.maritalStatus !== null && input.patient.maritalStatus.trim().length > 0) ||
    (input.patient.occupation !== null && input.patient.occupation.trim().length > 0)
  ) {
    demographicEntries.push({
      label: "Estado Civil / Ocupação",
      value: `${input.patient.maritalStatus?.trim() || "Não informado"}  |  ${input.patient.occupation?.trim() || "Não informada"}`,
    });
  }

  if (input.patient.guardianName !== null && input.patient.guardianName.trim().length > 0) {
    const rel = input.patient.guardianRelationship?.trim()
      ? ` (${input.patient.guardianRelationship.trim()})`
      : "";
    const gCpf =
      input.patient.guardianCpf !== null
        ? `  |  CPF: ${formatCpfPtBr(input.patient.guardianCpf)}`
        : "";
    demographicEntries.push({
      label: "Responsável Legal",
      value: `${input.patient.guardianName.trim()}${rel}${gCpf}`,
    });
  }

  if (
    input.patient.emergencyContactName !== null &&
    input.patient.emergencyContactName.trim().length > 0
  ) {
    const ePhone = input.patient.emergencyContactPhone?.trim()
      ? ` — ${input.patient.emergencyContactPhone.trim()}`
      : "";
    demographicEntries.push({
      label: "Contato de Emergência",
      value: `${input.patient.emergencyContactName.trim()}${ePhone}`,
    });
  }

  drawKeyValueLines(demographicEntries);
  cursorY -= 8;

  // --- SECTION 2: Allergies ---
  drawSectionBanner("2.", `Alergias e Reações Adversas (${input.allergies.length})`);
  if (input.allergies.length === 0) {
    drawEmptyNotice("Nenhuma alergia registrada no prontuário.");
  } else {
    for (const allergy of input.allergies) {
      const header = `• ${allergy.substance} [${ALLERGY_CATEGORY_PT[allergy.category]} | Gravidade: ${ALLERGY_SEVERITY_PT[allergy.severity]} | Status: ${ALLERGY_STATUS_PT[allergy.status]}]`;
      const details =
        allergy.reaction !== null && allergy.reaction.trim().length > 0
          ? `  Reação: ${allergy.reaction.trim()} (Registrada em ${formatDateTimeBahiaPtBr(allergy.recordedAt)})`
          : `  Registrada em ${formatDateTimeBahiaPtBr(allergy.recordedAt)}`;
      const lines = [
        ...wrapParagraph(header, fontBold, 8.8, CONTENT_WIDTH - 8),
        ...wrapParagraph(details, fontRegular, 8.2, CONTENT_WIDTH - 12),
      ];
      ensureSpace(lines.length * 12 + 4);
      const headerWrapped = wrapParagraph(header, fontBold, 8.8, CONTENT_WIDTH - 8);
      for (const l of headerWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 4,
          y: cursorY,
          size: 8.8,
          font: fontBold,
          color: BRAND_NAVY,
        });
        cursorY -= 12;
      }
      const detailWrapped = wrapParagraph(details, fontRegular, 8.2, CONTENT_WIDTH - 12);
      for (const l of detailWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 8,
          y: cursorY,
          size: 8.2,
          font: fontRegular,
          color: TEXT_MUTED,
        });
        cursorY -= 11;
      }
      cursorY -= 4;
    }
  }

  // --- SECTION 3: Conditions / Problem List ---
  drawSectionBanner("3.", `Condições Clínicas e Comorbidades (${input.conditions.length})`);
  if (input.conditions.length === 0) {
    drawEmptyNotice("Nenhuma condição clínica ou comorbidade registrada.");
  } else {
    for (const condition of input.conditions) {
      const codes: string[] = [];
      if (condition.cid10Code !== null) {
        codes.push(`CID-10: ${condition.cid10Code}`);
      }
      if (condition.ciap2Code !== null) {
        codes.push(`CIAP-2: ${condition.ciap2Code}`);
      }
      const codeStr = codes.length > 0 ? ` (${codes.join(" / ")})` : "";
      const header = `• ${condition.description}${codeStr} — Status: ${CONDITION_STATUS_PT[condition.clinicalStatus]}`;
      const metaParts: string[] = [];
      if (condition.onsetDate !== null) {
        metaParts.push(`Início: ${formatDatePtBr(condition.onsetDate)}`);
      }
      if (condition.notes !== null && condition.notes.trim().length > 0) {
        metaParts.push(`Observações: ${condition.notes.trim()}`);
      }

      const headerWrapped = wrapParagraph(header, fontBold, 8.8, CONTENT_WIDTH - 8);
      const metaWrapped =
        metaParts.length > 0
          ? wrapParagraph(`  ${metaParts.join("  |  ")}`, fontRegular, 8.2, CONTENT_WIDTH - 12)
          : [];
      ensureSpace((headerWrapped.length + metaWrapped.length) * 12 + 4);
      for (const l of headerWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 4,
          y: cursorY,
          size: 8.8,
          font: fontBold,
          color: BRAND_NAVY,
        });
        cursorY -= 12;
      }
      for (const l of metaWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 8,
          y: cursorY,
          size: 8.2,
          font: fontRegular,
          color: TEXT_MUTED,
        });
        cursorY -= 11;
      }
      cursorY -= 4;
    }
  }

  // --- SECTION 4: Medications ---
  drawSectionBanner("4.", `Medicamentos em Uso e Histórico (${input.medications.length})`);
  if (input.medications.length === 0) {
    drawEmptyNotice("Nenhum medicamento registrado no prontuário.");
  } else {
    for (const med of input.medications) {
      const statusLabel = med.isActive ? "ATIVO" : "SUSPENSO";
      const contLabel = med.isContinuous ? "Uso contínuo" : "Uso temporário";
      const doseParts = [med.dosage, med.frequency, med.route].filter(
        (v): v is string => v !== null && v.trim().length > 0,
      );
      const header = `• ${med.medicationName}${doseParts.length > 0 ? ` — ${doseParts.join(" • ")}` : ""} [${statusLabel} | ${contLabel}]`;

      const metaParts: string[] = [];
      if (med.startedAt !== null) {
        metaParts.push(`Início: ${formatDatePtBr(med.startedAt)}`);
      }
      if (med.stoppedAt !== null) {
        metaParts.push(`Término/Suspensão: ${formatDatePtBr(med.stoppedAt)}`);
      }
      if (med.notes !== null && med.notes.trim().length > 0) {
        metaParts.push(`Obs.: ${med.notes.trim()}`);
      }

      const headerWrapped = wrapParagraph(header, fontBold, 8.8, CONTENT_WIDTH - 8);
      const metaWrapped =
        metaParts.length > 0
          ? wrapParagraph(`  ${metaParts.join("  |  ")}`, fontRegular, 8.2, CONTENT_WIDTH - 12)
          : [];
      ensureSpace((headerWrapped.length + metaWrapped.length) * 12 + 4);
      for (const l of headerWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 4,
          y: cursorY,
          size: 8.8,
          font: fontBold,
          color: BRAND_NAVY,
        });
        cursorY -= 12;
      }
      for (const l of metaWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 8,
          y: cursorY,
          size: 8.2,
          font: fontRegular,
          color: TEXT_MUTED,
        });
        cursorY -= 11;
      }
      cursorY -= 4;
    }
  }

  // --- SECTION 5: Signed Clinical Evolutions & Addendums ---
  drawSectionBanner("5.", `Evoluções Clínicas Assinadas (${input.signedRecords.length})`);
  if (input.signedRecords.length === 0) {
    drawEmptyNotice("Nenhuma evolução clínica assinada registrada para este paciente.");
  } else {
    for (let idx = 0; idx < input.signedRecords.length; idx += 1) {
      const rec = input.signedRecords[idx];
      if (rec === undefined) {
        continue;
      }

      ensureSpace(56);

      const recDate = rec.signedAt ?? rec.createdAt;
      const councilStr = formatCouncilRegistration(
        rec.professional.councilType,
        rec.professional.councilNumber,
        rec.professional.councilUf,
      );
      const rqeStr =
        rec.professional.rqeNumber !== null && rec.professional.rqeNumber.trim().length > 0
          ? ` • RQE ${rec.professional.rqeNumber.trim()}`
          : "";

      // Evolution card header bar
      const headerBoxHeight = 32;
      const headerBoxBottomY = cursorY - headerBoxHeight;
      page.drawRectangle({
        x: MARGIN_X,
        y: headerBoxBottomY,
        width: CONTENT_WIDTH,
        height: headerBoxHeight,
        color: SURFACE_SOFT,
        borderColor: BORDER_LIGHT,
        borderWidth: 0.7,
      });
      page.drawRectangle({
        x: MARGIN_X,
        y: headerBoxBottomY,
        width: 3.5,
        height: headerBoxHeight,
        color: BRAND_TEAL,
      });

      page.drawText(
        sanitizeWinAnsi(
          `Evolução #${idx + 1}  •  ${rec.specialtyNamePt}  •  Assinada em ${formatDateTimeBahiaPtBr(recDate)}`,
        ),
        {
          x: MARGIN_X + 10,
          y: cursorY - 12,
          size: 8.8,
          font: fontBold,
          color: BRAND_NAVY,
        },
      );
      page.drawText(
        sanitizeWinAnsi(
          `Profissional: ${rec.professional.fullName} (${councilStr}${rqeStr})`,
        ),
        {
          x: MARGIN_X + 10,
          y: cursorY - 24,
          size: 8,
          font: fontRegular,
          color: TEXT_MUTED,
        },
      );
      cursorY = headerBoxBottomY - 10;

      // CID-10 & CIAP-2 line
      const codeParts: string[] = [];
      if (rec.primaryCid10Code !== null) {
        codeParts.push(`CID-10 Principal: ${rec.primaryCid10Code}`);
      }
      if (rec.secondaryCid10Codes.length > 0) {
        codeParts.push(`CID-10 Secundários: ${rec.secondaryCid10Codes.join(", ")}`);
      }
      if (rec.ciap2Codes.length > 0) {
        codeParts.push(`CIAP-2: ${rec.ciap2Codes.join(", ")}`);
      }
      if (codeParts.length > 0) {
        const codeLines = wrapParagraph(codeParts.join("  |  "), fontBold, 8.2, CONTENT_WIDTH - 8);
        for (const l of codeLines) {
          ensureSpace(12);
          page.drawText(l, {
            x: MARGIN_X + 6,
            y: cursorY,
            size: 8.2,
            font: fontBold,
            color: BRAND_TEAL,
          });
          cursorY -= 12;
        }
      }

      // Vital signs
      const vitalsText = formatVitalSignsSummary(rec.vitalSigns);
      if (vitalsText !== null) {
        const vLines = wrapParagraph(
          `Sinais Vitais: ${vitalsText}`,
          fontRegular,
          8.2,
          CONTENT_WIDTH - 8,
        );
        for (const l of vLines) {
          ensureSpace(12);
          page.drawText(l, {
            x: MARGIN_X + 6,
            y: cursorY,
            size: 8.2,
            font: fontRegular,
            color: TEXT_DARK,
          });
          cursorY -= 12;
        }
      }

      // SOAP Blocks
      const soapEntries: readonly { readonly label: string; readonly text: string | null }[] = [
        { label: "S — Subjetivo", text: rec.subjective },
        { label: "O — Objetivo", text: rec.objective },
        { label: "A — Avaliação", text: rec.assessment },
        { label: "P — Plano", text: rec.plan },
      ];

      let hasAnySoap = false;
      for (const soap of soapEntries) {
        if (soap.text === null || soap.text.trim().length === 0) {
          continue;
        }
        hasAnySoap = true;
        ensureSpace(22);
        page.drawText(sanitizeWinAnsi(soap.label), {
          x: MARGIN_X + 6,
          y: cursorY,
          size: 8.5,
          font: fontBold,
          color: BRAND_NAVY,
        });
        cursorY -= 11.5;

        const wrapped = wrapParagraph(soap.text.trim(), fontRegular, 8.8, CONTENT_WIDTH - 14);
        for (const l of wrapped) {
          ensureSpace(12.5);
          if (l.length > 0) {
            page.drawText(l, {
              x: MARGIN_X + 10,
              y: cursorY,
              size: 8.8,
              font: fontRegular,
              color: TEXT_DARK,
            });
          }
          cursorY -= 12.5;
        }
        cursorY -= 3;
      }

      if (!hasAnySoap) {
        ensureSpace(14);
        page.drawText(sanitizeWinAnsi("Sem anotações SOAP registradas nesta evolução."), {
          x: MARGIN_X + 8,
          y: cursorY,
          size: 8.4,
          font: fontRegular,
          color: TEXT_MUTED,
        });
        cursorY -= 14;
      }

      if (rec.contentHash !== null) {
        ensureSpace(13);
        page.drawText(sanitizeWinAnsi(`Hash de Integridade (SHA-256): ${rec.contentHash}`), {
          x: MARGIN_X + 6,
          y: cursorY,
          size: 7.2,
          font: fontRegular,
          color: TEXT_MUTED,
        });
        cursorY -= 12;
      }

      // Append-only Addendums
      for (const addendum of rec.addendums) {
        const authorCouncil = formatCouncilRegistration(
          addendum.author.councilType,
          addendum.author.councilNumber,
          addendum.author.councilUf,
        );
        const adHeader = `ADENDO (${addendum.reason})  •  ${formatDateTimeBahiaPtBr(addendum.createdAt)}`;
        const adAuthor = `Autor: ${addendum.author.fullName} (${authorCouncil})`;
        const adBodyLines = wrapParagraph(
          addendum.content.trim(),
          fontRegular,
          8.4,
          CONTENT_WIDTH - 24,
        );
        const boxHeight = 32 + adBodyLines.length * 11.5;
        ensureSpace(boxHeight + 6);

        const boxBottomY = cursorY - boxHeight;
        page.drawRectangle({
          x: MARGIN_X + 8,
          y: boxBottomY,
          width: CONTENT_WIDTH - 8,
          height: boxHeight,
          color: SURFACE_WARN,
          borderColor: BORDER_WARN,
          borderWidth: 0.6,
        });

        let adY = cursorY - 12;
        page.drawText(sanitizeWinAnsi(adHeader), {
          x: MARGIN_X + 14,
          y: adY,
          size: 8,
          font: fontBold,
          color: BRAND_NAVY,
        });
        adY -= 11;
        page.drawText(sanitizeWinAnsi(adAuthor), {
          x: MARGIN_X + 14,
          y: adY,
          size: 7.6,
          font: fontRegular,
          color: TEXT_MUTED,
        });
        adY -= 12;
        for (const l of adBodyLines) {
          if (l.length > 0) {
            page.drawText(l, {
              x: MARGIN_X + 14,
              y: adY,
              size: 8.4,
              font: fontRegular,
              color: TEXT_DARK,
            });
          }
          adY -= 11.5;
        }
        cursorY = boxBottomY - 8;
      }

      cursorY -= 8;
    }
  }

  // --- SECTION 6: Exam Orders & Results ---
  drawSectionBanner("6.", `Pedidos de Exames e Resultados (${input.examOrders.length})`);
  if (input.examOrders.length === 0) {
    drawEmptyNotice("Nenhum pedido de exame registrado.");
  } else {
    for (const exam of input.examOrders) {
      const catPart = exam.examCategory !== null ? ` (${exam.examCategory})` : "";
      const header = `• ${exam.examName}${catPart} — Status: ${EXAM_STATUS_PT[exam.status]}`;
      const details: string[] = [
        `Solicitado por ${exam.requestedByName} em ${formatDateTimeBahiaPtBr(exam.createdAt)}`,
      ];
      if (exam.clinicalIndication !== null && exam.clinicalIndication.trim().length > 0) {
        details.push(`Indicação: ${exam.clinicalIndication.trim()}`);
      }
      if (exam.resultDate !== null) {
        details.push(`Data do resultado: ${formatDatePtBr(exam.resultDate)}`);
      }
      if (exam.resultClassification !== null) {
        details.push(`Classificação: ${EXAM_CLASSIFICATION_PT[exam.resultClassification]}`);
      }
      if (exam.resultSummary !== null && exam.resultSummary.trim().length > 0) {
        details.push(`Resumo do resultado: ${exam.resultSummary.trim()}`);
      }
      if (exam.attachmentFileName !== null) {
        details.push(`Anexo: ${exam.attachmentFileName}`);
      }

      const headerWrapped = wrapParagraph(header, fontBold, 8.8, CONTENT_WIDTH - 8);
      const detailWrapped = wrapParagraph(
        `  ${details.join("  |  ")}`,
        fontRegular,
        8.2,
        CONTENT_WIDTH - 12,
      );
      ensureSpace((headerWrapped.length + detailWrapped.length) * 12 + 4);
      for (const l of headerWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 4,
          y: cursorY,
          size: 8.8,
          font: fontBold,
          color: BRAND_NAVY,
        });
        cursorY -= 12;
      }
      for (const l of detailWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 8,
          y: cursorY,
          size: 8.2,
          font: fontRegular,
          color: TEXT_DARK,
        });
        cursorY -= 11;
      }
      cursorY -= 4;
    }
  }

  // --- SECTION 7: Clinical Documents Index (Medical Only) ---
  drawSectionBanner("7.", `Índice de Documentos Médicos Emitidos (${input.documents.length})`);
  if (input.documents.length === 0) {
    drawEmptyNotice("Nenhum documento médico emitido registrado.");
  } else {
    for (const doc of input.documents) {
      const statusText =
        doc.revokedAt !== null
          ? `ANULADO em ${formatDateTimeBahiaPtBr(doc.revokedAt)}${doc.revocationReason !== null ? ` (${doc.revocationReason})` : ""}`
          : "Ativo";
      const header = `• ${doc.titlePt}  —  Código: ${doc.verificationCode}  [${statusText}]`;
      const meta = `  Emitido em ${formatDateTimeBahiaPtBr(doc.issuedAt)} por ${doc.professionalName} (${doc.councilLine})`;

      const headerWrapped = wrapParagraph(header, fontBold, 8.6, CONTENT_WIDTH - 8);
      const metaWrapped = wrapParagraph(meta, fontRegular, 8, CONTENT_WIDTH - 12);
      ensureSpace((headerWrapped.length + metaWrapped.length) * 11.5 + 4);
      for (const l of headerWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 4,
          y: cursorY,
          size: 8.6,
          font: fontBold,
          color: BRAND_NAVY,
        });
        cursorY -= 11.5;
      }
      for (const l of metaWrapped) {
        page.drawText(l, {
          x: MARGIN_X + 8,
          y: cursorY,
          size: 8,
          font: fontRegular,
          color: TEXT_MUTED,
        });
        cursorY -= 10.5;
      }
      cursorY -= 4;
    }
  }

  // --- Final Responsible Physician Attestation ---
  ensureSpace(95);
  cursorY -= 10;
  const formalDate = formatFormalDateBahiaPtBr(input.exportedAt);
  page.drawText(sanitizeWinAnsi(`${input.clinic.city}, ${formalDate}`), {
    x: MARGIN_X,
    y: cursorY,
    size: 9,
    font: fontRegular,
    color: TEXT_DARK,
  });
  cursorY -= 26;

  if (input.exportingDoctor !== null) {
    const docCouncil = formatCouncilRegistration(
      input.exportingDoctor.councilType,
      input.exportingDoctor.councilNumber,
      input.exportingDoctor.councilUf,
    );
    const rqePart =
      input.exportingDoctor.rqeNumber !== null &&
      input.exportingDoctor.rqeNumber.trim().length > 0
        ? `  •  RQE ${input.exportingDoctor.rqeNumber.trim()}`
        : "";
    page.drawRectangle({
      x: (PAGE_WIDTH - 220) / 2,
      y: cursorY,
      width: 220,
      height: 0.8,
      color: BRAND_NAVY,
    });
    cursorY -= 13;
    const nameStr = sanitizeWinAnsi(input.exportingDoctor.fullName);
    page.drawText(nameStr, {
      x: (PAGE_WIDTH - fontBold.widthOfTextAtSize(nameStr, 9.5)) / 2,
      y: cursorY,
      size: 9.5,
      font: fontBold,
      color: BRAND_NAVY,
    });
    cursorY -= 12;
    const regStr = sanitizeWinAnsi(
      `${input.exportingDoctor.signatureTitlePt}  •  ${docCouncil}${rqePart}`,
    );
    page.drawText(regStr, {
      x: (PAGE_WIDTH - fontRegular.widthOfTextAtSize(regStr, 8.2)) / 2,
      y: cursorY,
      size: 8.2,
      font: fontRegular,
      color: TEXT_MUTED,
    });
  }

  // --- Footers with Page X of Y across all pages ---
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i += 1) {
    const p = pages[i];
    if (p !== undefined) {
      drawPageFooter(p, fontRegular, fontBold, input.clinic, input.exportedAt, i + 1, totalPages);
    }
  }

  return pdfDoc.save();
}
