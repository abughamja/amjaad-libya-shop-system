import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { productsTable } from "./products";
import { expensesTable } from "./finance";

export const stockScrapsTable = sqliteTable("stock_scraps", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  scrapNumber: text("scrap_number").notNull().unique(), // e.g. SCRAP-2026-0001
  productId: integer("product_id")
    .notNull()
    .references(() => productsTable.id),
  quantity: real("quantity").notNull(),
  unitCostLyd: real("unit_cost_lyd").notNull(),
  totalLossLyd: real("total_loss_lyd").notNull(), // quantity * unitCostLyd
  reason: text("reason").notNull(), // 'منتهي الصلاحية', 'كسر وتلف أثناء المناولة', 'عيب مصنعي', 'تلف رطوبة/مياه', 'فقدان/سرقة', 'أخرى'
  notes: text("notes").notNull().default(""),
  approvedBy: text("approved_by").notNull().default(""),
  expenseId: integer("expense_id").references(() => expensesTable.id),
  warehouseId: integer("warehouse_id").notNull().default(1),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export type StockScrap = typeof stockScrapsTable.$inferSelect;
export type InsertStockScrap = typeof stockScrapsTable.$inferInsert;
