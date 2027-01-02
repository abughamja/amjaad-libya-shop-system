import { Router } from "express";
import { db } from "@workspace/db";
import {
  purchasesTable,
  purchaseItemsTable,
  purchaseLandedCostsTable,
  purchaseLandedCostLinesTable,
  productsTable,
  vaultsTable,
  transactionsTable,
} from "@workspace/db";
import { eq, desc, sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { getCurrentRate } from "../lib/pricing.js";
import { shiftMoves } from "../lib/vaults.js";

const router = Router();

function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

// GET landed costs for a specific purchase
router.get(
  "/purchases/:purchaseId/landed-costs",
  requireAuth,
  requirePermission("purchases"),
  async (req, res) => {
    try {
      const purchaseId = parseInt(req.params.purchaseId as string, 10);
      if (isNaN(purchaseId)) {
        res.status(400).json({ error: "معرف فاتورة الشراء غير صالح" });
        return;
      }

      const costs = await db
        .select()
        .from(purchaseLandedCostsTable)
        .where(eq(purchaseLandedCostsTable.purchaseId, purchaseId))
        .orderBy(desc(purchaseLandedCostsTable.createdAt));

      const costIds = costs.map((c) => c.id);
      let lines: (typeof purchaseLandedCostLinesTable.$inferSelect)[] = [];
      if (costIds.length > 0) {
        lines = await db
          .select()
          .from(purchaseLandedCostLinesTable)
          .where(sql`${purchaseLandedCostLinesTable.landedCostId} IN ${costIds}`);
      }

      const linesByCostId = new Map<number, typeof lines>();
      for (const line of lines) {
        const arr = linesByCostId.get(line.landedCostId) || [];
        arr.push(line);
        linesByCostId.set(line.landedCostId, arr);
      }

      const result = costs.map((c) => ({
        ...c,
        lines: linesByCostId.get(c.id) || [],
      }));

      res.json(result);
    } catch (err) {
      req.log.error({ err }, "Get purchase landed costs error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

// POST allocate landed costs on a purchase
router.post(
  "/purchases/:purchaseId/landed-costs",
  requireAuth,
  requirePermission("purchases"),
  async (req, res) => {
    try {
      const purchaseId = parseInt(req.params.purchaseId as string, 10);
      if (isNaN(purchaseId)) {
        res.status(400).json({ error: "معرف فاتورة الشراء غير صالح" });
        return;
      }

      const [purchase] = await db
        .select()
        .from(purchasesTable)
        .where(eq(purchasesTable.id, purchaseId));
      if (!purchase) {
        res.status(404).json({ error: "فاتورة الشراء غير موجودة" });
        return;
      }

      const items = await db
        .select()
        .from(purchaseItemsTable)
        .where(eq(purchaseItemsTable.purchaseId, purchaseId));
      if (items.length === 0) {
        res.status(400).json({ error: "فاتورة الشراء لا تحتوي على أصناف لتوزيع التكاليف عليها" });
        return;
      }

      const { costType, amountLyd, allocationMethod, vaultId, notes } = req.body;

      const totalLandedCost = Number(amountLyd);
      if (!Number.isFinite(totalLandedCost) || totalLandedCost <= 0) {
        res.status(400).json({ error: "مبلغ التكلفة الإضافية يجب أن يكون أكبر من صفر" });
        return;
      }

      const cleanCostType = String(costType || "شحن وجمارك").trim();
      const cleanMethod: "by_value" | "by_quantity" =
        String(allocationMethod).toLowerCase() === "by_quantity" ? "by_quantity" : "by_value";
      const cleanNotes = String(notes || "").trim();
      const targetVaultId = vaultId ? Number(vaultId) : null;
      if (targetVaultId !== null) {
        const [vault] = Number.isInteger(targetVaultId)
          ? await db.select({ id: vaultsTable.id }).from(vaultsTable).where(eq(vaultsTable.id, targetVaultId))
          : [];
        if (!vault) {
          res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
          return;
        }
      }

      // 1. Calculate weights and penny-rounding allocation
      let totalWeight = 0;
      const weights = items.map((item) => {
        const qty = Number(item.quantity || 1);
        const cost = Number(item.unitCostLyd || 0);
        const w = cleanMethod === "by_quantity" ? qty : qty * cost;
        totalWeight += w;
        return { item, qty, cost, weight: w };
      });

      if (totalWeight <= 0) {
        // Fallback: equal weight
        totalWeight = items.length;
        for (const w of weights) w.weight = 1;
      }

      let runningAllocated = 0;
      const allocations = weights.map((w, index) => {
        const isLast = index === weights.length - 1;
        let allocatedLyd = 0;
        if (isLast) {
          // Last item absorbs penny rounding differences
          allocatedLyd = round2(totalLandedCost - runningAllocated);
        } else {
          allocatedLyd = round2((w.weight / totalWeight) * totalLandedCost);
          runningAllocated += allocatedLyd;
        }

        const extraCostPerUnit = allocatedLyd / w.qty;
        const adjustedUnitCostLyd = round2(w.cost + extraCostPerUnit);

        return {
          purchaseItemId: w.item.id,
          productId: w.item.productId,
          qty: w.qty,
          allocatedLyd,
          previousUnitCostLyd: w.cost,
          adjustedUnitCostLyd,
        };
      });

      // 2. Fetch products to compute new Moving Weighted Average Cost (AVCO)
      const productIds = items.map((i) => i.productId);
      const productRows = await db
        .select()
        .from(productsTable)
        .where(sql`${productsTable.id} IN ${productIds}`);
      const productMap = new Map(productRows.map((p) => [p.id, p]));

      const rate = await getCurrentRate();
      const newLandedCostId = sql`(SELECT MAX(id) FROM purchase_landed_costs)`;

      // 3. Prepare atomic db.batch
      const batchOps: any[] = [
        // Insert main landed cost record
        db
          .insert(purchaseLandedCostsTable)
          .values({
            purchaseId,
            costType: cleanCostType,
            amountLyd: totalLandedCost,
            allocationMethod: cleanMethod,
            vaultId: targetVaultId,
            notes: cleanNotes,
          })
          .returning(),
      ];

      // Insert line allocations
      for (const alloc of allocations) {
        batchOps.push(
          db.insert(purchaseLandedCostLinesTable).values({
            landedCostId: newLandedCostId as any,
            purchaseItemId: alloc.purchaseItemId,
            productId: alloc.productId,
            allocatedLyd: alloc.allocatedLyd,
            previousUnitCostLyd: alloc.previousUnitCostLyd,
            adjustedUnitCostLyd: alloc.adjustedUnitCostLyd,
          }),
        );

        // Update purchase item unit cost
        batchOps.push(
          db
            .update(purchaseItemsTable)
            .set({
              unitCostLyd: alloc.adjustedUnitCostLyd,
              unitCost: alloc.adjustedUnitCostLyd,
            })
            .where(eq(purchaseItemsTable.id, alloc.purchaseItemId)),
        );

        // Update Product AVCO (Moving Weighted Average Cost). The purchased units are already in
        // products.stock, so the freight is added to the value on hand without counting them twice;
        // units of this purchase that were already sold carry no freight into stock.
        const prod = productMap.get(alloc.productId);
        if (prod) {
          const qOnHand = Math.max(0, Number(prod.stock || 0));
          const cOld = Number(prod.costLyd || 0);
          const unitsHere = Math.min(qOnHand, alloc.qty);
          const newAvcoCost = qOnHand > 0
            ? round2((qOnHand * cOld + (alloc.allocatedLyd / alloc.qty) * unitsHere) / qOnHand)
            : alloc.adjustedUnitCostLyd;
          // The dollar cost carries the freight too: prices are recomputed from it at the next dollar change,
          // and the freight would be forgotten
          const oldUsd = Number(prod.costUsd || 0) > 0 ? Number(prod.costUsd) : cOld / rate;
          const addedUsd = qOnHand > 0 ? ((alloc.allocatedLyd / alloc.qty) * unitsHere) / qOnHand / rate : alloc.allocatedLyd / alloc.qty / rate;
          const newCostUsd = Math.round((oldUsd + addedUsd) * 1e6) / 1e6;
          prod.costLyd = newAvcoCost; // a second line of the same product builds on this cost
          prod.costUsd = newCostUsd;

          batchOps.push(
            db
              .update(productsTable)
              .set({ costLyd: newAvcoCost, costUsd: newCostUsd })
              .where(eq(productsTable.id, alloc.productId)),
          );
        }
      }

      // If vaultId provided, deduct cash from vault & log cash out transaction
      if (targetVaultId) {
        batchOps.push(
          db
            .update(vaultsTable)
            .set({ balance: sql`${vaultsTable.balance} - ${totalLandedCost}` })
            .where(eq(vaultsTable.id, targetVaultId)),
        );

        batchOps.push(
          db.insert(transactionsTable).values({
            type: "CASH_OUT",
            amount: totalLandedCost,
            amountLyd: totalLandedCost,
            amountUsd: totalLandedCost / rate,
            exchangeRate: rate,
            vaultId: targetVaultId,
            currency: "LYD",
            description: `تكاليف شحن/جمارك (Landed Cost) لفاتورة مشتريات #${purchaseId} - ${cleanCostType}`,
          }),
        );
      }

      if (targetVaultId) batchOps.push(...(await shiftMoves(targetVaultId, -totalLandedCost, `شحن وجمارك لفاتورة مشتريات #${purchaseId}`, req.user?.userId)));

      // Execute batch atomically (Rule 1 & Rule 14)
      const [insertedRecord] = await db.batch(batchOps as any);
      const landedCostRecord = (insertedRecord as (typeof purchaseLandedCostsTable.$inferSelect)[])[0];

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "مستخدم",
        action: "landed_cost",
        entityType: "purchase",
        entityId: purchaseId,
        description: `توزيع تكاليف شحن/جمارك بقيمة ${totalLandedCost} د.ل بطريقة ${cleanMethod === "by_value" ? "القيمة" : "الكمية"} على فاتورة مشتريات #${purchaseId}`,
      });

      res.status(201).json({
        ...landedCostRecord,
        allocations,
      });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Allocate landed costs error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

export default router;
