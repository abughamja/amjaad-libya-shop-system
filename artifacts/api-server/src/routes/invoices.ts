import { Router } from "express";
import { db } from "@workspace/db";
import {
  invoicesTable,
  invoiceItemsTable,
  invoiceReturnsTable,
  invoiceReturnItemsTable,
  productsTable,
  customersTable,
  customerPaymentsTable,
  posSessionsTable,
  invoicePaymentsTable,
  invoicePaymentAllocationsTable,
  vaultsTable,
  transactionsTable,
} from "@workspace/db";
import { eq, asc, desc, sql, and, ne, inArray, type SQL } from "drizzle-orm";
import { requireAuth, requirePermission, type AuthPayload } from "../middlewares/auth.js";
import {
  round2,
  getCurrentRate,
  listPriceLyd,
  loadTiers,
  creditLimitError,
  maxDiscountPctFor,
} from "../lib/pricing.js";
import { CreateInvoiceBody } from "@workspace/api-zod";
import { logAudit } from "../audit.js";
import { stockMovement } from "../lib/stockLedger.js";
import { settlementsByInvoice } from "../lib/settlements.js";
import { z } from "zod";

const ReturnItemsBody = z.object({
  items: z.array(z.object({
    itemId: z.number().int().positive(),
    returnQty: z.number().positive(),
  })).min(1),
});

import { safeIsoString, reconcileCustomerInvoices } from "./customers.js";

const router = Router();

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
      })
      .from(invoicesTable)
      .leftJoin(customersTable, eq(invoicesTable.customerId, customersTable.id))
      .orderBy(asc(invoicesTable.createdAt));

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
 * Validate sale lines against products, stock, minimum price and the user's
 * discount allowance. Returns the enriched lines or an error message.
 */
async function checkSaleLines(
  lines: SaleLine[],
  user: AuthPayload | undefined,
  rate: number,
  opts: { proforma: boolean },
): Promise<{ lines: CheckedLine[] } | { error: string; code?: string }> {
  const ids = [...new Set(lines.map((l) => l.productId))];
  const products = ids.length
    ? await db.select().from(productsTable).where(inArray(productsTable.id, ids))
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const tiers = await loadTiers(ids);
  const maxPct = opts.proforma ? Infinity : await maxDiscountPctFor(user);

  // Stock is checked against the total base units of a product across all lines
  const qtyByProduct = new Map<number, number>();
  for (const l of lines) {
    const units = l.quantity * (l.containedUnits && l.containedUnits > 0 ? l.containedUnits : 1);
    qtyByProduct.set(l.productId, (qtyByProduct.get(l.productId) ?? 0) + units);
  }

  const checked: CheckedLine[] = [];
  for (const line of lines) {
    if (!Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isFinite(line.unitPriceLyd) || line.unitPriceLyd < 0) {
      return { error: "كمية أو سعر غير صالح في أحد الأصناف" };
    }
    const product = byId.get(line.productId);
    if (!product) return { error: `المنتج رقم ${line.productId} غير موجود في المخزون` };

    const list = listPriceLyd(product, tiers.get(product.id) ?? [], qtyByProduct.get(product.id) ?? line.quantity, rate);
    if (!opts.proforma) {
      const totalUnits = qtyByProduct.get(product.id) ?? line.quantity;
      if (totalUnits > Number(product.stock) + 1e-9) {
        return { error: `الكمية المطلوبة من "${product.name}" (${totalUnits}) أكبر من المتوفر (${product.stock})`, code: "INSUFFICIENT_STOCK" };
      }
      const minSell = Number(product.minSellPriceLyd || 0);
      if (minSell > 0 && !line.packagingId && line.unitPriceLyd < minSell - 0.005) {
        return { error: `سعر بيع المنتج "${product.name}" (${line.unitPriceLyd} د.ل) أقل من الحد الأدنى للبيع المحدد (${minSell} د.ل)` };
      }
      if (list > 0 && !line.packagingId && line.unitPriceLyd < list - 0.005) {
        const pct = ((list - line.unitPriceLyd) / list) * 100;
        if (pct > maxPct + 0.01) {
          return {
            error: maxPct === 0
              ? `لا تملك صلاحية منح خصم على "${product.name}" (السعر المعتمد ${list} د.ل)`
              : `الخصم على "${product.name}" (${pct.toFixed(1)}%) يتجاوز الحد المسموح لك (${maxPct}%)`,
            code: "DISCOUNT_NOT_ALLOWED",
          };
        }
      }
    }
    checked.push({ ...line, product, listPriceLyd: list });
  }
  return { lines: checked };
}

/** Build the insert for one sale line with its USD price, rate and LYD price frozen at sale time. */
function saleLineValues(line: CheckedLine, rate: number, invoiceId: number | SQL) {
  const unitCostLyd = Number(line.product.costLyd ?? 0);
  return {
    invoiceId: invoiceId as number,
    productId: line.productId,
    quantity: line.quantity,
    unitPriceLyd: line.unitPriceLyd,
    unitPriceUsd: rate > 0 ? line.unitPriceLyd / rate : 0,
    exchangeRate: rate,
    listPriceLyd: line.listPriceLyd,
    unitCostLyd,
    unitCostUsd: Number(line.product.costUsd || (rate > 0 ? unitCostLyd / rate : 0)),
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
  try {
    let rawItems = Array.isArray(req.body.items) ? req.body.items : (Array.isArray(req.body.products) ? req.body.products : (Array.isArray(req.body.cart) ? req.body.cart : []));
    if (rawItems.length === 0 && (req.body.productId || req.body.product_id || req.body.id)) {
      rawItems = [req.body];
    }
    if (rawItems.length === 0) {
      res.status(400).json({ error: "لا يمكن إنشاء فاتورة بدون أصناف" });
      return;
    }

    const lines: SaleLine[] = rawItems.map((item: any) => ({
      productId: Number(item.productId ?? item.product_id ?? item.id),
      quantity: Number(item.quantity ?? item.qty ?? item.count ?? 1),
      unitPriceLyd: Number(item.unitPriceLyd ?? item.unit_price_lyd ?? item.unitPrice ?? item.unit_price ?? item.price ?? 0),
      packagingId: item.packagingId ? Number(item.packagingId) : (item.packaging_id ? Number(item.packaging_id) : undefined),
      containedUnits: item.containedUnits ? Number(item.containedUnits) : (item.contained_units ? Number(item.contained_units) : 1),
    }));
    const paidLyd = Number(req.body.paidLyd ?? req.body.paid_lyd ?? req.body.paid ?? 0);
    const paymentMethod = String(req.body.paymentMethod ?? req.body.payment_method ?? req.body.payment ?? "CASH");
    const type = req.body.type === "Proforma" ? "Proforma" : "Standard";
    const isProforma = type === "Proforma";
    // The server's current rate is the one frozen into the sale, so every line's
    // USD price, rate and LYD price are consistent with the products' pricing.
    const usdRate = await getCurrentRate();

    const checkedResult = await checkSaleLines(lines, req.user, usdRate, { proforma: isProforma });
    if ("error" in checkedResult) {
      res.status(400).json({ error: checkedResult.error, code: checkedResult.code });
      return;
    }
    const checked = checkedResult.lines;

    let finalCustomerId = Number(req.body.customerId ?? req.body.customer_id ?? 0);
    const [cust] = finalCustomerId
      ? await db.select().from(customersTable).where(eq(customersTable.id, finalCustomerId))
      : [];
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
        vaultId: activeVaultId || 1,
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
    const taxLyd = inputTaxLyd != null ? Number(inputTaxLyd) : 0;
    const dueDate = req.body.dueDate ?? req.body.due_date ?? null;
    const newInvoiceId = sql`(SELECT MAX(id) FROM invoices)`;

    const finalPaymentMethod = paymentLines.length > 1
      ? "MULTI"
      : paymentLines.length === 1
      ? paymentLines[0].paymentMethod
      : paymentMethod || "Cash";

    // One atomic batch (Rule 1): the invoice, its lines, stock movements, multi-tender payments and vault cash
    const [inserted] = await db.batch([
      db
        .insert(invoicesTable)
        .values({
          createdAt: new Date().toISOString(),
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
        })
        .returning(),
      ...checked.map((l) => db.insert(invoiceItemsTable).values(saleLineValues(l, usdRate, newInvoiceId))),
      ...(isProforma
        ? []
        : checked.flatMap((l) => {
            const effectiveUnits = l.quantity * (l.containedUnits && l.containedUnits > 0 ? l.containedUnits : 1);
            return [
              db
                .update(productsTable)
                .set({ stock: sql`MAX(0, ${productsTable.stock} - ${effectiveUnits})` })
                .where(eq(productsTable.id, l.productId)),
              stockMovement({
                productId: l.productId,
                change: -effectiveUnits,
                reason: "sale",
                refType: "invoice",
                refId: newInvoiceId,
                createdBy: req.user?.username,
                note: l.packagingId ? `بيع عبوة (معامل ${l.containedUnits || 1})` : "",
              }),
            ];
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
            .filter(
              (p) =>
                p.paymentMethod === "CASH" ||
                p.paymentMethod.includes("CASH") ||
                p.paymentMethod === "نقدي",
            )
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
    ] as any);
    const invoice = (inserted as (typeof invoicesTable.$inferSelect)[])[0];

    if (!isProforma) {
      await reconcileCustomerInvoices(finalCustomerId);
    }

    const [customer] = await db
      .select()
      .from(customersTable)
      .where(eq(customersTable.id, finalCustomerId));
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
    res.status(201).json({
      id: invoice.id,
      createdAt: safeIsoString(invoice.createdAt),
      customerId: invoice.customerId,
      customerName: customer?.name ?? "عميل محذوف",
      totalLyd: invoice.totalLyd,
      totalUsd,
      paidLyd: invoice.paidLyd,
      paidUsd,
      exchangeRate: invoice.exchangeRate,
      paymentMethod: invoice.paymentMethod,
      status: invoice.status,
      type: invoice.type,
      discountLyd,
    });
  } catch (err) {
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
    const usdRate = await getCurrentRate();
    // "quoted": keep the LYD prices the customer was quoted.
    // "current": re-price from each line's USD price at today's dollar rate.
    const pricing = req.body?.pricing === "current" ? "current" : "quoted";
    const lines: SaleLine[] = quoteItems.map((it) => ({
      productId: it.productId,
      quantity: it.quantity,
      unitPriceLyd:
        pricing === "current" && Number(it.unitPriceUsd) > 0
          ? round2(Number(it.unitPriceUsd) * usdRate)
          : Number(it.unitPriceLyd),
    }));
    const checkedResult = await checkSaleLines(lines, req.user, usdRate, { proforma: false });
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
        })
        .where(eq(invoicesTable.id, id)),
      // Replace the quote lines with lines frozen at today's sale
      db.delete(invoiceItemsTable).where(eq(invoiceItemsTable.invoiceId, id)),
      ...checked.map((l) => db.insert(invoiceItemsTable).values(saleLineValues(l, usdRate, id))),
      ...checked.flatMap((l) => [
        db
          .update(productsTable)
          .set({ stock: sql`MAX(0, ${productsTable.stock} - ${l.quantity})` })
          .where(eq(productsTable.id, l.productId)),
        stockMovement({
          productId: l.productId,
          change: -l.quantity,
          reason: "quote_converted",
          refType: "invoice",
          refId: id,
          createdBy: req.user?.username,
        }),
      ]),
    ] as any);
    await reconcileCustomerInvoices(quote.customerId);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "quote_converted",
      entityType: "invoice",
      entityId: id,
      description: `تحويل عرض السعر #${id} إلى فاتورة بيع — الإجمالي: ${totalLyd.toLocaleString("ar-LY")} د.ل (${pricing === "current" ? "بسعر الصرف الحالي" : "بالأسعار المعروضة"})`,
      metadata: { totalLyd, paidLyd: cappedPaid, exchangeRate: usdRate, pricing },
    });
    res.json({ success: true, id, totalLyd, paidLyd: cappedPaid });
  } catch (err) {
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
        .orderBy(asc(invoicesTable.createdAt));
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
    const returnIds = (
      await db.select({ id: invoiceReturnsTable.id }).from(invoiceReturnsTable).where(eq(invoiceReturnsTable.invoiceId, id))
    ).map((r) => r.id);

    // Put back what is still out with the customer, then remove the invoice and its returns in one batch
    await db.batch([
      ...(inv.type === "Proforma"
        ? []
        : items
            .filter((item) => item.quantity - item.returnedQuantity > 0)
            .flatMap((item) => {
              const factor = item.containedUnits && Number(item.containedUnits) > 0 ? Number(item.containedUnits) : 1;
              const remainingUnits = (item.quantity - item.returnedQuantity) * factor;
              return [
                db
                  .update(productsTable)
                  .set({ stock: sql`${productsTable.stock} + ${remainingUnits}` })
                  .where(eq(productsTable.id, item.productId)),
                stockMovement({
                  productId: item.productId,
                  change: remainingUnits,
                  reason: "invoice_deleted",
                  refType: "invoice",
                  refId: id,
                  createdBy: req.user?.username,
                  note: item.packagingId ? `إلغاء بيع عبوة (معامل ${item.containedUnits || 1})` : "",
                }),
              ];
            })),
      ...(returnIds.length
        ? [db.delete(invoiceReturnItemsTable).where(inArray(invoiceReturnItemsTable.returnId, returnIds))]
        : []),
      ...(inv.type !== "Proforma" && Number(inv.paidLyd) > 0
        ? [
            db
              .update(vaultsTable)
              .set({ balance: sql`${vaultsTable.balance} - ${Number(inv.paidLyd)}` })
              .where(eq(vaultsTable.id, inv.vaultId || 1)),
            db.insert(transactionsTable).values({
              type: "CASH_OUT",
              amount: Number(inv.paidLyd),
              currency: "LYD",
              amountLyd: Number(inv.paidLyd),
              amountUsd: Number(inv.exchangeRate) > 0 ? Number(inv.paidLyd) / Number(inv.exchangeRate) : 0,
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

  try {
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

    const rate = Number(invoice.exchangeRate) > 0 ? Number(invoice.exchangeRate) : 7.0;
    const valueLyd = round2(lines.reduce((s, l) => s + l.qty * l.item.unitPriceLyd, 0));
    const valueUsd = lines.reduce((s, l) => s + l.qty * (Number(l.item.unitPriceUsd) || l.item.unitPriceLyd / rate), 0);
    const costLyd = lines.reduce((s, l) => s + l.qty * l.item.unitCostLyd, 0);
    const costUsd = lines.reduce((s, l) => s + l.qty * (Number(l.item.unitCostUsd) || l.item.unitCostLyd / rate), 0);

    // Returned goods first cancel what the customer still owes on this invoice;
    // only the part already paid above the new total is handed back as cash.
    const newTotal = Math.max(0, invoice.totalLyd - valueLyd);
    const newPaid = Math.min(invoice.paidLyd, newTotal);
    const cashRefundLyd = round2(Math.max(0, invoice.paidLyd - newPaid));
    const newReturnId = sql`(SELECT MAX(id) FROM invoice_returns)`;

    // The return is recorded on today's date in the returns ledger; the invoice
    // keeps its original date. Everything is written in one atomic batch.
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
        return [
          db
            .update(productsTable)
            .set({ stock: sql`${productsTable.stock} + ${effectiveReturnUnits}` })
            .where(eq(productsTable.id, l.item.productId)),
          stockMovement({
            productId: l.item.productId,
            change: effectiveReturnUnits,
            reason: "sale_return",
            refType: "invoice",
            refId: id,
            createdBy: req.user?.username,
            note: l.item.packagingId ? `إرجاع عبوة (معامل ${l.item.containedUnits || 1})` : "",
          }),
        ];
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
              .where(eq(vaultsTable.id, invoice.vaultId || 1)),
          ]
        : []),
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

    res.json({ success: true, refundedLyd: cashRefundLyd, returnedValueLyd: valueLyd });
  } catch (err) {
    req.log.error({ err }, "Return invoice items error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
