import { pgEnum } from "drizzle-orm/pg-core";

export const USER_ROLES = ["SECRETARY", "DOCTOR", "PSYCHOLOGIST", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];
export const userRoleEnum = pgEnum("user_role", USER_ROLES);

export const RECORD_DOMAINS = ["MEDICAL", "PSYCHOLOGY"] as const;
export type RecordDomain = (typeof RECORD_DOMAINS)[number];
export const recordDomainEnum = pgEnum("record_domain", RECORD_DOMAINS);

export const ROOM_TYPES = ["GENERAL", "ULTRASOUND", "PSYCHOLOGY", "PROCEDURE"] as const;
export type RoomType = (typeof ROOM_TYPES)[number];
export const roomTypeEnum = pgEnum("room_type", ROOM_TYPES);

export const COUNCIL_TYPES = ["CRM", "CRP", "CRO", "CREFITO", "CRN"] as const;
export type CouncilType = (typeof COUNCIL_TYPES)[number];
export const councilTypeEnum = pgEnum("council_type", COUNCIL_TYPES);

export const BIOLOGICAL_SEXES = ["FEMALE", "MALE", "INTERSEX", "UNKNOWN"] as const;
export type BiologicalSex = (typeof BIOLOGICAL_SEXES)[number];
export const biologicalSexEnum = pgEnum("biological_sex", BIOLOGICAL_SEXES);

export const RACE_COLORS = [
  "BRANCA",
  "PRETA",
  "PARDA",
  "AMARELA",
  "INDIGENA",
  "UNINFORMED",
] as const;
export type RaceColor = (typeof RACE_COLORS)[number];
export const raceColorEnum = pgEnum("race_color", RACE_COLORS);

export const ALLERGY_CATEGORIES = [
  "MEDICATION",
  "FOOD",
  "ENVIRONMENTAL",
  "LATEX",
  "CONTRAST",
  "INSECT",
  "OTHER",
] as const;
export type AllergyCategory = (typeof ALLERGY_CATEGORIES)[number];
export const allergyCategoryEnum = pgEnum("allergy_category", ALLERGY_CATEGORIES);

export const ALLERGY_SEVERITIES = [
  "MILD",
  "MODERATE",
  "SEVERE",
  "LIFE_THREATENING",
] as const;
export type AllergySeverity = (typeof ALLERGY_SEVERITIES)[number];
export const allergySeverityEnum = pgEnum("allergy_severity", ALLERGY_SEVERITIES);

export const ALLERGY_STATUSES = ["ACTIVE", "RESOLVED", "REFUTED"] as const;
export type AllergyStatus = (typeof ALLERGY_STATUSES)[number];
export const allergyStatusEnum = pgEnum("allergy_status", ALLERGY_STATUSES);

/** Confirmed (by history or test) or suspected; both alert alike, with a different label (spec 04, D7). */
export const ALLERGY_VERIFICATIONS = ["CONFIRMED", "SUSPECTED"] as const;
export type AllergyVerification = (typeof ALLERGY_VERIFICATIONS)[number];
export const allergyVerificationEnum = pgEnum("allergy_verification", ALLERGY_VERIFICATIONS);

export const ALLERGY_REPORT_SOURCES = ["ONBOARDING"] as const;
export type AllergyReportSource = (typeof ALLERGY_REPORT_SOURCES)[number];
export const allergyReportSourceEnum = pgEnum("allergy_report_source", ALLERGY_REPORT_SOURCES);

export const ALLERGY_REPORT_STATUSES = ["PENDING_REVIEW", "CONFIRMED", "DISMISSED"] as const;
export type AllergyReportStatus = (typeof ALLERGY_REPORT_STATUSES)[number];
export const allergyReportStatusEnum = pgEnum("allergy_report_status", ALLERGY_REPORT_STATUSES);

export const CONDITION_STATUSES = ["ACTIVE", "REMISSION", "RESOLVED"] as const;
export type ConditionStatus = (typeof CONDITION_STATUSES)[number];
export const conditionStatusEnum = pgEnum("condition_status", CONDITION_STATUSES);

export const APPOINTMENT_TYPES = [
  "FIRST_VISIT",
  "FOLLOW_UP",
  "EXAM",
  "PROCEDURE",
  "WALK_IN",
] as const;
export type AppointmentType = (typeof APPOINTMENT_TYPES)[number];
export const appointmentTypeEnum = pgEnum("appointment_type", APPOINTMENT_TYPES);

export const APPOINTMENT_STATUSES = [
  "SCHEDULED",
  "CONFIRMED",
  "CHECKED_IN",
  "CANCELLED",
  "NO_SHOW",
  "COMPLETED",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const appointmentStatusEnum = pgEnum("appointment_status", APPOINTMENT_STATUSES);

export const ENCOUNTER_PRIORITIES = ["NORMAL", "PRIORITY_LEGAL", "URGENT"] as const;
export type EncounterPriority = (typeof ENCOUNTER_PRIORITIES)[number];
export const encounterPriorityEnum = pgEnum("encounter_priority", ENCOUNTER_PRIORITIES);

export const ENCOUNTER_STATUSES = [
  "WAITING",
  "CALLED",
  "IN_PROGRESS",
  "FINISHED",
  "CANCELLED",
  "NO_SHOW",
] as const;
export type EncounterStatus = (typeof ENCOUNTER_STATUSES)[number];
export const encounterStatusEnum = pgEnum("encounter_status", ENCOUNTER_STATUSES);

export const CLINICAL_RECORD_STATUSES = ["DRAFT", "SIGNED"] as const;
export type ClinicalRecordStatus = (typeof CLINICAL_RECORD_STATUSES)[number];
export const clinicalRecordStatusEnum = pgEnum(
  "clinical_record_status",
  CLINICAL_RECORD_STATUSES,
);

export const CLINICAL_DOCUMENT_TYPES = [
  "PRESCRIPTION",
  "MEDICAL_CERTIFICATE",
  "REFERRAL",
  "EXAM_REQUEST",
  "ULTRASOUND_REPORT",
  "PSYCHOLOGY_DECLARATION",
  "ANAPHYLAXIS_ACTION_PLAN",
] as const;
export type ClinicalDocumentType = (typeof CLINICAL_DOCUMENT_TYPES)[number];
export const clinicalDocumentTypeEnum = pgEnum(
  "clinical_document_type",
  CLINICAL_DOCUMENT_TYPES,
);

export const ATTACHMENT_CATEGORIES = [
  "ULTRASOUND_IMAGE",
  "EXTERNAL_EXAM",
  "CONSENT_FORM",
  "OTHER",
] as const;
export type AttachmentCategory = (typeof ATTACHMENT_CATEGORIES)[number];
export const attachmentCategoryEnum = pgEnum("attachment_category", ATTACHMENT_CATEGORIES);

/** Files stored for an issued clinical document. Spec 05 adds `PADES_SIGNED`. */
export const DOCUMENT_FILE_KINDS = ["ISSUED_PDF", "LEGACY_REGENERATED_PDF"] as const;
export type DocumentFileKind = (typeof DOCUMENT_FILE_KINDS)[number];
export const documentFileKindEnum = pgEnum("document_file_kind", DOCUMENT_FILE_KINDS);

export const INTERNAL_REFERRAL_KINDS = ["INTERNAL_REFERRAL", "RETURN_SUGGESTION"] as const;
export type InternalReferralKind = (typeof INTERNAL_REFERRAL_KINDS)[number];
export const internalReferralKindEnum = pgEnum("internal_referral_kind", INTERNAL_REFERRAL_KINDS);

export const INTERNAL_REFERRAL_URGENCIES = ["SAME_DAY", "SCHEDULED"] as const;
export type InternalReferralUrgency = (typeof INTERNAL_REFERRAL_URGENCIES)[number];
export const internalReferralUrgencyEnum = pgEnum(
  "internal_referral_urgency",
  INTERNAL_REFERRAL_URGENCIES,
);

export const INTERNAL_REFERRAL_STATUSES = [
  "PENDING",
  "ENQUEUED",
  "SCHEDULED",
  "DISMISSED",
] as const;
export type InternalReferralStatus = (typeof INTERNAL_REFERRAL_STATUSES)[number];
export const internalReferralStatusEnum = pgEnum(
  "internal_referral_status",
  INTERNAL_REFERRAL_STATUSES,
);

export const CLINICAL_TEMPLATE_CATEGORIES = [
  "PRESCRIPTION",
  "EXAM_REQUEST",
  "MEDICAL_CERTIFICATE",
  "ULTRASOUND_REPORT",
  "SOAP_SNIPPET",
  "PRESCRIPTION_ITEM",
  "PSYCHOLOGY_SESSION",
] as const;
export type ClinicalTemplateCategory = (typeof CLINICAL_TEMPLATE_CATEGORIES)[number];
export const clinicalTemplateCategoryEnum = pgEnum(
  "clinical_template_category",
  CLINICAL_TEMPLATE_CATEGORIES,
);

export const CLINICAL_TEMPLATE_SCOPES = ["PERSONAL", "CLINIC"] as const;
export type ClinicalTemplateScope = (typeof CLINICAL_TEMPLATE_SCOPES)[number];
export const clinicalTemplateScopeEnum = pgEnum("clinical_template_scope", CLINICAL_TEMPLATE_SCOPES);

export const TV_DEVICE_STATUSES = ["PENDING", "PAIRED", "REVOKED"] as const;
export type TvDeviceStatus = (typeof TV_DEVICE_STATUSES)[number];
export const tvDeviceStatusEnum = pgEnum("tv_device_status", TV_DEVICE_STATUSES);

export const EXAM_ORDER_STATUSES = [
  "PENDING",
  "RESULT_RECEIVED",
  "REVIEWED",
  "CANCELLED",
] as const;
export type ExamOrderStatus = (typeof EXAM_ORDER_STATUSES)[number];
export const examOrderStatusEnum = pgEnum("exam_order_status", EXAM_ORDER_STATUSES);

export const EXAM_RESULT_CLASSIFICATIONS = ["NORMAL", "ABNORMAL", "INCONCLUSIVE"] as const;
export type ExamResultClassification = (typeof EXAM_RESULT_CLASSIFICATIONS)[number];
export const examResultClassificationEnum = pgEnum(
  "exam_result_classification",
  EXAM_RESULT_CLASSIFICATIONS,
);

export const PAYMENT_METHODS = ["PIX", "CREDIT_CARD", "DEBIT_CARD", "CASH", "TRANSFER"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const paymentMethodEnum = pgEnum("payment_method", PAYMENT_METHODS);

export const PAYMENT_STATUSES = ["PAID", "PENDING", "CANCELLED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export const paymentStatusEnum = pgEnum("payment_status", PAYMENT_STATUSES);

export const SCHEDULE_BLOCK_TYPES = [
  "HOLIDAY",
  "VACATION",
  "UNAVAILABLE",
  "MAINTENANCE",
] as const;
export type ScheduleBlockType = (typeof SCHEDULE_BLOCK_TYPES)[number];
export const scheduleBlockTypeEnum = pgEnum("schedule_block_type", SCHEDULE_BLOCK_TYPES);

export const CONSENT_TERM_STATUSES = ["PENDING", "SIGNED", "EXPIRED"] as const;
export type ConsentTermStatus = (typeof CONSENT_TERM_STATUSES)[number];
export const consentTermStatusEnum = pgEnum("consent_term_status", CONSENT_TERM_STATUSES);

export const CONSENT_SIGNER_ROLES = ["PATIENT", "LEGAL_GUARDIAN"] as const;
export type ConsentSignerRole = (typeof CONSENT_SIGNER_ROLES)[number];
export const consentSignerRoleEnum = pgEnum("consent_signer_role", CONSENT_SIGNER_ROLES);

export const CLINIC_STATUSES = ["ACTIVE", "SUSPENDED"] as const;
export type ClinicStatus = (typeof CLINIC_STATUSES)[number];
export const clinicStatusEnum = pgEnum("clinic_status", CLINIC_STATUSES);
