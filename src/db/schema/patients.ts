import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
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
import { ciap2Codes, cid10Codes } from "./catalogs";
import { professionals } from "./clinic";
// Cycle with ./clinical (which references patients): both sides read the other only inside the
// lazy foreign-key callbacks, never while the module is being evaluated.
import { clinicalRecords } from "./clinical";
import {
  allergyCategoryEnum,
  allergyVerificationEnum,
  allergySeverityEnum,
  allergyStatusEnum,
  biologicalSexEnum,
  conditionStatusEnum,
  raceColorEnum,
} from "./enums";
import { tenantColumn } from "./tenancy";

export const patients = pgTable(
  "patients",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    cpf: char("cpf", { length: 11 }),
    cns: char("cns", { length: 15 }),
    fullName: text("full_name").notNull(),
    socialName: text("social_name"),
    birthDate: date("birth_date").notNull(),
    biologicalSex: biologicalSexEnum("biological_sex").notNull(),
    genderIdentity: varchar("gender_identity", { length: 30 }),
    raceColor: raceColorEnum("race_color").notNull().default("UNINFORMED"),
    motherName: text("mother_name"),
    nationalityCode: char("nationality_code", { length: 3 }).notNull().default("BRA"),
    maritalStatus: varchar("marital_status", { length: 20 }),
    occupation: text("occupation"),
    phone: varchar("phone", { length: 20 }).notNull(),
    phoneIsWhatsapp: boolean("phone_is_whatsapp").notNull().default(true),
    email: varchar("email", { length: 255 }),
    addressCep: char("address_cep", { length: 8 }),
    addressStreet: text("address_street"),
    addressNumber: varchar("address_number", { length: 20 }),
    addressComplement: text("address_complement"),
    addressNeighborhood: text("address_neighborhood"),
    addressCity: text("address_city"),
    addressIbgeCode: char("address_ibge_code", { length: 7 }),
    addressUf: char("address_uf", { length: 2 }).default("BA"),
    guardianName: text("guardian_name"),
    guardianCpf: char("guardian_cpf", { length: 11 }),
    guardianRelationship: varchar("guardian_relationship", { length: 30 }),
    emergencyContactName: text("emergency_contact_name"),
    emergencyContactPhone: varchar("emergency_contact_phone", { length: 20 }),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_patients_clinic_id_id").on(table.clinicId, table.id),
    check("chk_patients_cpf_format", sql`${table.cpf} IS NULL OR ${table.cpf} ~ '^[0-9]{11}$'`),
    check("chk_patients_cns_format", sql`${table.cns} IS NULL OR ${table.cns} ~ '^[0-9]{15}$'`),
    check(
      "chk_patients_cep_format",
      sql`${table.addressCep} IS NULL OR ${table.addressCep} ~ '^[0-9]{8}$'`,
    ),
    check(
      "chk_patients_ibge_format",
      sql`${table.addressIbgeCode} IS NULL OR ${table.addressIbgeCode} ~ '^[0-9]{7}$'`,
    ),
    check(
      "chk_patients_guardian_cpf_format",
      sql`${table.guardianCpf} IS NULL OR ${table.guardianCpf} ~ '^[0-9]{11}$'`,
    ),
    // CPF and CNS are unique per clinic only: each clinic keeps its own record (spec 02, D7).
    uniqueIndex("uq_patients_clinic_cpf")
      .on(table.clinicId, table.cpf)
      .where(sql`${table.cpf} IS NOT NULL`),
    uniqueIndex("uq_patients_clinic_cns")
      .on(table.clinicId, table.cns)
      .where(sql`${table.cns} IS NOT NULL`),
    index("idx_patients_birth_mother").on(table.birthDate, table.motherName),
  ],
);

export const patientAllergies = pgTable(
  "patient_allergies",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id")
      .notNull(),
    category: allergyCategoryEnum("category").notNull(),
    substance: text("substance").notNull(),
    reaction: text("reaction"),
    severity: allergySeverityEnum("severity").notNull(),
    status: allergyStatusEnum("status").notNull().default("ACTIVE"),
    verification: allergyVerificationEnum("verification").notNull().default("CONFIRMED"),
    recordedBy: uuid("recorded_by")
      .notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_patient_allergies_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_patient_allergies_recorded_by",
      columns: [table.clinicId, table.recordedBy],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    index("idx_patient_allergies_active")
      .on(table.patientId)
      .where(sql`${table.status} = 'ACTIVE'`),
  ],
);

export const patientConditions = pgTable(
  "patient_conditions",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id")
      .notNull(),
    cid10Code: varchar("cid10_code", { length: 10 }).references(() => cid10Codes.code),
    ciap2Code: varchar("ciap2_code", { length: 10 }).references(() => ciap2Codes.code),
    description: text("description").notNull(),
    clinicalStatus: conditionStatusEnum("clinical_status").notNull().default("ACTIVE"),
    onsetDate: date("onset_date"),
    notes: text("notes"),
    recordedBy: uuid("recorded_by")
      .notNull(),
    /** The prontuário whose CID or CIAP code was promoted to this problem (spec 03, D4). */
    sourceClinicalRecordId: uuid("source_clinical_record_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_patient_conditions_source_clinical_record_id",
      columns: [table.clinicId, table.sourceClinicalRecordId],
      foreignColumns: [clinicalRecords.clinicId, clinicalRecords.id],
    }),
    foreignKey({
      name: "fk_patient_conditions_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_patient_conditions_recorded_by",
      columns: [table.clinicId, table.recordedBy],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    index("idx_patient_conditions_active")
      .on(table.patientId)
      .where(sql`${table.clinicalStatus} = 'ACTIVE'`),
  ],
);

export type Patient = typeof patients.$inferSelect;
export type NewPatient = typeof patients.$inferInsert;
export type PatientAllergy = typeof patientAllergies.$inferSelect;
export type PatientCondition = typeof patientConditions.$inferSelect;
