import { Router } from "express";
import { db, sqliteClient } from "@workspace/db";
import {
  suppliersTable,
  supplierPaymentsTable,
  purchasesTable,
  purchaseItemsTable,
  productsTable,
  vaultsTable,
  transactionsTable,
  purchasePaymentAllocationsTable,
} from "@workspace/db";
import { eq, sql, desc } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { CreateSupplierBody, AddSupplierPaymentBody } from "@workspace/api-zod";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { getCurrentRate, round2 } from "../lib/pricing.js";
import { defaultVaultFor, shiftMoves, shiftMovesSql } from "../lib/vaults.js";

const router = Router();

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

router.get("/suppliers", requireAuth, async (req, res) => {
  try {
    const suppliers = await db.select().from(suppliersTable);
    const result = await Promise.all(
      suppliers.map(async (s) => {
        const [purResult] = await db
          .select({
            totalLyd: sql<number>`coalesce(sum(total_lyd), 0)`,
            paidLyd: sql<number>`coalesce(sum(paid_lyd), 0)`,
          })
          .from(purchasesTable)
          .where(eq(purchasesTable.supplierId, s.id));
        // Supplier payments are distributed into purchases.paid_lyd when recorded,
        // so they must not be subtracted a second time here.
        const totalDebt = Math.max(
          0,
          Number(purResult.totalLyd ?? 0) - Number(purResult.paidLyd ?? 0),
        );
        return { ...s, totalDebt };
      }),
    );
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "List suppliers error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/suppliers", requireAuth, requirePermission("suppliers", "purchases", "can_manage_suppliers"), async (req, res) => {
  const parsed = CreateSupplierBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [supplier] = await db
      .insert(suppliersTable)
      .values({
        name: parsed.data.name,
        contact: parsed.data.contact ?? null,
      })
      .returning();
    res.status(201).json({ ...supplier, totalDebt: 0 });
  } catch (err) {
    req.log.error({ err }, "Create supplier error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/suppliers/:id", requireAuth, requirePermission("suppliers", "can_manage_suppliers"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = CreateSupplierBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [supplier] = await db
      .update(suppliersTable)
      .set({
        name: parsed.data.name,
        contact: parsed.data.contact ?? null,
      })
      .where(eq(suppliersTable.id, id))
      .returning();
    if (!supplier) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [purRes] = await db
      .select({
        totalLyd: sql<number>`coalesce(sum(total_lyd), 0)`,
        paidLyd: sql<number>`coalesce(sum(paid_lyd), 0)`,
      })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id));
    const totalDebt = Math.max(
      0,
      Number(purRes.totalLyd ?? 0) - Number(purRes.paidLyd ?? 0),
    );
    res.json({ ...supplier, totalDebt });
  } catch (err) {
    req.log.error({ err }, "Update supplier error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/suppliers/:id", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [supplier] = await db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.id, id));
    if (!supplier) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [purResult] = await db
      .select({
        totalUsd: sql<number>`coalesce(sum(total_usd), 0)`,
        totalLyd: sql<number>`coalesce(sum(total_lyd), 0)`,
        paidUsd: sql<number>`coalesce(sum(paid_usd), 0)`,
        paidLyd: sql<number>`coalesce(sum(paid_lyd), 0)`,
        remainingUsd: sql<number>`coalesce(sum((total_lyd - paid_lyd) / coalesce(nullif(exchange_rate, 0), 7.0)), 0)`,
        count: sql<number>`count(*)`,
      })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id));
    // Supplier payments are already distributed into purchases.paid_lyd, so the
    // purchases table alone is the source of truth for what is still owed.
    const debtLyd = Number(purResult.totalLyd) - Number(purResult.paidLyd);
    const debtUsd = Number(purResult.remainingUsd);
    res.json({
      ...supplier,
      totalPurchasedUsd: Number(purResult.totalUsd),
      totalPurchasedLyd: Number(purResult.totalLyd),
      totalPaidUsd: Number(purResult.totalUsd) - debtUsd,
      totalPaidLyd: Number(purResult.paidLyd),
      debtUsd,
      debtLyd,
      purchaseCount: Number(purResult.count),
    });
  } catch (err) {
    req.log.error({ err }, "Get supplier error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/suppliers/:id/purchases", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const purchases = await db
      .select({
        id: purchasesTable.id,
        createdAt: purchasesTable.createdAt,
        totalUsd: purchasesTable.totalUsd,
        totalLyd: purchasesTable.totalLyd,
        paidUsd: purchasesTable.paidUsd,
        paidLyd: purchasesTable.paidLyd,
        exchangeRate: purchasesTable.exchangeRate,
        returnedLyd: purchasesTable.returnedLyd,
      })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id))
      .orderBy(desc(purchasesTable.createdAt));
    const result = await Promise.all(
      purchases.map(async (p) => {
        const rate = Number(p.exchangeRate || 7.0);
        const items = await db
          .select({
            id: purchaseItemsTable.id,
            productName: productsTable.name,
            quantity: purchaseItemsTable.quantity,
            unitCost: purchaseItemsTable.unitCost,
            costCurrency: purchaseItemsTable.costCurrency,
          })
          .from(purchaseItemsTable)
          .leftJoin(
            productsTable,
            eq(purchaseItemsTable.productId, productsTable.id),
          )
          .where(eq(purchaseItemsTable.purchaseId, p.id));
        return {
          ...p,
          exchangeRate: rate,
          createdAt: safeIsoString(p.createdAt),
          items: items.map((i) => ({
            ...i,
            productName: i.productName ?? "منتج محذوف",
          })),
        };
      }),
    );
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "List supplier purchases error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/suppliers/:id/payments", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const payments = await db
      .select()
      .from(supplierPaymentsTable)
      .where(eq(supplierPaymentsTable.supplierId, id))
      .orderBy(desc(supplierPaymentsTable.createdAt));
    res.json(
      payments.map((p) => ({ ...p, createdAt: safeIsoString(p.createdAt) })),
    );
  } catch (err) {
    req.log.error({ err }, "List supplier payments error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/suppliers/:id", requireAuth, requirePermission("suppliers", "can_manage_suppliers"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [purCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id));
    const [payCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(supplierPaymentsTable)
      .where(eq(supplierPaymentsTable.supplierId, id));
    if (Number(purCount.count) > 0 || Number(payCount.count) > 0) {
      res.status(400).json({
        error: "لا يمكن حذف مورد لديه مشتريات أو دفعات مسجلة",
      });
      return;
    }
    await db.delete(suppliersTable).where(eq(suppliersTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete supplier error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/suppliers/:id/payments", requireAuth, requirePermission("suppliers", "can_pay_supplier"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = AddSupplierPaymentBody.safeParse(req.body);
  // A payment is money handed to the supplier: zero or negative amounts are not payments
  if (!parsed.success || !(parsed.data.amountLyd > 0) || parsed.data.amountUsd < 0) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [supplier] = await db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.id, id));
    if (!supplier) {
      res.status(404).json({ error: "المورد غير موجود" });
      return;
    }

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
    if (!chosenVaultId) chosenVaultId = await defaultVaultFor(parsed.data.paymentMethod);

    // The payment keeps the dollar of its own day, whether or not the screen sent an amount in dollars
    const sentUsd = Number(parsed.data.amountUsd);
    const payRate = sentUsd > 0 && parsed.data.amountLyd > 0 ? parsed.data.amountLyd / sentUsd : await getCurrentRate();
    const payUsd = sentUsd > 0 ? sentUsd : round2(parsed.data.amountLyd / payRate);

    // Distribute payment across unpaid purchase invoices (oldest first)
    const unpaidPurchases = await db
      .select({
        id: purchasesTable.id,
        totalLyd: purchasesTable.totalLyd,
        paidLyd: purchasesTable.paidLyd,
        exchangeRate: purchasesTable.exchangeRate,
      })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id))
      .orderBy(purchasesTable.createdAt);

    const batchOps: any[] = [
      db
        .insert(supplierPaymentsTable)
        .values({
          supplierId: id,
          amountLyd: parsed.data.amountLyd,
          amountUsd: payUsd,
          exchangeRate: payRate,
          paymentMethod: parsed.data.paymentMethod,
          description: parsed.data.description ?? null,
          vaultId: chosenVaultId,
        })
        .returning(),
    ];

    // Atomic vault cash binding (Rule 14)
    if (parsed.data.amountLyd > 0 && chosenVaultId) {
      batchOps.push(
        db.update(vaultsTable)
          .set({ balance: sql`${vaultsTable.balance} - ${parsed.data.amountLyd}` })
          .where(eq(vaultsTable.id, chosenVaultId)),
      );
      batchOps.push(
        db.insert(transactionsTable).values({
          type: "CASH_OUT",
          amount: parsed.data.amountLyd,
          currency: "LYD",
          amountLyd: parsed.data.amountLyd,
          amountUsd: payUsd,
          exchangeRate: payRate,
          vaultId: chosenVaultId,
          description: `سداد للمورد: ${supplier.name}${parsed.data.description ? ` (${parsed.data.description})` : ""}`,
        }),
      );
    }

    batchOps.push(...(await shiftMoves(chosenVaultId, -parsed.data.amountLyd, `سداد للمورد: ${supplier.name}`, req.user?.userId)));

    let remaining = Number(parsed.data.amountLyd);
    const newPaymentId = sql`(SELECT MAX(id) FROM supplier_payments)`;

    for (const purchase of unpaidPurchases) {
      if (remaining <= 0.001) break;
      const unpaid = Number(purchase.totalLyd) - Number(purchase.paidLyd);
      if (unpaid <= 0.001) continue;
      const toApply = Math.min(remaining, unpaid);
      const newPaidLyd = Number(purchase.paidLyd) + toApply;
      const rate = Number(purchase.exchangeRate) || 7.0;

      batchOps.push(
        db
          .update(purchasesTable)
          .set({
            paidLyd: newPaidLyd,
            paidUsd: newPaidLyd / rate,
          })
          .where(eq(purchasesTable.id, purchase.id)),
      );
      batchOps.push(
        db.insert(purchasePaymentAllocationsTable).values({
          paymentId: newPaymentId as unknown as number,
          purchaseId: purchase.id,
          supplierId: id,
          amountLyd: toApply,
          amountUsd: rate > 0 ? toApply / rate : 0,
          allocatedBy: "fifo",
        }),
      );
      remaining -= toApply;
    }

    if (remaining > 0.005) {
      batchOps.push(
        db
          .update(suppliersTable)
          .set({ creditLyd: sql`${suppliersTable.creditLyd} + ${remaining}` })
          .where(eq(suppliersTable.id, id)),
      );
    }

    const [insertedPayment] = await db.batch(batchOps as any);
    const payment = (insertedPayment as (typeof supplierPaymentsTable.$inferSelect)[])[0];

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "supplier_payment_made",
      entityType: "supplier_payment",
      entityId: payment.id,
      description: `دفعة مسددة للمورد "${supplier.name}" — المبلغ: ${parsed.data.amountLyd.toLocaleString("ar-LY")} د.ل${parsed.data.description ? ` — ${parsed.data.description}` : ""}`,
      metadata: {
        supplierId: id,
        amountLyd: parsed.data.amountLyd,
        amountUsd: payUsd,
        paymentMethod: parsed.data.paymentMethod,
        creditRemaining: remaining > 0.005 ? remaining : 0,
        vaultId: chosenVaultId,
      },
    });

    res
      .status(201)
      .json({ ...payment, createdAt: safeIsoString(payment.createdAt) });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Add supplier payment error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ── Cancel Supplier Payment ── */
router.delete("/suppliers/:id/payments/:paymentId", requireAuth, requirePermission("suppliers", "can_pay_supplier"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  const paymentId = parseInt(req.params.paymentId as string);
  if (isNaN(id) || isNaN(paymentId)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const payRes = await sqliteClient.execute({
      sql: "SELECT * FROM supplier_payments WHERE id = ? AND supplier_id = ?",
      args: [paymentId, id],
    });
    if (!payRes.rows.length) {
      res.status(404).json({ error: "الدفعة غير موجودة" });
      return;
    }
    const payment = payRes.rows[0] as any;
    const amtLyd = Number(payment.amount_lyd || 0);
    const vaultId = payment.vault_id ? Number(payment.vault_id) : 1;
    const amtUsd = Number(payment.amount_usd || 0);

    const allocRes = await sqliteClient.execute({
      sql: `SELECT a.*, p.paid_lyd AS purchase_paid_lyd
            FROM purchase_payment_allocations a
            LEFT JOIN purchases p ON p.id = a.purchase_id
            WHERE a.payment_id = ?`,
      args: [paymentId],
    });

    // The whole payment is taken back: from each purchase it settled, as much as is still paid on it
    // (a return may since have moved part of it to credit), and everything else from the supplier's
    // credit. Credit that was already spent on later purchases cannot be taken back: refuse rather
    // than refund cash the supplier no longer holds for us (the vault would gain money from nowhere).
    const fromPaid = (allocRes.rows as any[]).map((a) =>
      Math.max(0, Math.min(Number(a.amount_lyd || 0), Number(a.purchase_paid_lyd ?? 0))));
    const fromCredit = Math.round((amtLyd - fromPaid.reduce((s, x) => s + x, 0)) * 100) / 100;
    if (fromCredit > 0.005) {
      const supRes = await sqliteClient.execute({ sql: "SELECT credit_lyd FROM suppliers WHERE id = ?", args: [id] });
      if (Number((supRes.rows[0] as any)?.credit_lyd ?? 0) + 0.005 < fromCredit) {
        res.status(409).json({
          error: "جزء من هذه الدفعة أصبح رصيداً دائناً واستُخدم في مشتريات لاحقة، لا يمكن إلغاؤها",
          code: "PAYMENT_CREDIT_SPENT",
        });
        return;
      }
    }

    const batchStmts: { sql: string; args: any[] }[] = [];
    if (amtLyd > 0 && vaultId) {
      batchStmts.push({
        sql: "UPDATE vaults SET balance = balance + ? WHERE id = ?",
        args: [amtLyd, vaultId],
      });
      batchStmts.push({
        sql: `INSERT INTO transactions (type, amount, currency, amount_lyd, amount_usd, exchange_rate, description, vault_id)
              VALUES ('CASH_IN', ?, 'LYD', ?, ?, ?, ?, ?)`,
        args: [amtLyd, amtLyd, amtUsd, Number(payment.exchange_rate) || (await getCurrentRate()), `استرداد دفعة مورد ملغاة رقم #${paymentId}`, vaultId],
      });
      batchStmts.push(...(await shiftMovesSql(vaultId, amtLyd, `إلغاء دفعة مورد #${paymentId}`, req.user?.userId)));
    }

    (allocRes.rows as any[]).forEach((alloc, i) => {
      const takeBack = fromPaid[i];
      if (takeBack <= 0) return;
      batchStmts.push({
        sql: `UPDATE purchases
              SET paid_lyd = MAX(0, paid_lyd - ?),
                  paid_usd = MAX(0, (paid_lyd - ?) / COALESCE(NULLIF(exchange_rate, 0), 7.0))
              WHERE id = ?`,
        args: [takeBack, takeBack, alloc.purchase_id],
      });
    });

    if (fromCredit > 0.005) {
      batchStmts.push({
        sql: "UPDATE suppliers SET credit_lyd = MAX(0, credit_lyd - ?) WHERE id = ?",
        args: [fromCredit, id],
      });
    }

    batchStmts.push({
      sql: "DELETE FROM purchase_payment_allocations WHERE payment_id = ?",
      args: [paymentId],
    });
    batchStmts.push({
      sql: "DELETE FROM supplier_payments WHERE id = ?",
      args: [paymentId],
    });

    await sqliteClient.batch(batchStmts, "write");

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "supplier_payment_cancelled",
      entityType: "supplier_payment",
      entityId: paymentId,
      description: `إلغاء دفعة مورد رقم #${paymentId} بمبلغ ${amtLyd} د.ل`,
      metadata: { supplierId: id, amountLyd: amtLyd, vaultId },
    });

    res.json({ success: true });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Cancel supplier payment error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ── Supplier Statement / Partner Ledger ── */
router.get("/suppliers/:id/statement", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [supRes, purRows, retRows, payRows] = await Promise.all([
      sqliteClient.execute({ sql: "SELECT * FROM suppliers WHERE id = ?", args: [id] }),
      sqliteClient.execute({
        // Cash handed over with the purchase is its own 'purchase_creation' row; purchases older than those rows fall back to what is paid
        sql: `SELECT p.id, p.created_at, p.total_lyd + p.returned_lyd AS gross_lyd,
                     CASE WHEN EXISTS (SELECT 1 FROM purchase_payment_allocations a WHERE a.purchase_id = p.id)
                       THEN (SELECT COALESCE(SUM(a.amount_lyd), 0) FROM purchase_payment_allocations a WHERE a.purchase_id = p.id AND a.payment_id IS NULL AND a.allocated_by = 'purchase_creation')
                       WHEN EXISTS (SELECT 1 FROM supplier_payments s WHERE s.supplier_id = p.supplier_id) THEN 0 ELSE p.paid_lyd END AS cash_lyd
              FROM purchases p WHERE p.supplier_id = ? ORDER BY p.created_at ASC, p.id ASC`,
        args: [id],
      }),
      sqliteClient.execute({
        sql: "SELECT id, created_at, purchase_id, value_lyd, credit_lyd FROM purchase_returns WHERE supplier_id = ? ORDER BY created_at ASC, id ASC",
        args: [id],
      }),
      sqliteClient.execute({
        sql: "SELECT id, created_at, amount_lyd, payment_method, description FROM supplier_payments WHERE supplier_id = ? ORDER BY created_at ASC, id ASC",
        args: [id],
      }),
    ]);
    if (!supRes.rows.length) {
      res.status(404).json({ error: "المورد غير موجود" });
      return;
    }
    const supplier = supRes.rows[0] as any;

    interface SupplierStatementLine {
      date: string;
      docType: "PURCHASE" | "RETURN" | "PAYMENT";
      docId: number;
      docNumber: string;
      description: string;
      debitLyd: number; // مدين (سداد لنا / مرتجع)
      creditLyd: number; // دائن (مشتريات علينا)
      balanceLyd: number; // رصيد المورد التراكمي
    }

    const events: { date: string; type: "PURCHASE" | "RETURN" | "PAYMENT"; row: any }[] = [];
    for (const pur of purRows.rows as any[]) events.push({ date: pur.created_at, type: "PURCHASE", row: pur });
    for (const ret of retRows.rows as any[]) events.push({ date: ret.created_at, type: "RETURN", row: ret });
    for (const pay of payRows.rows as any[]) events.push({ date: pay.created_at, type: "PAYMENT", row: pay });

    events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    let runningBalance = 0;
    let totalPurchases = 0;
    let totalPayments = 0;

    const lines: SupplierStatementLine[] = events.map((ev) => {
      let debit = 0;
      let credit = 0;
      let desc = "";
      let docNum = "";

      if (ev.type === "PURCHASE") {
        credit = Number(ev.row.gross_lyd || 0); // We owe supplier
        debit = Number(ev.row.cash_lyd || 0); // ...less what was paid on the spot
        docNum = `PUR-${ev.row.id}`;
        desc = `فاتورة مشتريات #${ev.row.id}${debit > 0 ? ` (مدفوع عند الشراء: ${debit.toFixed(2)} د.ل)` : ""}`;
        runningBalance += credit - debit;
        totalPurchases += credit;
        totalPayments += debit;
      } else if (ev.type === "RETURN") {
        debit = Number(ev.row.value_lyd || 0); // Returns reduce what we owe
        docNum = `PRET-${ev.row.id}`;
        desc = `مرتجع مشتريات عن فاتورة #${ev.row.purchase_id}`;
        runningBalance -= debit;
        totalPayments += debit;
      } else if (ev.type === "PAYMENT") {
        debit = Number(ev.row.amount_lyd || 0); // Payments reduce what we owe
        docNum = `SPAY-${ev.row.id}`;
        desc = `سداد دفعة للمورد${ev.row.description ? ` — ${ev.row.description}` : ""}`;
        runningBalance -= debit;
        totalPayments += debit;
      }

      return {
        date: safeIsoString(ev.date),
        docType: ev.type,
        docId: ev.row.id,
        docNumber: docNum,
        description: desc,
        debitLyd: Math.round(debit * 100) / 100,
        creditLyd: Math.round(credit * 100) / 100,
        balanceLyd: Math.round(runningBalance * 100) / 100,
      };
    });

    res.json({
      supplier: {
        id: supplier.id,
        name: supplier.name,
        contact: supplier.contact,
        creditLyd: Number(supplier.credit_lyd || 0),
        currentDebtLyd: Math.max(0, Math.round(runningBalance * 100) / 100),
      },
      totalPurchasesLyd: Math.round(totalPurchases * 100) / 100,
      totalPaymentsLyd: Math.round(totalPayments * 100) / 100,
      closingBalanceLyd: Math.round(runningBalance * 100) / 100,
      lines,
    });
  } catch (err) {
    req.log.error({ err }, "Supplier statement error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
