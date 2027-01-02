import { Router } from "express";
import { logAudit } from "../audit.js";
import { db } from "@workspace/db";
import {
  purchasesTable,
  purchaseItemsTable,
  purchaseReturnsTable,
  purchaseReturnItemsTable,
  productsTable,
  suppliersTable,
  supplierPaymentsTable,
  companySettingsTable,
  vaultsTable,
  transactionsTable,
  purchasePaymentAllocationsTable,
  purchaseLandedCostsTable,
  purchaseLandedCostLinesTable,
  warehousesTable,
} from "@workspace/db";
import { eq, asc, desc, sql, inArray } from "drizzle-orm";
import { clientError } from "../lib/clientErrors.js";
import { round2 } from "../lib/pricing.js";
import { shiftMoves } from "../lib/vaults.js";
import {
  resolveWarehouse,
  applyWarehouseStockDelta,
  getWarehouseStockMap,
} from "../lib/warehouseStock.js";
import { requireAuth, requireCostAccess, requirePermission } from "../middlewares/auth.js";
import { CreatePurchaseBody } from "@workspace/api-zod";

import { safeIsoString } from "./suppliers.js";

const router = Router();

router.get("/purchases", requireAuth, requireCostAccess, async (req, res) => {
  try {
    const purchases = await db
      .select({
        id: purchasesTable.id,
        createdAt: purchasesTable.createdAt,
        supplierId: purchasesTable.supplierId,
        supplierName: suppliersTable.name,
        totalUsd: purchasesTable.totalUsd,
        totalLyd: purchasesTable.totalLyd,
        paidUsd: purchasesTable.paidUsd,
        paidLyd: purchasesTable.paidLyd,
        exchangeRate: purchasesTable.exchangeRate,
        taxLyd: purchasesTable.taxLyd,
        warehouseId: purchasesTable.warehouseId,
        warehouseName: warehousesTable.name,
      })
      .from(purchasesTable)
      .leftJoin(
        suppliersTable,
        eq(purchasesTable.supplierId, suppliersTable.id),
      )
      .leftJoin(
        warehousesTable,
        eq(purchasesTable.warehouseId, warehousesTable.id),
      )
      .orderBy(desc(purchasesTable.createdAt));
    res.json(
      purchases.map((p) => {
        const rate = Number(p.exchangeRate || 7.0);
        return {
          ...p,
          exchangeRate: rate,
          totalUsd: Number(p.totalUsd || (rate > 0 ? Number(p.totalLyd || 0) / rate : 0)),
          totalLyd: Number(p.totalLyd || 0),
          paidUsd: Number(p.paidUsd || (rate > 0 ? Number(p.paidLyd || 0) / rate : 0)),
          paidLyd: Number(p.paidLyd || 0),
          taxLyd: Number(p.taxLyd || 0),
          warehouseId: Number(p.warehouseId || 1),
          warehouseName: p.warehouseName ?? "المستودع الرئيسي",
          supplierName: p.supplierName ?? "مورد محذوف",
          createdAt: safeIsoString(p.createdAt),
        };
      }),
    );
  } catch (err) {
    req.log.error({ err }, "List purchases error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/purchases", requireAuth, requirePermission("purchases", "can_create_purchase"), async (req, res) => {
  try {
    let rawItems = Array.isArray(req.body.items) ? req.body.items : (Array.isArray(req.body.products) ? req.body.products : []);
    if (rawItems.length === 0 && (req.body.productId || req.body.product_id)) {
      rawItems = [req.body];
    }
    if (rawItems.length === 0) {
      res.status(400).json({ error: "لا يمكن إنشاء فاتورة مشتريات بدون أصناف" });
      return;
    }
    if (!rawItems.every((i: any) => i && typeof i === "object")) {
      res.status(400).json({ error: "بيانات الأصناف غير صالحة" });
      return;
    }

    const supplierId = req.body.supplierId ?? req.body.supplier_id;
    const paidLyd = req.body.paidLyd ?? req.body.paid_lyd;
    const paidUsd = req.body.paidUsd ?? req.body.paid_usd;
    const inputExchangeRate = req.body.exchangeRate ?? req.body.exchange_rate;

    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    const usdRate = Number(inputExchangeRate && Number(inputExchangeRate) > 0 ? inputExchangeRate : ((settings as any)?.usd_exchange_rate || 7.0));

    let calculatedTotalLyd = 0;
    let calculatedTotalUsd = 0;

    const processedItems = rawItems.map((i: any) => {
      const productId = Number(i.productId ?? i.product_id ?? i.id);
      const isUsd = String(i.costCurrency ?? i.cost_currency ?? "USD").toUpperCase() === "USD";
      const unitCost = Number(i.unitCost ?? i.unit_cost ?? i.cost ?? i.costLyd ?? i.unitCostLyd ?? 0);
      const unitCostLyd = isUsd ? (i.unitCostLyd !== undefined ? Number(i.unitCostLyd) : unitCost * usdRate) : (i.unitCostLyd !== undefined ? Number(i.unitCostLyd) : unitCost);
      const unitCostUsd = isUsd ? (i.unitCostUsd !== undefined ? Number(i.unitCostUsd) : unitCost) : (i.unitCostUsd !== undefined ? Number(i.unitCostUsd) : (usdRate > 0 ? unitCost / usdRate : 0));
      const qty = Number(i.quantity ?? i.qty ?? i.count ?? 1);

      calculatedTotalLyd += qty * unitCostLyd;
      calculatedTotalUsd += qty * unitCostUsd;

      return {
        ...i,
        productId,
        quantity: qty,
        unitCostLyd,
        unitCostUsd,
        costCurrency: isUsd ? "USD" : "LYD",
        sellPriceLyd: i.sellPriceLyd ?? i.sell_price_lyd ?? i.sellPrice ?? i.sell_price,
      };
    });

    // The invoice is owed in whole piastres; item costs keep their full precision
    calculatedTotalLyd = round2(calculatedTotalLyd + 1e-9);

    // Validate every line before writing anything, so a bad line can't leave a half-saved purchase
    for (const item of processedItems) {
      if (
        !Number.isInteger(item.productId) || item.productId <= 0 ||
        !Number.isFinite(item.quantity) || item.quantity <= 0 ||
        !Number.isFinite(item.unitCostLyd) || item.unitCostLyd < 0
      ) {
        res.status(400).json({ error: "كمية أو تكلفة غير صالحة في أحد الأصناف" });
        return;
      }
      const [exists] = await db
        .select({ id: productsTable.id })
        .from(productsTable)
        .where(eq(productsTable.id, item.productId));
      if (!exists) {
        res.status(400).json({ error: `المنتج رقم ${item.productId} غير موجود في المخزون` });
        return;
      }
    }

    // No supplier means the general supplier; a supplier id that does not exist is an error, so the
    // purchase and its debt never land on someone else
    const supplierGiven = supplierId !== undefined && supplierId !== null && supplierId !== "" && Number(supplierId) !== 0;
    let finalSupplierId = Number(supplierId || 1);
    if (supplierGiven && (!Number.isInteger(finalSupplierId) || finalSupplierId <= 0)) {
      res.status(400).json({ error: "معرف المورد غير صالح" });
      return;
    }
    const [sup] = await db.select().from(suppliersTable).where(eq(suppliersTable.id, finalSupplierId));
    if (!sup && supplierGiven) {
      res.status(404).json({ error: "المورد غير موجود", code: "SUPPLIER_NOT_FOUND" });
      return;
    }
    if (!sup) {
      const [firstSup] = await db.select().from(suppliersTable).limit(1);
      if (firstSup) {
        finalSupplierId = firstSup.id;
      } else {
        const [newSup] = await db.insert(suppliersTable).values({
          name: "مورد عام",
          contact: "0910000000",
        }).returning();
        finalSupplierId = newSup.id;
      }
    }

    let finalPaidLyd = paidLyd !== undefined ? Number(paidLyd) : (paidUsd !== undefined ? Number(paidUsd) * usdRate : 0);
    if (!Number.isFinite(finalPaidLyd) || finalPaidLyd < 0) {
      res.status(400).json({ error: "المبلغ المدفوع غير صالح" });
      return;
    }
    let finalPaidUsd = paidUsd !== undefined ? Number(paidUsd) : (usdRate > 0 ? finalPaidLyd / usdRate : 0);
    if (!Number.isFinite(finalPaidUsd)) finalPaidUsd = usdRate > 0 ? finalPaidLyd / usdRate : 0;
    const taxLyd = Number(req.body.taxLyd ?? req.body.tax_lyd ?? 0);
    if (!Number.isFinite(taxLyd) || taxLyd < 0) {
      res.status(400).json({ error: "قيمة الضريبة غير صالحة" });
      return;
    }

    // Cash handed over above this purchase's total is a payment on the supplier's account (rule 8):
    // it settles their oldest unpaid purchases first and the rest becomes credit with them
    const cashPaidLyd = finalPaidLyd;
    const overpaidLyd = Math.max(0, Math.round((cashPaidLyd - calculatedTotalLyd) * 100) / 100);
    if (overpaidLyd > 0) {
      finalPaidLyd = calculatedTotalLyd;
      finalPaidUsd = usdRate > 0 ? calculatedTotalLyd / usdRate : 0;
    }

    // Credit we hold with this supplier (earlier overpayments / returns) pays this purchase first
    const [supplierRow] = await db.select().from(suppliersTable).where(eq(suppliersTable.id, finalSupplierId));
    const creditUsedLyd = Math.max(
      0,
      Math.min(Number(supplierRow?.creditLyd ?? 0), calculatedTotalLyd - finalPaidLyd),
    );
    if (creditUsedLyd > 0) {
      finalPaidLyd += creditUsedLyd;
      finalPaidUsd += usdRate > 0 ? creditUsedLyd / usdRate : 0;
    }

    const actualCashPaidLyd = cashPaidLyd;
    let chosenVaultId: number | null = req.body.vaultId ? Number(req.body.vaultId) : null;
    if (chosenVaultId !== null) {
      const [vault] = Number.isInteger(chosenVaultId)
        ? await db.select({ id: vaultsTable.id }).from(vaultsTable).where(eq(vaultsTable.id, chosenVaultId))
        : [];
      if (!vault) {
        res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
        return;
      }
    }
    if (actualCashPaidLyd > 0 && !chosenVaultId) {
      const defVault = await db.select({ id: vaultsTable.id }).from(vaultsTable).where(eq(vaultsTable.isDefault, 1)).limit(1);
      chosenVaultId = defVault.length ? defVault[0].id : 1;
    }

    // The overpaid cash is recorded as a supplier payment (its own document, so statements, cash flow and
    // cancelling it all work as usual): it settles this supplier's oldest unpaid purchases, then becomes credit
    const overpayOps: any[] = [];
    if (overpaidLyd > 0) {
      const older = await db
        .select({ id: purchasesTable.id, totalLyd: purchasesTable.totalLyd, paidLyd: purchasesTable.paidLyd, exchangeRate: purchasesTable.exchangeRate })
        .from(purchasesTable)
        .where(eq(purchasesTable.supplierId, finalSupplierId))
        .orderBy(purchasesTable.createdAt);
      overpayOps.push(
        db.insert(supplierPaymentsTable).values({
          supplierId: finalSupplierId,
          amountLyd: overpaidLyd,
          amountUsd: usdRate > 0 ? overpaidLyd / usdRate : 0,
          exchangeRate: usdRate,
          paymentMethod: "Cash",
          description: sql`'زيادة مدفوعة مع فاتورة الشراء #' || (SELECT MAX(id) FROM purchases)` as unknown as string,
          vaultId: chosenVaultId,
        }),
      );
      let left = overpaidLyd;
      for (const p of older) {
        if (left <= 0.005) break;
        const unpaid = Number(p.totalLyd) - Number(p.paidLyd);
        if (unpaid <= 0.005) continue;
        const toApply = Math.round(Math.min(left, unpaid) * 100) / 100;
        const rate = Number(p.exchangeRate) || 7.0;
        overpayOps.push(
          db
            .update(purchasesTable)
            .set({ paidLyd: sql`${purchasesTable.paidLyd} + ${toApply}`, paidUsd: sql`(${purchasesTable.paidLyd} + ${toApply}) / ${rate}` })
            .where(eq(purchasesTable.id, p.id)),
          db.insert(purchasePaymentAllocationsTable).values({
            paymentId: sql`(SELECT MAX(id) FROM supplier_payments)` as unknown as number,
            purchaseId: p.id,
            supplierId: finalSupplierId,
            amountLyd: toApply,
            amountUsd: toApply / rate,
            allocatedBy: "fifo",
          }),
        );
        left = Math.round((left - toApply) * 100) / 100;
      }
      if (left > 0.005) {
        overpayOps.push(
          db.update(suppliersTable).set({ creditLyd: sql`${suppliersTable.creditLyd} + ${left}` }).where(eq(suppliersTable.id, finalSupplierId)),
        );
      }
    }

    const whResolved = await resolveWarehouse(req.body.warehouseId, { requireActive: true });
    if ("error" in whResolved) {
      res.status(whResolved.status).json({ error: whResolved.error });
      return;
    }
    const targetWarehouseId = whResolved.warehouse.id;
    const targetWarehouseName = whResolved.warehouse.name;

    const newPurchaseId = sql`(SELECT MAX(id) FROM purchases)`;

    // One atomic batch: the purchase, its lines, vault deduction and the stock/cost updates are saved together or not at all
    const [inserted] = await db.batch([
      db
        .insert(purchasesTable)
        .values({
          createdAt: new Date().toISOString(),
          supplierId: finalSupplierId,
          totalUsd: calculatedTotalUsd,
          totalLyd: calculatedTotalLyd,
          paidUsd: finalPaidUsd,
          paidLyd: finalPaidLyd,
          exchangeRate: usdRate,
          taxLyd,
          vaultId: chosenVaultId,
          warehouseId: targetWarehouseId,
        })
        .returning(),
      ...processedItems.map((item: any) =>
        db.insert(purchaseItemsTable).values({
          purchaseId: newPurchaseId as unknown as number,
          productId: item.productId,
          quantity: item.quantity,
          unitCost: item.unitCostLyd,
          costCurrency: item.costCurrency,
          unitCostLyd: item.unitCostLyd,
          unitCostUsd: item.unitCostUsd,
        }),
      ),
      ...processedItems.map((item: any) => {
        const updateFields: Record<string, unknown> = {
          costLyd: item.unitCostLyd,
          costUsd: item.unitCostUsd,
          costCurrency: item.costCurrency,
        };
        if (item.sellPriceLyd !== undefined && Number(item.sellPriceLyd) > 0) {
          updateFields.sellPriceLyd = Number(item.sellPriceLyd);
          updateFields.sellPriceUsd = usdRate > 0 ? Number(item.sellPriceLyd) / usdRate : 0;
        } else if (item.sellPriceUsd !== undefined && Number(item.sellPriceUsd) > 0) {
          updateFields.sellPriceUsd = Number(item.sellPriceUsd);
          updateFields.sellPriceLyd = Number(item.sellPriceUsd) * usdRate;
        }
        return applyWarehouseStockDelta({
          warehouseId: targetWarehouseId,
          productId: item.productId,
          delta: item.quantity,
          extraProductFields: updateFields,
          reason: "purchase",
          refType: "purchase",
          refId: newPurchaseId,
          createdBy: req.user?.username,
        });
      }).flat(),
      ...(creditUsedLyd > 0
        ? [
            db
              .update(suppliersTable)
              .set({ creditLyd: sql`MAX(0, ${suppliersTable.creditLyd} - ${creditUsedLyd})` })
              .where(eq(suppliersTable.id, finalSupplierId)),
          ]
        : []),
      ...(actualCashPaidLyd > 0 && chosenVaultId
        ? [
            db
              .update(vaultsTable)
              .set({ balance: sql`${vaultsTable.balance} - ${actualCashPaidLyd}` })
              .where(eq(vaultsTable.id, chosenVaultId)),
            db.insert(transactionsTable).values({
              type: "CASH_OUT",
              amount: actualCashPaidLyd,
              currency: "LYD",
              amountLyd: actualCashPaidLyd,
              amountUsd: usdRate > 0 ? actualCashPaidLyd / usdRate : 0,
              exchangeRate: usdRate,
              description: `دفعة مشتريات نقدية فورية — للمورد #${finalSupplierId}`,
              vaultId: chosenVaultId,
            }),
            ...(await shiftMoves(chosenVaultId, -actualCashPaidLyd, `دفعة مشتريات للمورد #${finalSupplierId}`, req.user?.userId)),
          ]
        : []),
      ...(actualCashPaidLyd - overpaidLyd > 0.005
        ? [
            db.insert(purchasePaymentAllocationsTable).values({
              paymentId: null,
              purchaseId: newPurchaseId as unknown as number,
              supplierId: finalSupplierId,
              amountLyd: actualCashPaidLyd - overpaidLyd,
              amountUsd: usdRate > 0 ? (actualCashPaidLyd - overpaidLyd) / usdRate : 0,
              allocatedBy: "purchase_creation",
            }),
          ]
        : []),
      ...overpayOps,
      ...(creditUsedLyd > 0
        ? [
            db.insert(purchasePaymentAllocationsTable).values({
              paymentId: null,
              purchaseId: newPurchaseId as unknown as number,
              supplierId: finalSupplierId,
              amountLyd: creditUsedLyd,
              amountUsd: usdRate > 0 ? creditUsedLyd / usdRate : 0,
              allocatedBy: "supplier_credit",
            }),
          ]
        : []),
    ] as any);
    const purchase = (inserted as (typeof purchasesTable.$inferSelect)[])[0];
    if (creditUsedLyd > 0) {
      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "نظام",
        action: "supplier_credit_used",
        entityType: "purchase",
        entityId: purchase.id,
        description: `استخدام رصيد دائن لدى المورد بقيمة ${creditUsedLyd.toLocaleString("ar-LY")} د.ل لسداد المشتريات #${purchase.id}`,
        metadata: { supplierId: finalSupplierId, creditUsedLyd },
      });
    }

    const [supplier] = await db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.id, finalSupplierId));
    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "purchase_created",
      entityType: "purchase",
      entityId: purchase.id,
      description: `مشتريات جديدة #${purchase.id} من "${supplier?.name ?? "مورد غير معروف"}" (سعر الصرف: ${usdRate} د.ل/$) — الإجمالي: ${purchase.totalLyd.toLocaleString("ar-LY")} د.ل ($${purchase.totalUsd?.toFixed(2) ?? "0"}) — المدفوع: ${purchase.paidLyd.toLocaleString("ar-LY")} د.ل ($${purchase.paidUsd?.toFixed(2) ?? "0"})`,
      metadata: {
        supplierId: finalSupplierId,
        exchangeRate: usdRate,
        totalLyd: purchase.totalLyd,
        totalUsd: purchase.totalUsd,
        paidLyd: purchase.paidLyd,
        paidUsd: purchase.paidUsd,
        warehouseId: targetWarehouseId,
        itemCount: processedItems.length,
      },
    });
    res.status(201).json({
      id: purchase.id,
      createdAt: safeIsoString(purchase.createdAt),
      supplierId: purchase.supplierId,
      supplierName: supplier?.name ?? "مورد محذوف",
      exchangeRate: usdRate,
      totalUsd: Number(purchase.totalUsd || 0),
      totalLyd: Number(purchase.totalLyd || 0),
      paidUsd: Number(purchase.paidUsd || 0),
      paidLyd: Number(purchase.paidLyd || 0),
      warehouseId: targetWarehouseId,
      warehouseName: targetWarehouseName,
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create purchase error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/purchases/:id", requireAuth, requireCostAccess, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [purchase] = await db
      .select()
      .from(purchasesTable)
      .where(eq(purchasesTable.id, id));
    if (!purchase) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [supplier] = await db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.id, purchase.supplierId));
    const [wh] = await db
      .select({ name: warehousesTable.name })
      .from(warehousesTable)
      .where(eq(warehousesTable.id, Number(purchase.warehouseId || 1)));
    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    const rate = Number(purchase.exchangeRate || (settings as any)?.usd_exchange_rate || 7.0);

    const rawItems = await db
      .select({
        id: purchaseItemsTable.id,
        productId: purchaseItemsTable.productId,
        productName: productsTable.name,
        quantity: purchaseItemsTable.quantity,
        unitCost: purchaseItemsTable.unitCost,
        costCurrency: purchaseItemsTable.costCurrency,
        unitCostLyd: purchaseItemsTable.unitCostLyd,
        unitCostUsd: purchaseItemsTable.unitCostUsd,
        returnedQuantity: purchaseItemsTable.returnedQuantity,
        stock: productsTable.stock,
      })
      .from(purchaseItemsTable)
      .leftJoin(
        productsTable,
        eq(purchaseItemsTable.productId, productsTable.id),
      )
      .where(eq(purchaseItemsTable.purchaseId, id));
    const returns = await db
      .select()
      .from(purchaseReturnsTable)
      .where(eq(purchaseReturnsTable.purchaseId, id))
      .orderBy(desc(purchaseReturnsTable.id));
    res.json({
      id: purchase.id,
      createdAt: safeIsoString(purchase.createdAt),
      supplierId: purchase.supplierId,
      supplierName: supplier?.name ?? "مورد محذوف",
      exchangeRate: rate,
      usdRate: rate,
      totalUsd: Number(purchase.totalUsd || (rate > 0 ? purchase.totalLyd / rate : 0)),
      totalLyd: Number(purchase.totalLyd || 0),
      paidUsd: Number(purchase.paidUsd || (rate > 0 ? purchase.paidLyd / rate : 0)),
      paidLyd: Number(purchase.paidLyd || 0),
      returnedLyd: Number(purchase.returnedLyd || 0),
      returnedUsd: Number(purchase.returnedUsd || 0),
      warehouseId: Number(purchase.warehouseId || 1),
      warehouseName: wh?.name ?? "المستودع الرئيسي",
      returns: returns.map((r) => ({ ...r, createdAt: safeIsoString(r.createdAt) })),
      items: rawItems.map((i) => {
        const costLyd = Number(i.unitCostLyd || i.unitCost || 0);
        const costUsd = Number(i.unitCostUsd || (rate > 0 ? costLyd / rate : 0));
        return {
          ...i,
          unitCostLyd: costLyd,
          unitCostUsd: costUsd,
          productName: i.productName ?? "منتج محذوف",
        };
      }),
    });
  } catch (err) {
    req.log.error({ err }, "Get purchase error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/purchases/:id", requireAuth, requirePermission("purchases", "can_return_purchase"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [purchase] = await db
      .select()
      .from(purchasesTable)
      .where(eq(purchasesTable.id, id));
    if (!purchase) {
      res.status(404).json({ error: "فاتورة الشراء غير موجودة" });
      return;
    }

    const items = await db
      .select()
      .from(purchaseItemsTable)
      .where(eq(purchaseItemsTable.purchaseId, id));
    const returnIds = (
      await db.select({ id: purchaseReturnsTable.id }).from(purchaseReturnsTable).where(eq(purchaseReturnsTable.purchaseId, id))
    ).map((r) => r.id);

    // Freight/customs already spread into product costs cannot be undone by deleting the purchase
    const [landed] = await db
      .select({ id: purchaseLandedCostsTable.id })
      .from(purchaseLandedCostsTable)
      .where(eq(purchaseLandedCostsTable.purchaseId, id))
      .limit(1);
    if (landed) {
      res.status(409).json({ error: "لا يمكن حذف فاتورة شراء وُزّعت عليها تكاليف شحن أو جمارك", code: "PURCHASE_HAS_LANDED_COSTS" });
      return;
    }

    // Deleting a purchase undoes the purchase and its returns (their rows go with it), but not the
    // supplier payments settled on it, which stay as their own documents (rules 8 & 17):
    //   - the cash handed over with the purchase comes back to the vault in full;
    //   - supplier credit then moves by (paid now - that cash): later payments and credit used on it
    //     go back to the supplier as credit, and credit its returns refunded out of that cash is taken
    //     back (that refund is part of what the vault gets back).
    // Purchases older than the allocation ledger (no rows at all) keep the old behaviour: everything
    // paid was cash at purchase.
    const allocs = await db.select().from(purchasePaymentAllocationsTable).where(eq(purchasePaymentAllocationsTable.purchaseId, id));
    const paidNow = Number(purchase.paidLyd) || 0;
    const cashAtCreation = allocs.length === 0
      ? paidNow
      : allocs.filter((a) => a.allocatedBy === "purchase_creation").reduce((s, a) => s + Number(a.amountLyd || 0), 0);
    const cashBack = Math.round(cashAtCreation * 100) / 100;
    const creditDelta = Math.round((paidNow - cashAtCreation) * 100) / 100;
    if (creditDelta < 0) {
      const [sup] = await db.select({ creditLyd: suppliersTable.creditLyd }).from(suppliersTable).where(eq(suppliersTable.id, purchase.supplierId));
      if (Number(sup?.creditLyd ?? 0) + creditDelta < -0.005) {
        // The credit this purchase's returns created was already spent on later purchases
        res.status(409).json({
          error: "رصيد المورد الناتج عن مرتجعات هذه الفاتورة استُخدم في مشتريات لاحقة، لا يمكن حذفها",
          code: "PURCHASE_CREDIT_SPENT",
        });
        return;
      }
    }

    const targetWarehouseId = Number(purchase.warehouseId || 1);
    await db.batch([
      // Goods already returned to the supplier are not in stock any more
      ...items
        .filter((item) => item.quantity - item.returnedQuantity > 0)
        .flatMap((item) =>
          applyWarehouseStockDelta({
            warehouseId: targetWarehouseId,
            productId: item.productId,
            delta: -(item.quantity - item.returnedQuantity),
            reason: "purchase_deleted",
            refType: "purchase",
            refId: id,
            createdBy: req.user?.username,
          }),
        ),
      ...(returnIds.length
        ? [db.delete(purchaseReturnItemsTable).where(inArray(purchaseReturnItemsTable.returnId, returnIds))]
        : []),
      ...(cashBack > 0
        ? [
            db
              .update(vaultsTable)
              .set({ balance: sql`${vaultsTable.balance} + ${cashBack}` })
              .where(eq(vaultsTable.id, purchase.vaultId || 1)),
            db.insert(transactionsTable).values({
              type: "CASH_IN",
              amount: cashBack,
              currency: "LYD",
              amountLyd: cashBack,
              amountUsd: Number(purchase.exchangeRate) > 0 ? cashBack / Number(purchase.exchangeRate) : 0,
              exchangeRate: Number(purchase.exchangeRate) || 7.0,
              description: `استرداد نقدي لحذف فاتورة شراء #${id}`,
              vaultId: purchase.vaultId || 1,
            }),
            ...(await shiftMoves(purchase.vaultId || 1, cashBack, `حذف فاتورة شراء #${id}`, req.user?.userId)),
          ]
        : []),
      ...(Math.abs(creditDelta) > 0.005
        ? [
            db
              .update(suppliersTable)
              .set({ creditLyd: sql`MAX(0, ${suppliersTable.creditLyd} + ${creditDelta})` })
              .where(eq(suppliersTable.id, purchase.supplierId)),
          ]
        : []),
      db.delete(purchasePaymentAllocationsTable).where(eq(purchasePaymentAllocationsTable.purchaseId, id)),
      db.delete(purchaseReturnsTable).where(eq(purchaseReturnsTable.purchaseId, id)),
      db.delete(purchaseItemsTable).where(eq(purchaseItemsTable.purchaseId, id)),
      db.delete(purchasesTable).where(eq(purchasesTable.id, id)),
    ] as any);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "purchase_deleted",
      entityType: "purchase",
      entityId: id,
      description: `حذف فاتورة شراء #${id} — الإجمالي: ${purchase.totalLyd} د.ل (${purchase.totalUsd} $) للمورد #${purchase.supplierId}`,
      metadata: {
        purchaseId: id,
        supplierId: purchase.supplierId,
        totalLyd: purchase.totalLyd,
        totalUsd: purchase.totalUsd,
      },
    });

    res.json({ success: true });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Delete purchase error");
    res.status(500).json({ error: "Server error" });
  }
});

/**
 * Return goods to the supplier. The returned value comes off the purchase total;
 * if more was already paid than the new total, the surplus becomes credit with
 * the supplier (used automatically by the next purchase from them).
 */
router.post("/purchases/:id/returns", requireAuth, requirePermission("purchases", "can_return_purchase"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const requested = Array.isArray(req.body?.items) ? req.body.items : [];
  try {
    const [purchase] = await db.select().from(purchasesTable).where(eq(purchasesTable.id, id));
    if (!purchase) {
      res.status(404).json({ error: "فاتورة المشتريات غير موجودة" });
      return;
    }
    const targetWarehouseId = Number(purchase.warehouseId || 1);
    const items = await db.select().from(purchaseItemsTable).where(eq(purchaseItemsTable.purchaseId, id));
    const itemById = new Map(items.map((i) => [i.id, i]));
    const stockLeft = await getWarehouseStockMap(
      targetWarehouseId,
      items.map((i) => i.productId),
    );

    const qtyByItem = new Map<number, number>();
    for (const r of requested) {
      const itemId = Number(r?.purchaseItemId);
      const qty = Number(r?.qty ?? r?.quantity);
      if (itemId > 0 && qty > 0) qtyByItem.set(itemId, (qtyByItem.get(itemId) ?? 0) + qty);
    }
    const lines: { item: typeof purchaseItemsTable.$inferSelect; qty: number }[] = [];
    for (const [itemId, qty] of qtyByItem) {
      const item = itemById.get(itemId);
      if (!item) continue;
      const inStock = stockLeft.get(item.productId) ?? 0;
      const actual = Math.min(qty, item.quantity - item.returnedQuantity, inStock);
      if (actual > 0) {
        lines.push({ item, qty: actual });
        stockLeft.set(item.productId, inStock - actual);
      }
    }
    if (lines.length === 0) {
      res.status(400).json({ error: "لا توجد كميات قابلة للإرجاع (تحقق من الكمية المتبقية في المخزون)" });
      return;
    }

    const rate = Number(purchase.exchangeRate) > 0 ? Number(purchase.exchangeRate) : 7.0;
    // Goods go back to the supplier at the supplier's price. Landed costs (freight/customs paid to
    // others) raise purchase_items.unit_cost_lyd for valuation; the earliest landed-cost line of an
    // item still holds the price before any freight was added.
    const landedLines = await db
      .select({ purchaseItemId: purchaseLandedCostLinesTable.purchaseItemId, previousUnitCostLyd: purchaseLandedCostLinesTable.previousUnitCostLyd })
      .from(purchaseLandedCostLinesTable)
      .where(inArray(purchaseLandedCostLinesTable.purchaseItemId, items.length ? items.map((i) => i.id) : [0]))
      .orderBy(asc(purchaseLandedCostLinesTable.id));
    const supplierUnitCost = new Map<number, number>();
    for (const l of landedLines) {
      if (!supplierUnitCost.has(l.purchaseItemId)) supplierUnitCost.set(l.purchaseItemId, Number(l.previousUnitCostLyd || 0));
    }
    const costLyd = (i: typeof purchaseItemsTable.$inferSelect) =>
      supplierUnitCost.get(i.id) ?? Number(i.unitCostLyd || i.unitCost || 0);
    const costUsd = (i: typeof purchaseItemsTable.$inferSelect) => Number(i.unitCostUsd || costLyd(i) / rate);
    const valueLyd = Math.round(lines.reduce((s, l) => s + l.qty * costLyd(l.item), 0) * 100) / 100;
    const valueUsd = lines.reduce((s, l) => s + l.qty * costUsd(l.item), 0);
    const newTotal = Math.max(0, Number(purchase.totalLyd) - valueLyd);
    const newPaid = Math.min(Number(purchase.paidLyd), newTotal);
    const creditLyd = Math.round(Math.max(0, Number(purchase.paidLyd) - newPaid) * 100) / 100;
    const newReturnId = sql`(SELECT MAX(id) FROM purchase_returns)`;

    await db.batch([
      db.insert(purchaseReturnsTable).values({
        createdAt: new Date().toISOString(),
        purchaseId: id,
        supplierId: purchase.supplierId,
        exchangeRate: rate,
        valueLyd,
        valueUsd,
        creditLyd,
        note: String(req.body?.note ?? "").slice(0, 200),
        createdBy: req.user?.username ?? "",
      }),
      ...lines.flatMap((l) => [
        db.insert(purchaseReturnItemsTable).values({
          returnId: newReturnId as unknown as number,
          purchaseItemId: l.item.id,
          productId: l.item.productId,
          quantity: l.qty,
          unitCostLyd: costLyd(l.item),
          unitCostUsd: costUsd(l.item),
        }),
        db
          .update(purchaseItemsTable)
          .set({ returnedQuantity: sql`${purchaseItemsTable.returnedQuantity} + ${l.qty}` })
          .where(eq(purchaseItemsTable.id, l.item.id)),
        ...applyWarehouseStockDelta({
          warehouseId: targetWarehouseId,
          productId: l.item.productId,
          delta: -l.qty,
          reason: "purchase_return",
          refType: "purchase",
          refId: id,
          createdBy: req.user?.username,
        }),
      ]),
      db
        .update(purchasesTable)
        .set({
          totalLyd: newTotal,
          totalUsd: Math.max(0, Number(purchase.totalUsd) - valueUsd),
          paidLyd: newPaid,
          paidUsd: newPaid / rate,
          returnedLyd: sql`${purchasesTable.returnedLyd} + ${valueLyd}`,
          returnedUsd: sql`${purchasesTable.returnedUsd} + ${valueUsd}`,
        })
        .where(eq(purchasesTable.id, id)),
      ...(creditLyd > 0
        ? [
            db
              .update(suppliersTable)
              .set({ creditLyd: sql`${suppliersTable.creditLyd} + ${creditLyd}` })
              .where(eq(suppliersTable.id, purchase.supplierId)),
          ]
        : []),
    ] as any);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "purchase_returned",
      entityType: "purchase",
      entityId: id,
      description: `إرجاع بضاعة للمورد من المشتريات #${id} — القيمة: ${valueLyd.toLocaleString("ar-LY")} د.ل${creditLyd > 0 ? ` — رصيد دائن لدى المورد: ${creditLyd.toLocaleString("ar-LY")} د.ل` : ""}`,
      metadata: { valueLyd, creditLyd, items: lines.map((l) => ({ purchaseItemId: l.item.id, qty: l.qty })) },
    });
    res.json({ success: true, valueLyd, creditLyd, newTotalLyd: newTotal });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Purchase return error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
