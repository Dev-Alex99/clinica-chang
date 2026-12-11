import { sql } from "drizzle-orm";
import { check, foreignKey, pgTable, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { patients } from "./patients";
import { encounters } from "./scheduling";
import { tenantColumn } from "./tenancy";

/** Longest chief complaint reception may write (spec 03, D3). */
export const TRIAGE_CHIEF_COMPLAINT_MAX_LENGTH = 500;

/**
 * Reception pre-triage of an encounter (spec 03, D3): one per encounter, editable while the patient
 * waits. `transitionEncounter` sets `locked_at` when the consultation starts; from then on a
 * trigger refuses every UPDATE. Its vital signs live in `observations` (`source =
 * TRIAGE`), so a correction is a new measurement, never an edit.
 */
export const encounterTriages = pgTable(
  "encounter_triages",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    encounterId: uuid("encounter_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    chiefComplaint: varchar("chief_complaint", {
      length: TRIAGE_CHIEF_COMPLAINT_MAX_LENGTH,
    }).notNull(),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    unique("uq_encounter_triages_clinic_id_id").on(table.clinicId, table.id),
    unique("uq_encounter_triages_encounter").on(table.clinicId, table.encounterId),
    foreignKey({
      name: "fk_encounter_triages_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
    foreignKey({
      name: "fk_encounter_triages_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    check(
      "chk_encounter_triages_chief_complaint_length",
      sql`char_length(btrim(${table.chiefComplaint})) BETWEEN 1 AND ${sql.raw(String(TRIAGE_CHIEF_COMPLAINT_MAX_LENGTH))}`,
    ),
  ],
);

export type EncounterTriage = typeof encounterTriages.$inferSelect;
