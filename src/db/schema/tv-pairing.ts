import { char, index, pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";

/**
 * A TV asking to be paired. Global table (no `clinic_id`): the request exists before anyone knows
 * which clinic will claim the screen. It holds no PHI, only the code shown on the TV, the hash of
 * the device cookie and the expiry. Pairing by code from a clinic's session moves the hash into
 * that clinic's `tv_display_devices` and deletes the request (spec 02, D11).
 */
export const tvPairingRequests = pgTable(
  "tv_pairing_requests",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    pairingCode: varchar("pairing_code", { length: 12 }).notNull().unique(),
    deviceTokenHash: char("device_token_hash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [index("idx_tv_pairing_requests_expires_at").on(table.expiresAt)],
);

export type TvPairingRequest = typeof tvPairingRequests.$inferSelect;
