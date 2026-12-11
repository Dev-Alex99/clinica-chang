import { sql } from "drizzle-orm";
import { check, foreignKey, index, numeric, pgEnum, pgTable, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import {
  VITAL_SIGN_CODES,
  VITAL_SIGN_DEFINITIONS,
  VITAL_SIGN_SOURCES,
} from "../../lib/clinical/vital-sign-codes";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { clinicalRecords } from "./clinical";
import { patients } from "./patients";
import { encounters } from "./scheduling";
import { tenantColumn } from "./tenancy";
import { encounterTriages } from "./triage";

export const vitalSignCodeEnum = pgEnum("vital_sign_code", VITAL_SIGN_CODES);
export const vitalSignSourceEnum = pgEnum("vital_sign_source", VITAL_SIGN_SOURCES);

/** `code = 'X' AND value BETWEEN min AND max` for every code, from the same map as the Zod schema. */
const VALUE_RANGE_CHECK = sql.raw(
  VITAL_SIGN_CODES.map((code) => {
    const { min, max } = VITAL_SIGN_DEFINITIONS[code];
    return `("code" = '${code}' AND "value" BETWEEN ${min} AND ${max})`;
  }).join(" OR "),
);

/**
 * One measured vital sign per row (spec 03, D2), coded to LOINC with its UCUM unit. Append-only: a
 * correction is a new row whose `supersedes_id` names the row it replaces. Spec 04 generalizes it
 * into `observations` with metadata-only changes.
 */
export const vitalSignMeasurements = pgTable(
  "vital_sign_measurements",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    encounterId: uuid("encounter_id").notNull(),
    /** The reception triage that measured it (`source = TRIAGE`); exactly one of this and `clinical_record_id`. */
    triageId: uuid("triage_id"),
    /** The prontuário whose signature wrote it (`source = CONSULTATION`). */
    clinicalRecordId: uuid("clinical_record_id"),
    code: vitalSignCodeEnum("code").notNull(),
    /**
     * `NULL` only in a retraction: a row that supersedes a value removed from the triage form, so the
     * code has no current value there (append-only, auditable).
     */
    value: numeric("value", { precision: 7, scale: 2, mode: "number" }),
    unit: varchar("unit", { length: 20 }).notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true, mode: "date" }).notNull(),
    source: vitalSignSourceEnum("source").notNull(),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    supersedesId: uuid("supersedes_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_vital_sign_measurements_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_vital_sign_measurements_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_vital_sign_measurements_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_vital_sign_measurements_clinical_record_id",
      columns: [table.clinicId, table.clinicalRecordId],
      foreignColumns: [clinicalRecords.clinicId, clinicalRecords.id],
    }),
    foreignKey({
      name: "fk_vital_sign_measurements_triage_id",
      columns: [table.clinicId, table.triageId],
      foreignColumns: [encounterTriages.clinicId, encounterTriages.id],
    }),
    foreignKey({
      name: "fk_vital_sign_measurements_supersedes_id",
      columns: [table.clinicId, table.supersedesId],
      foreignColumns: [table.clinicId, table.id],
    }),
    check("chk_vital_sign_measurements_value_range", VALUE_RANGE_CHECK),
    check(
      "chk_vital_sign_measurements_retraction",
      sql`${table.value} IS NOT NULL OR ${table.supersedesId} IS NOT NULL`,
    ),
    check(
      "chk_vital_sign_measurements_one_origin",
      sql`num_nonnulls(${table.triageId}, ${table.clinicalRecordId}) = 1`,
    ),
    index("idx_vital_sign_measurements_patient_code").on(table.patientId, table.code, table.measuredAt),
    index("idx_vital_sign_measurements_clinical_record").on(table.clinicalRecordId),
    index("idx_vital_sign_measurements_triage").on(table.clinicId, table.triageId),
  ],
);

export type VitalSignMeasurement = typeof vitalSignMeasurements.$inferSelect;
