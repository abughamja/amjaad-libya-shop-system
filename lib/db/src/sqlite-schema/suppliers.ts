import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const suppliersTable = sqliteTable("suppliers", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  contact: text("contact"),
  // Paid to the supplier beyond what is owed; used up by later purchases
  creditLyd: real("credit_lyd").notNull().default(0),
});

export const supplierPaymentsTable = sqliteTable("supplier_payments", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  supplierId: integer("supplier_id").notNull(),
  amountLyd: real("amount_lyd").notNull().default(0),
  amountUsd: real("amount_usd").notNull().default(0),
  exchangeRate: real("exchange_rate").notNull().default(0), // the dollar of that day; 0 = not known yet, see moneyRepairStatements
  paymentMethod: text("payment_method").notNull().default("Cash"),
  description: text("description"),
  vaultId: integer("vault_id"),
});

export const insertSupplierSchema = createInsertSchema(suppliersTable).omit({
  id: true,
});
export const insertSupplierPaymentSchema = createInsertSchema(
  supplierPaymentsTable,
).omit({ id: true, createdAt: true });
export type InsertSupplier = z.infer<typeof insertSupplierSchema>;
export type Supplier = typeof suppliersTable.$inferSelect;
export type SupplierPayment = typeof supplierPaymentsTable.$inferSelect;
