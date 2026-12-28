import { z } from "zod";
import {
  type AuditAction,
  isAuditAction,
  LEGACY_AUDIT_ACTION_ALIASES,
  storedAuditActionCodes,
} from "./audit-actions";

/**
 * The four kinds of activity the admin audit console filters by (09/04): reading data, writing it,
 * entering the system (logins, MFA, access reasons) and administering the clinic. Client-safe.
 */
export const AUDIT_ACTION_CATEGORIES = ["read", "write", "access", "admin"] as const;

export type AuditActionCategory = (typeof AUDIT_ACTION_CATEGORIES)[number];

const CATEGORY_LABELS: Readonly<Record<AuditActionCategory, string>> = {
  read: "Leitura",
  write: "Escrita",
  access: "Acesso",
  admin: "Administração",
};

export const auditActionCategorySchema = z.enum(AUDIT_ACTION_CATEGORIES);

export const AUDIT_ACTION_CATEGORY_OPTIONS: readonly {
  readonly value: AuditActionCategory;
  readonly label: string;
}[] = AUDIT_ACTION_CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] }));

export function getAuditActionCategoryLabel(category: AuditActionCategory): string {
  return CATEGORY_LABELS[category];
}

/** One kind per registered action: a new action does not compile until it is filed here. */
const ACTION_CATEGORY: Readonly<Record<AuditAction, AuditActionCategory>> = {
  // Authentication and access control
  LOGIN_SUCCESS: "access",
  LOGIN_FAILED: "access",
  LOGIN_RATE_LIMITED: "access",
  LOGOUT: "access",
  SESSION_LOCKED: "access",
  CLINIC_SELECTED: "access",
  PASSWORD_CHANGED: "access",
  PASSWORD_CHANGE_FAILED: "access",
  USER_TERMS_ACCEPTED: "access",
  MFA_ENROLLED: "access",
  MFA_VERIFICATION_FAILED: "access",
  MFA_RATE_LIMITED: "access",
  MFA_RECOVERY_CODE_USED: "access",
  MFA_RESET: "admin",
  MFA_DEVICE_REMEMBERED: "access",
  MFA_REMEMBERED_DEVICE_USED: "access",
  MFA_REMEMBERED_DEVICE_FORGOTTEN: "access",
  ACCESS_DENIED: "access",

  // Patients and pre-registration
  PATIENTS_LISTED: "read",
  PATIENT_VIEWED: "read",
  PATIENT_CREATED: "write",
  PATIENT_UPDATED: "write",
  PATIENT_RECORD_EXPORTED: "read",
  ONBOARDING_LINK_CREATED: "write",
  ONBOARDING_LINK_COMPLETED: "write",

  // Appointments and reception queue
  APPOINTMENT_CREATE: "write",
  APPOINTMENT_UPDATE: "write",
  APPOINTMENT_STATUS_CHANGE: "write",
  ENCOUNTER_CHECK_IN: "write",
  ENCOUNTER_STATUS_CHANGE: "write",
  ENCOUNTER_REASSIGNED: "write",
  ENCOUNTER_VIEWED: "read",

  // Medical record
  CLINICAL_RECORD_VIEWED: "read",
  CLINICAL_RECORD_CREATED: "write",
  CLINICAL_RECORD_UPDATED: "write",
  CLINICAL_RECORD_SIGNED: "write",
  CLINICAL_RECORD_FORM_CONVERTED: "write",
  CLINICAL_RECORD_COPY_FORWARDED: "write",
  CLINICAL_ADDENDUM_CREATED: "write",
  PATIENT_ALLERGIES_VIEWED: "read",
  PATIENT_ALLERGY_CREATED: "write",
  PATIENT_ALLERGY_UPDATED: "write",
  PATIENT_ALLERGY_REPORTS_VIEWED: "read",
  PATIENT_ALLERGY_REPORT_REVIEWED: "write",
  PATIENT_PRIVACY_RECORDS_VIEWED: "read",
  PATIENT_PRIVACY_RECORDED: "write",
  PATIENT_PRIVACY_DECLARATION_EXPORTED: "read",
  DATA_SUBJECT_REQUEST_CREATED: "admin",
  DATA_SUBJECT_REQUESTS_LISTED: "read",
  DATA_SUBJECT_REQUEST_VIEWED: "read",
  DATA_SUBJECT_REQUEST_UPDATED: "admin",
  PATIENT_CONDITIONS_VIEWED: "read",
  OBSERVATIONS_VIEWED: "read",
  PATIENT_SUMMARY_VIEWED: "read",
  CHART_ACCESS_GRANTED: "access",
  TRIAGE_RECORDED: "write",
  TRIAGE_UPDATED: "write",
  TRIAGE_VIEWED: "read",
  IMMUNOTHERAPY_COURSES_VIEWED: "read",
  IMMUNOTHERAPY_COURSE_STARTED: "write",
  IMMUNOTHERAPY_COURSE_UPDATED: "write",
  IMMUNOTHERAPY_DOSE_RECORDED: "write",
  IMMUNOTHERAPY_DOSE_REACTION_RECORDED: "write",
  IMMUNOTHERAPY_DOSE_LATE_REACTION_RECORDED: "write",
  CLINICAL_RECORD_IMAGE_ADDED: "write",
  CLINICAL_RECORD_IMAGES_REORDERED: "write",
  CLINICAL_RECORD_IMAGE_REMOVED: "write",
  PROFESSIONAL_INBOX_VIEWED: "read",
  PATIENT_CONDITION_CREATED: "write",
  PATIENT_CONDITION_UPDATED: "write",
  PATIENT_CONDITION_PROMOTED_FROM_RECORD: "write",
  PATIENT_MEDICATIONS_VIEWED: "read",
  PATIENT_MEDICATION_CREATED: "write",
  PATIENT_MEDICATION_UPDATED: "write",
  PATIENT_MEDICATION_SYNCED_FROM_PRESCRIPTION: "write",
  EXAM_ORDERS_VIEWED: "read",
  EXAM_ORDER_CREATED: "write",
  EXAM_ORDER_UPDATED: "write",
  EXAM_RESULT_VALUES_RECORDED: "write",
  OBSERVATION_CORRECTED: "write",
  CLINICAL_TEMPLATE_CREATED: "write",
  CLINICAL_TEMPLATE_UPDATED: "write",
  CLINICAL_TEMPLATE_SHARED: "write",
  CLINICAL_TEMPLATE_DELETED: "write",

  // Psychology record (CRP only)
  PSYCHOLOGY_RECORDS_VIEWED: "read",
  PSYCHOLOGY_RECORD_VIEWED: "read",
  PSYCHOLOGY_RECORD_CREATED: "write",
  PSYCHOLOGY_RECORD_UPDATED: "write",
  PSYCHOLOGY_RECORD_SIGNED: "write",
  PSYCHOLOGY_ADDENDUM_CREATED: "write",

  // Documents, attachments and consent terms
  DOCUMENT_LISTED: "read",
  DOCUMENT_CREATED: "write",
  PRESCRIPTION_SAFETY_OVERRIDDEN: "write",
  CONTROLLED_PRESCRIPTION_BLOCKED: "write",
  DOCUMENT_REVOKED: "write",
  DOCUMENT_EXPORTED: "read",
  DOCUMENT_SHARE_CREATED: "write",
  DOCUMENT_SHARE_FAILED: "access",
  DOCUMENT_SHARE_DOWNLOADED: "read",
  DOCUMENT_PDF_INTEGRITY_FAILED: "read",
  DOCUMENT_PDF_BACKFILLED: "admin",
  DOCUMENT_ORPHAN_OBJECT_DELETED: "admin",
  ATTACHMENT_LISTED: "read",
  ATTACHMENT_UPLOADED: "write",
  ATTACHMENT_DOWNLOADED: "read",
  ATTACHMENT_ORPHAN_OBJECT_DELETED: "admin",
  CONSENT_TERM_CREATED: "write",
  CONSENT_TERM_REISSUED: "write",
  CONSENT_TERM_SIGNED: "write",
  CONSENT_TERM_SIGN_FAILED: "write",
  CONSENT_TERM_EXPORTED: "read",

  // Internal referrals
  INTERNAL_REFERRAL_CREATED: "write",
  INTERNAL_REFERRAL_RESOLVED: "write",
  INTERNAL_REFERRAL_NOTES_VIEWED: "read",

  // Schedules
  PROFESSIONAL_SCHEDULE_UPDATED: "admin",
  PROFESSIONAL_SCHEDULE_DELETED: "admin",
  SCHEDULE_BLOCK_CREATED: "admin",
  SCHEDULE_BLOCK_DELETED: "admin",

  // Finance
  SERVICE_PRICE_UPDATED: "admin",
  PAYMENT_RECORDED: "write",
  PAYMENT_CANCELLED: "write",
  PAYMENT_RECEIPT_GENERATED: "write",
  FINANCE_REPORT_EXPORTED: "read",

  // Administration
  REPORT_EXPORTED: "read",
  CLINIC_SETTINGS_UPDATED: "admin",
  ROOM_CREATED: "admin",
  ROOM_UPDATED: "admin",
  ROOM_STATUS_UPDATED: "admin",
  ROOM_DELETED: "admin",
  SPECIALTY_CREATED: "admin",
  SPECIALTY_UPDATED: "admin",
  SPECIALTY_DELETED: "admin",
  USER_CREATED: "admin",
  USER_UPDATED: "admin",
  USER_PASSWORD_RESET: "admin",
  USER_DELETED: "admin",
  MEMBER_INVITED: "admin",
  MEMBER_INVITATION_REVOKED: "admin",
  INVITATION_ACCEPTED: "access",
  INVITATION_ACCEPT_FAILED: "access",
  TV_DEVICE_PAIRED: "admin",
  TV_DEVICE_REVOKED: "admin",

  // Platform operator (clinic provisioning CLI, spec 02 D15)
  PLATFORM_CLINIC_CREATED: "admin",
  PLATFORM_CLINIC_MEMBER_ADDED: "admin",
  PLATFORM_CLINIC_MEMBER_INVITED: "admin",
  PLATFORM_CLINIC_MEMBER_FORCE_LINKED: "admin",
  PLATFORM_ACCOUNT_MFA_RESET: "admin",
  PLATFORM_CLINIC_SUSPENDED: "admin",
  PLATFORM_CLINIC_REACTIVATED: "admin",
  PLATFORM_ACCOUNT_UPDATED: "admin",
  PLATFORM_ADMIN_BOOTSTRAPPED: "admin",
  CLINIC_EXPORTED: "admin",
  CLINIC_DELETED: "admin",
};

/** The registered action a stored code stands for (a legacy code reads as its replacement). */
export function canonicalAuditAction(code: string): AuditAction | null {
  const replacement = Object.hasOwn(LEGACY_AUDIT_ACTION_ALIASES, code)
    ? LEGACY_AUDIT_ACTION_ALIASES[code]
    : undefined;
  if (replacement !== undefined) return replacement;
  return isAuditAction(code) ? code : null;
}

/**
 * Kind of a stored action code. A code written before it was registered (none today) counts as
 * escrita, so it still shows under one filter.
 */
export function auditActionCategory(code: string): AuditActionCategory {
  const action = canonicalAuditAction(code);
  return action === null ? "write" : ACTION_CATEGORY[action];
}

/** Every code stored in `audit_logs` for a kind of activity, legacy aliases included. */
export function storedAuditActionCodesOfCategory(category: AuditActionCategory): string[] {
  return Object.entries(ACTION_CATEGORY).flatMap(([action, kind]) =>
    kind === category && isAuditAction(action) ? storedAuditActionCodes(action) : [],
  );
}
