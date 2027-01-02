import { Router } from "express";
import { db } from "@workspace/db";
import { productPackagingsTable, productsTable } from "@workspace/db";
import { eq, desc, sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { MAX_AMOUNT, getCurrentRate } from "../lib/pricing.js";

const router = Router();

// GET all packagings for a product
router.get(
  "/products/:productId/packagings",
  requireAuth,
  async (req, res) => {
    try {
      const productId = parseInt(req.params.productId as string, 10);
      if (isNaN(productId)) {
        res.status(400).json({ error: "معرف المنتج غير صالح" });
        return;
      }
      const list = await db
        .select()
        .from(productPackagingsTable)
        .where(eq(productPackagingsTable.productId, productId))
        .orderBy(desc(productPackagingsTable.containedUnits));
      res.json(list);
    } catch (err) {
      req.log.error({ err }, "Get packagings error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

// POST create packaging for a product
router.post(
  "/products/:productId/packagings",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    try {
      const productId = parseInt(req.params.productId as string, 10);
      if (isNaN(productId)) {
        res.status(400).json({ error: "معرف المنتج غير صالح" });
        return;
      }

      const [product] = await db
        .select()
        .from(productsTable)
        .where(eq(productsTable.id, productId));
      if (!product) {
        res.status(404).json({ error: "المنتج غير موجود" });
        return;
      }

      const {
        packageName,
        barcode,
        containedUnits,
        salePriceLyd,
        salePriceUsd,
        isDefaultSale,
      } = req.body;

      if (!packageName || typeof packageName !== "string" || !packageName.trim()) {
        res.status(400).json({ error: "اسم العبوة مطلوب (مثال: كرتونة 24 قطعة)" });
        return;
      }

      if (!barcode || typeof barcode !== "string" || !barcode.trim()) {
        res.status(400).json({ error: "باركود العبوة مطلوب" });
        return;
      }

      const units = Number(containedUnits);
      if (!Number.isFinite(units) || units <= 0) {
        res.status(400).json({ error: "عدد الوحدات في العبوة يجب أن يكون أكبر من صفر" });
        return;
      }

      const priceLyd = Number(salePriceLyd);
      if (!Number.isFinite(priceLyd) || priceLyd < 0) {
        res.status(400).json({ error: "سعر بيع العبوة بالدينار غير صالح" });
        return;
      }

      // Check barcode uniqueness
      const [existingPkg] = await db
        .select({ id: productPackagingsTable.id })
        .from(productPackagingsTable)
        .where(eq(productPackagingsTable.barcode, barcode.trim()));
      if (existingPkg) {
        res.status(400).json({ error: "هذا الباركود مستخدم بالفعل لعبوة أخرى" });
        return;
      }

      const [existingProd] = await db
        .select({ id: productsTable.id })
        .from(productsTable)
        .where(eq(productsTable.barcode, barcode.trim()));
      if (existingProd) {
        res.status(400).json({ error: "هذا الباركود مطابق لباركود منتج أساسي" });
        return;
      }

      const [created] = await db
        .insert(productPackagingsTable)
        .values({
          productId,
          packageName: packageName.trim(),
          barcode: barcode.trim(),
          containedUnits: units,
          salePriceLyd: priceLyd,
          // A carton price follows the dollar like the item itself, so its dollar price is always known
          salePriceUsd: Number(salePriceUsd) > 0 ? Number(salePriceUsd) : priceLyd / (await getCurrentRate()),
          isDefaultSale: isDefaultSale ? 1 : 0,
        })
        .returning();

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "مستخدم",
        action: "create",
        entityType: "product_packaging",
        entityId: created.id,
        description: `إضافة عبوة جديدة "${created.packageName}" للمنتج "${product.name}" بسعر ${created.salePriceLyd} د.ل`,
      });

      res.status(201).json(created);
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Create packaging error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

// PUT update packaging
router.put(
  "/packagings/:id",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (isNaN(id)) {
        res.status(400).json({ error: "معرف العبوة غير صالح" });
        return;
      }

      const [existing] = await db
        .select()
        .from(productPackagingsTable)
        .where(eq(productPackagingsTable.id, id));
      if (!existing) {
        res.status(404).json({ error: "العبوة غير موجودة" });
        return;
      }

      const {
        packageName,
        barcode,
        containedUnits,
        salePriceLyd,
        salePriceUsd,
        isDefaultSale,
      } = req.body ?? {};

      const updateData: Partial<typeof productPackagingsTable.$inferInsert> = {};
      if (packageName !== undefined) {
        if (typeof packageName !== "string" || !packageName.trim()) {
          res.status(400).json({ error: "اسم العبوة مطلوب (مثال: كرتونة 24 قطعة)" });
          return;
        }
        updateData.packageName = packageName.trim();
      }
      if (barcode !== undefined) {
        const code = typeof barcode === "string" || typeof barcode === "number" ? String(barcode).trim() : "";
        if (!code) {
          res.status(400).json({ error: "باركود العبوة مطلوب" });
          return;
        }
        // Rule 18: a barcode is unique across products and packagings
        if (code !== existing.barcode) {
          const [otherPkg] = await db
            .select({ id: productPackagingsTable.id })
            .from(productPackagingsTable)
            .where(eq(productPackagingsTable.barcode, code));
          const [otherProd] = await db
            .select({ id: productsTable.id })
            .from(productsTable)
            .where(eq(productsTable.barcode, code));
          if ((otherPkg && otherPkg.id !== id) || otherProd) {
            res.status(409).json({ error: "هذا الباركود مستخدم بالفعل لمنتج أو عبوة أخرى", code: "DUPLICATE" });
            return;
          }
        }
        updateData.barcode = code;
      }
      if (containedUnits !== undefined) {
        const u = Number(containedUnits);
        if (!Number.isFinite(u) || u <= 0 || u > MAX_AMOUNT) {
          res.status(400).json({ error: "عدد الوحدات غير صالح" });
          return;
        }
        updateData.containedUnits = u;
      }
      if (salePriceLyd !== undefined) {
        const p = Number(salePriceLyd);
        if (!Number.isFinite(p) || p < 0 || p > MAX_AMOUNT) {
          res.status(400).json({ error: "سعر بيع العبوة غير صالح" });
          return;
        }
        updateData.salePriceLyd = p;
        updateData.salePriceUsd = p / (await getCurrentRate());
      }
      if (salePriceUsd !== undefined && !(salePriceLyd !== undefined && !(Number(salePriceUsd) > 0))) {
        const p = Number(salePriceUsd || 0);
        if (!Number.isFinite(p) || p < 0 || p > MAX_AMOUNT) {
          res.status(400).json({ error: "سعر بيع العبوة بالدولار غير صالح" });
          return;
        }
        updateData.salePriceUsd = p;
      }
      if (isDefaultSale !== undefined) updateData.isDefaultSale = isDefaultSale ? 1 : 0;
      if (Object.keys(updateData).length === 0) {
        res.status(400).json({ error: "لا توجد بيانات للتعديل", code: "NOTHING_TO_UPDATE" });
        return;
      }

      const [updated] = await db
        .update(productPackagingsTable)
        .set(updateData)
        .where(eq(productPackagingsTable.id, id))
        .returning();

      res.json(updated);
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Update packaging error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

// DELETE packaging
router.delete(
  "/packagings/:id",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (isNaN(id)) {
        res.status(400).json({ error: "معرف العبوة غير صالح" });
        return;
      }
      const [deleted] = await db
        .delete(productPackagingsTable)
        .where(eq(productPackagingsTable.id, id))
        .returning();
      if (!deleted) {
        res.status(404).json({ error: "العبوة غير موجودة" });
        return;
      }
      res.json({ success: true, message: "تم حذف العبوة بنجاح" });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Delete packaging error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

// GET lookup packaging by barcode
router.get(
  "/packagings/by-barcode/:barcode",
  requireAuth,
  async (req, res) => {
    try {
      const barcode = String(req.params.barcode || "").trim();
      if (!barcode) {
        res.status(400).json({ error: "الباركود مطلوب" });
        return;
      }

      const rows = await db
        .select({
          packaging: productPackagingsTable,
          product: productsTable,
        })
        .from(productPackagingsTable)
        .innerJoin(
          productsTable,
          eq(productPackagingsTable.productId, productsTable.id),
        )
        .where(eq(productPackagingsTable.barcode, barcode));

      if (rows.length === 0) {
        res.status(404).json({ error: "العبوة غير موجودة بهذا الباركود" });
        return;
      }

      res.json(rows[0]);
    } catch (err) {
      req.log.error({ err }, "Lookup packaging by barcode error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

export default router;
