import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  CHART_ACCESS_NOTE_MAX_LENGTH,
  CHART_ACCESS_REASONS,
} from "../../lib/clinical/chart-access-reasons";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { professionals } from "./clinic";
import { patients } from "./patients";
import { tenantColumn } from "./tenancy";

export const chartAccessReasonEnum = pgEnum("chart_access_reason", CHART_ACCESS_REASONS);

/**
 * A reasoned access to a patient's chart outside an assigned encounter (spec 03, D5), valid until
 * the end of the clinic day. Append-only: a new reason is a new row. `reason_note` may hold PHI,
 * so it stays here and never reaches the audit log.
 */
export const chartAccessGrants = pgTable(
  "chart_access_grants",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    professionalId: uuid("professional_id").notNull(),
    patientId: uuid("patient_id").notNull(),
    reasonCode: chartAccessReasonEnum("reason_code").notNull(),
    reasonNote: varchar("reason_note", { length: CHART_ACCESS_NOTE_MAX_LENGTH }),
    grantedAt: timestamp("granted_at", { withTimezone: true, mode: "date" }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    unique("uq_chart_access_grants_clinic_id_id").on(table.clinicId, table.id),
    foreignKey({
      name: "fk_chart_access_grants_professional_id",
      columns: [table.clinicId, table.professionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    foreignKey({
      name: "fk_chart_access_grants_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    check(
      "chk_chart_access_grants_other_needs_note",
      sql`${table.reasonCode} <> 'OTHER' OR coalesce(length(btrim(${table.reasonNote})), 0) > 0`,
    ),
    check("chk_chart_access_grants_expiry", sql`${table.expiresAt} > ${table.grantedAt}`),
    index("idx_chart_access_grants_lookup").on(
      table.clinicId,
      table.userId,
      table.patientId,
      table.expiresAt,
    ),
  ],
);

export type ChartAccessGrant = typeof chartAccessGrants.$inferSelect;
