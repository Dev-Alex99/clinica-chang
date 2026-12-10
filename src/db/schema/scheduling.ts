import { sql } from "drizzle-orm";
import {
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
import { users } from "./auth";
import { professionals, rooms, specialties } from "./clinic";
import {
  appointmentStatusEnum,
  appointmentTypeEnum,
  encounterPriorityEnum,
  encounterStatusEnum,
} from "./enums";
import { patients } from "./patients";
import { tenantColumn } from "./tenancy";

export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id")
      .notNull(),
    professionalId: uuid("professional_id")
      .notNull(),
    specialtyId: uuid("specialty_id")
      .notNull(),
    roomId: uuid("room_id"),
    scheduledStart: timestamp("scheduled_start", { withTimezone: true, mode: "date" }).notNull(),
    scheduledEnd: timestamp("scheduled_end", { withTimezone: true, mode: "date" }).notNull(),
    appointmentType: appointmentTypeEnum("appointment_type").notNull().default("FIRST_VISIT"),
    status: appointmentStatusEnum("status").notNull().default("SCHEDULED"),
    notesReception: text("notes_reception"),
    cancellationReason: text("cancellation_reason"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_appointments_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_appointments_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_appointments_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    foreignKey({
      name: "fk_appointments_specialty_id",
      columns: [table.clinicId, table.specialtyId],
      foreignColumns: [specialties.clinicId, specialties.id],
    }),
    foreignKey({
      name: "fk_appointments_room_id",
      columns: [table.clinicId, table.roomId],
      foreignColumns: [rooms.clinicId, rooms.id],
    }),
    check("chk_appointments_time_range", sql`${table.scheduledEnd} > ${table.scheduledStart}`),
    index("idx_appointments_prof_range")
      .on(table.professionalId, table.scheduledStart, table.scheduledEnd)
      .where(sql`${table.status} NOT IN ('CANCELLED', 'NO_SHOW')`),
    index("idx_appointments_clinic_date_status").on(
      table.clinicId,
      table.scheduledStart,
      table.status,
    ),
  ],
);

export const encounters = pgTable(
  "encounters",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    appointmentId: uuid("appointment_id")
      .unique(),
    patientId: uuid("patient_id")
      .notNull(),
    professionalId: uuid("professional_id")
      .notNull(),
    specialtyId: uuid("specialty_id")
      .notNull(),
    roomId: uuid("room_id")
      .notNull(),
    queueNumber: varchar("queue_number", { length: 16 }).notNull(),
    priorityLevel: encounterPriorityEnum("priority_level").notNull().default("NORMAL"),
    status: encounterStatusEnum("status").notNull().default("WAITING"),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    calledAt: timestamp("called_at", { withTimezone: true, mode: "date" }),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "date" }),
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
    checkedInBy: uuid("checked_in_by")
      .notNull()
      .references(() => users.id),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_encounters_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_encounters_appointment_id",
      columns: [table.clinicId, table.appointmentId],
      foreignColumns: [appointments.clinicId, appointments.id],
    }),
    foreignKey({
      name: "fk_encounters_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_encounters_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    foreignKey({
      name: "fk_encounters_specialty_id",
      columns: [table.clinicId, table.specialtyId],
      foreignColumns: [specialties.clinicId, specialties.id],
    }),
    foreignKey({
      name: "fk_encounters_room_id",
      columns: [table.clinicId, table.roomId],
      foreignColumns: [rooms.clinicId, rooms.id],
    }),
    index("idx_encounters_active_queue")
      .on(table.professionalId, table.status, table.priorityLevel, table.checkedInAt)
      .where(sql`${table.status} IN ('WAITING', 'CALLED', 'IN_PROGRESS')`),
    index("idx_encounters_clinic_checked_in_at").on(table.clinicId, table.checkedInAt),
    index("idx_encounters_clinic_called_at")
      .on(table.clinicId, table.calledAt)
      .where(sql`${table.calledAt} IS NOT NULL`),
    index("idx_encounters_patient_history").on(table.patientId, table.checkedInAt),
  ],
);

export type Appointment = typeof appointments.$inferSelect;
export type NewAppointment = typeof appointments.$inferInsert;
export type Encounter = typeof encounters.$inferSelect;
export type NewEncounter = typeof encounters.$inferInsert;
