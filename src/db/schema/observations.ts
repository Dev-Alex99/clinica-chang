import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  EFFECTIVE_DATE_PRECISIONS,
  OBSERVATION_CATEGORIES,
  OBSERVATION_INTERPRETATIONS,
  OBSERVATION_SOURCES,
  OBSERVATION_VALUE_TYPES,
} from "../../lib/clinical/observation-codes";
import type { ObservationCodeAnswer } from "../../lib/clinical/observation-codes";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { clinicalRecords } from "./clinical";
import { biologicalSexEnum } from "./enums";
import { patients } from "./patients";
import { encounters } from "./scheduling";
import { tenantColumn } from "./tenancy";
import { encounterTriages } from "./triage";
import { examOrders } from "./workflow";

export const observationCategoryEnum = pgEnum("observation_category", OBSERVATION_CATEGORIES);
export const observationValueTypeEnum = pgEnum("observation_value_type", OBSERVATION_VALUE_TYPES);
export const observationSourceEnum = pgEnum("observation_source", OBSERVATION_SOURCES);
export const observationInterpretationEnum = pgEnum(
  "observation_interpretation",
  OBSERVATION_INTERPRETATIONS,
);
export const effectiveDatePrecisionEnum = pgEnum(
  "effective_date_precision",
  EFFECTIVE_DATE_PRECISIONS,
);

/**
 * Global catalog of observation codes (spec 04, D2): curated by the platform, loaded by the
 * deploy bootstrap, read-only for the app role. A code is deactivated, never deleted.
 */
export const observationCodes = pgTable(
  "observation_codes",
  {
    code: varchar("code", { length: 40 }).primaryKey(),
    loinc: varchar("loinc", { length: 20 }),
    displayPt: varchar("display_pt", { length: 200 }).notNull(),
    category: observationCategoryEnum("category").notNull(),
    valueType: observationValueTypeEnum("value_type").notNull(),
    ucum: varchar("ucum", { length: 20 }),
    decimals: smallint("decimals"),
    /** Physically possible range, not the reference range; the insert trigger enforces it. */
    minPlausible: numeric("min_plausible", { precision: 7, scale: 2, mode: "number" }),
    maxPlausible: numeric("max_plausible", { precision: 7, scale: 2, mode: "number" }),
    /** `CODED` only: the closed list of answers with their pt-BR label. */
    answers: jsonb("answers").$type<readonly ObservationCodeAnswer[]>(),
    /** Pending clinical validation (spec 04, Further Notes). */
    defaultReferenceLow: numeric("default_reference_low", {
      precision: 7,
      scale: 2,
      mode: "number",
    }),
    defaultReferenceHigh: numeric("default_reference_high", {
      precision: 7,
      scale: 2,
      mode: "number",
    }),
    defaultReferenceText: varchar("default_reference_text", { length: 200 }),
    isActive: boolean("is_active").notNull().default(true),
  },
  (table) => [
    check(
      "chk_observation_codes_quantity_unit",
      sql`${table.valueType} <> 'QUANTITY' OR ${table.ucum} IS NOT NULL`,
    ),
    check(
      "chk_observation_codes_coded_answers",
      sql`(${table.valueType} = 'CODED') = (${table.answers} IS NOT NULL AND jsonb_typeof(${table.answers}) = 'array')`,
    ),
    check(
      "chk_observation_codes_plausible_range",
      sql`${table.minPlausible} IS NULL OR ${table.maxPlausible} IS NULL OR ${table.minPlausible} <= ${table.maxPlausible}`,
    ),
  ],
);

/** Default reference ranges of a code by sex and age band, when one range does not fit all. */
export const observationCodeReferenceRanges = pgTable(
  "observation_code_reference_ranges",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    code: varchar("code", { length: 40 })
      .notNull()
      .references(() => observationCodes.code),
    /** `NULL` applies to both sexes. */
    biologicalSex: biologicalSexEnum("biological_sex"),
    /** Inclusive lower and exclusive upper age bound, in days; `NULL` is unbounded. */
    ageFromDays: integer("age_from_days"),
    ageToDays: integer("age_to_days"),
    referenceLow: numeric("reference_low", { precision: 7, scale: 2, mode: "number" }),
    referenceHigh: numeric("reference_high", { precision: 7, scale: 2, mode: "number" }),
    referenceText: varchar("reference_text", { length: 200 }),
  },
  (table) => [
    check(
      "chk_observation_code_reference_ranges_age",
      sql`${table.ageFromDays} IS NULL OR ${table.ageToDays} IS NULL OR ${table.ageFromDays} < ${table.ageToDays}`,
    ),
    index("idx_observation_code_reference_ranges_code").on(table.code),
  ],
);

/**
 * Global panels of lab analytes reported together (spec 04, D4; OD10): hemograma, perfil lipídico,
 * EAS… Curated by the platform, loaded by the deploy bootstrap, read-only for the app role.
 */
export const observationPanels = pgTable("observation_panels", {
  code: varchar("code", { length: 40 }).primaryKey(),
  displayPt: varchar("display_pt", { length: 200 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
});

/** The analytes of a panel, in the order the lab report lists them. */
export const observationPanelMembers = pgTable(
  "observation_panel_members",
  {
    panelCode: varchar("panel_code", { length: 40 })
      .notNull()
      .references(() => observationPanels.code),
    observationCode: varchar("observation_code", { length: 40 })
      .notNull()
      .references(() => observationCodes.code),
    position: smallint("position").notNull(),
  },
  (table) => [
    primaryKey({
      name: "observation_panel_members_pkey",
      columns: [table.panelCode, table.observationCode],
    }),
  ],
);

/**
 * One coded clinical value per row (spec 04, D2; ADR 0002 widened by ADR 0004): vital signs since
 * spec 03, and lab analytes, form measurements and history as later tickets write them. Append-only:
 * a correction is a new row whose `supersedes_id` names the row it replaces. An insert trigger checks
 * the value against its code's type, plausible range and active flag.
 */
export const observations = pgTable(
  "observations",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    /** `NULL` only for a lab value of an exam order that has no encounter (an external result). */
    encounterId: uuid("encounter_id"),
    /** Exactly one of `triage_id`, `clinical_record_id` and `exam_order_id` names the origin. */
    triageId: uuid("triage_id"),
    clinicalRecordId: uuid("clinical_record_id"),
    examOrderId: uuid("exam_order_id"),
    code: varchar("code", { length: 40 })
      .notNull()
      .references(() => observationCodes.code),
    /**
     * Exactly one of `value`, `value_text`, `value_code` and `value_date`, by the code's value type;
     * all `NULL` only in a retraction (a row that supersedes a value removed from the triage form).
     */
    value: numeric("value", { precision: 7, scale: 2, mode: "number" }),
    valueText: text("value_text"),
    valueCode: varchar("value_code", { length: 40 }),
    valueDate: date("value_date"),
    unit: varchar("unit", { length: 20 }).notNull(),
    /** Snapshot of the range the value was read against (the lab's, when given); never recomputed. */
    referenceLow: numeric("reference_low", { precision: 7, scale: 2, mode: "number" }),
    referenceHigh: numeric("reference_high", { precision: 7, scale: 2, mode: "number" }),
    referenceText: varchar("reference_text", { length: 200 }),
    interpretation: observationInterpretationEnum("interpretation"),
    /** The allergen of a prick test, the region of an ultrasound measurement, a side. */
    qualifier: varchar("qualifier", { length: 120 }),
    measuredAt: timestamp("measured_at", { withTimezone: true, mode: "date" }).notNull(),
    effectiveDatePrecision: effectiveDatePrecisionEnum("effective_date_precision")
      .notNull()
      .default("INSTANT"),
    source: observationSourceEnum("source").notNull(),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    supersedesId: uuid("supersedes_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_observations_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_observations_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_observations_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_observations_clinical_record_id",
      columns: [table.clinicId, table.clinicalRecordId],
      foreignColumns: [clinicalRecords.clinicId, clinicalRecords.id],
    }),
    foreignKey({
      name: "fk_observations_triage_id",
      columns: [table.clinicId, table.triageId],
      foreignColumns: [encounterTriages.clinicId, encounterTriages.id],
    }),
    foreignKey({
      name: "fk_observations_exam_order_id",
      columns: [table.clinicId, table.examOrderId, table.patientId],
      foreignColumns: [examOrders.clinicId, examOrders.id, examOrders.patientId],
    }),
    foreignKey({
      name: "fk_observations_supersedes_id",
      columns: [table.clinicId, table.supersedesId],
      foreignColumns: [table.clinicId, table.id],
    }),
    check(
      "chk_observations_value",
      sql`num_nonnulls(${table.value}, ${table.valueText}, ${table.valueCode}, ${table.valueDate}) = 1 OR (num_nonnulls(${table.value}, ${table.valueText}, ${table.valueCode}, ${table.valueDate}) = 0 AND ${table.supersedesId} IS NOT NULL)`,
    ),
    check(
      "chk_observations_one_origin",
      sql`num_nonnulls(${table.triageId}, ${table.clinicalRecordId}, ${table.examOrderId}) = 1`,
    ),
    check(
      "chk_observations_encounter",
      sql`${table.encounterId} IS NOT NULL OR ${table.examOrderId} IS NOT NULL`,
    ),
    index("idx_observations_patient_code_measured").on(
      table.clinicId,
      table.patientId,
      table.code,
      table.measuredAt.desc(),
    ),
    index("idx_observations_clinical_record").on(table.clinicalRecordId),
    index("idx_observations_triage").on(table.clinicId, table.triageId),
    index("idx_observations_exam_order").on(table.clinicId, table.examOrderId),
    // "Not superseded" probes it per row instead of scanning the clinic's observations. Unique: a
    // row has at most one correction or retraction (review N1).
    uniqueIndex("uq_observations_supersedes")
      .on(table.clinicId, table.supersedesId)
      .where(sql`${table.supersedesId} IS NOT NULL`),
  ],
);

export type ObservationCodeRow = typeof observationCodes.$inferSelect;
export type Observation = typeof observations.$inferSelect;
