import { sql } from "drizzle-orm";
import { sqliteTable, text, real, integer } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const employeesTable = sqliteTable("employees", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  position: text("position").notNull().default("موظف"),
  phone: text("phone"),
  monthlySalaryLyd: real("monthly_salary_lyd").notNull().default(0),
  hireDate: text("hire_date")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  linkedUserId: integer("linked_user_id"),
  notes: text("notes"),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const salaryPaymentsTable = sqliteTable("salary_payments", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  employeeId: integer("employee_id")
    .notNull()
    .references(() => employeesTable.id, { onDelete: "cascade" }),
  amountLyd: real("amount_lyd").notNull().default(0),
  basicSalaryLyd: real("basic_salary_lyd").notNull().default(0),
  advancesDeductedLyd: real("advances_deducted_lyd").notNull().default(0),
  deductionsLyd: real("deductions_lyd").notNull().default(0),
  bonusesLyd: real("bonuses_lyd").notNull().default(0),
  netPaidLyd: real("net_paid_lyd").notNull().default(0),
  vaultId: integer("vault_id"),
  paymentMonth: text("payment_month").notNull(), // Format: YYYY-MM
  paymentDate: text("payment_date")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  notes: text("notes"),
  linkedExpenseId: integer("linked_expense_id"), // Automatically created expense
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const salaryAdvancesTable = sqliteTable("salary_advances", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  employeeId: integer("employee_id")
    .notNull()
    .references(() => employeesTable.id, { onDelete: "cascade" }),
  type: text("type").notNull().default("advance"), // "advance" | "deduction" | "bonus"
  amountLyd: real("amount_lyd").notNull().default(0),
  date: text("date")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  payrollMonth: text("payroll_month").notNull(), // Format: YYYY-MM
  vaultId: integer("vault_id"), // Vault from which cash was paid (for advance)
  status: text("status").notNull().default("pending"), // "pending" | "settled" | "cancelled"
  settledInPaymentId: integer("settled_in_payment_id"),
  linkedExpenseId: integer("linked_expense_id"), // the cash of an advance is a salary expense of its day
  notes: text("notes"),
  createdBy: text("created_by").notNull().default(""),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const payslipLinesTable = sqliteTable("payslip_lines", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  paymentId: integer("payment_id")
    .notNull()
    .references(() => salaryPaymentsTable.id, { onDelete: "cascade" }),
  ruleName: text("rule_name").notNull(),
  categoryCode: text("category_code").notNull(), // 'BASIC' | 'ALW' | 'DED'
  amountLyd: real("amount_lyd").notNull().default(0),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const insertEmployeeSchema = createInsertSchema(employeesTable).omit({
  id: true,
  createdAt: true,
});
export const insertSalaryPaymentSchema = createInsertSchema(
  salaryPaymentsTable,
).omit({ id: true, createdAt: true });
export const insertSalaryAdvanceSchema = createInsertSchema(
  salaryAdvancesTable,
).omit({ id: true, createdAt: true });
export const insertPayslipLineSchema = createInsertSchema(
  payslipLinesTable,
).omit({ id: true, createdAt: true });

export type InsertEmployee = z.infer<typeof insertEmployeeSchema>;
export type InsertSalaryPayment = z.infer<typeof insertSalaryPaymentSchema>;
export type InsertSalaryAdvance = z.infer<typeof insertSalaryAdvanceSchema>;
export type InsertPayslipLine = z.infer<typeof insertPayslipLineSchema>;
export type Employee = typeof employeesTable.$inferSelect;
export type SalaryPayment = typeof salaryPaymentsTable.$inferSelect;
export type SalaryAdvance = typeof salaryAdvancesTable.$inferSelect;
export type PayslipLine = typeof payslipLinesTable.$inferSelect;
