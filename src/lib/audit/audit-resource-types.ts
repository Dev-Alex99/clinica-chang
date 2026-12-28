import { z } from "zod";

/**
 * Single registry of every resource type written to `audit_logs.resource_type`,
 * keyed by the canonical stored code and mapped to its pt-BR label for the
 * admin audit console.
 *
 * `recordAuditEvent` only accepts keys of this registry, and the admin audit
 * "Área" filter is built from it. This module has no server dependencies so
 * client components can import it.
 */
export const AUDIT_RESOURCE_TYPES = {
  // Authentication and access control
  auth: "Autenticação",
  session: "Sessão",
  remembered_device: "Dispositivo lembrado",
  platform_terms: "Termos de Uso da Plataforma",

  // Patients and pre-registration
  patient: "Paciente",
  patient_onboarding_link: "Link de pré-cadastro",
  patient_integral_record: "Prontuário integral do paciente",
  patient_privacy_record: "Ciência e consentimentos LGPD",
  patient_privacy_declaration: "Declaração completa (LGPD Art. 19, II)",
  data_subject_request: "Solicitação de titular (LGPD)",

  // Appointments and reception queue
  appointment: "Agendamento",
  encounter: "Atendimento",

  // Medical record
  clinical_record: "Prontuário médico",
  clinical_record_addendum: "Adendo ao prontuário médico",
  patient_allergy: "Alergia",
  patient_allergy_report: "Alergia relatada pelo paciente",
  patient_condition: "Problema de saúde",
  observation: "Observação clínica",
  chart_access_grant: "Acesso ao prontuário",
  encounter_triage: "Triagem",
  immunotherapy_course: "Imunoterapia",
  immunotherapy_dose: "Aplicação de imunoterapia",
  immunotherapy_dose_reaction: "Reação à imunoterapia",
  clinical_record_image: "Imagem do laudo",
  professional_inbox: "Bandeja de pendências",
  patient_medication: "Medicamento em uso",
  exam_order: "Exame solicitado",
  clinical_templates: "Modelos clínicos",

  // Psychology record (CRP only)
  psychology_record: "Prontuário psicológico",
  psychology_record_addendum: "Adendo ao prontuário psicológico",

  // Documents, attachments and consent terms
  clinical_documents: "Documentos clínicos",
  medical_documents: "Documentos médicos",
  psychology_documents: "Documentos psicológicos",
  ultrasound_reports: "Laudos de ultrassonografia",
  document_share_links: "Links de documentos compartilhados",
  attachments: "Anexos",
  consent_term: "Termo de consentimento",

  // Internal referrals
  internal_referral: "Encaminhamento interno",

  // Schedules
  professional_schedule: "Horários profissionais",
  schedule_block: "Bloqueio de agenda",

  // Finance
  service_prices: "Preços de serviços",
  payments: "Pagamentos",

  // Administration
  clinic: "Clínica",
  clinic_config: "Configuração da clínica",
  clinic_settings: "Dados da clínica",
  users: "Equipe e usuários",
  clinic_invitation: "Convite de membro",
  tv_display_device: "TV do painel",
  audit_logs: "Registro de atividades",
} as const satisfies Readonly<Record<string, string>>;

export type AuditResourceType = keyof typeof AUDIT_RESOURCE_TYPES;

export interface AuditResourceTypeOption {
  readonly value: AuditResourceType;
  readonly label: string;
}

export function isAuditResourceType(value: string): value is AuditResourceType {
  return Object.hasOwn(AUDIT_RESOURCE_TYPES, value);
}

export const auditResourceTypeSchema = z
  .string()
  .trim()
  .refine(isAuditResourceType, { message: "Área de auditoria desconhecida." });

/**
 * Non-canonical spellings already stored in `audit_logs`, mapped to their
 * canonical type. The table is append-only, so historical rows are never
 * rewritten: readers normalize them through this map instead. Entries may be
 * added when a legacy spelling is found, but never removed.
 */
const LEGACY_AUDIT_RESOURCE_TYPE_ALIASES: Readonly<Record<string, AuditResourceType>> = {
  PATIENT: "patient",
  APPOINTMENT: "appointment",
  ENCOUNTER: "encounter",
  CLINICAL_RECORD: "clinical_record",
  CLINICAL_RECORD_ADDENDUM: "clinical_record_addendum",
  PATIENT_ALLERGY: "patient_allergy",
  PSYCHOLOGY_RECORD: "psychology_record",
  // Only the dev seed wrote this spelling, always for a prescription PDF.
  CLINICAL_DOCUMENT: "medical_documents",
  sessions: "session",
  // Vital signs became observations (spec 04, D1).
  vital_sign_measurement: "observation",
};

/**
 * Canonical type for a stored `resource_type` value, or `null` when the value
 * is neither registered nor a known legacy spelling.
 */
export function normalizeAuditResourceType(stored: string): AuditResourceType | null {
  if (isAuditResourceType(stored)) {
    return stored;
  }
  return LEGACY_AUDIT_RESOURCE_TYPE_ALIASES[stored] ?? null;
}

/**
 * Every stored spelling that denotes `resourceType`: the canonical code first,
 * then its legacy variants. Used to filter historical rows without UPDATEs.
 */
export function getStoredAuditResourceTypeVariants(
  resourceType: AuditResourceType,
): readonly string[] {
  const legacy = Object.entries(LEGACY_AUDIT_RESOURCE_TYPE_ALIASES).flatMap(
    ([stored, canonical]) => (canonical === resourceType ? [stored] : []),
  );
  return [resourceType, ...legacy];
}

/** Filter options for the admin audit console, in registry order. */
export const AUDIT_RESOURCE_TYPE_OPTIONS: readonly AuditResourceTypeOption[] = Object.entries(
  AUDIT_RESOURCE_TYPES,
).flatMap(([value, label]) => (isAuditResourceType(value) ? [{ value, label }] : []));

/**
 * pt-BR label for a stored resource type. Legacy spellings get their canonical
 * label; unknown values fall back to the raw stored code.
 */
export function getAuditResourceTypeLabel(stored: string): string {
  const canonical = normalizeAuditResourceType(stored);
  return canonical === null ? stored : AUDIT_RESOURCE_TYPES[canonical];
}
