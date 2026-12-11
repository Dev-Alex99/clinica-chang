import { sql } from "drizzle-orm";
import { boolean, char, check, pgTable, smallint, text, varchar } from "drizzle-orm/pg-core";
import { biologicalSexEnum } from "./enums";

export const cid10Codes = pgTable(
  "cid10_codes",
  {
    code: varchar("code", { length: 10 }).primaryKey(),
    descriptionPt: text("description_pt").notNull(),
    category: varchar("category", { length: 10 }),
    isActive: boolean("is_active").notNull().default(true),
    /** DATASUS `RESTRSEXO`: the only sex the code applies to; the SOAP warns (never blocks) on the other (spec 04, D9). */
    sexRestriction: biologicalSexEnum("sex_restriction"),
    /**
     * The description folded for search: lower case, accents removed (`clinical_search_fold`,
     * migration 0049). Trigram-indexed; the search folds the query with the same function.
     */
    searchText: text("search_text")
      .notNull()
      .generatedAlwaysAs(sql`clinical_search_fold(description_pt)`),
  },
  (table) => [
    check(
      "chk_cid10_codes_sex_restriction",
      sql`${table.sexRestriction} IS NULL OR ${table.sexRestriction} IN ('FEMALE', 'MALE')`,
    ),
  ],
);

export const ciap2Codes = pgTable("ciap2_codes", {
  code: varchar("code", { length: 10 }).primaryKey(),
  descriptionPt: text("description_pt").notNull(),
  chapter: char("chapter", { length: 1 }).notNull(),
  component: smallint("component").notNull(),
  isActive: boolean("is_active").notNull().default(true),
});

export type Cid10Code = typeof cid10Codes.$inferSelect;
export type Ciap2Code = typeof ciap2Codes.$inferSelect;
