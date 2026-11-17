import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";

export const requisitionsTable = sqliteTable("requisitions", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  title: text("title").notNull(),
  notes: text("notes").notNull().default(""),
});

export const requisitionItemsTable = sqliteTable("requisition_items", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  requisitionId: integer("requisition_id").notNull(),
  name: text("name").notNull(),
  quantity: real("quantity").notNull().default(1),
  unit: text("unit").notNull().default("قطعة"),
  notes: text("notes").notNull().default(""),
});

export type Requisition = typeof requisitionsTable.$inferSelect;
export type RequisitionItem = typeof requisitionItemsTable.$inferSelect;
