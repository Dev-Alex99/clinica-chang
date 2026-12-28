import { z } from "zod";

/**
 * Single registry of every action written to `audit_logs`, keyed by the stored
 * action code and mapped to its pt-BR label for the admin audit console.
 *
 * `recordAuditEvent` only accepts keys of this registry, and the admin audit
 * filters are built from it, so the codes written and the codes filtered on
 * cannot drift apart. This module has no server dependencies so client
 * components can import it.
 */
export const AUDIT_ACTIONS = {
  // Authentication and access control
  LOGIN_SUCCESS: "Login bem-sucedido",
  LOGIN_FAILED: "Falha de login",
  LOGIN_RATE_LIMITED: "Login bloqueado por excesso de tentativas",
  LOGOUT: "Logout",
  SESSION_LOCKED: "Sessão bloqueada",
  CLINIC_SELECTED: "Entrada no contexto da clínica",
  PASSWORD_CHANGED: "Senha alterada",
  PASSWORD_CHANGE_FAILED: "Falha ao alterar senha",
  USER_TERMS_ACCEPTED: "Termos de Uso da Plataforma aceitos",
  MFA_ENROLLED: "Verificação em duas etapas ativada",
  MFA_VERIFICATION_FAILED: "Falha na verificação em duas etapas",
  MFA_RATE_LIMITED: "Verificação em duas etapas bloqueada por excesso de tentativas",
  MFA_RECOVERY_CODE_USED: "Código de recuperação utilizado",
  MFA_RESET: "Verificação em duas etapas redefinida",
  MFA_DEVICE_REMEMBERED: "Dispositivo lembrado na verificação em duas etapas",
  MFA_REMEMBERED_DEVICE_USED: "Verificação em duas etapas dispensada por dispositivo lembrado",
  MFA_REMEMBERED_DEVICE_FORGOTTEN: "Dispositivo lembrado esquecido",
  ACCESS_DENIED: "Acesso negado",

  // Patients and pre-registration
  PATIENTS_LISTED: "Lista de pacientes consultada",
  PATIENT_VIEWED: "Paciente visualizado",
  PATIENT_CREATED: "Paciente cadastrado",
  PATIENT_UPDATED: "Paciente atualizado",
  PATIENT_RECORD_EXPORTED: "Prontuário do paciente exportado",
  ONBOARDING_LINK_CREATED: "Link de pré-cadastro criado",
  ONBOARDING_LINK_COMPLETED: "Pré-cadastro concluído",

  // Appointments and reception queue
  APPOINTMENT_CREATE: "Agendamento criado",
  APPOINTMENT_UPDATE: "Agendamento atualizado",
  APPOINTMENT_STATUS_CHANGE: "Status de agendamento alterado",
  ENCOUNTER_CHECK_IN: "Check-in realizado",
  ENCOUNTER_STATUS_CHANGE: "Status de atendimento alterado",
  ENCOUNTER_REASSIGNED: "Atendimento redirecionado",
  ENCOUNTER_VIEWED: "Atendimento acessado",

  // Medical record
  CLINICAL_RECORD_VIEWED: "Prontuário médico acessado",
  CLINICAL_RECORD_CREATED: "Prontuário médico criado",
  CLINICAL_RECORD_UPDATED: "Prontuário médico atualizado",
  CLINICAL_RECORD_SIGNED: "Prontuário médico assinado",
  CLINICAL_RECORD_FORM_CONVERTED: "Formulário clínico do prontuário convertido",
  CLINICAL_RECORD_COPY_FORWARDED: "Seções copiadas da última consulta para o prontuário",
  CLINICAL_ADDENDUM_CREATED: "Adendo ao prontuário médico registrado",
  PATIENT_ALLERGIES_VIEWED: "Alergias do paciente consultadas",
  PATIENT_ALLERGY_CREATED: "Alergia registrada",
  PATIENT_ALLERGY_UPDATED: "Alergia atualizada",
  PATIENT_ALLERGY_REPORTS_VIEWED: "Alergias relatadas pelo paciente consultadas",
  PATIENT_ALLERGY_REPORT_REVIEWED: "Alergia relatada pelo paciente revisada",
  PATIENT_PRIVACY_RECORDS_VIEWED: "Ciência e consentimentos LGPD consultados",
  PATIENT_PRIVACY_RECORDED: "Ciência ou consentimento LGPD registrado",
  PATIENT_PRIVACY_DECLARATION_EXPORTED: "Declaração completa (LGPD Art. 19, II) exportada",
  DATA_SUBJECT_REQUEST_CREATED: "Solicitação de titular (LGPD) registrada",
  DATA_SUBJECT_REQUESTS_LISTED: "Solicitações de titulares (LGPD) consultadas",
  DATA_SUBJECT_REQUEST_VIEWED: "Solicitação de titular (LGPD) visualizada",
  DATA_SUBJECT_REQUEST_UPDATED: "Solicitação de titular (LGPD) atualizada",
  PATIENT_CONDITIONS_VIEWED: "Problemas de saúde consultados",
  OBSERVATIONS_VIEWED: "Observações clínicas consultadas",
  PATIENT_SUMMARY_VIEWED: "Resumo do paciente consultado",
  CHART_ACCESS_GRANTED: "Acesso ao prontuário com motivo registrado",
  TRIAGE_RECORDED: "Triagem registrada na recepção",
  TRIAGE_UPDATED: "Triagem atualizada",
  TRIAGE_VIEWED: "Triagem consultada",
  IMMUNOTHERAPY_COURSES_VIEWED: "Imunoterapia do paciente consultada",
  IMMUNOTHERAPY_COURSE_STARTED: "Imunoterapia iniciada",
  IMMUNOTHERAPY_COURSE_UPDATED: "Imunoterapia atualizada",
  IMMUNOTHERAPY_DOSE_RECORDED: "Aplicação de imunoterapia registrada",
  IMMUNOTHERAPY_DOSE_REACTION_RECORDED: "Reação à aplicação de imunoterapia registrada",
  IMMUNOTHERAPY_DOSE_LATE_REACTION_RECORDED: "Reação tardia à aplicação de imunoterapia registrada",
  CLINICAL_RECORD_IMAGE_ADDED: "Imagem adicionada ao laudo",
  CLINICAL_RECORD_IMAGES_REORDERED: "Imagens do laudo organizadas",
  CLINICAL_RECORD_IMAGE_REMOVED: "Imagem removida do laudo",
  PROFESSIONAL_INBOX_VIEWED: "Bandeja de pendências consultada",
  PATIENT_CONDITION_CREATED: "Problema de saúde registrado",
  PATIENT_CONDITION_UPDATED: "Problema de saúde atualizado",
  PATIENT_CONDITION_PROMOTED_FROM_RECORD: "Problema de saúde adicionado a partir do prontuário",
  PATIENT_MEDICATIONS_VIEWED: "Medicamentos em uso consultados",
  PATIENT_MEDICATION_CREATED: "Medicamento em uso registrado",
  PATIENT_MEDICATION_UPDATED: "Medicamento em uso atualizado",
  PATIENT_MEDICATION_SYNCED_FROM_PRESCRIPTION: "Medicamentos em uso atualizados pela receita",
  EXAM_ORDERS_VIEWED: "Exames solicitados consultados",
  EXAM_ORDER_CREATED: "Exame solicitado",
  EXAM_ORDER_UPDATED: "Resultado de exame registrado",
  EXAM_RESULT_VALUES_RECORDED: "Valores de resultado de exame registrados",
  OBSERVATION_CORRECTED: "Valor de observação clínica corrigido",
  CLINICAL_TEMPLATE_CREATED: "Modelo clínico criado",
  CLINICAL_TEMPLATE_UPDATED: "Modelo clínico atualizado",
  CLINICAL_TEMPLATE_SHARED: "Modelo clínico compartilhado com a clínica",
  CLINICAL_TEMPLATE_DELETED: "Modelo clínico excluído",

  // Psychology record (CRP only)
  PSYCHOLOGY_RECORDS_VIEWED: "Prontuários psicológicos acessados",
  PSYCHOLOGY_RECORD_VIEWED: "Prontuário psicológico acessado",
  PSYCHOLOGY_RECORD_CREATED: "Prontuário psicológico criado",
  PSYCHOLOGY_RECORD_UPDATED: "Prontuário psicológico atualizado",
  PSYCHOLOGY_RECORD_SIGNED: "Prontuário psicológico assinado",
  PSYCHOLOGY_ADDENDUM_CREATED: "Adendo ao prontuário psicológico registrado",

  // Documents, attachments and consent terms
  DOCUMENT_LISTED: "Documentos consultados",
  DOCUMENT_CREATED: "Documento PDF emitido",
  PRESCRIPTION_SAFETY_OVERRIDDEN: "Alerta crítico de receita justificado",
  CONTROLLED_PRESCRIPTION_BLOCKED: "Receita de controle especial bloqueada (exige talonário)",
  DOCUMENT_REVOKED: "Documento anulado",
  DOCUMENT_EXPORTED: "Documento PDF exportado",
  DOCUMENT_SHARE_CREATED: "Link de documento compartilhado",
  DOCUMENT_SHARE_FAILED: "Falha ao acessar documento compartilhado",
  DOCUMENT_SHARE_DOWNLOADED: "Documento compartilhado baixado",
  DOCUMENT_PDF_INTEGRITY_FAILED: "Falha de integridade do PDF do documento",
  DOCUMENT_PDF_BACKFILLED: "PDF de documento antigo arquivado",
  DOCUMENT_ORPHAN_OBJECT_DELETED: "Arquivo órfão de documento removido",
  ATTACHMENT_LISTED: "Anexos consultados",
  ATTACHMENT_UPLOADED: "Anexo enviado",
  ATTACHMENT_DOWNLOADED: "Anexo baixado",
  ATTACHMENT_ORPHAN_OBJECT_DELETED: "Arquivo órfão de anexo removido",
  CONSENT_TERM_CREATED: "Termo de consentimento criado",
  CONSENT_TERM_REISSUED: "Novo link de termo de consentimento gerado",
  CONSENT_TERM_SIGNED: "Termo de consentimento assinado",
  CONSENT_TERM_SIGN_FAILED: "Falha na identificação do assinante do termo",
  CONSENT_TERM_EXPORTED: "Termo de consentimento exportado",

  // Internal referrals
  INTERNAL_REFERRAL_CREATED: "Encaminhamento interno criado",
  INTERNAL_REFERRAL_RESOLVED: "Encaminhamento interno resolvido",
  INTERNAL_REFERRAL_NOTES_VIEWED: "Observações de encaminhamento consultadas",

  // Schedules
  PROFESSIONAL_SCHEDULE_UPDATED: "Horários atualizados",
  PROFESSIONAL_SCHEDULE_DELETED: "Horários excluídos",
  SCHEDULE_BLOCK_CREATED: "Bloqueio de agenda criado",
  SCHEDULE_BLOCK_DELETED: "Bloqueio de agenda excluído",

  // Finance
  SERVICE_PRICE_UPDATED: "Preço de serviço atualizado",
  PAYMENT_RECORDED: "Pagamento registrado",
  PAYMENT_CANCELLED: "Pagamento cancelado",
  PAYMENT_RECEIPT_GENERATED: "Recibo de pagamento emitido",
  FINANCE_REPORT_EXPORTED: "Relatório financeiro exportado",

  // Administration
  REPORT_EXPORTED: "Relatório exportado",
  CLINIC_SETTINGS_UPDATED: "Dados da clínica atualizados",
  ROOM_CREATED: "Consultório cadastrado",
  ROOM_UPDATED: "Consultório atualizado",
  ROOM_STATUS_UPDATED: "Status de consultório alterado",
  ROOM_DELETED: "Consultório excluído",
  SPECIALTY_CREATED: "Especialidade cadastrada",
  SPECIALTY_UPDATED: "Especialidade atualizada",
  SPECIALTY_DELETED: "Especialidade excluída",
  USER_CREATED: "Usuário cadastrado",
  USER_UPDATED: "Usuário atualizado",
  USER_PASSWORD_RESET: "Senha redefinida",
  USER_DELETED: "Usuário excluído",
  MEMBER_INVITED: "Convite de membro criado",
  MEMBER_INVITATION_REVOKED: "Convite de membro revogado",
  INVITATION_ACCEPTED: "Convite aceito",
  INVITATION_ACCEPT_FAILED: "Falha ao aceitar convite",
  TV_DEVICE_PAIRED: "TV vinculada",
  TV_DEVICE_REVOKED: "TV desvinculada",

  // Platform operator (clinic provisioning CLI, spec 02 D15)
  PLATFORM_CLINIC_CREATED: "Clínica cadastrada pela plataforma",
  PLATFORM_CLINIC_MEMBER_ADDED: "Membro adicionado pela plataforma",
  PLATFORM_CLINIC_MEMBER_INVITED: "Convite de membro criado pela plataforma",
  PLATFORM_CLINIC_MEMBER_FORCE_LINKED: "Membro vinculado à força pela plataforma",
  PLATFORM_ACCOUNT_MFA_RESET: "Verificação em duas etapas redefinida pela plataforma",
  PLATFORM_CLINIC_SUSPENDED: "Clínica suspensa pela plataforma",
  PLATFORM_CLINIC_REACTIVATED: "Clínica reativada pela plataforma",
  PLATFORM_ACCOUNT_UPDATED: "Conta atualizada pela plataforma",
  PLATFORM_ADMIN_BOOTSTRAPPED: "Administrador inicial criado na implantação",
  CLINIC_EXPORTED: "Dados completos da clínica exportados pela plataforma",
  CLINIC_DELETED: "Clínica e seus dados eliminados pela plataforma",
} as const satisfies Readonly<Record<string, string>>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export interface AuditActionOption {
  readonly value: AuditAction;
  readonly label: string;
}

export function isAuditAction(value: string): value is AuditAction {
  return Object.hasOwn(AUDIT_ACTIONS, value);
}

export const auditActionSchema = z
  .string()
  .trim()
  .refine(isAuditAction, { message: "Ação de auditoria desconhecida." });

/** Filter options for the admin audit console, in registry order. */
export const AUDIT_ACTION_OPTIONS: readonly AuditActionOption[] = Object.entries(
  AUDIT_ACTIONS,
).flatMap(([value, label]) => (isAuditAction(value) ? [{ value, label }] : []));

/**
 * Codes no longer written, read as the action that replaced them. `audit_logs` is append-only, so
 * their rows stay: spec 04 (D1) turned `VITAL_SIGNS_VIEWED` into `OBSERVATIONS_VIEWED`.
 */
export const LEGACY_AUDIT_ACTION_ALIASES: Readonly<Record<string, AuditAction>> = {
  VITAL_SIGNS_VIEWED: "OBSERVATIONS_VIEWED",
};

/** Every code stored in `audit_logs` for `action`: itself and its legacy aliases. */
export function storedAuditActionCodes(action: AuditAction): string[] {
  return [
    action,
    ...Object.entries(LEGACY_AUDIT_ACTION_ALIASES).flatMap(([legacy, current]) =>
      current === action ? [legacy] : [],
    ),
  ];
}

/**
 * pt-BR label for a stored action code. `audit_logs` is append-only, so a legacy code reads as the
 * action that replaced it, and rows written before an action was registered fall back to the raw code.
 */
export function getAuditActionLabel(action: string): string {
  const current = Object.hasOwn(LEGACY_AUDIT_ACTION_ALIASES, action)
    ? LEGACY_AUDIT_ACTION_ALIASES[action]
    : undefined;
  if (current !== undefined) {
    return AUDIT_ACTIONS[current];
  }
  return isAuditAction(action) ? AUDIT_ACTIONS[action] : action;
}
