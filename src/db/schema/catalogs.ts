import { boolean, char, pgTable, smallint, text, varchar } from "drizzle-orm/pg-core";

export const cid10Codes = pgTable("cid10_codes", {
  code: varchar("code", { length: 10 }).primaryKey(),
  descriptionPt: text("description_pt").notNull(),
  category: varchar("category", { length: 10 }),
  isActive: boolean("is_active").notNull().default(true),
});

export const ciap2Codes = pgTable("ciap2_codes", {
  code: varchar("code", { length: 10 }).primaryKey(),
  descriptionPt: text("description_pt").notNull(),
  chapter: char("chapter", { length: 1 }).notNull(),
  component: smallint("component").notNull(),
  isActive: boolean("is_active").notNull().default(true),
});

export type Cid10Code = typeof cid10Codes.$inferSelect;
export type Ciap2Code = typeof ciap2Codes.$inferSelect;
