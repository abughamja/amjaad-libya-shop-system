import { Router } from "express";
import bcrypt from "bcryptjs";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { requireAuth, signToken } from "../middlewares/auth.js";
import { checkLoginRateLimit, recordFailedLogin, clearFailedLogins } from "../lib/rateLimit.js";
import { LoginBody } from "@workspace/api-zod";
import { logAudit } from "../audit.js";
import { newPasswordError } from "../lib/passwordPolicy.js";

const router = Router();

router.post("/auth/login", async (req, res) => {
  const ipKey = `login:${(req.ip || req.socket?.remoteAddress || "local").replace("::ffff:", "")}`;
  const limit = checkLoginRateLimit(ipKey);
  if (!limit.allowed) {
    res.status(429).json({
      error: `تم تجاوز عدد المحاولات الخاطئة، يرجى الانتظار ${Math.ceil(limit.retryAfterSec / 60)} دقيقة`,
    });
    return;
  }

  const parsed = LoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  const { username, password } = parsed.data;
  try {
    const user = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.username, username))
      .limit(1);
    if (!user[0]) {
      recordFailedLogin(ipKey);
      res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
      return;
    }
    const valid = await bcrypt.compare(password, user[0].passwordHash);
    if (!valid) {
      recordFailedLogin(ipKey);
      res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
      return;
    }
    clearFailedLogins(ipKey);
    const permissions: string[] = JSON.parse(user[0].permissions || "[]");
    const maxDiscountPct = Number(user[0].maxDiscountPct ?? 0);
    const mustChangePassword = user[0].mustChangePassword === 1;
    const payload = {
      userId: user[0].id,
      username: user[0].username,
      role: user[0].role,
      permissions,
      maxDiscountPct,
      mustChangePassword,
    };
    const token = signToken(payload);
    res.json({
      token,
      user: {
        id: user[0].id,
        username: user[0].username,
        role: user[0].role,
        permissions,
        maxDiscountPct,
        mustChangePassword,
      },
    });
  } catch (err) {
    req.log.error({ err }, "Login error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/auth/me", requireAuth, async (req, res) => {
  if (req.user?.userId) {
    const [row] = await db
      .select({
        maxDiscountPct: usersTable.maxDiscountPct,
        permissions: usersTable.permissions,
        role: usersTable.role,
        mustChangePassword: usersTable.mustChangePassword,
      })
      .from(usersTable)
      .where(eq(usersTable.id, req.user.userId))
      .limit(1);
    if (row) {
      res.json({
        ...req.user,
        role: row.role,
        permissions: JSON.parse(row.permissions || "[]"),
        maxDiscountPct: Number(row.maxDiscountPct ?? 0),
        mustChangePassword: row.mustChangePassword === 1,
      });
      return;
    }
  }
  res.json(req.user);
});

// Change your own password. The only write allowed while the account is on a default password.
router.post("/auth/change-password", requireAuth, async (req, res) => {
  const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
  const policyError = newPasswordError(newPassword);
  if (policyError) {
    res.status(400).json({ error: policyError, code: "WEAK_PASSWORD" });
    return;
  }
  if (newPassword === currentPassword) {
    res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تختلف عن الحالية", code: "WEAK_PASSWORD" });
    return;
  }
  try {
    const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.userId)).limit(1);
    if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
      res.status(400).json({ error: "كلمة المرور الحالية غير صحيحة", code: "WRONG_PASSWORD" });
      return;
    }
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await db
      .update(usersTable)
      .set({ passwordHash, mustChangePassword: 0 })
      .where(eq(usersTable.id, user.id));
    await logAudit({
      userId: user.id,
      username: user.username,
      action: "password_change",
      entityType: "user",
      entityId: user.id,
      description: "تغيير كلمة المرور",
    });
    const permissions: string[] = JSON.parse(user.permissions || "[]");
    const maxDiscountPct = Number(user.maxDiscountPct ?? 0);
    const token = signToken({
      userId: user.id,
      username: user.username,
      role: user.role,
      permissions,
      maxDiscountPct,
      mustChangePassword: false,
    });
    res.json({ token });
  } catch (err) {
    req.log.error({ err }, "Change password error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
