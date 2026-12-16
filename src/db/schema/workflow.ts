import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { professionals, specialties } from "./clinic";
import { attachments, clinicalDocuments } from "./clinical";
import {
  clinicalTemplateCategoryEnum,
  clinicalTemplateScopeEnum,
  consentSignerRoleEnum,
  consentTermStatusEnum,
  examOrderStatusEnum,
  examResultClassificationEnum,
  internalReferralKindEnum,
  internalReferralStatusEnum,
  internalReferralUrgencyEnum,
  paymentMethodEnum,
  paymentStatusEnum,
  scheduleBlockTypeEnum,
  tvDeviceStatusEnum,
} from "./enums";
import { patients } from "./patients";
import { appointments, encounters } from "./scheduling";
import { tenantColumn } from "./tenancy";

export const patientOnboardingLinks = pgTable(
  "patient_onboarding_links",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    expectedName: varchar("expected_name", { length: 160 }),
    expectedPhone: varchar("expected_phone", { length: 20 }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }),
    patientId: uuid("patient_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_patient_onboarding_links_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_patient_onboarding_links_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    index("idx_patient_onboarding_links_expires_at").on(table.expiresAt),
    index("idx_patient_onboarding_links_patient").on(table.patientId),
  ],
);

export const internalReferrals = pgTable(
  "internal_referrals",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    sourceEncounterId: uuid("source_encounter_id"),
    fromProfessionalId: uuid("from_professional_id").notNull(),
    targetSpecialtyId: uuid("target_specialty_id"),
    targetProfessionalId: uuid("target_professional_id"),
    kind: internalReferralKindEnum("kind").notNull(),
    urgency: internalReferralUrgencyEnum("urgency").notNull().default("SAME_DAY"),
    suggestedDays: integer("suggested_days"),
    notes: text("notes"),
    status: internalReferralStatusEnum("status").notNull().default("PENDING"),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_internal_referrals_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_internal_referrals_source_encounter_id",
      columns: [table.clinicId, table.sourceEncounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_internal_referrals_from_professional_id",
      columns: [table.clinicId, table.fromProfessionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    foreignKey({
      name: "fk_internal_referrals_target_specialty_id",
      columns: [table.clinicId, table.targetSpecialtyId],
      foreignColumns: [specialties.clinicId, specialties.id],
    }),
    foreignKey({
      name: "fk_internal_referrals_target_professional_id",
      columns: [table.clinicId, table.targetProfessionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    check(
      "chk_internal_referrals_suggested_days",
      sql`${table.suggestedDays} IS NULL OR ${table.suggestedDays} > 0`,
    ),
    index("idx_internal_referrals_status_created").on(table.status, table.createdAt),
    index("idx_internal_referrals_patient").on(table.patientId, table.createdAt),
    index("idx_internal_referrals_source_encounter").on(table.sourceEncounterId),
  ],
);

export const clinicalTemplates = pgTable(
  "clinical_templates",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    professionalId: uuid("professional_id").notNull(),
    category: clinicalTemplateCategoryEnum("category").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    /** Validated against `templateContentSchema` on write and on read (spec 03, D8). */
    content: jsonb("content").$type<unknown>().notNull(),
    /** `PERSONAL` (only the author sees it) or `CLINIC` (shared with the clinic's doctors). */
    scope: clinicalTemplateScopeEnum("scope").notNull().default("PERSONAL"),
    /** Shortcut of a `SOAP_SNIPPET` (`.ivas` + Tab), unique per author or per clinic. */
    trigger: varchar("trigger", { length: 24 }),
    /** On a `CLINIC` copy: the personal template it was shared from; one copy per source (review I6). */
    sharedFromTemplateId: uuid("shared_from_template_id"),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_clinical_templates_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }).onDelete("cascade"),
    index("idx_clinical_templates_prof_category").on(table.professionalId, table.category),
    index("idx_clinical_templates_clinic_scope_category").on(
      table.clinicId,
      table.scope,
      table.category,
    ),
    uniqueIndex("uq_clinical_templates_personal_trigger")
      .on(table.clinicId, table.professionalId, table.trigger)
      .where(sql`${table.scope} = 'PERSONAL' AND ${table.trigger} IS NOT NULL`),
    uniqueIndex("uq_clinical_templates_clinic_trigger")
      .on(table.clinicId, table.trigger)
      .where(sql`${table.scope} = 'CLINIC' AND ${table.trigger} IS NOT NULL`),
    uniqueIndex("uq_clinical_templates_shared_from")
      .on(table.clinicId, table.sharedFromTemplateId)
      .where(sql`${table.sharedFromTemplateId} IS NOT NULL`),
    check(
      "ck_clinical_templates_trigger_snippet_only",
      sql`${table.trigger} IS NULL OR ${table.category}::text = 'SOAP_SNIPPET'`,
    ),
    check(
      "ck_clinical_templates_psychology_personal",
      sql`${table.category}::text <> 'PSYCHOLOGY_SESSION' OR ${table.scope} = 'PERSONAL'`,
    ),
  ],
);

export const documentShareLinks = pgTable(
  "document_share_links",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    documentId: uuid("document_id").notNull(),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    accessCount: integer("access_count").notNull().default(0),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_document_share_links_document_id",
      columns: [table.clinicId, table.documentId],
      foreignColumns: [clinicalDocuments.clinicId, clinicalDocuments.id],
    }),
    check(
      "chk_document_share_links_counts",
      sql`${table.accessCount} >= 0 AND ${table.failedAttempts} >= 0`,
    ),
    index("idx_document_share_links_document").on(table.documentId),
    index("idx_document_share_links_expires_at").on(table.expiresAt),
  ],
);

export const tvDisplayDevices = pgTable(
  "tv_display_devices",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    pairingCode: varchar("pairing_code", { length: 12 }).unique(),
    deviceTokenHash: char("device_token_hash", { length: 64 }).notNull().unique(),
    label: varchar("label", { length: 120 }).notNull().default("TV Sala de Espera"),
    status: tvDeviceStatusEnum("status").notNull().default("PENDING"),
    pairingExpiresAt: timestamp("pairing_expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    pairedByUserId: uuid("paired_by_user_id").references(() => users.id),
    pairedAt: timestamp("paired_at", { withTimezone: true, mode: "date" }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_tv_display_devices_status_paired").on(table.status, table.pairedAt),
    index("idx_tv_display_devices_pairing_expires").on(table.pairingExpiresAt),
  ],
);

export const examOrders = pgTable(
  "exam_orders",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    encounterId: uuid("encounter_id"),
    sourceDocumentId: uuid("source_document_id"),
    requestedByProfessionalId: uuid("requested_by_professional_id").notNull(),
    examName: varchar("exam_name", { length: 200 }).notNull(),
    examCategory: varchar("exam_category", { length: 80 }),
    clinicalIndication: text("clinical_indication"),
    status: examOrderStatusEnum("status").notNull().default("PENDING"),
    resultSummary: text("result_summary"),
    resultClassification: examResultClassificationEnum("result_classification"),
    resultDate: date("result_date"),
    resultAttachmentId: uuid("result_attachment_id"),
    /** A result the patient brought without an order of the clinic ("Registrar resultado externo"). */
    externalRequest: boolean("external_request").notNull().default(false),
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id),
    reviewedByProfessionalId: uuid("reviewed_by_professional_id"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    // Parent of observations.exam_order_id (spec 04, D2).
    unique("uq_exam_orders_clinic_id_id").on(table.clinicId, table.id),
    // With the patient: a child row of another patient than its parent's is refused (review N2).
    unique("uq_exam_orders_clinic_id_id_patient").on(table.clinicId, table.id, table.patientId),
    foreignKey({
      name: "fk_exam_orders_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_exam_orders_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_exam_orders_source_document_id",
      columns: [table.clinicId, table.sourceDocumentId],
      foreignColumns: [clinicalDocuments.clinicId, clinicalDocuments.id],
    }),
    foreignKey({
      name: "fk_exam_orders_requested_by_professional_id",
      columns: [table.clinicId, table.requestedByProfessionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    foreignKey({
      name: "fk_exam_orders_result_attachment_id",
      columns: [table.clinicId, table.resultAttachmentId],
      foreignColumns: [attachments.clinicId, attachments.id],
    }),
    foreignKey({
      name: "fk_exam_orders_reviewed_by_professional_id",
      columns: [table.clinicId, table.reviewedByProfessionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    index("idx_exam_orders_patient_status_created").on(
      table.patientId,
      table.status,
      table.createdAt,
    ),
    index("idx_exam_orders_encounter").on(table.encounterId),
  ],
);

export const patientMedications = pgTable(
  "patient_medications",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    medicationName: varchar("medication_name", { length: 200 }).notNull(),
    dosage: varchar("dosage", { length: 120 }),
    frequency: varchar("frequency", { length: 120 }),
    route: varchar("route", { length: 80 }),
    isContinuous: boolean("is_continuous").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    startedAt: date("started_at"),
    stoppedAt: date("stopped_at"),
    notes: text("notes"),
    recordedByProfessionalId: uuid("recorded_by_professional_id").notNull(),
    /** Spec 03, D9: the prescription whose issuance created this row (null when recorded by hand). */
    sourceDocumentId: uuid("source_document_id"),
    /** The latest prescription that included this medication. */
    lastPrescribedDocumentId: uuid("last_prescribed_document_id"),
    lastPrescribedAt: timestamp("last_prescribed_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_patient_medications_patient_active").on(table.patientId, table.isActive),
    index("idx_patient_medications_source_document").on(table.sourceDocumentId),
    foreignKey({
      name: "fk_patient_medications_source_document_id",
      columns: [table.clinicId, table.sourceDocumentId],
      foreignColumns: [clinicalDocuments.clinicId, clinicalDocuments.id],
    }),
    foreignKey({
      name: "fk_patient_medications_last_prescribed_document_id",
      columns: [table.clinicId, table.lastPrescribedDocumentId],
      foreignColumns: [clinicalDocuments.clinicId, clinicalDocuments.id],
    }),
    foreignKey({
      name: "fk_patient_medications_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_patient_medications_recorded_by_professional_id",
      columns: [table.clinicId, table.recordedByProfessionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
  ],
);

export const servicePrices = pgTable(
  "service_prices",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    name: varchar("name", { length: 160 }).notNull(),
    specialtyId: uuid("specialty_id"),
    amountCents: integer("amount_cents").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_service_prices_specialty_id",
      columns: [table.clinicId, table.specialtyId],
      foreignColumns: [specialties.clinicId, specialties.id],
    }),
    check("chk_service_prices_amount_positive", sql`${table.amountCents} > 0`),
    uniqueIndex("uq_service_prices_clinic_name").on(table.clinicId, table.name),
    index("idx_service_prices_active_name").on(table.isActive, table.name),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    // Unique per clinic (uq_payments_clinic_receipt_number): each clinic numbers its own receipts.
    receiptNumber: varchar("receipt_number", { length: 32 }).notNull(),
    patientId: uuid("patient_id").notNull(),
    appointmentId: uuid("appointment_id"),
    encounterId: uuid("encounter_id"),
    serviceName: varchar("service_name", { length: 200 }).notNull(),
    amountCents: integer("amount_cents").notNull(),
    paymentMethod: paymentMethodEnum("payment_method").notNull(),
    status: paymentStatusEnum("status").notNull().default("PAID"),
    notes: text("notes"),
    receivedByUserId: uuid("received_by_user_id")
      .notNull()
      .references(() => users.id),
    paidAt: timestamp("paid_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true, mode: "date" }),
    cancellationReason: text("cancellation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    // The cashier's dialog key: a retry after a lost response replays this payment instead of
    // recording a second one (uq_payments_clinic_idempotency_key). Null on older rows.
    idempotencyKey: uuid("idempotency_key"),
  },
  (table) => [
    foreignKey({
      name: "fk_payments_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_payments_appointment_id",
      columns: [table.clinicId, table.appointmentId],
      foreignColumns: [appointments.clinicId, appointments.id],
    }),
    foreignKey({
      name: "fk_payments_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    check("chk_payments_amount_positive", sql`${table.amountCents} > 0`),
    uniqueIndex("uq_payments_clinic_receipt_number").on(table.clinicId, table.receiptNumber),
    uniqueIndex("uq_payments_clinic_idempotency_key").on(table.clinicId, table.idempotencyKey),
    // The daily cashier lists one clinic's payments by `paid_at` range (RLS adds the clinic).
    index("idx_payments_clinic_paid_at").on(table.clinicId, table.paidAt),
    index("idx_payments_patient").on(table.patientId),
  ],
);

export const scheduleBlocks = pgTable(
  "schedule_blocks",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    professionalId: uuid("professional_id"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    startTime: varchar("start_time", { length: 5 }),
    endTime: varchar("end_time", { length: 5 }),
    blockType: scheduleBlockTypeEnum("block_type").notNull().default("UNAVAILABLE"),
    reason: varchar("reason", { length: 200 }).notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_schedule_blocks_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    check("chk_schedule_blocks_date_range", sql`${table.endDate} >= ${table.startDate}`),
    index("idx_schedule_blocks_dates_prof").on(
      table.startDate,
      table.endDate,
      table.professionalId,
    ),
  ],
);

export const consentTerms = pgTable(
  "consent_terms",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    encounterId: uuid("encounter_id"),
    professionalId: uuid("professional_id").notNull(),
    templateKey: varchar("template_key", { length: 80 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    bodyText: text("body_text").notNull(),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    status: consentTermStatusEnum("status").notNull().default("PENDING"),
    signatureDataUrl: text("signature_data_url"),
    signerName: varchar("signer_name", { length: 160 }),
    signerCpf: varchar("signer_cpf", { length: 14 }),
    signerRole: consentSignerRoleEnum("signer_role"),
    /** `false` when the expected signer has no CPF on file, so the CPF could not be matched. */
    signerIdentityVerified: boolean("signer_identity_verified"),
    failedSignAttempts: integer("failed_sign_attempts").notNull().default(0),
    signerIp: inet("signer_ip"),
    contentHash: char("content_hash", { length: 64 }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    signedAt: timestamp("signed_at", { withTimezone: true, mode: "date" }),
    /** The blocked term this one replaces ("Gerar novo link"); the replaced term leaves the inbox. */
    reissuedFromId: uuid("reissued_from_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_consent_terms_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_consent_terms_reissued_from_id",
      columns: [table.clinicId, table.reissuedFromId],
      foreignColumns: [table.clinicId, table.id],
    }),
    foreignKey({
      name: "fk_consent_terms_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_consent_terms_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_consent_terms_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    index("idx_consent_terms_patient_created").on(table.patientId, table.createdAt),
    index("idx_consent_terms_encounter").on(table.encounterId),
    index("idx_consent_terms_reissued_from").on(table.reissuedFromId),
    check("chk_consent_terms_failed_sign_attempts", sql`${table.failedSignAttempts} >= 0`),
  ],
);

export type PatientOnboardingLink = typeof patientOnboardingLinks.$inferSelect;
export type NewPatientOnboardingLink = typeof patientOnboardingLinks.$inferInsert;
export type InternalReferral = typeof internalReferrals.$inferSelect;
export type NewInternalReferral = typeof internalReferrals.$inferInsert;
export type ClinicalTemplate = typeof clinicalTemplates.$inferSelect;
export type NewClinicalTemplate = typeof clinicalTemplates.$inferInsert;
export type DocumentShareLink = typeof documentShareLinks.$inferSelect;
export type NewDocumentShareLink = typeof documentShareLinks.$inferInsert;
export type TvDisplayDevice = typeof tvDisplayDevices.$inferSelect;
export type NewTvDisplayDevice = typeof tvDisplayDevices.$inferInsert;
export type ExamOrder = typeof examOrders.$inferSelect;
export type NewExamOrder = typeof examOrders.$inferInsert;
export type PatientMedication = typeof patientMedications.$inferSelect;
export type NewPatientMedication = typeof patientMedications.$inferInsert;
export type ServicePrice = typeof servicePrices.$inferSelect;
export type NewServicePrice = typeof servicePrices.$inferInsert;
export type Payment = typeof payments.$inferSelect;
export type NewPayment = typeof payments.$inferInsert;
export type ScheduleBlock = typeof scheduleBlocks.$inferSelect;
export type NewScheduleBlock = typeof scheduleBlocks.$inferInsert;
export type ConsentTerm = typeof consentTerms.$inferSelect;
export type NewConsentTerm = typeof consentTerms.$inferInsert;
