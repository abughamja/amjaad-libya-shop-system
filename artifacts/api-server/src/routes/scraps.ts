import { Router } from "express";
import { db } from "@workspace/db";
import {
  stockScrapsTable,
  productsTable,
  expensesTable,
  warehousesTable,
} from "@workspace/db";
import { eq, desc, sql, and, gte, lte, like } from "drizzle-orm";
import {
  resolveWarehouse,
  applyWarehouseStockDelta,
  getWarehouseStockMap,
} from "../lib/warehouseStock.js";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { getCurrentRate, round2 } from "../lib/pricing.js";

const router = Router();

// GET all scrap records with product info
router.get("/scraps", requireAuth, requirePermission("inventory"), async (req, res) => {
  try {
    const { search, reason, startDate, endDate } = req.query as {
      search?: string;
      reason?: string;
      startDate?: string;
      endDate?: string;
    };

    const conditions = [];
    if (reason && reason !== "ALL") {
      conditions.push(eq(stockScrapsTable.reason, reason));
    }
    if (startDate) {
      conditions.push(gte(stockScrapsTable.createdAt, startDate));
    }
    if (endDate) {
      conditions.push(lte(stockScrapsTable.createdAt, `${endDate}T23:59:59.999Z`));
    }

    const queryBuilder = db
      .select({
        id: stockScrapsTable.id,
        scrapNumber: stockScrapsTable.scrapNumber,
        productId: stockScrapsTable.productId,
        productName: productsTable.name,
        productBarcode: productsTable.barcode,
        productUnit: productsTable.unit,
        quantity: stockScrapsTable.quantity,
        unitCostLyd: stockScrapsTable.unitCostLyd,
        totalLossLyd: stockScrapsTable.totalLossLyd,
        reason: stockScrapsTable.reason,
        notes: stockScrapsTable.notes,
        approvedBy: stockScrapsTable.approvedBy,
        warehouseId: stockScrapsTable.warehouseId,
        warehouseName: warehousesTable.name,
        createdAt: stockScrapsTable.createdAt,
      })
      .from(stockScrapsTable)
      .innerJoin(productsTable, eq(stockScrapsTable.productId, productsTable.id))
      .leftJoin(warehousesTable, eq(stockScrapsTable.warehouseId, warehousesTable.id))
      .orderBy(desc(stockScrapsTable.createdAt));

    let rows = await (conditions.length > 0
      ? queryBuilder.where(and(...conditions))
      : queryBuilder);

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      rows = rows.filter(
        (r) =>
          r.scrapNumber?.toLowerCase().includes(q) ||
          r.productName?.toLowerCase().includes(q) ||
          r.productBarcode?.toLowerCase().includes(q) ||
          r.notes?.toLowerCase().includes(q),
      );
    }

    res.json(rows);
  } catch (err) {
    req.log.error({ err }, "List scraps error");
    res.status(500).json({ error: "Server error" });
  }
});

// GET scrap summary statistics
router.get(
  "/scraps/summary",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    try {
      const allScraps = await db.select().from(stockScrapsTable);
      const totalCount = allScraps.length;
      const totalLossLyd = allScraps.reduce(
        (sum, s) => sum + Number(s.totalLossLyd || 0),
        0,
      );

      const byReason: Record<string, { count: number; lossLyd: number }> = {};
      for (const s of allScraps) {
        const r = s.reason || "أخرى";
        if (!byReason[r]) {
          byReason[r] = { count: 0, lossLyd: 0 };
        }
        byReason[r].count += 1;
        byReason[r].lossLyd += Number(s.totalLossLyd || 0);
      }

      res.json({
        totalCount,
        totalLossLyd: Math.round(totalLossLyd * 100) / 100,
        byReason,
      });
    } catch (err) {
      req.log.error({ err }, "Get scrap summary error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

// POST record new stock scrap / damage write-off
router.post(
  "/scraps",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    try {
      const { productId, quantity, reason, notes } = req.body;

      const pId = Number(productId);
      if (isNaN(pId)) {
        res.status(400).json({ error: "معرف المنتج غير صالح" });
        return;
      }

      const scrapQty = Number(quantity);
      if (!Number.isFinite(scrapQty) || scrapQty <= 0) {
        res.status(400).json({ error: "الكمية المراد إتلافها يجب أن تكون أكبر من صفر" });
        return;
      }

      const [product] = await db
        .select()
        .from(productsTable)
        .where(eq(productsTable.id, pId));
      if (!product) {
        res.status(404).json({ error: "المنتج غير موجود" });
        return;
      }

      const whResolved = await resolveWarehouse(req.body.warehouseId, { requireActive: true });
      if ("error" in whResolved) {
        res.status(whResolved.status).json({ error: whResolved.error });
        return;
      }
      const targetWarehouseId = whResolved.warehouse.id;
      const targetWarehouseName = whResolved.warehouse.name;

      const whStockMap = await getWarehouseStockMap(targetWarehouseId, [pId]);
      const currentWhStock = whStockMap.get(pId) ?? 0;
      if (scrapQty > currentWhStock + 1e-9) {
        res.status(400).json({
          error: `الكمية المراد إتلافها (${scrapQty}) أكبر من الرصيد المتوفر في "${targetWarehouseName}" (${currentWhStock})`,
          code: "INSUFFICIENT_STOCK",
        });
        return;
      }

      const cleanReason = String(reason || "EXPIRED").trim();
      const cleanNotes = String(notes || "").trim();
      const unitCost = Number(product.costLyd || 0);
      const totalLossLyd = Math.round(scrapQty * unitCost * 100) / 100;
      const approvedBy = req.user?.username || "مدير النظام";
      const rate = await getCurrentRate();

      const scrapSeq = Date.now().toString().slice(-6);
      const scrapNumber = `SCRAP-${new Date().getFullYear()}-${scrapSeq}`;

      const newScrapId = sql`(SELECT MAX(id) FROM stock_scraps)`;
      const newExpenseId = sql`(SELECT MAX(id) FROM expenses)`;

      // Atomic execution via db.batch (Rule 1, Rule 2, Rule 3)
      const batchResults = await db.batch([
        // 1. Record loss expense in accounting P&L (non-cash inventory loss). It goes first so the
        //    scrap below links to this expense through (SELECT MAX(id) FROM expenses).
        db.insert(expensesTable).values({
          createdAt: new Date().toISOString(),
          description: `خسائر إتلاف مخزون (${targetWarehouseName}): ${product.name} (${scrapQty} ${product.unit}) - ${cleanReason}`,
          amountLyd: totalLossLyd,
          amountUsd: round2(totalLossLyd / rate),
          exchangeRate: rate,
          category: "خسائر وتوالف",
        }),

        // 2. Insert scrap record
        db
          .insert(stockScrapsTable)
          .values({
            scrapNumber,
            productId: pId,
            quantity: scrapQty,
            unitCostLyd: unitCost,
            totalLossLyd,
            reason: cleanReason,
            notes: cleanNotes,
            approvedBy,
            expenseId: newExpenseId as any,
            warehouseId: targetWarehouseId,
          })
          .returning(),

        // 3 & 4. Relative warehouse stock deduction + total stock sync + movement log
        ...applyWarehouseStockDelta({
          warehouseId: targetWarehouseId,
          productId: pId,
          delta: -scrapQty,
          reason: "scrap",
          refType: "stock_scrap",
          refId: newScrapId,
          createdBy: approvedBy,
          note: `إهلاك وهالك مخزني (${targetWarehouseName}): ${cleanReason}${cleanNotes ? ` - ${cleanNotes}` : ""}`,
        }),
      ] as any);

      const scrapRecord = (batchResults[1] as (typeof stockScrapsTable.$inferSelect)[])[0];

      void logAudit({
        userId: req.user?.userId,
        username: approvedBy,
        action: "stock_scrap",
        entityType: "product",
        entityId: pId,
        description: `إتلاف ${scrapQty} ${product.unit} من "${product.name}" في "${targetWarehouseName}" (رقم السجل: ${scrapNumber})`,
        metadata: { warehouseId: targetWarehouseId, scrapNumber, quantity: scrapQty, totalLossLyd },
      });

      res.status(201).json({ ...scrapRecord, warehouseName: targetWarehouseName });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Create stock scrap error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

export default router;
