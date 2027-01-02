import { tenders } from "../lib/tenders.js";
import { Router, type Request } from "express";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import {
  db,
  sqliteClient,
  companySettingsTable,
  usersTable,
  productsTable,
  productPackagingsTable,
  productPriceTiersTable,
  customersTable,
  invoicesTable,
  invoiceItemsTable,
  vaultsTable,
  posSessionsTable,
  auditLogsTable,
  mobileDevicesTable,
  mobilePrintJobsTable,
} from "@workspace/db";
import { and, eq, desc, asc, inArray, or, like, sql } from "drizzle-orm";
import { requireAuth, requireAdmin, requirePermission, signToken } from "../middlewares/auth.js";
import { getCurrentRate } from "../lib/pricing.js";
import { localDate, today, daysAgo } from "../lib/sqlDates.js";
import { buildPeriodSummary } from "./insights.js";
import { liveBus, emitLiveEvent } from "../lib/liveBus.js";
import {
  syncCompanionNetwork,
  getCompanionNetworkSnapshot,
  installCloudflaredBinary,
  startCloudflareTunnel,
  stopCloudflareTunnel,
} from "../lib/companionNetwork.js";
import {
  buildHostingFile,
  getSignpostPhoneKey,
  getSignpostStatus,
  isSignpostError,
  normalizeSignpostUrl,
  testSignpost,
} from "../lib/signpost.js";
import { logAudit } from "../audit.js";
import { startSignIn } from "../lib/rateLimit.js";
import { requestSource } from "../lib/requestSource.js";

const router = Router();

interface PairingTicket {
  code: string;
  secret: string;
  role: "admin" | "cashier" | "salesman";
  userId: number;
  username: string;
  expiresAt: number;
}

const pairingTickets = new Map<string, PairingTicket>();

function cleanExpiredTickets() {
  const now = Date.now();
  for (const [key, t] of pairingTickets.entries()) {
    if (t.expiresAt <= now) pairingTickets.delete(key);
  }
}

function defaultPermissionsForRole(role: "admin" | "cashier" | "salesman", userPerms: string[]): string[] {
  if (role === "admin") return userPerms;
  if (role === "cashier") return ["sales", "inventory", "customers", "can_create_proforma"];
  return ["sales", "inventory", "customers"];
}

/**
 * The desktop app on this PC, which prints the receipts that phones send. It proves itself with the key it
 * gave this server when it started it (desktop-app/main.js). Without a key nobody is let in.
 */
function isDesktopApp(req: Request): boolean {
  const key = process.env.AMJAAD_DESKTOP_KEY ?? "";
  const sent = req.headers["x-desktop-key"];
  if (key.length < 32 || typeof sent !== "string" || requestSource(req).from !== "pc") return false;
  const digest = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(digest(sent), digest(key));
}

// ---------------------------------------------------------------------------
// 1. Network, Tunnel & Pairing Configuration (Desktop Settings)
// ---------------------------------------------------------------------------

router.get("/mobile/network-status", requireAuth, requirePermission("settings"), async (_req, res) => {
  try {
    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    const snap = getCompanionNetworkSnapshot();
    const configuredRemote = String((settings as any)?.mobile_remote_url || "").trim().replace(/\/+$/, "");
    res.json({
      lanEnabled: Boolean((settings as any)?.mobile_lan_enabled),
      lanActive: snap.lanActive,
      lanPort: Number((settings as any)?.mobile_lan_port || snap.lanPort || 38492),
      lanUrls: snap.lanUrls,
      tunnelEnabled: Boolean((settings as any)?.mobile_tunnel_enabled),
      tunnelStatus: snap.tunnelStatus,
      tunnelUrl: snap.tunnelUrl,
      tunnelError: snap.tunnelError,
      cloudflaredInstalled: snap.cloudflaredInstalled,
      configuredRemoteUrl: configuredRemote,
      remoteUrl: configuredRemote || snap.tunnelUrl || "",
      hasTunnelToken: Boolean((settings as any)?.mobile_tunnel_token),
      signpostUrl: settings?.mobile_signpost_url || "",
      signpost: getSignpostStatus(),
    });
  } catch (err) {
    res.status(500).json({ error: "فشل تحميل حالة الاتصال بالهاتف" });
  }
});

router.put("/mobile/network-config", requireAuth, requirePermission("settings"), async (req, res) => {
  try {
    const {
      mobile_lan_enabled,
      mobile_lan_port,
      mobile_remote_url,
      mobile_tunnel_enabled,
      mobile_tunnel_token,
      mobile_signpost_url,
    } = req.body || {};

    const [existing] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    if (!existing) {
      res.status(400).json({ error: "يرجى حفظ إعدادات المتجر الأساسية أولاً" });
      return;
    }

    const cleanSignpostUrl = mobile_signpost_url !== undefined
      ? normalizeSignpostUrl(mobile_signpost_url)
      : existing.mobile_signpost_url;
    if (cleanSignpostUrl === null) {
      res.status(400).json({ error: "عنوان الاستضافة غير صحيح. اكتبه مثل: https://pos.yourshop.ly" });
      return;
    }

    const parsedPort = Number(mobile_lan_port);
    const cleanPort = Number.isFinite(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535
      ? Math.round(parsedPort)
      : Number((existing as any).mobile_lan_port || 38492);

    const cleanRemoteUrl = mobile_remote_url !== undefined
      ? String(mobile_remote_url || "").trim().replace(/\/+$/, "")
      : String((existing as any).mobile_remote_url || "");

    // The hosting page only says where the shop is; a phone sent there as if it were the shop gets nothing
    const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : "");
    if (cleanSignpostUrl && hostOf(cleanRemoteUrl) === hostOf(cleanSignpostUrl)) {
      res.status(400).json({
        error: "هذا عنوان الاستضافة وليس رابط نفق. اكتبه فقط في مربع «عنوان ثابت على استضافة الشركة» وامسح مربع رابط النفق.",
      });
      return;
    }

    const cleanTunnelToken = mobile_tunnel_token !== undefined
      ? String(mobile_tunnel_token || "").trim()
      : String((existing as any).mobile_tunnel_token || "");

    await db
      .update(companySettingsTable)
      .set({
        mobile_lan_enabled: mobile_lan_enabled != null ? (mobile_lan_enabled ? 1 : 0) : (existing as any).mobile_lan_enabled,
        mobile_lan_port: cleanPort,
        mobile_remote_url: cleanRemoteUrl,
        mobile_tunnel_enabled: mobile_tunnel_enabled != null ? (mobile_tunnel_enabled ? 1 : 0) : (existing as any).mobile_tunnel_enabled,
        mobile_tunnel_token: cleanTunnelToken,
        mobile_signpost_url: cleanSignpostUrl,
        updatedAt: new Date().toISOString(),
      } as any)
      .where(eq(companySettingsTable.id, 1));

    const status = await syncCompanionNetwork();
    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "mobile_network_updated",
      entityType: "settings",
      description: `تحديث إعدادات ربط تطبيق الأندرويد (واي فاي: ${status.lanEnabled ? "مفعّل" : "متوقف"})`,
    });

    res.json({
      lanEnabled: status.lanEnabled,
      lanActive: getCompanionNetworkSnapshot().lanActive,
      lanPort: status.lanPort,
      lanUrls: status.lanUrls,
      tunnelEnabled: Boolean(mobile_tunnel_enabled ?? (existing as any).mobile_tunnel_enabled),
      tunnelStatus: status.tunnelStatus,
      tunnelUrl: status.tunnelUrl,
      tunnelError: status.tunnelError,
      cloudflaredInstalled: status.cloudflaredInstalled,
      configuredRemoteUrl: cleanRemoteUrl,
      remoteUrl: status.remoteUrl,
    });
  } catch (err) {
    res.status(500).json({ error: "فشل حفظ إعدادات شبكة الهاتف" });
  }
});

// The file the owner uploads once to the shop's hosting (see lib/signpost.ts)
router.post("/mobile/signpost/file", requireAuth, requireAdmin, async (_req, res) => {
  try {
    res.json({ fileName: "index.php", content: await buildHostingFile() });
  } catch (err) {
    res.status(500).json({ error: "تعذر إنشاء ملف الاستضافة" });
  }
});

router.post("/mobile/signpost/test", requireAuth, requirePermission("settings"), async (_req, res) => {
  try {
    await testSignpost();
    res.json({ ok: true, signpost: getSignpostStatus() });
  } catch (err) {
    if (isSignpostError(err)) {
      res.status(400).json({ error: err.message, code: "SIGNPOST_FAILED" });
      return;
    }
    res.status(500).json({ error: "تعذر اختبار عنوان الاستضافة" });
  }
});

router.post("/mobile/tunnel/install", requireAuth, requireAdmin, async (_req, res) => {
  const result = await installCloudflaredBinary();
  if (!result.installed) {
    res.status(400).json({ error: result.error || "فشل تثبيت أداة الاتصال عن بُعد" });
    return;
  }
  res.json({ installed: true, cloudflaredInstalled: true });
});

router.post("/mobile/tunnel/start", requireAuth, requirePermission("settings"), async (_req, res) => {
  try {
    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    await db
      .update(companySettingsTable)
      .set({ mobile_tunnel_enabled: 1, updatedAt: new Date().toISOString() } as any)
      .where(eq(companySettingsTable.id, 1));
    const localPort = Number(process.env.PORT || 38491);
    const token = String((settings as any)?.mobile_tunnel_token || "").trim();
    const result = await startCloudflareTunnel(localPort, token);
    if (result.error && !result.url) {
      res.status(400).json({ error: result.error, status: result.status });
      return;
    }
    res.json({ tunnelStatus: result.status, tunnelUrl: result.url });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "تعذر تشغيل النفق الخارجي" });
  }
});

router.post("/mobile/tunnel/stop", requireAuth, requirePermission("settings"), async (_req, res) => {
  stopCloudflareTunnel();
  await db
    .update(companySettingsTable)
    .set({ mobile_tunnel_enabled: 0, updatedAt: new Date().toISOString() } as any)
    .where(eq(companySettingsTable.id, 1));
  res.json({ tunnelStatus: "stopped", tunnelUrl: "" });
});

router.post("/mobile/pair/create-qr", requireAuth, requireAdmin, async (req, res) => {
  try {
    cleanExpiredTickets();
    const rawRole = String(req.body?.role || "admin");
    const role: "admin" | "cashier" | "salesman" =
      rawRole === "cashier" ? "cashier" : rawRole === "salesman" ? "salesman" : "admin";

    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    const snap = getCompanionNetworkSnapshot();
    const configuredRemote = String((settings as any)?.mobile_remote_url || "").trim().replace(/\/+$/, "");
    const remoteUrl = configuredRemote || snap.tunnelUrl || "";

    const code = crypto.randomBytes(3).toString("hex").toUpperCase();
    const secret = crypto.randomBytes(24).toString("hex");
    const expiresAt = Date.now() + 5 * 60 * 1000;

    pairingTickets.set(code, {
      code,
      secret,
      role,
      userId: req.user!.userId,
      username: req.user!.username,
      expiresAt,
    });

    const qrObject = {
      v: 1,
      shopName: settings?.name || "أمجاد للمبيعات",
      lanUrls: snap.lanUrls,
      remoteUrl,
      code,
      secret,
      role,
    };

    res.json({
      code,
      secret,
      role,
      expiresAt: new Date(expiresAt).toISOString(),
      lanUrls: snap.lanUrls,
      remoteUrl,
      qrPayload: JSON.stringify(qrObject),
    });
  } catch (err) {
    res.status(500).json({ error: "فشل إنشاء رمز ربط الهاتف" });
  }
});

router.post("/mobile/pair/redeem", async (req, res) => {
  try {
    cleanExpiredTickets();
    const deviceName = String(req.body?.deviceName || "هاتف أندرويد").trim().slice(0, 80) || "هاتف أندرويد";
    const code = String(req.body?.code || "").trim().toUpperCase();
    const secret = String(req.body?.secret || "").trim();
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");

    if (!(code && secret) && !(username && password)) {
      res.status(400).json({ error: "يرجى مسح رمز QR أو إدخال بيانات الدخول" });
      return;
    }
    const attempt = startSignIn(req, "pair", !(code && secret));
    if (!attempt.allowed) {
      res.status(429).json({ error: attempt.error });
      return;
    }

    let targetUserId: number;
    let targetUsername: string;
    let deviceRole: "admin" | "cashier" | "salesman" = "salesman";
    let userPerms: string[] = [];

    if (code && secret) {
      const ticket = pairingTickets.get(code);
      if (!ticket || ticket.expiresAt <= Date.now()) {
        res.status(401).json({ error: "انتهت صلاحية رمز الربط، أنشئ رمزاً جديداً من الكمبيوتر" });
        return;
      }
      const secBufA = Buffer.from(ticket.secret);
      const secBufB = Buffer.from(secret);
      if (secBufA.length !== secBufB.length || !crypto.timingSafeEqual(secBufA, secBufB)) {
        res.status(401).json({ error: "رمز الربط غير صحيح" });
        return;
      }
      attempt.succeeded();
      pairingTickets.delete(code);

      const [u] = await db.select().from(usersTable).where(eq(usersTable.id, ticket.userId));
      if (!u) {
        res.status(401).json({ error: "الحساب المرتبط غير موجود" });
        return;
      }
      targetUserId = u.id;
      targetUsername = u.username;
      deviceRole = ticket.role;
      try {
        userPerms = JSON.parse(u.permissions || "[]");
      } catch {
        userPerms = [];
      }
    } else {
      const [u] = await db.select().from(usersTable).where(eq(usersTable.username, username)).limit(1);
      if (!u) {
        res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
        return;
      }
      const valid = await bcrypt.compare(password, u.passwordHash);
      if (!valid) {
        res.status(401).json({ error: "اسم المستخدم أو كلمة المرور غير صحيحة" });
        return;
      }
      attempt.succeeded();
      // A phone token lasts a year and survives a later password change, so never hand one out
      // for an account that is still on its default password
      if (u.mustChangePassword) {
        res.status(403).json({
          error: "غيّر كلمة المرور الافتراضية من الكمبيوتر أولاً، ثم اربط الهاتف",
          code: "PASSWORD_CHANGE_REQUIRED",
        });
        return;
      }
      targetUserId = u.id;
      targetUsername = u.username;
      try {
        userPerms = JSON.parse(u.permissions || "[]");
      } catch {
        userPerms = [];
      }
      deviceRole = u.role === "admin" ? "admin" : userPerms.includes("can_create_proforma") ? "cashier" : "salesman";
    }

    const tokenId = crypto.randomBytes(16).toString("hex");
    const effectivePerms = defaultPermissionsForRole(deviceRole, userPerms);
    const clientIp = (req.ip || "").replace("::ffff:", "").slice(0, 64);

    const [created] = await db
      .insert(mobileDevicesTable)
      .values({
        deviceName,
        role: deviceRole,
        userId: targetUserId,
        tokenId,
        permissionsJson: JSON.stringify(effectivePerms),
        lastSeenAt: new Date().toISOString(),
        lastIp: clientIp,
      })
      .returning();

    const token = signToken(
      {
        userId: targetUserId,
        username: targetUsername,
        role: deviceRole === "admin" ? "admin" : "user",
        permissions: effectivePerms,
        deviceId: created.id,
        tokenId,
        deviceName,
      },
      "365d",
    );

    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    const snap = getCompanionNetworkSnapshot();
    const configuredRemote = String((settings as any)?.mobile_remote_url || "").trim().replace(/\/+$/, "");

    void logAudit({
      userId: targetUserId,
      username: targetUsername,
      action: "mobile_device_paired",
      entityType: "settings",
      entityId: created.id,
      description: `تم ربط هاتف جديد: ${deviceName} (${deviceRole})`,
      metadata: { sourceDevice: "mobile", deviceId: created.id, role: deviceRole },
    });

    res.json({
      token,
      device: {
        id: created.id,
        deviceName: created.deviceName,
        role: created.role,
        permissions: effectivePerms,
      },
      shop: {
        name: settings?.name || "أمجاد للمبيعات",
        phone: settings?.phone || "",
        address: settings?.address || "",
        footerNote: settings?.footer_note || "",
        usdExchangeRate: Number(settings?.usd_exchange_rate || 7.0),
        lanUrls: snap.lanUrls,
        remoteUrl: configuredRemote || snap.tunnelUrl || "",
        // Lets the phone find the shop again after its address changes
        signpostUrl: settings?.mobile_signpost_url || "",
        signpostKey: settings?.mobile_signpost_url ? await getSignpostPhoneKey() : "",
      },
    });
  } catch (err) {
    res.status(500).json({ error: "فشل ربط الهاتف" });
  }
});

router.get("/mobile/devices", requireAuth, requirePermission("settings"), async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(mobileDevicesTable)
      .orderBy(desc(mobileDevicesTable.id));
    res.json({ devices: rows });
  } catch {
    res.status(500).json({ error: "فشل تحميل قائمة الأجهزة المرتبطة" });
  }
});

router.post("/mobile/devices/:id/revoke", requireAuth, requireAdmin, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "معرف الجهاز غير صالح" });
    return;
  }
  try {
    const [updated] = await db
      .update(mobileDevicesTable)
      .set({ revokedAt: new Date().toISOString() })
      .where(eq(mobileDevicesTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "الجهاز غير موجود" });
      return;
    }
    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "admin",
      action: "mobile_device_revoked",
      entityType: "settings",
      entityId: id,
      description: `تم إلغاء صلاحية الهاتف: ${updated.deviceName}`,
    });
    res.json({ success: true, device: updated });
  } catch {
    res.status(500).json({ error: "فشل إلغاء صلاحية الجهاز" });
  }
});

// ---------------------------------------------------------------------------
// 2. Live SSE Stream & Owner/Cashier Dashboard Overview
// ---------------------------------------------------------------------------

router.get("/mobile/stream", requireAuth, (req, res) => {
  const isOwner = req.user?.role === "admin";
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  res.write("retry: 3000\n\n");
  res.write(": connected\n\n");

  for (const evt of liveBus.getRecent(15, isOwner).reverse()) {
    res.write(`id: ${evt.id}\nevent: shop_event\ndata: ${JSON.stringify(evt)}\n\n`);
  }

  const onEvent = (evt: any) => {
    if (evt?.ownerOnly && !isOwner) return;
    try {
      res.write(`id: ${evt.id}\nevent: shop_event\ndata: ${JSON.stringify(evt)}\n\n`);
    } catch {
      // socket already closed
    }
  };

  liveBus.on("event", onEvent);
  const keepAlive = setInterval(() => {
    try {
      res.write(": ping\n\n");
    } catch {
      clearInterval(keepAlive);
    }
  }, 15000);

  req.on("close", () => {
    clearInterval(keepAlive);
    liveBus.off("event", onEvent);
    try {
      res.end();
    } catch {
      // ignore
    }
  });
});

router.get("/mobile/overview", requireAuth, async (req, res) => {
  try {
    const isOwner = req.user?.role === "admin";
    const dayStr = today();
    const invDate = localDate("created_at");
    const usdRate = await getCurrentRate();
    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));

    const [todayStatsRes, returnsRes, activeShiftRows, vaultsRows, expensesRes, lowStockRows, discountUserRows] = await Promise.all([
      sqliteClient.execute({
        sql: `SELECT
                SUM(first_line) AS invoice_count,
                SUM(paid_lyd + first_line * unpaid) AS gross_sales_lyd,
                SUM(CASE WHEN UPPER(payment_method) IN ('CASH','نقدي') THEN paid_lyd ELSE 0 END) AS gross_cash_lyd
              FROM ${tenders}
              WHERE ${invDate} = ?`,
        args: [dayStr],
      }),
      sqliteClient.execute({
        sql: `SELECT COALESCE(SUM(value_lyd), 0) AS ret_lyd, COALESCE(SUM(refund_lyd), 0) AS ref_lyd
              FROM invoice_returns
              WHERE ${localDate("created_at")} = ?`,
        args: [dayStr],
      }),
      db
        .select()
        .from(posSessionsTable)
        .where(eq(posSessionsTable.status, "opened"))
        .orderBy(desc(posSessionsTable.id))
        .limit(1),
      isOwner ? db.select().from(vaultsTable).orderBy(asc(vaultsTable.id)) : Promise.resolve([]),
      isOwner
        ? sqliteClient.execute({
            sql: `SELECT COALESCE(SUM(amount_lyd), 0) AS exp_lyd FROM expenses WHERE ${localDate("created_at")} = ?`,
            args: [dayStr],
          })
        : Promise.resolve({ rows: [{ exp_lyd: 0 }] } as any),
      isOwner
        ? sqliteClient.execute(
            `SELECT id, name, barcode, stock, min_stock, unit, sell_price_lyd
             FROM products
             WHERE stock <= min_stock
             ORDER BY stock ASC
             LIMIT 10`,
          )
        : Promise.resolve({ rows: [] } as any),
      !isOwner && req.user?.userId
        ? db
            .select({ maxDiscountPct: usersTable.maxDiscountPct })
            .from(usersTable)
            .where(eq(usersTable.id, req.user.userId))
            .limit(1)
        : Promise.resolve([]),
    ]);

    const maxDiscountPct = isOwner ? 0 : Number((discountUserRows as any)?.[0]?.maxDiscountPct ?? 0);

    const tRow: any = todayStatsRes.rows[0] || {};
    const rRow: any = returnsRes.rows[0] || {};
    const netSalesLyd = Number(tRow.gross_sales_lyd || 0) - Number(rRow.ret_lyd || 0);
    const netCashSalesLyd = Number(tRow.gross_cash_lyd || 0) - Number(rRow.ref_lyd || 0);

    let events = liveBus.getRecent(30, isOwner);
    if (events.length === 0) {
      const auditFallback = await db
        .select()
        .from(auditLogsTable)
        .orderBy(desc(auditLogsTable.id))
        .limit(20);
      events = auditFallback
        .filter((a) => isOwner || (a.entityType !== "finance" && a.entityType !== "salary"))
        .map((a) => ({
          id: a.id,
          timestamp: a.createdAt || new Date().toISOString(),
          type: a.action,
          severity: a.action.includes("delete") ? "critical" : a.action.includes("return") ? "warning" : "info",
          title: (a.description || a.action).slice(0, 72),
          description: a.description || a.action,
          actor: a.username || "نظام",
          sourceDevice: "pc",
          entityType: a.entityType,
          entityId: a.entityId ?? undefined,
        }));
    }

    const activeShift = activeShiftRows[0]
      ? {
          id: activeShiftRows[0].id,
          sessionNumber: activeShiftRows[0].sessionNumber,
          cashierUsername: activeShiftRows[0].cashierName,
          openedAt: activeShiftRows[0].openedAt,
          openingFloatLyd: Number(activeShiftRows[0].openingFloatLyd || 0),
        }
      : null;

    res.json({
      shopName: settings?.name || "أمجاد للمبيعات",
      shopPhone: settings?.phone || "",
      shopAddress: settings?.address || "",
      footerNote: settings?.footer_note || "",
      usdExchangeRate: usdRate,
      serverTime: new Date().toISOString(),
      isOwner,
      permissions: req.user?.permissions || [],
      maxDiscountPct,
      activeShift,
      today: {
        invoiceCount: Number(tRow.invoice_count || 0),
        totalSalesLyd: Number(netSalesLyd.toFixed(2)),
        totalSalesUsd: Number((usdRate > 0 ? netSalesLyd / usdRate : 0).toFixed(2)),
        cashSalesLyd: Number(netCashSalesLyd.toFixed(2)),
        returnsLyd: Number(Number(rRow.ret_lyd || 0).toFixed(2)),
        ...(isOwner ? { expensesLyd: Number(Number(expensesRes.rows?.[0]?.exp_lyd || 0).toFixed(2)) } : {}),
      },
      vaults: isOwner
        ? vaultsRows.map((v) => ({
            id: v.id,
            name: v.name,
            type: v.type,
            currency: v.currency,
            balance: Number(v.balance || 0),
          }))
        : [],
      lowStockItems: isOwner
        ? (lowStockRows.rows || []).map((p: any) => ({
            id: Number(p.id),
            name: String(p.name || ""),
            barcode: String(p.barcode || ""),
            stock: Number(p.stock || 0),
            minStock: Number(p.min_stock || 0),
            unit: String(p.unit || "قطعة"),
            sellPriceLyd: Number(p.sell_price_lyd || 0),
          }))
        : [],
      recentEvents: events,
    });
  } catch (err) {
    req.log?.error({ err }, "Mobile overview failed");
    res.status(500).json({ error: "فشل تحميل لوحة المراقبة الحية" });
  }
});

// Plain-language period report for the phone ("كم بعنا؟ من عليه ديون؟ ما الذي قارب على النفاد؟").
// Same formulas as the PC daily summary; profit and expenses are only sent to owner phones.
const REPORT_PERIODS = new Set(["today", "week", "month"]);

router.get("/mobile/report", requireAuth, async (req, res) => {
  try {
    const period = REPORT_PERIODS.has(String(req.query.period)) ? String(req.query.period) : "today";
    const to = today();
    const from =
      period === "week"
        ? daysAgo(6)
        : period === "month"
          ? `${to.slice(0, 8)}01`
          : to;
    const isOwner = req.user?.role === "admin";

    const [summary, debtorRows, lowStockRows] = await Promise.all([
      buildPeriodSummary(from, to),
      sqliteClient.execute(
        `SELECT id, name, debt FROM (
           SELECT c.id, c.name,
             COALESCE((SELECT SUM(total_lyd - paid_lyd) FROM invoices WHERE customer_id = c.id AND type != 'Proforma'), 0)
             - COALESCE((SELECT SUM(amount_lyd) FROM customer_payments WHERE customer_id = c.id), 0) AS debt
           FROM customers c
         )
         WHERE debt > 0.005
         ORDER BY debt DESC
         LIMIT 5`,
      ),
      sqliteClient.execute(
        `SELECT id, name, stock, min_stock, unit FROM products
         WHERE stock <= min_stock
         ORDER BY stock ASC, name ASC
         LIMIT 8`,
      ),
    ]);

    const { grossProfitLyd, expensesLyd, netAfterExpensesLyd, ...shared } = summary;
    res.json({
      period,
      isOwner,
      ...shared,
      ...(isOwner ? { grossProfitLyd, expensesLyd, netAfterExpensesLyd } : {}),
      topDebtors: debtorRows.rows.map((r: any) => ({
        id: Number(r.id),
        name: String(r.name ?? ""),
        debtLyd: Math.round(Number(r.debt || 0) * 100) / 100,
      })),
      lowStockItems: lowStockRows.rows.map((r: any) => ({
        id: Number(r.id),
        name: String(r.name ?? ""),
        stock: Number(r.stock || 0),
        minStock: Number(r.min_stock || 0),
        unit: String(r.unit || "قطعة"),
      })),
    });
  } catch (err) {
    req.log?.error({ err }, "Mobile report failed");
    res.status(500).json({ error: "تعذر تحميل التقرير" });
  }
});

// ---------------------------------------------------------------------------
// 3. Fast Camera Barcode & Packaging Lookup + Quick Mobile Customers/Invoices
// ---------------------------------------------------------------------------

// The phone's item list and search: ?q=&category=&limit=&offset=. Phones before 2.3.0 send no limit and
// get what they always got: the newest 30 items, or the first 30 results.
router.get("/mobile/catalog-lookup", requireAuth, requirePermission("sales", "inventory"), async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    const category = String(req.query.category || "").trim();
    const paged = req.query.limit !== undefined;
    const whole = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback);
    const limit = paged ? Math.min(500, Math.max(1, whole(req.query.limit, 40))) : 30;
    const offset = paged ? Math.max(0, whole(req.query.offset, 0)) : 0;
    // ?ids=3,7: these items only, so an open sale on the phone follows a new dollar or a new price
    const ids = String(req.query.ids ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
    if (!q && !paged) {
      const top = await db.select().from(productsTable).orderBy(desc(productsTable.id)).limit(30);
      res.json({ matchedPackaging: null, products: top });
      return;
    }

    // 1. Check exact product packaging barcode match first
    const [pkgMatch] = q
      ? await db
          .select()
          .from(productPackagingsTable)
          .where(eq(productPackagingsTable.barcode, q))
          .limit(1)
      : [];

    if (pkgMatch) {
      const [parentProd] = await db
        .select()
        .from(productsTable)
        .where(eq(productsTable.id, pkgMatch.productId))
        .limit(1);
      if (parentProd) {
        const packagings = await db
          .select()
          .from(productPackagingsTable)
          .where(eq(productPackagingsTable.productId, parentProd.id));
        const tiers = await db
          .select()
          .from(productPriceTiersTable)
          .where(eq(productPriceTiersTable.productId, parentProd.id));
        res.json({
          matchedPackaging: pkgMatch,
          products: [{ ...parentProd, packagings, tiers }],
        });
        return;
      }
    }

    // 2. Exact product barcode match or fuzzy name/barcode search
    const exactBarcode = ids.length
      ? await db.select().from(productsTable).where(inArray(productsTable.id, ids))
      : q
      ? await db
          .select()
          .from(productsTable)
          .where(eq(productsTable.barcode, q))
          .limit(5)
      : [];

    // One more than asked for tells whether there is another page. What can be sold comes first.
    const found = exactBarcode.length > 0
      ? exactBarcode
      : await db
          .select()
          .from(productsTable)
          .where(
            and(
              category ? eq(productsTable.category, category) : undefined,
              q
                ? or(
                    like(productsTable.name, `%${q}%`),
                    like(productsTable.barcode, `%${q}%`),
                    like(productsTable.category, `%${q}%`),
                  )
                : undefined,
            ),
          )
          .orderBy(sql`${productsTable.stock} <= 0`, asc(productsTable.name), asc(productsTable.id))
          .limit(limit + 1)
          .offset(offset);
    const rows = found.slice(0, ids.length || limit);
    const shown = rows.length > 0 ? rows.map((p) => p.id) : [0];
    const [packagings, tiers, categories] = await Promise.all([
      db.select().from(productPackagingsTable).where(inArray(productPackagingsTable.productId, shown)),
      db.select().from(productPriceTiersTable).where(inArray(productPriceTiersTable.productId, shown)),
      paged && !q && !ids.length && offset === 0
        ? db.selectDistinct({ name: productsTable.category }).from(productsTable).where(sql`${productsTable.category} <> ''`).orderBy(asc(productsTable.category))
        : [],
    ]);

    res.json({
      matchedPackaging: null,
      products: rows.map((p) => ({
        ...p,
        packagings: packagings.filter((x) => x.productId === p.id),
        tiers: tiers.filter((x) => x.productId === p.id),
      })),
      hasMore: !ids.length && found.length > limit,
      categories: categories.map((c) => c.name),
    });
  } catch (err) {
    res.status(500).json({ error: "فشل البحث في الأصناف" });
  }
});

// ---------------------------------------------------------------------------
// 4. Remote Shop Counter Print Queue (Triggered from Android, Printed by Desktop Electron)
// ---------------------------------------------------------------------------

router.post("/mobile/print-invoice/:id", requireAuth, requirePermission("sales"), async (req, res) => {
  const invoiceId = parseInt(String(req.params.id), 10);
  if (isNaN(invoiceId)) {
    res.status(400).json({ error: "رقم الفاتورة غير صالح" });
    return;
  }
  try {
    const [inv] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, invoiceId));
    if (!inv) {
      res.status(404).json({ error: "الفاتورة غير موجودة" });
      return;
    }

    const [job] = await db
      .insert(mobilePrintJobsTable)
      .values({
        invoiceId,
        requestedBy: req.user?.username || "mobile",
        deviceName: req.user?.deviceName || "هاتف أندرويد",
        status: "pending",
      })
      .returning();

    emitLiveEvent({
      type: "COUNTER_PRINT_REQUEST",
      severity: "info",
      title: `طلب طباعة فاتورة #${invoiceId} على طابعة الكاشير`,
      description: `طلب من ${req.user?.deviceName || "الهاتف"} لطباعة الفاتورة #${invoiceId}`,
      actor: req.user?.username || "mobile",
      sourceDevice: "mobile",
      entityType: "invoice",
      entityId: invoiceId,
    });

    res.status(201).json({ jobId: job.id, status: job.status });
  } catch (err) {
    res.status(500).json({ error: "فشل إرسال أمر الطباعة لطابعة الكاشير" });
  }
});

router.get("/mobile/print-jobs/pending", async (req, res) => {
  if (!isDesktopApp(req)) {
    res.status(401).json({ error: "متاح فقط من كمبيوتر المحل" });
    return;
  }
  try {
    const pendingJobs = await db
      .select()
      .from(mobilePrintJobsTable)
      .where(eq(mobilePrintJobsTable.status, "pending"))
      .orderBy(asc(mobilePrintJobsTable.id))
      .limit(10);

    if (pendingJobs.length === 0) {
      res.json({ jobs: [] });
      return;
    }

    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    const enriched = await Promise.all(
      pendingJobs.map(async (job) => {
        const [inv] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, job.invoiceId));
        if (!inv) return null;
        const [custRows, items] = await Promise.all([
          inv.customerId
            ? db.select().from(customersTable).where(eq(customersTable.id, inv.customerId))
            : Promise.resolve([]),
          sqliteClient.execute({
            sql: `SELECT ii.*, p.name AS product_name, p.unit
                  FROM invoice_items ii
                  LEFT JOIN products p ON p.id = ii.product_id
                  WHERE ii.invoice_id = ?
                  ORDER BY ii.id`,
            args: [inv.id],
          }),
        ]);
        const cust = custRows[0] as any;
        return {
          jobId: job.id,
          invoiceId: inv.id,
          createdAt: inv.createdAt,
          totalLyd: Number(inv.totalLyd || 0),
          paidLyd: Number(inv.paidLyd || 0),
          discountLyd: Number(inv.discountLyd || 0),
          paymentMethod: inv.paymentMethod,
          type: inv.type,
          customerName: cust?.name || "زبون عادي",
          cashier: inv.createdBy || job.requestedBy,
          items: (items.rows || []).map((it: any) => ({
            productName: String(it.product_name || "صنف"),
            quantity: Number(it.quantity || 0),
            unitPriceLyd: Number(it.unit_price_lyd || 0),
            unit: String(it.unit || "قطعة"),
            containedUnits: Number(it.contained_units || 1),
          })),
          company: {
            name: settings?.name || "أمجاد للمبيعات",
            address: settings?.address || "",
            phone: settings?.phone || "",
            footerNote: settings?.footer_note || "",
            receiptPrinter: settings?.receipt_printer || "",
            autoCut: Number(settings?.auto_cut_paper ?? 1) === 1,
          },
        };
      }),
    );

    res.json({ jobs: enriched.filter(Boolean) });
  } catch (err) {
    res.status(500).json({ error: "فشل قراءة مهام الطباعة" });
  }
});

router.post("/mobile/print-jobs/:id/complete", async (req, res) => {
  if (!isDesktopApp(req)) {
    res.status(401).json({ error: "متاح فقط من كمبيوتر المحل" });
    return;
  }
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "معرف المهمة غير صالح" });
    return;
  }
  const success = req.body?.success !== false;
  const errorMessage = String(req.body?.error || "").slice(0, 300);
  await db
    .update(mobilePrintJobsTable)
    .set({
      status: success ? "done" : "failed",
      errorMessage,
      completedAt: new Date().toISOString(),
    })
    .where(eq(mobilePrintJobsTable.id, id));
  res.json({ ok: true });
});

router.get("/mobile/print-jobs/:id", requireAuth, async (req, res) => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "معرف غير صالح" });
    return;
  }
  const [job] = await db.select().from(mobilePrintJobsTable).where(eq(mobilePrintJobsTable.id, id));
  if (!job) {
    res.status(404).json({ error: "غير موجود" });
    return;
  }
  res.json(job);
});

export default router;
