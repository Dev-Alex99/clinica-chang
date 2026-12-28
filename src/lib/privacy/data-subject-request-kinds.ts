/**
 * LGPD Art. 18 data subject rights and Art. 19 II request workflow constants.
 * No server dependencies, so both Drizzle schema and client components can import it.
 */
export const DATA_SUBJECT_RIGHT_TYPES = [
  "CONFIRMATION_ACCESS",
  "CORRECTION",
  "ANONYMIZATION_BLOCK_DELETION",
  "PORTABILITY",
  "DELETION_CONSENT",
  "SHARING_INFO",
  "CONSENT_REVOCATION",
  "OTHER",
] as const;

export type DataSubjectRightType = (typeof DATA_SUBJECT_RIGHT_TYPES)[number];

export const DATA_SUBJECT_REQUEST_STATUSES = [
  "OPEN",
  "IN_PROGRESS",
  "FULFILLED",
  "DENIED",
] as const;

export type DataSubjectRequestStatus = (typeof DATA_SUBJECT_REQUEST_STATUSES)[number];

/** LGPD Art. 19, II statutory deadline for complete declaration / response (15 calendar days). */
export const LGPD_ART_19_DEADLINE_DAYS = 15;

/** Highlight requests due within this many days in the admin inbox. */
export const DATA_SUBJECT_REQUEST_DUE_SOON_DAYS = 3;

export const DATA_SUBJECT_RIGHT_LABELS_PT: Readonly<Record<DataSubjectRightType, string>> = {
  CONFIRMATION_ACCESS: "Confirmação e acesso aos dados (Art. 18, I e II)",
  CORRECTION: "Correção de dados (Art. 18, III)",
  ANONYMIZATION_BLOCK_DELETION: "Anonimização, bloqueio ou eliminação (Art. 18, IV)",
  PORTABILITY: "Portabilidade de dados (Art. 18, V)",
  DELETION_CONSENT: "Eliminação de dados com consentimento (Art. 18, VI)",
  SHARING_INFO: "Informação sobre compartilhamento (Art. 18, VII)",
  CONSENT_REVOCATION: "Revogação de consentimento (Art. 18, IX)",
  OTHER: "Outro direito do titular (Art. 18)",
};

export const DATA_SUBJECT_REQUEST_STATUS_LABELS_PT: Readonly<
  Record<DataSubjectRequestStatus, string>
> = {
  OPEN: "Aberta",
  IN_PROGRESS: "Em análise",
  FULFILLED: "Atendida",
  DENIED: "Indeferida",
};

const ALLOWED_TRANSITIONS: Readonly<
  Record<DataSubjectRequestStatus, readonly DataSubjectRequestStatus[]>
> = {
  OPEN: ["OPEN", "IN_PROGRESS", "FULFILLED", "DENIED"],
  IN_PROGRESS: ["IN_PROGRESS", "FULFILLED", "DENIED"],
  FULFILLED: [],
  DENIED: [],
};

export function isClosedDataSubjectRequestStatus(status: DataSubjectRequestStatus): boolean {
  return status === "FULFILLED" || status === "DENIED";
}

export function isDataSubjectRightType(value: string): value is DataSubjectRightType {
  return Object.hasOwn(DATA_SUBJECT_RIGHT_LABELS_PT, value);
}

export function isDataSubjectRequestStatus(value: string): value is DataSubjectRequestStatus {
  return Object.hasOwn(DATA_SUBJECT_REQUEST_STATUS_LABELS_PT, value);
}

export function isValidDataSubjectRequestTransition(
  from: DataSubjectRequestStatus,
  to: DataSubjectRequestStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}
