import { sql } from "drizzle-orm";
import { boolean, char, check, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { clinicStatusEnum } from "./enums";

/**
 * The tenants. Global table (no `clinic_id`); its own RLS lets a clinic read only itself, and the
 * application role cannot insert or delete clinics (provisioning runs as the schema owner).
 */
export const clinics = pgTable(
  "clinics",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    slug: varchar("slug", { length: 60 }).notNull().unique(),
    displayName: text("display_name").notNull(),
    legalName: text("legal_name").notNull(),
    cnpj: varchar("cnpj", { length: 32 }),
    cnes: varchar("cnes", { length: 32 }),
    addressStreet: text("address_street"),
    addressNumber: varchar("address_number", { length: 20 }),
    addressComplement: text("address_complement"),
    addressNeighborhood: text("address_neighborhood"),
    addressCep: char("address_cep", { length: 8 }),
    addressUf: char("address_uf", { length: 2 }),
    city: varchar("city", { length: 120 }),
    phone: varchar("phone", { length: 40 }),
    email: varchar("email", { length: 160 }),
    /** Encarregado (DPO) named in the clinic's privacy notice; empty, the notice names the clinic. */
    dpoName: varchar("dpo_name", { length: 160 }),
    dpoEmail: varchar("dpo_email", { length: 160 }),
    dpoPhone: varchar("dpo_phone", { length: 40 }),
    /** Prefix of the verification codes printed on this clinic's documents (`CC` for clinic nº 1). */
    verificationPrefix: varchar("verification_prefix", { length: 4 }).notNull().unique(),
    status: clinicStatusEnum("status").notNull().default("ACTIVE"),
    /** Stored for the future; every computation still uses `APP_TIMEZONE`. */
    timezone: varchar("timezone", { length: 64 }).notNull().default("America/Bahia"),
    /** Whether reception may record pre-triage (docs/03); doctors always may (spec 03, D3). */
    receptionPreTriageEnabled: boolean("reception_pre_triage_enabled").notNull().default(true),
    /** Whether the waiting-room TV may display patient full names (LGPD opt-in, default off). */
    tvShowFullNamesEnabled: boolean("tv_show_full_names_enabled").notNull().default(false),
    /** Whether browser speech dictation is offered in clinical screens (LGPD opt-in, default off). */
    voiceDictationEnabled: boolean("voice_dictation_enabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("chk_clinics_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check(
      "chk_clinics_verification_prefix_format",
      sql`${table.verificationPrefix} ~ '^[A-Z]{2,4}$'`,
    ),
    check(
      "chk_clinics_cep_format",
      sql`${table.addressCep} IS NULL OR ${table.addressCep} ~ '^[0-9]{8}$'`,
    ),
  ],
);

/**
 * Default of every `clinic_id`: the clinic of the current `TenantScope` (`app.clinic_id`). Outside a
 * scope it is NULL, so an INSERT into a clinic table fails on NOT NULL instead of guessing a clinic.
 */
export const TENANT_COLUMN_DEFAULT = sql`app_current_clinic_id()`;

/**
 * The `clinic_id` column of a clinic table. Every clinic table declares it with this helper and is
 * passed to `enable_tenant_isolation` in its migration; the classification test enforces both.
 */
export function tenantColumn() {
  return uuid("clinic_id")
    .notNull()
    .default(TENANT_COLUMN_DEFAULT)
    .references(() => clinics.id);
}

export type Clinic = typeof clinics.$inferSelect;
