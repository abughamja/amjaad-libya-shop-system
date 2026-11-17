import { Router } from "express";
import { logAudit } from "../audit.js";
import { settlementsByInvoice } from "../lib/settlements.js";
import { getCurrentRate } from "../lib/pricing.js";
import { db } from "@workspace/db";
import {
  customersTable,
  customerPaymentsTable,
  invoicesTable,
  invoiceItemsTable,
  productsTable,
} from "@workspace/db";
import { eq, sql, desc, asc, and, ne, lte } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { CreateCustomerBody, AddCustomerPaymentBody } from "@workspace/api-zod";


export function safeIsoString(val: any): string {
  try {
    if (!val) return new Date().toISOString();
    if (val instanceof Date) return isNaN(val.getTime()) ? new Date().toISOString() : val.toISOString();
    let str = typeof val === "string" ? val.trim() : String(val).trim();
    if (str.includes(" ") && !str.includes("T")) {
      str = str.replace(" ", "T") + (str.endsWith("Z") ? "" : "Z");
    }
    let num = typeof val === "number" ? val : (!isNaN(Number(val)) && str !== "" && !str.includes("-") && !str.includes(":")) ? Number(val) : null;
    if (num !== null) {
      const d = new Date(num > 1e11 ? num : num * 1000);
      return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    }
    const d = new Date(str);
    return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  } catch (e) {
    return new Date().toISOString();
  }
}

export async function reconcileCustomerInvoices(customerId: number) {
  const invoices = await db
    .select({
      id: invoicesTable.id,
      totalLyd: invoicesTable.totalLyd,
      paidLyd: invoicesTable.paidLyd,
    })
    .from(invoicesTable)
    .where(and(eq(invoicesTable.customerId, customerId), ne(invoicesTable.type, 'Proforma')))
    .orderBy(asc(invoicesTable.createdAt));

  const [payResult] = await db
    .select({
      total: sql<number>`coalesce(sum(amount_lyd), 0)`,
    })
    .from(customerPaymentsTable)
    .where(eq(customerPaymentsTable.customerId, customerId));

  let remaining = Number(payResult.total ?? 0);

  for (const inv of invoices) {
    const total = Number(inv.totalLyd ?? 0);
    const paidAtSale = Number(inv.paidLyd ?? 0);
    const unpaid = Math.max(0, total - paidAtSale);

    let newStatus: string;
    if (unpaid <= 0) {
      newStatus = "PAID";
    } else if (remaining >= unpaid) {
      newStatus = "PAID";
      remaining -= unpaid;
    } else if (remaining > 0) {
      newStatus = "PARTIAL";
      remaining = 0;
    } else {
      // Still PARTIAL if something was paid at the point of sale
      newStatus = paidAtSale > 0 ? "PARTIAL" : "UNPAID";
    }

    await db
      .update(invoicesTable)
      .set({ status: newStatus })
      .where(eq(invoicesTable.id, inv.id));
  }
}

/** Credit limit from a request body: undefined when absent, 0 (= no limit) when blank. */
function parseCreditLimit(raw: unknown): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
// Whole seconds: payments are stamped by SQLite (seconds), invoices by JS (milliseconds)
const stampSeconds = (v: unknown) => Math.floor(new Date(safeIsoString(v)).getTime() / 1000);

/**
 * What a customer payment settled: the invoices it paid (oldest first, the rule
 * used for balances and statuses) and the balance left after it. A reprint
 * leaves out invoices and payments recorded after the payment, so it matches
 * the original receipt.
 */
async function paymentReceipt(
  customerId: number,
  payment: { id: number; createdAt: string },
  { reprint = false } = {},
) {
  const invoices = await db
    .select({
      id: invoicesTable.id,
      createdAt: invoicesTable.createdAt,
      totalLyd: invoicesTable.totalLyd,
      paidLyd: invoicesTable.paidLyd,
    })
    .from(invoicesTable)
    .where(and(eq(invoicesTable.customerId, customerId), ne(invoicesTable.type, "Proforma")));
  // Payment ids follow the order they were recorded in; invoices only have their timestamps
  const [paidSoFar] = await db
    .select({ total: sql<number>`coalesce(sum(amount_lyd), 0)` })
    .from(customerPaymentsTable)
    .where(and(eq(customerPaymentsTable.customerId, customerId), lte(customerPaymentsTable.id, payment.id)));
  const paidAt = stampSeconds(payment.createdAt);
  const invoicesThen = new Map(
    invoices
      .filter((inv) => !reprint || stampSeconds(inv.createdAt) <= paidAt)
      .map((inv) => [inv.id, inv]),
  );

  const cleared: { invoiceId: number; invoiceDate: string; amountLyd: number; fullyPaid: boolean }[] = [];
  // Oldest invoice first, as settled
  for (const [invoiceId, { settlements }] of await settlementsByInvoice([customerId])) {
    const inv = invoicesThen.get(invoiceId);
    const idx = settlements.findIndex((s) => s.paymentId === payment.id);
    if (!inv || idx < 0) continue;
    // Settlements are in date order: everything up to this one had been paid by then
    const paidByThen = settlements.slice(0, idx + 1).reduce((sum, s) => sum + s.amountLyd, 0);
    cleared.push({
      invoiceId,
      invoiceDate: safeIsoString(inv.createdAt),
      amountLyd: settlements[idx].amountLyd,
      fullyPaid: Number(inv.totalLyd ?? 0) - paidByThen <= 0.005,
    });
  }

  // Same rule as totalDebt, over what had been recorded up to this payment
  let balance = -Number(paidSoFar.total ?? 0);
  for (const inv of invoicesThen.values()) {
    balance += Number(inv.totalLyd ?? 0) - Number(inv.paidLyd ?? 0);
  }
  balance = round2(balance);
  return {
    cleared,
    balanceAfterLyd: Math.max(0, balance),
    // Paid beyond what was owed; later invoices use it up
    creditAfterLyd: Math.max(0, -balance),
  };
}

const router = Router();

router.get("/customers", requireAuth, async (req, res) => {
  try {
    const customers = await db.select().from(customersTable);
    const result = await Promise.all(
      customers.map(async (c) => {
        const [invResult] = await db
          .select({
            total: sql<number>`coalesce(sum(total_lyd), 0)`,
            paid: sql<number>`coalesce(sum(paid_lyd), 0)`,
          })
          .from(invoicesTable)
          .where(and(eq(invoicesTable.customerId, c.id), ne(invoicesTable.type, 'Proforma')));
        const [payResult] = await db
          .select({
            paid: sql<number>`coalesce(sum(amount_lyd), 0)`,
          })
          .from(customerPaymentsTable)
          .where(eq(customerPaymentsTable.customerId, c.id));
        const totalDebt = Math.max(
          0,
          Number(invResult.total ?? 0) -
            Number(invResult.paid ?? 0) -
            Number(payResult.paid ?? 0),
        );
        return { ...c, isGeneral: c.isGeneral === 1, totalDebt };
      }),
    );
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "List customers error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/customers", requireAuth, requirePermission("customers", "can_create_customer"), async (req, res) => {
  const parsed = CreateCustomerBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [customer] = await db
      .insert(customersTable)
      .values({
        name: parsed.data.name,
        phone: parsed.data.phone ?? null,
        address: parsed.data.address ?? null,
        isGeneral: 0,
        creditLimitLyd: parseCreditLimit(req.body.creditLimitLyd) ?? 0,
      })
      .returning();
    res.status(201).json({ ...customer, isGeneral: false, totalDebt: 0 });
  } catch (err) {
    req.log.error({ err }, "Create customer error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/customers/:id", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [customer] = await db
      .select()
      .from(customersTable)
      .where(eq(customersTable.id, id));
    if (!customer) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [invResult] = await db
      .select({
        total: sql<number>`coalesce(sum(total_lyd), 0)`,
        paid: sql<number>`coalesce(sum(paid_lyd), 0)`,
        count: sql<number>`count(*)`,
      })
      .from(invoicesTable)
      .where(and(eq(invoicesTable.customerId, id), ne(invoicesTable.type, 'Proforma')));
    const [payResult] = await db
      .select({
        paid: sql<number>`coalesce(sum(amount_lyd), 0)`,
      })
      .from(customerPaymentsTable)
      .where(eq(customerPaymentsTable.customerId, id));
    const totalDebt = Math.max(
      0,
      Number(invResult.total ?? 0) -
        Number(invResult.paid ?? 0) -
        Number(payResult.paid ?? 0),
    );
    res.json({
      ...customer,
      isGeneral: customer.isGeneral === 1,
      totalInvoiced: Number(invResult.total ?? 0),
      totalPaid: Number(invResult.paid ?? 0) + Number(payResult.paid ?? 0),
      totalDebt,
      invoiceCount: Number(invResult.count ?? 0),
    });
  } catch (err) {
    req.log.error({ err }, "Get customer error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/customers/:id/invoices", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const invoices = await db
      .select({
        id: invoicesTable.id,
        createdAt: invoicesTable.createdAt,
        totalLyd: invoicesTable.totalLyd,
        paidLyd: invoicesTable.paidLyd,
        exchangeRate: invoicesTable.exchangeRate,
        paymentMethod: invoicesTable.paymentMethod,
        status: invoicesTable.status,
        type: invoicesTable.type,
      })
      .from(invoicesTable)
      .where(eq(invoicesTable.customerId, id))
      .orderBy(asc(invoicesTable.createdAt));

    const [payRes] = await db
      .select({ total: sql<number>`coalesce(sum(amount_lyd), 0)` })
      .from(customerPaymentsTable)
      .where(eq(customerPaymentsTable.customerId, id));
    let remPay = Number(payRes.total ?? 0);
    const settle = await settlementsByInvoice([id]);

    const result = await Promise.all(
      invoices.map(async (inv) => {
        const total = Number(inv.totalLyd ?? 0);
        const paidAtSale = Number(inv.paidLyd ?? 0);
        const unpaid = Math.max(0, total - paidAtSale);
        let alloc = 0;
        // Proforma quotes are not debts, so payments must not be allocated to them
        if (unpaid > 0 && remPay > 0 && inv.type !== "Proforma") {
          alloc = Math.min(unpaid, remPay);
          remPay -= alloc;
        }
        let effPaid = Math.min(total, paidAtSale + alloc);
        let effStatus = inv.status;
        if (effPaid >= total && total > 0) effStatus = "PAID";
        else if (effPaid > 0 && effPaid < total) effStatus = "PARTIAL";
        else if (effPaid === 0 && total > 0) effStatus = "UNPAID";

        // Proforma invoice status should not be overridden by debt rules
        if (inv.type === 'Proforma') {
          effStatus = inv.status;
          effPaid = inv.paidLyd;
        }

        const items = await db
          .select({
            id: invoiceItemsTable.id,
            productName: productsTable.name,
            quantity: invoiceItemsTable.quantity,
            returnedQuantity: invoiceItemsTable.returnedQuantity,
            unitPriceLyd: invoiceItemsTable.unitPriceLyd,
          })
          .from(invoiceItemsTable)
          .leftJoin(
            productsTable,
            eq(invoiceItemsTable.productId, productsTable.id),
          )
          .where(eq(invoiceItemsTable.invoiceId, inv.id));
        return {
          ...inv,
          exchangeRate: Number(inv.exchangeRate || 7.0),
          paidLyd: effPaid,
          status: effStatus,
          type: inv.type,
          createdAt: safeIsoString(inv.createdAt),
          ...(settle.get(inv.id) ?? { settlements: [], paidMethods: [] }),
          items: items.map((i) => ({
            ...i,
            productName: i.productName ?? "منتج محذوف",
          })),
        };
      }),
    );
    result.reverse();
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "List customer invoices error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/customers/:id/payments", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const payments = await db
      .select()
      .from(customerPaymentsTable)
      .where(eq(customerPaymentsTable.customerId, id))
      .orderBy(desc(customerPaymentsTable.createdAt));
    res.json(
      payments.map((p) => {
        const rate = Number(p.exchangeRate || 7.0);
        const usd = Number(p.amountUsd || (rate > 0 ? p.amountLyd / rate : 0));
        return {
          ...p,
          exchangeRate: rate,
          amountUsd: usd,
          createdAt: safeIsoString(p.createdAt),
        };
      }),
    );
  } catch (err) {
    req.log.error({ err }, "List customer payments error");
    res.status(500).json({ error: "Server error" });
  }
});

// Receipt of an earlier payment, for reprinting or resending
router.get("/customers/:id/payments/:paymentId/receipt", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  const paymentId = parseInt(req.params.paymentId as string);
  if (isNaN(id) || isNaN(paymentId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [payment] = await db
      .select()
      .from(customerPaymentsTable)
      .where(and(eq(customerPaymentsTable.id, paymentId), eq(customerPaymentsTable.customerId, id)));
    const [customer] = await db
      .select()
      .from(customersTable)
      .where(eq(customersTable.id, id));
    if (!payment || !customer) {
      res.status(404).json({ error: "الدفعة غير موجودة" });
      return;
    }
    res.json({
      ...payment,
      createdAt: safeIsoString(payment.createdAt),
      customerName: customer.name,
      customerPhone: customer.phone,
      ...(await paymentReceipt(id, payment, { reprint: true })),
    });
  } catch (err) {
    req.log.error({ err }, "Customer payment receipt error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/customers/:id", requireAuth, requirePermission("customers", "can_edit_customer"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = CreateCustomerBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [customer] = await db
      .update(customersTable)
      .set({
        name: parsed.data.name,
        phone: parsed.data.phone ?? null,
        address: parsed.data.address ?? null,
        ...(parseCreditLimit(req.body.creditLimitLyd) !== undefined
          ? { creditLimitLyd: parseCreditLimit(req.body.creditLimitLyd) }
          : {}),
      })
      .where(eq(customersTable.id, id))
      .returning();
    if (!customer) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [invRes] = await db
      .select({
        total: sql<number>`coalesce(sum(total_lyd), 0)`,
        paid: sql<number>`coalesce(sum(paid_lyd), 0)`,
      })
      .from(invoicesTable)
      .where(and(eq(invoicesTable.customerId, id), ne(invoicesTable.type, 'Proforma')));
    const [payRes] = await db
      .select({
        paid: sql<number>`coalesce(sum(amount_lyd), 0)`,
      })
      .from(customerPaymentsTable)
      .where(eq(customerPaymentsTable.customerId, id));
    const totalDebt = Math.max(
      0,
      Number(invRes.total ?? 0) - Number(invRes.paid ?? 0) - Number(payRes.paid ?? 0),
    );
    res.json({
      ...customer,
      isGeneral: customer.isGeneral === 1,
      totalDebt,
    });
  } catch (err) {
    req.log.error({ err }, "Update customer error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/customers/:id", requireAuth, requirePermission("customers", "can_delete_customer"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [customer] = await db
      .select()
      .from(customersTable)
      .where(eq(customersTable.id, id));
    if (!customer) {
      res.status(404).json({ error: "العميل غير موجود" });
      return;
    }
    if (customer.isGeneral === 1) {
      res.status(400).json({ error: "لا يمكن حذف الزبون العام" });
      return;
    }
    const [invCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(invoicesTable)
      .where(eq(invoicesTable.customerId, id));
    const [payCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(customerPaymentsTable)
      .where(eq(customerPaymentsTable.customerId, id));
    if (Number(invCount.count) > 0 || Number(payCount.count) > 0) {
      res.status(400).json({
        error: "لا يمكن حذف عميل لديه فواتير أو دفعات مسجلة",
      });
      return;
    }
    await db.delete(customersTable).where(eq(customersTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete customer error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/customers/:id/payments", requireAuth, requirePermission("customers", "can_collect_debt"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = AddCustomerPaymentBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [customer] = await db
      .select()
      .from(customersTable)
      .where(eq(customersTable.id, id));
    const currentRate = (req.body.exchangeRate && Number(req.body.exchangeRate) > 0)
      ? Number(req.body.exchangeRate)
      : await getCurrentRate();
    const amountUsd = (req.body.amountUsd !== undefined && Number(req.body.amountUsd) > 0)
      ? Number(req.body.amountUsd)
      : (currentRate > 0 ? round2(parsed.data.amountLyd / currentRate) : 0);

    const [payment] = await db
      .insert(customerPaymentsTable)
      .values({
        customerId: id,
        amountLyd: parsed.data.amountLyd,
        amountUsd,
        exchangeRate: currentRate,
        paymentMethod: parsed.data.paymentMethod,
        description: parsed.data.description ?? null,
      })
      .returning();
    await reconcileCustomerInvoices(id);
    const receipt = await paymentReceipt(id, payment);
    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "customer_payment_received",
      entityType: "customer_payment",
      entityId: payment.id,
      description: `دفعة مستلمة من العميل "${customer?.name ?? `#${id}`}" — المبلغ: ${parsed.data.amountLyd.toLocaleString("ar-LY")} د.ل${parsed.data.description ? ` — ${parsed.data.description}` : ""}`,
      metadata: {
        customerId: id,
        amountLyd: parsed.data.amountLyd,
        paymentMethod: parsed.data.paymentMethod,
      },
    });
    // Same shape as the receipt endpoint, so the page can show the receipt straight away
    res.status(201).json({
      ...payment,
      createdAt: safeIsoString(payment.createdAt),
      customerName: customer?.name ?? "",
      customerPhone: customer?.phone ?? null,
      ...receipt,
    });
  } catch (err) {
    req.log.error({ err }, "Add customer payment error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
