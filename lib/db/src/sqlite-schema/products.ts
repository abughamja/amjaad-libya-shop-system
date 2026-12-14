import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const productsTable = sqliteTable("products", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category").notNull(),
  unit: text("unit").notNull().default("قطعة"),
  barcode: text("barcode").unique(),
  costUsd: real("cost_usd").notNull().default(0),
  costLyd: real("cost_lyd").notNull().default(0),
  costCurrency: text("cost_currency").notNull().default("USD"),
  sellPriceLyd: real("sell_price_lyd").notNull().default(0),
  sellPriceUsd: real("sell_price_usd").notNull().default(0),
  minSellPriceLyd: real("min_sell_price_lyd").notNull().default(0),
  minSellPriceUsd: real("min_sell_price_usd").notNull().default(0),
  stock: real("stock").notNull().default(0),
  minStock: real("min_stock").notNull().default(5),
  parentProductId: integer("parent_product_id"),
  packageSize: real("package_size"),
  preferredSupplierId: integer("preferred_supplier_id"),
  maxStock: real("max_stock").default(100),
  reorderMultiple: real("reorder_multiple").default(1),
});

export const stockMovementsTable = sqliteTable("stock_movements", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  productId: integer("product_id").notNull(),
  change: real("change").notNull().default(0),
  stockAfter: real("stock_after").notNull().default(0),
  reason: text("reason").notNull(),
  refType: text("ref_type"),
  refId: integer("ref_id"),
  createdBy: text("created_by").notNull().default(""),
  note: text("note").notNull().default(""),
  warehouseId: integer("warehouse_id").notNull().default(1),
});

// Quantity pricing: buying at least minQty units gives this unit price.
// priceUsd > 0 means the tier follows the dollar rate like the product price.
export const productPriceTiersTable = sqliteTable("product_price_tiers", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  productId: integer("product_id").notNull(),
  minQty: real("min_qty").notNull(),
  priceUsd: real("price_usd").notNull().default(0),
  priceLyd: real("price_lyd").notNull().default(0),
});

export const insertProductSchema = createInsertSchema(productsTable).omit({
  id: true,
});
export type InsertProduct = z.infer<typeof insertProductSchema>;
export type Product = typeof productsTable.$inferSelect;
