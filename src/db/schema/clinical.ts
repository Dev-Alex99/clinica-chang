import { sql } from "drizzle-orm";
import {
  bigint,
  char,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { cid10Codes } from "./catalogs";
import { professionals, specialties } from "./clinic";
import {
  attachmentCategoryEnum,
  clinicalDocumentTypeEnum,
  clinicalRecordStatusEnum,
  documentFileKindEnum,
} from "./enums";
import { patients } from "./patients";
import { encounters } from "./scheduling";
import { tenantColumn } from "./tenancy";

export const clinicalRecords = pgTable(
  "clinical_records",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    encounterId: uuid("encounter_id")
      .notNull()
      .unique(),
    patientId: uuid("patient_id")
      .notNull(),
    professionalId: uuid("professional_id")
      .notNull(),
    specialtyId: uuid("specialty_id")
      .notNull(),
    subjective: text("subjective"),
    objective: text("objective"),
    assessment: text("assessment"),
    plan: text("plan"),
    vitalSigns: jsonb("vital_signs").$type<Record<string, unknown> | null>(),
    primaryCid10Code: varchar("primary_cid10_code", { length: 10 }).references(
      () => cid10Codes.code,
    ),
    secondaryCid10Codes: varchar("secondary_cid10_codes", { length: 10 })
      .array()
      .notNull()
      .default(sql`'{}'::varchar[]`),
    ciap2Codes: varchar("ciap2_codes", { length: 10 })
      .array()
      .notNull()
      .default(sql`'{}'::varchar[]`),
    schemaVersion: varchar("schema_version", { length: 60 }).notNull(),
    specialtyPayload: jsonb("specialty_payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: clinicalRecordStatusEnum("status").notNull().default("DRAFT"),
    signedAt: timestamp("signed_at", { withTimezone: true, mode: "date" }),
    contentHash: char("content_hash", { length: 64 }),
    /** Editor instance that last saved the draft, so its own retries are not seen as conflicts. */
    lastEditorId: uuid("last_editor_id"),
    /** Copy-forward provenance (spec 03, D7), validated with `copyForwardProvenanceSchema`; frozen on signature. */
    copyForward: jsonb("copy_forward").$type<Record<string, unknown> | null>(),
    /**
     * The patient's history values the draft was prefilled with (spec 04, OD5; review I4), validated
     * with `historyBaseSchema`: signing writes a history value only when the doctor changed it from
     * this base. Outside the payload, so `content_hash` covers only what was signed.
     */
    historyBase: jsonb("history_base").$type<readonly Record<string, unknown>[] | null>(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_clinical_records_clinic_id_id").on(table.clinicId, table.id),
    // With the patient: a child row of another patient than its parent's is refused (review N2).
    unique("uq_clinical_records_clinic_id_id_patient").on(table.clinicId, table.id, table.patientId),
    foreignKey({
      name: "fk_clinical_records_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_clinical_records_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_clinical_records_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    foreignKey({
      name: "fk_clinical_records_specialty_id",
      columns: [table.clinicId, table.specialtyId],
      foreignColumns: [specialties.clinicId, specialties.id],
    }),
    check(
      "chk_clinical_records_sign_consistency",
      sql`(${table.status} = 'DRAFT' AND ${table.signedAt} IS NULL AND ${table.contentHash} IS NULL) OR (${table.status} = 'SIGNED' AND ${table.signedAt} IS NOT NULL AND ${table.contentHash} IS NOT NULL)`,
    ),
    index("idx_clinical_records_patient").on(table.patientId, table.createdAt),
    /** The professional's records of the last 12 months, for the "mais usados" CID-10 ranking (spec 04, D9). */
    index("idx_clinical_records_clinic_professional_created").on(
      table.clinicId,
      table.professionalId,
      table.createdAt,
    ),
    index("idx_clinical_records_payload_gin").using("gin", table.specialtyPayload),
  ],
);

export const clinicalRecordAddendums = pgTable(
  "clinical_record_addendums",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    clinicalRecordId: uuid("clinical_record_id")
      .notNull(),
    authorProfessionalId: uuid("author_professional_id")
      .notNull(),
    reason: varchar("reason", { length: 120 }).notNull(),
    content: text("content").notNull(),
    contentHash: char("content_hash", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_clinical_record_addendums_record").on(table.clinicalRecordId),
    foreignKey({
      name: "fk_clinical_record_addendums_clinical_record_id",
      columns: [table.clinicId, table.clinicalRecordId],
      foreignColumns: [clinicalRecords.clinicId, clinicalRecords.id],
    }),
    foreignKey({
      name: "fk_clinical_record_addendums_author_professional_id",
      columns: [table.clinicId, table.authorProfessionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
  ],
);

export const clinicalDocuments = pgTable(
  "clinical_documents",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    encounterId: uuid("encounter_id")
      .notNull(),
    patientId: uuid("patient_id")
      .notNull(),
    professionalId: uuid("professional_id")
      .notNull(),
    documentType: clinicalDocumentTypeEnum("document_type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    verificationCode: varchar("verification_code", { length: 24 }).notNull().unique(),
    pdfSha256: char("pdf_sha256", { length: 64 }),
    issuedAt: timestamp("issued_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    revocationReason: text("revocation_reason"),
  },
  (table) => [
    unique("uq_clinical_documents_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_clinical_documents_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_clinical_documents_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_clinical_documents_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    index("idx_clinical_documents_patient").on(table.patientId, table.issuedAt),
    index("idx_clinical_documents_encounter").on(table.encounterId),
  ],
);

/**
 * Append-only files of an issued document (trigger + `REVOKE UPDATE, DELETE`).
 * `ISSUED_PDF` holds the bytes hashed into `clinical_documents.pdf_sha256`.
 */
export const clinicalDocumentFiles = pgTable(
  "clinical_document_files",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    documentId: uuid("document_id")
      .notNull(),
    kind: documentFileKindEnum("kind").notNull(),
    storageBucket: varchar("storage_bucket", { length: 100 }).notNull(),
    storageKey: text("storage_key").notNull().unique(),
    sha256: char("sha256", { length: 64 }).notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_clinical_document_files_document_id",
      columns: [table.clinicId, table.documentId],
      foreignColumns: [clinicalDocuments.clinicId, clinicalDocuments.id],
    }),
    unique("uq_clinical_document_files_document_kind").on(table.documentId, table.kind),
    check("chk_clinical_document_files_size_positive", sql`${table.byteSize} > 0`),
  ],
);

export const attachments = pgTable(
  "attachments",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id")
      .notNull(),
    encounterId: uuid("encounter_id"),
    clinicalRecordId: uuid("clinical_record_id"),
    category: attachmentCategoryEnum("category").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: varchar("mime_type", { length: 100 }).notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    storageBucket: varchar("storage_bucket", { length: 100 }).notNull(),
    storageKey: text("storage_key").notNull().unique(),
    sha256Checksum: char("sha256_checksum", { length: 64 }).notNull(),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_attachments_clinic_id_id").on(table.clinicId, table.id),
    // With the patient: a child row of another patient than its parent's is refused (review N2).
    unique("uq_attachments_clinic_id_id_patient").on(table.clinicId, table.id, table.patientId),
    foreignKey({
      name: "fk_attachments_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_attachments_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_attachments_clinical_record_id",
      columns: [table.clinicId, table.clinicalRecordId],
      foreignColumns: [clinicalRecords.clinicId, clinicalRecords.id],
    }),
    check("chk_attachments_size_positive", sql`${table.sizeBytes} > 0`),
    index("idx_attachments_patient").on(table.patientId, table.createdAt),
    index("idx_attachments_encounter").on(table.encounterId),
  ],
);

export type ClinicalRecord = typeof clinicalRecords.$inferSelect;
export type NewClinicalRecord = typeof clinicalRecords.$inferInsert;
export type ClinicalRecordAddendum = typeof clinicalRecordAddendums.$inferSelect;
export type ClinicalDocument = typeof clinicalDocuments.$inferSelect;
export type ClinicalDocumentFile = typeof clinicalDocumentFiles.$inferSelect;
export type Attachment = typeof attachments.$inferSelect;
