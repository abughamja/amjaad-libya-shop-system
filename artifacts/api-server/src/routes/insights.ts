import { Router } from "express";
import { db, sqliteClient, companySettingsTable, rateAtSql } from "@workspace/db";
import { eq } from "drizzle-orm";
import { canSeeCosts, requireAuth, requireCostAccess, requirePermission } from "../middlewares/auth.js";
import { localDate, localHour, today, dateParam, daysAgo } from "../lib/sqlDates.js";
import { round2, getCurrentRate, MAX_AMOUNT } from "../lib/pricing.js";
import { clientError } from "../lib/clientErrors.js";
import { logAudit } from "../audit.js";
import { safeIsoString } from "./customers.js";
import {
  getAllWarehouseStocksForProducts,
  computeProductWarehouseSplit,
} from "../lib/warehouseStock.js";

const router = Router();

const q = async (sql: string, args: any[] = []) => (await sqliteClient.execute({ sql, args })).rows as any[];
const num = (v: unknown) => Number(v ?? 0) || 0;

/* ─────────────── Debt ageing ─────────────── */

/**
 * Outstanding customer debt split by how old the unpaid invoices are.
 * Customer payments settle the oldest invoices first (same rule as everywhere else).
 */
router.get("/reports/debt-ageing", requireAuth, requirePermission("finance", "reports", "customers"), async (req, res) => {
  try {
    const rate = await getCurrentRate();
    const invoices = await q(`
      SELECT i.id, i.customer_id, i.created_at, i.total_lyd, i.paid_lyd, i.exchange_rate, i.due_date, ${localDate("i.created_at")} AS day
      FROM invoices i
      WHERE i.type != 'Proforma'
      ORDER BY i.customer_id, i.created_at ASC
    `);
    const payments = await q(`
      SELECT customer_id, COALESCE(SUM(amount_lyd), 0) AS total, MAX(created_at) AS last_payment
      FROM customer_payments GROUP BY customer_id
    `);
    const customers = await q(`SELECT id, name, phone, is_general, credit_limit_lyd FROM customers`);
    const payMap = new Map(payments.map((p) => [num(p.customer_id), { total: num(p.total), last: p.last_payment as string | null }]));
    const nowMs = new Date(today() + "T00:00:00").getTime();

    type Row = {
      customerId: number;
      name: string;
      phone: string | null;
      isGeneral: boolean;
      creditLimitLyd: number;
      lastPaymentAt: string | null;
      oldestUnpaidDate: string | null;
      buckets: { d0_30: number; d31_60: number; d61_90: number; d90plus: number };
      totalLyd: number;
      totalUsd: number;
      totalOverdueLyd: number;
      unpaidInvoices: { id: number; date: string; remainingLyd: number; ageDays: number; dueDate: string | null; isOverdue: boolean }[];
    };
    const rows = new Map<number, Row>();
    const remainingPay = new Map<number, number>();
    for (const c of customers) {
      remainingPay.set(num(c.id), payMap.get(num(c.id))?.total ?? 0);
    }

    for (const inv of invoices) {
      const cid = num(inv.customer_id);
      const unpaidAtSale = Math.max(0, num(inv.total_lyd) - num(inv.paid_lyd));
      if (unpaidAtSale <= 0.005) continue;
      const pay = remainingPay.get(cid) ?? 0;
      const settled = Math.min(pay, unpaidAtSale);
      remainingPay.set(cid, pay - settled);
      const remaining = unpaidAtSale - settled;
      if (remaining <= 0.005) continue;

      const cust = customers.find((c) => num(c.id) === cid);
      let row = rows.get(cid);
      if (!row) {
        row = {
          customerId: cid,
          name: cust?.name ?? "عميل محذوف",
          phone: cust?.phone ?? null,
          isGeneral: num(cust?.is_general) === 1,
          creditLimitLyd: num(cust?.credit_limit_lyd),
          lastPaymentAt: payMap.get(cid)?.last ?? null,
          oldestUnpaidDate: null,
          buckets: { d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 },
          totalLyd: 0,
          totalUsd: 0,
          totalOverdueLyd: 0,
          unpaidInvoices: [],
        };
        rows.set(cid, row);
      }
      const age = Math.max(0, Math.floor((nowMs - new Date(String(inv.day) + "T00:00:00").getTime()) / 86400000));
      if (age <= 30) row.buckets.d0_30 += remaining;
      else if (age <= 60) row.buckets.d31_60 += remaining;
      else if (age <= 90) row.buckets.d61_90 += remaining;
      else row.buckets.d90plus += remaining;
      row.totalLyd += remaining;
      row.totalUsd += remaining / (num(inv.exchange_rate) || 7); // an old debt keeps the dollar of its own day
      row.oldestUnpaidDate ??= String(inv.day);

      const dueDateStr = inv.due_date ? String(inv.due_date) : null;
      const isOverdue = dueDateStr ? new Date(dueDateStr + "T23:59:59").getTime() < nowMs : false;
      if (isOverdue) {
        row.totalOverdueLyd += remaining;
      }
      row.unpaidInvoices.push({
        id: num(inv.id),
        date: String(inv.day),
        remainingLyd: round2(remaining),
        ageDays: age,
        dueDate: dueDateStr,
        isOverdue,
      });
    }

    const list = [...rows.values()]
      .map((r) => ({
        ...r,
        totalLyd: round2(r.totalLyd),
        totalUsd: round2(r.totalUsd),
        totalOverdueLyd: round2(r.totalOverdueLyd),
        buckets: {
          d0_30: round2(r.buckets.d0_30),
          d31_60: round2(r.buckets.d31_60),
          d61_90: round2(r.buckets.d61_90),
          d90plus: round2(r.buckets.d90plus),
        },
        overLimit: r.creditLimitLyd > 0 && r.totalLyd > r.creditLimitLyd + 0.005,
      }))
      .sort((a, b) => b.buckets.d90plus - a.buckets.d90plus || b.totalLyd - a.totalLyd);

    const totals = list.reduce(
      (t, r) => ({
        d0_30: t.d0_30 + r.buckets.d0_30,
        d31_60: t.d31_60 + r.buckets.d31_60,
        d61_90: t.d61_90 + r.buckets.d61_90,
        d90plus: t.d90plus + r.buckets.d90plus,
        total: t.total + r.totalLyd,
        totalOverdue: (t as any).totalOverdue + r.totalOverdueLyd,
      }),
      { d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0, totalOverdue: 0 },
    );
    res.json({ usdRate: rate, asOf: today(), customers: list, totals });
  } catch (err) {
    req.log.error({ err }, "Debt ageing error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Supplier debt ageing ─────────────── */

/**
 * What the shop still owes each supplier, split by the age of the purchases.
 * Supplier payments are already spread over purchases (oldest first) when
 * recorded, so each purchase's total minus paid is what is left on it.
 */
router.get("/reports/supplier-ageing", requireAuth, requirePermission("finance", "reports", "suppliers"), async (req, res) => {
  try {
    const rate = await getCurrentRate();
    const rows = await q(`
      SELECT p.id, p.supplier_id, p.total_lyd, p.paid_lyd, p.exchange_rate, ${localDate("p.created_at")} AS day
      FROM purchases p
      WHERE p.total_lyd - p.paid_lyd > 0.005
      ORDER BY p.supplier_id, p.created_at ASC
    `);
    const suppliers = await q(`SELECT id, name, contact, credit_lyd FROM suppliers`);
    const lastPay = await q(`SELECT supplier_id, MAX(created_at) AS last FROM supplier_payments GROUP BY supplier_id`);
    const lastMap = new Map(lastPay.map((r) => [num(r.supplier_id), r.last as string]));
    const nowMs = new Date(today() + "T00:00:00").getTime();
    const map = new Map<number, any>();
    for (const r of rows) {
      const sid = num(r.supplier_id);
      const s = suppliers.find((x) => num(x.id) === sid);
      let row = map.get(sid);
      if (!row) {
        row = {
          supplierId: sid,
          name: s?.name ?? "مورد محذوف",
          contact: s?.contact ?? null,
          creditLyd: num(s?.credit_lyd),
          lastPaymentAt: lastMap.get(sid) ?? null,
          oldestUnpaidDate: String(r.day),
          buckets: { d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 },
          totalLyd: 0,
          totalUsd: 0,
          unpaidPurchases: [] as any[],
        };
        map.set(sid, row);
      }
      const remaining = num(r.total_lyd) - num(r.paid_lyd);
      const age = Math.max(0, Math.floor((nowMs - new Date(String(r.day) + "T00:00:00").getTime()) / 86400000));
      if (age <= 30) row.buckets.d0_30 += remaining;
      else if (age <= 60) row.buckets.d31_60 += remaining;
      else if (age <= 90) row.buckets.d61_90 += remaining;
      else row.buckets.d90plus += remaining;
      row.totalLyd += remaining;
      row.totalUsd += remaining / (num(r.exchange_rate) || 7); // at the dollar of that purchase
      row.unpaidPurchases.push({ id: num(r.id), date: String(r.day), remainingLyd: round2(remaining), ageDays: age });
    }
    const list = [...map.values()]
      .map((r) => ({
        ...r,
        totalLyd: round2(r.totalLyd),
        totalUsd: round2(r.totalUsd),
        buckets: {
          d0_30: round2(r.buckets.d0_30),
          d31_60: round2(r.buckets.d31_60),
          d61_90: round2(r.buckets.d61_90),
          d90plus: round2(r.buckets.d90plus),
        },
      }))
      .sort((a, b) => b.buckets.d90plus - a.buckets.d90plus || b.totalLyd - a.totalLyd);
    const totals = list.reduce(
      (t, r) => ({
        d0_30: t.d0_30 + r.buckets.d0_30,
        d31_60: t.d31_60 + r.buckets.d31_60,
        d61_90: t.d61_90 + r.buckets.d61_90,
        d90plus: t.d90plus + r.buckets.d90plus,
        total: t.total + r.totalLyd,
      }),
      { d0_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 },
    );
    const totalCreditLyd = round2(suppliers.reduce((s, x) => s + num(x.credit_lyd), 0));
    res.json({ usdRate: rate, asOf: today(), suppliers: list, totals, totalCreditLyd });
  } catch (err) {
    req.log.error({ err }, "Supplier ageing error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Reorder suggestions ─────────────── */

router.get("/reports/reorder", requireAuth, requirePermission("inventory", "purchases", "reports"), async (req, res) => {
  try {
    const days = Math.min(365, Math.max(7, parseInt(String(req.query.days ?? "30")) || 30));
    const leadDays = Math.min(120, Math.max(0, parseInt(String(req.query.leadDays ?? "7")) || 7));
    const coverDays = Math.min(180, Math.max(1, parseInt(String(req.query.coverDays ?? "30")) || 30));
    const from = daysAgo(days - 1);

    const sold = await q(
      `SELECT ii.product_id, COALESCE(SUM((ii.quantity - ii.returned_quantity) * COALESCE(NULLIF(ii.contained_units, 0), 1)), 0) AS qty
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
       WHERE i.type != 'Proforma' AND ${localDate("i.created_at")} >= ?
       GROUP BY ii.product_id`,
      [from],
    );
    const soldMap = new Map(sold.map((r) => [num(r.product_id), num(r.qty)]));
    const lastSupplier = await q(`
      SELECT pi.product_id, s.name AS supplier_name, p.created_at
      FROM purchase_items pi
      JOIN purchases p ON p.id = pi.purchase_id
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE pi.id IN (SELECT MAX(id) FROM purchase_items GROUP BY product_id)
    `);
    const supMap = new Map(lastSupplier.map((r) => [num(r.product_id), r.supplier_name as string | null]));
    const products = await q(`SELECT id, name, category, unit, barcode, stock, min_stock, cost_lyd, cost_usd FROM products`);
    const { byProduct } = await getAllWarehouseStocksForProducts(
      products.map((p) => num(p.id)),
    );

    const suggestions = [];
    for (const p of products) {
      const pid = num(p.id);
      const stock = num(p.stock);
      const minStock = num(p.min_stock);
      const entries = byProduct.get(pid) ?? [];
      const split = computeProductWarehouseSplit(entries, stock, minStock);

      const avgDaily = (soldMap.get(pid) ?? 0) / days;
      // Enough to last through the supplier lead time plus the cover period, never below the minimum stock
      const target = Math.max(avgDaily * (leadDays + coverDays), minStock);
      const daysOfCover = avgDaily > 0 ? stock / avgDaily : null;
      const needsSupplier = stock <= minStock || (daysOfCover !== null && daysOfCover < leadDays + coverDays / 2);
      const needsTransfer = split.shopTransferNeeded;
      if (!needsSupplier && !needsTransfer) continue;

      const suggestedQty = needsSupplier ? Math.max(1, Math.ceil(target - stock)) : 0;
      const suggestedTransferQty = needsTransfer
        ? Math.min(split.externalStock, Math.max(1, Math.ceil(minStock - split.shopStock)))
        : 0;

      const urgency = needsSupplier
        ? stock <= 0
          ? "out"
          : daysOfCover !== null && daysOfCover <= leadDays
            ? "critical"
            : "low"
        : split.shopStock <= 0
          ? "out"
          : "low";

      suggestions.push({
        productId: pid,
        name: p.name,
        category: p.category,
        unit: p.unit,
        barcode: p.barcode,
        stock,
        minStock,
        shopStock: split.shopStock,
        externalStock: split.externalStock,
        shopTransferNeeded: split.shopTransferNeeded,
        supplierReorderNeeded: split.supplierReorderNeeded,
        warehouseAlerts: split.warehouseAlerts,
        warehouseStocks: entries,
        soldInPeriod: round2(soldMap.get(pid) ?? 0),
        avgDailySales: round2(avgDaily),
        daysOfCover: daysOfCover === null ? null : Math.floor(daysOfCover),
        suggestedQty,
        suggestedTransferQty,
        estCostLyd: round2(suggestedQty * num(p.cost_lyd)),
        estCostUsd: round2(suggestedQty * num(p.cost_usd)),
        lastSupplier: supMap.get(pid) ?? null,
        urgency,
      });
    }
    const order = { out: 0, critical: 1, low: 2 } as const;
    suggestions.sort((a, b) => order[a.urgency as keyof typeof order] - order[b.urgency as keyof typeof order] || (a.daysOfCover ?? 9999) - (b.daysOfCover ?? 9999));
    res.json({
      days,
      leadDays,
      coverDays,
      suggestions,
      totalEstCostLyd: round2(suggestions.reduce((s, x) => s + x.estCostLyd, 0)),
    });
  } catch (err) {
    req.log.error({ err }, "Reorder suggestions error");
    res.status(500).json({ error: "Server error" });
  }
});

/** Turn selected reorder suggestions into a purchase request. */
router.post("/reports/reorder/requisition", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const clean = items
    .map((i: any) => ({ productId: Number(i?.productId), quantity: Number(i?.quantity) }))
    .filter((i: any) => Number.isInteger(i.productId) && i.productId > 0 && Number.isFinite(i.quantity) && i.quantity > 0 && i.quantity <= MAX_AMOUNT);
  if (clean.length === 0) {
    res.status(400).json({ error: "اختر صنفاً واحداً على الأقل" });
    return;
  }
  try {
    const products = await q(
      `SELECT id, name, unit FROM products WHERE id IN (${clean.map(() => "?").join(",")})`,
      clean.map((i: any) => i.productId),
    );
    const byId = new Map(products.map((p) => [num(p.id), p]));
    const title = String(req.body?.title ?? "").trim() || `طلب شراء مقترح — ${today()}`;
    const newReqId = `(SELECT MAX(id) FROM requisitions)`;
    await sqliteClient.batch(
      [
        { sql: "INSERT INTO requisitions (created_at, title, notes) VALUES (?, ?, ?)", args: [new Date().toISOString(), title, "أُنشئ من اقتراحات إعادة الطلب"] },
        ...clean
          .filter((i: any) => byId.has(i.productId))
          .map((i: any) => ({
            sql: `INSERT INTO requisition_items (requisition_id, name, quantity, unit, notes) VALUES (${newReqId}, ?, ?, ?, '')`,
            args: [byId.get(i.productId).name, i.quantity, byId.get(i.productId).unit ?? "قطعة"],
          })),
      ],
      "write",
    );
    const [created] = await q("SELECT MAX(id) AS id FROM requisitions");
    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "requisition_from_reorder",
      entityType: "requisition",
      entityId: num(created?.id),
      description: `طلب شراء من اقتراحات إعادة الطلب (${clean.length} صنف)`,
    });
    res.status(201).json({ id: num(created?.id), title });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Reorder requisition error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Dead stock ─────────────── */

router.get("/reports/dead-stock", requireAuth, requirePermission("inventory", "reports"), async (req, res) => {
  try {
    const days = Math.min(730, Math.max(7, parseInt(String(req.query.days ?? "60")) || 60));
    const cutoff = daysAgo(days);
    const rows = await q(
      `SELECT p.id, p.name, p.category, p.unit, p.barcode, p.stock, p.cost_lyd, p.cost_usd, p.sell_price_lyd,
              (SELECT MAX(${localDate("i.created_at")}) FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
                 WHERE ii.product_id = p.id AND i.type != 'Proforma') AS last_sale,
              (SELECT MAX(${localDate("pu.created_at")}) FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id
                 WHERE pi.product_id = p.id) AS last_purchase
       FROM products p
       WHERE p.stock > 0`,
    );
    const nowMs = new Date(today() + "T00:00:00").getTime();
    const ageOf = (d: string | null) => (d ? Math.floor((nowMs - new Date(d + "T00:00:00").getTime()) / 86400000) : null);
    const items = rows
      // Dead: nothing sold since the cutoff, and not just bought (new stock hasn't had a chance to sell)
      .filter((r) => (!r.last_sale || r.last_sale < cutoff) && (!r.last_purchase || r.last_purchase < cutoff))
      .map((r) => ({
        productId: num(r.id),
        name: r.name,
        category: r.category,
        unit: r.unit,
        barcode: r.barcode,
        stock: num(r.stock),
        lastSaleDate: r.last_sale ?? null,
        daysSinceSale: ageOf(r.last_sale),
        lastPurchaseDate: r.last_purchase ?? null,
        costValueLyd: round2(num(r.stock) * num(r.cost_lyd)),
        costValueUsd: round2(num(r.stock) * num(r.cost_usd)),
        retailValueLyd: round2(num(r.stock) * num(r.sell_price_lyd)),
      }))
      .sort((a, b) => b.costValueLyd - a.costValueLyd);
    res.json({
      days,
      items,
      totalCostValueLyd: round2(items.reduce((s, i) => s + i.costValueLyd, 0)),
      totalCostValueUsd: round2(items.reduce((s, i) => s + i.costValueUsd, 0)),
    });
  } catch (err) {
    req.log.error({ err }, "Dead stock error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Profit per item and category ─────────────── */

router.get("/reports/profit-by-item", requireAuth, requirePermission("finance", "reports"), requireCostAccess, async (req, res) => {
  try {
    const to = dateParam(req.query.to, today());
    const from = dateParam(req.query.from, daysAgo(29));
    // Sales are counted on the sale day, returns on the day they happen
    const sold = await q(
      `SELECT ii.product_id,
              SUM(ii.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)) AS qty,
              SUM(ii.quantity * ii.unit_price_lyd) AS revenue,
              SUM(ii.quantity * ii.unit_price_usd) AS revenue_usd,
              SUM(ii.quantity * ii.unit_cost_lyd) AS cost,
              SUM(ii.quantity * ii.unit_cost_usd) AS cost_usd,
              SUM(ii.quantity * MAX(ii.list_price_lyd - ii.unit_price_lyd, 0)) AS discount
       FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
       WHERE i.type != 'Proforma' AND ${localDate("i.created_at")} BETWEEN ? AND ?
       GROUP BY ii.product_id`,
      [from, to],
    );
    const returned = await q(
      `SELECT ri.product_id,
              SUM(ri.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)) AS qty,
              SUM(ri.quantity * ri.unit_price_lyd) AS revenue,
              SUM(ri.quantity * ri.unit_price_usd) AS revenue_usd,
              SUM(ri.quantity * ri.unit_cost_lyd) AS cost,
              SUM(ri.quantity * ri.unit_cost_usd) AS cost_usd
       FROM invoice_return_items ri JOIN invoice_returns r ON r.id = ri.return_id LEFT JOIN invoice_items ii ON ii.id = ri.invoice_item_id
       WHERE ${localDate("r.created_at")} BETWEEN ? AND ?
       GROUP BY ri.product_id`,
      [from, to],
    );
    const products = await q(`SELECT id, name, category FROM products`);
    const pMap = new Map(products.map((p) => [num(p.id), p]));

    type Agg = { qty: number; revenue: number; revenueUsd: number; cost: number; costUsd: number; discount: number; returnedQty: number };
    const byProduct = new Map<number, Agg>();
    const get = (id: number) => {
      let a = byProduct.get(id);
      if (!a) {
        a = { qty: 0, revenue: 0, revenueUsd: 0, cost: 0, costUsd: 0, discount: 0, returnedQty: 0 };
        byProduct.set(id, a);
      }
      return a;
    };
    for (const r of sold) {
      const a = get(num(r.product_id));
      a.qty += num(r.qty);
      a.revenue += num(r.revenue);
      a.revenueUsd += num(r.revenue_usd);
      a.cost += num(r.cost);
      a.costUsd += num(r.cost_usd);
      a.discount += num(r.discount);
    }
    for (const r of returned) {
      const a = get(num(r.product_id));
      a.qty -= num(r.qty);
      a.returnedQty += num(r.qty);
      a.revenue -= num(r.revenue);
      a.revenueUsd -= num(r.revenue_usd);
      a.cost -= num(r.cost);
      a.costUsd -= num(r.cost_usd);
    }

    const items = [...byProduct.entries()]
      .map(([id, a]) => {
        const p = pMap.get(id);
        const profit = a.revenue - a.cost;
        return {
          productId: id,
          name: p?.name ?? "منتج محذوف",
          category: p?.category || "غير مصنف",
          quantity: round2(a.qty),
          returnedQty: round2(a.returnedQty),
          revenueLyd: round2(a.revenue),
          revenueUsd: round2(a.revenueUsd),
          costLyd: round2(a.cost),
          costUsd: round2(a.costUsd),
          profitLyd: round2(profit),
          profitUsd: round2(a.revenueUsd - a.costUsd),
          marginPct: a.revenue > 0 ? round2((profit / a.revenue) * 100) : 0,
          discountLyd: round2(a.discount),
        };
      })
      .sort((x, y) => y.profitLyd - x.profitLyd);

    const catMap = new Map<string, { revenueLyd: number; costLyd: number; profitLyd: number; revenueUsd: number; profitUsd: number; quantity: number; items: number }>();
    for (const i of items) {
      const c = catMap.get(i.category) ?? { revenueLyd: 0, costLyd: 0, profitLyd: 0, revenueUsd: 0, profitUsd: 0, quantity: 0, items: 0 };
      c.revenueLyd += i.revenueLyd;
      c.costLyd += i.costLyd;
      c.profitLyd += i.profitLyd;
      c.revenueUsd += i.revenueUsd;
      c.profitUsd += i.profitUsd;
      c.quantity += i.quantity;
      c.items += 1;
      catMap.set(i.category, c);
    }
    const categories = [...catMap.entries()]
      .map(([category, c]) => ({
        category,
        itemCount: c.items,
        quantity: round2(c.quantity),
        revenueLyd: round2(c.revenueLyd),
        revenueUsd: round2(c.revenueUsd),
        costLyd: round2(c.costLyd),
        profitLyd: round2(c.profitLyd),
        profitUsd: round2(c.profitUsd),
        marginPct: c.revenueLyd > 0 ? round2((c.profitLyd / c.revenueLyd) * 100) : 0,
      }))
      .sort((x, y) => y.profitLyd - x.profitLyd);

    const totals = items.reduce(
      (t, i) => ({ revenueLyd: t.revenueLyd + i.revenueLyd, costLyd: t.costLyd + i.costLyd, profitLyd: t.profitLyd + i.profitLyd, discountLyd: t.discountLyd + i.discountLyd }),
      { revenueLyd: 0, costLyd: 0, profitLyd: 0, discountLyd: 0 },
    );
    res.json({ from, to, items, categories, totals: { ...totals, marginPct: totals.revenueLyd > 0 ? round2((totals.profitLyd / totals.revenueLyd) * 100) : 0 } });
  } catch (err) {
    req.log.error({ err }, "Profit by item error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Sales by cashier and by hour ─────────────── */

router.get("/reports/sales-by-cashier", requireAuth, requirePermission("finance", "reports"), async (req, res) => {
  try {
    const to = dateParam(req.query.to, today());
    const from = dateParam(req.query.from, daysAgo(29));
    const byCashier = await q(
      `SELECT COALESCE(NULLIF(created_by, ''), 'غير معروف') AS cashier,
              COUNT(*) AS invoice_count,
              SUM(total_lyd + returned_lyd) AS sales,
              SUM(discount_lyd) AS discount
       FROM invoices
       WHERE type != 'Proforma' AND ${localDate("created_at")} BETWEEN ? AND ?
       GROUP BY cashier`,
      [from, to],
    );
    const returnsByCashier = await q(
      `SELECT COALESCE(NULLIF(created_by, ''), 'غير معروف') AS cashier, COUNT(*) AS cnt, SUM(value_lyd) AS value
       FROM invoice_returns
       WHERE ${localDate("created_at")} BETWEEN ? AND ?
       GROUP BY cashier`,
      [from, to],
    );
    const retMap = new Map(returnsByCashier.map((r) => [String(r.cashier), r]));
    const cashierNames = new Set([...byCashier.map((r) => String(r.cashier)), ...retMap.keys()]);
    const cashiers = [...cashierNames]
      .map((name) => {
        const s = byCashier.find((r) => String(r.cashier) === name);
        const r = retMap.get(name);
        const sales = num(s?.sales);
        const returns = num(r?.value);
        const count = num(s?.invoice_count);
        return {
          cashier: name,
          invoiceCount: count,
          salesLyd: round2(sales),
          returnsLyd: round2(returns),
          returnCount: num(r?.cnt),
          netSalesLyd: round2(sales - returns),
          discountLyd: round2(num(s?.discount)),
          avgTicketLyd: count > 0 ? round2(sales / count) : 0,
        };
      })
      .sort((a, b) => b.netSalesLyd - a.netSalesLyd);

    const hours = await q(
      `SELECT ${localHour("created_at")} AS hour, COUNT(*) AS invoice_count, SUM(total_lyd + returned_lyd) AS sales
       FROM invoices
       WHERE type != 'Proforma' AND ${localDate("created_at")} BETWEEN ? AND ?
       GROUP BY hour`,
      [from, to],
    );
    const hourMap = new Map(hours.map((h) => [num(h.hour), h]));
    const byHour = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      invoiceCount: num(hourMap.get(h)?.invoice_count),
      salesLyd: round2(num(hourMap.get(h)?.sales)),
    }));
    res.json({ from, to, cashiers, byHour });
  } catch (err) {
    req.log.error({ err }, "Sales by cashier error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Daily summary ─────────────── */

/**
 * What is still owed today on the credit sales made on `date`. Later customer
 * payments settle each customer's oldest invoices first (the same rule as the
 * debt reports), and returns already reduce the invoice, so a credit sale drops
 * out of this figure once it has been paid off.
 */
async function stillUnpaidForRange(from: string, to: string): Promise<number> {
  const invoices = await q(`
    SELECT id, customer_id, total_lyd, paid_lyd, ${localDate("created_at")} AS day
    FROM invoices
    WHERE type != 'Proforma'
    ORDER BY customer_id, created_at ASC
  `);
  const payments = await q(`SELECT customer_id, COALESCE(SUM(amount_lyd), 0) AS total FROM customer_payments GROUP BY customer_id`);
  const remainingPay = new Map(payments.map((p) => [num(p.customer_id), num(p.total)]));
  let unpaid = 0;
  for (const inv of invoices) {
    const cid = num(inv.customer_id);
    const owed = Math.max(0, num(inv.total_lyd) - num(inv.paid_lyd));
    if (owed <= 0.005) continue;
    const pay = remainingPay.get(cid) ?? 0;
    const settled = Math.min(pay, owed);
    remainingPay.set(cid, pay - settled);
    const day = String(inv.day);
    if (day >= from && day <= to) unpaid += owed - settled;
  }
  return unpaid;
}

/**
 * Sales summary for the shop days from..to (inclusive, YYYY-MM-DD). Invoices count at gross
 * value on their sale day and returns are subtracted on the return day (AGENTS rule 6), so
 * the same numbers come out whether you ask for one day or a whole month.
 */
export async function buildPeriodSummary(from: string, to: string) {
  const rate = await getCurrentRate();
  const [sales] = await q(
    `SELECT COUNT(*) AS cnt,
            COALESCE(SUM(total_lyd + returned_lyd), 0) AS gross,
            COALESCE(SUM((total_lyd + returned_lyd) / COALESCE(NULLIF(exchange_rate, 0), 7.0)), 0) AS gross_usd,
            COALESCE(SUM(paid_lyd + refunded_lyd), 0) AS paid_at_sale,
            COALESCE(SUM(discount_lyd), 0) AS discount
     FROM invoices WHERE type != 'Proforma' AND ${localDate("created_at")} BETWEEN ? AND ?`,
    [from, to],
  );
  const [cost] = await q(
    `SELECT COALESCE(SUM(ii.quantity * ii.unit_cost_lyd), 0) AS cost
     FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.type != 'Proforma' AND ${localDate("i.created_at")} BETWEEN ? AND ?`,
    [from, to],
  );
  const [rets] = await q(
    `SELECT COUNT(*) AS cnt, COALESCE(SUM(value_lyd), 0) AS value, COALESCE(SUM(cost_lyd), 0) AS cost,
            COALESCE(SUM(value_lyd / COALESCE(NULLIF(exchange_rate, 0), 7.0)), 0) AS value_usd,
            COALESCE(SUM(refund_lyd), 0) AS refund
     FROM invoice_returns WHERE ${localDate("created_at")} BETWEEN ? AND ?`,
    [from, to],
  );
  const [payments] = await q(
    `SELECT COALESCE(SUM(amount_lyd), 0) AS total FROM customer_payments WHERE ${localDate("created_at")} BETWEEN ? AND ?`,
    [from, to],
  );
  const [expenses] = await q(
    `SELECT COALESCE(SUM(amount_lyd), 0) AS total FROM expenses WHERE ${localDate("created_at")} BETWEEN ? AND ?`,
    [from, to],
  );
  const top = await q(
    `SELECT p.name, SUM(ii.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)) AS qty, SUM(ii.quantity * ii.unit_price_lyd) AS revenue
     FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id LEFT JOIN products p ON p.id = ii.product_id
     WHERE i.type != 'Proforma' AND ${localDate("i.created_at")} BETWEEN ? AND ?
     GROUP BY ii.product_id ORDER BY revenue DESC LIMIT 5`,
    [from, to],
  );
  const [lowStock] = await q(`SELECT COUNT(*) AS c FROM products WHERE stock <= min_stock`);
  const [debt] = await q(`
    SELECT COALESCE(SUM(MAX(d, 0)), 0) AS total FROM (
      SELECT c.id,
        COALESCE((SELECT SUM(total_lyd - paid_lyd) FROM invoices WHERE customer_id = c.id AND type != 'Proforma'), 0)
        - COALESCE((SELECT SUM(amount_lyd) FROM customer_payments WHERE customer_id = c.id), 0) AS d
      FROM customers c
    )`);

  const grossSales = num(sales?.gross);
  const returnsValue = num(rets?.value);
  const netSales = grossSales - returnsValue;
  const netCost = num(cost?.cost) - num(rets?.cost);
  const grossProfit = netSales - netCost;
  const cashIn = num(sales?.paid_at_sale) + num(payments?.total) - num(rets?.refund);
  const newCredit = await stillUnpaidForRange(from, to);
  const exp = num(expenses?.total);

  return {
    from,
    to,
    usdRate: rate,
    invoiceCount: num(sales?.cnt),
    grossSalesLyd: round2(grossSales),
    returnsLyd: round2(returnsValue),
    returnCount: num(rets?.cnt),
    netSalesLyd: round2(netSales),
    netSalesUsd: round2(num(sales?.gross_usd) - num(rets?.value_usd)),
    grossProfitLyd: round2(grossProfit),
    discountLyd: round2(num(sales?.discount)),
    collectedLyd: round2(cashIn),
    customerPaymentsLyd: round2(num(payments?.total)),
    refundsLyd: round2(num(rets?.refund)),
    newCreditLyd: round2(newCredit),
    expensesLyd: round2(exp),
    netAfterExpensesLyd: round2(grossProfit - exp),
    lowStockCount: num(lowStock?.c),
    outstandingDebtLyd: round2(num(debt?.total)),
    topProducts: top.map((t) => ({ name: t.name ?? "منتج محذوف", quantity: round2(num(t.qty)), revenueLyd: round2(num(t.revenue)) })),
  };
}

/** `withProfit: false` leaves the profit line out of the ready-to-send message. */
export async function buildDailySummary(date: string, { withProfit = true } = {}) {
  const { from: _from, to: _to, ...totals } = await buildPeriodSummary(date, date);
  const summary = { date, ...totals };
  // The dollar of that day, not of the day somebody reads the message
  const [dayEnd] = await q(`SELECT ${rateAtSql("datetime(?, '+1 day', '-1 second', 'utc')")} AS rate`, [date]);
  const dayRate = date < today() ? num(dayEnd?.rate) : summary.usdRate;
  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const message = [
    `📊 ملخص يوم ${date}`,
    `🧾 عدد الفواتير: ${summary.invoiceCount}`,
    `💰 صافي المبيعات: ${fmt(summary.netSalesLyd)} د.ل ($${fmt(summary.netSalesUsd)})`,
    summary.returnsLyd > 0 ? `↩️ المرتجعات: ${fmt(summary.returnsLyd)} د.ل` : null,
    withProfit ? `📈 مجمل الربح: ${fmt(summary.grossProfitLyd)} د.ل` : null,
    summary.discountLyd > 0 ? `🏷️ الخصومات: ${fmt(summary.discountLyd)} د.ل` : null,
    `💵 المقبوضات: ${fmt(summary.collectedLyd)} د.ل`,
    `📝 مبيعات آجلة جديدة: ${fmt(summary.newCreditLyd)} د.ل`,
    `💸 المصروفات: ${fmt(summary.expensesLyd)} د.ل`,
    `🏦 إجمالي ديون العملاء: ${fmt(summary.outstandingDebtLyd)} د.ل`,
    `⚠️ أصناف تحت الحد الأدنى: ${summary.lowStockCount}`,
    summary.topProducts.length ? `🔝 الأكثر مبيعاً: ${summary.topProducts.map((t) => `${t.name} (${fmt(t.quantity)})`).join("، ")}` : null,
    `💱 سعر الدولار: ${dayRate} د.ل`,
  ]
    .filter(Boolean)
    .join("\n");
  return { ...summary, message };
}

router.get("/reports/daily-summary", requireAuth, requirePermission("dashboard", "reports", "finance"), async (req, res) => {
  try {
    const date = dateParam(req.query.date, today());
    const summary = await buildDailySummary(date, { withProfit: canSeeCosts(req.user) });
    const [settings] = await db
      .select({ ownerPhone: companySettingsTable.owner_phone })
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));
    res.json({ ...summary, ownerPhone: settings?.ownerPhone ?? "" });
  } catch (err) {
    req.log.error({ err }, "Daily summary error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── P&L Comprehensive Income Statement ─────────────── */

router.get("/reports/pnl", requireAuth, requirePermission("finance", "reports"), requireCostAccess, async (req, res) => {
  try {
    const rate = await getCurrentRate();
    const defaultStart = today().slice(0, 8) + "01";
    const startDate = dateParam(req.query.startDate ?? req.query.from, defaultStart);
    const endDate = dateParam(req.query.endDate ?? req.query.to, today());

    // Calculate equivalent preceding period length
    // Whole days, counted in UTC so the shop's time zone cannot move them
    const startMs = Date.parse(startDate + "T00:00:00Z");
    const endMs = Date.parse(endDate + "T00:00:00Z");
    // dateParam only checks the YYYY-MM-DD shape; a day like 2026-13-45 is not a date
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      res.status(400).json({ error: "التاريخ غير صالح", code: "INVALID_DATE" });
      return;
    }
    const DAY = 86400000;
    const days = Math.max(1, Math.round((endMs - startMs) / DAY) + 1);
    const priorStartDate = new Date(startMs - days * DAY).toISOString().slice(0, 10);
    const priorEndDate = new Date(startMs - DAY).toISOString().slice(0, 10);

    const computePeriod = async (start: string, end: string) => {
      // 1. Invoices & Gross Sales
      const invs = await q(`
        SELECT COUNT(*) AS invoice_count,
               COALESCE(SUM(total_lyd + returned_lyd), 0) AS gross_sales_lyd,
               COALESCE(SUM(CASE WHEN total_usd > 0 THEN total_usd + returned_usd WHEN exchange_rate > 0 THEN (total_lyd + returned_lyd) / exchange_rate ELSE (total_lyd + returned_lyd) / ${rate} END), 0) AS gross_sales_usd,
               COALESCE(SUM(discount_lyd), 0) AS discount_lyd
        FROM invoices
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
          AND type != 'Proforma'
      `, [start, end]);

      const invoiceCount = num(invs[0]?.invoice_count);
      const grossSalesLyd = num(invs[0]?.gross_sales_lyd);
      const grossSalesUsd = num(invs[0]?.gross_sales_usd);
      const discountLyd = num(invs[0]?.discount_lyd);

      // 2. Returns in this period
      const returns = await q(`
        SELECT COALESCE(SUM(value_lyd), 0) AS returns_lyd,
               COALESCE(SUM(value_usd), 0) AS returns_usd,
               COALESCE(SUM(cost_lyd), 0) AS returns_cost_lyd,
               COALESCE(SUM(cost_usd), 0) AS returns_cost_usd,
               COUNT(*) AS return_count
        FROM invoice_returns
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
      `, [start, end]);

      const returnsLyd = num(returns[0]?.returns_lyd);
      const returnsUsd = num(returns[0]?.returns_usd);
      const returnsCostLyd = num(returns[0]?.returns_cost_lyd);
      const returnsCostUsd = num(returns[0]?.returns_cost_usd);
      const returnCount = num(returns[0]?.return_count);

      const netRevenueLyd = Math.max(0, grossSalesLyd - returnsLyd);
      const netRevenueUsd = Math.max(0, grossSalesUsd - returnsUsd);

      // 3. COGS for sold lines in this period
      const cogs = await q(`
        SELECT COALESCE(SUM(ii.quantity * ii.unit_cost_lyd), 0) AS cogs_lyd,
               COALESCE(SUM(ii.quantity * ii.unit_cost_usd), 0) AS cogs_usd
        FROM invoice_items ii
        JOIN invoices i ON i.id = ii.invoice_id
        WHERE ${localDate("i.created_at")} >= ? AND ${localDate("i.created_at")} <= ?
          AND i.type != 'Proforma'
      `, [start, end]);

      const soldItemsCostLyd = num(cogs[0]?.cogs_lyd);
      const soldItemsCostUsd = num(cogs[0]?.cogs_usd);
      const netCogsLyd = Math.max(0, soldItemsCostLyd - returnsCostLyd);
      const netCogsUsd = Math.max(0, soldItemsCostUsd - returnsCostUsd);

      const grossProfitLyd = netRevenueLyd - netCogsLyd;
      const grossProfitUsd = netRevenueUsd - netCogsUsd;
      const grossMarginPct = netRevenueLyd > 0 ? (grossProfitLyd / netRevenueLyd) * 100 : 0;

      // 4. Operating Expenses in this period
      const exps = await q(`
        SELECT category,
               COALESCE(SUM(amount_lyd), 0) AS total_lyd,
               COALESCE(SUM(amount_usd), 0) AS total_usd,
               COUNT(*) AS count
        FROM expenses
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
        GROUP BY category
        ORDER BY total_lyd DESC
      `, [start, end]);

      let totalExpensesLyd = 0;
      let totalExpensesUsd = 0;
      for (const e of exps) {
        totalExpensesLyd += num(e.total_lyd);
        totalExpensesUsd += num(e.total_usd);
      }

      const expensesByCategory = exps.map((e) => ({
        category: e.category || "عام",
        totalLyd: round2(num(e.total_lyd)),
        totalUsd: round2(num(e.total_usd)),
        count: num(e.count),
        pctOfTotal: totalExpensesLyd > 0 ? round2((num(e.total_lyd) / totalExpensesLyd) * 100) : 0,
      }));

      // 5. Operating Net Profit
      const netProfitLyd = grossProfitLyd - totalExpensesLyd;
      const netProfitUsd = grossProfitUsd - totalExpensesUsd;
      const netMarginPct = netRevenueLyd > 0 ? (netProfitLyd / netRevenueLyd) * 100 : 0;

      const avgBasketSizeLyd = invoiceCount > 0 ? netRevenueLyd / invoiceCount : 0;

      return {
        startDate: start,
        endDate: end,
        invoiceCount,
        returnCount,
        grossSalesLyd: round2(grossSalesLyd),
        grossSalesUsd: round2(grossSalesUsd),
        discountLyd: round2(discountLyd),
        returnsLyd: round2(returnsLyd),
        returnsUsd: round2(returnsUsd),
        netRevenueLyd: round2(netRevenueLyd),
        netRevenueUsd: round2(netRevenueUsd),
        netCogsLyd: round2(netCogsLyd),
        netCogsUsd: round2(netCogsUsd),
        grossProfitLyd: round2(grossProfitLyd),
        grossProfitUsd: round2(grossProfitUsd),
        grossMarginPct: round2(grossMarginPct),
        totalExpensesLyd: round2(totalExpensesLyd),
        totalExpensesUsd: round2(totalExpensesUsd),
        expensesByCategory,
        netProfitLyd: round2(netProfitLyd),
        netProfitUsd: round2(netProfitUsd),
        netMarginPct: round2(netMarginPct),
        avgBasketSizeLyd: round2(avgBasketSizeLyd),
      };
    };

    const currentPeriod = await computePeriod(startDate, endDate);
    const priorPeriod = await computePeriod(priorStartDate, priorEndDate);

    // Compute Growth Metrics %
    const calcGrowth = (curr: number, prior: number) => {
      if (prior === 0) return null; // nothing to compare with: no percentage, rather than "+100%"
      return round2(((curr - prior) / Math.abs(prior)) * 100);
    };

    const growth = {
      revenueGrowthPct: calcGrowth(currentPeriod.netRevenueLyd, priorPeriod.netRevenueLyd),
      grossProfitGrowthPct: calcGrowth(currentPeriod.grossProfitLyd, priorPeriod.grossProfitLyd),
      expensesGrowthPct: calcGrowth(currentPeriod.totalExpensesLyd, priorPeriod.totalExpensesLyd),
      netProfitGrowthPct: calcGrowth(currentPeriod.netProfitLyd, priorPeriod.netProfitLyd),
      invoiceCountGrowthPct: calcGrowth(currentPeriod.invoiceCount, priorPeriod.invoiceCount),
    };

    res.json({
      usdRate: rate,
      current: currentPeriod,
      prior: priorPeriod,
      growth,
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "P&L report error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Customer Profitability ─────────────── */

router.get("/reports/customer-profitability", requireAuth, requirePermission("finance", "reports", "customers"), requireCostAccess, async (req, res) => {
  try {
    const rate = await getCurrentRate();
    const startDate = dateParam(req.query.from || req.query.startDate, daysAgo(29));
    const endDate = dateParam(req.query.to || req.query.endDate, today());
    const limit = Math.min(200, Math.max(10, num(req.query.limit) || 50));

    // Aggregate sales & lines per customer
    const rows = await q(`
      SELECT c.id AS customer_id,
             c.name AS customer_name,
             c.phone,
             c.is_general,
             COUNT(DISTINCT i.id) AS invoice_count,
             COALESCE(SUM(ii.quantity * ii.unit_price_lyd), 0) AS gross_sales_lyd,
             COALESCE(SUM(ii.quantity * ii.unit_price_usd), 0) AS gross_sales_usd,
             COALESCE(SUM(ii.quantity * ii.unit_cost_lyd), 0) AS cogs_lyd,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd), 0) AS cogs_usd,
             MAX(i.created_at) AS last_invoice_at
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id
      JOIN invoice_items ii ON ii.invoice_id = i.id
      WHERE ${localDate("i.created_at")} >= ? AND ${localDate("i.created_at")} <= ?
        AND i.type != 'Proforma'
      GROUP BY c.id
    `, [startDate, endDate]);

    // Returns per customer in period
    const returnsRows = await q(`
      SELECT customer_id,
             COALESCE(SUM(value_lyd), 0) AS ret_val_lyd,
             COALESCE(SUM(value_usd), 0) AS ret_val_usd,
             COALESCE(SUM(cost_lyd), 0) AS ret_cost_lyd,
             COALESCE(SUM(cost_usd), 0) AS ret_cost_usd
      FROM invoice_returns
      WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
      GROUP BY customer_id
    `, [startDate, endDate]);

    const returnMap = new Map(returnsRows.map((r) => [
      num(r.customer_id),
      {
        valLyd: num(r.ret_val_lyd),
        valUsd: num(r.ret_val_usd),
        costLyd: num(r.ret_cost_lyd),
        costUsd: num(r.ret_cost_usd),
      },
    ]));

    const customers = rows.map((r) => {
      const cid = num(r.customer_id);
      const ret = returnMap.get(cid) || { valLyd: 0, valUsd: 0, costLyd: 0, costUsd: 0 };
      const grossSalesLyd = num(r.gross_sales_lyd);
      const grossSalesUsd = num(r.gross_sales_usd);
      const netSalesLyd = Math.max(0, grossSalesLyd - ret.valLyd);
      const netSalesUsd = Math.max(0, grossSalesUsd - ret.valUsd);
      const netCogsLyd = Math.max(0, num(r.cogs_lyd) - ret.costLyd);
      const netCogsUsd = Math.max(0, num(r.cogs_usd) - ret.costUsd);
      const netProfitLyd = netSalesLyd - netCogsLyd;
      const netProfitUsd = netSalesUsd - netCogsUsd;
      const marginPct = netSalesLyd > 0 ? (netProfitLyd / netSalesLyd) * 100 : 0;

      return {
        customerId: cid,
        name: r.customer_name || "زبون غير معروف",
        phone: r.phone || null,
        isGeneral: Boolean(r.is_general),
        invoiceCount: num(r.invoice_count),
        grossSalesLyd: round2(grossSalesLyd),
        grossSalesUsd: round2(grossSalesUsd),
        returnsLyd: round2(ret.valLyd),
        returnsUsd: round2(ret.valUsd),
        netRevenueLyd: round2(netSalesLyd),
        netSalesLyd: round2(netSalesLyd),
        costLyd: round2(netCogsLyd),
        cogsLyd: round2(netCogsLyd),
        netProfitLyd: round2(netProfitLyd),
        profitLyd: round2(netProfitLyd),
        profitUsd: round2(netProfitUsd),
        netProfitUsd: round2(netProfitUsd),
        marginPct: round2(marginPct),
        lastInvoiceAt: r.last_invoice_at ? safeIsoString(r.last_invoice_at) : null,
      };
    });

    // Sort by highest net profit
    customers.sort((a, b) => b.netProfitLyd - a.netProfitLyd);

    let totalInvoices = 0;
    let totalGrossSalesLyd = 0;
    let totalReturnsLyd = 0;
    let totalNetRevenueLyd = 0;
    let totalCostLyd = 0;
    let totalNetProfitLyd = 0;
    let totalProfitUsd = 0;

    for (const c of customers) {
      totalInvoices += c.invoiceCount;
      totalGrossSalesLyd += c.grossSalesLyd;
      totalReturnsLyd += c.returnsLyd;
      totalNetRevenueLyd += c.netRevenueLyd;
      totalCostLyd += c.costLyd;
      totalNetProfitLyd += c.netProfitLyd;
      totalProfitUsd += c.profitUsd;
    }

    const overallMargin = totalNetRevenueLyd > 0 ? (totalNetProfitLyd / totalNetRevenueLyd) * 100 : 0;

    const totals = {
      customersCount: customers.length,
      invoicesCount: totalInvoices,
      grossSalesLyd: round2(totalGrossSalesLyd),
      returnsLyd: round2(totalReturnsLyd),
      netRevenueLyd: round2(totalNetRevenueLyd),
      netSalesLyd: round2(totalNetRevenueLyd),
      costLyd: round2(totalCostLyd),
      cogsLyd: round2(totalCostLyd),
      netProfitLyd: round2(totalNetProfitLyd),
      profitUsd: round2(totalProfitUsd),
      netProfitUsd: round2(totalProfitUsd),
      marginPct: round2(overallMargin),
    };

    res.json({
      from: startDate,
      to: endDate,
      startDate,
      endDate,
      usdRate: rate,
      totalCustomers: customers.length,
      totals,
      customers: customers.slice(0, limit),
    });
  } catch (err) {
    req.log.error({ err }, "Customer profitability error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Category Profitability ─────────────── */

router.get("/reports/category-profitability", requireAuth, requirePermission("finance", "reports", "inventory"), requireCostAccess, async (req, res) => {
  try {
    const rate = await getCurrentRate();
    const startDate = dateParam(req.query.from || req.query.startDate, daysAgo(29));
    const endDate = dateParam(req.query.to || req.query.endDate, today());

    const rows = await q(`
      SELECT COALESCE(NULLIF(p.category, ''), 'غير مصنف') AS category_name,
             COUNT(DISTINCT p.id) AS distinct_products,
             COALESCE(SUM(ii.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)), 0) AS total_units_sold,
             COALESCE(SUM(ii.quantity * ii.unit_price_lyd), 0) AS gross_revenue_lyd,
             COALESCE(SUM(ii.quantity * ii.unit_price_usd), 0) AS gross_revenue_usd,
             COALESCE(SUM(ii.quantity * ii.unit_cost_lyd), 0) AS cogs_lyd,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd), 0) AS cogs_usd
      FROM invoice_items ii
      JOIN invoices i ON i.id = ii.invoice_id
      LEFT JOIN products p ON p.id = ii.product_id
      WHERE ${localDate("i.created_at")} >= ? AND ${localDate("i.created_at")} <= ?
        AND i.type != 'Proforma'
      GROUP BY COALESCE(NULLIF(p.category, ''), 'غير مصنف')
    `, [startDate, endDate]);

    // Returns by category
    const returnRows = await q(`
      SELECT COALESCE(NULLIF(p.category, ''), 'غير مصنف') AS category_name,
             COALESCE(SUM(iri.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)), 0) AS returned_units,
             COALESCE(SUM(iri.quantity * iri.unit_price_lyd), 0) AS ret_val_lyd,
             COALESCE(SUM(iri.quantity * iri.unit_price_usd), 0) AS ret_val_usd,
             COALESCE(SUM(iri.quantity * iri.unit_cost_lyd), 0) AS ret_cost_lyd,
             COALESCE(SUM(iri.quantity * iri.unit_cost_usd), 0) AS ret_cost_usd
      FROM invoice_return_items iri
      JOIN invoice_returns ir ON ir.id = iri.return_id
      LEFT JOIN invoice_items ii ON ii.id = iri.invoice_item_id
      LEFT JOIN products p ON p.id = iri.product_id
      WHERE ${localDate("ir.created_at")} >= ? AND ${localDate("ir.created_at")} <= ?
      GROUP BY COALESCE(NULLIF(p.category, ''), 'غير مصنف')
    `, [startDate, endDate]);

    const returnMap = new Map(returnRows.map((r) => [
      r.category_name,
      {
        retUnits: num(r.returned_units),
        valLyd: num(r.ret_val_lyd),
        valUsd: num(r.ret_val_usd),
        costLyd: num(r.ret_cost_lyd),
        costUsd: num(r.ret_cost_usd),
      },
    ]));

    let storeTotalProfitLyd = 0;
    const categories = rows.map((r) => {
      const cname = r.category_name;
      const ret = returnMap.get(cname) || { retUnits: 0, valLyd: 0, valUsd: 0, costLyd: 0, costUsd: 0 };
      const netUnits = Math.max(0, num(r.total_units_sold) - ret.retUnits);
      const netRevLyd = Math.max(0, num(r.gross_revenue_lyd) - ret.valLyd);
      const netRevUsd = Math.max(0, num(r.gross_revenue_usd) - ret.valUsd);
      const netCostLyd = Math.max(0, num(r.cogs_lyd) - ret.costLyd);
      const netCostUsd = Math.max(0, num(r.cogs_usd) - ret.costUsd);
      const netProfitLyd = netRevLyd - netCostLyd;
      const netProfitUsd = netRevUsd - netCostUsd;
      const marginPct = netRevLyd > 0 ? (netProfitLyd / netRevLyd) * 100 : 0;
      if (netProfitLyd > 0) storeTotalProfitLyd += netProfitLyd;

      return {
        category: cname,
        categoryName: cname,
        itemCount: num(r.distinct_products),
        distinctProducts: num(r.distinct_products),
        unitsSold: round2(netUnits),
        grossRevenueLyd: round2(num(r.gross_revenue_lyd)),
        returnsLyd: round2(ret.valLyd),
        netRevenueLyd: round2(netRevLyd),
        netRevenueUsd: round2(netRevUsd),
        costLyd: round2(netCostLyd),
        cogsLyd: round2(netCostLyd),
        netProfitLyd: round2(netProfitLyd),
        profitLyd: round2(netProfitLyd),
        netProfitUsd: round2(netProfitUsd),
        profitUsd: round2(netProfitUsd),
        marginPct: round2(marginPct),
      };
    });

    const result = categories.map((c) => ({
      ...c,
      profitSharePct: storeTotalProfitLyd > 0 ? round2((Math.max(0, c.netProfitLyd) / storeTotalProfitLyd) * 100) : 0,
    }));

    result.sort((a, b) => b.netProfitLyd - a.netProfitLyd);

    let totalUnitsSold = 0;
    let totalGrossRevLyd = 0;
    let totalReturnsLyd = 0;
    let totalNetRevLyd = 0;
    let totalCostLyd = 0;
    let totalNetProfitLyd = 0;
    let totalProfitUsd = 0;

    for (const c of result) {
      totalUnitsSold += c.unitsSold;
      totalGrossRevLyd += c.grossRevenueLyd;
      totalReturnsLyd += c.returnsLyd;
      totalNetRevLyd += c.netRevenueLyd;
      totalCostLyd += c.costLyd;
      totalNetProfitLyd += c.netProfitLyd;
      totalProfitUsd += c.profitUsd;
    }

    const overallMargin = totalNetRevLyd > 0 ? (totalNetProfitLyd / totalNetRevLyd) * 100 : 0;

    const totals = {
      categoryCount: result.length,
      totalCategories: result.length,
      unitsSold: round2(totalUnitsSold),
      grossRevenueLyd: round2(totalGrossRevLyd),
      returnsLyd: round2(totalReturnsLyd),
      netRevenueLyd: round2(totalNetRevLyd),
      costLyd: round2(totalCostLyd),
      cogsLyd: round2(totalCostLyd),
      netProfitLyd: round2(totalNetProfitLyd),
      profitUsd: round2(totalProfitUsd),
      netProfitUsd: round2(totalProfitUsd),
      marginPct: round2(overallMargin),
    };

    res.json({
      from: startDate,
      to: endDate,
      startDate,
      endDate,
      usdRate: rate,
      totalCategories: result.length,
      totals,
      categories: result,
    });
  } catch (err) {
    req.log.error({ err }, "Category profitability error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Tax Register ─────────────── */

router.get("/reports/tax-register", requireAuth, requirePermission("finance", "reports"), async (req, res) => {
  try {
    const rate = await getCurrentRate();
    const startDate = dateParam(req.query.startDate ?? req.query.from, daysAgo(30));
    const endDate = dateParam(req.query.endDate ?? req.query.to, today());

    const [settings] = await db
      .select({
        taxNumber: companySettingsTable.tax_number,
        taxRate: companySettingsTable.tax_rate,
      })
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));

    const salesRows = await q(
      `
      SELECT i.id, i.created_at, ${localDate("i.created_at")} AS day,
             i.customer_id, c.name AS customer_name,
             i.total_lyd, i.paid_lyd, i.returned_lyd, i.tax_lyd, i.exchange_rate, i.payment_method
      FROM invoices i
      LEFT JOIN customers c ON c.id = i.customer_id
      WHERE i.type != 'Proforma'
        AND ${localDate("i.created_at")} >= ? AND ${localDate("i.created_at")} <= ?
      ORDER BY i.created_at DESC
      `,
      [startDate, endDate],
    );

    const purchaseRows = await q(
      `
      SELECT p.id, p.created_at, ${localDate("p.created_at")} AS day,
             p.supplier_id, s.name AS supplier_name,
             p.total_lyd, p.paid_lyd, p.returned_lyd, p.tax_lyd, p.exchange_rate
      FROM purchases p
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE ${localDate("p.created_at")} >= ? AND ${localDate("p.created_at")} <= ?
      ORDER BY p.created_at DESC
      `,
      [startDate, endDate],
    );

    let salesGrossLyd = 0;
    let salesReturnsLyd = 0;
    let salesNetLyd = 0;
    let salesTaxLyd = 0;

    const formattedSales = salesRows.map((r) => {
      const tot = num(r.total_lyd);
      const ret = num(r.returned_lyd);
      const gross = tot + ret;
      const tax = num(r.tax_lyd);
      salesGrossLyd += gross;
      salesReturnsLyd += ret;
      salesNetLyd += tot;
      salesTaxLyd += tax;
      return {
        id: num(r.id),
        date: String(r.day),
        createdAt: safeIsoString(r.created_at),
        customerId: num(r.customer_id),
        customerName: r.customer_name ?? "عميل محذوف",
        grossLyd: round2(gross),
        returnsLyd: round2(ret),
        netLyd: round2(tot),
        taxLyd: round2(tax),
        paymentMethod: r.payment_method,
      };
    });

    let purGrossLyd = 0;
    let purReturnsLyd = 0;
    let purNetLyd = 0;
    let purTaxLyd = 0;

    const formattedPurchases = purchaseRows.map((r) => {
      const tot = num(r.total_lyd);
      const ret = num(r.returned_lyd);
      const gross = tot + ret;
      const tax = num(r.tax_lyd);
      purGrossLyd += gross;
      purReturnsLyd += ret;
      purNetLyd += tot;
      purTaxLyd += tax;
      return {
        id: num(r.id),
        date: String(r.day),
        createdAt: safeIsoString(r.created_at),
        supplierId: num(r.supplier_id),
        supplierName: r.supplier_name ?? "مورد محذوف",
        grossLyd: round2(gross),
        returnsLyd: round2(ret),
        netLyd: round2(tot),
        taxLyd: round2(tax),
      };
    });

    const netTaxPayableLyd = round2(salesTaxLyd - purTaxLyd);
    const netTaxPayableUsd = rate > 0 ? round2(netTaxPayableLyd / rate) : 0;
    const taxStatus = netTaxPayableLyd > 0 ? "مستحق السداد" : netTaxPayableLyd < 0 ? "رصيد دائن" : "متوازن";

    res.json({
      from: startDate,
      to: endDate,
      startDate,
      endDate,
      usdRate: rate,
      company: {
        taxNumber: settings?.taxNumber || "",
        taxRate: Number(settings?.taxRate || 0),
      },
      totals: {
        salesInvoicesCount: formattedSales.length,
        salesGrossLyd: round2(salesGrossLyd),
        salesReturnsLyd: round2(salesReturnsLyd),
        salesNetLyd: round2(salesNetLyd),
        taxCollectedOnSalesLyd: round2(salesTaxLyd),
        purchasesCount: formattedPurchases.length,
        purchasesGrossLyd: round2(purGrossLyd),
        purchaseReturnsLyd: round2(purReturnsLyd),
        purchasesNetLyd: round2(purNetLyd),
        taxPaidOnPurchasesLyd: round2(purTaxLyd),
        netTaxPayableLyd,
        netTaxPayableUsd,
        taxStatus,
      },
      salesInvoices: formattedSales,
      purchases: formattedPurchases,
    });
  } catch (err) {
    req.log.error({ err }, "Tax register error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Inventory Valuation (FIFO vs AVCO) ─────────────── */

router.get("/reports/inventory-valuation", requireAuth, requirePermission("inventory", "reports"), requireCostAccess, async (req, res) => {
  try {
    const rate = await getCurrentRate();
    const rows = await q(`
      SELECT p.id, p.name, p.barcode, p.category, p.unit, p.stock,
             p.cost_lyd, p.cost_usd, p.sell_price_lyd, p.sell_price_usd,
             (SELECT pi.unit_cost_lyd FROM purchase_items pi WHERE pi.product_id = p.id ORDER BY pi.id DESC LIMIT 1) AS latest_cost_lyd,
             (SELECT pi.unit_cost_usd FROM purchase_items pi WHERE pi.product_id = p.id ORDER BY pi.id DESC LIMIT 1) AS latest_cost_usd
      FROM products p
      WHERE p.stock > 0
      ORDER BY (p.stock * p.cost_lyd) DESC
    `);

    let totalUnits = 0;
    let totalAvcoCostLyd = 0;
    let totalFifoCostLyd = 0;
    let totalRetailValueLyd = 0;

    const items = rows.map((r) => {
      const stock = num(r.stock);
      const avcoUnitLyd = round2(num(r.cost_lyd));
      const avcoTotalLyd = round2(stock * avcoUnitLyd);

      const latestLyd = num(r.latest_cost_lyd);
      const fifoUnitLyd = round2(latestLyd > 0 ? latestLyd : avcoUnitLyd);
      const fifoTotalLyd = round2(stock * fifoUnitLyd);

      const retailUnitLyd = round2(num(r.sell_price_lyd));
      const retailTotalLyd = round2(stock * retailUnitLyd);

      const varianceLyd = round2(fifoTotalLyd - avcoTotalLyd);
      const potentialMarginLyd = round2(retailTotalLyd - avcoTotalLyd);
      const marginPct = retailTotalLyd > 0 ? round2((potentialMarginLyd / retailTotalLyd) * 100) : 0;

      totalUnits += stock;
      totalAvcoCostLyd += avcoTotalLyd;
      totalFifoCostLyd += fifoTotalLyd;
      totalRetailValueLyd += retailTotalLyd;

      return {
        id: num(r.id),
        name: String(r.name),
        barcode: r.barcode || "",
        category: r.category || "عام",
        unit: r.unit || "قطعة",
        stock,
        avcoUnitCostLyd: avcoUnitLyd,
        avcoTotalCostLyd: avcoTotalLyd,
        fifoUnitCostLyd: fifoUnitLyd,
        fifoTotalCostLyd: fifoTotalLyd,
        retailUnitPriceLyd: retailUnitLyd,
        retailTotalValueLyd: retailTotalLyd,
        costVarianceLyd: varianceLyd,
        potentialMarginLyd,
        potentialMarginPct: marginPct,
      };
    });

    const totalPotentialProfitLyd = round2(totalRetailValueLyd - totalAvcoCostLyd);
    const overallMarginPct = totalRetailValueLyd > 0 ? round2((totalPotentialProfitLyd / totalRetailValueLyd) * 100) : 0;
    const capitalVarianceLyd = round2(totalFifoCostLyd - totalAvcoCostLyd);

    const totals = {
      itemCount: items.length,
      totalUnits: round2(totalUnits),
      totalAvcoCostLyd: round2(totalAvcoCostLyd),
      totalAvcoCostUsd: rate > 0 ? round2(totalAvcoCostLyd / rate) : 0,
      totalFifoCostLyd: round2(totalFifoCostLyd),
      totalFifoCostUsd: rate > 0 ? round2(totalFifoCostLyd / rate) : 0,
      totalRetailValueLyd: round2(totalRetailValueLyd),
      totalRetailValueUsd: rate > 0 ? round2(totalRetailValueLyd / rate) : 0,
      totalPotentialProfitLyd,
      totalPotentialProfitUsd: rate > 0 ? round2(totalPotentialProfitLyd / rate) : 0,
      overallMarginPct,
      capitalVarianceLyd,
    };

    res.json({
      usdRate: rate,
      totals,
      items,
    });
  } catch (err) {
    console.error("INVENTORY VALUATION ERROR:", err);
    req.log.error({ err }, "Inventory valuation error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
