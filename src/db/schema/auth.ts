import {
  bigint,
  boolean,
  char,
  index,
  inet,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { bytea } from "./custom-types";
import { userRoleEnum } from "./enums";
import { clinics, tenantColumn } from "./tenancy";

export const users = pgTable("users", {
  id: uuid("id")
    .primaryKey()
    .$defaultFn(() => generateUuidV7()),
  email: varchar("email", { length: 255 }).notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  fullName: text("full_name").notNull(),
  phone: varchar("phone", { length: 20 }),
  mfaEnabled: boolean("mfa_enabled").notNull().default(false),
  /**
   * AES-256-GCM envelope of the TOTP secret. Present with `mfa_enabled = false`
   * while an enrollment awaits its first code.
   */
  mfaSecretEnc: bytea("mfa_secret_enc"),
  /** Last TOTP step accepted, so a code cannot be replayed within its window. */
  mfaLastUsedStep: bigint("mfa_last_used_step", { mode: "number" }),
  /**
   * The account must keep a second factor whatever its roles. Set when an accepted invitation
   * first makes it span several clinics (spec 02, ticket 14); never cleared.
   */
  mfaRequired: boolean("mfa_required").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  /** Set when someone else chose the password; the owner must replace it before working. */
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const userRoles = pgTable(
  "user_roles",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: userRoleEnum("role").notNull(),
    grantedBy: uuid("granted_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_user_roles_clinic_user_role").on(table.clinicId, table.userId, table.role),
  ],
);

/** Single-use MFA recovery codes; only their SHA-256 is stored. */
export const userMfaRecoveryCodes = pgTable(
  "user_mfa_recovery_codes",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: char("code_hash", { length: 64 }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("uq_user_mfa_recovery_codes_user_hash").on(table.userId, table.codeHash)],
);

/**
 * Browsers that may skip the second factor at login for 30 days ("Lembrar este dispositivo").
 * Only the SHA-256 of the cookie token is stored. A trigger on `users` deletes an account's rows
 * when its password, e-mail or MFA secret changes, or when it is deactivated.
 */
export const userRememberedDevices = pgTable(
  "user_remembered_devices",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    /** Browser and system read from the user agent, e.g. "Chrome no Windows"; never the IP. */
    label: varchar("label", { length: 120 }).notNull(),
    /** Absolute: using the device does not extend it. */
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [index("idx_user_remembered_devices_user_id").on(table.userId)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    ipAddress: inet("ip_address"),
    userAgent: text("user_agent"),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    lockedAt: timestamp("locked_at", { withTimezone: true, mode: "date" }),
    /** Clinic the session works in; NULL until a user with several clinics picks one. */
    activeClinicId: uuid("active_clinic_id").references(() => clinics.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_sessions_user_id").on(table.userId),
    index("idx_sessions_expires_at").on(table.expiresAt),
  ],
);

/**
 * Append-only record of each account's acceptance of a version of the Platform Terms of Use
 * (LGPD / docs/legal ticket 6). Global/platform table: one account may belong to several clinics.
 * PostgreSQL triggers prohibit UPDATE, DELETE and TRUNCATE.
 */
export const userTermsAcceptances = pgTable(
  "user_terms_acceptances",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    termsVersion: text("terms_version").notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
  },
  (table) => [
    unique("uq_user_terms_acceptances_user_version").on(table.userId, table.termsVersion),
    index("idx_user_terms_acceptances_user_id").on(table.userId),
  ],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type UserRoleRow = typeof userRoles.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type UserTermsAcceptance = typeof userTermsAcceptances.$inferSelect;
export type NewUserTermsAcceptance = typeof userTermsAcceptances.$inferInsert;
