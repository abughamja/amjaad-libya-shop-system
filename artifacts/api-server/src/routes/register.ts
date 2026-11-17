import { Router } from "express";
import { db, sqliteClient } from "@workspace/db";
import { logAudit } from "../audit.js";
import {
  registerClosuresTable,
  expensesTable,
  transactionsTable,
  companySettingsTable,
} from "@workspace/db";
import { eq, desc, sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { returnsByDay, sumReturns } from "../lib/returnsLedger.js";
import { safeIsoString } from "./customers.js";
import { getCurrentRate } from "../lib/pricing.js";

const router = Router();

function normalizePaymentMethod(method?: string | null): string {
  const m = String(method || "").toUpperCase();
  if (m.includes("CARD") || m.includes("بطاقة")) return "BANK_CARD";
  if (m.includes("TRANSFER") || m.includes("حوالة") || m === "BANK") return "BANK_TRANSFER";
  if (m.includes("CHECK") || m.includes("صك")) return "CERTIFIED_CHECK";
  return "CASH";
}

router.get(
  "/register/closures",
  requireAuth,
  requirePermission("register"),
  async (req, res) => {
    try {
      const closures = await db
        .select()
        .from(registerClosuresTable)
        .orderBy(desc(registerClosuresTable.closedAt));
      res.json(
        closures.map((c) => ({ ...c, closedAt: safeIsoString(c.closedAt) })),
      );
    } catch (err) {
      req.log.error({ err }, "List register closures error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.get("/register/preview", requireAuth, requirePermission("register"), async (req, res) => {
  try {
    const dateStr =
      (req.query.date as string) || new Date().toLocaleDateString("en-CA");

    const [setting] = await db
      .select()
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));
    const usdRate = Number((setting as any)?.usd_exchange_rate || 7.0);

    const queryDate = async (sqlText: string, dStr: string) => {
      const sqliteSql = sqlText
        .replace(/\$1::date/g, '?')
        .replace(/\$1/g, '?')
        .replace(/DATE\(created_at AT TIME ZONE 'UTC'\)/g, "date(CASE WHEN typeof(created_at) = 'integer' THEN CASE WHEN created_at > 100000000000 THEN created_at / 1000 ELSE created_at END ELSE created_at END, CASE WHEN typeof(created_at) = 'integer' THEN 'unixepoch' ELSE 'localtime' END)");
      return await sqliteClient.execute({ sql: sqliteSql, args: [dStr] });
    };

    const invRows = await queryDate(
      `
      SELECT payment_method,
             COALESCE(SUM(total_lyd + returned_lyd), 0) AS total_sales,
             COALESCE(SUM(case when total_usd > 0 then total_usd + returned_usd when exchange_rate > 0 then (total_lyd + returned_lyd) / exchange_rate else (case when total_lyd > 0 then (total_lyd + returned_lyd) / ${usdRate > 0 ? usdRate : 7.0} else 0 end) end), 0) AS total_sales_usd,
             COALESCE(SUM(paid_lyd + refunded_lyd), 0) AS paid_lyd,
             COALESCE(SUM(case when paid_usd > 0 then paid_usd + refunded_usd when exchange_rate > 0 then (paid_lyd + refunded_lyd) / exchange_rate else (case when paid_lyd > 0 then (paid_lyd + refunded_lyd) / ${usdRate > 0 ? usdRate : 7.0} else 0 end) end), 0) AS paid_usd,
             COUNT(*) AS count
      FROM invoices
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date AND type != 'Proforma'
      GROUP BY payment_method
    `,
      dateStr,
    );

    const cpRows = await queryDate(
      `
      SELECT payment_method, COALESCE(SUM(amount_lyd), 0) AS amount_lyd
      FROM customer_payments
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
      GROUP BY payment_method
    `,
      dateStr,
    );

    const expensesRes = await queryDate(
      `
      SELECT COALESCE(SUM(amount_lyd), 0) AS total_expenses
      FROM expenses
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
    `,
      dateStr,
    );

    const expenseRows = await queryDate(
      `
      SELECT description, amount_lyd, category
      FROM expenses
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
      ORDER BY id ASC
    `,
      dateStr,
    );

    const txRows = await queryDate(
      `
      SELECT id, type, COALESCE(NULLIF(amount, 0), amount_lyd, 0) AS amount, currency, COALESCE(exchange_rate, 7.0) AS exchange_rate, description, created_at
      FROM transactions
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
      ORDER BY id ASC
    `,
      dateStr,
    );

    let invoiceCount = 0;
    let totalSales = 0;
    let totalSalesUsd = 0;
    let totalPaid = 0;
    let totalPaidUsd = 0;
    const methodMap: Record<string, { method: string; count: number; totalLyd: number; totalUsd: number; paidLyd: number; paidUsd: number }> = {
      CASH: { method: "CASH", count: 0, totalLyd: 0, totalUsd: 0, paidLyd: 0, paidUsd: 0 },
      BANK_TRANSFER: { method: "BANK_TRANSFER", count: 0, totalLyd: 0, totalUsd: 0, paidLyd: 0, paidUsd: 0 },
      BANK_CARD: { method: "BANK_CARD", count: 0, totalLyd: 0, totalUsd: 0, paidLyd: 0, paidUsd: 0 },
      CERTIFIED_CHECK: { method: "CERTIFIED_CHECK", count: 0, totalLyd: 0, totalUsd: 0, paidLyd: 0, paidUsd: 0 },
    };

    for (const r of invRows.rows as any[]) {
      const m = normalizePaymentMethod(r.payment_method);
      const c = Number(r.count || 0);
      const ts = Number(r.total_sales || 0);
      const tsUsd = Number(r.total_sales_usd || (usdRate > 0 ? ts / usdRate : 0));
      const pl = Number(r.paid_lyd || 0);
      const plUsd = Number(r.paid_usd || (usdRate > 0 ? pl / usdRate : 0));
      invoiceCount += c;
      totalSales += ts;
      totalSalesUsd += tsUsd;
      totalPaid += pl;
      totalPaidUsd += plUsd;
      methodMap[m].count += c;
      methodMap[m].totalLyd += ts;
      methodMap[m].totalUsd += tsUsd;
      methodMap[m].paidLyd += pl;
      methodMap[m].paidUsd += plUsd;
    }

    // Returns are taken off on the day they happen; cash refunds leave the drawer today
    const dayReturns = sumReturns(await returnsByDay(dateStr, dateStr, normalizePaymentMethod));
    totalSales -= dayReturns.valueLyd;
    totalSalesUsd -= dayReturns.valueUsd;
    totalPaid -= dayReturns.refundLyd;
    totalPaidUsd -= dayReturns.refundUsd;
    for (const [m, v] of Object.entries(dayReturns.refundByMethod)) {
      if (methodMap[m]) {
        methodMap[m].totalLyd -= v.lyd;
        methodMap[m].totalUsd -= v.usd;
        methodMap[m].paidLyd -= v.lyd;
        methodMap[m].paidUsd -= v.usd;
      }
    }

    let totalCustomerPayments = 0;
    const cpMap: Record<string, number> = { CASH: 0, BANK_TRANSFER: 0, BANK_CARD: 0, CERTIFIED_CHECK: 0 };
    for (const r of cpRows.rows as any[]) {
      const m = normalizePaymentMethod(r.payment_method);
      const amt = Number(r.amount_lyd || 0);
      totalCustomerPayments += amt;
      cpMap[m] += amt;
    }

    let totalTransactionsIn = 0;
    let totalTransactionsOut = 0;
    const txProcessed = (txRows.rows as any[]).map((r) => {
      const amt = Number(r.amount || 0);
      const curr = r.currency || "LYD";
      const rate = Number(r.exchange_rate || usdRate || 7.0);
      const amtLyd = curr === "USD" ? amt * rate : amt;
      const amtUsd = curr === "USD" ? amt : (rate > 0 ? amt / rate : 0);

      if (r.type === "IN" || r.type === "CASH_IN" || r.type === "فائض كاشير" || r.type === "INCOME") {
        totalTransactionsIn += amtLyd;
      } else if (r.type === "OUT" || r.type === "CASH_OUT" || r.type === "عجز كاشير" || r.type === "EXPENSE") {
        totalTransactionsOut += amtLyd;
      }

      return {
        id: r.id,
        type: r.type,
        amount: amt,
        currency: curr,
        exchangeRate: rate,
        amountLyd: amtLyd,
        amountUsd: amtUsd,
        description: r.description || (r.type === "IN" ? "قبض دخول" : "صرف خروج"),
        createdAt: r.created_at,
      };
    });

    const cashSales = methodMap.CASH.paidLyd + cpMap.CASH;
    const cashSalesUsd = methodMap.CASH.paidUsd + (usdRate > 0 ? cpMap.CASH / usdRate : 0);
    const bankTransfer = methodMap.BANK_TRANSFER.paidLyd + cpMap.BANK_TRANSFER;
    const bankTransferUsd = methodMap.BANK_TRANSFER.paidUsd + (usdRate > 0 ? cpMap.BANK_TRANSFER / usdRate : 0);
    const bankCard = methodMap.BANK_CARD.paidLyd + cpMap.BANK_CARD;
    const bankCardUsd = methodMap.BANK_CARD.paidUsd + (usdRate > 0 ? cpMap.BANK_CARD / usdRate : 0);
    const certifiedCheck = methodMap.CERTIFIED_CHECK.paidLyd + cpMap.CERTIFIED_CHECK;
    const certifiedCheckUsd = methodMap.CERTIFIED_CHECK.paidUsd + (usdRate > 0 ? cpMap.CERTIFIED_CHECK / usdRate : 0);

    const totalExpenses = Number(expensesRes.rows[0]?.total_expenses ?? 0);
    const netCash = cashSales - totalExpenses + totalTransactionsIn - totalTransactionsOut;

    res.json({
      date: dateStr,
      usdRate,
      invoiceCount,
      totalSales,
      totalSalesUsd,
      totalPaid,
      totalPaidUsd,
      cashSales,
      cashSalesUsd,
      bankTransfer,
      bankTransferUsd,
      bankCard,
      bankCardUsd,
      certifiedCheck,
      certifiedCheckUsd,
      totalExpenses,
      totalExpensesUsd: usdRate > 0 ? totalExpenses / usdRate : 0,
      totalTransactionsIn,
      totalTransactionsInUsd: usdRate > 0 ? totalTransactionsIn / usdRate : 0,
      totalTransactionsOut,
      totalTransactionsOutUsd: usdRate > 0 ? totalTransactionsOut / usdRate : 0,
      netCash,
      netCashUsd: usdRate > 0 ? netCash / usdRate : 0,
      returnsLyd: dayReturns.valueLyd,
      returnsCount: dayReturns.count,
      refundsLyd: dayReturns.refundLyd,
      totalCustomerPayments,
      totalCustomerPaymentsUsd: usdRate > 0 ? totalCustomerPayments / usdRate : 0,
      salesByMethod: Object.values(methodMap).map((r) => ({
        method: r.method,
        count: r.count,
        totalLyd: r.paidLyd,
        totalUsd: r.paidUsd,
      })),
      expenses: (expenseRows.rows as any[]).map((r) => ({
        description: r.description,
        amountLyd: Number(r.amount_lyd),
        amountUsd: usdRate > 0 ? Number(r.amount_lyd) / usdRate : 0,
        category: r.category,
      })),
      transactions: txProcessed,
    });
  } catch (err) {
    req.log.error({ err }, "Register preview error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post(
  "/register/closures",
  requireAuth,
  requirePermission("register"),
  async (req, res) => {
    const { date, actualCash, notes } = req.body;
    if (
      !date ||
      typeof date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
      res.status(400).json({ error: "تاريخ غير صحيح" });
      return;
    }
    if (typeof actualCash !== "number" || actualCash < 0) {
      res.status(400).json({ error: "المبلغ الفعلي غير صحيح" });
      return;
    }
    try {
      const usdRate = await getCurrentRate();
      const queryDate = async (sqlText: string, dStr: string) => {
        const sqliteSql = sqlText
          .replace(/\$1::date/g, '?')
          .replace(/\$1/g, '?')
          .replace(/DATE\(created_at AT TIME ZONE 'UTC'\)/g, "date(CASE WHEN typeof(created_at) = 'integer' THEN CASE WHEN created_at > 100000000000 THEN created_at / 1000 ELSE created_at END ELSE created_at END, CASE WHEN typeof(created_at) = 'integer' THEN 'unixepoch' ELSE 'localtime' END)");
        return await sqliteClient.execute({ sql: sqliteSql, args: [dStr] });
      };

      const totalsRes = await queryDate(
        `
      SELECT payment_method, COALESCE(SUM(total_lyd + returned_lyd), 0) AS total_sales, COALESCE(SUM(paid_lyd + refunded_lyd), 0) AS paid_lyd
      FROM invoices
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date AND type != 'Proforma'
      GROUP BY payment_method
    `,
        date,
      );

      const custPayRes = await queryDate(
        `
      SELECT payment_method, COALESCE(SUM(amount_lyd), 0) AS amount_lyd
      FROM customer_payments
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
      GROUP BY payment_method
    `,
        date,
      );

      const expRes = await queryDate(
        `
      SELECT COALESCE(SUM(amount_lyd), 0) AS total_expenses
      FROM expenses
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
    `,
        date,
      );

      const txRes = await queryDate(
        `
      SELECT type, COALESCE(NULLIF(amount, 0), amount_lyd, 0) AS amount
      FROM transactions
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date AND (currency = 'LYD' OR currency IS NULL)
    `,
        date,
      );

      let totalSales = 0;
      let cashSalesFromInv = 0;
      for (const r of totalsRes.rows as any[]) {
        totalSales += Number(r.total_sales || 0);
        if (normalizePaymentMethod(r.payment_method) === "CASH") {
          cashSalesFromInv += Number(r.paid_lyd || 0);
        }
      }

      // Returns are taken off on the day they happen; cash refunds leave the drawer today
      const dayReturns = sumReturns(await returnsByDay(date, date, normalizePaymentMethod));
      totalSales -= dayReturns.valueLyd;
      cashSalesFromInv -= dayReturns.refundByMethod.CASH?.lyd ?? 0;

      let cashFromCustPay = 0;
      for (const r of custPayRes.rows as any[]) {
        if (normalizePaymentMethod(r.payment_method) === "CASH") {
          cashFromCustPay += Number(r.amount_lyd || 0);
        }
      }

      let totalTransactionsIn = 0;
      let totalTransactionsOut = 0;
      for (const r of txRes.rows as any[]) {
        const amt = Number(r.amount || 0);
        if (r.type === "IN" || r.type === "CASH_IN" || r.type === "فائض كاشير" || r.type === "INCOME") {
          totalTransactionsIn += amt;
        } else if (r.type === "OUT" || r.type === "CASH_OUT" || r.type === "عجز كاشير" || r.type === "EXPENSE") {
          totalTransactionsOut += amt;
        }
      }

      const cashSales = cashSalesFromInv + cashFromCustPay;
      const totalExpenses = Number((expRes.rows[0] as any)?.total_expenses ?? 0);
      const netCash = cashSales - totalExpenses + totalTransactionsIn - totalTransactionsOut;
      const difference = actualCash - netCash;
      const closureNotes = notes || `تسوية يوم ${date}`;

      const absDiff = Math.abs(difference);
      const diffUsd = usdRate > 0 ? Math.round((absDiff / usdRate) * 100) / 100 : 0;
      const batchStmts: any[] = [];

      if (difference < -0.005) {
        // عجز: المبلغ الفعلي أقل من المتوقع → مصروف
        batchStmts.push(
          db
            .insert(expensesTable)
            .values({
              description: `عجز كاشير - ${closureNotes}`,
              amountLyd: absDiff,
              amountUsd: diffUsd,
              exchangeRate: usdRate,
              category: "عجز كاشير",
              createdAt: new Date().toISOString(),
            })
            .returning(),
        );
      } else if (difference > 0.005) {
        // فائض: المبلغ الفعلي أكبر من المتوقع → معاملة إيرادية
        batchStmts.push(
          db
            .insert(transactionsTable)
            .values({
              type: "فائض كاشير",
              amount: difference,
              currency: "LYD",
              amountLyd: difference,
              amountUsd: diffUsd,
              exchangeRate: usdRate,
              description: `فائض كاشير - ${closureNotes}`,
              createdAt: new Date().toISOString(),
            })
            .returning(),
        );
      }

      const shiftName = String(req.body.shiftName || req.body.shift_name || "كامل اليوم");
      const cashierName = String(req.body.cashierName || req.body.cashier_name || req.user?.username || "admin");
      const denominations = typeof req.body.denominations === "string" ? req.body.denominations : JSON.stringify(req.body.denominations || {});
      const cardTotal = Number(req.body.cardTotal ?? req.body.card_total ?? 0);
      const transferTotal = Number(req.body.transferTotal ?? req.body.transfer_total ?? 0);
      const checkTotal = Number(req.body.checkTotal ?? req.body.check_total ?? 0);

      batchStmts.push(
        db
          .insert(registerClosuresTable)
          .values({
            totalSales,
            totalExpenses,
            netCash,
            actualCash,
            difference,
            notes: closureNotes,
            linkedExpenseId: difference < -0.005 ? (sql`(SELECT MAX(id) FROM expenses)` as unknown as number) : null,
            linkedTransactionId: difference > 0.005 ? (sql`(SELECT MAX(id) FROM transactions)` as unknown as number) : null,
            shiftName,
            cashierName,
            denominations,
            cardTotal,
            transferTotal,
            checkTotal,
            closedAt: new Date().toISOString(),
          })
          .returning(),
      );

      const batchResults = await db.batch(batchStmts as any);
      const closure = (batchResults[batchResults.length - 1] as any)[0];

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "نظام",
        action: "register_closed",
        entityType: "register_closure",
        entityId: closure.id,
        description: `قفل الخزينة ليوم ${date} — المبيعات: ${totalSales.toLocaleString("ar-LY")} د.ل — النقدي الفعلي: ${actualCash.toLocaleString("ar-LY")} د.ل — الفرق: ${difference >= 0 ? "+" : ""}${difference.toLocaleString("ar-LY")} د.ل`,
        metadata: {
          date,
          totalSales,
          totalExpenses,
          netCash,
          actualCash,
          difference,
        },
      });
      res
        .status(201)
        .json({ ...closure, closedAt: safeIsoString(closure.closedAt) });
    } catch (err) {
      req.log.error({ err }, "Create register closure error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.delete(
  "/register/closures/:id",
  requireAuth,
  requirePermission("register"),
  async (req, res) => {
    const id = parseInt(req.params.id as string);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    try {
      const [closure] = await db
        .select()
        .from(registerClosuresTable)
        .where(eq(registerClosuresTable.id, id));
      if (!closure) {
        res.status(404).json({ error: "Not found" });
        return;
      }

      // حذف السجلات المرتبطة في المالية في دفعة ذرية واحدة
      const delOps: any[] = [];
      if (closure.linkedExpenseId) {
        delOps.push(db.delete(expensesTable).where(eq(expensesTable.id, closure.linkedExpenseId)));
      }
      if (closure.linkedTransactionId) {
        delOps.push(db.delete(transactionsTable).where(eq(transactionsTable.id, closure.linkedTransactionId)));
      }
      delOps.push(db.delete(registerClosuresTable).where(eq(registerClosuresTable.id, id)));

      await db.batch(delOps as any);
      res.json({ success: true });
    } catch (err) {
      req.log.error({ err }, "Delete register closure error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

export default router;
