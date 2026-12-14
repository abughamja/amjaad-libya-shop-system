import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";

export const stocktakingSessionsTable = sqliteTable("stocktaking_sessions", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  sessionNumber: text("session_number").notNull(),
  title: text("title").notNull(),
  type: text("type").notNull().default("periodic"), // annual, monthly, periodic, category, custom
  category: text("category").notNull().default("all"),
  warehouseId: integer("warehouse_id").notNull().default(1),
  status: text("status").notNull().default("in_progress"), // in_progress, completed, cancelled
  notes: text("notes").notNull().default(""),
  createdBy: text("created_by").notNull().default("admin"),
  appliedBy: text("applied_by"),
  totalItemsCount: integer("total_items_count").notNull().default(0),
  countedItemsCount: integer("counted_items_count").notNull().default(0),
  matchedItemsCount: integer("matched_items_count").notNull().default(0),
  surplusItemsCount: integer("surplus_items_count").notNull().default(0),
  shortageItemsCount: integer("shortage_items_count").notNull().default(0),
  totalShortageLyd: real("total_shortage_lyd").notNull().default(0),
  totalSurplusLyd: real("total_surplus_lyd").notNull().default(0),
  netVarianceLyd: real("net_variance_lyd").notNull().default(0),
  totalShortageUsd: real("total_shortage_usd").notNull().default(0),
  totalSurplusUsd: real("total_surplus_usd").notNull().default(0),
  netVarianceUsd: real("net_variance_usd").notNull().default(0),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  completedAt: text("completed_at"),
});

export const stocktakingItemsTable = sqliteTable("stocktaking_items", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  sessionId: integer("session_id").notNull(),
  productId: integer("product_id").notNull(),
  productName: text("product_name").notNull(),
  barcode: text("barcode"),
  category: text("category").notNull().default(""),
  unit: text("unit").notNull().default("قطعة"),
  costLyd: real("cost_lyd").notNull().default(0),
  costUsd: real("cost_usd").notNull().default(0),
  sellPriceLyd: real("sell_price_lyd").notNull().default(0),
  sellPriceUsd: real("sell_price_usd").notNull().default(0),
  systemStock: real("system_stock").notNull().default(0),
  countedStock: real("counted_stock"), // null when uncounted, number when counted
  difference: real("difference").notNull().default(0), // countedStock - systemStock
  varianceCostLyd: real("variance_cost_lyd").notNull().default(0),
  varianceCostUsd: real("variance_cost_usd").notNull().default(0),
  isCounted: integer("is_counted").notNull().default(0), // 0: uncounted, 1: counted
  notes: text("notes").notNull().default(""),
  updatedAt: text("updated_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export type StocktakingSession = typeof stocktakingSessionsTable.$inferSelect;
export type StocktakingItem = typeof stocktakingItemsTable.$inferSelect;
