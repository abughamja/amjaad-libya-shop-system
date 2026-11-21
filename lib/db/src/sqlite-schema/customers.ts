import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const customersTable = sqliteTable("customers", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  phone: text("phone"),
  address: text("address"),
  isGeneral: integer("is_general").notNull().default(0),
  // 0 means no limit
  creditLimitLyd: real("credit_limit_lyd").notNull().default(0),
});

export const customerPaymentsTable = sqliteTable("customer_payments", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  customerId: integer("customer_id").notNull(),
  amountLyd: real("amount_lyd").notNull().default(0),
  amountUsd: real("amount_usd").notNull().default(0),
  exchangeRate: real("exchange_rate").notNull().default(7.0),
  paymentMethod: text("payment_method").notNull().default("Cash"),
  description: text("description"),
  vaultId: integer("vault_id"),
});

export const insertCustomerSchema = createInsertSchema(customersTable).omit({
  id: true,
});
export const insertCustomerPaymentSchema = createInsertSchema(
  customerPaymentsTable,
).omit({ id: true, createdAt: true });
export type InsertCustomer = z.infer<typeof insertCustomerSchema>;
export type Customer = typeof customersTable.$inferSelect;
export type CustomerPayment = typeof customerPaymentsTable.$inferSelect;
