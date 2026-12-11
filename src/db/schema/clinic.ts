import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { councilTypeEnum, recordDomainEnum, roomTypeEnum } from "./enums";
import { tenantColumn } from "./tenancy";

/**
 * The clinical forms a specialty may open, each bound to its record domain. Synced from the
 * repository (`src/db/seed-payload-schemas.ts`) by the deploy bootstrap, so a new form needs no
 * migration. `psychology_v1` is the only PSYCHOLOGY key: the composite foreign key on `specialties`
 * keeps a medical specialty from ever opening the isolated psychology record.
 */
export const payloadSchemas = pgTable(
  "payload_schemas",
  {
    key: varchar("key", { length: 60 }).primaryKey(),
    recordDomain: recordDomainEnum("record_domain").notNull(),
  },
  (table) => [unique("uq_payload_schemas_key_record_domain").on(table.key, table.recordDomain)],
);

export const specialties = pgTable(
  "specialties",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    code: varchar("code", { length: 40 }).notNull(),
    namePt: text("name_pt").notNull(),
    recordDomain: recordDomainEnum("record_domain").notNull(),
    /** Selects the clinical form (see `src/lib/clinical/specialty-form-key.ts`); never inferred from the name. */
    payloadSchemaKey: varchar("payload_schema_key", { length: 60 })
      .notNull()
      .default("general_medicine_v1"),
    defaultDurationMin: smallint("default_duration_min").notNull().default(30),
    /** Return interval the one-click close proposes (spec 03, D10); `null` proposes none. */
    defaultFollowUpDays: smallint("default_follow_up_days"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_specialties_clinic_id_id").on(table.clinicId, table.id),
    uniqueIndex("uq_specialties_clinic_code").on(table.clinicId, table.code),
    foreignKey({
      name: "fk_specialties_payload_schema",
      columns: [table.payloadSchemaKey, table.recordDomain],
      foreignColumns: [payloadSchemas.key, payloadSchemas.recordDomain],
    }),
    check(
      "chk_specialties_default_follow_up_days",
      sql`${table.defaultFollowUpDays} IS NULL OR ${table.defaultFollowUpDays} BETWEEN 1 AND 3650`,
    ),
  ],
);

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    code: varchar("code", { length: 20 }).notNull(),
    namePt: text("name_pt").notNull(),
    roomType: roomTypeEnum("room_type").notNull().default("GENERAL"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_rooms_clinic_id_id").on(table.clinicId, table.id),
    uniqueIndex("uq_rooms_clinic_code").on(table.clinicId, table.code),
  ],
);

export const professionals = pgTable(
  "professionals",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    councilType: councilTypeEnum("council_type").notNull(),
    councilNumber: varchar("council_number", { length: 20 }).notNull(),
    councilUf: char("council_uf", { length: 2 }).notNull().default("BA"),
    rqeNumber: varchar("rqe_number", { length: 20 }),
    cboCode: varchar("cbo_code", { length: 10 }).notNull(),
    cnsProfessional: char("cns_professional", { length: 15 }),
    defaultRoomId: uuid("default_room_id"),
    signatureTitlePt: text("signature_title_pt").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_professionals_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_professionals_default_room_id",
      columns: [table.clinicId, table.defaultRoomId],
      foreignColumns: [rooms.clinicId, rooms.id],
    }),
    uniqueIndex("uq_professionals_clinic_user").on(table.clinicId, table.userId),
    uniqueIndex("uq_professionals_clinic_council").on(
      table.clinicId,
      table.councilType,
      table.councilNumber,
      table.councilUf,
    ),
  ],
);

export const professionalSpecialties = pgTable(
  "professional_specialties",
  {
    clinicId: tenantColumn(),
    professionalId: uuid("professional_id")
      .notNull(),
    specialtyId: uuid("specialty_id")
      .notNull(),
    isPrimary: boolean("is_primary").notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.professionalId, table.specialtyId] }),
    foreignKey({
      name: "fk_professional_specialties_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_professional_specialties_specialty_id",
      columns: [table.clinicId, table.specialtyId],
      foreignColumns: [specialties.clinicId, specialties.id],
    }).onDelete("cascade"),
  ],
);

export const professionalSchedules = pgTable(
  "professional_schedules",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    professionalId: uuid("professional_id")
      .notNull(),
    specialtyId: uuid("specialty_id"),
    roomId: uuid("room_id"),
    dayOfWeek: smallint("day_of_week").notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
    slotDurationMin: smallint("slot_duration_min").notNull().default(30),
    validFrom: date("valid_from")
      .notNull()
      .default(sql`CURRENT_DATE`),
    validUntil: date("valid_until"),
    isActive: boolean("is_active").notNull().default(true),
  },
  (table) => [
    foreignKey({
      name: "fk_professional_schedules_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "fk_professional_schedules_specialty_id",
      columns: [table.clinicId, table.specialtyId],
      foreignColumns: [specialties.clinicId, specialties.id],
    }),
    foreignKey({
      name: "fk_professional_schedules_room_id",
      columns: [table.clinicId, table.roomId],
      foreignColumns: [rooms.clinicId, rooms.id],
    }),
    check("chk_prof_schedules_day_of_week", sql`${table.dayOfWeek} BETWEEN 0 AND 6`),
    check("chk_prof_schedules_time_range", sql`${table.endTime} > ${table.startTime}`),
    index("idx_prof_schedules_lookup")
      .on(table.professionalId, table.dayOfWeek)
      .where(sql`${table.isActive} = TRUE`),
  ],
);

export type PayloadSchema = typeof payloadSchemas.$inferSelect;
export type Specialty = typeof specialties.$inferSelect;
export type Room = typeof rooms.$inferSelect;
export type Professional = typeof professionals.$inferSelect;
export type ProfessionalSchedule = typeof professionalSchedules.$inferSelect;
