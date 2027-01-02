import { beginWrite, replayWrite, type Operation } from "../lib/writeReceipts.js";
import { Router } from "express";
import { defaultVaultFor, shiftMovesSql } from "../lib/vaults.js";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { settlementsByInvoice } from "../lib/settlements.js";
import { getCurrentRate } from "../lib/pricing.js";
import { db, sqliteClient } from "@workspace/db";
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
  // The customer's payments settle the oldest invoices first. One statement that writes only the invoices whose
  // status really changed: the walk-in customer has thousands, and this runs after every sale.
  await sqliteClient.execute({
    sql: `UPDATE invoices AS i SET status = n.status
          FROM (
            SELECT id, CASE
                WHEN unpaid <= 0.005 OR pool + 0.005 >= until_here THEN 'PAID'
                WHEN pool > until_here - unpaid + 0.005 OR paid_lyd > 0 THEN 'PARTIAL'
                ELSE 'UNPAID' END AS status
            FROM (
              SELECT id, paid_lyd, MAX(0, total_lyd - paid_lyd) AS unpaid,
                     SUM(MAX(0, total_lyd - paid_lyd)) OVER (ORDER BY created_at, id ROWS UNBOUNDED PRECEDING) AS until_here,
                     (SELECT COALESCE(SUM(amount_lyd), 0) FROM customer_payments WHERE customer_id = ?) AS pool
              FROM invoices
              WHERE customer_id = ? AND type != 'Proforma' AND (status <> 'PAID' OR total_lyd - paid_lyd > 0.005)
            )
          ) AS n
          WHERE i.id = n.id AND i.status <> n.status`,
    args: [customerId, customerId],
  });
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
    const invoices = db.select({
      customerId: invoicesTable.customerId,
      outstanding: sql<number>`sum(total_lyd - paid_lyd)`.as("outstanding"),
    }).from(invoicesTable).where(ne(invoicesTable.type, "Proforma"))
      .groupBy(invoicesTable.customerId).as("bills");
    const payments = db.select({
      customerId: customerPaymentsTable.customerId,
      collected: sql<number>`sum(amount_lyd)`.as("collected"),
    }).from(customerPaymentsTable).groupBy(customerPaymentsTable.customerId).as("collections");
    const rows = await db.select({
      customer: customersTable,
      totalDebt: sql<number>`MAX(0, coalesce(${invoices.outstanding}, 0) - coalesce(${payments.collected}, 0))`,
    }).from(customersTable)
      .leftJoin(invoices, eq(invoices.customerId, customersTable.id))
      .leftJoin(payments, eq(payments.customerId, customersTable.id));
    const result = rows.map(({customer, totalDebt}) => ({ ...customer, isGeneral: customer.isGeneral === 1, totalDebt }));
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
      .orderBy(asc(invoicesTable.createdAt), asc(invoicesTable.id));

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
  // A payment is money received: zero or negative amounts would only distort the customer's debt
  if (!parsed.success || !(parsed.data.amountLyd > 0)) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  let op: Operation | null | undefined;
  try {
    op = await beginWrite(req, res);
    if (op === null) return;

    const [customer] = await db
      .select()
      .from(customersTable)
      .where(eq(customersTable.id, id));
    if (!customer) {
      res.status(404).json({ error: "العميل غير موجود" });
      return;
    }
    if (req.body.vaultId) {
      const vid = Number(req.body.vaultId);
      const vRes = Number.isInteger(vid)
        ? await sqliteClient.execute({ sql: "SELECT id FROM vaults WHERE id = ?", args: [vid] })
        : { rows: [] };
      if (!vRes.rows.length) {
        res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
        return;
      }
    }
    const currentRate = (req.body.exchangeRate && Number(req.body.exchangeRate) > 0)
      ? Number(req.body.exchangeRate)
      : await getCurrentRate();
    const amountUsd = (req.body.amountUsd !== undefined && Number(req.body.amountUsd) > 0)
      ? Number(req.body.amountUsd)
      : (currentRate > 0 ? round2(parsed.data.amountLyd / currentRate) : 0);

    let chosenVaultId: number | null = req.body.vaultId ? Number(req.body.vaultId) : null;
    // A debt paid by card or transfer goes to its bank account, cash to the main safe
    if (!chosenVaultId) chosenVaultId = await defaultVaultFor(parsed.data.paymentMethod);

    // Query unpaid invoices for persistent FIFO allocation: what is still open after the sale's own
    // payment and after earlier debt payments already allocated to each invoice
    const unpaidInvoices = (
      await sqliteClient.execute({
        sql: `SELECT i.id, i.exchange_rate,
                     i.total_lyd - i.paid_lyd - COALESCE((SELECT SUM(a.amount_lyd) FROM invoice_payment_allocations a
                                                          WHERE a.invoice_id = i.id AND a.payment_id IS NOT NULL), 0) AS open_lyd
              FROM invoices i
              WHERE i.customer_id = ? AND i.type != 'Proforma'
              ORDER BY i.created_at ASC, i.id ASC`,
        args: [id],
      })
    ).rows as any[];

    const batchStmts: { sql: string; args: any[] }[] = [
      {
        sql: `INSERT INTO customer_payments (customer_id, amount_lyd, amount_usd, exchange_rate, payment_method, description, vault_id, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
        args: [
          id,
          parsed.data.amountLyd,
          amountUsd,
          currentRate,
          parsed.data.paymentMethod,
          parsed.data.description ?? null,
          chosenVaultId,
        ],
      },
    ];

    // Atomic vault cash binding (Rule 14)
    if (parsed.data.amountLyd > 0 && chosenVaultId) {
      batchStmts.push({
        sql: "UPDATE vaults SET balance = balance + ? WHERE id = ?",
        args: [parsed.data.amountLyd, chosenVaultId],
      });
      batchStmts.push(...(await shiftMovesSql(chosenVaultId, parsed.data.amountLyd, `تحصيل دين: ${customer.name}`, req.user?.userId)));
      batchStmts.push({
        sql: `INSERT INTO transactions (type, amount, currency, amount_lyd, amount_usd, exchange_rate, description, source_kind)
              VALUES ('CASH_IN', ?, 'LYD', ?, ?, ?, ?, 'document')`,
        args: [
          parsed.data.amountLyd,
          parsed.data.amountLyd,
          amountUsd,
          currentRate,
          `تحصيل ديون من العميل: ${customer.name}${parsed.data.description ? ` (${parsed.data.description})` : ""}`,
        ],
      });
    }

    // FIFO allocation entries
    let remainingPayment = Number(parsed.data.amountLyd);
    for (const inv of unpaidInvoices) {
      if (remainingPayment <= 0.005) break;
      const unpaid = Number(inv.open_lyd);
      if (unpaid <= 0.005) continue;
      const toApply = Math.min(remainingPayment, unpaid);
      const invRate = Number(inv.exchange_rate || currentRate || 7.0);

      batchStmts.push({
        sql: `INSERT INTO invoice_payment_allocations (payment_id, invoice_id, customer_id, amount_lyd, amount_usd, allocated_by)
              VALUES ((SELECT MAX(id) FROM customer_payments), ?, ?, ?, ?, 'fifo')`,
        args: [inv.id, id, toApply, invRate > 0 ? toApply / invRate : 0],
      });
      remainingPayment -= toApply;
    }

    // Capture the payment id and resulting balance before any other writer can
    // advance MAX(id). The replay record commits or rolls back with this payment.
    if (op) batchStmts.push({
      sql: `INSERT INTO write_receipts (operation_key, request_hash, status, response_json)
           SELECT ?, ?, 201, json_object('id',p.id,'amountLyd',p.amount_lyd,'paymentMethod',p.payment_method,
             'customerName',?, 'balanceAfterLyd', MAX(0, balance), 'creditAfterLyd', MAX(0,-balance))
           FROM customer_payments p CROSS JOIN (
             SELECT ROUND(COALESCE((SELECT SUM(total_lyd - paid_lyd) FROM invoices
               WHERE customer_id = ? AND type != 'Proforma'),0)
               - COALESCE((SELECT SUM(amount_lyd) FROM customer_payments WHERE customer_id = ?),0),2) AS balance
           ) WHERE p.id=(SELECT MAX(id) FROM customer_payments)`,
      args: [op.operationKey, op.requestHash, customer.name, id, id],
    });
    batchStmts.push({sql: "SELECT * FROM customer_payments ORDER BY id DESC LIMIT 1", args: []});
    const results = await sqliteClient.batch(batchStmts, "write");
    const paymentRes = results[results.length - 1].rows[0] as any;
    await reconcileCustomerInvoices(id);

    const payment = {
      ...paymentRes,
      createdAt: safeIsoString(paymentRes.created_at),
      amountLyd: Number(paymentRes.amount_lyd),
      amountUsd: Number(paymentRes.amount_usd),
      exchangeRate: Number(paymentRes.exchange_rate),
    };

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
        vaultId: chosenVaultId,
      },
    });

    if (op) {
      // The phone receives exactly the immutable snapshot, including on replay.
      await replayWrite(op, res);
      return;
    }
    res.status(201).json({
      ...payment, paymentMethod: parsed.data.paymentMethod,
      customerName: customer?.name ?? "",
      customerPhone: customer?.phone ?? null,
      ...receipt,
    });
  } catch (err) {
    if (op && await replayWrite(op, res)) return;
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Add customer payment error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/customers/:id/payments/:paymentId", requireAuth, requirePermission("customers", "can_collect_debt"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  const paymentId = parseInt(req.params.paymentId as string);
  if (isNaN(id) || isNaN(paymentId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const payRes = await sqliteClient.execute({
      sql: "SELECT * FROM customer_payments WHERE id = ? AND customer_id = ?",
      args: [paymentId, id],
    });
    if (!payRes.rows.length) {
      res.status(404).json({ error: "الدفعة غير موجودة" });
      return;
    }
    const payment = payRes.rows[0] as any;
    const amtLyd = Number(payment.amount_lyd || 0);
    const vaultId = payment.vault_id ? Number(payment.vault_id) : 1;
    const rate = Number(payment.exchange_rate || 7.0);
    const amtUsd = rate > 0 ? round2(amtLyd / rate) : 0;

    const allocRes = await sqliteClient.execute({
      sql: "SELECT * FROM invoice_payment_allocations WHERE payment_id = ?",
      args: [paymentId],
    });

    const batchStmts: { sql: string; args: any[] }[] = [];
    if (amtLyd > 0 && vaultId) {
      batchStmts.push({
        sql: "UPDATE vaults SET balance = balance - ? WHERE id = ?",
        args: [amtLyd, vaultId],
      });
      batchStmts.push(...(await shiftMovesSql(vaultId, -amtLyd, `إلغاء دفعة عميل #${paymentId}`, req.user?.userId)));
      batchStmts.push({
        sql: `INSERT INTO transactions (type, amount, currency, amount_lyd, amount_usd, exchange_rate, description, source_kind)
              VALUES ('CASH_OUT', ?, 'LYD', ?, ?, ?, ?, 'document')`,
        args: [amtLyd, amtLyd, amtUsd, rate, `إلغاء دفعة عميل مستلمة رقم #${paymentId}`],
      });
    }

    batchStmts.push({
      sql: "DELETE FROM invoice_payment_allocations WHERE payment_id = ?",
      args: [paymentId],
    });
    batchStmts.push({
      sql: "DELETE FROM customer_payments WHERE id = ?",
      args: [paymentId],
    });

    await sqliteClient.batch(batchStmts, "write");
    await reconcileCustomerInvoices(id);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "customer_payment_cancelled",
      entityType: "customer_payment",
      entityId: paymentId,
      description: `إلغاء دفعة عميل رقم #${paymentId} بمبلغ ${amtLyd} د.ل`,
      metadata: { customerId: id, amountLyd: amtLyd, vaultId },
    });

    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Cancel customer payment error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ── Customer Statement / Partner Ledger ── */
router.get("/customers/:id/statement", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [custRes, invRows, retRows, payRows] = await Promise.all([
      sqliteClient.execute({ sql: "SELECT * FROM customers WHERE id = ?", args: [id] }),
      sqliteClient.execute({
        sql: "SELECT id, created_at, total_lyd, paid_lyd, returned_lyd, refunded_lyd, status, type FROM invoices WHERE customer_id = ? AND type != 'Proforma' ORDER BY created_at ASC, id ASC",
        args: [id],
      }),
      sqliteClient.execute({
        sql: "SELECT id, created_at, invoice_id, value_lyd, refund_lyd FROM invoice_returns WHERE customer_id = ? ORDER BY created_at ASC, id ASC",
        args: [id],
      }),
      sqliteClient.execute({
        sql: "SELECT id, created_at, amount_lyd, payment_method, description FROM customer_payments WHERE customer_id = ? ORDER BY created_at ASC, id ASC",
        args: [id],
      }),
    ]);
    if (!custRes.rows.length) {
      res.status(404).json({ error: "العميل غير موجود" });
      return;
    }
    const customer = custRes.rows[0] as any;

    interface StatementLine {
      date: string;
      docType: "INVOICE" | "RETURN" | "PAYMENT";
      docId: number;
      docNumber: string;
      description: string;
      debitLyd: number;
      creditLyd: number;
      balanceLyd: number;
    }

    const events: { date: string; type: "INVOICE" | "RETURN" | "PAYMENT"; row: any }[] = [];
    for (const inv of invRows.rows as any[]) events.push({ date: inv.created_at, type: "INVOICE", row: inv });
    for (const ret of retRows.rows as any[]) events.push({ date: ret.created_at, type: "RETURN", row: ret });
    for (const pay of payRows.rows as any[]) events.push({ date: pay.created_at, type: "PAYMENT", row: pay });

    events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    let runningBalance = 0;
    let totalDebit = 0;
    let totalCredit = 0;

    const lines: StatementLine[] = events.map((ev) => {
      let debit = 0;
      let credit = 0;
      let desc = "";
      let docNum = "";

      if (ev.type === "INVOICE") {
        debit = Number(ev.row.total_lyd || 0) + Number(ev.row.returned_lyd || 0);
        credit = Number(ev.row.paid_lyd || 0) + Number(ev.row.refunded_lyd || 0);
        docNum = `INV-${ev.row.id}`;
        desc = `فاتورة مبيعات #${ev.row.id}${credit > 0 ? ` (مدفوع نقداً: ${credit.toFixed(2)} د.ل)` : ""}`;
        runningBalance += (debit - credit);
      } else if (ev.type === "RETURN") {
        credit = Number(ev.row.value_lyd || 0);
        debit = Number(ev.row.refund_lyd || 0);
        docNum = `RET-${ev.row.id}`;
        desc = `مرتجع مبيعات عن فاتورة #${ev.row.invoice_id}${debit > 0 ? ` (مسترد نقداً: ${debit.toFixed(2)} د.ل)` : ""}`;
        runningBalance += (debit - credit);
      } else if (ev.type === "PAYMENT") {
        credit = Number(ev.row.amount_lyd || 0);
        docNum = `PAY-${ev.row.id}`;
        desc = `سداد دفعة نقدية${ev.row.description ? ` — ${ev.row.description}` : ""}`;
        runningBalance -= credit;
      }

      totalDebit += debit;
      totalCredit += credit;

      return {
        date: safeIsoString(ev.date),
        docType: ev.type,
        docId: ev.row.id,
        docNumber: docNum,
        description: desc,
        debitLyd: round2(debit),
        creditLyd: round2(credit),
        balanceLyd: round2(runningBalance),
      };
    });

    res.json({
      customer: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        creditLimitLyd: Number(customer.credit_limit_lyd || 0),
        currentDebtLyd: Math.max(0, round2(runningBalance)),
      },
      totalDebitLyd: round2(totalDebit),
      totalCreditLyd: round2(totalCredit),
      closingBalanceLyd: round2(runningBalance),
      lines,
    });
  } catch (err) {
    req.log.error({ err }, "Customer statement error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
