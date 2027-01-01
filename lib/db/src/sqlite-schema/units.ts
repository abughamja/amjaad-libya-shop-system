import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

/** The shop's own units of measure. A product keeps its unit's name; renaming a unit renames it there too. */
export const unitsTable = sqliteTable("units", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  /** May be sold and returned in parts, like 2.5 metres */
  allowsFractions: integer("allows_fractions", { mode: "boolean" }).notNull().default(false),
});

export type Unit = typeof unitsTable.$inferSelect;
