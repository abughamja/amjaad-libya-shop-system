import { Router } from "express";
import { db } from "@workspace/db";
import {
  productsTable,
  invoicesTable,
  purchasesTable,
  customersTable,
  expensesTable,
  invoiceItemsTable,
} from "@workspace/db";
import { eq, sql, desc, ne } from "drizzle-orm";
import { netCashPosition } from "../lib/moneySums.js";
import { requireAuth } from "../middlewares/auth.js";
import { safeIsoString } from "./customers.js";
import {
  getAllWarehouseStocksForProducts,
  computeProductWarehouseSplit,
} from "../lib/warehouseStock.js";

const router = Router();

router.get("/dashboard/stats", requireAuth, async (req, res) => {
  try {
    const [productCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(productsTable);
    const [salesTotal] = await db
      .select({ total: sql<number>`coalesce(sum(total_lyd), 0)` })
      .from(invoicesTable)
      .where(ne(invoicesTable.type, "Proforma"));
    const [purchasesTotal] = await db
      .select({
        total: sql<number>`coalesce(sum(total_lyd), 0)`,
        totalUsd: sql<number>`coalesce(sum(total_usd), 0)`,
      })
      .from(purchasesTable);
    const [customerCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(customersTable);
    const [expensesTotal] = await db
      .select({ total: sql<number>`coalesce(sum(amount_lyd), 0)` })
      .from(expensesTable);
    const [lowStock] = await db
      .select({ count: sql<number>`count(*)` })
      .from(productsTable)
      .where(sql`stock <= min_stock`);

    // Money really received less money really paid out; sales on credit are not cash, purchases paid are
    const netCash = await netCashPosition();

    res.json({
      productsCount: Number(productCount.count),
      totalSalesLyd: Number(salesTotal.total ?? 0),
      totalSales: Number(salesTotal.total ?? 0),
      totalPurchasesLyd: Number(purchasesTotal.total ?? 0),
      totalPurchases: Number(purchasesTotal.total ?? 0),
      totalPurchasesUsd: Number(purchasesTotal.totalUsd ?? 0),
      totalCustomers: Number(customerCount.count),
      customersCount: Number(customerCount.count),
      customerCount: Number(customerCount.count),
      totalExpensesLyd: Number(expensesTotal.total ?? 0),
      totalExpenses: Number(expensesTotal.total ?? 0),
      netCashLyd: netCash,
      netCash: netCash,
      lowStockCount: Number(lowStock.count),
    });
  } catch (err) {
    req.log.error({ err }, "Dashboard stats error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/dashboard/recent-invoices", requireAuth, async (req, res) => {
  try {
    const invoices = await db
      .select({
        id: invoicesTable.id,
        createdAt: invoicesTable.createdAt,
        customerId: invoicesTable.customerId,
        customerName: customersTable.name,
        totalLyd: invoicesTable.totalLyd,
        status: invoicesTable.status,
        type: invoicesTable.type,
      })
      .from(invoicesTable)
      .leftJoin(customersTable, eq(invoicesTable.customerId, customersTable.id))
      .where(ne(invoicesTable.type, "Proforma"))
      .orderBy(desc(invoicesTable.createdAt))
      .limit(10);

    res.json(
      invoices.map((i) => ({
        ...i,
        customerName: i.customerName ?? "عميل محذوف",
        createdAt: safeIsoString(i.createdAt),
      })),
    );
  } catch (err) {
    req.log.error({ err }, "Recent invoices error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/dashboard/top-products", requireAuth, async (req, res) => {
  try {
    const soldPieces = sql<number>`coalesce(sum((${invoiceItemsTable.quantity} - ${invoiceItemsTable.returnedQuantity}) * coalesce(nullif(${invoiceItemsTable.containedUnits}, 0), 1)), 0)`;
    const top = await db
      .select({
        id: productsTable.id,
        name: productsTable.name,
        // In pieces, a carton counts as what is inside it, and returned goods were not sold
        totalSold: soldPieces,
        revenue: sql<number>`coalesce(sum((${invoiceItemsTable.quantity} - ${invoiceItemsTable.returnedQuantity}) * ${invoiceItemsTable.unitPriceLyd}), 0)`,
      })
      .from(productsTable)
      .leftJoin(
        invoiceItemsTable,
        eq(productsTable.id, invoiceItemsTable.productId),
      )
      .leftJoin(
        invoicesTable,
        eq(invoiceItemsTable.invoiceId, invoicesTable.id)
      )
      .where(sql`${invoicesTable.type} != 'Proforma' OR ${invoicesTable.id} IS NULL`)
      .groupBy(productsTable.id, productsTable.name)
      .orderBy(desc(soldPieces))
      .limit(5);

    res.json(
      top.map((p) => ({
        ...p,
        totalSold: Number(p.totalSold),
        revenue: Number(p.revenue),
      })),
    );
  } catch (err) {
    req.log.error({ err }, "Top products error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/dashboard/low-stock", requireAuth, async (req, res) => {
  try {
    const allProducts = await db
      .select({
        id: productsTable.id,
        name: productsTable.name,
        category: productsTable.category,
        unit: productsTable.unit,
        barcode: productsTable.barcode,
        stock: productsTable.stock,
        minStock: productsTable.minStock,
      })
      .from(productsTable)
      .orderBy(productsTable.stock);

    const { byProduct } = await getAllWarehouseStocksForProducts(
      allProducts.map((p) => p.id),
    );

    const enriched = [];
    for (const p of allProducts) {
      const totalStock = Number(p.stock ?? 0);
      const minStock = Number(p.minStock ?? 0);
      const entries = byProduct.get(p.id) ?? [];
      const split = computeProductWarehouseSplit(entries, totalStock, minStock);

      if (!split.supplierReorderNeeded && !split.shopTransferNeeded) continue;

      enriched.push({
        id: p.id,
        name: p.name,
        category: p.category,
        unit: p.unit,
        barcode: p.barcode ?? null,
        stock: totalStock,
        minStock,
        shopStock: split.shopStock,
        externalStock: split.externalStock,
        shopTransferNeeded: split.shopTransferNeeded,
        supplierReorderNeeded: split.supplierReorderNeeded,
        warehouseAlerts: split.warehouseAlerts,
        warehouseStocks: entries,
      });
    }

    enriched.sort((a, b) => a.shopStock - b.shopStock || a.stock - b.stock);
    res.json(enriched);
  } catch (err) {
    req.log.error({ err }, "Low stock error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
