import { Router } from "express";
import { db } from "@workspace/db";
import {
  stocktakingSessionsTable,
  stocktakingItemsTable,
  productsTable,
  warehousesTable,
} from "@workspace/db";
import { eq, sql, desc, and, inArray } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { logAudit } from "../audit.js";
import {
  resolveWarehouse,
  applyWarehouseStockDelta,
  getWarehouseStockMap,
} from "../lib/warehouseStock.js";
import { safeIsoString } from "./customers.js";
import { clientError } from "../lib/clientErrors.js";
import { MAX_AMOUNT } from "../lib/pricing.js";

const router = Router();

/** Optional text field: absent/null is fine, anything else must be a string. */
const isOptionalText = (v: unknown) => v === undefined || v === null || typeof v === "string";
/** A counted quantity: a finite number from 0 up to MAX_AMOUNT. */
const isCount = (n: number) => Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT;

// The count entered is the truth at the moment it is entered: each count (PUT item, scan, bulk
// fill) stores the warehouse stock of that moment as the item's system stock, and applying the
// session moves stock by (counted - system stock at count time), relatively. Sales or receipts
// between the start of the session and the count, or between the count and applying it, are then
// neither lost nor counted twice.

// Helper to recalculate and update session summary stats
async function recalculateSessionStats(sessionId: number) {
  const items = await db
    .select()
    .from(stocktakingItemsTable)
    .where(eq(stocktakingItemsTable.sessionId, sessionId));

  let countedItemsCount = 0;
  let matchedItemsCount = 0;
  let surplusItemsCount = 0;
  let shortageItemsCount = 0;
  let totalShortageLyd = 0;
  let totalSurplusLyd = 0;
  let netVarianceLyd = 0;
  let totalShortageUsd = 0;
  let totalSurplusUsd = 0;
  let netVarianceUsd = 0;

  for (const item of items) {
    if (item.isCounted === 1 && item.countedStock !== null) {
      countedItemsCount++;
      const diff = Number(item.difference || 0);
      const varLyd = Number(item.varianceCostLyd || 0);
      const varUsd = Number(item.varianceCostUsd || 0);

      netVarianceLyd += varLyd;
      netVarianceUsd += varUsd;

      if (Math.abs(diff) < 0.0001) {
        matchedItemsCount++;
      } else if (diff > 0) {
        surplusItemsCount++;
        totalSurplusLyd += varLyd;
        totalSurplusUsd += varUsd;
      } else {
        shortageItemsCount++;
        totalShortageLyd += Math.abs(varLyd);
        totalShortageUsd += Math.abs(varUsd);
      }
    }
  }

  const [updatedSession] = await db
    .update(stocktakingSessionsTable)
    .set({
      totalItemsCount: items.length,
      countedItemsCount,
      matchedItemsCount,
      surplusItemsCount,
      shortageItemsCount,
      totalShortageLyd: Math.round(totalShortageLyd * 100) / 100,
      totalSurplusLyd: Math.round(totalSurplusLyd * 100) / 100,
      netVarianceLyd: Math.round(netVarianceLyd * 100) / 100,
      totalShortageUsd: Math.round(totalShortageUsd * 100) / 100,
      totalSurplusUsd: Math.round(totalSurplusUsd * 100) / 100,
      netVarianceUsd: Math.round(netVarianceUsd * 100) / 100,
    })
    .where(eq(stocktakingSessionsTable.id, sessionId))
    .returning();

  return updatedSession;
}

// 1. GET /stocktaking - List all sessions
router.get("/stocktaking", requireAuth, async (req, res) => {
  try {
    const [sessions, warehouses] = await Promise.all([
      db
        .select()
        .from(stocktakingSessionsTable)
        .orderBy(desc(stocktakingSessionsTable.createdAt)),
      db.select().from(warehousesTable),
    ]);
    const whMap = new Map(warehouses.map((w) => [w.id, w.name]));

    res.json(
      sessions.map((s) => ({
        ...s,
        warehouseId: Number(s.warehouseId || 1),
        warehouseName: whMap.get(Number(s.warehouseId || 1)) ?? "المستودع الرئيسي",
        createdAt: safeIsoString(s.createdAt),
        completedAt: s.completedAt ? safeIsoString(s.completedAt) : null,
      }))
    );
  } catch (err) {
    req.log.error({ err }, "List stocktaking sessions error");
    res.status(500).json({ error: "Server error" });
  }
});

// 2. POST /stocktaking - Create new session and snapshot products
router.post("/stocktaking", requireAuth, requirePermission("inventory", "stocktaking"), async (req, res) => {
  const { title, type = "periodic", category = "all", notes = "", warehouseId } = req.body as {
    title?: string;
    type?: string;
    category?: string;
    notes?: string;
    warehouseId?: number;
  };

  if (typeof title !== "string" || !title.trim()) {
    res.status(400).json({ error: "عنوان جلسة الجرد مطلوب" });
    return;
  }
  if (typeof type !== "string" || typeof category !== "string" || !isOptionalText(notes)) {
    res.status(400).json({ error: "بيانات جلسة الجرد غير صالحة", code: "INVALID_INPUT" });
    return;
  }

  try {
    const whResolved = await resolveWarehouse(warehouseId, { requireActive: true });
    if ("error" in whResolved) {
      res.status(whResolved.status).json({ error: whResolved.error });
      return;
    }
    const targetWarehouseId = whResolved.warehouse.id;
    const targetWarehouseName = whResolved.warehouse.name;

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const randomCode = Math.floor(1000 + Math.random() * 9000);
    const sessionNumber = `ST-${dateStr}-${randomCode}`;

    // Get products matching category if filtered
    const products =
      category && category !== "all"
        ? await db.select().from(productsTable).where(eq(productsTable.category, category))
        : await db.select().from(productsTable);

    if (products.length === 0) {
      res.status(400).json({ error: "لا توجد منتجات مطابقة للبدء في جردها" });
      return;
    }

    const whStockMap = await getWarehouseStockMap(
      targetWarehouseId,
      products.map((p) => p.id),
    );
    const username = req.user?.username || "admin";

    // Insert session
    const [session] = await db
      .insert(stocktakingSessionsTable)
      .values({
        sessionNumber,
        title: title.trim(),
        type,
        category: category || "all",
        warehouseId: targetWarehouseId,
        status: "in_progress",
        notes: (notes ?? "").trim(),
        createdBy: username,
        totalItemsCount: products.length,
        countedItemsCount: 0,
        matchedItemsCount: 0,
        surplusItemsCount: 0,
        shortageItemsCount: 0,
        totalShortageLyd: 0,
        totalSurplusLyd: 0,
        netVarianceLyd: 0,
        totalShortageUsd: 0,
        totalSurplusUsd: 0,
        netVarianceUsd: 0,
      })
      .returning();

    // Insert all product items into stocktakingItemsTable in batches
    const itemsToInsert = products.map((prod) => ({
      sessionId: session.id,
      productId: prod.id,
      productName: prod.name,
      barcode: prod.barcode || "",
      category: prod.category || "",
      unit: prod.unit || "قطعة",
      costLyd: Number(prod.costLyd || 0),
      costUsd: Number(prod.costUsd || 0),
      sellPriceLyd: Number(prod.sellPriceLyd || 0),
      sellPriceUsd: Number(prod.sellPriceUsd || 0),
      systemStock: Number(whStockMap.get(prod.id) ?? 0),
      countedStock: null,
      difference: 0,
      varianceCostLyd: 0,
      varianceCostUsd: 0,
      isCounted: 0,
      notes: "",
    }));

    const chunkSize = 50;
    const batchStatements: any[] = [];
    for (let i = 0; i < itemsToInsert.length; i += chunkSize) {
      batchStatements.push(
        db.insert(stocktakingItemsTable).values(itemsToInsert.slice(i, i + chunkSize))
      );
    }
    if (batchStatements.length > 0) {
      await db.batch(batchStatements as any);
    }

    await logAudit({
      userId: req.user?.userId,
      username,
      action: "CREATE",
      entityType: "STOCKTAKING",
      entityId: session.id,
      description: `بدء جلسة جرد مخزون جديدة في "${targetWarehouseName}": ${session.title} (${sessionNumber}) بعدد أصناف ${products.length}`,
      metadata: { sessionId: session.id, sessionNumber, warehouseId: targetWarehouseId, type, category, totalItems: products.length },
    });

    res.status(201).json({
      ...session,
      warehouseId: targetWarehouseId,
      warehouseName: targetWarehouseName,
      createdAt: safeIsoString(session.createdAt),
      completedAt: null,
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create stocktaking session error");
    res.status(500).json({ error: "Server error" });
  }
});

// 3. GET /stocktaking/:id - Get session details and all items
router.get("/stocktaking/:id", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  try {
    const [session] = await db
      .select()
      .from(stocktakingSessionsTable)
      .where(eq(stocktakingSessionsTable.id, id));

    if (!session) {
      res.status(404).json({ error: "جلسة الجرد غير موجودة" });
      return;
    }

    const [items, whRows] = await Promise.all([
      db
        .select()
        .from(stocktakingItemsTable)
        .where(eq(stocktakingItemsTable.sessionId, id))
        .orderBy(stocktakingItemsTable.id),
      db
        .select({ name: warehousesTable.name })
        .from(warehousesTable)
        .where(eq(warehousesTable.id, Number(session.warehouseId || 1))),
    ]);

    res.json({
      ...session,
      warehouseId: Number(session.warehouseId || 1),
      warehouseName: whRows[0]?.name ?? "المستودع الرئيسي",
      createdAt: safeIsoString(session.createdAt),
      completedAt: session.completedAt ? safeIsoString(session.completedAt) : null,
      items: items.map((it) => ({
        ...it,
        updatedAt: safeIsoString(it.updatedAt),
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Get stocktaking session error");
    res.status(500).json({ error: "Server error" });
  }
});

// 4. PUT /stocktaking/:id - Update session metadata
router.put("/stocktaking/:id", requireAuth, requirePermission("inventory"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const { title, notes, type } = (req.body ?? {}) as {
    title?: string;
    notes?: string;
    type?: string;
  };
  if (![title, notes, type].every((v) => v === undefined || typeof v === "string") || (title !== undefined && !title.trim())) {
    res.status(400).json({ error: "بيانات جلسة الجرد غير صالحة", code: "INVALID_INPUT" });
    return;
  }
  if (title === undefined && notes === undefined && type === undefined) {
    res.status(400).json({ error: "لا توجد بيانات للتعديل", code: "NOTHING_TO_UPDATE" });
    return;
  }

  try {
    const [existing] = await db
      .select({ status: stocktakingSessionsTable.status })
      .from(stocktakingSessionsTable)
      .where(eq(stocktakingSessionsTable.id, id));

    if (!existing) {
      res.status(404).json({ error: "جلسة الجرد غير موجودة" });
      return;
    }
    if (existing.status === "completed") {
      res.status(400).json({ error: "لا يمكن تعديل جلسة جرد معتمدة ومكتملة" });
      return;
    }

    const [updated] = await db
      .update(stocktakingSessionsTable)
      .set({
        ...(title !== undefined ? { title: title.trim() } : {}),
        ...(notes !== undefined ? { notes: notes.trim() } : {}),
        ...(type !== undefined ? { type } : {}),
      })
      .where(eq(stocktakingSessionsTable.id, id))
      .returning();

    if (!updated) {
      res.status(404).json({ error: "جلسة الجرد غير موجودة" });
      return;
    }

    res.json({
      ...updated,
      createdAt: safeIsoString(updated.createdAt),
      completedAt: updated.completedAt ? safeIsoString(updated.completedAt) : null,
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Update stocktaking session error");
    res.status(500).json({ error: "Server error" });
  }
});

// 5. PUT /stocktaking/:id/items/:itemId - Update single item count
router.put("/stocktaking/:id/items/:itemId", requireAuth, requirePermission("inventory"), async (req, res) => {
  const sessionId = parseInt(req.params.id as string);
  const itemId = parseInt(req.params.itemId as string);

  if (isNaN(sessionId) || isNaN(itemId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const { countedStock, notes, isCounted } = (req.body ?? {}) as {
    countedStock?: number | null;
    notes?: string;
    isCounted?: number;
  };
  // A count is a quantity on the shelf: never negative, never text or Infinity
  if (countedStock !== undefined && countedStock !== null && !isCount(Number(countedStock))) {
    res.status(400).json({ error: "الكمية المعدودة غير صالحة", code: "INVALID_QUANTITY" });
    return;
  }
  if (!isOptionalText(notes)) {
    res.status(400).json({ error: "الملاحظات غير صالحة", code: "INVALID_INPUT" });
    return;
  }

  try {
    const [session] = await db
      .select({ status: stocktakingSessionsTable.status, warehouseId: stocktakingSessionsTable.warehouseId })
      .from(stocktakingSessionsTable)
      .where(eq(stocktakingSessionsTable.id, sessionId));

    if (!session) {
      res.status(404).json({ error: "جلسة الجرد غير موجودة" });
      return;
    }
    if (session.status === "completed") {
      res.status(400).json({ error: "لا يمكن تعديل أصناف جلسة جرد معتمدة ومكتملة" });
      return;
    }

    const [item] = await db
      .select()
      .from(stocktakingItemsTable)
      .where(
        and(
          eq(stocktakingItemsTable.id, itemId),
          eq(stocktakingItemsTable.sessionId, sessionId)
        )
      );

    if (!item) {
      res.status(404).json({ error: "الصنف غير موجود في الجلسة" });
      return;
    }

    let actualCountedStock = countedStock;
    let actualIsCounted = isCounted;
    let systemStock = item.systemStock;

    if (actualCountedStock !== undefined && actualCountedStock !== null) {
      actualCountedStock = Number(actualCountedStock);
      actualIsCounted = 1;
      // New count: compare it with the warehouse stock of this moment (see note at the top)
      const whNow = await getWarehouseStockMap(Number(session.warehouseId || 1), [item.productId]);
      systemStock = Number(whNow.get(item.productId) ?? 0);
    } else if (actualCountedStock === null) {
      actualIsCounted = 0;
    }

    // A notes-only update keeps the item's count and its difference
    const difference = (actualIsCounted ?? item.isCounted) === 1
      ? (actualCountedStock ?? item.countedStock ?? 0) - systemStock
      : 0;

    const varianceCostLyd = difference * item.costLyd;
    const varianceCostUsd = difference * item.costUsd;

    const [updatedItem] = await db
      .update(stocktakingItemsTable)
      .set({
        systemStock,
        countedStock: actualCountedStock !== undefined ? actualCountedStock : item.countedStock,
        isCounted: actualIsCounted !== undefined ? actualIsCounted : item.isCounted,
        difference,
        varianceCostLyd,
        varianceCostUsd,
        ...(typeof notes === "string" ? { notes: notes.trim() } : {}),
        updatedAt: sql`CURRENT_TIMESTAMP`,
      })
      .where(eq(stocktakingItemsTable.id, itemId))
      .returning();

    // Recalculate session totals
    const updatedSession = await recalculateSessionStats(sessionId);

    res.json({
      item: {
        ...updatedItem,
        updatedAt: safeIsoString(updatedItem.updatedAt),
      },
      session: {
        ...updatedSession,
        createdAt: safeIsoString(updatedSession.createdAt),
        completedAt: updatedSession.completedAt ? safeIsoString(updatedSession.completedAt) : null,
      },
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Update stocktaking item error");
    res.status(500).json({ error: "Server error" });
  }
});

// 6. POST /stocktaking/:id/scan - Quick barcode scan to increment/count
router.post("/stocktaking/:id/scan", requireAuth, requirePermission("inventory"), async (req, res) => {
  const sessionId = parseInt(req.params.id as string);
  if (isNaN(sessionId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const { barcode, quantity = 1 } = (req.body ?? {}) as {
    barcode?: string | number;
    quantity?: number;
  };

  // A scanner may hand over the code as a number; anything else is not a barcode
  const rawBarcode = typeof barcode === "string" ? barcode.trim()
    : typeof barcode === "number" && Number.isFinite(barcode) ? String(barcode)
    : "";
  if (!rawBarcode) {
    res.status(400).json({ error: "الباركود مطلوب" });
    return;
  }
  const scanQty = Number(quantity || 1);
  if (!isCount(scanQty) || scanQty === 0) {
    res.status(400).json({ error: "الكمية غير صالحة", code: "INVALID_QUANTITY" });
    return;
  }

  try {
    const [session] = await db
      .select({ status: stocktakingSessionsTable.status, warehouseId: stocktakingSessionsTable.warehouseId })
      .from(stocktakingSessionsTable)
      .where(eq(stocktakingSessionsTable.id, sessionId));

    if (!session) {
      res.status(404).json({ error: "جلسة الجرد غير موجودة" });
      return;
    }
    if (session.status === "completed") {
      res.status(400).json({ error: "لا يمكن تعديل أصناف جلسة جرد معتمدة ومكتملة" });
      return;
    }

    const items = await db
      .select()
      .from(stocktakingItemsTable)
      .where(eq(stocktakingItemsTable.sessionId, sessionId));

    const item = items.find(
      (it) =>
        it.barcode?.trim() === rawBarcode ||
        it.barcode?.trim() === rawBarcode.padStart(13, "0") ||
        rawBarcode === String(it.productId)
    );

    if (!item) {
      res.status(404).json({
        error: `لم يتم العثور على صنف بالباركود (${rawBarcode}) ضمن هذه الجلسة`,
      });
      return;
    }

    const currentCount = item.isCounted === 1 && item.countedStock !== null ? item.countedStock : 0;
    const newCountedStock = currentCount + scanQty;
    // Compare the count with the warehouse stock of this moment (see note at the top)
    const whNow = await getWarehouseStockMap(Number(session.warehouseId || 1), [item.productId]);
    const systemStock = Number(whNow.get(item.productId) ?? 0);
    const difference = newCountedStock - systemStock;
    const varianceCostLyd = difference * item.costLyd;
    const varianceCostUsd = difference * item.costUsd;

    const [updatedItem] = await db
      .update(stocktakingItemsTable)
      .set({
        systemStock,
        countedStock: newCountedStock,
        isCounted: 1,
        difference,
        varianceCostLyd,
        varianceCostUsd,
        updatedAt: sql`CURRENT_TIMESTAMP`,
      })
      .where(eq(stocktakingItemsTable.id, item.id))
      .returning();

    const updatedSession = await recalculateSessionStats(sessionId);

    res.json({
      success: true,
      scannedProduct: updatedItem.productName,
      item: {
        ...updatedItem,
        updatedAt: safeIsoString(updatedItem.updatedAt),
      },
      session: {
        ...updatedSession,
        createdAt: safeIsoString(updatedSession.createdAt),
        completedAt: updatedSession.completedAt ? safeIsoString(updatedSession.completedAt) : null,
      },
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Scan barcode stocktaking error");
    res.status(500).json({ error: "Server error" });
  }
});

// 7. POST /stocktaking/:id/bulk-update - Bulk quick helper operations
router.post("/stocktaking/:id/bulk-update", requireAuth, requirePermission("inventory"), async (req, res) => {
  const sessionId = parseInt(req.params.id as string);
  if (isNaN(sessionId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const { action } = req.body as {
    action: "set_uncounted_zero" | "set_uncounted_system" | "reset_all";
  };

  try {
    const [session] = await db
      .select({ status: stocktakingSessionsTable.status, warehouseId: stocktakingSessionsTable.warehouseId })
      .from(stocktakingSessionsTable)
      .where(eq(stocktakingSessionsTable.id, sessionId));

    if (!session) {
      res.status(404).json({ error: "جلسة الجرد غير موجودة" });
      return;
    }
    if (session.status === "completed") {
      res.status(400).json({ error: "لا يمكن تعديل أصناف جلسة جرد معتمدة ومكتملة" });
      return;
    }

    const items = await db
      .select()
      .from(stocktakingItemsTable)
      .where(eq(stocktakingItemsTable.sessionId, sessionId));

    // Items counted by this action are compared with the warehouse stock of this moment
    const uncounted = items.filter((it) => it.isCounted === 0 || it.countedStock === null);
    const whNow = action === "set_uncounted_zero" || action === "set_uncounted_system"
      ? await getWarehouseStockMap(Number(session.warehouseId || 1), uncounted.map((it) => it.productId))
      : new Map<number, number>();
    const stockNowOf = (productId: number) => Number(whNow.get(productId) ?? 0);

    const updateOps: any[] = [];
    if (action === "set_uncounted_zero") {
      for (const it of items) {
        if (it.isCounted === 0 || it.countedStock === null) {
          const sys = stockNowOf(it.productId);
          const diff = -sys;
          updateOps.push(
            db
              .update(stocktakingItemsTable)
              .set({
                systemStock: sys,
                countedStock: 0,
                isCounted: 1,
                difference: diff,
                varianceCostLyd: diff * it.costLyd,
                varianceCostUsd: diff * it.costUsd,
                updatedAt: sql`CURRENT_TIMESTAMP`,
              })
              .where(eq(stocktakingItemsTable.id, it.id))
          );
        }
      }
    } else if (action === "set_uncounted_system") {
      for (const it of items) {
        if (it.isCounted === 0 || it.countedStock === null) {
          const sys = stockNowOf(it.productId);
          updateOps.push(
            db
              .update(stocktakingItemsTable)
              .set({
                systemStock: sys,
                countedStock: sys,
                isCounted: 1,
                difference: 0,
                varianceCostLyd: 0,
                varianceCostUsd: 0,
                updatedAt: sql`CURRENT_TIMESTAMP`,
              })
              .where(eq(stocktakingItemsTable.id, it.id))
          );
        }
      }
    } else if (action === "reset_all") {
      for (const it of items) {
        updateOps.push(
          db
            .update(stocktakingItemsTable)
            .set({
              countedStock: null,
              isCounted: 0,
              difference: 0,
              varianceCostLyd: 0,
              varianceCostUsd: 0,
              updatedAt: sql`CURRENT_TIMESTAMP`,
            })
            .where(eq(stocktakingItemsTable.id, it.id))
        );
      }
    } else {
      res.status(400).json({ error: "إجراء غير معروف" });
      return;
    }

    if (updateOps.length > 0) {
      for (let i = 0; i < updateOps.length; i += 50) {
        await db.batch(updateOps.slice(i, i + 50) as any);
      }
    }

    const updatedSession = await recalculateSessionStats(sessionId);
    const updatedItems = await db
      .select()
      .from(stocktakingItemsTable)
      .where(eq(stocktakingItemsTable.sessionId, sessionId))
      .orderBy(stocktakingItemsTable.id);

    res.json({
      session: {
        ...updatedSession,
        createdAt: safeIsoString(updatedSession.createdAt),
        completedAt: updatedSession.completedAt ? safeIsoString(updatedSession.completedAt) : null,
      },
      items: updatedItems.map((it) => ({
        ...it,
        updatedAt: safeIsoString(it.updatedAt),
      })),
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Bulk update stocktaking error");
    res.status(500).json({ error: "Server error" });
  }
});

// 8. POST /stocktaking/:id/apply - Final reconciliation and stock apply
router.post("/stocktaking/:id/apply", requireAuth, requirePermission("inventory", "stocktaking"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  try {
    const [session] = await db
      .select()
      .from(stocktakingSessionsTable)
      .where(eq(stocktakingSessionsTable.id, id));

    if (!session) {
      res.status(404).json({ error: "جلسة الجرد غير موجودة" });
      return;
    }

    if (session.status === "completed") {
      res.status(400).json({ error: "هذه الجلسة تم اعتمادها وترحيلها مسبقاً" });
      return;
    }

    const items = await db
      .select()
      .from(stocktakingItemsTable)
      .where(eq(stocktakingItemsTable.sessionId, id));

    const targetWarehouseId = Number(session.warehouseId || 1);
    const [whRow] = await db
      .select({ name: warehousesTable.name })
      .from(warehousesTable)
      .where(eq(warehousesTable.id, targetWarehouseId));
    const targetWarehouseName = whRow?.name ?? "المستودع الرئيسي";

    const username = req.user?.username || "admin";
    const countedItems = items.filter((it) => it.isCounted === 1 && it.countedStock !== null);
    const productIds = countedItems.map((it) => it.productId);
    const prods = productIds.length
      ? await db.select({ id: productsTable.id, stock: productsTable.stock }).from(productsTable).where(inArray(productsTable.id, productIds))
      : [];
    const prodMap = new Map(prods.map((p) => [p.id, p]));

    const batchOps: any[] = [];
    let adjustedProductsCount = 0;

    for (const it of countedItems) {
      const prod = prodMap.get(it.productId);
      if (!prod) continue;
      const variance = Number(it.countedStock) - Number(it.systemStock);
      if (Math.abs(variance) > 1e-9) {
        batchOps.push(
          ...applyWarehouseStockDelta({
            warehouseId: targetWarehouseId,
            productId: it.productId,
            delta: variance,
            reason: "stocktake",
            refType: "stocktake",
            refId: id,
            createdBy: req.user?.username,
            note: `جرد (${targetWarehouseName}): النظام ${it.systemStock} — المعدود ${it.countedStock}`,
          }),
        );
        adjustedProductsCount++;
      }
    }

    // Mark session completed in the same atomic batch
    batchOps.push(
      db
        .update(stocktakingSessionsTable)
        .set({
          status: "completed",
          appliedBy: username,
          completedAt: sql`CURRENT_TIMESTAMP`,
        })
        .where(and(eq(stocktakingSessionsTable.id, id), eq(stocktakingSessionsTable.status, "in_progress")))
        .returning(),
    );

    const batchResults = await db.batch(batchOps as any);
    const updatedSession = (batchResults[batchResults.length - 1] as (typeof stocktakingSessionsTable.$inferSelect)[])[0] || {
      ...session,
      status: "completed",
      appliedBy: username,
      completedAt: new Date().toISOString(),
    };

    await logAudit({
      userId: req.user?.userId,
      username,
      action: "UPDATE",
      entityType: "STOCKTAKING",
      entityId: session.id,
      description: `اعتماد وترحيل تسوية الجرد في "${targetWarehouseName}": ${session.title} (${session.sessionNumber}). تم تعديل أرصدة ${adjustedProductsCount} منتج. صافي الفروقات: ${session.netVarianceLyd} د.ل`,
      metadata: {
        sessionId: session.id,
        sessionNumber: session.sessionNumber,
        warehouseId: targetWarehouseId,
        adjustedProductsCount,
        netVarianceLyd: session.netVarianceLyd,
        netVarianceUsd: session.netVarianceUsd,
      },
    });

    res.json({
      success: true,
      message: `تم اعتماد الجرد وترحيل أرصدة ${adjustedProductsCount} منتج بنجاح`,
      session: {
        ...updatedSession,
        warehouseId: targetWarehouseId,
        warehouseName: targetWarehouseName,
        createdAt: safeIsoString(updatedSession.createdAt),
        completedAt: safeIsoString(updatedSession.completedAt),
      },
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Apply stocktaking reconciliation error");
    res.status(500).json({ error: "Server error" });
  }
});

// 9. DELETE /stocktaking/:id - Delete session and its items
router.delete("/stocktaking/:id", requireAuth, requirePermission("inventory"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  try {
    const [session] = await db
      .select()
      .from(stocktakingSessionsTable)
      .where(eq(stocktakingSessionsTable.id, id));

    if (!session) {
      res.status(404).json({ error: "جلسة الجرد غير موجودة" });
      return;
    }

    await db.batch([
      db.delete(stocktakingItemsTable).where(eq(stocktakingItemsTable.sessionId, id)),
      db.delete(stocktakingSessionsTable).where(eq(stocktakingSessionsTable.id, id)),
    ]);

    await logAudit({
      userId: req.user?.userId,
      username: req.user?.username || "admin",
      action: "DELETE",
      entityType: "STOCKTAKING",
      entityId: id,
      description: `حذف جلسة جرد: ${session.title} (${session.sessionNumber})`,
      metadata: { sessionId: id, sessionNumber: session.sessionNumber },
    });

    res.json({ success: true, message: "تم حذف جلسة الجرد بنجاح" });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Delete stocktaking session error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
