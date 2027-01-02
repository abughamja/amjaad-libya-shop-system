import { beginWrite, replayWrite, recordWrite, type Operation } from "../lib/writeReceipts.js";
import { Router } from "express";
import { db, sqliteClient } from "@workspace/db";
import {
  invoicesTable,
  invoiceItemsTable,
  invoiceReturnsTable,
  invoiceReturnItemsTable,
  productsTable,
  productPackagingsTable,
  customersTable,
  customerPaymentsTable,
  posSessionsTable,
  invoicePaymentsTable,
  invoicePaymentAllocationsTable,
  vaultsTable,
  transactionsTable,
  warehousesTable,
} from "@workspace/db";
import { eq, asc, desc, sql, and, ne, inArray, type SQL } from "drizzle-orm";
import { requireAuth, requirePermission, type AuthPayload } from "../middlewares/auth.js";
import {
  round2,
  getCurrentRate,
  lydFromUsd,
  listPriceLyd,
  loadTiers,
  creditLimitError,
  maxDiscountPctFor,
} from "../lib/pricing.js";
import { CreateInvoiceBody } from "@workspace/api-zod";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { settlementsByInvoice } from "../lib/settlements.js";
import {
  resolveWarehouse,
  applyWarehouseStockDelta,
  getAllWarehouseStocksForProducts,
} from "../lib/warehouseStock.js";
import { z } from "zod";

const ReturnItemsBody = z.object({
  items: z.array(z.object({
    itemId: z.number().int().positive(),
    returnQty: z.number().positive(),
  })).min(1),
});

import { safeIsoString, reconcileCustomerInvoices } from "./customers.js";
import { fractionalUnits } from "../lib/units.js";
import { bankVaultFor, isBankVault, openShiftOn, shiftMoves } from "../lib/vaults.js";

// Rule 13: only units the shop marked for it are sold and returned in fractions (the POS uses the same list).
// Everything else must move whole base units (a 12-piece carton may still be split into whole pieces).
const wholeUnitsOk = (fractional: Set<string>, unit: string | null | undefined, baseUnits: number) =>
  fractional.has(String(unit ?? "").trim()) || Math.abs(baseUnits - Math.round(baseUnits)) < 1e-9;

const isCashMethod = (m?: string | null) => {
  const u = String(m || "").toUpperCase();
  return u === "CASH" || u.includes("CASH") || u === "نقدي";
};

const router = Router();

// Return just the requested phone page. Calculate outstanding balances from the
// entire FIFO queue, even when earlier invoices are outside this search/page.
router.get("/mobile/invoices", requireAuth, requirePermission("sales", "customers", "reports"), async (req, res) => {
  const limit = Number(req.query.limit ?? 60);
  const offset = Number(req.query.offset ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
    res.status(400).json({ error: "نطاق الفواتير غير صالح" });
    return;
  }
  const q = String(req.query.q ?? "").trim().replace(/^#/, "");
  const sales = req.query.salesOnly === "1";
  const result = await sqliteClient.execute({
    sql: `WITH page AS (
      SELECT i.id, i.created_at, i.customer_id, c.name, i.total_lyd, i.paid_lyd,
             i.discount_lyd, i.payment_method, i.status, i.type, i.created_by
      FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id
      WHERE 1=1 ${sales ? "AND i.type != 'Proforma'" : ""}
       ${q ? "AND (CAST(i.id AS TEXT) = ? OR instr(lower(c.name), lower(?)) > 0)" : ""}
      ORDER BY i.created_at DESC, i.id DESC LIMIT ? OFFSET ?
    )
    SELECT p.*,
      CASE WHEN p.type = 'Proforma' OR p.paid_lyd >= p.total_lyd THEN p.paid_lyd
      ELSE MIN(p.total_lyd, p.paid_lyd + MAX(0,
        COALESCE((SELECT SUM(amount_lyd) FROM customer_payments WHERE customer_id=p.customer_id),0)
        - COALESCE((SELECT SUM(MAX(0, i.total_lyd-i.paid_lyd)) FROM invoices i
           WHERE i.customer_id=p.customer_id AND i.type!='Proforma'
           AND (i.created_at,i.id)<(p.created_at,p.id)),0))) END AS effective
      FROM page p ORDER BY p.created_at DESC,p.id DESC`,
    args: [...(q ? [q, q] : []), limit, offset],
  });
  res.json(result.rows.map((r) => ({
    id: r.id, createdAt: safeIsoString(r.created_at), customerId: r.customer_id, customerName: r.name,
    totalLyd: r.total_lyd, paidLyd: r.effective, discountLyd: r.discount_lyd, paymentMethod: r.payment_method,
    type: r.type, createdBy: r.created_by,
    status: r.type === "Proforma" ? r.status : Number(r.effective) >= Number(r.total_lyd) ? "PAID" : Number(r.effective) > 0 ? "PARTIAL" : "UNPAID",
  })));
});

router.get("/invoices", requireAuth, async (req, res) => {
  try {
    const invoices = await db
      .select({
        id: invoicesTable.id,
        createdAt: invoicesTable.createdAt,
        customerId: invoicesTable.customerId,
        customerName: customersTable.name,
        totalLyd: invoicesTable.totalLyd,
        totalUsd: invoicesTable.totalUsd,
        paidLyd: invoicesTable.paidLyd,
        paidUsd: invoicesTable.paidUsd,
        exchangeRate: invoicesTable.exchangeRate,
        paymentMethod: invoicesTable.paymentMethod,
        status: invoicesTable.status,
        type: invoicesTable.type,
        createdBy: invoicesTable.createdBy,
        discountLyd: invoicesTable.discountLyd,
        returnedLyd: invoicesTable.returnedLyd,
        quotedAt: invoicesTable.quotedAt,
        taxLyd: invoicesTable.taxLyd,
        dueDate: invoicesTable.dueDate,
        warehouseId: invoicesTable.warehouseId,
        warehouseName: warehousesTable.name,
      })
      .from(invoicesTable)
      .leftJoin(customersTable, eq(invoicesTable.customerId, customersTable.id))
      .leftJoin(warehousesTable, eq(invoicesTable.warehouseId, warehousesTable.id))
      .orderBy(asc(invoicesTable.createdAt), asc(invoicesTable.id));

    const payRes = await db
      .select({
        customerId: customerPaymentsTable.customerId,
        total: sql<number>`coalesce(sum(amount_lyd), 0)`,
      })
      .from(customerPaymentsTable)
      .groupBy(customerPaymentsTable.customerId);

    const remPayMap = new Map<number, number>();
    for (const p of payRes) {
      if (p.customerId) remPayMap.set(p.customerId, Number(p.total ?? 0));
    }

    const processed = invoices.map((inv) => {
      const rate = Number(inv.exchangeRate && Number(inv.exchangeRate) > 0 ? inv.exchangeRate : 7.0);
      const cid = inv.customerId;
      // Proforma quotes are not debts, so customer payments must not be allocated to them
      if (!cid || cid === 0 || inv.type === "Proforma") {
        const totLyd = Number(inv.totalLyd ?? 0);
        const pLyd = Number(inv.paidLyd ?? 0);
        return {
          ...inv,
          exchangeRate: rate,
          totalLyd: totLyd,
          totalUsd: Number(inv.totalUsd != null && Number(inv.totalUsd) > 0 ? inv.totalUsd : (rate > 0 ? totLyd / rate : 0)),
          paidLyd: pLyd,
          paidUsd: Number(inv.paidUsd != null && Number(inv.paidUsd) > 0 ? inv.paidUsd : (rate > 0 ? pLyd / rate : 0)),
          warehouseId: Number(inv.warehouseId || 1),
          warehouseName: inv.warehouseName ?? "المستودع الرئيسي",
          customerName: inv.customerName ?? "عميل محذوف",
          createdAt: safeIsoString(inv.createdAt),
        };
      }
      let remPay = remPayMap.get(cid) ?? 0;
      const total = Number(inv.totalLyd ?? 0);
      const paidAtSale = Number(inv.paidLyd ?? 0);
      const unpaid = Math.max(0, total - paidAtSale);
      let alloc = 0;
      if (unpaid > 0 && remPay > 0) {
        alloc = Math.min(unpaid, remPay);
        remPay -= alloc;
        remPayMap.set(cid, remPay);
      }
      const effPaid = Math.min(total, paidAtSale + alloc);
      let effStatus = inv.status;
      if (effPaid >= total && total > 0) effStatus = "PAID";
      else if (effPaid > 0 && effPaid < total) effStatus = "PARTIAL";
      else if (effPaid === 0 && total > 0) effStatus = "UNPAID";

      return {
        ...inv,
        exchangeRate: rate,
        totalLyd: total,
        totalUsd: Number(inv.totalUsd != null && Number(inv.totalUsd) > 0 ? inv.totalUsd : (rate > 0 ? total / rate : 0)),
        paidLyd: effPaid,
        paidUsd: rate > 0 ? effPaid / rate : 0,
        status: effStatus,
        type: inv.type,
        warehouseId: Number(inv.warehouseId || 1),
        warehouseName: inv.warehouseName ?? "المستودع الرئيسي",
        customerName: inv.customerName ?? "عميل محذوف",
        createdAt: safeIsoString(inv.createdAt),
      };
    });

    // How each invoice was actually paid (at sale + later debt payments)
    const settle = await settlementsByInvoice();
    processed.reverse();
    res.json(processed.map((inv) => ({ ...inv, ...(settle.get(inv.id) ?? { settlements: [], paidMethods: [] }) })));
  } catch (err) {
    req.log.error({ err }, "List invoices error");
    res.status(500).json({ error: "Server error" });
  }
});

type SaleLine = {
  productId: number;
  quantity: number;
  unitPriceLyd: number;
  packagingId?: number;
  containedUnits?: number;
};

type CheckedLine = SaleLine & {
  product: typeof productsTable.$inferSelect;
  listPriceLyd: number;
};

/**
 * Validate sale lines against products, stock, optional whole-invoice discount
 * (distributed pro-rata with penny-exact remainder allocation), minimum price
 * and the user's discount allowance. Returns the enriched lines or an error.
 */
async function checkSaleLines(
  lines: SaleLine[],
  user: AuthPayload | undefined,
  rate: number,
  opts: {
    proforma: boolean;
    warehouseId: number;
    warehouseName?: string;
    invoiceDiscountLyd?: number;
    discountPct?: number;
    discountMode?: "lyd" | "pct";
  },
): Promise<{ lines: CheckedLine[] } | { error: string; code?: string }> {
  // Validate every line before touching the database: a NaN id or quantity is a 400, not a 500
  for (const line of lines) {
    if (!Number.isInteger(line.productId) || line.productId <= 0) {
      return { error: "معرف المنتج غير صالح في أحد الأصناف" };
    }
    if (!Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isFinite(line.unitPriceLyd) || line.unitPriceLyd < 0) {
      return { error: "كمية أو سعر غير صالح في أحد الأصناف" };
    }
    if (line.packagingId !== undefined && (!Number.isInteger(line.packagingId) || line.packagingId <= 0)) {
      return { error: "معرف العبوة غير صالح", code: "INVALID_PACKAGING" };
    }
  }
  const ids = [...new Set(lines.map((l) => l.productId))];
  const pkgIds = [...new Set(lines.map((l) => l.packagingId).filter((id): id is number => Boolean(id && id > 0)))];
  const products = ids.length
    ? await db.select().from(productsTable).where(inArray(productsTable.id, ids))
    : [];
  const packagings = pkgIds.length
    ? await db.select().from(productPackagingsTable).where(inArray(productPackagingsTable.id, pkgIds))
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const pkgById = new Map(packagings.map((p) => [p.id, p]));
  const tiers = await loadTiers(ids);
  const fractional = await fractionalUnits();
  const maxPct = opts.proforma ? Infinity : await maxDiscountPctFor(user);
  const warehouseStocksMap = !opts.proforma
    ? (await getAllWarehouseStocksForProducts(ids)).byProduct
    : new Map();

  // Base units a line takes off stock come from the packaging's own definition, never from a number
  // the client sends (rule 11). Stored quote lines keep the factor frozen on the quote if the packaging is gone.
  const factorOf = (l: SaleLine): number | null => {
    if (!l.packagingId) return 1;
    const pkg = pkgById.get(l.packagingId);
    if (pkg) return pkg.productId === l.productId ? Number(pkg.containedUnits || 1) : null;
    return l.containedUnits && l.containedUnits > 0 ? l.containedUnits : null;
  };

  // Stock is checked against the total base units of a product across all lines
  const qtyByProduct = new Map<number, number>();
  for (const l of lines) {
    const factor = factorOf(l);
    if (factor === null) return { error: "العبوة المحددة غير موجودة لهذا الصنف", code: "INVALID_PACKAGING" };
    qtyByProduct.set(l.productId, (qtyByProduct.get(l.productId) ?? 0) + l.quantity * factor);
  }

  type Enriched = CheckedLine & { minSell: number };
  const enriched: Enriched[] = [];
  for (const line of lines) {
    const product = byId.get(line.productId);
    if (!product) return { error: `المنتج رقم ${line.productId} غير موجود في المخزون` };

    const pkg = line.packagingId ? pkgById.get(line.packagingId) : undefined;
    const factor = factorOf(line) ?? 1;
    if (!wholeUnitsOk(fractional, product.unit, line.quantity * factor)) {
      return { error: `الكمية من "${product.name}" يجب أن تكون عدداً صحيحاً من الوحدات (${product.unit})`, code: "INVALID_QUANTITY" };
    }
    const unitList = listPriceLyd(product, tiers.get(product.id) ?? [], qtyByProduct.get(product.id) ?? line.quantity, rate);
    const lineList = line.packagingId
      ? (pkg && Number(pkg.salePriceLyd) > 0 ? Number(pkg.salePriceLyd) : round2(unitList * factor))
      : unitList;
    const baseMinSell = Number(product.minSellPriceLyd || 0);
    const minSell = baseMinSell > 0 ? (line.packagingId ? round2(baseMinSell * factor) : baseMinSell) : 0;

    if (!opts.proforma) {
      const totalUnits = qtyByProduct.get(product.id) ?? line.quantity;
      const whEntries = warehouseStocksMap.get(product.id) ?? [];
      const targetEntry = whEntries.find((e: any) => Number(e.warehouseId) === Number(opts.warehouseId));
      const availableInTarget = targetEntry ? Number(targetEntry.stock || 0) : 0;
      if (totalUnits > availableInTarget + 1e-9) {
        const otherAvailable = whEntries
          .filter((e: any) => Number(e.warehouseId) !== Number(opts.warehouseId) && Number(e.stock) > 0)
          .map((e: any) => `${e.warehouseName}: ${e.stock}`);
        const targetLabel = opts.warehouseName || (opts.warehouseId === 1 ? "المستودع الرئيسي" : `المخزن #${opts.warehouseId}`);
        const hint = otherAvailable.length > 0 ? ` — متوفر في: ${otherAvailable.join("، ")}` : "";
        return {
          error: `الكمية المطلوبة من "${product.name}" (${totalUnits}) أكبر من المتوفر في "${targetLabel}" (${availableInTarget})${hint}`,
          code: "INSUFFICIENT_STOCK",
        };
      }
    }

    enriched.push({
      ...line,
      unitPriceLyd: line.unitPriceLyd,
      containedUnits: factor,
      product,
      listPriceLyd: lineList,
      minSell,
    });
  }

  // Compute and proportionally distribute any whole-invoice discount across sold lines
  const preBillSubtotal = round2(enriched.reduce((s, l) => s + l.quantity * l.unitPriceLyd, 0));
  let extraDiscountLyd = 0;
  if (opts.discountMode === "pct") {
    const pct = Number(opts.discountPct ?? 0);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return { error: "نسبة الخصم يجب أن تكون بين 0% و 100%" };
    }
    extraDiscountLyd = round2(preBillSubtotal * (pct / 100));
  } else {
    const rawLyd = Number(opts.invoiceDiscountLyd ?? 0);
    if (!Number.isFinite(rawLyd) || rawLyd < 0) {
      return { error: "قيمة الخصم غير صالحة" };
    }
    extraDiscountLyd = round2(rawLyd);
  }

  if (extraDiscountLyd > preBillSubtotal + 0.005) {
    return { error: `قيمة الخصم (${extraDiscountLyd} د.ل) أكبر من إجمالي الفاتورة (${preBillSubtotal} د.ل)` };
  }

  if (extraDiscountLyd > 0.005) {
    if (!opts.proforma && maxPct === 0) {
      return { error: "لا تملك صلاحية منح خصم على الفواتير", code: "DISCOUNT_NOT_ALLOWED" };
    }
    const grossPennies = enriched.map((l) => Math.max(0, Math.round(l.quantity * l.unitPriceLyd * 100)));
    const sumPennies = grossPennies.reduce((a, b) => a + b, 0);
    const targetTotalPennies = Math.max(0, Math.round((preBillSubtotal - extraDiscountLyd) * 100));
    // Also when the lines, rounded one by one, already add up to the new total: a sale of 371.01 rounded off to
    // 371 must come out at 371, or the cash handed over is refused as one piastre short
    if (sumPennies > 0) {
      const shares = grossPennies.map((p, idx) => {
        const exact = (p / sumPennies) * targetTotalPennies;
        const floored = Math.floor(exact);
        return { idx, pennies: floored, rem: exact - floored, gross: p };
      });
      let remaining = targetTotalPennies - shares.reduce((s, x) => s + x.pennies, 0);
      const byRemainder = [...shares].sort((a, b) => (b.rem - a.rem) || (b.gross - a.gross));
      for (let k = 0; k < byRemainder.length && remaining > 0; k++, remaining--) {
        byRemainder[k].pennies += 1;
      }
      for (const s of shares) {
        const targetLine = enriched[s.idx];
        targetLine.unitPriceLyd =
          targetLine.quantity > 0
            ? Math.round(((s.pennies / 100) / targetLine.quantity) * 1e6) / 1e6
            : 0;
      }
    }
  }

  // Enforce minimum selling price & user max discount % after both line & whole-bill discounts
  if (!opts.proforma) {
    for (const line of enriched) {
      if (line.minSell > 0 && line.unitPriceLyd < line.minSell - 0.005) {
        return {
          error: `سعر بيع المنتج "${line.product.name}" (${round2(line.unitPriceLyd)} د.ل) أقل من الحد الأدنى للبيع المحدد (${line.minSell} د.ل)`,
          code: "MIN_PRICE_EXCEEDED",
        };
      }
      if (line.listPriceLyd > 0 && line.unitPriceLyd < line.listPriceLyd - 0.005) {
        const pct = ((line.listPriceLyd - line.unitPriceLyd) / line.listPriceLyd) * 100;
        if (pct > maxPct + 0.01) {
          return {
            error: maxPct === 0
              ? `لا تملك صلاحية منح خصم على "${line.product.name}" (السعر المعتمد ${line.listPriceLyd} د.ل)`
              : `الخصم على "${line.product.name}" (${pct.toFixed(1)}%) يتجاوز الحد المسموح لك (${maxPct}%)`,
            code: "DISCOUNT_NOT_ALLOWED",
          };
        }
      }
    }
  }

  return { lines: enriched };
}

/**
 * Checks the lines against one single dollar. When the owner changes the dollar while the prices are being read,
 * they are read again, so a sale never mixes the old dollar with new costs.
 */
async function checkAtCurrentRate(
  lines: SaleLine[] | ((rate: number) => SaleLine[]),
  user: AuthPayload | undefined,
  opts: Parameters<typeof checkSaleLines>[3],
) {
  for (let attempt = 1; ; attempt++) {
    const rate = await getCurrentRate();
    const result = await checkSaleLines(typeof lines === "function" ? lines(rate) : lines, user, rate, opts);
    if (attempt === 4 || (await getCurrentRate()) === rate) return { rate, result };
  }
}

/** Build the insert for one sale line with its USD price, rate and LYD price frozen at sale time. */
function saleLineValues(line: CheckedLine, rate: number, invoiceId: number | SQL) {
  const factor = line.containedUnits && line.containedUnits > 0 ? line.containedUnits : 1;
  const pieceCostLyd = Number(line.product.costLyd ?? 0);
  const pieceCostUsd = Number(line.product.costUsd || (rate > 0 ? pieceCostLyd / rate : 0));
  return {
    invoiceId: invoiceId as number,
    productId: line.productId,
    quantity: line.quantity,
    unitPriceLyd: line.unitPriceLyd,
    unitPriceUsd: rate > 0 ? line.unitPriceLyd / rate : 0,
    exchangeRate: rate,
    listPriceLyd: line.listPriceLyd,
    unitCostLyd: pieceCostLyd * factor,
    unitCostUsd: pieceCostUsd * factor,
    pieceCostLyd: factor > 1 ? pieceCostLyd : null,
    pieceCostUsd: factor > 1 ? pieceCostUsd : null,
    returnedQuantity: 0,
    packagingId: line.packagingId || null,
    containedUnits: line.containedUnits && line.containedUnits > 0 ? line.containedUnits : 1,
  };
}

/**
 * The walk-in customer ("زبون عام") is anonymous, so nobody can be chased for a debt:
 * their sales must be paid in full. Returns an error message, or null when allowed.
 */
async function walkInUnpaidError(customerId: number, totalLyd: number, paidLyd: number): Promise<string | null> {
  if (totalLyd - paidLyd <= 0.005) return null;
  const [customer] = await db
    .select({ isGeneral: customersTable.isGeneral })
    .from(customersTable)
    .where(eq(customersTable.id, customerId));
  if (customer?.isGeneral !== 1) return null;
  return `الزبون العام يجب أن يدفع كامل المبلغ (${totalLyd} د.ل) — المدفوع ${paidLyd} د.ل. للبيع بالآجل اختر عميلاً مسجلاً.`;
}

const discountOf = (lines: CheckedLine[]) =>
  lines.reduce((s, l) => s + Math.max(0, l.listPriceLyd - l.unitPriceLyd) * l.quantity, 0);

router.post("/invoices", requireAuth, requirePermission("sales"), async (req, res) => {
  let op: Operation | null | undefined;
  try {
    op = await beginWrite(req, res);
    if (op === null) return;
    let rawItems = Array.isArray(req.body.items) ? req.body.items : (Array.isArray(req.body.products) ? req.body.products : (Array.isArray(req.body.cart) ? req.body.cart : []));
    if (rawItems.length === 0 && (req.body.productId || req.body.product_id || req.body.id)) {
      rawItems = [req.body];
    }
    if (rawItems.length === 0) {
      res.status(400).json({ error: "لا يمكن إنشاء فاتورة بدون أصناف" });
      return;
    }
    if (!rawItems.every((item: any) => item && typeof item === "object")) {
      res.status(400).json({ error: "بيانات الأصناف غير صالحة" });
      return;
    }

    const lines: SaleLine[] = rawItems.map((item: any) => ({
      productId: Number(item.productId ?? item.product_id ?? item.id),
      quantity: Number(item.quantity ?? item.qty ?? item.count ?? 1),
      unitPriceLyd: Number(item.unitPriceLyd ?? item.unit_price_lyd ?? item.unitPrice ?? item.unit_price ?? item.price ?? 0),
      packagingId: item.packagingId ? Number(item.packagingId) : (item.packaging_id ? Number(item.packaging_id) : undefined),
      // containedUnits is still accepted but ignored: the packaging itself says how many base units it holds
    }));
    const paidLyd = Number(req.body.paidLyd ?? req.body.paid_lyd ?? req.body.paid ?? 0);
    const paymentMethod = String(req.body.paymentMethod ?? req.body.payment_method ?? req.body.payment ?? "CASH");
    const type = req.body.type === "Proforma" ? "Proforma" : "Standard";
    const isProforma = type === "Proforma";
    // The server's current rate is the one frozen into the sale, so every line's
    // USD price, rate and LYD price are consistent with the products' pricing.
    const whResolved = await resolveWarehouse(req.body.warehouseId, { requireActive: !isProforma });
    if ("error" in whResolved) {
      res.status(whResolved.status).json({ error: whResolved.error });
      return;
    }
    const targetWarehouseId = whResolved.warehouse.id;
    const targetWarehouseName = whResolved.warehouse.name;

    const rawInvoiceDiscountLyd = Number(req.body.invoiceDiscountLyd ?? req.body.extraDiscountLyd ?? req.body.discountLyd ?? 0);
    const rawDiscountPct = Number(req.body.discountPct ?? req.body.invoiceDiscountPct ?? 0);
    const hasExplicitPct =
      req.body.discountMode === "pct" ||
      (req.body.discountPct !== undefined && req.body.invoiceDiscountLyd === undefined && req.body.discountLyd === undefined);

    const { rate: usdRate, result: checkedResult } = await checkAtCurrentRate(lines, req.user, {
      proforma: isProforma,
      warehouseId: targetWarehouseId,
      warehouseName: targetWarehouseName,
      invoiceDiscountLyd: rawInvoiceDiscountLyd,
      discountPct: rawDiscountPct,
      discountMode: hasExplicitPct ? "pct" : "lyd",
    });
    // The sell screen and the phone say which dollar their prices belong to. When the owner changed it a moment
    // ago, the seller gets the new prices first: a sale never goes out at the old price with the new dollar.
    const pricedAt = Number(req.body.exchangeRate ?? 0);
    if (pricedAt > 0 && Math.abs(pricedAt - usdRate) > 1e-6) {
      res.status(409).json({ error: `تغيّر سعر الدولار إلى ${usdRate} د.ل. تم تحديث الأسعار، راجع الفاتورة ثم أعد الإصدار.`, code: "RATE_CHANGED" });
      return;
    }
    if ("error" in checkedResult) {
      res.status(400).json({ error: checkedResult.error, code: checkedResult.code });
      return;
    }
    const checked = checkedResult.lines;

    // No customer means the walk-in customer; a customer id that does not exist is an error, not a walk-in sale
    const rawCustomerId = req.body.customerId ?? req.body.customer_id;
    const customerGiven = rawCustomerId !== undefined && rawCustomerId !== null && rawCustomerId !== "" && Number(rawCustomerId) !== 0;
    let finalCustomerId = Number(rawCustomerId ?? 0);
    if (customerGiven && (!Number.isInteger(finalCustomerId) || finalCustomerId <= 0)) {
      res.status(400).json({ error: "معرف العميل غير صالح" });
      return;
    }
    const [cust] = customerGiven
      ? await db.select().from(customersTable).where(eq(customersTable.id, finalCustomerId))
      : [];
    if (customerGiven && !cust) {
      res.status(404).json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" });
      return;
    }
    if (!cust) {
      const [general] = await db.select().from(customersTable).where(eq(customersTable.isGeneral, 1)).limit(1);
      if (!general) {
        res.status(400).json({ error: "العميل غير موجود" });
        return;
      }
      finalCustomerId = general.id;
    }

    // Resolve active POS session and vault
    let activeSessionId: number | null = req.body.sessionId ? Number(req.body.sessionId) : null;
    let activeVaultId: number | null = req.body.vaultId ? Number(req.body.vaultId) : null;
    const knownVaultIds = new Set((await db.select({ id: vaultsTable.id }).from(vaultsTable)).map((v) => v.id));
    if (activeSessionId !== null) {
      const [givenSession] = Number.isInteger(activeSessionId)
        ? await db.select({ id: posSessionsTable.id }).from(posSessionsTable).where(eq(posSessionsTable.id, activeSessionId))
        : [];
      if (!givenSession) {
        res.status(400).json({ error: "وردية نقطة البيع غير موجودة", code: "INVALID_SESSION" });
        return;
      }
    }
    if (activeVaultId !== null && !knownVaultIds.has(activeVaultId)) {
      res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
      return;
    }

    if (!activeSessionId && !isProforma) {
      let session = null;
      if (req.user?.userId) {
        const userSessions = await db
          .select()
          .from(posSessionsTable)
          .where(
            and(
              eq(posSessionsTable.status, "opened"),
              eq(posSessionsTable.cashierUserId, req.user.userId),
            ),
          )
          .orderBy(desc(posSessionsTable.id))
          .limit(1);
        if (userSessions.length > 0) session = userSessions[0];
      }
      if (!session) {
        const anySessions = await db
          .select()
          .from(posSessionsTable)
          .where(eq(posSessionsTable.status, "opened"))
          .orderBy(desc(posSessionsTable.id))
          .limit(1);
        if (anySessions.length > 0) session = anySessions[0];
      }
      if (session) {
        activeSessionId = session.id;
        if (!activeVaultId) activeVaultId = session.vaultId;
      }
    }

    const totalLyd = round2(checked.reduce((s, l) => s + l.quantity * l.unitPriceLyd, 0));

    // Support for multi-tender split payment lines (invoice_payments)
    let paymentLines: { paymentMethod: string; amountLyd: number; referenceNumber: string | null; vaultId: number }[] = [];
    if (Array.isArray(req.body.payments) && req.body.payments.length > 0) {
      paymentLines = req.body.payments
        .map((p: any) => ({
          paymentMethod: String(p.paymentMethod || "CASH").toUpperCase(),
          amountLyd: round2(Math.max(0, Number(p.amountLyd || 0))),
          referenceNumber: p.referenceNumber ? String(p.referenceNumber) : null,
          vaultId: p.vaultId ? Number(p.vaultId) : (activeVaultId || 1),
        }))
        .filter((p: any) => p.amountLyd > 0);
      if (paymentLines.some((p) => !knownVaultIds.has(p.vaultId))) {
        res.status(400).json({ error: "الخزينة المحددة في إحدى طرق الدفع غير موجودة", code: "INVALID_VAULT" });
        return;
      }
      // Tendered above the amount due is change handed back, not takings: book only what is due
      // (cash lines give the change first, so the drawer and invoice_payments match the sale)
      let excess = round2(paymentLines.reduce((s, p) => s + p.amountLyd, 0) - totalLyd);
      if (excess > 0.005) {
        const giveBackOrder = [
          ...paymentLines.filter((p) => isCashMethod(p.paymentMethod)).reverse(),
          ...paymentLines.filter((p) => !isCashMethod(p.paymentMethod)).reverse(),
        ];
        for (const p of giveBackOrder) {
          if (excess <= 0.005) break;
          const cut = Math.min(p.amountLyd, excess);
          p.amountLyd = round2(p.amountLyd - cut);
          excess = round2(excess - cut);
        }
        paymentLines = paymentLines.filter((p) => p.amountLyd > 0.005);
      }
    }

    // Card, transfer and cheque money lands in its bank account, never in the drawer
    for (const p of paymentLines) {
      if (!isCashMethod(p.paymentMethod) && !(await isBankVault(p.vaultId))) p.vaultId = (await bankVaultFor(p.paymentMethod)) ?? p.vaultId;
    }

    const effectivePaid = paymentLines.length > 0
      ? round2(paymentLines.reduce((s, p) => s + p.amountLyd, 0))
      : Math.max(0, Math.min(Number.isFinite(paidLyd) ? paidLyd : 0, totalLyd));

    const cappedPaid = Math.min(effectivePaid, totalLyd);

    if (paymentLines.length === 0 && cappedPaid > 0) {
      paymentLines = [{
        paymentMethod: String(paymentMethod || "CASH").toUpperCase(),
        amountLyd: cappedPaid,
        referenceNumber: null,
        vaultId: (await bankVaultFor(paymentMethod)) ?? (activeVaultId || 1),
      }];
    }

    if (!isProforma) {
      const walkInErr = await walkInUnpaidError(finalCustomerId, totalLyd, cappedPaid);
      if (walkInErr) {
        res.status(400).json({ error: walkInErr, code: "WALKIN_MUST_PAY" });
        return;
      }
      const limitErr = await creditLimitError(finalCustomerId, totalLyd - cappedPaid);
      if (limitErr && !(req.body.overrideCreditLimit === true && req.user?.role === "admin")) {
        res.status(400).json({ error: limitErr, code: "CREDIT_LIMIT" });
        return;
      }
    }

    const totalUsd = usdRate > 0 ? totalLyd / usdRate : 0;
    const paidUsd = usdRate > 0 ? cappedPaid / usdRate : 0;
    const invoiceStatus = cappedPaid >= totalLyd ? "PAID" : cappedPaid > 0 ? "PARTIAL" : "UNPAID";
    const discountLyd = round2(discountOf(checked));
    const inputTaxLyd = req.body.taxLyd ?? req.body.tax_lyd;
    const taxLyd = inputTaxLyd != null && inputTaxLyd !== "" ? Number(inputTaxLyd) : 0;
    if (!Number.isFinite(taxLyd) || taxLyd < 0) {
      res.status(400).json({ error: "قيمة الضريبة غير صالحة" });
      return;
    }
    const dueDate = req.body.dueDate ?? req.body.due_date ?? null;
    const newInvoiceId = sql`(SELECT MAX(id) FROM invoices)`;
    const bankVaultIds = new Set((await db.select({ id: vaultsTable.id }).from(vaultsTable).where(eq(vaultsTable.type, "BANK"))).map((v) => v.id));

    const finalPaymentMethod = paymentLines.length > 1
      ? "MULTI"
      : paymentLines.length === 1
      ? paymentLines[0].paymentMethod
      : paymentMethod || "Cash";

    const [customer] = await db.select().from(customersTable).where(eq(customersTable.id, finalCustomerId));
    const saleResponse = {
      createdAt: new Date().toISOString(), customerId: finalCustomerId,
      customerName: customer?.name ?? "عميل محذوف", totalLyd, totalUsd, paidLyd: cappedPaid, paidUsd,
      exchangeRate: usdRate, paymentMethod: finalPaymentMethod, status: invoiceStatus, type, discountLyd,
      warehouseId: targetWarehouseId, warehouseName: targetWarehouseName,
    };
    // One atomic batch (Rule 1): the invoice, its lines, stock movements, multi-tender payments and vault cash
    const [inserted] = await db.batch([
      db
        .insert(invoicesTable)
        .values({
          createdAt: saleResponse.createdAt,
          customerId: finalCustomerId,
          totalLyd,
          totalUsd,
          paidLyd: cappedPaid,
          paidUsd,
          exchangeRate: usdRate,
          paymentMethod: finalPaymentMethod,
          status: invoiceStatus,
          type,
          createdByUserId: req.user?.userId ?? null,
          createdBy: req.user?.username ?? "",
          discountLyd,
          taxLyd,
          dueDate: dueDate ? String(dueDate) : null,
          sessionId: activeSessionId,
          vaultId: activeVaultId,
          warehouseId: targetWarehouseId,
        })
        .returning(),
      ...checked.map((l) => db.insert(invoiceItemsTable).values(saleLineValues(l, usdRate, newInvoiceId))),
      ...(isProforma
        ? []
        : checked.flatMap((l) => {
            const effectiveUnits = l.quantity * (l.containedUnits && l.containedUnits > 0 ? l.containedUnits : 1);
            return applyWarehouseStockDelta({
              warehouseId: targetWarehouseId,
              productId: l.productId,
              delta: -effectiveUnits,
              reason: "sale",
              refType: "invoice",
              refId: newInvoiceId,
              createdBy: req.user?.username,
              note: l.packagingId ? `بيع عبوة (معامل ${l.containedUnits || 1})` : "",
            });
          })),
      ...(isProforma
        ? []
        : paymentLines.map((p) =>
            db.insert(invoicePaymentsTable).values({
              invoiceId: newInvoiceId as any,
              paymentMethod: p.paymentMethod,
              amountLyd: p.amountLyd,
              vaultId: p.vaultId,
              referenceNumber: p.referenceNumber,
              createdAt: new Date().toISOString(),
            }),
          )),
      ...(isProforma
        ? []
        : paymentLines
            .filter((p) => isCashMethod(p.paymentMethod) || bankVaultIds.has(p.vaultId))
            .map((p) =>
              db
                .update(vaultsTable)
                .set({
                  balance: sql`${vaultsTable.balance} + ${p.amountLyd}`,
                })
                .where(eq(vaultsTable.id, p.vaultId)),
            )),
      ...(!isProforma && cappedPaid > 0
        ? [
            db.insert(invoicePaymentAllocationsTable).values({
              paymentId: null,
              invoiceId: newInvoiceId as any,
              customerId: finalCustomerId,
              amountLyd: cappedPaid,
              amountUsd: paidUsd,
              allocatedBy: "sale",
            }),
          ]
        : []),
      ...recordWrite(op, 201, sql`json_set(${JSON.stringify(saleResponse)}, '$.id', ${newInvoiceId})`),
    ] as any);
    const invoice = (inserted as (typeof invoicesTable.$inferSelect)[])[0];

    if (!isProforma) {
      await reconcileCustomerInvoices(finalCustomerId);
    }

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: isProforma ? "quote_created" : "invoice_created",
      entityType: "invoice",
      entityId: invoice.id,
      description: `${isProforma ? "عرض سعر" : "فاتورة"} جديدة #${invoice.id} للعميل "${customer?.name ?? "غير معروف"}" (سعر الصرف: ${usdRate} د.ل/$) — الإجمالي: ${invoice.totalLyd.toLocaleString("ar-LY")} د.ل ($${totalUsd.toFixed(2)})${discountLyd > 0 ? ` — خصم: ${discountLyd.toLocaleString("ar-LY")} د.ل` : ""} — حالة: ${invoice.status === "PAID" ? "مدفوعة" : invoice.status === "PARTIAL" ? "جزئي" : "آجلة"}`,
      metadata: {
        totalLyd: invoice.totalLyd,
        totalUsd,
        paidLyd: invoice.paidLyd,
        paidUsd,
        exchangeRate: usdRate,
        paymentMethod,
        status: invoice.status,
        discountLyd,
        warehouseId: targetWarehouseId,
        sourceDevice: req.user?.deviceId ? "mobile" : "pc",
      },
    });
    if (discountLyd > 0 && !isProforma) {
      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "نظام",
        action: "discount_given",
        entityType: "invoice",
        entityId: invoice.id,
        description: `خصم ${discountLyd.toLocaleString("ar-LY")} د.ل على الفاتورة #${invoice.id}`,
        metadata: {
          discountLyd,
          lines: checked
            .filter((l) => l.unitPriceLyd < l.listPriceLyd)
            .map((l) => ({ productId: l.productId, listPriceLyd: l.listPriceLyd, unitPriceLyd: l.unitPriceLyd, quantity: l.quantity })),
        },
      });
    }
    res.status(201).json({ ...saleResponse, id: invoice.id });
  } catch (err) {
    if (op && await replayWrite(op, res)) return;
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create invoice error");
    res.status(500).json({ error: "Server error" });
  }
});

/** Turn a Proforma quote into a real sale dated now, deducting stock. */
router.post("/invoices/:id/convert", requireAuth, requirePermission("sales", "can_create_proforma"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [quote] = await db.select().from(invoicesTable).where(eq(invoicesTable.id, id));
    if (!quote) {
      res.status(404).json({ error: "عرض السعر غير موجود" });
      return;
    }
    if (quote.type !== "Proforma") {
      res.status(400).json({ error: "هذه الفاتورة ليست عرض سعر" });
      return;
    }
    const quoteItems = await db.select().from(invoiceItemsTable).where(eq(invoiceItemsTable.invoiceId, id));
    if (quoteItems.length === 0) {
      res.status(400).json({ error: "عرض السعر لا يحتوي على أصناف" });
      return;
    }
    const whResolved = await resolveWarehouse(req.body?.warehouseId ?? quote.warehouseId ?? 1, { requireActive: true });
    if ("error" in whResolved) {
      res.status(whResolved.status).json({ error: whResolved.error });
      return;
    }
    const targetWarehouseId = whResolved.warehouse.id;
    const targetWarehouseName = whResolved.warehouse.name;

    // "quoted": keep the LYD prices the customer was quoted.
    // "current": re-price from each line's USD price at today's dollar rate.
    const pricing = req.body?.pricing === "current" ? "current" : "quoted";
    const linesAt = (rate: number): SaleLine[] => quoteItems.map((it) => ({
      productId: it.productId,
      quantity: it.quantity,
      unitPriceLyd:
        pricing === "current" && Number(it.unitPriceUsd) > 0
          ? lydFromUsd(Number(it.unitPriceUsd), rate)
          : Number(it.unitPriceLyd),
      packagingId: it.packagingId ?? undefined,
      containedUnits: it.containedUnits && Number(it.containedUnits) > 0 ? Number(it.containedUnits) : 1,
    }));
    const { rate: usdRate, result: checkedResult } = await checkAtCurrentRate(linesAt, req.user, {
      proforma: false,
      warehouseId: targetWarehouseId,
      warehouseName: targetWarehouseName,
    });
    if ("error" in checkedResult) {
      res.status(400).json({ error: checkedResult.error, code: checkedResult.code });
      return;
    }
    const checked = checkedResult.lines;
    const totalLyd = round2(checked.reduce((s, l) => s + l.quantity * l.unitPriceLyd, 0));
    const paidLyd = Number(req.body?.paidLyd ?? 0);
    const cappedPaid = Math.max(0, Math.min(Number.isFinite(paidLyd) ? paidLyd : 0, totalLyd));
    const paymentMethod = String(req.body?.paymentMethod ?? quote.paymentMethod ?? "CASH");

    const walkInErr = await walkInUnpaidError(quote.customerId, totalLyd, cappedPaid);
    if (walkInErr) {
      res.status(400).json({ error: walkInErr, code: "WALKIN_MUST_PAY" });
      return;
    }
    const limitErr = await creditLimitError(quote.customerId, totalLyd - cappedPaid);
    if (limitErr && !(req.body?.overrideCreditLimit === true && req.user?.role === "admin")) {
      res.status(400).json({ error: limitErr, code: "CREDIT_LIMIT" });
      return;
    }

    const discountLyd = round2(discountOf(checked));

    // The converted quote is a sale: its payment goes into a drawer exactly like a new sale's (rules 1 & 17).
    // Same drawer resolution as POST /invoices: the cashier's open shift, then any open shift, then vault #1.
    let convSessionId: number | null = null;
    let convVaultId: number | null = req.body?.vaultId ? Number(req.body.vaultId) : null;
    const [ownSession] = req.user?.userId
      ? await db
          .select()
          .from(posSessionsTable)
          .where(and(eq(posSessionsTable.status, "opened"), eq(posSessionsTable.cashierUserId, req.user.userId)))
          .orderBy(desc(posSessionsTable.id))
          .limit(1)
      : [];
    const [anySession] = ownSession
      ? [ownSession]
      : await db.select().from(posSessionsTable).where(eq(posSessionsTable.status, "opened")).orderBy(desc(posSessionsTable.id)).limit(1);
    if (anySession) {
      convSessionId = anySession.id;
      if (!convVaultId) convVaultId = anySession.vaultId;
    }
    const payVaultId = convVaultId ?? 1;
    const [payVault] = Number.isInteger(payVaultId)
      ? await db.select({ id: vaultsTable.id }).from(vaultsTable).where(eq(vaultsTable.id, payVaultId))
      : [];
    if (!payVault) {
      res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
      return;
    }
    const payMethod = paymentMethod.toUpperCase();
    // Card and transfer money goes to its bank account, cash into the drawer
    const bankVaultId = isCashMethod(payMethod) ? null : await bankVaultFor(payMethod);
    const moneyVaultId = bankVaultId ?? payVaultId;

    await db.batch([
      db
        .update(invoicesTable)
        .set({
          type: "Standard",
          quotedAt: quote.createdAt,
          createdAt: new Date().toISOString(),
          totalLyd,
          totalUsd: usdRate > 0 ? totalLyd / usdRate : 0,
          paidLyd: cappedPaid,
          paidUsd: usdRate > 0 ? cappedPaid / usdRate : 0,
          exchangeRate: usdRate,
          paymentMethod,
          status: cappedPaid >= totalLyd ? "PAID" : cappedPaid > 0 ? "PARTIAL" : "UNPAID",
          createdByUserId: req.user?.userId ?? null,
          createdBy: req.user?.username ?? "",
          discountLyd,
          dueDate: req.body?.dueDate ? String(req.body.dueDate) : quote.dueDate,
          warehouseId: targetWarehouseId,
          sessionId: convSessionId,
          vaultId: payVaultId,
        })
        .where(eq(invoicesTable.id, id)),
      // Replace the quote lines with lines frozen at today's sale
      db.delete(invoiceItemsTable).where(eq(invoiceItemsTable.invoiceId, id)),
      ...checked.map((l) => db.insert(invoiceItemsTable).values(saleLineValues(l, usdRate, id))),
      ...checked.flatMap((l) => {
        const factor = l.containedUnits && Number(l.containedUnits) > 0 ? Number(l.containedUnits) : 1;
        const effectiveUnits = l.quantity * factor;
        return applyWarehouseStockDelta({
          warehouseId: targetWarehouseId,
          productId: l.productId,
          delta: -effectiveUnits,
          reason: "quote_converted",
          refType: "invoice",
          refId: id,
          createdBy: req.user?.username,
          note: l.packagingId ? `تحويل عرض سعر بعبوة (معامل ${factor})` : "",
        });
      }),
      ...(cappedPaid > 0
        ? [
            db.insert(invoicePaymentsTable).values({
              invoiceId: id,
              paymentMethod: payMethod,
              amountLyd: cappedPaid,
              vaultId: moneyVaultId,
              referenceNumber: null,
              createdAt: new Date().toISOString(),
            }),
            ...(isCashMethod(payMethod) || bankVaultId
              ? [
                  db
                    .update(vaultsTable)
                    .set({ balance: sql`${vaultsTable.balance} + ${cappedPaid}` })
                    .where(eq(vaultsTable.id, moneyVaultId)),
                ]
              : []),
            db.insert(invoicePaymentAllocationsTable).values({
              paymentId: null,
              invoiceId: id,
              customerId: quote.customerId,
              amountLyd: cappedPaid,
              amountUsd: usdRate > 0 ? cappedPaid / usdRate : 0,
              allocatedBy: "sale",
            }),
          ]
        : []),
    ] as any);
    await reconcileCustomerInvoices(quote.customerId);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "quote_converted",
      entityType: "invoice",
      entityId: id,
      description: `تحويل عرض السعر #${id} إلى فاتورة بيع — الإجمالي: ${totalLyd.toLocaleString("ar-LY")} د.ل (${pricing === "current" ? "بسعر الصرف الحالي" : "بالأسعار المعروضة"})`,
      metadata: { totalLyd, paidLyd: cappedPaid, exchangeRate: usdRate, pricing, warehouseId: targetWarehouseId },
    });
    res.json({ success: true, id, totalLyd, paidLyd: cappedPaid, warehouseId: targetWarehouseId });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Convert quote error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/invoices/:id", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [invoice] = await db
      .select()
      .from(invoicesTable)
      .where(eq(invoicesTable.id, id));
    if (!invoice) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [customer] = await db
      .select()
      .from(customersTable)
      .where(eq(customersTable.id, invoice.customerId));
    const [wh] = await db
      .select({ name: warehousesTable.name })
      .from(warehousesTable)
      .where(eq(warehousesTable.id, Number(invoice.warehouseId || 1)));
    const rate = Number(invoice.exchangeRate && Number(invoice.exchangeRate) > 0 ? invoice.exchangeRate : 7.0);
    const rawItems = await db
      .select({
        id: invoiceItemsTable.id,
        productId: invoiceItemsTable.productId,
        productName: productsTable.name,
        productUnit: productsTable.unit,
        quantity: invoiceItemsTable.quantity,
        unitPriceLyd: invoiceItemsTable.unitPriceLyd,
        unitPriceUsd: invoiceItemsTable.unitPriceUsd,
        unitCostLyd: invoiceItemsTable.unitCostLyd,
        unitCostUsd: invoiceItemsTable.unitCostUsd,
        returnedQuantity: invoiceItemsTable.returnedQuantity,
        exchangeRate: invoiceItemsTable.exchangeRate,
        listPriceLyd: invoiceItemsTable.listPriceLyd,
        packagingId: invoiceItemsTable.packagingId,
        containedUnits: invoiceItemsTable.containedUnits,
      })
      .from(invoiceItemsTable)
      .leftJoin(
        productsTable,
        eq(invoiceItemsTable.productId, productsTable.id),
      )
      .where(eq(invoiceItemsTable.invoiceId, id));

    let effPaid = Number(invoice.paidLyd ?? 0);
    let effStatus = invoice.status;
    if (invoice.customerId && invoice.customerId !== 0 && invoice.type !== "Proforma") {
      const customerInvoices = await db
        .select({
          id: invoicesTable.id,
          totalLyd: invoicesTable.totalLyd,
          paidLyd: invoicesTable.paidLyd,
          status: invoicesTable.status,
          type: invoicesTable.type,
        })
        .from(invoicesTable)
        .where(and(eq(invoicesTable.customerId, invoice.customerId), ne(invoicesTable.type, "Proforma")))
        .orderBy(asc(invoicesTable.createdAt), asc(invoicesTable.id));
      const payRes = await db
        .select({ total: sql<number>`coalesce(sum(amount_lyd), 0)` })
        .from(customerPaymentsTable)
        .where(eq(customerPaymentsTable.customerId, invoice.customerId));
      let remPay = Number(payRes[0]?.total ?? 0);
      for (const inv of customerInvoices) {
        const total = Number(inv.totalLyd ?? 0);
        const paidAtSale = Number(inv.paidLyd ?? 0);
        const unpaid = Math.max(0, total - paidAtSale);
        let alloc = 0;
        if (unpaid > 0 && remPay > 0) {
          alloc = Math.min(unpaid, remPay);
          remPay -= alloc;
        }
        if (inv.id === invoice.id) {
          effPaid = Math.min(total, paidAtSale + alloc);
          if (effPaid >= total && total > 0) effStatus = "PAID";
          else if (effPaid > 0 && effPaid < total) effStatus = "PARTIAL";
          else if (effPaid === 0 && total > 0) effStatus = "UNPAID";
          break;
        }
      }
    }

    res.json({
      id: invoice.id,
      createdAt: safeIsoString(invoice.createdAt),
      customerId: invoice.customerId,
      customerName: customer?.name ?? "عميل محذوف",
      totalLyd: invoice.totalLyd,
      totalUsd: Number(invoice.totalUsd || (rate > 0 ? Number(invoice.totalLyd || 0) / rate : 0)),
      paidLyd: effPaid,
      paidUsd: rate > 0 ? effPaid / rate : 0,
      exchangeRate: rate,
      paymentMethod: invoice.paymentMethod,
      status: effStatus,
      type: invoice.type,
      createdBy: invoice.createdBy,
      discountLyd: invoice.discountLyd,
      returnedLyd: invoice.returnedLyd,
      refundedLyd: invoice.refundedLyd,
      taxLyd: Number(invoice.taxLyd || 0),
      dueDate: invoice.dueDate ? safeIsoString(invoice.dueDate) : null,
      quotedAt: invoice.quotedAt ? safeIsoString(invoice.quotedAt) : null,
      sessionId: invoice.sessionId,
      vaultId: invoice.vaultId,
      warehouseId: Number(invoice.warehouseId || 1),
      warehouseName: wh?.name ?? "المستودع الرئيسي",
      payments: (
        await db
          .select()
          .from(invoicePaymentsTable)
          .where(eq(invoicePaymentsTable.invoiceId, id))
      ).map((p) => ({ ...p, createdAt: safeIsoString(p.createdAt) })),
      ...((invoice.type !== "Proforma" && (await settlementsByInvoice([invoice.customerId])).get(invoice.id)) || { settlements: [], paidMethods: [] }),
      items: rawItems.map((i) => {
        const pLyd = Number(i.unitPriceLyd || 0);
        const pUsd = Number(i.unitPriceUsd || (rate > 0 ? pLyd / rate : 0));
        const cLyd = Number(i.unitCostLyd || 0);
        const cUsd = Number(i.unitCostUsd || (rate > 0 ? cLyd / rate : 0));
        return {
          ...i,
          // The rate frozen on this line at sale time (falls back to the invoice's rate)
          exchangeRate: Number(i.exchangeRate) > 0 ? Number(i.exchangeRate) : rate,
          listPriceLyd: Number(i.listPriceLyd) > 0 ? Number(i.listPriceLyd) : pLyd,
          unitPriceLyd: pLyd,
          unitPriceUsd: pUsd,
          unitCostLyd: cLyd,
          unitCostUsd: cUsd,
          productName: i.productName ?? "منتج محذوف",
          productUnit: i.productUnit ?? "قطعة",
        };
      }),
    });
  } catch (err) {
    req.log.error({ err }, "Get invoice error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/invoices/:id", requireAuth, requirePermission("can_delete_invoice"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [inv] = await db
      .select()
      .from(invoicesTable)
      .where(eq(invoicesTable.id, id));
    if (!inv) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    const items = await db
      .select()
      .from(invoiceItemsTable)
      .where(eq(invoiceItemsTable.invoiceId, id));
    const refunds = await db.select().from(invoiceReturnsTable).where(eq(invoiceReturnsTable.invoiceId, id));
    const returnIds = refunds.map((r) => r.id);
    const splitPayments = await db
      .select()
      .from(invoicePaymentsTable)
      .where(eq(invoicePaymentsTable.invoiceId, id));

    // Undo the invoice's whole effect on the vaults (rule 17): take back the cash each payment put in, and the
    // card and transfer money from its bank account, and give back what its returns refunded, because returns
    // always pay refunds out of the drawer. Sales from before bank accounts were filled never put money in one.
    const vaultDeltas = new Map<number, number>();
    // Cash counted by a shift that is not open any more must leave the drawer of today's shift, or its cashier
    // would look short. What the open shift itself took or refunded drops out of its own totals.
    const shiftDeltas = new Map<number, number>();
    const addVaultDelta = async (vid: number, amt: number, sessionId: number | null) => {
      vaultDeltas.set(vid, round2((vaultDeltas.get(vid) ?? 0) + amt));
      const open = await openShiftOn(vid, req.user?.userId);
      if (open && open !== sessionId) shiftDeltas.set(vid, round2((shiftDeltas.get(vid) ?? 0) + amt));
    };
    if (inv.type !== "Proforma") {
      const refunded = Number(inv.refundedLyd || 0);
      if (splitPayments.length > 0) {
        for (const sp of splitPayments) {
          const vid = Number(sp.vaultId || inv.vaultId || 1);
          if (isCashMethod(sp.paymentMethod) || (await isBankVault(vid))) await addVaultDelta(vid, -Number(sp.amountLyd || 0), inv.sessionId);
        }
      } else if (isCashMethod(inv.paymentMethod)) {
        await addVaultDelta(Number(inv.vaultId || 1), -(Number(inv.paidLyd || 0) + refunded), inv.sessionId);
      }
      for (const refund of refunds) {
        await addVaultDelta(Number(refund.vaultId || inv.vaultId || 1), Number(refund.refundLyd), refund.sessionId);
      }
      if (!refunds.length && refunded > 0.005) await addVaultDelta(Number(inv.vaultId || 1), refunded, inv.sessionId);
    }
    const drawerMoves = (await Promise.all([...shiftDeltas].map(([vid, amt]) => shiftMoves(vid, amt, `حذف الفاتورة #${id}`, req.user?.userId)))).flat();
    // Positive: cash leaves the vaults (CASH_OUT); negative: refunded cash comes back (CASH_IN)
    const totalCashRemaining = round2(-[...vaultDeltas.values()].reduce((s, d) => s + d, 0));

    // Put back what is still out with the customer, then remove the invoice and its returns in one batch
    const targetWarehouseId = Number(inv.warehouseId || 1);
    await db.batch([
      ...(inv.type === "Proforma"
        ? []
        : items
            .filter((item) => item.quantity - item.returnedQuantity > 0)
            .flatMap((item) => {
              const factor = item.containedUnits && Number(item.containedUnits) > 0 ? Number(item.containedUnits) : 1;
              const remainingUnits = (item.quantity - item.returnedQuantity) * factor;
              return applyWarehouseStockDelta({
                warehouseId: targetWarehouseId,
                productId: item.productId,
                delta: remainingUnits,
                reason: "invoice_deleted",
                refType: "invoice",
                refId: id,
                createdBy: req.user?.username,
                note: item.packagingId ? `إلغاء بيع عبوة (معامل ${item.containedUnits || 1})` : "",
              });
            })),
      ...(returnIds.length
        ? [db.delete(invoiceReturnItemsTable).where(inArray(invoiceReturnItemsTable.returnId, returnIds))]
        : []),
      ...[...vaultDeltas.entries()]
        .filter(([, amt]) => Math.abs(amt) > 0.005)
        .map(([vid, amt]) =>
          db
            .update(vaultsTable)
            .set({ balance: sql`${vaultsTable.balance} + ${amt}` })
            .where(eq(vaultsTable.id, vid)),
        ),
      ...drawerMoves,
      ...(Math.abs(totalCashRemaining) > 0.005
        ? [
            db.insert(transactionsTable).values({
              sourceKind: "document",
              type: totalCashRemaining > 0 ? "CASH_OUT" : "CASH_IN",
              amount: Math.abs(totalCashRemaining),
              currency: "LYD",
              amountLyd: Math.abs(totalCashRemaining),
              amountUsd: Number(inv.exchangeRate) > 0 ? Math.abs(totalCashRemaining) / Number(inv.exchangeRate) : 0,
              exchangeRate: Number(inv.exchangeRate) || 7.0,
              description: `إلغاء واسترداد مبيعات فاتورة محذوفة #${id}`,
            }),
          ]
        : []),
      db.delete(invoicePaymentAllocationsTable).where(eq(invoicePaymentAllocationsTable.invoiceId, id)),
      db.delete(invoicePaymentsTable).where(eq(invoicePaymentsTable.invoiceId, id)),
      db.delete(invoiceReturnsTable).where(eq(invoiceReturnsTable.invoiceId, id)),
      db.delete(invoiceItemsTable).where(eq(invoiceItemsTable.invoiceId, id)),
      db.delete(invoicesTable).where(eq(invoicesTable.id, id)),
    ] as any);
    if (inv.customerId && inv.type !== "Proforma") {
      await reconcileCustomerInvoices(inv.customerId);
    }
    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "invoice_deleted",
      entityType: "invoice",
      entityId: id,
      description: `حذف الفاتورة #${id} — الإجمالي: ${Number(inv.totalLyd).toLocaleString("ar-LY")} د.ل`,
      metadata: { totalLyd: inv.totalLyd, type: inv.type, customerId: inv.customerId },
    });
    res.json({ success: true });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Delete invoice error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/invoices/:id/returns", requireAuth, requirePermission("sales", "can_delete_invoice"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }

  const parsed = ReturnItemsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid return items input" });
    return;
  }

  let op: Operation | null | undefined;
  try {
    op = await beginWrite(req, res);
    if (op === null) return;
    const [invoice] = await db
      .select()
      .from(invoicesTable)
      .where(eq(invoicesTable.id, id));
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found" });
      return;
    }
    if (invoice.type === "Proforma") {
      res.status(400).json({ error: "لا يمكن إرجاع أصناف من عرض سعر" });
      return;
    }

    const invItems = await db
      .select()
      .from(invoiceItemsTable)
      .where(eq(invoiceItemsTable.invoiceId, id));
    const itemsById = new Map(invItems.map((i) => [i.id, i]));

    // Merge repeated lines for the same item and cap each at what is still returnable
    const requested = new Map<number, number>();
    for (const r of parsed.data.items) requested.set(r.itemId, (requested.get(r.itemId) ?? 0) + r.returnQty);
    const lines: { item: typeof invoiceItemsTable.$inferSelect; qty: number }[] = [];
    for (const [itemId, qty] of requested) {
      const item = itemsById.get(itemId);
      if (!item) continue;
      const actual = Math.min(qty, item.quantity - item.returnedQuantity);
      if (actual > 0) lines.push({ item, qty: actual });
    }
    if (lines.length === 0) {
      res.status(400).json({ error: "لا توجد كميات قابلة للإرجاع" });
      return;
    }

    // Rule 13: piece goods come back in whole base units (part of a carton is fine: 0.5 x 12 = 6 pieces).
    // Closing out what is left on a line is always allowed.
    const unitRows = await db
      .select({ id: productsTable.id, name: productsTable.name, unit: productsTable.unit })
      .from(productsTable)
      .where(inArray(productsTable.id, [...new Set(lines.map((l) => l.item.productId))]));
    const unitById = new Map(unitRows.map((p) => [p.id, p]));
    const fractional = await fractionalUnits();
    for (const l of lines) {
      const factor = l.item.containedUnits && Number(l.item.containedUnits) > 0 ? Number(l.item.containedUnits) : 1;
      const closesLine = Math.abs(l.qty - (l.item.quantity - l.item.returnedQuantity)) < 1e-9;
      const p = unitById.get(l.item.productId);
      if (!closesLine && !wholeUnitsOk(fractional, p?.unit, l.qty * factor)) {
        res.status(400).json({ error: `الكمية المرتجعة من "${p?.name ?? "الصنف"}" يجب أن تكون عدداً صحيحاً من الوحدات`, code: "INVALID_QUANTITY" });
        return;
      }
    }

    const rate = Number(invoice.exchangeRate) > 0 ? Number(invoice.exchangeRate) : 7.0;
    // Pro-rata discounts leave 6-decimal unit prices: a return never takes more than is left on the
    // invoice, and the return that empties every line takes exactly what is left (no cent stays behind)
    const returningNow = new Map(lines.map((l) => [l.item.id, l.qty]));
    const emptiesInvoice = invItems.every((it) => it.quantity - it.returnedQuantity - (returningNow.get(it.id) ?? 0) <= 1e-9);
    const netLeft = round2(Math.max(0, Number(invoice.totalLyd)));
    const linesValueLyd = round2(lines.reduce((s, l) => s + l.qty * l.item.unitPriceLyd, 0));
    const valueLyd = emptiesInvoice ? netLeft : Math.min(linesValueLyd, netLeft);
    const valueUsd = lines.reduce((s, l) => s + l.qty * (Number(l.item.unitPriceUsd) || l.item.unitPriceLyd / rate), 0);
    const costLyd = lines.reduce((s, l) => s + l.qty * l.item.unitCostLyd, 0);
    const costUsd = lines.reduce((s, l) => s + l.qty * (Number(l.item.unitCostUsd) || l.item.unitCostLyd / rate), 0);

    // Returned goods first cancel what the customer still owes on this invoice;
    // only the part already paid above the new total is handed back as cash.
    const newTotal = Math.max(0, invoice.totalLyd - valueLyd);
    const newPaid = Math.min(invoice.paidLyd, newTotal);
    const cashRefundLyd = round2(Math.max(0, invoice.paidLyd - newPaid));
    const newReturnId = sql`(SELECT MAX(id) FROM invoice_returns)`;
    // Attribute cash to the shift actually disbursing it. Never reopen a closed shift.
    const [payingShift] = cashRefundLyd > 0
      ? await db.select().from(posSessionsTable).where(eq(posSessionsTable.status, "opened"))
          .orderBy(desc(sql`${posSessionsTable.cashierUserId} = ${req.user!.userId}`), desc(posSessionsTable.id)).limit(1)
      : [];
    const refundVault = payingShift?.vaultId ?? invoice.vaultId ?? 1;
    const receipt = { success: true, refundedLyd: cashRefundLyd, returnedValueLyd: valueLyd };

    // The return is recorded on today's date in the returns ledger; the invoice
    // keeps its original date. Everything is written in one atomic batch.
    const targetWarehouseId = Number(invoice.warehouseId || 1);
    await db.batch([
      db.insert(invoiceReturnsTable).values({
        createdAt: new Date().toISOString(),
        invoiceId: id,
        customerId: invoice.customerId,
        paymentMethod: invoice.paymentMethod,
        exchangeRate: rate,
        valueLyd,
        valueUsd,
        costLyd,
        costUsd,
        sessionId: payingShift?.id ?? null,
        vaultId: cashRefundLyd > 0 ? refundVault : null,
        refundLyd: cashRefundLyd,
        refundUsd: cashRefundLyd / rate,
        createdByUserId: req.user?.userId ?? null,
        createdBy: req.user?.username ?? "",
      }),
      ...lines.map((l) =>
        db.insert(invoiceReturnItemsTable).values({
          returnId: newReturnId as unknown as number,
          invoiceItemId: l.item.id,
          productId: l.item.productId,
          quantity: l.qty,
          unitPriceLyd: l.item.unitPriceLyd,
          unitPriceUsd: Number(l.item.unitPriceUsd) || l.item.unitPriceLyd / rate,
          unitCostLyd: l.item.unitCostLyd,
          unitCostUsd: Number(l.item.unitCostUsd) || l.item.unitCostLyd / rate,
        }),
      ),
      ...lines.map((l) =>
        db
          .update(invoiceItemsTable)
          .set({ returnedQuantity: sql`${invoiceItemsTable.returnedQuantity} + ${l.qty}` })
          .where(eq(invoiceItemsTable.id, l.item.id)),
      ),
      ...lines.flatMap((l) => {
        const factor = l.item.containedUnits && Number(l.item.containedUnits) > 0 ? Number(l.item.containedUnits) : 1;
        const effectiveReturnUnits = l.qty * factor;
        return applyWarehouseStockDelta({
          warehouseId: targetWarehouseId,
          productId: l.item.productId,
          delta: effectiveReturnUnits,
          reason: "sale_return",
          refType: "invoice",
          refId: id,
          createdBy: req.user?.username,
          note: l.item.packagingId ? `إرجاع عبوة (معامل ${l.item.containedUnits || 1})` : "",
        });
      }),
      db
        .update(invoicesTable)
        .set({
          totalLyd: newTotal,
          paidLyd: newPaid,
          totalUsd: round2(newTotal / rate),
          paidUsd: round2(newPaid / rate),
          returnedLyd: sql`${invoicesTable.returnedLyd} + ${valueLyd}`,
          returnedUsd: sql`${invoicesTable.returnedUsd} + ${valueUsd}`,
          refundedLyd: sql`${invoicesTable.refundedLyd} + ${cashRefundLyd}`,
          refundedUsd: sql`${invoicesTable.refundedUsd} + ${cashRefundLyd / rate}`,
        })
        .where(eq(invoicesTable.id, id)),
      ...(cashRefundLyd > 0
        ? [
            db
              .update(vaultsTable)
              .set({ balance: sql`${vaultsTable.balance} - ${cashRefundLyd}` })
              .where(eq(vaultsTable.id, refundVault)),
          ]
        : []),
      ...recordWrite(op, 200, JSON.stringify(receipt)),
    ] as any);

    await reconcileCustomerInvoices(invoice.customerId);
    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "invoice_returned",
      entityType: "invoice",
      entityId: id,
      description: `مرتجع على الفاتورة #${id} — قيمة المرتجع: ${valueLyd.toLocaleString("ar-LY")} د.ل — المسترد نقداً: ${cashRefundLyd.toLocaleString("ar-LY")} د.ل`,
      metadata: { valueLyd, cashRefundLyd, items: lines.map((l) => ({ itemId: l.item.id, qty: l.qty })) },
    });

    res.json(receipt);
  } catch (err) {
    if (op && await replayWrite(op, res)) return;
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Return invoice items error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
