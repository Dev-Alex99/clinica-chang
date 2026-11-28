import { sql } from "drizzle-orm";
import {
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { professionals, specialties } from "./clinic";
import { clinicalDocuments } from "./clinical";
import {
  clinicalTemplateCategoryEnum,
  internalReferralKindEnum,
  internalReferralStatusEnum,
  internalReferralUrgencyEnum,
  tvDeviceStatusEnum,
} from "./enums";
import { patients } from "./patients";
import { encounters } from "./scheduling";

export const patientOnboardingLinks = pgTable(
  "patient_onboarding_links",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    expectedName: varchar("expected_name", { length: 160 }),
    expectedPhone: varchar("expected_phone", { length: 20 }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }),
    patientId: uuid("patient_id").references(() => patients.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_patient_onboarding_links_expires_at").on(table.expiresAt),
    index("idx_patient_onboarding_links_patient").on(table.patientId),
  ],
);

export const internalReferrals = pgTable(
  "internal_referrals",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    patientId: uuid("patient_id")
      .notNull()
      .references(() => patients.id),
    sourceEncounterId: uuid("source_encounter_id").references(() => encounters.id),
    fromProfessionalId: uuid("from_professional_id")
      .notNull()
      .references(() => professionals.id),
    targetSpecialtyId: uuid("target_specialty_id").references(() => specialties.id),
    targetProfessionalId: uuid("target_professional_id").references(() => professionals.id),
    kind: internalReferralKindEnum("kind").notNull(),
    urgency: internalReferralUrgencyEnum("urgency").notNull().default("SAME_DAY"),
    suggestedDays: integer("suggested_days"),
    notes: text("notes"),
    status: internalReferralStatusEnum("status").notNull().default("PENDING"),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "chk_internal_referrals_suggested_days",
      sql`${table.suggestedDays} IS NULL OR ${table.suggestedDays} > 0`,
    ),
    index("idx_internal_referrals_status_created").on(table.status, table.createdAt),
    index("idx_internal_referrals_patient").on(table.patientId, table.createdAt),
    index("idx_internal_referrals_source_encounter").on(table.sourceEncounterId),
  ],
);

export const clinicalTemplates = pgTable(
  "clinical_templates",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    professionalId: uuid("professional_id")
      .notNull()
      .references(() => professionals.id, { onDelete: "cascade" }),
    category: clinicalTemplateCategoryEnum("category").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    content: jsonb("content").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_clinical_templates_prof_category").on(table.professionalId, table.category),
  ],
);

export const documentShareLinks = pgTable(
  "document_share_links",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    documentId: uuid("document_id")
      .notNull()
      .references(() => clinicalDocuments.id),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    accessCount: integer("access_count").notNull().default(0),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "chk_document_share_links_counts",
      sql`${table.accessCount} >= 0 AND ${table.failedAttempts} >= 0`,
    ),
    index("idx_document_share_links_document").on(table.documentId),
    index("idx_document_share_links_expires_at").on(table.expiresAt),
  ],
);

export const tvDisplayDevices = pgTable(
  "tv_display_devices",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    pairingCode: varchar("pairing_code", { length: 12 }).unique(),
    deviceTokenHash: char("device_token_hash", { length: 64 }).notNull().unique(),
    label: varchar("label", { length: 120 }).notNull().default("TV Sala de Espera"),
    status: tvDeviceStatusEnum("status").notNull().default("PENDING"),
    pairingExpiresAt: timestamp("pairing_expires_at", { withTimezone: true, mode: "date" }).notNull(),
    pairedByUserId: uuid("paired_by_user_id").references(() => users.id),
    pairedAt: timestamp("paired_at", { withTimezone: true, mode: "date" }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_tv_display_devices_status_paired").on(table.status, table.pairedAt),
    index("idx_tv_display_devices_pairing_expires").on(table.pairingExpiresAt),
  ],
);

export type PatientOnboardingLink = typeof patientOnboardingLinks.$inferSelect;
export type NewPatientOnboardingLink = typeof patientOnboardingLinks.$inferInsert;
export type InternalReferral = typeof internalReferrals.$inferSelect;
export type NewInternalReferral = typeof internalReferrals.$inferInsert;
export type ClinicalTemplate = typeof clinicalTemplates.$inferSelect;
export type NewClinicalTemplate = typeof clinicalTemplates.$inferInsert;
export type DocumentShareLink = typeof documentShareLinks.$inferSelect;
export type NewDocumentShareLink = typeof documentShareLinks.$inferInsert;
export type TvDisplayDevice = typeof tvDisplayDevices.$inferSelect;
export type NewTvDisplayDevice = typeof tvDisplayDevices.$inferInsert;
