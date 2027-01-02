import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { vaultsTable } from "./finance";
import { invoicesTable } from "./invoices";

export const posSessionsTable = sqliteTable("pos_sessions", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  sessionNumber: text("session_number").notNull().unique(), // e.g. POS-2026-0001
  cashierUserId: integer("cashier_user_id").notNull().references(() => usersTable.id),
  cashierName: text("cashier_name").notNull(),
  vaultId: integer("vault_id").notNull().references(() => vaultsTable.id),
  status: text("status").notNull().default("opened"), // 'opened' | 'closed'
  openingFloatLyd: real("opening_float_lyd").notNull().default(0),
  openedAt: text("opened_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  closedAt: text("closed_at"),
  cashSalesLyd: real("cash_sales_lyd").notNull().default(0),
  cashRefundsLyd: real("cash_refunds_lyd").notNull().default(0),
  cashInLyd: real("cash_in_lyd").notNull().default(0),
  cashOutLyd: real("cash_out_lyd").notNull().default(0),
  expectedCashLyd: real("expected_cash_lyd").notNull().default(0),
  countedCashLyd: real("counted_cash_lyd").notNull().default(0),
  differenceLyd: real("difference_lyd").notNull().default(0),
  denominationsJson: text("denominations_json").notNull().default("{}"),
  closingNotes: text("closing_notes").notNull().default(""),
});

export const posCashMovesTable = sqliteTable("pos_cash_moves", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  sessionId: integer("session_id").notNull().references(() => posSessionsTable.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // 'IN' | 'OUT'
  amountLyd: real("amount_lyd").notNull(),
  reason: text("reason").notNull(),
  userId: integer("user_id").references(() => usersTable.id),
  createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  // "document": cash another document moved (expense, cancelled sale, transfer...). The shift counts it, reports count the document
  sourceKind: text("source_kind"),
});

export const invoicePaymentsTable = sqliteTable("invoice_payments", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  invoiceId: integer("invoice_id").notNull().references(() => invoicesTable.id, { onDelete: "cascade" }),
  paymentMethod: text("payment_method").notNull(), // 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'CHECK'
  amountLyd: real("amount_lyd").notNull(),
  vaultId: integer("vault_id").references(() => vaultsTable.id),
  referenceNumber: text("reference_number"),
  createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertPosSessionSchema = createInsertSchema(posSessionsTable).omit({ id: true });
export const insertPosCashMoveSchema = createInsertSchema(posCashMovesTable).omit({ id: true });
export const insertInvoicePaymentSchema = createInsertSchema(invoicePaymentsTable).omit({ id: true });

export type PosSession = typeof posSessionsTable.$inferSelect;
export type InsertPosSession = z.infer<typeof insertPosSessionSchema>;
export type PosCashMove = typeof posCashMovesTable.$inferSelect;
export type InsertPosCashMove = z.infer<typeof insertPosCashMoveSchema>;
export type InvoicePayment = typeof invoicePaymentsTable.$inferSelect;
export type InsertInvoicePayment = z.infer<typeof insertInvoicePaymentSchema>;
