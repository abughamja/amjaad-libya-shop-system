import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const expensesTable = sqliteTable("expenses", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  description: text("description").notNull(),
  amountLyd: real("amount_lyd").notNull().default(0),
  amountUsd: real("amount_usd").notNull().default(0),
  exchangeRate: real("exchange_rate").notNull().default(7.0),
  category: text("category").notNull(),
  vaultId: integer("vault_id"),
});

export const transactionsTable = sqliteTable("transactions", {
  sourceKind: text("source_kind"),
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  type: text("type").notNull(),
  amount: real("amount").notNull().default(0),
  currency: text("currency").notNull().default("LYD"),
  amountLyd: real("amount_lyd").notNull().default(0),
  amountUsd: real("amount_usd").notNull().default(0),
  exchangeRate: real("exchange_rate").notNull().default(7.0),
  description: text("description"),
  vaultId: integer("vault_id"), // the vault this cash went into or came out of
});

export const registerClosuresTable = sqliteTable("register_closures", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  closedAt: text("closed_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  totalSales: real("total_sales").notNull().default(0),
  totalExpenses: real("total_expenses").notNull().default(0),
  netCash: real("net_cash").notNull().default(0),
  actualCash: real("actual_cash").notNull().default(0),
  difference: real("difference").notNull().default(0),
  notes: text("notes"),
  linkedExpenseId: integer("linked_expense_id"),
  linkedTransactionId: integer("linked_transaction_id"),
  shiftName: text("shift_name").notNull().default("كامل اليوم"),
  cashierName: text("cashier_name").notNull().default("admin"),
  denominations: text("denominations").notNull().default("{}"),
  cardTotal: real("card_total").notNull().default(0),
  transferTotal: real("transfer_total").notNull().default(0),
  checkTotal: real("check_total").notNull().default(0),
});

export const vaultsTable = sqliteTable("vaults", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  type: text("type").notNull().default("MAIN_VAULT"), // MAIN_VAULT, CASH_TILL, BANK, USD_VAULT
  currency: text("currency").notNull().default("LYD"), // LYD, USD
  balance: real("balance").notNull().default(0),
  isDefault: integer("is_default").notNull().default(0),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const vaultTransfersTable = sqliteTable("vault_transfers", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  transferNumber: text("transfer_number").notNull(),
  fromVaultId: integer("from_vault_id").notNull(),
  toVaultId: integer("to_vault_id").notNull(),
  amount: real("amount").notNull().default(0),
  currency: text("currency").notNull().default("LYD"),
  exchangeRate: real("exchange_rate").notNull().default(7.0),
  notes: text("notes").notNull().default(""),
  createdBy: text("created_by").notNull().default("admin"),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const budgetsTable = sqliteTable("budgets", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  month: text("month").notNull(), // YYYY-MM
  category: text("category").notNull(), // e.g. "إيجار", "رواتب", "كهرباء", "صيانة", "بضاعة", "يومي"
  budgetLyd: real("budget_lyd").notNull().default(0),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const salaryRulesTable = sqliteTable("salary_rules", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  categoryCode: text("category_code").notNull(), // 'ALW' (بدل/مكافأة) | 'DED' (خصم/استقطاع)
  name: text("name").notNull(), // e.g. "بدل سكن", "بدل مواصلات", "ساعات إضافية", "خصم غياب", "خصم تأخير"
  defaultAmountLyd: real("default_amount_lyd").notNull().default(0),
  isPercentage: integer("is_percentage").notNull().default(0), // 1 if % of basic salary
  percentageRate: real("percentage_rate").notNull().default(0),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const dailyFinanceSummariesTable = sqliteTable("daily_finance_summaries", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  date: text("date").notNull().unique(), // YYYY-MM-DD
  totalSalesLyd: real("total_sales_lyd").notNull().default(0),
  totalSalesUsd: real("total_sales_usd").notNull().default(0),
  cashSalesLyd: real("cash_sales_lyd").notNull().default(0),
  cardSalesLyd: real("card_sales_lyd").notNull().default(0),
  transferSalesLyd: real("transfer_sales_lyd").notNull().default(0),
  checkSalesLyd: real("check_sales_lyd").notNull().default(0),
  returnsLyd: real("returns_lyd").notNull().default(0),
  cashRefundsLyd: real("cash_refunds_lyd").notNull().default(0),
  customerPaymentsLyd: real("customer_payments_lyd").notNull().default(0),
  expensesLyd: real("expenses_lyd").notNull().default(0),
  purchasesPaidLyd: real("purchases_paid_lyd").notNull().default(0),
  supplierPaymentsLyd: real("supplier_payments_lyd").notNull().default(0),
  netCashFlowLyd: real("net_cash_flow_lyd").notNull().default(0),
  cogsLyd: real("cogs_lyd").notNull().default(0),
  grossProfitLyd: real("gross_profit_lyd").notNull().default(0),
  netProfitLyd: real("net_profit_lyd").notNull().default(0),
  invoiceCount: integer("invoice_count").notNull().default(0),
  notes: text("notes").notNull().default(""),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  updatedAt: text("updated_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const insertExpenseSchema = createInsertSchema(expensesTable).omit({
  id: true,
  createdAt: true,
});
export const insertTransactionSchema = createInsertSchema(
  transactionsTable,
).omit({ id: true, createdAt: true });
export const insertRegisterClosureSchema = createInsertSchema(
  registerClosuresTable,
).omit({ id: true, closedAt: true });
export const insertVaultSchema = createInsertSchema(vaultsTable).omit({
  id: true,
  createdAt: true,
});
export const insertVaultTransferSchema = createInsertSchema(
  vaultTransfersTable,
).omit({ id: true, createdAt: true });
export const insertBudgetSchema = createInsertSchema(budgetsTable).omit({
  id: true,
  createdAt: true,
});
export const insertSalaryRuleSchema = createInsertSchema(salaryRulesTable).omit({
  id: true,
  createdAt: true,
});
export const insertDailyFinanceSummarySchema = createInsertSchema(dailyFinanceSummariesTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type InsertExpense = z.infer<typeof insertExpenseSchema>;
export type Expense = typeof expensesTable.$inferSelect;
export type Transaction = typeof transactionsTable.$inferSelect;
export type RegisterClosure = typeof registerClosuresTable.$inferSelect;
export type Vault = typeof vaultsTable.$inferSelect;
export type VaultTransfer = typeof vaultTransfersTable.$inferSelect;
export type Budget = typeof budgetsTable.$inferSelect;
export type InsertBudget = z.infer<typeof insertBudgetSchema>;
export type SalaryRule = typeof salaryRulesTable.$inferSelect;
export type InsertSalaryRule = z.infer<typeof insertSalaryRuleSchema>;
export type DailyFinanceSummary = typeof dailyFinanceSummariesTable.$inferSelect;
export type InsertDailyFinanceSummary = z.infer<typeof insertDailyFinanceSummarySchema>;
