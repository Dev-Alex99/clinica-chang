import { sql } from "drizzle-orm";
import { index, inet, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { clinics, TENANT_COLUMN_DEFAULT } from "./tenancy";

/**
 * Append-only LGPD audit trail.
 * PostgreSQL triggers prohibit UPDATE and DELETE on this table.
 */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    /** NULL marks a platform event (login, provisioning CLI); otherwise the clinic it happened in. */
    clinicId: uuid("clinic_id")
      .default(TENANT_COLUMN_DEFAULT)
      .references(() => clinics.id),
    actorId: uuid("actor_id").references(() => users.id),
    actorRole: varchar("actor_role", { length: 30 }),
    action: varchar("action", { length: 60 }).notNull(),
    resourceType: varchar("resource_type", { length: 40 }).notNull(),
    resourceId: uuid("resource_id"),
    patientId: uuid("patient_id"),
    ipAddress: inet("ip_address"),
    userAgent: text("user_agent"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_audit_patient_time")
      .on(table.patientId, table.createdAt)
      .where(sql`${table.patientId} IS NOT NULL`),
    index("idx_audit_actor_time").on(table.actorId, table.createdAt),
    index("idx_audit_created_at").on(table.createdAt),
    index("idx_audit_clinic_time").on(table.clinicId, table.createdAt),
    index("idx_audit_resource").on(table.resourceType, table.resourceId, table.createdAt),
  ],
);

export type AuditLog = typeof auditLogs.$inferSelect;
export type NewAuditLog = typeof auditLogs.$inferInsert;
