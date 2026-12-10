import { char, index, integer, pgTable, primaryKey, timestamp } from "drizzle-orm/pg-core";

/**
 * Fixed-window request counters shared by every app instance.
 * `key_hash` is the SHA-256 of (route, subject), so client IPs are never stored in clear.
 */
export const rateLimitCounters = pgTable(
  "rate_limit_counters",
  {
    keyHash: char("key_hash", { length: 64 }).notNull(),
    windowStart: timestamp("window_start", { withTimezone: true, mode: "date" }).notNull(),
    hits: integer("hits").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.keyHash, table.windowStart] }),
    index("idx_rate_limit_counters_expires_at").on(table.expiresAt),
  ],
);
