import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  pgTable,
  smallint,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { attachments, clinicalRecords } from "./clinical";
import { patients } from "./patients";
import { tenantColumn } from "./tenancy";

/**
 * The images of a clinical record's report (spec 04, D8): an uploaded attachment, its place in the
 * report's order, its caption and whether the report PDF embeds it. The signature of the record
 * freezes them (trigger `trg_clinical_record_images_signed`); they are never deleted. An image
 * removed from a draft (review N4) keeps its row with `removed_at`, so its file, which attachments
 * never lose, is not listed again as an earlier image.
 */
export const clinicalRecordImages = pgTable(
  "clinical_record_images",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    clinicalRecordId: uuid("clinical_record_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    attachmentId: uuid("attachment_id").notNull(),
    /**
     * 1-based place in the report; unique per record among the images not removed (its unique index
     * also serves the record's reads). A removed image keeps the place it had.
     */
    position: smallint("position").notNull(),
    caption: varchar("caption", { length: 300 }),
    includeInReport: boolean("include_in_report").notNull().default(false),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id),
    removedAt: timestamp("removed_at", { withTimezone: true, mode: "date" }),
    removedByUserId: uuid("removed_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_clinical_record_images_clinic_id_id").on(table.clinicId, table.id),
    unique("uq_clinical_record_images_attachment").on(table.clinicId, table.attachmentId),
    uniqueIndex("uq_clinical_record_images_position")
      .on(table.clinicId, table.clinicalRecordId, table.position)
      .where(sql`${table.removedAt} IS NULL`),
    // With the patient, as the record and the file (review N2).
    foreignKey({
      name: "fk_clinical_record_images_clinical_record_id",
      columns: [table.clinicId, table.clinicalRecordId, table.patientId],
      foreignColumns: [clinicalRecords.clinicId, clinicalRecords.id, clinicalRecords.patientId],
    }),
    foreignKey({
      name: "fk_clinical_record_images_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_clinical_record_images_attachment_id",
      columns: [table.clinicId, table.attachmentId, table.patientId],
      foreignColumns: [attachments.clinicId, attachments.id, attachments.patientId],
    }),
    check("chk_clinical_record_images_position", sql`${table.position} >= 1`),
    check(
      "chk_clinical_record_images_removed",
      sql`(${table.removedAt} IS NULL) = (${table.removedByUserId} IS NULL)`,
    ),
    check(
      "chk_clinical_record_images_caption",
      sql`${table.caption} IS NULL OR char_length(btrim(${table.caption})) > 0`,
    ),
  ],
);

export type ClinicalRecordImage = typeof clinicalRecordImages.$inferSelect;
