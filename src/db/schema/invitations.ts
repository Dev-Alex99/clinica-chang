import {
  char,
  index,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { tenantColumn } from "./tenancy";

/**
 * Pending invitations to join a clinic (spec 02, ticket 14). Adding a member by email never links
 * an account directly: it issues a single-use code the account's holder accepts after signing in.
 * Only the SHA-256 of the code is stored. `membership` holds the roles and professional profile the
 * member gets in this clinic (validated with Zod on write and on read).
 */
export const clinicInvitations = pgTable(
  "clinic_invitations",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    /** Normalised (lower-case) email of the account the code is for. */
    email: varchar("email", { length: 255 }).notNull(),
    codeHash: char("code_hash", { length: 64 }).notNull(),
    membership: jsonb("membership").notNull(),
    /** The ADMIN who invited; `NULL` for an invitation issued by the platform operator (CLI). */
    invitedBy: uuid("invited_by").references(() => users.id),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }),
    acceptedBy: uuid("accepted_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_clinic_invitations_code_hash").on(table.codeHash),
    index("idx_clinic_invitations_clinic_email").on(table.clinicId, table.email),
  ],
);

export type ClinicInvitation = typeof clinicInvitations.$inferSelect;
