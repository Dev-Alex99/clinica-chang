import type {
  AttachmentCategory,
  BiologicalSex,
  EncounterPriority,
  EncounterStatus,
} from "@/db/schema/enums";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";

export type {
  ClinicalAddendumDto,
  ClinicalDocumentDto,
  ClinicalDocumentPayloadDto,
  ClinicalRecordDto,
  PatientAllergyDto,
  PrescriptionItemDto,
  ProfessionalDto,
} from "./api-schemas";

export interface EncounterWorkspaceData {
  readonly id: string;
  readonly professionalId: string;
  readonly status: EncounterStatus;
  readonly version: number;
  readonly queueNumber: string;
  readonly priorityLevel: EncounterPriority;
  readonly checkedInAt: string;
  readonly patient: {
    readonly id: string;
    readonly fullName: string;
    readonly socialName: string | null;
    readonly birthDate: string;
    readonly biologicalSex: BiologicalSex;
    readonly cpf: string | null;
    readonly cns: string | null;
    /** Read by the visibility rules of the clinical form (spec 04, D5). */
    readonly biologicalSex: BiologicalSex;
  };
  readonly specialty: {
    readonly id: string;
    readonly code: string;
    readonly namePt: string;
    /** Return the one-click close proposes when the prontuário names none (spec 03, D10). */
    readonly defaultFollowUpDays: number | null;
  };
  /** Clinical form of the encounter's specialty; the workspace validates it with `encounterFormKeySchema`. */
  readonly formKey: string | null;
  readonly roomNamePt: string;
}

export interface ClinicalCodeOption {
  readonly code: string;
  readonly descriptionPt: string;
}

export interface AttachmentDto {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string | null;
  readonly clinicalRecordId: string | null;
  readonly category: AttachmentCategory;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256Checksum: string;
  readonly createdAt: string;
}

export type MedicalSpecialtyKey = SpecialtyPayload["specialty"];

export const BAHIA_TIMEZONE = "America/Bahia";

export function formatDateTimeBahia(isoString: string | null): string {
  if (isoString === null) {
    return "—";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatBirthDatePtBr(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    return isoDate;
  }
  const [year, month, day] = parts;
  if (year === undefined || month === undefined || day === undefined) {
    return isoDate;
  }
  return `${day}/${month}/${year}`;
}


export function formatCpf(cpf: string | null): string | null {
  if (cpf === null) {
    return null;
  }
  const digits = cpf.replace(/\D/g, "");
  if (digits.length !== 11) {
    return cpf;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function extractApiErrorMessage(body: unknown, fallback: string): string {
  if (typeof body !== "object" || body === null) {
    return fallback;
  }

  if ("detail" in body && typeof body.detail === "string" && body.detail.trim().length > 0) {
    return body.detail;
  }

  if ("error" in body && typeof body.error === "object" && body.error !== null) {
    const errObj = body.error;
    if (
      "details" in errObj &&
      Array.isArray(errObj.details) &&
      errObj.details.length > 0
    ) {
      const first = errObj.details[0];
      if (
        typeof first === "object" &&
        first !== null &&
        "message" in first &&
        typeof first.message === "string" &&
        first.message.trim().length > 0
      ) {
        return first.message;
      }
    }
    if (
      "message" in errObj &&
      typeof errObj.message === "string" &&
      errObj.message.trim().length > 0
    ) {
      return errObj.message;
    }
  }

  return fallback;
}
