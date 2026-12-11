import { foreignKey, pgTable, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { encounters } from "./scheduling";
import { tenantColumn } from "./tenancy";

/**
 * One accepted issuance request (`POST /api/v1/documents/prescriptions`), keyed by the
 * idempotency key the client generated for it. A repeated request with the same key (a double
 * Ctrl+Enter, a retry after a lost response) answers the documents this row lists instead of
 * issuing them again, so a Receita de Controle Especial can never be issued twice by accident.
 * Append-only; `document_ids` keeps the print order.
 */
export const documentIssuanceRequests = pgTable(
  "document_issuance_requests",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    idempotencyKey: uuid("idempotency_key").notNull(),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id),
    encounterId: uuid("encounter_id").notNull(),
    /** SHA-256 of the request body: the same key with another body is a conflict, not a replay. */
    requestSha256: varchar("request_sha256", { length: 64 }).notNull(),
    documentIds: uuid("document_ids").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_document_issuance_requests_clinic_id_id").on(table.clinicId, table.id),
    unique("uq_document_issuance_requests_key").on(table.clinicId, table.idempotencyKey),
    foreignKey({
      name: "fk_document_issuance_requests_encounter_id",
      columns: [table.clinicId, table.encounterId],
      foreignColumns: [encounters.clinicId, encounters.id],
    }),
  ],
);

export type DocumentIssuanceRequest = typeof documentIssuanceRequests.$inferSelect;
