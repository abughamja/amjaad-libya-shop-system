import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { purchasesTable, purchaseItemsTable } from "./purchases";
import { productsTable } from "./products";
import { vaultsTable } from "./finance";

export const purchaseLandedCostsTable = sqliteTable("purchase_landed_costs", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  purchaseId: integer("purchase_id")
    .notNull()
    .references(() => purchasesTable.id, { onDelete: "cascade" }),
  costType: text("cost_type").notNull(), // 'شحن بحري', 'جمارك ومناولة', 'نقل داخلي', 'تأمين وتخليص', 'أخرى'
  amountLyd: real("amount_lyd").notNull(),
  allocationMethod: text("allocation_method").notNull().default("by_value"), // 'by_value' | 'by_quantity'
  vaultId: integer("vault_id").references(() => vaultsTable.id), // الخزينة التي تم صرف المبلغ منها
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const purchaseLandedCostLinesTable = sqliteTable("purchase_landed_cost_lines", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  landedCostId: integer("landed_cost_id")
    .notNull()
    .references(() => purchaseLandedCostsTable.id, { onDelete: "cascade" }),
  purchaseItemId: integer("purchase_item_id")
    .notNull()
    .references(() => purchaseItemsTable.id),
  productId: integer("product_id")
    .notNull()
    .references(() => productsTable.id),
  allocatedLyd: real("allocated_lyd").notNull(),
  previousUnitCostLyd: real("previous_unit_cost_lyd").notNull(),
  adjustedUnitCostLyd: real("adjusted_unit_cost_lyd").notNull(),
});

export type PurchaseLandedCost = typeof purchaseLandedCostsTable.$inferSelect;
export type InsertPurchaseLandedCost = typeof purchaseLandedCostsTable.$inferInsert;
export type PurchaseLandedCostLine = typeof purchaseLandedCostLinesTable.$inferSelect;
export type InsertPurchaseLandedCostLine = typeof purchaseLandedCostLinesTable.$inferInsert;
