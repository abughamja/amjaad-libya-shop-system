import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";

export const requisitionsTable = sqliteTable("requisitions", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  title: text("title").notNull(),
  notes: text("notes").notNull().default(""),
  status: text("status").notNull().default("pending"), // 'pending' | 'approved' | 'converted' | 'cancelled'
  supplierId: integer("supplier_id"),
  purchaseId: integer("purchase_id"),
});

export const requisitionItemsTable = sqliteTable("requisition_items", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  requisitionId: integer("requisition_id").notNull(),
  name: text("name").notNull(),
  quantity: real("quantity").notNull().default(1),
  unit: text("unit").notNull().default("قطعة"),
  notes: text("notes").notNull().default(""),
  productId: integer("product_id"),
  supplierId: integer("supplier_id"),
  estimatedCostLyd: real("estimated_cost_lyd").notNull().default(0),
});

export type Requisition = typeof requisitionsTable.$inferSelect;
export type RequisitionItem = typeof requisitionItemsTable.$inferSelect;
