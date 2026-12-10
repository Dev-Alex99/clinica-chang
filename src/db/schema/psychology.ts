import { sql } from "drizzle-orm";
import {
  char,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { professionals } from "./clinic";
import { bytea } from "./custom-types";
import { clinicalRecordStatusEnum } from "./enums";
import { patients } from "./patients";
import { encounters } from "./scheduling";
import { tenantColumn } from "./tenancy";

/**
 * Physically segregated table for CRP-only psychological session notes (Res. CFP nº 001/2009).
 * Never join or query this table from general medical repositories or ADMIN/SECRETARY endpoints.
 */
export const psychologyRecords = pgTable(
  "psychology_records",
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
    psychologistId: uuid("psychologist_id")
      .notNull(),
    sessionNumber: integer("session_number"),
    encryptedPayload: bytea("encrypted_payload").notNull(),
    encryptionIv: bytea("encryption_iv").notNull(),
    encryptionAuthTag: bytea("encryption_auth_tag").notNull(),
    encryptionKeyId: varchar("encryption_key_id", { length: 100 }).notNull(),
    multidisciplinarySummary: text("multidisciplinary_summary"),
    status: clinicalRecordStatusEnum("status").notNull().default("DRAFT"),
    signedAt: timestamp("signed_at", { withTimezone: true, mode: "date" }),
    contentHash: char("content_hash", { length: 64 }),
    /** Editor instance that last saved the draft, so its own retries are not seen as conflicts. */
    lastEditorId: uuid("last_editor_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_psychology_records_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_psychology_records_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_psychology_records_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_psychology_records_psychologist_id",
      columns: [table.clinicId, table.psychologistId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    check(
      "chk_psychology_records_sign_consistency",
      sql`(${table.status} = 'DRAFT' AND ${table.signedAt} IS NULL AND ${table.contentHash} IS NULL) OR (${table.status} = 'SIGNED' AND ${table.signedAt} IS NOT NULL AND ${table.contentHash} IS NOT NULL)`,
    ),
    index("idx_psychology_records_patient").on(table.patientId, table.createdAt),
    index("idx_psychology_records_psychologist").on(table.psychologistId, table.createdAt),
  ],
);

export const psychologyRecordAddendums = pgTable(
  "psychology_record_addendums",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    psychologyRecordId: uuid("psychology_record_id")
      .notNull(),
    psychologistId: uuid("psychologist_id")
      .notNull(),
    encryptedContent: bytea("encrypted_content").notNull(),
    encryptionIv: bytea("encryption_iv").notNull(),
    encryptionAuthTag: bytea("encryption_auth_tag").notNull(),
    encryptionKeyId: varchar("encryption_key_id", { length: 100 }).notNull(),
    contentHash: char("content_hash", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_psychology_record_addendums_record").on(table.psychologyRecordId),
    foreignKey({
      name: "fk_psychology_record_addendums_psychology_record_id",
      columns: [table.clinicId, table.psychologyRecordId],
      foreignColumns: [psychologyRecords.clinicId, psychologyRecords.id],
    }),
    foreignKey({
      name: "fk_psychology_record_addendums_psychologist_id",
      columns: [table.clinicId, table.psychologistId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
  ],
);

export type PsychologyRecord = typeof psychologyRecords.$inferSelect;
export type NewPsychologyRecord = typeof psychologyRecords.$inferInsert;
export type PsychologyRecordAddendum = typeof psychologyRecordAddendums.$inferSelect;
