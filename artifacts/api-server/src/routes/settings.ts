import { Router } from "express";
import { db, companySettingsTable, exchangeRateHistoryTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { repriceProductsForRate, recordRateChange } from "../lib/pricing.js";
import { logAudit } from "../audit.js";
import { emitLiveEvent } from "../lib/liveBus.js";

const router = Router();

router.get("/settings", requireAuth, async (req, res) => {
  try {
    const [setting] = await db
      .select()
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));
    if (!setting) {
      res.json({
        name: "",
        address: "",
        phone: "",
        email: "",
        tax_number: "",
        tax_rate: 0,
        logo_url: "",
        logo_width: 100,
        logo_position: "center",
        footer_note: "",
        receipt_printer: "",
        barcode_printer: "",
        a4_printer: "",
        usd_exchange_rate: 7.0,
      });
      return;
    }
    res.json({
      ...setting,
      logo_width: Number((setting as any).logo_width ?? 100),
      logo_position: (setting as any).logo_position || "center",
      usd_exchange_rate: Number((setting as any).usd_exchange_rate || 7.0),
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "فشل تحميل إعدادات الشركة" });
  }
});

router.put("/settings", requireAuth, requirePermission("settings"), async (req, res) => {
  try {
    const {
      name,
      address,
      phone,
      email,
      tax_number,
      tax_rate,
      logo_url,
      logo_width,
      logo_position,
      footer_note,
      receipt_printer,
      barcode_printer,
      a4_printer,
      auto_cash_drawer,
      auto_cut_paper,
      print_copies,
      scale_barcode_prefix,
      customer_display_enabled,
      customer_display_message,
      usd_exchange_rate,
      syncProducts,
      owner_phone,
      backup_dir,
      backup_keep_days,
    } = req.body;

    const [existing] = await db
      .select()
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));

    // Only change the rate when one was sent; otherwise saving other settings reset it to 7
    const sentRate = Number(usd_exchange_rate);
    const rate = sentRate > 0 ? sentRate : Number(existing?.usd_exchange_rate || 7.0);
    const keepDays = Number(backup_keep_days);

    if (existing) {
      await db
        .update(companySettingsTable)
        .set({
          name: name ?? existing.name ?? "",
          address: address ?? existing.address ?? "",
          phone: phone ?? existing.phone ?? "",
          email: email ?? existing.email ?? "",
          tax_number: tax_number ?? existing.tax_number ?? "",
          tax_rate: tax_rate != null ? Number(tax_rate) : (existing.tax_rate ?? 0),
          logo_url: logo_url ?? existing.logo_url ?? "",
          logo_width: logo_width != null ? Math.max(30, Math.min(600, Math.round(Number(logo_width)))) : (existing.logo_width ?? 100),
          logo_position: (logo_position === "right" || logo_position === "left" || logo_position === "center") ? logo_position : (existing.logo_position ?? "center"),
          footer_note: footer_note ?? existing.footer_note ?? "",
          receipt_printer: receipt_printer ?? existing.receipt_printer ?? "",
          barcode_printer: barcode_printer ?? existing.barcode_printer ?? "",
          a4_printer: a4_printer ?? existing.a4_printer ?? "",
          auto_cash_drawer: auto_cash_drawer != null ? Number(auto_cash_drawer) : existing.auto_cash_drawer,
          auto_cut_paper: auto_cut_paper != null ? Number(auto_cut_paper) : existing.auto_cut_paper,
          print_copies: print_copies != null ? Number(print_copies) : existing.print_copies,
          scale_barcode_prefix: scale_barcode_prefix ?? existing.scale_barcode_prefix ?? "99",
          customer_display_enabled: customer_display_enabled != null ? Number(customer_display_enabled) : existing.customer_display_enabled,
          customer_display_message: customer_display_message ?? existing.customer_display_message ?? "أهلاً بكم في متجرنا",
          usd_exchange_rate: rate,
          owner_phone: owner_phone ?? existing.owner_phone ?? "",
          backup_dir: backup_dir ?? existing.backup_dir ?? "",
          backup_keep_days: keepDays > 0 ? Math.round(keepDays) : existing.backup_keep_days,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(companySettingsTable.id, 1));
    } else {
      await db.insert(companySettingsTable).values({
        id: 1,
        name: name ?? "",
        address: address ?? "",
        phone: phone ?? "",
        email: email ?? "",
        tax_number: tax_number ?? "",
        tax_rate: tax_rate != null ? Number(tax_rate) : 0,
        logo_url: logo_url ?? "",
        logo_width: logo_width != null ? Math.max(30, Math.min(600, Math.round(Number(logo_width)))) : 100,
        logo_position: (logo_position === "right" || logo_position === "left" || logo_position === "center") ? logo_position : "center",
        footer_note: footer_note ?? "",
        receipt_printer: receipt_printer ?? "",
        barcode_printer: barcode_printer ?? "",
        a4_printer: a4_printer ?? "",
        usd_exchange_rate: rate,
      });
    }

    const rateChanged = Boolean(existing && rate !== Number(existing.usd_exchange_rate));
    if (rateChanged) {
      await recordRateChange(rate, req.user?.username ?? "");
    }
    // If requested, synchronize all products tied to USD pricing
    if (syncProducts && rate > 0) {
      await repriceProductsForRate(rate);
    }
    if (rateChanged) {
      emitLiveEvent({
        type: "exchange_rate_changed",
        severity: "warning",
        title: `تحديث سعر صرف الدولار إلى ${rate} د.ل`,
        description: `تم تعديل سعر الصرف من ${Number(existing?.usd_exchange_rate ?? 0)} إلى ${rate} د.ل`,
        newUsdRate: rate,
        actor: req.user?.username ?? "نظام",
        sourceDevice: req.user?.deviceId ? "mobile" : "pc",
        entityType: "settings",
        entityId: 1,
      });
    }

    const [updated] = await db
      .select()
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));
      
    if (!updated) {
      res.status(500).json({ error: "فشل استرجاع إعدادات الشركة بعد الحفظ" });
      return;
    }
    
    res.json({
      ...updated,
      logo_width: Number((updated as any).logo_width ?? 100),
      logo_position: (updated as any).logo_position || "center",
      usd_exchange_rate: Number((updated as any).usd_exchange_rate || 7.0),
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "فشل حفظ إعدادات الشركة" });
  }
});

router.post("/settings/sync-usd-prices", requireAuth, requirePermission("settings"), async (req, res) => {
  try {
    const [setting] = await db
      .select()
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));
    const rate = Number((setting as any)?.usd_exchange_rate || 7.0);
    if (rate <= 0) {
      res.status(400).json({ error: "سعر الصرف غير صالح" });
      return;
    }

    const updatedCount = await repriceProductsForRate(rate);

    res.json({
      success: true,
      updatedCount,
      rate,
      message: `تم تحديث أسعار ${updatedCount} صنف بناءً على سعر الصرف الحالي (${rate} د.ل/$)`,
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "فشل تحديث أسعار المنتجات" });
  }
});

router.post("/settings/exchange-rate", requireAuth, requirePermission("settings", "can_change_dollar_rate", "can_change_price"), async (req, res) => {
  try {
    const rawRate = req.body.rate ?? req.body.usd_exchange_rate;
    const rate = Number(rawRate);
    if (!rate || rate <= 0 || isNaN(rate)) {
      res.status(400).json({ error: "سعر الصرف غير صالح" });
      return;
    }

    const [existing] = await db
      .select()
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));

    if (existing) {
      await db
        .update(companySettingsTable)
        .set({
          usd_exchange_rate: rate,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(companySettingsTable.id, 1));
    } else {
      await db.insert(companySettingsTable).values({
        id: 1,
        name: "",
        address: "",
        phone: "",
        email: "",
        tax_number: "",
        tax_rate: 0,
        logo_url: "",
        footer_note: "",
        receipt_printer: "",
        barcode_printer: "",
        a4_printer: "",
        usd_exchange_rate: rate,
      });
    }

    await recordRateChange(rate, req.user?.username ?? "");
    const updatedCount = req.body.syncProducts !== false ? await repriceProductsForRate(rate) : 0;

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "exchange_rate_changed",
      entityType: "settings",
      entityId: 1,
      description: `تغيير سعر صرف الدولار من ${Number(existing?.usd_exchange_rate ?? 0)} إلى ${rate} د.ل`,
      metadata: {
        from: Number(existing?.usd_exchange_rate ?? 0),
        to: rate,
        sourceDevice: req.user?.deviceId ? "mobile" : "pc",
      },
    });

    res.json({
      success: true,
      usd_exchange_rate: rate,
      updatedCount,
      message: `تم تحديث سعر صرف الدولار إلى ${rate} د.ل وتحديث أسعار ${updatedCount} صنف في المخزون بنجاح`,
    });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "فشل حفظ سعر صرف الدولار" });
  }
});

router.get("/settings/exchange-rate-history", requireAuth, async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(exchangeRateHistoryTable)
      .orderBy(desc(exchangeRateHistoryTable.id))
      .limit(100);
    res.json(rows);
  } catch (err) {
    req.log.error({ err }, "Exchange rate history error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
