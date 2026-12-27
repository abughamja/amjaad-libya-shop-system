import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const invoicesTable = sqliteTable("invoices", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  customerId: integer("customer_id").notNull(),
  totalLyd: real("total_lyd").notNull().default(0),
  totalUsd: real("total_usd").notNull().default(0),
  paidLyd: real("paid_lyd").notNull().default(0),
  paidUsd: real("paid_usd").notNull().default(0),
  exchangeRate: real("exchange_rate").notNull().default(7.0),
  paymentMethod: text("payment_method").notNull().default("Cash"),
  status: text("status").notNull().default("Completed"),
  type: text("type").notNull().default("Standard"),
  createdByUserId: integer("created_by_user_id"),
  createdBy: text("created_by").notNull().default(""),
  discountLyd: real("discount_lyd").notNull().default(0),
  quotedAt: text("quoted_at"),
  // Cumulative value of goods returned / cash refunded; totalLyd and paidLyd are net of these
  returnedLyd: real("returned_lyd").notNull().default(0),
  returnedUsd: real("returned_usd").notNull().default(0),
  refundedLyd: real("refunded_lyd").notNull().default(0),
  refundedUsd: real("refunded_usd").notNull().default(0),
  taxLyd: real("tax_lyd").notNull().default(0),
  dueDate: text("due_date"),
  sessionId: integer("session_id"),
  vaultId: integer("vault_id"),
  warehouseId: integer("warehouse_id").notNull().default(1),
});

export const invoiceItemsTable = sqliteTable("invoice_items", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  invoiceId: integer("invoice_id").notNull(),
  productId: integer("product_id").notNull(),
  quantity: real("quantity").notNull().default(1),
  unitPriceLyd: real("unit_price_lyd").notNull().default(0),
  unitPriceUsd: real("unit_price_usd").notNull().default(0),
  unitCostLyd: real("unit_cost_lyd").notNull().default(0),
  unitCostUsd: real("unit_cost_usd").notNull().default(0),
  returnedQuantity: real("returned_quantity").notNull().default(0),
  // Rate used for this line at the moment of sale; never recalculated
  exchangeRate: real("exchange_rate").notNull().default(0),
  // Price before any discount, to measure discounts given
  listPriceLyd: real("list_price_lyd").notNull().default(0),
  // Multi-level packaging support
  packagingId: integer("packaging_id"),
  containedUnits: real("contained_units").default(1),
  // Package rows keep their original frozen per-piece values alongside per-package costs.
  pieceCostLyd: real("piece_cost_lyd"),
  pieceCostUsd: real("piece_cost_usd"),
});

export const invoiceReturnsTable = sqliteTable("invoice_returns", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  invoiceId: integer("invoice_id").notNull(),
  customerId: integer("customer_id").notNull(),
  paymentMethod: text("payment_method").notNull().default("CASH"),
  exchangeRate: real("exchange_rate").notNull().default(7.0),
  valueLyd: real("value_lyd").notNull().default(0),
  valueUsd: real("value_usd").notNull().default(0),
  costLyd: real("cost_lyd").notNull().default(0),
  costUsd: real("cost_usd").notNull().default(0),
  refundLyd: real("refund_lyd").notNull().default(0),
  refundUsd: real("refund_usd").notNull().default(0),
  createdByUserId: integer("created_by_user_id"),
  createdBy: text("created_by").notNull().default(""),
  vaultId: integer("vault_id"),
  sessionId: integer("session_id"),
});

// Independent of the source documents so cancelling a sale cannot re-enable an old retry.
export const writeReceiptsTable = sqliteTable("write_receipts", {
  operationKey: text("operation_key").primaryKey(),
  requestHash: text("request_hash").notNull(),
  responseJson: text("response_json").notNull(),
  status: integer("status").notNull(),
});

export const invoicePaymentAllocationsTable = sqliteTable("invoice_payment_allocations", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  paymentId: integer("payment_id"),
  invoiceId: integer("invoice_id").notNull(),
  customerId: integer("customer_id").notNull(),
  amountLyd: real("amount_lyd").notNull().default(0),
  amountUsd: real("amount_usd").notNull().default(0),
  allocatedBy: text("allocated_by").notNull().default("fifo"),
});

export const invoiceReturnItemsTable = sqliteTable("invoice_return_items", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  returnId: integer("return_id").notNull(),
  invoiceItemId: integer("invoice_item_id").notNull(),
  productId: integer("product_id").notNull(),
  quantity: real("quantity").notNull().default(0),
  unitPriceLyd: real("unit_price_lyd").notNull().default(0),
  unitPriceUsd: real("unit_price_usd").notNull().default(0),
  unitCostLyd: real("unit_cost_lyd").notNull().default(0),
  unitCostUsd: real("unit_cost_usd").notNull().default(0),
});

export const parkedSalesTable = sqliteTable("parked_sales", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  createdByUserId: integer("created_by_user_id"),
  createdBy: text("created_by").notNull().default(""),
  label: text("label").notNull().default(""),
  customerId: integer("customer_id"),
  cartJson: text("cart_json").notNull().default("[]"),
  // The whole-invoice discount as the cashier applied it; 0 = none
  discountMode: text("discount_mode").notNull().default("lyd"),
  discountValue: real("discount_value").notNull().default(0),
});

export const insertInvoiceSchema = createInsertSchema(invoicesTable).omit({
  id: true,
  createdAt: true,
});
export const insertInvoiceItemSchema = createInsertSchema(
  invoiceItemsTable,
).omit({ id: true });
export const insertInvoicePaymentAllocationSchema = createInsertSchema(
  invoicePaymentAllocationsTable,
).omit({ id: true, createdAt: true });

export type InsertInvoice = z.infer<typeof insertInvoiceSchema>;
export type Invoice = typeof invoicesTable.$inferSelect;
export type InvoiceItem = typeof invoiceItemsTable.$inferSelect;
export type InvoicePaymentAllocation = typeof invoicePaymentAllocationsTable.$inferSelect;
export type InsertInvoicePaymentAllocation = z.infer<typeof insertInvoicePaymentAllocationSchema>;
