import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const usersTable = sqliteTable("users", {
  id: integer("id", { mode: "number" }).primaryKey({ autoIncrement: true }),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("user"),
  permissions: text("permissions").notNull().default("[]"),
  // Largest discount below list price this user may give, in percent
  maxDiscountPct: real("max_discount_pct").notNull().default(0),
  // 1 while the account still uses a publicly known default password (e.g. admin123);
  // the API refuses everything except changing it until it is cleared
  mustChangePassword: integer("must_change_password").notNull().default(0),
});

export const insertUserSchema = createInsertSchema(usersTable).omit({
  id: true,
});
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
