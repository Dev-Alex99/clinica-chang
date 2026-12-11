import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  IMMUNOTHERAPY_ARMS,
  IMMUNOTHERAPY_COURSE_STATUSES,
  IMMUNOTHERAPY_PHASES,
  IMMUNOTHERAPY_REACTION_GRADES,
  IMMUNOTHERAPY_REACTION_ONSETS,
  MAX_INTERVAL_DAYS,
} from "../../lib/immunotherapy/immunotherapy-vocabulary";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { professionals } from "./clinic";
import { patients } from "./patients";
import { encounters } from "./scheduling";
import { tenantColumn } from "./tenancy";

export const immunotherapyCourseStatusEnum = pgEnum(
  "immunotherapy_course_status",
  IMMUNOTHERAPY_COURSE_STATUSES,
);
export const immunotherapyPhaseEnum = pgEnum("immunotherapy_phase", IMMUNOTHERAPY_PHASES);
export const immunotherapyArmEnum = pgEnum("immunotherapy_arm", IMMUNOTHERAPY_ARMS);
export const immunotherapyReactionGradeEnum = pgEnum(
  "immunotherapy_reaction_grade",
  IMMUNOTHERAPY_REACTION_GRADES,
);
export const immunotherapyReactionOnsetEnum = pgEnum(
  "immunotherapy_reaction_onset",
  IMMUNOTHERAPY_REACTION_ONSETS,
);

/**
 * A patient's allergen immunotherapy (spec 04, D7): the extract and its current phase, schedule
 * and status. The doctor edits it (`IMMUNOTHERAPY_COURSE_UPDATED`) until it is COMPLETED or
 * STOPPED; each dose snapshots the lot, concentration and phase it was applied with.
 */
export const immunotherapyCourses = pgTable(
  "immunotherapy_courses",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    allergens: varchar("allergens", { length: 300 }).notNull(),
    manufacturer: varchar("manufacturer", { length: 120 }).notNull(),
    lotNumber: varchar("lot_number", { length: 60 }).notNull(),
    concentration: varchar("concentration", { length: 60 }).notNull(),
    phase: immunotherapyPhaseEnum("phase").notNull(),
    /** The doctor's description of the dose progression ("esquema"). */
    scheduleDescription: varchar("schedule_description", { length: 300 }),
    intervalDays: smallint("interval_days").notNull(),
    status: immunotherapyCourseStatusEnum("status").notNull().default("ACTIVE"),
    startedByUserId: uuid("started_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_immunotherapy_courses_clinic_id_id").on(table.clinicId, table.id),
    // With the patient: a child row of another patient than its parent's is refused (review N2).
    unique("uq_immunotherapy_courses_clinic_id_id_patient").on(
      table.clinicId,
      table.id,
      table.patientId,
    ),
    foreignKey({
      name: "fk_immunotherapy_courses_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    index("idx_immunotherapy_courses_patient").on(table.clinicId, table.patientId),
    check(
      "chk_immunotherapy_courses_interval_days",
      sql`${table.intervalDays} BETWEEN 1 AND ${sql.raw(String(MAX_INTERVAL_DAYS))}`,
    ),
    check("chk_immunotherapy_courses_allergens", sql`char_length(btrim(${table.allergens})) > 0`),
  ],
);

/**
 * One application, append-only (spec 04, D7): numbered within its course, recorded in an encounter
 * of the patient by the doctor who applied it (OD8, no nursing role). `observation_ends_at` is the
 * server's clock for the observation the doctor's home shows.
 */
export const immunotherapyDoses = pgTable(
  "immunotherapy_doses",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    courseId: uuid("course_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    encounterId: uuid("encounter_id").notNull(),
    doseNumber: integer("dose_number").notNull(),
    administeredAt: timestamp("administered_at", { withTimezone: true, mode: "date" }).notNull(),
    doseMl: numeric("dose_ml", { precision: 4, scale: 2, mode: "number" }).notNull(),
    arm: immunotherapyArmEnum("arm").notNull(),
    lotNumber: varchar("lot_number", { length: 60 }).notNull(),
    concentration: varchar("concentration", { length: 60 }).notNull(),
    phase: immunotherapyPhaseEnum("phase").notNull(),
    administeredByProfessionalId: uuid("administered_by_professional_id").notNull(),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    observationEndsAt: timestamp("observation_ends_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_immunotherapy_doses_clinic_id_id").on(table.clinicId, table.id),
    // With the patient: a child row of another patient than its parent's is refused (review N2).
    unique("uq_immunotherapy_doses_clinic_id_id_patient").on(
      table.clinicId,
      table.id,
      table.patientId,
    ),
    unique("uq_immunotherapy_doses_course_number").on(
      table.clinicId,
      table.courseId,
      table.doseNumber,
    ),
    foreignKey({
      name: "fk_immunotherapy_doses_course_id",
      columns: [table.clinicId, table.courseId, table.patientId],
      foreignColumns: [
        immunotherapyCourses.clinicId,
        immunotherapyCourses.id,
        immunotherapyCourses.patientId,
      ],
    }),
    foreignKey({
      name: "fk_immunotherapy_doses_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_immunotherapy_doses_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_immunotherapy_doses_administered_by",
      columns: [table.clinicId, table.administeredByProfessionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    index("idx_immunotherapy_doses_professional_observation").on(
      table.clinicId,
      table.administeredByProfessionalId,
      table.observationEndsAt,
    ),
    check("chk_immunotherapy_doses_number", sql`${table.doseNumber} >= 1`),
    check("chk_immunotherapy_doses_ml", sql`${table.doseMl} > 0 AND ${table.doseMl} <= 5`),
    check(
      "chk_immunotherapy_doses_observation",
      sql`${table.observationEndsAt} >= ${table.administeredAt}`,
    ),
  ],
);

/**
 * The reaction to a dose, an event row (spec 04, D7): never an UPDATE of the dose. One `IMMEDIATE`
 * per dose and at most one `LATE` after it, never `NONE` (ticket 21, A11); `NONE` carries no
 * detail, `LOCAL` and `SYSTEMIC` require it.
 */
export const immunotherapyDoseReactions = pgTable(
  "immunotherapy_dose_reactions",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    doseId: uuid("dose_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    onset: immunotherapyReactionOnsetEnum("onset").notNull().default("IMMEDIATE"),
    grade: immunotherapyReactionGradeEnum("grade").notNull(),
    detail: text("detail"),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_immunotherapy_dose_reactions_clinic_id_id").on(table.clinicId, table.id),
    unique("uq_immunotherapy_dose_reactions_dose_onset").on(
      table.clinicId,
      table.doseId,
      table.onset,
    ),
    foreignKey({
      name: "fk_immunotherapy_dose_reactions_dose_id",
      columns: [table.clinicId, table.doseId, table.patientId],
      foreignColumns: [
        immunotherapyDoses.clinicId,
        immunotherapyDoses.id,
        immunotherapyDoses.patientId,
      ],
    }),
    foreignKey({
      name: "fk_immunotherapy_dose_reactions_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    check(
      "chk_immunotherapy_dose_reactions_detail",
      sql`(${table.grade} = 'NONE' AND ${table.detail} IS NULL) OR (${table.grade} <> 'NONE' AND char_length(btrim(${table.detail})) > 0)`,
    ),
    check(
      "chk_immunotherapy_dose_reactions_late_grade",
      sql`${table.onset} = 'IMMEDIATE' OR ${table.grade} <> 'NONE'`,
    ),
  ],
);

export type ImmunotherapyCourse = typeof immunotherapyCourses.$inferSelect;
export type ImmunotherapyDose = typeof immunotherapyDoses.$inferSelect;
export type ImmunotherapyDoseReaction = typeof immunotherapyDoseReactions.$inferSelect;
