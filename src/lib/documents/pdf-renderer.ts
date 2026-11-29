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
const FOOTER_SAFE_Y = 80;

const CFM_CID10_AUTH_TEXT =
  "Autorizo expressamente a inserção do código CID-10 neste atestado, nos termos da Resolução CFM nº 2.381/2024.";

const CBR_CORRELATION_DISCLAIMER =
  "Este exame é método complementar de diagnóstico e deve ser interpretado pelo médico assistente em correlação com os dados clínicos e demais exames do paciente.";

const CFP_DECLARATION_NOTICE =
  "Declaração emitida conforme Resolução CFP nº 06/2019, sem registro de diagnóstico, sintomas ou estados psicológicos.";

const ANTIMICROBIAL_VALIDITY_10_DAYS =
  "Validade: 10 (dez) dias a partir da data de emissão (RDC ANVISA nº 471/2021).";

const ANTIMICROBIAL_VALIDITY_90_DAYS =
  "Validade: 90 (noventa) dias a partir da data de emissão — USO CONTÍNUO (RDC ANVISA nº 471/2021).";

export const DOCUMENT_TITLE_PT: Readonly<Record<ClinicalDocumentType, string>> = {
  PRESCRIPTION: "RECEITUÁRIO MÉDICO",
  MEDICAL_CERTIFICATE: "ATESTADO MÉDICO",
  REFERRAL: "ENCAMINHAMENTO",
  EXAM_REQUEST: "SOLICITAÇÃO DE EXAMES",
  ULTRASOUND_REPORT: "LAUDO DE ULTRASSONOGRAFIA",
  PSYCHOLOGY_DECLARATION: "DECLARAÇÃO",
};

export type PrescriptionCategory = "SIMPLE" | "ANTIMICROBIAL";
export type PrescriptionUsageType = "USO_INTERNO" | "USO_EXTERNO";
export type MedicalCertificateKind =
  | "AFASTAMENTO"
  | "COMPARECIMENTO"
  | "ACOMPANHAMENTO"
  | "SAUDE";

export interface PdfPrescriptionItem {
  readonly medication: string;
  readonly dosage?: string | undefined;
  readonly pharmaceuticalForm?: string | undefined;
  readonly usageType?: PrescriptionUsageType | undefined;
  readonly route?: string | undefined;
  readonly quantity?: string | undefined;
  readonly frequency?: string | undefined;
  readonly duration?: string | undefined;
  readonly instructions?: string | undefined;
}

export interface PdfDocumentPayload {
  readonly title?: string | undefined;
  readonly body: string;
  readonly prescriptionCategory?: PrescriptionCategory | undefined;
  readonly continuousUse?: boolean | undefined;
  readonly certificateKind?: MedicalCertificateKind | undefined;
  readonly companionName?: string | undefined;
  readonly companionCpf?: string | undefined;
  readonly requesterName?: string | undefined;
  readonly followUpPeriod?: string | undefined;
  readonly examDate?: string | undefined;
  readonly equipment?: string | undefined;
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
    readonly biologicalSex?: string | null | undefined;
    readonly addressStreet?: string | null | undefined;
    readonly addressNumber?: string | null | undefined;
    readonly addressComplement?: string | null | undefined;
    readonly addressNeighborhood?: string | null | undefined;
    readonly addressCity?: string | null | undefined;
    readonly addressUf?: string | null | undefined;
    readonly addressCep?: string | null | undefined;
  };
  readonly professional: {
    readonly fullName: string;
    readonly signatureTitlePt: string;
    readonly councilType: string;
    readonly councilNumber: string;
    readonly councilUf: string;
    readonly rqeNumber: string | null;
    readonly email?: string | null | undefined;
    readonly phone?: string | null | undefined;
  };
  readonly payload: PdfDocumentPayload;
}

export function resolveDocumentTitlePt(
  documentType: ClinicalDocumentType,
  payload: PdfDocumentPayload,
): string {
  if (payload.title !== undefined && payload.title.trim().length > 0) {
    return payload.title.trim().toUpperCase();
  }
  if (documentType === "PRESCRIPTION") {
    return payload.prescriptionCategory === "ANTIMICROBIAL"
      ? "RECEITUÁRIO DE ANTIMICROBIANOS"
      : "RECEITUÁRIO MÉDICO";
  }
  if (documentType === "MEDICAL_CERTIFICATE") {
    switch (payload.certificateKind) {
      case "COMPARECIMENTO":
        return "DECLARAÇÃO DE COMPARECIMENTO";
      case "ACOMPANHAMENTO":
        return "ATESTADO DE ACOMPANHAMENTO";
      case "SAUDE":
        return "ATESTADO DE SAÚDE";
      case "AFASTAMENTO":
      case undefined:
        return "ATESTADO MÉDICO";
    }
  }
  return DOCUMENT_TITLE_PT[documentType];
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

function formatBiologicalSexPtBr(sex: string | null | undefined): string {
  switch (sex) {
    case "FEMALE":
      return "Feminino";
    case "MALE":
      return "Masculino";
    case "INTERSEX":
      return "Intersexo";
    default:
      return "Não informado";
  }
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

function formatCepPtBr(cep: string): string {
  const digits = cep.replace(/\D/g, "");
  if (digits.length !== 8) {
    return cep.trim();
  }
  return `${digits.slice(0, 5)}-${digits.slice(5, 8)}`;
}

function formatPatientAddressPtBr(patient: RenderClinicalDocumentPdfInput["patient"]): string | null {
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
  return segments.length > 0 ? segments.join(" - ") : null;
}

/**
 * Formats Brazilian professional council registration.
 * Per CFP / CRP-03 (Bahia), CRP registrations in Bahia use "CRP-03/<number>" rather than "CRP-BA".
 */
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

function buildAttendanceLines(payload: PdfDocumentPayload): string[] {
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
  return attendanceParts;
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
    if (payload.examDate !== undefined && payload.examDate.trim().length > 0) {
      sections.push({
        heading: "Data de Realização do Exame",
        lines: [formatDatePtBr(payload.examDate)],
      });
    }
    if (payload.equipment !== undefined && payload.equipment.trim().length > 0) {
      sections.push({
        heading: "Equipamento / Transdutor",
        lines: [payload.equipment.trim()],
      });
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
        const usageTag =
          item.usageType === "USO_INTERNO"
            ? "[Uso Interno] "
            : item.usageType === "USO_EXTERNO"
              ? "[Uso Externo] "
              : "";
        const headerParts = [`${idx + 1}. ${usageTag}${item.medication.trim()}`];
        if (item.pharmaceuticalForm !== undefined && item.pharmaceuticalForm.trim().length > 0) {
          headerParts.push(`(${item.pharmaceuticalForm.trim()})`);
        }
        if (item.dosage !== undefined && item.dosage.trim().length > 0) {
          headerParts.push(`— ${item.dosage.trim()}`);
        }
        if (item.quantity !== undefined && item.quantity.trim().length > 0) {
          headerParts.push(`— Qtd.: ${item.quantity.trim()}`);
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
    if (payload.certificateKind === "ACOMPANHAMENTO") {
      const companionLines: string[] = [];
      if (payload.companionName !== undefined && payload.companionName.trim().length > 0) {
        companionLines.push(`Nome do acompanhante: ${payload.companionName.trim()}`);
      }
      if (payload.companionCpf !== undefined && payload.companionCpf.trim().length > 0) {
        companionLines.push(`CPF do acompanhante: ${formatCpfPtBr(payload.companionCpf)}`);
      }
      if (companionLines.length > 0) {
        sections.push({ heading: "Identificação do Acompanhante", lines: companionLines });
      }
    }
    if (
      payload.certificateKind === "COMPARECIMENTO" ||
      payload.certificateKind === "ACOMPANHAMENTO"
    ) {
      const attendanceLines = buildAttendanceLines(payload);
      if (attendanceLines.length > 0) {
        sections.push({ heading: "Registro de Comparecimento", lines: attendanceLines });
      }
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
    if (payload.requesterName !== undefined && payload.requesterName.trim().length > 0) {
      sections.push({ heading: "Solicitante", lines: [payload.requesterName.trim()] });
    }
    if (payload.purpose !== undefined && payload.purpose.trim().length > 0) {
      sections.push({ heading: "Finalidade", lines: [payload.purpose.trim()] });
    }
    if (payload.followUpPeriod !== undefined && payload.followUpPeriod.trim().length > 0) {
      sections.push({
        heading: "Período de Acompanhamento",
        lines: [payload.followUpPeriod.trim()],
      });
    }

    const attendanceParts = buildAttendanceLines(payload);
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

function resolveContactDetails(
  clinic: ClinicProfile,
  professional: RenderClinicalDocumentPdfInput["professional"],
): { readonly phone: string | null; readonly email: string | null } {
  const clinicPhone = clinic.phone?.trim() ?? "";
  const profPhone = professional.phone?.trim() ?? "";
  const clinicEmail = clinic.email?.trim() ?? "";
  const profEmail = professional.email?.trim() ?? "";

  return {
    phone: clinicPhone.length > 0 ? clinicPhone : profPhone.length > 0 ? profPhone : null,
    email: clinicEmail.length > 0 ? clinicEmail : profEmail.length > 0 ? profEmail : null,
  };
}

function buildClinicLegalLine(
  clinic: ClinicProfile,
  professional: RenderClinicalDocumentPdfInput["professional"],
): string {
  const contact = resolveContactDetails(clinic, professional);
  const parts: string[] = [clinic.address];
  if (contact.phone !== null) {
    parts.push(`Tel: ${contact.phone}`);
  }
  if (contact.email !== null) {
    parts.push(`E-mail: ${contact.email}`);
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
  professional: RenderClinicalDocumentPdfInput["professional"],
): number {
  const textStartX = MARGIN_X + 46;
  const legalFontSize = 7.5;
  const legalLineHeight = 10;
  const maxLegalWidth = PAGE_WIDTH - MARGIN_X - textStartX;
  const legalLines = wrapParagraph(
    buildClinicLegalLine(clinic, professional),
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
  const lineY = 58;

  page.drawRectangle({
    x: MARGIN_X,
    y: lineY,
    width: CONTENT_WIDTH,
    height: 1.5,
    color: BRAND_AQUA,
  });

  const verificationLabel = sanitizeWinAnsi(`Código de Conferência: ${verificationCode}`);
  page.drawText(verificationLabel, {
    x: MARGIN_X,
    y: lineY - 13,
    size: 8.2,
    font: fontBold,
    color: BRAND_NAVY,
  });

  const footerNoticeFontSize = 6.9;
  const footerNoticeLines = wrapParagraph(
    `Documento gerado eletronicamente por ${clinic.name}. Código de conferência: ${verificationCode}. Validade jurídica condicionada à assinatura manual com carimbo/registro profissional ou assinatura digital qualificada ICP-Brasil (Lei nº 14.063/2020; Res. CFM nº 2.381/2024).`,
    fontRegular,
    footerNoticeFontSize,
    CONTENT_WIDTH,
  );
  let footerNoticeY = lineY - 24;
  for (const line of footerNoticeLines) {
    page.drawText(line, {
      x: MARGIN_X,
      y: footerNoticeY,
      size: footerNoticeFontSize,
      font: fontRegular,
      color: TEXT_MUTED,
    });
    footerNoticeY -= 8.5;
  }

  const pageLabel = sanitizeWinAnsi(`Página ${pageNumber} de ${totalPages}`);
  const pageLabelWidth = fontRegular.widthOfTextAtSize(pageLabel, 8);
  page.drawText(pageLabel, {
    x: PAGE_WIDTH - MARGIN_X - pageLabelWidth,
    y: lineY - 13,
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

function drawViaBadge(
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

function drawPharmacyDispensingBox(
  page: PDFPage,
  fontRegular: PDFFont,
  fontBold: PDFFont,
  cursorY: number,
): number {
  const boxHeight = 86;
  const boxBottomY = cursorY - boxHeight;

  page.drawRectangle({
    x: MARGIN_X,
    y: boxBottomY,
    width: CONTENT_WIDTH,
    height: boxHeight,
    color: SURFACE_SOFT,
    borderColor: BRAND_NAVY,
    borderWidth: 0.8,
  });

  page.drawText(
    sanitizeWinAnsi("REGISTRO DE DISPENSAÇÃO (USO EXCLUSIVO DA FARMÁCIA — RDC ANVISA Nº 471/2021)"),
    {
      x: MARGIN_X + 12,
      y: cursorY - 15,
      size: 7.8,
      font: fontBold,
      color: BRAND_NAVY,
    },
  );

  page.drawText(
    sanitizeWinAnsi("Data da dispensação: ____/____/________       Quantidade aviada: ______________________"),
    {
      x: MARGIN_X + 12,
      y: cursorY - 34,
      size: 8.5,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  page.drawText(
    sanitizeWinAnsi("Lote: _____________________________       Validade do lote: ____/____/________"),
    {
      x: MARGIN_X + 12,
      y: cursorY - 52,
      size: 8.5,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  page.drawText(
    sanitizeWinAnsi("Carimbo e Rubrica do Farmacêutico: ________________________________________________"),
    {
      x: MARGIN_X + 12,
      y: cursorY - 72,
      size: 8.5,
      font: fontRegular,
      color: TEXT_DARK,
    },
  );

  return boxBottomY - 14;
}

interface DocumentViaConfig {
  readonly viaBadgeLabel: string | null;
  readonly includePharmacyDispensingBox: boolean;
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
  const titlePt = resolveDocumentTitlePt(input.documentType, input.payload);

  pdfDoc.setTitle(sanitizeWinAnsi(`${titlePt} - ${clinic.name}`));
  pdfDoc.setAuthor(sanitizeWinAnsi(input.professional.fullName));
  pdfDoc.setCreator("Clínica Chang EHR");
  pdfDoc.setProducer("Clínica Chang PDF Engine");
  pdfDoc.setCreationDate(input.issuedAt);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pages: PDFPage[] = [];
  const sections = buildBodySections(input.documentType, input.payload);
  const isAntimicrobial =
    input.documentType === "PRESCRIPTION" && input.payload.prescriptionCategory === "ANTIMICROBIAL";

  const vias: readonly DocumentViaConfig[] = isAntimicrobial
    ? [
        {
          viaBadgeLabel: "1ª VIA — ORIENTAÇÃO AO PACIENTE (DEVOLVIDA AO PACIENTE)",
          includePharmacyDispensingBox: false,
        },
        {
          viaBadgeLabel: "2ª VIA — RETENÇÃO DA FARMÁCIA",
          includePharmacyDispensingBox: true,
        },
      ]
    : [{ viaBadgeLabel: null, includePharmacyDispensingBox: false }];

  const createNewPage = (): { page: PDFPage; cursorY: number } => {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    pages.push(page);
    const cursorY = drawHeader(page, fontRegular, fontBold, clinic, input.professional);
    return { page, cursorY };
  };

  const trimmedFullName = input.patient.fullName.trim();
  const trimmedSocialName = input.patient.socialName?.trim() ?? "";
  const hasDistinctSocialName =
    trimmedSocialName.length > 0 && trimmedSocialName !== trimmedFullName;
  const displayPatientName = hasDistinctSocialName ? trimmedSocialName : trimmedFullName;

  const cpfFormatted = formatCpfPtBr(input.patient.cpf);
  const birthFormatted = formatDatePtBr(input.patient.birthDate);
  const showAgeAndSex =
    input.documentType === "PRESCRIPTION" || input.documentType === "ULTRASOUND_REPORT";
  const computedAge = showAgeAndSex ? computeAgePtBr(input.patient.birthDate, input.issuedAt) : null;
  const formattedSex = showAgeAndSex ? formatBiologicalSexPtBr(input.patient.biologicalSex) : null;
  const patientAddress =
    input.documentType === "PRESCRIPTION" ? formatPatientAddressPtBr(input.patient) : null;

  const patientMetaLineParts = [
    `CPF: ${cpfFormatted}`,
    `Data de Nascimento: ${birthFormatted}`,
  ];
  if (showAgeAndSex) {
    if (computedAge !== null) {
      patientMetaLineParts.push(`Idade: ${computedAge}`);
    }
    if (formattedSex !== null) {
      patientMetaLineParts.push(`Sexo: ${formattedSex}`);
    }
  }
  const patientMetaLine = patientMetaLineParts.join("  |  ");
  const addressLines =
    patientAddress !== null
      ? wrapParagraph(`Endereço: ${patientAddress}`, fontRegular, 8.5, CONTENT_WIDTH - 24)
      : [];

  const contactDetails = resolveContactDetails(clinic, input.professional);
  const contactSummaryParts: string[] = [];
  if (contactDetails.phone !== null) {
    contactSummaryParts.push(`Tel: ${contactDetails.phone}`);
  }
  if (contactDetails.email !== null) {
    contactSummaryParts.push(`E-mail: ${contactDetails.email}`);
  }
  const contactSummaryLine = contactSummaryParts.join("  •  ");

  for (const via of vias) {
    let { page, cursorY } = createNewPage();

    if (via.viaBadgeLabel !== null) {
      cursorY = drawViaBadge(page, fontBold, cursorY + 8, via.viaBadgeLabel);
    }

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
    cursorY -= 16;

    // Patient Identification Box (Portaria MS nº 1.820/2009 — Social Name; RDC 471/2021; Lei 5.991/1973)
    const metaLines = wrapParagraph(patientMetaLine, fontRegular, 8.8, CONTENT_WIDTH - 24);
    const extraSocialHeight = hasDistinctSocialName ? 13 : 0;
    const extraMetaHeight = Math.max(0, metaLines.length - 1) * 12;
    const extraAddressHeight = addressLines.length > 0 ? 4 + addressLines.length * 11.5 : 0;
    const boxHeight = 54 + extraSocialHeight + extraMetaHeight + extraAddressHeight;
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

    let patientTextY = cursorY - 14;
    page.drawText(sanitizeWinAnsi("PACIENTE"), {
      x: MARGIN_X + 14,
      y: patientTextY,
      size: 7.5,
      font: fontBold,
      color: TEXT_MUTED,
    });

    patientTextY -= 14;
    page.drawText(sanitizeWinAnsi(displayPatientName), {
      x: MARGIN_X + 14,
      y: patientTextY,
      size: 11,
      font: fontBold,
      color: BRAND_NAVY,
    });

    if (hasDistinctSocialName) {
      patientTextY -= 13;
      page.drawText(sanitizeWinAnsi(`(Nome civil: ${trimmedFullName})`), {
        x: MARGIN_X + 14,
        y: patientTextY,
        size: 8.5,
        font: fontRegular,
        color: TEXT_MUTED,
      });
    }

    patientTextY -= 14;
    for (const line of metaLines) {
      page.drawText(line, {
        x: MARGIN_X + 14,
        y: patientTextY,
        size: 8.8,
        font: fontRegular,
        color: TEXT_DARK,
      });
      patientTextY -= 12;
    }

    if (addressLines.length > 0) {
      patientTextY -= 2;
      for (const line of addressLines) {
        page.drawText(line, {
          x: MARGIN_X + 14,
          y: patientTextY,
          size: 8.5,
          font: fontRegular,
          color: TEXT_DARK,
        });
        patientTextY -= 11.5;
      }
    }

    cursorY = boxBottomY - 20;

    // Body Sections with automatic pagination
    const ensureSpace = (neededHeight: number): void => {
      if (cursorY - neededHeight < FOOTER_SAFE_Y) {
        const next = createNewPage();
        page = next.page;
        cursorY = next.cursorY - 8;
        if (via.viaBadgeLabel !== null) {
          cursorY = drawViaBadge(page, fontBold, cursorY + 14, via.viaBadgeLabel);
        }
      }
    };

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

    // Antimicrobial validity callout (RDC ANVISA nº 471/2021)
    if (isAntimicrobial) {
      const validityText =
        input.payload.continuousUse === true
          ? ANTIMICROBIAL_VALIDITY_90_DAYS
          : ANTIMICROBIAL_VALIDITY_10_DAYS;
      ensureSpace(46);
      cursorY = drawNoticeCallout(page, fontBold, cursorY, validityText);
    }

    // Atestado Médico: CID-10 Box with explicit CFM Res. 2.381/2024 patient authorization
    // Never rendered on Declaração de Comparecimento (CFM Res. 2.381/2024 Art. 4º)
    if (
      input.documentType === "MEDICAL_CERTIFICATE" &&
      input.payload.certificateKind !== "COMPARECIMENTO" &&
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

    // Formal pt-BR Date, Emission Timestamp & Signature Block (CFM Res. 2.381/2024 Art. 2º & CFM 2.299/2021)
    const signatureBlockHeight = contactSummaryLine.length > 0 ? 160 : 148;
    ensureSpace(signatureBlockHeight);

    cursorY -= 8;
    const formalDateBahia = formatFormalDateBahiaPtBr(input.issuedAt);
    const formalDateText = sanitizeWinAnsi(`${clinic.city}, ${formalDateBahia}`);
    page.drawText(formalDateText, {
      x: MARGIN_X,
      y: cursorY,
      size: 9.5,
      font: fontRegular,
      color: TEXT_DARK,
    });

    const emittedAtText = sanitizeWinAnsi(`Emitido em: ${formatDateTimeBahiaPtBr(input.issuedAt)}`);
    const emittedAtWidth = fontRegular.widthOfTextAtSize(emittedAtText, 8.2);
    const formalDateWidth = fontRegular.widthOfTextAtSize(formalDateText, 9.5);
    if (formalDateWidth + emittedAtWidth + 16 <= CONTENT_WIDTH) {
      page.drawText(emittedAtText, {
        x: PAGE_WIDTH - MARGIN_X - emittedAtWidth,
        y: cursorY + 0.5,
        size: 8.2,
        font: fontRegular,
        color: TEXT_MUTED,
      });
    } else {
      cursorY -= 12;
      page.drawText(emittedAtText, {
        x: MARGIN_X,
        y: cursorY,
        size: 8.2,
        font: fontRegular,
        color: TEXT_MUTED,
      });
    }

    cursorY -= 16;

    // Subtle dashed/bordered Carimbo e Assinatura box centered above signature line
    const stampBoxWidth = 260;
    const stampBoxHeight = 50;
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
    const councilRegistration = formatCouncilRegistration(
      input.professional.councilType,
      input.professional.councilNumber,
      input.professional.councilUf,
    );
    const councilLine = sanitizeWinAnsi(`${councilRegistration}${rqePart}`);
    const councilWidth = fontBold.widthOfTextAtSize(councilLine, 9);
    page.drawText(councilLine, {
      x: (PAGE_WIDTH - councilWidth) / 2,
      y: cursorY,
      size: 9,
      font: fontBold,
      color: BRAND_NAVY,
    });

    if (contactSummaryLine.length > 0) {
      cursorY -= 12;
      const safeContact = sanitizeWinAnsi(contactSummaryLine);
      const contactWidth = fontRegular.widthOfTextAtSize(safeContact, 7.8);
      page.drawText(safeContact, {
        x: (PAGE_WIDTH - contactWidth) / 2,
        y: cursorY,
        size: 7.8,
        font: fontRegular,
        color: TEXT_MUTED,
      });
    }

    cursorY -= 16;

    // 2ª VIA Antimicrobial: Pharmacy dispensing record box (RDC ANVISA nº 471/2021)
    if (via.includePharmacyDispensingBox) {
      ensureSpace(94);
      cursorY = drawPharmacyDispensingBox(page, fontRegular, fontBold, cursorY);
    }
  }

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
