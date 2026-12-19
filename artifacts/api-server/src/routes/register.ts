import { Router } from "express";
import { db, sqliteClient } from "@workspace/db";
import { logAudit } from "../audit.js";
import {
  registerClosuresTable,
  expensesTable,
  transactionsTable,
  companySettingsTable,
  posSessionsTable,
  posCashMovesTable,
  invoicePaymentsTable,
  vaultsTable,
  invoicesTable,
} from "@workspace/db";
import { eq, desc, and, sql } from "drizzle-orm";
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

/**
 * Computes live real-time metrics for a POS session
 * Implements certified formula: expected_cash = opening_float + cash_sales - cash_refunds + cash_in - cash_out
 */
export async function getSessionLiveMetrics(sessionId: number) {
  const [session] = await db
    .select()
    .from(posSessionsTable)
    .where(eq(posSessionsTable.id, sessionId));
  if (!session) return null;

  if (session.status === "closed") {
    return {
      session,
      openingFloatLyd: session.openingFloatLyd,
      cashSalesLyd: session.cashSalesLyd,
      cashRefundsLyd: session.cashRefundsLyd,
      cashInLyd: session.cashInLyd,
      cashOutLyd: session.cashOutLyd,
      expectedCashLyd: session.expectedCashLyd,
      countedCashLyd: session.countedCashLyd,
      differenceLyd: session.differenceLyd,
      cardSalesLyd: 0,
      transferSalesLyd: 0,
      checkSalesLyd: 0,
      invoiceCount: 0,
    };
  }

  // 1. Sales by tender from invoice_payments
  const payRes = await sqliteClient.execute({
    sql: `
      SELECT ip.payment_method, COALESCE(SUM(ip.amount_lyd), 0) AS total_amount
      FROM invoice_payments ip
      JOIN invoices i ON i.id = ip.invoice_id
      WHERE i.session_id = ? AND i.type != 'Proforma'
      GROUP BY ip.payment_method
    `,
    args: [sessionId],
  });

  let cashSalesLyd = 0;
  let cardSalesLyd = 0;
  let transferSalesLyd = 0;
  let checkSalesLyd = 0;

  if (payRes.rows.length > 0) {
    for (const r of payRes.rows as any[]) {
      const pm = normalizePaymentMethod(r.payment_method);
      const amt = Number(r.total_amount || 0);
      if (pm === "CASH") cashSalesLyd += amt;
      else if (pm === "BANK_CARD") cardSalesLyd += amt;
      else if (pm === "BANK_TRANSFER") transferSalesLyd += amt;
      else if (pm === "CERTIFIED_CHECK") checkSalesLyd += amt;
    }
  } else {
    // Fallback: invoices table directly
    const invRes = await sqliteClient.execute({
      sql: `
        SELECT payment_method, COALESCE(SUM(paid_lyd), 0) AS total_paid
        FROM invoices
        WHERE session_id = ? AND type != 'Proforma'
        GROUP BY payment_method
      `,
      args: [sessionId],
    });
    for (const r of invRes.rows as any[]) {
      const pm = normalizePaymentMethod(r.payment_method);
      const amt = Number(r.total_paid || 0);
      if (pm === "CASH") cashSalesLyd += amt;
      else if (pm === "BANK_CARD") cardSalesLyd += amt;
      else if (pm === "BANK_TRANSFER") transferSalesLyd += amt;
      else if (pm === "CERTIFIED_CHECK") checkSalesLyd += amt;
    }
  }

  // 2. Cash refunds on invoices in this session
  const refRes = await sqliteClient.execute({
    sql: `
      SELECT COALESCE(SUM(ir.refund_lyd), 0) AS total_refund
      FROM invoice_returns ir
      JOIN invoices i ON i.id = ir.invoice_id
      WHERE i.session_id = ?
    `,
    args: [sessionId],
  });
  const cashRefundsLyd = Number((refRes.rows[0] as any)?.total_refund || 0);

  // 3. Cash in / Cash out moves
  const movesRes = await sqliteClient.execute({
    sql: `
      SELECT type, COALESCE(SUM(amount_lyd), 0) AS total_amount
      FROM pos_cash_moves
      WHERE session_id = ?
      GROUP BY type
    `,
    args: [sessionId],
  });
  let cashInLyd = 0;
  let cashOutLyd = 0;
  for (const r of movesRes.rows as any[]) {
    const t = String(r.type || "").toUpperCase();
    const amt = Number(r.total_amount || 0);
    if (t === "IN" || t === "CASH_IN") cashInLyd += amt;
    else if (t === "OUT" || t === "CASH_OUT") cashOutLyd += amt;
  }

  // 4. Invoices count
  const countRes = await sqliteClient.execute({
    sql: `SELECT COUNT(*) AS cnt FROM invoices WHERE session_id = ? AND type != 'Proforma'`,
    args: [sessionId],
  });
  const invoiceCount = Number((countRes.rows[0] as any)?.cnt || 0);

  const openingFloatLyd = Number(session.openingFloatLyd || 0);
  const expectedCashLyd = Math.round((openingFloatLyd + cashSalesLyd - cashRefundsLyd + cashInLyd - cashOutLyd) * 100) / 100;

  return {
    session,
    openingFloatLyd,
    cashSalesLyd,
    cashRefundsLyd,
    cashInLyd,
    cashOutLyd,
    expectedCashLyd,
    cardSalesLyd,
    transferSalesLyd,
    checkSalesLyd,
    invoiceCount,
  };
}

/** Get the currently active open POS session with live metrics */
router.get("/register/active-session", requireAuth, async (req, res) => {
  try {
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

    if (!session) {
      res.json({ session: null });
      return;
    }

    const liveMetrics = await getSessionLiveMetrics(session.id);
    res.json({
      session: {
        ...session,
        openedAt: safeIsoString(session.openedAt),
        closedAt: session.closedAt ? safeIsoString(session.closedAt) : null,
      },
      liveMetrics,
    });
  } catch (err) {
    req.log.error({ err }, "Get active POS session error");
    res.status(500).json({ error: "Server error" });
  }
});

/** Open a new POS shift session (Opening Float Modal) */
// Shift routes move drawer cash, so they need the cashier (sales) or till (register) permission;
// a storekeeper signed in on the shop PC must not open, drain or close the drawer.
router.post("/register/sessions/open", requireAuth, requirePermission("sales", "register"), async (req, res) => {
  const floatRaw = Number(req.body?.openingFloatLyd || 0);
  if (!Number.isFinite(floatRaw)) {
    res.status(400).json({ error: "العهدة الافتتاحية غير صالحة" });
    return;
  }
  try {
    const cashierUserId = req.user?.userId || 1;
    const cashierName = req.user?.username || "admin";

    // Check if cashier already has an open session
    const existing = await db
      .select()
      .from(posSessionsTable)
      .where(
        and(
          eq(posSessionsTable.status, "opened"),
          eq(posSessionsTable.cashierUserId, cashierUserId),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      res.status(400).json({
        error: "يوجد وردية مفتوحة بالفعل لهذا الكاشير",
        session: existing[0],
      });
      return;
    }

    const openingFloatLyd = Math.max(0, floatRaw);
    let vaultId = req.body.vaultId ? Number(req.body.vaultId) : 0;
    if (vaultId) {
      const [vault] = await db.select({ id: vaultsTable.id }).from(vaultsTable).where(eq(vaultsTable.id, vaultId));
      if (!vault) {
        res.status(404).json({ error: "الخزينة المختارة غير موجودة" });
        return;
      }
    } else {
      // Find cash till vault or default vault
      const tills = await db
        .select()
        .from(vaultsTable)
        .where(eq(vaultsTable.type, "CASH_TILL"))
        .limit(1);
      if (tills.length > 0) {
        vaultId = tills[0].id;
      } else {
        const defaults = await db
          .select()
          .from(vaultsTable)
          .where(eq(vaultsTable.isDefault, 1))
          .limit(1);
        vaultId = defaults.length > 0 ? defaults[0].id : 1;
      }
    }

    // Generate unique resilient session number POS-YYYYMMDD-HHMMSS-XXX
    const now = new Date();
    const datePart = now.toISOString().slice(0, 10).replace(/-/g, "");
    const timePart = now.toISOString().slice(11, 19).replace(/:/g, "");
    const randomHex = Math.floor(Math.random() * 0xfff).toString(16).toUpperCase().padStart(3, "0");
    const sessionNumber = `POS-${datePart}-${timePart}-${randomHex}`;

    const [inserted] = await db
      .insert(posSessionsTable)
      .values({
        sessionNumber,
        cashierUserId,
        cashierName,
        vaultId,
        status: "opened",
        openingFloatLyd,
        openedAt: new Date().toISOString(),
      })
      .returning();

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "pos_session_opened",
      entityType: "pos_session",
      entityId: inserted.id,
      description: `افتتاح وردية نقطة البيع ${inserted.sessionNumber} — العهدة الافتتاحية: ${openingFloatLyd.toLocaleString("ar-LY")} د.ل`,
      metadata: { sessionNumber, openingFloatLyd, vaultId },
    });

    res.status(201).json({
      success: true,
      session: {
        ...inserted,
        openedAt: safeIsoString(inserted.openedAt),
      },
    });
  } catch (err) {
    req.log.error({ err }, "Open POS session error");
    res.status(500).json({ error: "Server error" });
  }
});

/** Record Cash In or Cash Out during an active session */
router.post("/register/sessions/:id/cash-move", requireAuth, requirePermission("sales", "register"), async (req, res) => {
  const sessionId = parseInt(req.params.id as string);
  if (isNaN(sessionId)) {
    res.status(400).json({ error: "معرف الوردية غير صالح" });
    return;
  }
  const { type, amountLyd, reason } = req.body;
  if (!type || (type !== "IN" && type !== "OUT")) {
    res.status(400).json({ error: "نوع الحركة غير صالح (IN أو OUT)" });
    return;
  }
  const amt = Number(amountLyd);
  if (!Number.isFinite(amt) || amt <= 0) {
    res.status(400).json({ error: "المبلغ يجب أن يكون أكبر من صفر" });
    return;
  }
  if (!reason || typeof reason !== "string" || !reason.trim()) {
    res.status(400).json({ error: "سبب الحركة مطلوب" });
    return;
  }

  try {
    const [session] = await db
      .select()
      .from(posSessionsTable)
      .where(eq(posSessionsTable.id, sessionId));
    if (!session) {
      res.status(404).json({ error: "الوردية غير موجودة" });
      return;
    }
    if (session.status !== "opened") {
      res.status(400).json({ error: "لا يمكن تسجيل حركة نقدية على وردية مغلقة" });
      return;
    }

    const usdRate = await getCurrentRate();
    const isCashIn = type === "IN";
    const desc = `${isCashIn ? "إيداع نقدي في الوردية" : "سحب نقدي من الوردية"} (${session.sessionNumber}): ${reason.trim()}`;

    // Atomic batch write (Rule 1, Rule 14): pos_cash_moves + transactions + vaults.balance + pos_sessions
    await db.batch([
      db.insert(posCashMovesTable).values({
        sessionId,
        type,
        amountLyd: amt,
        reason: reason.trim(),
        userId: req.user?.userId ?? null,
        createdAt: new Date().toISOString(),
      }),
      db.insert(transactionsTable).values({
        type: isCashIn ? "CASH_IN" : "CASH_OUT",
        amount: amt,
        currency: "LYD",
        amountLyd: amt,
        amountUsd: usdRate > 0 ? amt / usdRate : 0,
        exchangeRate: usdRate,
        description: desc,
        createdAt: new Date().toISOString(),
      }),
      db
        .update(vaultsTable)
        .set({
          balance: isCashIn
            ? sql`${vaultsTable.balance} + ${amt}`
            : sql`${vaultsTable.balance} - ${amt}`,
        })
        .where(eq(vaultsTable.id, session.vaultId)),
      db
        .update(posSessionsTable)
        .set({
          cashInLyd: isCashIn ? sql`${posSessionsTable.cashInLyd} + ${amt}` : posSessionsTable.cashInLyd,
          cashOutLyd: !isCashIn ? sql`${posSessionsTable.cashOutLyd} + ${amt}` : posSessionsTable.cashOutLyd,
        })
        .where(eq(posSessionsTable.id, sessionId)),
    ] as any);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: isCashIn ? "pos_cash_in" : "pos_cash_out",
      entityType: "pos_session",
      entityId: sessionId,
      description: desc,
      metadata: { sessionId, type, amountLyd: amt, reason: reason.trim() },
    });

    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "POS cash move error");
    res.status(500).json({ error: "Server error" });
  }
});

/** Close an active POS session with Denominations and Variance Calculation */
router.post("/register/sessions/:id/close", requireAuth, requirePermission("sales", "register"), async (req, res) => {
  const sessionId = parseInt(req.params.id as string);
  if (isNaN(sessionId)) {
    res.status(400).json({ error: "معرف الوردية غير صالح" });
    return;
  }
  const countedCashLyd = Number(req.body.countedCashLyd);
  if (!Number.isFinite(countedCashLyd) || countedCashLyd < 0) {
    res.status(400).json({ error: "المبلغ المحسوب غير صحيح" });
    return;
  }

  try {
    const [session] = await db
      .select()
      .from(posSessionsTable)
      .where(eq(posSessionsTable.id, sessionId));
    if (!session) {
      res.status(404).json({ error: "الوردية غير موجودة" });
      return;
    }
    if (session.status !== "opened") {
      res.status(400).json({ error: "الوردية مغلقة بالفعل" });
      return;
    }

    const liveMetrics = await getSessionLiveMetrics(sessionId);
    if (!liveMetrics) {
      res.status(500).json({ error: "تعذر احتساب بيانات الوردية" });
      return;
    }

    const expectedCashLyd = liveMetrics.expectedCashLyd;
    const differenceLyd = Math.round((countedCashLyd - expectedCashLyd) * 100) / 100;
    const denominationsJson =
      typeof req.body.denominations === "string"
        ? req.body.denominations
        : JSON.stringify(req.body.denominations || {});
    const closingNotes = String(req.body.closingNotes || "").trim();

    const usdRate = await getCurrentRate();
    const absDiff = Math.abs(differenceLyd);
    const diffUsd = usdRate > 0 ? Math.round((absDiff / usdRate) * 100) / 100 : 0;

    const batchStmts: any[] = [];

    // Variance accounting
    if (differenceLyd < -0.005) {
      // Shortage / عجز
      batchStmts.push(
        db.insert(expensesTable).values({
          description: `عجز كاشير - وردية ${session.sessionNumber}${closingNotes ? ` (${closingNotes})` : ""}`,
          amountLyd: absDiff,
          amountUsd: diffUsd,
          exchangeRate: usdRate,
          category: "عجز كاشير",
          createdAt: new Date().toISOString(),
        }),
      );
    } else if (differenceLyd > 0.005) {
      // Surplus / فائض
      batchStmts.push(
        db.insert(transactionsTable).values({
          type: "فائض كاشير",
          amount: differenceLyd,
          currency: "LYD",
          amountLyd: differenceLyd,
          amountUsd: diffUsd,
          exchangeRate: usdRate,
          description: `فائض كاشير - وردية ${session.sessionNumber}${closingNotes ? ` (${closingNotes})` : ""}`,
          createdAt: new Date().toISOString(),
        }),
      );
    }

    // Update pos_sessions status to closed
    batchStmts.push(
      db
        .update(posSessionsTable)
        .set({
          status: "closed",
          closedAt: new Date().toISOString(),
          cashSalesLyd: liveMetrics.cashSalesLyd,
          cashRefundsLyd: liveMetrics.cashRefundsLyd,
          cashInLyd: liveMetrics.cashInLyd,
          cashOutLyd: liveMetrics.cashOutLyd,
          expectedCashLyd,
          countedCashLyd,
          differenceLyd,
          denominationsJson,
          closingNotes,
        })
        .where(eq(posSessionsTable.id, sessionId)),
    );

    // Also record register_closures for historical continuity
    const totalSales = liveMetrics.cashSalesLyd + liveMetrics.cardSalesLyd + liveMetrics.transferSalesLyd + liveMetrics.checkSalesLyd;
    batchStmts.push(
      db.insert(registerClosuresTable).values({
        totalSales,
        totalExpenses: 0,
        netCash: expectedCashLyd - session.openingFloatLyd,
        actualCash: countedCashLyd,
        difference: differenceLyd,
        notes: `إغلاق وردية ${session.sessionNumber}${closingNotes ? ` — ${closingNotes}` : ""}`,
        linkedExpenseId: differenceLyd < -0.005 ? (sql`(SELECT MAX(id) FROM expenses)` as unknown as number) : null,
        linkedTransactionId: differenceLyd > 0.005 ? (sql`(SELECT MAX(id) FROM transactions)` as unknown as number) : null,
        shiftName: session.sessionNumber,
        cashierName: session.cashierName,
        denominations: denominationsJson,
        cardTotal: liveMetrics.cardSalesLyd,
        transferTotal: liveMetrics.transferSalesLyd,
        checkTotal: liveMetrics.checkSalesLyd,
        closedAt: new Date().toISOString(),
      }),
    );

    await db.batch(batchStmts as any);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "pos_session_closed",
      entityType: "pos_session",
      entityId: sessionId,
      description: `إغلاق وردية نقطة البيع ${session.sessionNumber} — المتوقع: ${expectedCashLyd.toLocaleString("ar-LY")} د.ل — الفعلي: ${countedCashLyd.toLocaleString("ar-LY")} د.ل — الفارق: ${differenceLyd >= 0 ? "+" : ""}${differenceLyd.toLocaleString("ar-LY")} د.ل`,
      metadata: {
        sessionNumber: session.sessionNumber,
        expectedCashLyd,
        countedCashLyd,
        differenceLyd,
        denominationsJson,
        closingNotes,
      },
    });

    res.json({
      success: true,
      session: {
        ...session,
        status: "closed",
        closedAt: new Date().toISOString(),
        expectedCashLyd,
        countedCashLyd,
        differenceLyd,
      },
    });
  } catch (err) {
    req.log.error({ err }, "Close POS session error");
    res.status(500).json({ error: "Server error" });
  }
});

/** List all POS sessions */
router.get("/register/sessions", requireAuth, async (req, res) => {
  try {
    const sessions = await db
      .select()
      .from(posSessionsTable)
      .orderBy(desc(posSessionsTable.id))
      .limit(100);

    res.json(
      sessions.map((s) => ({
        ...s,
        openedAt: safeIsoString(s.openedAt),
        closedAt: s.closedAt ? safeIsoString(s.closedAt) : null,
      })),
    );
  } catch (err) {
    req.log.error({ err }, "List POS sessions error");
    res.status(500).json({ error: "Server error" });
  }
});

/** Get single POS session details with moves */
router.get("/register/sessions/:id", requireAuth, async (req, res) => {
  const sessionId = parseInt(req.params.id as string);
  if (isNaN(sessionId)) {
    res.status(400).json({ error: "معرف غير صالح" });
    return;
  }
  try {
    const [session] = await db
      .select()
      .from(posSessionsTable)
      .where(eq(posSessionsTable.id, sessionId));
    if (!session) {
      res.status(404).json({ error: "الوردية غير موجودة" });
      return;
    }

    const moves = await db
      .select()
      .from(posCashMovesTable)
      .where(eq(posCashMovesTable.sessionId, sessionId))
      .orderBy(desc(posCashMovesTable.id));

    const metrics = await getSessionLiveMetrics(sessionId);

    res.json({
      session: {
        ...session,
        openedAt: safeIsoString(session.openedAt),
        closedAt: session.closedAt ? safeIsoString(session.closedAt) : null,
      },
      moves: moves.map((m) => ({
        ...m,
        createdAt: safeIsoString(m.createdAt),
      })),
      metrics,
    });
  } catch (err) {
    req.log.error({ err }, "Get POS session details error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
