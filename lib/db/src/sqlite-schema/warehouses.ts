import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { productsTable } from "./products";

export const warehousesTable = sqliteTable("warehouses", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  code: text("code").notNull().unique(), // e.g. WH-MAIN, WH-RETAIL
  address: text("address"),
  phone: text("phone"),
  isDefault: integer("is_default").notNull().default(0),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const warehouseStockTable = sqliteTable("warehouse_stock", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  warehouseId: integer("warehouse_id")
    .notNull()
    .references(() => warehousesTable.id),
  productId: integer("product_id")
    .notNull()
    .references(() => productsTable.id),
  stock: real("stock").notNull().default(0),
  minStock: real("min_stock").notNull().default(5),
  maxStock: real("max_stock").default(100),
  locationRack: text("location_rack").notNull().default(""), // e.g. Shelf A-01
  updatedAt: text("updated_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const stockTransfersTable = sqliteTable("stock_transfers", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  transferNumber: text("transfer_number").notNull().unique(), // e.g. TR-2026-0001
  fromWarehouseId: integer("from_warehouse_id")
    .notNull()
    .references(() => warehousesTable.id),
  toWarehouseId: integer("to_warehouse_id")
    .notNull()
    .references(() => warehousesTable.id),
  status: text("status").notNull().default("draft"), // 'draft', 'in_transit', 'completed', 'cancelled'
  notes: text("notes").notNull().default(""),
  dispatchedBy: text("dispatched_by"),
  dispatchedAt: text("dispatched_at"),
  receivedBy: text("received_by"),
  receivedAt: text("received_at"),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const stockTransferItemsTable = sqliteTable("stock_transfer_items", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  transferId: integer("transfer_id")
    .notNull()
    .references(() => stockTransfersTable.id),
  productId: integer("product_id")
    .notNull()
    .references(() => productsTable.id),
  quantity: real("quantity").notNull().default(1),
  unitCostLyd: real("unit_cost_lyd").notNull().default(0),
  notes: text("notes").notNull().default(""),
});

export type Warehouse = typeof warehousesTable.$inferSelect;
export type InsertWarehouse = typeof warehousesTable.$inferInsert;
export type WarehouseStock = typeof warehouseStockTable.$inferSelect;
export type InsertWarehouseStock = typeof warehouseStockTable.$inferInsert;
export type StockTransfer = typeof stockTransfersTable.$inferSelect;
export type InsertStockTransfer = typeof stockTransfersTable.$inferInsert;
export type StockTransferItem = typeof stockTransferItemsTable.$inferSelect;
export type InsertStockTransferItem = typeof stockTransferItemsTable.$inferInsert;
