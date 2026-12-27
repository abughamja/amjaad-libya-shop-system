import { sql } from "drizzle-orm";
import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const companySettingsTable = sqliteTable("company_settings", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  name: text("name").notNull().default(""),
  address: text("address").notNull().default(""),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  tax_number: text("tax_number").notNull().default(""),
  logo_url: text("logo_url").notNull().default(""),
  logo_width: integer("logo_width").notNull().default(100),
  logo_position: text("logo_position").notNull().default("center"),
  footer_note: text("footer_note").notNull().default(""),
  receipt_printer: text("receipt_printer").notNull().default(""),
  barcode_printer: text("barcode_printer").notNull().default(""),
  barcode_direct_cpcl: integer("barcode_direct_cpcl").notNull().default(0),
  a4_printer: text("a4_printer").notNull().default(""),
  auto_cash_drawer: integer("auto_cash_drawer").notNull().default(1),
  auto_cut_paper: integer("auto_cut_paper").notNull().default(1),
  print_copies: integer("print_copies").notNull().default(1),
  scale_barcode_prefix: text("scale_barcode_prefix").notNull().default("99"),
  customer_display_enabled: integer("customer_display_enabled").notNull().default(0),
  customer_display_message: text("customer_display_message").notNull().default("أهلاً بكم في متجرنا"),
  usd_exchange_rate: real("usd_exchange_rate").notNull().default(7.0),
  owner_phone: text("owner_phone").notNull().default(""),
  tax_rate: real("tax_rate").notNull().default(0),
  backup_dir: text("backup_dir").notNull().default(""),
  backup_keep_days: integer("backup_keep_days").notNull().default(30),
  mobile_lan_enabled: integer("mobile_lan_enabled").notNull().default(0),
  mobile_lan_port: integer("mobile_lan_port").notNull().default(38492),
  mobile_remote_url: text("mobile_remote_url").notNull().default(""),
  mobile_tunnel_enabled: integer("mobile_tunnel_enabled").notNull().default(0),
  mobile_tunnel_token: text("mobile_tunnel_token").notNull().default(""),
  mobile_signpost_url: text("mobile_signpost_url").notNull().default(""),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const exchangeRateHistoryTable = sqliteTable("exchange_rate_history", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  rate: real("rate").notNull(),
  changedBy: text("changed_by").notNull().default(""),
});

export const insertCompanySettingsSchema = createInsertSchema(
  companySettingsTable,
).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertCompanySettings = z.infer<typeof insertCompanySettingsSchema>;
export type CompanySettings = typeof companySettingsTable.$inferSelect;
