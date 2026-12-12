import { pgEnum, pgTable, smallint, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { PRODUCT_TOUR_OUTCOMES } from "../../lib/product-tour/product-tour-outcomes";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { tenantColumn } from "./tenancy";

export const productTourOutcomeEnum = pgEnum("product_tour_outcome", PRODUCT_TOUR_OUTCOMES);

/**
 * How an account left the first-run tour in one clinic (spec 07, ticket 03): completed or
 * skipped, and which version of the tour it saw. One row per account and clinic, so the offer
 * does not come back on another device, and comes back when the tour's version grows.
 */
export const productTourProgress = pgTable(
  "product_tour_progress",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    outcome: productTourOutcomeEnum("outcome").notNull(),
    tourVersion: smallint("tour_version").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [unique("uq_product_tour_progress_clinic_user").on(table.clinicId, table.userId)],
);
