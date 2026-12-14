import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const purchasesTable = sqliteTable("purchases", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  supplierId: integer("supplier_id").notNull(),
  totalUsd: real("total_usd").notNull().default(0),
  totalLyd: real("total_lyd").notNull().default(0),
  paidUsd: real("paid_usd").notNull().default(0),
  paidLyd: real("paid_lyd").notNull().default(0),
  exchangeRate: real("exchange_rate").notNull().default(7.0),
  // Value of goods returned to the supplier; totalLyd/totalUsd are net of it
  returnedLyd: real("returned_lyd").notNull().default(0),
  returnedUsd: real("returned_usd").notNull().default(0),
  taxLyd: real("tax_lyd").notNull().default(0),
  vaultId: integer("vault_id"),
  warehouseId: integer("warehouse_id").notNull().default(1),
});

export const purchaseItemsTable = sqliteTable("purchase_items", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  purchaseId: integer("purchase_id").notNull(),
  productId: integer("product_id").notNull(),
  quantity: real("quantity").notNull().default(1),
  unitCost: real("unit_cost").notNull().default(0),
  costCurrency: text("cost_currency").notNull().default("USD"),
  unitCostLyd: real("unit_cost_lyd").notNull().default(0),
  unitCostUsd: real("unit_cost_usd").notNull().default(0),
  returnedQuantity: real("returned_quantity").notNull().default(0),
});

export const purchaseReturnsTable = sqliteTable("purchase_returns", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  purchaseId: integer("purchase_id").notNull(),
  supplierId: integer("supplier_id").notNull(),
  exchangeRate: real("exchange_rate").notNull().default(7.0),
  valueLyd: real("value_lyd").notNull().default(0),
  valueUsd: real("value_usd").notNull().default(0),
  // Part of the return that became supplier credit (already paid above the new total)
  creditLyd: real("credit_lyd").notNull().default(0),
  note: text("note").notNull().default(""),
  createdBy: text("created_by").notNull().default(""),
});

export const purchaseReturnItemsTable = sqliteTable("purchase_return_items", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  returnId: integer("return_id").notNull(),
  purchaseItemId: integer("purchase_item_id").notNull(),
  productId: integer("product_id").notNull(),
  quantity: real("quantity").notNull().default(0),
  unitCostLyd: real("unit_cost_lyd").notNull().default(0),
  unitCostUsd: real("unit_cost_usd").notNull().default(0),
});

export const purchasePaymentAllocationsTable = sqliteTable("purchase_payment_allocations", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  paymentId: integer("payment_id"),
  purchaseId: integer("purchase_id").notNull(),
  supplierId: integer("supplier_id").notNull(),
  amountLyd: real("amount_lyd").notNull().default(0),
  amountUsd: real("amount_usd").notNull().default(0),
  allocatedBy: text("allocated_by").notNull().default("fifo"),
});

export const insertPurchaseSchema = createInsertSchema(purchasesTable).omit({
  id: true,
  createdAt: true,
});
export const insertPurchaseItemSchema = createInsertSchema(
  purchaseItemsTable,
).omit({ id: true });
export const insertPurchasePaymentAllocationSchema = createInsertSchema(
  purchasePaymentAllocationsTable,
).omit({ id: true, createdAt: true });

export type InsertPurchase = z.infer<typeof insertPurchaseSchema>;
export type Purchase = typeof purchasesTable.$inferSelect;
export type PurchaseItem = typeof purchaseItemsTable.$inferSelect;
export type PurchasePaymentAllocation = typeof purchasePaymentAllocationsTable.$inferSelect;
export type InsertPurchasePaymentAllocation = z.infer<typeof insertPurchasePaymentAllocationSchema>;
