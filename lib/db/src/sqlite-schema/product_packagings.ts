import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { productsTable } from "./products";

export const productPackagingsTable = sqliteTable("product_packagings", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  productId: integer("product_id")
    .notNull()
    .references(() => productsTable.id, { onDelete: "cascade" }),
  packageName: text("package_name").notNull(), // e.g. "كرتونة (24 قطعة)", "باكت (6 قطع)"
  barcode: text("barcode").notNull().unique(), // الباركود الخاص بالعبوة
  containedUnits: real("contained_units").notNull().default(1), // عدد القطع الأساسية في هذه العبوة
  salePriceLyd: real("sale_price_lyd").notNull(), // سعر بيع العبوة بالدينار الليبي
  salePriceUsd: real("sale_price_usd").notNull().default(0),
  isDefaultSale: integer("is_default_sale").notNull().default(0),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export type ProductPackaging = typeof productPackagingsTable.$inferSelect;
export type InsertProductPackaging = typeof productPackagingsTable.$inferInsert;
