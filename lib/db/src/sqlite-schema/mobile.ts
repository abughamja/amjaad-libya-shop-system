import { sql } from "drizzle-orm";
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { usersTable } from "./users";
import { invoicesTable } from "./invoices";

export const mobileDevicesTable = sqliteTable("mobile_devices", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  deviceName: text("device_name").notNull(),
  role: text("role").notNull().default("user"),
  userId: integer("user_id", { mode: "number" })
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  tokenId: text("token_id").notNull().unique(),
  /** Not read since 1.3.0: a phone follows its account. Kept for older backups. */
  permissionsJson: text("permissions_json").notNull().default("[]"),
  /** Of the password the phone signed in with; another password or none signs the phone out. */
  passwordMark: text("password_mark").notNull().default(""),
  lastSeenAt: text("last_seen_at"),
  lastIp: text("last_ip").notNull().default(""),
  revokedAt: text("revoked_at"),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
});

export const mobilePrintJobsTable = sqliteTable("mobile_print_jobs", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  invoiceId: integer("invoice_id", { mode: "number" })
    .notNull()
    .references(() => invoicesTable.id, { onDelete: "cascade" }),
  requestedBy: text("requested_by").notNull().default(""),
  deviceName: text("device_name").notNull().default(""),
  status: text("status").notNull().default("pending"),
  errorMessage: text("error_message").notNull().default(""),
  createdAt: text("created_at")
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  completedAt: text("completed_at"),
});

export type MobileDevice = typeof mobileDevicesTable.$inferSelect;
export type MobilePrintJob = typeof mobilePrintJobsTable.$inferSelect;
