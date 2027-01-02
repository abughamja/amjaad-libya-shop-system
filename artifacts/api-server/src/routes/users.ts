import { liveBus } from "../lib/liveBus.js";
import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { canSeeCosts, hasPermission, requireAuth, requirePermission, type AuthPayload } from "../middlewares/auth.js";
import { CreateUserBody, UpdateUserBody } from "@workspace/api-zod";
import { isKnownDefaultPassword, MIN_PASSWORD_LENGTH } from "../lib/passwordPolicy.js";
import { clientError } from "../lib/clientErrors.js";

const router = Router();

// The same minimum length as change-password. A known default password is still allowed here on
// purpose: it marks the account must-change, which forces a new password at first login.
function shortPasswordError(password: string | undefined): string | null {
  return password !== undefined && password.length < MIN_PASSWORD_LENGTH
    ? `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} أحرف على الأقل`
    : null;
}

function saveUserError(err: unknown) {
  const ce = clientError(err);
  if (ce?.body.code === "DUPLICATE") {
    return { status: 409, body: { error: "اسم المستخدم مستخدم مسبقاً، اختر اسماً آخر", code: "DUPLICATE" } };
  }
  return ce;
}

/**
 * Non-admin user managers may only manage non-admin accounts and may only
 * grant permissions they hold themselves. Returns an error message or null.
 */
function escalationError(
  actor: AuthPayload | undefined,
  role: string | undefined,
  permissions: string[] | undefined,
  target?: typeof usersTable.$inferSelect,
): string | null {
  if (actor?.role === "admin") return null;
  if (role === "admin" || target?.role === "admin") {
    return "إدارة حسابات المسؤولين متاحة للمسؤول فقط";
  }
  // Holding a whole section includes granting its view-only form
  const holds = (p: string) => hasPermission(actor, p) || (p.endsWith("_view") && hasPermission(actor, p.slice(0, -5)));
  if ((permissions ?? []).some((p) => !holds(p) && !(p === "can_view_costs" && canSeeCosts(actor)))) {
    return "لا يمكنك منح صلاحيات لا تملكها";
  }
  return null;
}

const serialize = (u: typeof usersTable.$inferSelect) => ({
  id: u.id,
  username: u.username,
  role: u.role,
  permissions: JSON.parse(u.permissions || "[]") as string[],
  maxDiscountPct: Number(u.maxDiscountPct ?? 0),
});

/** Discount limit in percent from a request body; undefined when absent. */
function parseMaxDiscount(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : undefined;
}

router.get("/users", requireAuth, requirePermission("users"), async (req, res) => {
  try {
    const users = await db.select().from(usersTable);
    res.json(users.map(serialize));
  } catch (err) {
    req.log.error({ err }, "List users error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/users", requireAuth, requirePermission("users"), async (req, res) => {
  const parsed = CreateUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  const createErr = escalationError(req.user, parsed.data.role, parsed.data.permissions);
  if (createErr) {
    res.status(403).json({ error: createErr });
    return;
  }
  const createPwErr = shortPasswordError(parsed.data.password);
  if (createPwErr) {
    res.status(400).json({ error: createPwErr, code: "WEAK_PASSWORD" });
    return;
  }
  try {
    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    const [user] = await db
      .insert(usersTable)
      .values({
        username: parsed.data.username,
        passwordHash,
        role: parsed.data.role,
        permissions: JSON.stringify(parsed.data.permissions ?? []),
        maxDiscountPct: parseMaxDiscount(req.body.maxDiscountPct) ?? 0,
        mustChangePassword: isKnownDefaultPassword(parsed.data.password) ? 1 : 0,
      })
      .returning();
    res.status(201).json(serialize(user));
  } catch (err) {
    const ce = saveUserError(err);
    if (ce) {
      res.status(ce.status).json(ce.body);
      return;
    }
    req.log.error({ err }, "Create user error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/users/:id", requireAuth, requirePermission("users"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = UpdateUserBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [target] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, id));
    if (!target) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const updateErr = escalationError(req.user, parsed.data.role, parsed.data.permissions, target);
    if (updateErr) {
      res.status(403).json({ error: updateErr });
      return;
    }
    if (target.role === "admin" && parsed.data.role !== "admin") {
      const admins = await db
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(eq(usersTable.role, "admin"));
      if (admins.length <= 1) {
        res.status(400).json({ error: "لا يمكن إزالة صلاحية المسؤول الوحيد في النظام" });
        return;
      }
    }
    const updates: Partial<typeof usersTable.$inferInsert> = {
      username: parsed.data.username,
      role: parsed.data.role,
      permissions: JSON.stringify(parsed.data.permissions ?? []),
    };
    const maxDiscount = parseMaxDiscount(req.body.maxDiscountPct);
    if (maxDiscount !== undefined) {
      // Only admins may change discount limits
      if (req.user?.role !== "admin" && maxDiscount !== Number(target.maxDiscountPct ?? 0)) {
        res.status(403).json({ error: "تعديل حد الخصم متاح للمسؤول فقط" });
        return;
      }
      updates.maxDiscountPct = maxDiscount;
    }
    if (parsed.data.password) {
      const updatePwErr = shortPasswordError(parsed.data.password);
      if (updatePwErr) {
        res.status(400).json({ error: updatePwErr, code: "WEAK_PASSWORD" });
        return;
      }
      updates.passwordHash = await bcrypt.hash(parsed.data.password, 10);
      updates.mustChangePassword = isKnownDefaultPassword(parsed.data.password) ? 1 : 0;
    }
    const [user] = await db
      .update(usersTable)
      .set(updates)
      .where(eq(usersTable.id, id))
      .returning();
    if (!user) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    liveBus.accountsChanged();
    res.json(serialize(user));
  } catch (err) {
    const ce = saveUserError(err);
    if (ce) {
      res.status(ce.status).json(ce.body);
      return;
    }
    req.log.error({ err }, "Update user error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/users/:id", requireAuth, requirePermission("users"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  if (req.user?.userId === id) {
    res.status(400).json({ error: "لا يمكنك حذف حسابك الحالي" });
    return;
  }
  try {
    const [targetUser] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, id));
    if (!targetUser) {
      res.status(404).json({ error: "المستخدم غير موجود" });
      return;
    }
    const deleteErr = escalationError(req.user, undefined, undefined, targetUser);
    if (deleteErr) {
      res.status(403).json({ error: deleteErr });
      return;
    }
    if (targetUser.role === "admin") {
      const allAdmins = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.role, "admin"));
      if (allAdmins.length <= 1) {
        res.status(400).json({ error: "لا يمكن حذف المسؤول الوحيد في النظام" });
        return;
      }
    }
    await db.delete(usersTable).where(eq(usersTable.id, id));
    liveBus.accountsChanged();
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete user error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
