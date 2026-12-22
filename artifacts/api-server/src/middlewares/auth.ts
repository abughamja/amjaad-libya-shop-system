import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import { db, usersTable, mobileDevicesTable, sqliteClient } from "@workspace/db";
import { eq } from "drizzle-orm";
import { hideCosts } from "../lib/costVisibility.js";

export interface AuthPayload {
  userId: number;
  username: string;
  role: string;
  permissions: string[];
  deviceId?: number;
  tokenId?: string;
  deviceName?: string;
  maxDiscountPct?: number;
  mustChangePassword?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

// Secrets that have shipped in source code; treat them as "not set" since anyone can read them
const PUBLIC_SECRETS = new Set([
  "",
  "fallback_secret",
  "change_me_in_production",
  "amjaad_sales_system_offline_jwt_secret_key_2026",
]);

let JWT_SECRET = process.env.JWT_SECRET ?? "";

/**
 * Resolve the JWT signing secret before the server starts accepting requests.
 * Uses JWT_SECRET when it is a private value; otherwise generates a random
 * secret once and keeps it in the local database so logins survive restarts.
 */
export async function initAuthSecret(): Promise<void> {
  if (!PUBLIC_SECRETS.has(JWT_SECRET)) return;
  await sqliteClient.execute(
    "CREATE TABLE IF NOT EXISTS app_secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
  const existing = await sqliteClient.execute({
    sql: "SELECT value FROM app_secrets WHERE key = ?",
    args: ["jwt_secret"],
  });
  const stored = existing.rows[0]?.value;
  if (typeof stored === "string" && stored.length > 0) {
    JWT_SECRET = stored;
    return;
  }
  const generated = crypto.randomBytes(48).toString("hex");
  await sqliteClient.execute({
    sql: "INSERT OR IGNORE INTO app_secrets (key, value) VALUES (?, ?)",
    args: ["jwt_secret", generated],
  });
  JWT_SECRET = generated;
}

export function signToken(payload: AuthPayload, expiresIn: "7d" | "365d" = "7d"): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn });
}

const PASSWORD_CHANGE_ALLOWED_PATHS = new Set(["/api/auth/me", "/api/auth/change-password"]);

function parsePermissions(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    res.status(401).json({ error: "يجب تسجيل الدخول" });
    return;
  }
  let payload: AuthPayload;
  try {
    payload = jwt.verify(authHeader.slice(7), JWT_SECRET) as AuthPayload;
  } catch {
    res.status(401).json({ error: "انتهت الجلسة، يرجى تسجيل الدخول مجدداً" });
    return;
  }
  try {
    // Load the account on every request so role/permission changes and deleted
    // users take effect immediately instead of when the 7-day token expires.
    const [user] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, Number(payload.userId)));
    if (!user) {
      res.status(401).json({ error: "الحساب غير موجود" });
      return;
    }
    let effectiveRole = user.role;
    let effectivePermissions = parsePermissions(user.permissions);

    if (payload.tokenId) {
      const [device] = await db
        .select()
        .from(mobileDevicesTable)
        .where(eq(mobileDevicesTable.tokenId, String(payload.tokenId)));
      if (!device || device.revokedAt) {
        res.status(401).json({ error: "تم إلغاء صلاحية هذا الهاتف من الإدارة" });
        return;
      }
      effectiveRole = device.role === "admin" ? user.role : "user";
      // A phone paired from a manager's QR code keeps the limited set chosen at pairing. A phone
      // signed in with an employee's own account follows that account, including later changes.
      effectivePermissions = device.role !== "admin" && user.role === "admin"
        ? parsePermissions(device.permissionsJson)
        : parsePermissions(user.permissions);

      const clientIp = req.ip || "";
      void db
        .update(mobileDevicesTable)
        .set({
          lastSeenAt: new Date().toISOString(),
          lastIp: clientIp.slice(0, 64),
        })
        .where(eq(mobileDevicesTable.id, device.id))
        .catch(() => {});
    }

    // Accounts still on a default password may only read who they are and change it
    if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED_PATHS.has(req.originalUrl.split("?")[0])) {
      res.status(403).json({
        error: "يجب تغيير كلمة المرور الافتراضية قبل المتابعة",
        code: "PASSWORD_CHANGE_REQUIRED",
      });
      return;
    }
    // A token issued while the account still had its default password dies once that password is
    // changed: whoever also knew the default password must not keep a 7-day session.
    if (payload.mustChangePassword && !user.mustChangePassword) {
      res.status(401).json({ error: "تم تغيير كلمة المرور، يرجى تسجيل الدخول مجدداً" });
      return;
    }

    req.user = {
      userId: user.id,
      username: user.username,
      role: effectiveRole,
      permissions: effectivePermissions,
      deviceId: payload.deviceId,
      tokenId: payload.tokenId,
      deviceName: payload.deviceName,
    };
    if (!canSeeCosts(req.user)) {
      const sendJson = res.json.bind(res);
      res.json = (body) => sendJson(hideCosts(body));
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function hasPermission(user: AuthPayload | undefined, permission: string): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return user.permissions.includes(permission);
}

/**
 * Whether the user may read data guarded by `permission`. `<permission>_view` is the read-only form
 * of a section: it opens the section's screens and is never accepted by a route that writes.
 */
export function canView(user: AuthPayload | undefined, permission: string): boolean {
  return hasPermission(user, permission) || hasPermission(user, `${permission}_view`);
}

/** Purchase prices are the costs, so whoever opens purchases sees costs as well. */
export function canSeeCosts(user: AuthPayload | undefined): boolean {
  return hasPermission(user, "can_view_costs") || canView(user, "purchases");
}

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!req.user) {
    res.status(401).json({ error: "يجب تسجيل الدخول" });
    return;
  }
  if (req.user.role !== "admin") {
    res.status(403).json({ error: "هذه العملية متاحة للمسؤول فقط" });
    return;
  }
  next();
}

/** Allows admins, or users holding at least one of the given permissions (view-only is enough for GET). */
export function requirePermission(...permissions: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "يجب تسجيل الدخول" });
      return;
    }
    const allows = req.method === "GET" ? canView : hasPermission;
    if (permissions.some((p) => allows(req.user, p))) {
      next();
      return;
    }
    res.status(403).json({ error: "ليس لديك صلاحية لهذه العملية" });
  };
}

/** For reports that are only about cost or profit, and exports that contain them. Use after requirePermission. */
export function requireCostAccess(req: Request, res: Response, next: NextFunction): void {
  if (!canSeeCosts(req.user)) {
    res.status(403).json({ error: "ليس لديك صلاحية الاطلاع على التكلفة والأرباح", code: "COSTS_HIDDEN" });
    return;
  }
  next();
}
