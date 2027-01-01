import { Router } from "express";
import { db } from "@workspace/db";
import {
  requisitionsTable,
  requisitionItemsTable,
  productsTable,
  suppliersTable,
  purchasesTable,
  purchaseItemsTable,
  purchasePaymentAllocationsTable,
  companySettingsTable,
} from "@workspace/db";
import { eq, desc, lte, sql, inArray } from "drizzle-orm";
import { resolveWarehouse, applyWarehouseStockDelta } from "../lib/warehouseStock.js";
import { canSeeCosts, requireAuth, requirePermission } from "../middlewares/auth.js";
import { safeIsoString } from "./customers.js";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { resolveUnit } from "../lib/units.js";

const router = Router();

const isText = (v: unknown) => v === undefined || v === null || typeof v === "string";

/** Optional id from a body: undefined when absent/empty, null when invalid, else the integer. */
function optionalId(raw: unknown): number | undefined | null {
  if (raw === undefined || raw === null || raw === "" || raw === 0 || raw === "0") return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** 404 message when a referenced supplier/product id does not exist, else null. */
async function missingReference(supplierId?: number, productId?: number): Promise<string | null> {
  if (supplierId) {
    const [s] = await db.select({ id: suppliersTable.id }).from(suppliersTable).where(eq(suppliersTable.id, supplierId));
    if (!s) return "المورد غير موجود";
  }
  if (productId) {
    const [p] = await db.select({ id: productsTable.id }).from(productsTable).where(eq(productsTable.id, productId));
    if (!p) return "المنتج غير موجود";
  }
  return null;
}

router.get("/requisitions", requireAuth, requirePermission("requisitions"), async (req, res) => {
  try {
    const list = await db
      .select({
        id: requisitionsTable.id,
        title: requisitionsTable.title,
        notes: requisitionsTable.notes,
        status: requisitionsTable.status,
        supplierId: requisitionsTable.supplierId,
        purchaseId: requisitionsTable.purchaseId,
        createdAt: requisitionsTable.createdAt,
      })
      .from(requisitionsTable)
      .orderBy(desc(requisitionsTable.createdAt));

    res.json(list.map((r) => ({ ...r, createdAt: safeIsoString(r.createdAt) })));
  } catch (err) {
    req.log.error({ err }, "List requisitions error");
    res.status(500).json({ error: "Server error" });
  }
});

// Auto-generate replenishment requisition for low-stock items
router.post(
  "/requisitions/auto-replenish",
  requireAuth,
  requirePermission("requisitions"),
  async (req, res) => {
    try {
      // Find all products whose stock is <= minStock
      const lowStockProducts = await db
        .select()
        .from(productsTable)
        .where(sql`${productsTable.stock} <= ${productsTable.minStock}`);

      if (lowStockProducts.length === 0) {
        res.status(200).json({
          created: false,
          message: "جميع الأصناف في المخزون تتجاوز الحد الأدنى للطلب (لا توجد نواقص حالياً)",
        });
        return;
      }

      const dateStr = new Date().toLocaleDateString("ar-LY");
      const title = `طلب إعادة تموين تلقائي للنواقص (${dateStr})`;
      const notes = `تم التوليد آلياً لعدد ${lowStockProducts.length} صنف وصل للحد الأدنى لإعادة الطلب`;

      const newReqId = sql`(SELECT MAX(id) FROM requisitions)`;

      const itemValues = lowStockProducts.map((p) => {
        const curStock = Number(p.stock || 0);
        const minStk = Number(p.minStock || 5);
        const maxStk = Number(p.maxStock || minStk * 3);
        const multiple = Number(p.reorderMultiple || 1);

        let needed = Math.max(1, maxStk - curStock);
        if (multiple > 1) {
          needed = Math.ceil(needed / multiple) * multiple;
        }

        return {
          requisitionId: newReqId as any,
          name: p.name,
          quantity: needed,
          unit: p.unit || "قطعة",
          productId: p.id,
          supplierId: p.preferredSupplierId || null,
          estimatedCostLyd: Number(p.costLyd || 0),
          notes: `الرصيد الحالي: ${curStock} / الحد الأدنى: ${minStk}`,
        };
      });

      const [insertedReq] = await db.batch([
        db
          .insert(requisitionsTable)
          .values({
            title,
            notes,
            status: "pending",
          })
          .returning(),
        ...(itemValues.length > 0
          ? [db.insert(requisitionItemsTable).values(itemValues as any)]
          : []),
      ] as any);

      const created = (insertedReq as (typeof requisitionsTable.$inferSelect)[])[0];

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "نظام",
        action: "auto_replenish",
        entityType: "requisition",
        entityId: created.id,
        description: `توليد طلب إعادة تموين تلقائي #${created.id} يشمل ${itemValues.length} صنف ناقص`,
      });

      res.status(201).json({
        created: true,
        requisition: { ...created, createdAt: safeIsoString(created.createdAt) },
        itemsCount: itemValues.length,
      });
    } catch (err) {
      req.log.error({ err }, "Auto-replenish error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.post("/requisitions", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const { title, notes, supplierId } = req.body as {
    title: string;
    notes?: string;
    supplierId?: number;
  };
  if (typeof title !== "string" || !title.trim() || !isText(notes)) {
    res.status(400).json({ error: "العنوان مطلوب" });
    return;
  }
  const supId = optionalId(supplierId);
  if (supId === null) {
    res.status(400).json({ error: "معرف المورد غير صالح" });
    return;
  }
  try {
    const missing = await missingReference(supId);
    if (missing) {
      res.status(404).json({ error: missing });
      return;
    }
    const [req_] = await db
      .insert(requisitionsTable)
      .values({
        title: title.trim(),
        notes: notes?.trim() ?? "",
        status: "pending",
        supplierId: supId ?? null,
      })
      .returning();
    res.status(201).json({ ...req_, createdAt: safeIsoString(req_.createdAt) });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create requisition error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/requisitions/:id", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [req_] = await db
      .select()
      .from(requisitionsTable)
      .where(eq(requisitionsTable.id, id));
    if (!req_) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const items = await db
      .select()
      .from(requisitionItemsTable)
      .where(eq(requisitionItemsTable.requisitionId, id));
    res.json({ ...req_, createdAt: safeIsoString(req_.createdAt), items });
  } catch (err) {
    req.log.error({ err }, "Get requisition error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/requisitions/:id", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const { title, notes, status, supplierId } = req.body ?? {};
  try {
    const updateData: Partial<typeof requisitionsTable.$inferInsert> = {};
    if (title !== undefined) updateData.title = String(title).trim();
    if (notes !== undefined) updateData.notes = String(notes).trim();
    if (status !== undefined) updateData.status = String(status);
    if (supplierId !== undefined) {
      const supId = optionalId(supplierId);
      if (supId === null) {
        res.status(400).json({ error: "معرف المورد غير صالح" });
        return;
      }
      const missing = await missingReference(supId);
      if (missing) {
        res.status(404).json({ error: missing });
        return;
      }
      updateData.supplierId = supId ?? null;
    }
    if (Object.keys(updateData).length === 0) {
      res.status(400).json({ error: "لا توجد بيانات للتعديل", code: "NOTHING_TO_UPDATE" });
      return;
    }

    const [updated] = await db
      .update(requisitionsTable)
      .set(updateData)
      .where(eq(requisitionsTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json({ ...updated, createdAt: safeIsoString(updated.createdAt) });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Update requisition error");
    res.status(500).json({ error: "Server error" });
  }
});

// 1-Click PO Conversion: convert requisition into confirmed purchase order
router.post(
  "/requisitions/:id/convert-to-purchase",
  requireAuth,
  requirePermission("purchases", "can_create_purchase"),
  async (req, res) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      if (isNaN(id)) {
        res.status(400).json({ error: "معرف الطلب غير صالح" });
        return;
      }

      const [requisition] = await db
        .select()
        .from(requisitionsTable)
        .where(eq(requisitionsTable.id, id));
      if (!requisition) {
        res.status(404).json({ error: "طلب الشراء غير موجود" });
        return;
      }

      if (requisition.status === "converted") {
        res.status(400).json({
          error: `تم تحويل هذا الطلب مسبقاً إلى فاتورة مشتريات #${requisition.purchaseId}`,
        });
        return;
      }

      const reqItems = await db
        .select()
        .from(requisitionItemsTable)
        .where(eq(requisitionItemsTable.requisitionId, id));
      if (reqItems.length === 0) {
        res.status(400).json({ error: "الطلب لا يحتوي على أصناف لتحويلها" });
        return;
      }

      // Link items with product records
      const productIds = reqItems
        .map((i) => i.productId)
        .filter((pid): pid is number => pid != null && pid > 0);
      const productRows = productIds.length
        ? await db.select().from(productsTable).where(inArray(productsTable.id, productIds))
        : [];
      const productMap = new Map(productRows.map((p) => [p.id, p]));

      // Determine supplier (an explicit supplier that does not exist is an error, never another supplier)
      const bodySupplierId = optionalId(req.body?.supplierId);
      if (bodySupplierId === null) {
        res.status(400).json({ error: "معرف المورد غير صالح" });
        return;
      }
      if (bodySupplierId) {
        const missing = await missingReference(bodySupplierId);
        if (missing) {
          res.status(404).json({ error: missing, code: "SUPPLIER_NOT_FOUND" });
          return;
        }
      }
      let finalSupplierId = bodySupplierId ?? requisition.supplierId;
      if (!finalSupplierId) {
        // Fallback: pick first item's supplier or first supplier in DB
        const itemWithSup = reqItems.find((i) => i.supplierId != null);
        if (itemWithSup?.supplierId) {
          finalSupplierId = itemWithSup.supplierId;
        } else {
          const [firstSup] = await db.select().from(suppliersTable).limit(1);
          if (firstSup) finalSupplierId = firstSup.id;
          else {
            const [newSup] = await db.insert(suppliersTable).values({
              name: "مورد عام",
              contact: "0910000000",
            }).returning();
            finalSupplierId = newSup.id;
          }
        }
      }

      const [settings] = await db
        .select()
        .from(companySettingsTable)
        .where(eq(companySettingsTable.id, 1));
      const usdRate = Number((settings as any)?.usd_exchange_rate || 7.0);

      let totalPurchaseLyd = 0;
      const purchaseLines: {
        productId: number;
        quantity: number;
        unitCostLyd: number;
        unitCostUsd: number;
      }[] = [];

      for (const item of reqItems) {
        let p = item.productId ? productMap.get(item.productId) : undefined;
        if (!p) {
          // Attempt match by name
          const [found] = await db
            .select()
            .from(productsTable)
            .where(eq(productsTable.name, item.name))
            .limit(1);
          p = found;
        }
        if (!p) {
          // Product does not exist: create it on the fly
          const [createdProd] = await db
            .insert(productsTable)
            .values({
              name: item.name,
              category: "عام",
              unit: (await resolveUnit(item.unit)) ?? "قطعة",
              costLyd: Number(item.estimatedCostLyd || 0),
              costUsd: usdRate > 0 ? Number(item.estimatedCostLyd || 0) / usdRate : 0,
              sellPriceLyd: Number(item.estimatedCostLyd || 0) * 1.25,
              stock: 0,
              minStock: 5,
            })
            .returning();
          p = createdProd;
        }

        const qty = Number(item.quantity || 1);
        if (!Number.isFinite(qty) || qty <= 0) {
          res.status(400).json({ error: `كمية الصنف "${item.name}" في الطلب غير صالحة` });
          return;
        }
        const costLyd = Number(item.estimatedCostLyd || p.costLyd || 0);
        const costUsd = usdRate > 0 ? costLyd / usdRate : 0;
        totalPurchaseLyd += qty * costLyd;

        purchaseLines.push({
          productId: p.id,
          quantity: qty,
          unitCostLyd: costLyd,
          unitCostUsd: costUsd,
        });
      }

      const totalPurchaseUsd = usdRate > 0 ? totalPurchaseLyd / usdRate : 0;
      const newPurchaseId = sql`(SELECT MAX(id) FROM purchases)`;
      // Credit held with the supplier pays this purchase first, like any purchase (rule 8)
      const [supplierRow] = await db.select().from(suppliersTable).where(eq(suppliersTable.id, finalSupplierId as number));
      const creditUsedLyd = Math.round(Math.max(0, Math.min(Number(supplierRow?.creditLyd ?? 0), totalPurchaseLyd)) * 100) / 100;
      const whResolved = await resolveWarehouse(req.body?.warehouseId, { requireActive: true });
      if ("error" in whResolved) {
        res.status(whResolved.status).json({ error: whResolved.error });
        return;
      }
      const targetWarehouseId = whResolved.warehouse.id;

      // Atomic purchase creation and stock update (Rule 1, Rule 2, Rule 3)
      const [insertedPurchase] = await db.batch([
        // 1. Insert Purchase
        db
          .insert(purchasesTable)
          .values({
            createdAt: new Date().toISOString(),
            supplierId: finalSupplierId,
            totalLyd: totalPurchaseLyd,
            totalUsd: totalPurchaseUsd,
            paidLyd: creditUsedLyd,
            paidUsd: usdRate > 0 ? creditUsedLyd / usdRate : 0,
            exchangeRate: usdRate,
            taxLyd: 0,
            warehouseId: targetWarehouseId,
          })
          .returning(),

        // 2. Insert Purchase Items
        ...purchaseLines.map((line) =>
          db.insert(purchaseItemsTable).values({
            purchaseId: newPurchaseId as any,
            productId: line.productId,
            quantity: line.quantity,
            unitCost: line.unitCostLyd,
            costCurrency: "LYD",
            unitCostLyd: line.unitCostLyd,
            unitCostUsd: line.unitCostUsd,
          }),
        ),

        // 3. Update Warehouse & Product Stock & Stock Movement (Rule 2 & 3)
        ...purchaseLines.flatMap((line) =>
          applyWarehouseStockDelta({
            warehouseId: targetWarehouseId,
            productId: line.productId,
            delta: line.quantity,
            extraProductFields: { costLyd: line.unitCostLyd },
            reason: "purchase",
            refType: "purchase",
            refId: newPurchaseId,
            createdBy: req.user?.username,
            note: `توريد مشتريات محولة من طلب شراء #${id}`,
          }),
        ),

        // 4. Update Requisition status
        db
          .update(requisitionsTable)
          .set({
            status: "converted",
            purchaseId: newPurchaseId as any,
          })
          .where(eq(requisitionsTable.id, id)),

        // 5. Consume supplier credit (same records as POST /purchases)
        ...(creditUsedLyd > 0
          ? [
              db
                .update(suppliersTable)
                .set({ creditLyd: sql`MAX(0, ${suppliersTable.creditLyd} - ${creditUsedLyd})` })
                .where(eq(suppliersTable.id, finalSupplierId as number)),
              db.insert(purchasePaymentAllocationsTable).values({
                paymentId: null,
                purchaseId: newPurchaseId as any,
                supplierId: finalSupplierId as number,
                amountLyd: creditUsedLyd,
                amountUsd: usdRate > 0 ? creditUsedLyd / usdRate : 0,
                allocatedBy: "supplier_credit",
              }),
            ]
          : []),
      ] as any);

      const createdPurchase = (insertedPurchase as (typeof purchasesTable.$inferSelect)[])[0];

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "مستخدم",
        action: "convert_requisition_to_purchase",
        entityType: "purchase",
        entityId: createdPurchase.id,
        description: `تحويل طلب الشراء #${id} إلى فاتورة مشتريات #${createdPurchase.id} بإجمالي ${totalPurchaseLyd} د.ل`,
      });

      res.status(201).json({
        success: true,
        purchaseId: createdPurchase.id,
        totalLyd: totalPurchaseLyd,
        message: `تم تحويل الطلب #${id} إلى فاتورة مشتريات #${createdPurchase.id} بنجاح`,
      });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Convert requisition to purchase error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.delete("/requisitions/:id", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    await db
      .delete(requisitionItemsTable)
      .where(eq(requisitionItemsTable.requisitionId, id));
    await db.delete(requisitionsTable).where(eq(requisitionsTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete requisition error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/requisitions/:id/items", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const requisitionId = parseInt(req.params.id as string, 10);
  if (isNaN(requisitionId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const { name, quantity, unit, notes, productId, supplierId, estimatedCostLyd } = req.body ?? {};
  if (typeof name !== "string" || !name.trim() || !isText(notes) || !isText(unit)) {
    res.status(400).json({ error: "اسم الصنف مطلوب" });
    return;
  }
  const qty = quantity === undefined || quantity === null || quantity === "" ? 1 : Number(quantity);
  const cost = Number(estimatedCostLyd || 0);
  const prodId = optionalId(productId);
  const supId = optionalId(supplierId);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(cost) || cost < 0 || prodId === null || supId === null) {
    res.status(400).json({ error: "الكمية أو التكلفة أو المعرفات غير صالحة" });
    return;
  }
  try {
    const missing = await missingReference(supId, prodId);
    if (missing) {
      res.status(404).json({ error: missing });
      return;
    }
    const [item] = await db
      .insert(requisitionItemsTable)
      .values({
        requisitionId,
        name: name.trim(),
        quantity: qty,
        unit: unit ?? "قطعة",
        notes: notes?.trim() ?? "",
        productId: prodId ?? null,
        supplierId: supId ?? null,
        estimatedCostLyd: cost,
      })
      .returning();
    res.status(201).json(item);
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Add requisition item error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/requisitions/items/:id", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const { name, quantity, unit, notes, productId, supplierId, estimatedCostLyd } = req.body ?? {};
  const qty = quantity !== undefined ? Number(quantity) : undefined;
  // An editor who cannot see costs has no real estimate to send back, so the stored one is kept
  const cost = estimatedCostLyd !== undefined && canSeeCosts(req.user) ? Number(estimatedCostLyd) : undefined;
  const prodId = productId !== undefined ? optionalId(productId) : undefined;
  const supId = supplierId !== undefined ? optionalId(supplierId) : undefined;
  if (
    (name !== undefined && (typeof name !== "string" || !name.trim())) ||
    !isText(notes) || !isText(unit) ||
    (qty !== undefined && (!Number.isFinite(qty) || qty <= 0)) ||
    (cost !== undefined && (!Number.isFinite(cost) || cost < 0)) ||
    prodId === null || supId === null
  ) {
    res.status(400).json({ error: "بيانات الصنف غير صالحة" });
    return;
  }
  const set = {
    ...(name !== undefined ? { name: name.trim() } : {}),
    ...(qty !== undefined ? { quantity: qty } : {}),
    ...(unit !== undefined ? { unit: String(unit ?? "قطعة") } : {}),
    ...(notes !== undefined ? { notes: notes?.trim() ?? "" } : {}),
    ...(productId !== undefined ? { productId: prodId ?? null } : {}),
    ...(supplierId !== undefined ? { supplierId: supId ?? null } : {}),
    ...(cost !== undefined ? { estimatedCostLyd: cost } : {}),
  };
  if (Object.keys(set).length === 0) {
    res.status(400).json({ error: "لا توجد بيانات للتعديل", code: "NOTHING_TO_UPDATE" });
    return;
  }
  try {
    const missing = await missingReference(supId ?? undefined, prodId ?? undefined);
    if (missing) {
      res.status(404).json({ error: missing });
      return;
    }
    const [updated] = await db
      .update(requisitionItemsTable)
      .set(set)
      .where(eq(requisitionItemsTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json(updated);
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Update requisition item error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/requisitions/items/:id", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const id = parseInt(req.params.id as string, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    await db
      .delete(requisitionItemsTable)
      .where(eq(requisitionItemsTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete requisition item error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
