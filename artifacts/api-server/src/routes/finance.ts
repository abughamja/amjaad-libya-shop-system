import { tenders, independentCash } from "../lib/tenders.js";
import { Router } from "express";
import { db, sqliteClient, rateAtSql } from "@workspace/db";
import {
  vaultsTable,
  customersTable,
  expensesTable,
  transactionsTable,
  registerClosuresTable,
  invoicesTable,
  customerPaymentsTable,
  companySettingsTable,
  productsTable,
  budgetsTable,
} from "@workspace/db";
import { eq, sql, desc, ne, and } from "drizzle-orm";
import { requireAuth, requireCostAccess, requirePermission } from "../middlewares/auth.js";
import {
  CreateExpenseBody,
  CreateTransactionBody,
  CreateRegisterClosureBody,
} from "@workspace/api-zod";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { settlementsByInvoice } from "../lib/settlements.js";
import { getCurrentRate, round2, MAX_AMOUNT } from "../lib/pricing.js";

const router = Router();

const query = async (sqlText: string, params: any[] = []) => {
  let sqliteSql = sqlText
    .replace(/EXTRACT\(YEAR FROM ([^ ]+)(?: AT TIME ZONE 'UTC')?\)/ig, "cast(strftime('%Y', CASE WHEN typeof($1) = 'integer' THEN CASE WHEN $1 > 100000000000 THEN datetime($1 / 1000, 'unixepoch') ELSE datetime($1, 'unixepoch') END ELSE datetime($1) END) as integer)")
    .replace(/EXTRACT\(MONTH FROM ([^ ]+)(?: AT TIME ZONE 'UTC')?\)/ig, "cast(strftime('%m', CASE WHEN typeof($1) = 'integer' THEN CASE WHEN $1 > 100000000000 THEN datetime($1 / 1000, 'unixepoch') ELSE datetime($1, 'unixepoch') END ELSE datetime($1) END) as integer)")
    .replace(/DATE\(([^ ]+) AT TIME ZONE 'UTC'\)/g, "date(CASE WHEN typeof($1) = 'integer' THEN CASE WHEN $1 > 100000000000 THEN $1 / 1000 ELSE $1 END ELSE $1 END, CASE WHEN typeof($1) = 'integer' THEN 'unixepoch' ELSE 'localtime' END)")
    .replace(/GREATEST\(/g, 'MAX(')
    .replace(/::date/gi, '')
    .replace(/::int/gi, '')
    .replace(/::text/gi, '');

  const expandedArgs: any[] = [];
  sqliteSql = sqliteSql.replace(/\$([0-9]+)/gi, (_, idx) => {
    const i = Number(idx) - 1;
    expandedArgs.push(params[i] !== undefined ? params[i] : null);
    return "?";
  });

  const finalArgs = expandedArgs.length > 0 ? expandedArgs : params;
  return await sqliteClient.execute({ sql: sqliteSql, args: finalArgs });
};

import { safeIsoString } from "./customers.js";
import { returnsByDay, sumReturns, returnedItemsByProduct } from "../lib/returnsLedger.js";
import { localDate, today } from "../lib/sqlDates.js";
import { shiftMoves, shiftMovesSql } from "../lib/vaults.js";
import { cashExpense, customerDebtsUsd, drawerDay, supplierDebtsUsd } from "../lib/moneySums.js";

function normalizePaymentMethod(method?: string | null): string {
  const m = String(method || "").toUpperCase();
  if (m.includes("CARD") || m.includes("بطاقة")) return "BANK_CARD";
  if (m.includes("TRANSFER") || m.includes("حوالة") || m === "BANK") return "BANK_TRANSFER";
  if (m.includes("CHECK") || m.includes("صك")) return "CERTIFIED_CHECK";
  return "CASH";
}

function formatExpense(e: any) {
  if (!e) return e;
  const amt = Number(e.amountLyd ?? e.amount_lyd ?? e.amount ?? 0);
  const rate = Number(e.exchangeRate ?? e.exchange_rate ?? 7.0);
  const amtUsd = Number(e.amountUsd ?? e.amount_usd ?? (rate > 0 ? amt / rate : 0));
  return {
    ...e,
    amount: amt,
    amount_lyd: amt,
    amountLyd: amt,
    amountUsd: amtUsd,
    amount_usd: amtUsd,
    exchangeRate: rate,
    exchange_rate: rate,
    createdAt: safeIsoString(e.createdAt),
  };
}

router.get("/finance/expenses", requireAuth, async (req, res) => {
  try {
    const expenses = await db
      .select()
      .from(expensesTable)
      .orderBy(desc(expensesTable.createdAt));
    res.json(expenses.map(formatExpense));
  } catch (err) {
    req.log.error({ err }, "List expenses error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/finance/expenses", requireAuth, requirePermission("finance", "register", "can_add_expense"), async (req, res) => {
  try {
    const description = String(req.body.description || req.body.title || req.body.name || "").trim();
    if (!description) {
      res.status(400).json({ error: "وصف المصروف مطلوب" });
      return;
    }
    const amt = Number(req.body.amountLyd ?? req.body.amount ?? req.body.amount_lyd ?? req.body.cost ?? 0);
    // An expense is money leaving a vault: a negative, zero or non-numeric amount would corrupt the balance
    if (!Number.isFinite(amt) || amt <= 0 || amt > MAX_AMOUNT) {
      res.status(400).json({ error: "قيمة المصروف غير صحيحة", code: "INVALID_AMOUNT" });
      return;
    }
    const cat = String(req.body.category || req.body.categoryName || "عام");
    const currentRate = (req.body.exchangeRate && Number(req.body.exchangeRate) > 0)
      ? Number(req.body.exchangeRate)
      : await getCurrentRate();
    const amountUsd = (req.body.amountUsd !== undefined && Number(req.body.amountUsd) > 0)
      ? Number(req.body.amountUsd)
      : (currentRate > 0 ? round2(amt / currentRate) : 0);

    let chosenVaultId: number | null = req.body.vaultId ? Number(req.body.vaultId) : null;
    if (chosenVaultId) {
      const vRes = Number.isInteger(chosenVaultId)
        ? await sqliteClient.execute({ sql: "SELECT id FROM vaults WHERE id = ?", args: [chosenVaultId] })
        : { rows: [] };
      if (!vRes.rows.length) {
        res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
        return;
      }
    }
    if (!chosenVaultId) {
      const defRes = await sqliteClient.execute("SELECT id FROM vaults WHERE is_default = 1 LIMIT 1");
      chosenVaultId = defRes.rows.length ? Number((defRes.rows[0] as any).id) : 1;
    }

    const batchStmts: { sql: string; args: any[] }[] = [
      {
        sql: `INSERT INTO expenses (description, amount_lyd, amount_usd, exchange_rate, category, vault_id, created_at)
              VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
        args: [description, amt, amountUsd, currentRate, cat, chosenVaultId],
      },
    ];

    if (amt > 0 && chosenVaultId) {
      batchStmts.push({
        sql: "UPDATE vaults SET balance = balance - ? WHERE id = ?",
        args: [amt, chosenVaultId],
      });
      batchStmts.push(...(await shiftMovesSql(chosenVaultId, -amt, `مصروف: ${description}`, req.user?.userId)));
      batchStmts.push({
        sql: `INSERT INTO transactions (type, amount, currency, amount_lyd, amount_usd, exchange_rate, description, source_kind)
              VALUES ('CASH_OUT', ?, 'LYD', ?, ?, ?, ?, 'document')`,
        args: [amt, amt, amountUsd, currentRate, `مصروف: ${description} (تصنيف: ${cat})`],
      });
    }

    await sqliteClient.batch(batchStmts, "write");
    const expRes = await sqliteClient.execute("SELECT * FROM expenses WHERE id = (SELECT MAX(id) FROM expenses)");
    const expense = expRes.rows[0] as any;

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "expense_created",
      entityType: "expense",
      entityId: expense.id,
      description: `مصروف جديد: "${expense.description}" — ${Number(expense.amount_lyd).toLocaleString("ar-LY")} د.ل — تصنيف: ${expense.category}`,
      metadata: { amountLyd: expense.amount_lyd, category: expense.category, vaultId: chosenVaultId },
    });
    res
      .status(201)
      .json(formatExpense(expense));
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create expense error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete(
  "/finance/expenses/:id",
  requireAuth,
  requirePermission("finance"),
  async (req, res) => {
    const id = parseInt(req.params.id as string);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    try {
      const expRes = await sqliteClient.execute({ sql: "SELECT * FROM expenses WHERE id = ?", args: [id] });
      if (!expRes.rows.length) {
        res.status(404).json({ error: "المصروف غير موجود" });
        return;
      }
      const exp = expRes.rows[0] as any;

      // Guard against deleting salary expenses directly
      const linkedSalary = await sqliteClient.execute({ sql: "SELECT id FROM salary_payments WHERE linked_expense_id = ?", args: [id] });
      if (linkedSalary.rows.length > 0 || exp.category === "رواتب") {
        res.status(400).json({ error: "لا يمكن حذف مصروف الراتب مباشرة، يرجى إلغاء صرف الراتب من شاشة المرتبات" });
        return;
      }

      // A scrap's loss expense belongs to its write-off record (the stock stays written off), so it
      // is not deleted on its own. Older scraps may point at an unrelated expense (they linked the
      // previous expense row); that link is cleared so the expense can still be deleted.
      const linkedScrap = await sqliteClient.execute({ sql: "SELECT id FROM stock_scraps WHERE expense_id = ?", args: [id] });
      if (linkedScrap.rows.length > 0 && exp.category === "خسائر وتوالف") {
        res.status(409).json({ error: "لا يمكن حذف خسارة الإتلاف مباشرة، فهي مرتبطة بسجل إتلاف المخزون", code: "EXPENSE_LINKED_TO_SCRAP" });
        return;
      }

      const expAmt = Number(exp.amount_lyd || 0);
      // Only an expense that was paid from a vault gives money back; one without a vault
      // (scrap losses, older records) never took any out
      const expVaultId = exp.vault_id ? Number(exp.vault_id) : null;
      const rate = Number(exp.exchange_rate || 7.0);
      const expAmtUsd = rate > 0 ? round2(expAmt / rate) : 0;

      const batchStmts: { sql: string; args: any[] }[] = [
        { sql: "UPDATE stock_scraps SET expense_id = NULL WHERE expense_id = ?", args: [id] },
        { sql: "DELETE FROM expenses WHERE id = ?", args: [id] },
      ];

      if (expAmt > 0 && expVaultId) {
        batchStmts.push({
          sql: "UPDATE vaults SET balance = balance + ? WHERE id = ?",
          args: [expAmt, expVaultId],
        });
        batchStmts.push(...(await shiftMovesSql(expVaultId, expAmt, `إلغاء مصروف #${id}`, req.user?.userId)));
        batchStmts.push({
          sql: `INSERT INTO transactions (type, amount, currency, amount_lyd, amount_usd, exchange_rate, description, source_kind)
                VALUES ('CASH_IN', ?, 'LYD', ?, ?, ?, ?, 'document')`,
          args: [expAmt, expAmt, expAmtUsd, rate, `استرداد مصروف ملغي: ${exp.description || `#${id}`}`],
        });
      }

      await sqliteClient.batch(batchStmts, "write");

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "نظام",
        action: "expense_deleted",
        entityType: "expense",
        entityId: id,
        description: `حذف مصروف: "${exp?.description ?? `#${id}`}" — ${expAmt.toLocaleString("ar-LY")} د.ل${expVaultId ? " (تم استرداد المبلغ للخزينة)" : ""}`,
        metadata: { amountLyd: expAmt, category: exp?.category, vaultId: expVaultId },
      });
      res.json({ success: true });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Delete expense error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.get("/finance/transactions", requireAuth, async (req, res) => {
  try {
    const transactions = await db
      .select()
      .from(transactionsTable)
      .orderBy(desc(transactionsTable.createdAt));
    res.json(
      transactions.map((t) => ({
        ...t,
        exchangeRate: Number(t.exchangeRate || 7.0),
        createdAt: safeIsoString(t.createdAt),
      })),
    );
  } catch (err) {
    req.log.error({ err }, "List transactions error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/finance/transactions", requireAuth, requirePermission("finance", "register", "can_add_transaction"), async (req, res) => {
  try {
    const rawType = String(req.body.type || "IN").toUpperCase();
    // The screen also offers «عجز كاشير» (money missing) and «فائض كاشير» (money too much)
    const type = rawType.includes("عجز") ? "عجز كاشير" : rawType.includes("فائض") ? "فائض كاشير"
      : rawType.includes("OUT") || rawType.includes("EXPENSE") || rawType.includes("WITHDRAW") ? "OUT" : "IN";
    const isOut = type === "OUT" || type === "عجز كاشير";
    const currency = String(req.body.currency || "LYD").toUpperCase() === "USD" ? "USD" : "LYD";
    const amount = Number(req.body.amount ?? req.body.amountLyd ?? req.body.amountUsd ?? 0);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
      res.status(400).json({ error: "قيمة الحركة غير صحيحة", code: "INVALID_AMOUNT" });
      return;
    }
    const description = req.body.description == null ? null : String(req.body.description);
    const [setting] = await db
      .select()
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));
    const usdRate = Number((req.body as any)?.exchangeRate || (setting as any)?.usd_exchange_rate || 7.0);
    const isUsd = currency === "USD";
    const amountLyd = isUsd ? amount * usdRate : amount;
    const amountUsd = isUsd ? amount : (usdRate > 0 ? amount / usdRate : 0);

    // The cash goes into or comes out of a real vault: the chosen one, or the main safe (the dollar vault for dollars)
    const vaultRows = await db.select().from(vaultsTable);
    const vault = req.body.vaultId
      ? vaultRows.find((v) => v.id === Number(req.body.vaultId))
      : (isUsd ? vaultRows.find((v) => v.currency === "USD") : undefined) ?? vaultRows.find((v) => v.isDefault === 1) ?? vaultRows[0];
    if (!vault) {
      res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
      return;
    }
    const vaultDelta = (isOut ? -1 : 1) * (vault.currency === "USD" ? amountUsd : amountLyd);

    const [inserted] = await db.batch([
      db
        .insert(transactionsTable)
        .values({
          type,
          amount,
          currency,
          amountLyd,
          amountUsd,
          exchangeRate: usdRate,
          description,
          vaultId: vault.id,
          createdAt: new Date().toISOString(),
        })
        .returning(),
      db.update(vaultsTable).set({ balance: sql`${vaultsTable.balance} + ${vaultDelta}` }).where(eq(vaultsTable.id, vault.id)),
      ...(await shiftMoves(vault.id, vaultDelta, description || (isOut ? "سحب" : "إيداع"), req.user?.userId)),
    ] as any);
    const tx = (inserted as (typeof transactionsTable.$inferSelect)[])[0];
    res.status(201).json({ ...tx, createdAt: safeIsoString(tx.createdAt) });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create transaction error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get(
  "/finance/register-closures",
  requireAuth,
  requirePermission("finance", "register", "can_view_shift_history"),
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

router.post(
  "/finance/register-closures",
  requireAuth,
  requirePermission("finance", "register", "can_close_shift"),
  async (req, res) => {
    const parsed = CreateRegisterClosureBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid input" });
      return;
    }
    try {
      const shiftName = String(req.body.shiftName || req.body.shift_name || "كامل اليوم");
      const cashierName = String(req.body.cashierName || req.body.cashier_name || req.user?.username || "admin");
      const actualCash = Number(req.body.actualCash ?? req.body.actual_cash ?? parsed.data.netCash);
      const difference = Number(req.body.difference ?? (actualCash - parsed.data.netCash));
      const denominations = typeof req.body.denominations === "string" ? req.body.denominations : JSON.stringify(req.body.denominations || {});
      const cardTotal = Number(req.body.cardTotal ?? req.body.card_total ?? 0);
      const transferTotal = Number(req.body.transferTotal ?? req.body.transfer_total ?? 0);
      const checkTotal = Number(req.body.checkTotal ?? req.body.check_total ?? 0);

      const [closure] = await db
        .insert(registerClosuresTable)
        .values({
          totalSales: parsed.data.totalSales,
          totalExpenses: parsed.data.totalExpenses,
          netCash: parsed.data.netCash,
          actualCash,
          difference,
          notes: parsed.data.notes ?? null,
          shiftName,
          cashierName,
          denominations,
          cardTotal,
          transferTotal,
          checkTotal,
        })
        .returning();
      res
        .status(201)
        .json({ ...closure, closedAt: safeIsoString(closure.closedAt) });
    } catch (err) {
      req.log.error({ err }, "Create register closure error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.get("/finance/summary", requireAuth, requirePermission("finance"), async (req, res) => {
  try {
    const [setting] = await db
      .select()
      .from(companySettingsTable)
      .where(eq(companySettingsTable.id, 1));
    const usdRate = Number((setting as any)?.usd_exchange_rate || 7.0);

    const [salesRes] = await db
      .select({
        total: sql<number>`coalesce(sum(total_lyd), 0)`,
        totalUsd: sql<number>`coalesce(sum(case when total_usd > 0 then total_usd when exchange_rate > 0 then total_lyd / exchange_rate else 0 end), 0)`,
      })
      .from(invoicesTable)
      .where(ne(invoicesTable.type, 'Proforma'));

    const methodTotalsRes = await query(`
      SELECT payment_method,
             COALESCE(SUM(amount), 0) as total,
             COALESCE(SUM(amount_usd), 0) as total_usd
      FROM (
        SELECT payment_method,
               paid_lyd as amount,
               (case when paid_usd > 0 then paid_usd when exchange_rate > 0 then paid_lyd / exchange_rate else (case when paid_lyd > 0 then paid_lyd / ${usdRate > 0 ? usdRate : 7.0} else 0 end) end) as amount_usd
        FROM ${tenders} WHERE paid_lyd > 0
        UNION ALL
        SELECT 'CASH', -refund_lyd, -refund_usd FROM invoice_returns WHERE refund_lyd > 0
        UNION ALL
        SELECT payment_method,
               amount_lyd as amount,
               (case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else (case when amount_lyd > 0 then amount_lyd / ${usdRate > 0 ? usdRate : 7.0} else 0 end) end) as amount_usd
        FROM customer_payments WHERE amount_lyd > 0
      ) GROUP BY payment_method
    `);

    let cashSalesLyd = 0;
    let cashSalesUsd = 0;
    let bankCardSalesLyd = 0;
    let bankCardSalesUsd = 0;
    let bankTransferSalesLyd = 0;
    let bankTransferSalesUsd = 0;
    let checkSalesLyd = 0;
    let checkSalesUsd = 0;

    for (const r of methodTotalsRes.rows as any[]) {
      const m = normalizePaymentMethod(r.payment_method);
      const amt = Number(r.total || 0);
      const amtUsd = Number(r.total_usd || 0);
      if (m === "BANK_CARD") {
        bankCardSalesLyd += amt;
        bankCardSalesUsd += amtUsd;
      } else if (m === "BANK_TRANSFER") {
        bankTransferSalesLyd += amt;
        bankTransferSalesUsd += amtUsd;
      } else if (m === "CERTIFIED_CHECK") {
        checkSalesLyd += amt;
        checkSalesUsd += amtUsd;
      } else {
        cashSalesLyd += amt;
        cashSalesUsd += amtUsd;
      }
    }
    const totalCollectedLyd = cashSalesLyd + bankCardSalesLyd + bankTransferSalesLyd + checkSalesLyd;
    const totalCollectedUsd = cashSalesUsd + bankCardSalesUsd + bankTransferSalesUsd + checkSalesUsd;

    const [allCustPayRes] = await db
      .select({
        total: sql<number>`coalesce(sum(amount_lyd), 0)`,
        totalUsd: sql<number>`coalesce(sum(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end), 0)`,
      })
      .from(customerPaymentsTable);
    // Outstanding customer debt
    const debtRes = await query(`
      SELECT
        COALESCE(SUM(CASE WHEN debt > 0.01 THEN 1 ELSE 0 END), 0)::int AS debtor_count,
        COALESCE(SUM(GREATEST(debt, 0)), 0) AS total_debt
      FROM (
        SELECT c.id,
          COALESCE(SUM(i.total_lyd),0) - COALESCE(SUM(i.paid_lyd),0) - COALESCE(cp.total_paid,0) AS debt
        FROM customers c
        LEFT JOIN invoices i ON i.customer_id = c.id AND i.type != 'Proforma'
        LEFT JOIN (
          SELECT customer_id, SUM(amount_lyd) AS total_paid FROM customer_payments GROUP BY customer_id
        ) cp ON cp.customer_id = c.id
        WHERE c.is_general = 0
        GROUP BY c.id, cp.total_paid
      ) sub
    `);

    // Outstanding supplier debt
    const supplierDebtRes = await query(`
      SELECT
        COALESCE(SUM(GREATEST(debt, 0)), 0) AS total_debt
      FROM (
        SELECT s.id,
          COALESCE(SUM(p.total_lyd), 0) - COALESCE(SUM(p.paid_lyd), 0) AS debt
        FROM suppliers s
        LEFT JOIN purchases p ON p.supplier_id = s.id
        GROUP BY s.id
      ) sub
    `);

    // Daily/misc expenses (all except salary/rent) → shown in "المصروفات"
    const [dailyExpRes] = await db
      .select({
        total: sql<number>`coalesce(sum(amount_lyd), 0)`,
        totalUsd: sql<number>`coalesce(sum(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end), 0)`,
      })
      .from(expensesTable)
      .where(sql`category NOT IN ('راتب', 'رواتب', 'إيجار') AND ${sql.raw(cashExpense)}`);
    // Salary/rent expenses (راتب, رواتب, إيجار) → treated as "إجمالي الخارج"
    const [salaryRentExpRes] = await db
      .select({
        total: sql<number>`coalesce(sum(amount_lyd), 0)`,
        totalUsd: sql<number>`coalesce(sum(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end), 0)`,
      })
      .from(expensesTable)
      .where(sql`category IN ('راتب', 'رواتب', 'إيجار')`);
    const [txIn] = await db
      .select({ total: sql<number>`coalesce(sum(coalesce(nullif(amount, 0), amount_lyd, 0)), 0)` })
      .from(transactionsTable)
      .where(sql`${sql.raw(independentCash)} AND type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') AND (currency = 'LYD' OR currency IS NULL)`);
    const [txOut] = await db
      .select({
        total: sql<number>`coalesce(sum(coalesce(nullif(amount, 0), amount_lyd, 0)), 0)`,
        totalUsd: sql<number>`coalesce(sum(case when amount_usd > 0 then amount_usd else amount_lyd / coalesce(nullif(exchange_rate, 0), 7.0) end), 0)`,
      })
      .from(transactionsTable)
      .where(sql`${sql.raw(independentCash)} AND type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') AND (currency = 'LYD' OR currency IS NULL)`);
    const [txInUsd] = await db
      .select({ total: sql<number>`coalesce(sum(coalesce(nullif(amount, 0), amount_usd, 0)), 0)` })
      .from(transactionsTable)
      .where(sql`${sql.raw(independentCash)} AND type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') AND currency = 'USD'`);
    const [txOutUsd] = await db
      .select({ total: sql<number>`coalesce(sum(coalesce(nullif(amount, 0), amount_usd, 0)), 0)` })
      .from(transactionsTable)
      .where(sql`${sql.raw(independentCash)} AND type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') AND currency = 'USD'`);

    const [stockValRes] = await db
      .select({
        totalCostLyd: sql<number>`coalesce(sum(stock * cost_lyd), 0)`,
        totalRetailLyd: sql<number>`coalesce(sum(stock * sell_price_lyd), 0)`,
      })
      .from(productsTable);

    const invCostLyd = Number(stockValRes?.totalCostLyd ?? 0);
    const invRetailLyd = Number(stockValRes?.totalRetailLyd ?? 0);
    const invCostUsd = usdRate > 0 ? invCostLyd / usdRate : 0;
    const invRetailUsd = usdRate > 0 ? invRetailLyd / usdRate : 0;

    const totalSalesLyd = Number(salesRes.total ?? 0);
    const totalSalesUsd = Number(salesRes.totalUsd ?? (usdRate > 0 ? totalSalesLyd / usdRate : 0));
    const totalCustomerPaymentsLyd = Number(allCustPayRes.total ?? 0);
    const totalCustomerPaymentsUsd = Number(allCustPayRes.totalUsd ?? (usdRate > 0 ? totalCustomerPaymentsLyd / usdRate : 0));
    const dailyExpensesLyd = Number(dailyExpRes.total ?? 0);
    const dailyExpensesUsd = Number(dailyExpRes.totalUsd ?? (usdRate > 0 ? dailyExpensesLyd / usdRate : 0));
    const salaryRentLyd = Number(salaryRentExpRes.total ?? 0);
    const salaryRentUsd = Number(salaryRentExpRes.totalUsd ?? (usdRate > 0 ? salaryRentLyd / usdRate : 0));
    const txOutLyd = Number(txOut.total ?? 0);
    const totalOutLyd = txOutLyd + salaryRentLyd;
    // Money already paid out keeps the dollar of the day it left
    const totalOutUsdEquiv = Number(txOut.totalUsd ?? 0) + salaryRentUsd;
    const totalInLyd = Number(txIn.total ?? 0);
    const totalInUsd = Number(txInUsd.total ?? 0);
    const totalOutUsd = Number(txOutUsd.total ?? 0);
    const totalOutstandingDebt = Number(debtRes.rows[0]?.total_debt ?? 0);
    // Debts keep the dollar of their own sale or purchase; only stock and cash are worth today's dollar
    const generalIds = new Set((await db.select({ id: customersTable.id }).from(customersTable).where(eq(customersTable.isGeneral, 1))).map((c) => c.id));
    const totalOutstandingDebtUsd = [...(await customerDebtsUsd())].reduce((s, [id, v]) => s + (generalIds.has(id) ? 0 : v), 0);
    const debtorCount = Number(debtRes.rows[0]?.debtor_count ?? 0);
    const totalSupplierDebt = Number(supplierDebtRes.rows[0]?.total_debt ?? 0);
    const totalSupplierDebtUsd = [...(await supplierDebtsUsd()).values()].reduce((s, v) => s + v, 0);

    const netLyd = totalCollectedLyd + totalInLyd - totalOutLyd - dailyExpensesLyd;
    const netLydUsdEquivalent = usdRate > 0 ? netLyd / usdRate : 0;

    // Working capital calculation: Stock at cost + Net cash + Customer debt - Supplier debt
    const totalWorkingCapitalLyd = invCostLyd + netLyd + totalOutstandingDebt - totalSupplierDebt;
    const totalWorkingCapitalUsd = invCostUsd + netLydUsdEquivalent + totalOutstandingDebtUsd - totalSupplierDebtUsd;

    res.json({
      usdRate,
      inventoryCostLyd: invCostLyd,
      inventory_cost_lyd: invCostLyd,
      inventoryCost: invCostLyd,
      inventoryRetailLyd: invRetailLyd,
      inventoryCostUsd: invCostUsd,
      inventoryRetailUsd: invRetailUsd,
      totalSalesLyd,
      totalSalesUsd,
      cashSalesLyd,
      cashSalesUsd,
      bankCardSalesLyd,
      bankCardSalesUsd,
      bankTransferSalesLyd,
      bankTransferSalesUsd,
      checkSalesLyd,
      checkSalesUsd,
      totalCollectedLyd,
      totalCollectedUsd,
      totalCustomerPaymentsLyd,
      totalCustomerPaymentsUsd,
      dailyExpensesLyd,
      dailyExpensesUsd,
      salaryRentLyd,
      salaryRentUsd,
      totalOutLyd,
      totalOutUsdEquiv,
      totalInLyd,
      totalInUsd,
      totalOutUsd,
      netLyd,
      net_cash: netLyd,
      netCash: netLyd,
      net_cash_lyd: netLyd,
      cashInTreasury: netLyd,
      cash_in_treasury: netLyd,
      cash_in_treasury_lyd: netLyd,
      cash_treasury: netLyd,
      treasury_cash: netLyd,
      netLydUsdEquivalent,
      netUsd: totalInUsd - totalOutUsd,
      totalOutstandingDebt,
      totalOutstandingDebtUsd,
      customer_receivables: totalOutstandingDebt,
      customerReceivables: totalOutstandingDebt,
      customer_debt: totalOutstandingDebt,
      customerDebt: totalOutstandingDebt,
      debtorCount,
      totalSupplierDebt,
      totalSupplierDebtUsd,
      supplier_payables: totalSupplierDebt,
      supplierPayables: totalSupplierDebt,
      supplier_debt: totalSupplierDebt,
      supplierDebt: totalSupplierDebt,
      totalWorkingCapitalLyd,
      totalWorkingCapitalUsd,
      workingCapitalLyd: totalWorkingCapitalLyd,
      working_capital_lyd: totalWorkingCapitalLyd,
      working_capital: totalWorkingCapitalLyd,
    });
  } catch (err) {
    req.log.error({ err }, "Finance summary error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get(
  "/finance/daily-report",
  requireAuth,
  requirePermission("finance", "reports"),
  async (req, res) => {
    try {
      const dateStr =
        (req.query.date as string) || new Date().toLocaleDateString("en-CA");

      const salesByMethod = await query(
        `
      SELECT payment_method, COUNT(DISTINCT id)::int AS count, COALESCE(SUM(paid_lyd),0) AS total_lyd,
             COALESCE(SUM(paid_usd),0) AS total_usd
      FROM ${tenders}
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
      GROUP BY payment_method ORDER BY total_lyd DESC
    `,
        [dateStr],
      );

      const custPayByMethod = await query(
        `
      SELECT payment_method, COUNT(*)::int AS count,
             COALESCE(SUM(amount_lyd),0) AS total_lyd,
             COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end),0) AS total_usd
      FROM customer_payments
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
      GROUP BY payment_method ORDER BY total_lyd DESC
    `,
        [dateStr],
      );

      const itemsSold = await query(
        `
      SELECT p.name AS product_name,
             SUM(ii.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)) AS quantity,
             COALESCE(SUM(ii.quantity * ii.unit_price_lyd),0) AS revenue,
             COALESCE(SUM(ii.quantity * ii.unit_price_usd),0) AS revenue_usd,
             COALESCE(SUM(ii.quantity * ii.unit_cost_lyd),0) AS cost,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd),0) AS cost_usd
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      JOIN products p ON ii.product_id = p.id
      WHERE DATE(i.created_at AT TIME ZONE 'UTC') = $1::date AND i.type != 'Proforma'
      GROUP BY p.id, p.name ORDER BY revenue DESC
    `,
        [dateStr],
      );

      const totals = await query(
        `
      SELECT COUNT(*)::int AS invoice_count,
             COALESCE(SUM(total_lyd + returned_lyd),0) AS total_revenue,
             COALESCE(SUM(total_usd + returned_usd),0) AS total_revenue_usd,
             COALESCE(SUM(paid_lyd + refunded_lyd),0) AS total_paid,
             COALESCE(SUM(paid_usd + refunded_usd),0) AS total_paid_usd
      FROM invoices
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date AND type != 'Proforma'
    `,
        [dateStr],
      );

      const costRes = await query(
        `
      SELECT COALESCE(SUM(ii.quantity * ii.unit_cost_lyd),0) AS total_cost,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd),0) AS total_cost_usd
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      WHERE DATE(i.created_at AT TIME ZONE 'UTC') = $1::date AND i.type != 'Proforma'
    `,
        [dateStr],
      );

      const expenses = await query(
        `
      SELECT id, description, amount_lyd,
             COALESCE(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end, 0) AS amount_usd,
             COALESCE(exchange_rate, 7.0) AS exchange_rate,
             category
      FROM expenses
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
      ORDER BY id ASC
    `,
        [dateStr],
      );

      const expTotal = await query(
        `
      SELECT COALESCE(SUM(amount_lyd),0) AS total_expenses,
             COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end),0) AS total_expenses_usd
      FROM expenses
      WHERE DATE(created_at AT TIME ZONE 'UTC') = $1::date
    `,
        [dateStr],
      );

      const txRes = await query(
        `
      SELECT id, type, COALESCE(amount, 0) AS amount, currency,
             COALESCE(amount_lyd, 0) AS amount_lyd,
             COALESCE(amount_usd, 0) AS amount_usd,
             COALESCE(exchange_rate, 7.0) AS exchange_rate, description, created_at
      FROM transactions
      WHERE ${independentCash} AND DATE(created_at AT TIME ZONE 'UTC') = $1::date
      ORDER BY id ASC
    `,
        [dateStr],
      );

      const [dailySetting] = await db
        .select()
        .from(companySettingsTable)
        .where(eq(companySettingsTable.id, 1));
      const dailyUsdRate = Number((dailySetting as any)?.usd_exchange_rate || 7.0);

      // Invoices count at their original value on the sale day; returns come off on the day they happen
      const dayReturns = sumReturns(await returnsByDay(dateStr, dateStr, normalizePaymentMethod));
      const returnedItems = await returnedItemsByProduct(dateStr, dateStr);

      // Each invoice line behind every sold item, plus today's returns, so the
      // finance screen can expand an item into the invoices that make it up
      const saleLines = await query(
        `
      SELECT ii.id, ii.invoice_id, p.name AS product_name, ii.quantity, ii.returned_quantity,
             ii.unit_price_lyd, ii.unit_price_usd, ii.unit_cost_lyd, ii.unit_cost_usd, ii.exchange_rate,
             i.created_at, i.created_by, i.payment_method, COALESCE(c.name, 'زبون نقدي') AS customer_name
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      JOIN products p ON ii.product_id = p.id
      LEFT JOIN customers c ON c.id = i.customer_id
      WHERE DATE(i.created_at AT TIME ZONE 'UTC') = $1::date AND i.type != 'Proforma'
      ORDER BY i.created_at ASC, ii.id ASC
    `,
        [dateStr],
      );
      const returnLines = await query(
        `
      SELECT ri.id, r.invoice_id, COALESCE(p.name, 'منتج محذوف') AS product_name, ri.quantity,
             ri.unit_price_lyd, ri.unit_price_usd, ri.unit_cost_lyd, ri.unit_cost_usd, r.exchange_rate,
             r.created_at, r.created_by, COALESCE(c.name, 'زبون نقدي') AS customer_name
      FROM invoice_return_items ri
      JOIN invoice_returns r ON r.id = ri.return_id
      LEFT JOIN products p ON p.id = ri.product_id
      LEFT JOIN customers c ON c.id = r.customer_id
      WHERE DATE(r.created_at AT TIME ZONE 'UTC') = $1::date
      ORDER BY r.created_at ASC, ri.id ASC
    `,
        [dateStr],
      );
      const linesByProduct = new Map<string, any[]>();
      const pushLine = (name: string, line: any) => {
        const list = linesByProduct.get(name) ?? [];
        list.push(line);
        linesByProduct.set(name, list);
      };
      for (const r of saleLines.rows as any[]) {
        const qty = Number(r.quantity || 0);
        pushLine(String(r.product_name), {
          kind: "sale",
          invoiceId: Number(r.invoice_id),
          customerName: r.customer_name,
          createdAt: safeIsoString(r.created_at),
          createdBy: r.created_by || "",
          paymentMethod: normalizePaymentMethod(r.payment_method),
          quantity: qty,
          returnedQuantity: Number(r.returned_quantity || 0),
          exchangeRate: Number(r.exchange_rate || 0),
          unitPriceLyd: Number(r.unit_price_lyd || 0),
          unitPriceUsd: Number(r.unit_price_usd || 0),
          revenue: qty * Number(r.unit_price_lyd || 0),
          revenueUsd: qty * Number(r.unit_price_usd || 0),
          cost: qty * Number(r.unit_cost_lyd || 0),
          costUsd: qty * Number(r.unit_cost_usd || 0),
        });
      }
      for (const r of returnLines.rows as any[]) {
        const qty = Number(r.quantity || 0);
        pushLine(String(r.product_name), {
          kind: "return",
          invoiceId: Number(r.invoice_id),
          customerName: r.customer_name,
          createdAt: safeIsoString(r.created_at),
          createdBy: r.created_by || "",
          quantity: -qty,
          exchangeRate: Number(r.exchange_rate || 0),
          unitPriceLyd: Number(r.unit_price_lyd || 0),
          unitPriceUsd: Number(r.unit_price_usd || 0),
          revenue: -qty * Number(r.unit_price_lyd || 0),
          revenueUsd: -qty * Number(r.unit_price_usd || 0),
          cost: -qty * Number(r.unit_cost_lyd || 0),
          costUsd: -qty * Number(r.unit_cost_usd || 0),
        });
      }
      const totalRevenue = Number(totals.rows[0]?.total_revenue ?? 0) - dayReturns.valueLyd;
      const totalRevenueUsd = Number(totals.rows[0]?.total_revenue_usd ?? 0) - dayReturns.valueUsd;
      const totalPaid = Number(totals.rows[0]?.total_paid ?? 0) - dayReturns.refundLyd;
      const totalPaidUsd = Number(totals.rows[0]?.total_paid_usd ?? 0) - dayReturns.refundUsd;
      const totalCost = Number(costRes.rows[0]?.total_cost ?? 0) - dayReturns.costLyd;
      const totalCostUsd = Number(costRes.rows[0]?.total_cost_usd ?? 0) - dayReturns.costUsd;
      const totalExpenses = Number(expTotal.rows[0]?.total_expenses ?? 0);
      const totalExpensesUsd = Number(expTotal.rows[0]?.total_expenses_usd ?? (dailyUsdRate > 0 ? totalExpenses / dailyUsdRate : 0));

      // Merge invoice sales and customer payments by method
      const methodMap: Record<
        string,
        {
          method: string;
          count: number;
          totalLyd: number;
          totalUsd: number;
          fromPayments: number;
        }
      > = {
        CASH: { method: "CASH", count: 0, totalLyd: 0, totalUsd: 0, fromPayments: 0 },
        BANK_TRANSFER: { method: "BANK_TRANSFER", count: 0, totalLyd: 0, totalUsd: 0, fromPayments: 0 },
        BANK_CARD: { method: "BANK_CARD", count: 0, totalLyd: 0, totalUsd: 0, fromPayments: 0 },
        CERTIFIED_CHECK: { method: "CERTIFIED_CHECK", count: 0, totalLyd: 0, totalUsd: 0, fromPayments: 0 },
      };
      for (const r of salesByMethod.rows as any[]) {
        const m = normalizePaymentMethod(r.payment_method);
        methodMap[m].count += Number(r.count || 0);
        methodMap[m].totalLyd += Number(r.total_lyd || 0);
        methodMap[m].totalUsd += Number(r.total_usd || 0);
      }
      for (const r of custPayByMethod.rows as any[]) {
        const m = normalizePaymentMethod(r.payment_method);
        const amtLyd = Number(r.total_lyd || 0);
        const amtUsd = Number(r.total_usd != null && Number(r.total_usd) > 0 ? r.total_usd : (dailyUsdRate > 0 ? amtLyd / dailyUsdRate : 0));
        methodMap[m].totalLyd += amtLyd;
        methodMap[m].totalUsd += amtUsd;
        methodMap[m].fromPayments += amtLyd;
      }
      for (const [m, v] of Object.entries(dayReturns.refundByMethod)) {
        if (methodMap[m]) {
          methodMap[m].totalLyd -= v.lyd;
          methodMap[m].totalUsd -= v.usd;
        }
      }
      const totalCustPayments = (custPayByMethod.rows as any[]).reduce(
        (s: number, r: any) => s + Number(r.total_lyd || 0),
        0,
      );

      let totalTransactionsIn = 0;
      let totalTransactionsInUsd = 0;
      let totalTransactionsOut = 0;
      let totalTransactionsOutUsd = 0;
      for (const r of txRes.rows as any[]) {
        const amt = Number(r.amount || 0);
        const curr = r.currency || "LYD";
        const rate = Number(r.exchange_rate || dailyUsdRate || 7.0);
        const amtLyd = Number(r.amount_lyd || (curr === "USD" ? amt * rate : amt));
        const amtUsd = Number(r.amount_usd || (curr === "USD" ? amt : (rate > 0 ? amt / rate : 0)));
        if (r.type === "IN" || r.type === "CASH_IN" || r.type === "فائض كاشير" || r.type === "INCOME") {
          totalTransactionsIn += amtLyd;
          totalTransactionsInUsd += amtUsd;
        } else if (r.type === "OUT" || r.type === "CASH_OUT" || r.type === "عجز كاشير" || r.type === "EXPENSE") {
          totalTransactionsOut += amtLyd;
          totalTransactionsOutUsd += amtUsd;
        }
      }

      const grossProfit = totalRevenue - totalCost;
      const grossProfitUsd = totalRevenueUsd - totalCostUsd;
      const netProfit = totalRevenue - totalCost - totalExpenses;
      const netProfitUsd = totalRevenueUsd - totalCostUsd - totalExpensesUsd;
      const drawer = await drawerDay(dateStr);

      res.json({
        date: dateStr,
        usdRate: dailyUsdRate,
        expectedDrawerCashLyd: round2(methodMap.CASH.totalLyd - drawer.expensesLyd + drawer.inLyd - drawer.outLyd),
        paidFromOtherVaultsLyd: round2(drawer.paidElsewhereLyd),
        invoiceCount: Number(totals.rows[0]?.invoice_count ?? 0),
        salesByMethod: Object.values(methodMap),
        itemsSold: [
          ...(itemsSold.rows as any[]).map((r) => ({ ...r })),
          // Products returned today that were not sold today still show, as negative lines
          ...[...returnedItems.keys()]
            .filter((name) => !(itemsSold.rows as any[]).some((r) => r.product_name === name))
            .map((name) => ({ product_name: name, quantity: 0, revenue: 0, revenue_usd: 0, cost: 0, cost_usd: 0 })),
        ].map((r) => {
          const ret = returnedItems.get(r.product_name) ?? { qty: 0, revenue: 0, revenueUsd: 0, cost: 0, costUsd: 0 };
          const revenue = Number(r.revenue) - ret.revenue;
          const revenueUsd = Number(r.revenue_usd || 0) - ret.revenueUsd;
          const cost = Number(r.cost) - ret.cost;
          const costUsd = Number(r.cost_usd || 0) - ret.costUsd;
          return {
            productName: r.product_name,
            quantity: Number(r.quantity) - ret.qty,
            returnedQuantity: ret.qty,
            revenue,
            revenueUsd,
            cost,
            costUsd,
            profit: revenue - cost,
            profitUsd: revenueUsd - costUsd,
            lines: (linesByProduct.get(r.product_name) ?? []).map((l) => ({
              ...l,
              profit: l.revenue - l.cost,
              profitUsd: l.revenueUsd - l.costUsd,
            })),
          };
        }),
        returnsLyd: dayReturns.valueLyd,
        returnsUsd: dayReturns.valueUsd,
        returnsCount: dayReturns.count,
        refundsLyd: dayReturns.refundLyd,
        expenses: (expenses.rows as any[]).map((r) => ({
          id: r.id,
          description: r.description,
          amountLyd: Number(r.amount_lyd),
          category: r.category,
        })),
        transactions: (txRes.rows as any[]).map((r) => ({
          id: r.id,
          type: r.type,
          amount: Number(r.amount),
          currency: r.currency || "LYD",
          amountLyd: Number(r.amount_lyd),
          amountUsd: Number(r.amount_usd),
          exchangeRate: Number(r.exchange_rate || 7.0),
          description: r.description || (r.type === "IN" ? "قبض دخول" : "صرف خروج"),
          createdAt: r.created_at,
        })),
        totalTransactionsIn,
        totalTransactionsInUsd,
        totalTransactionsOut,
        totalTransactionsOutUsd,
        totalRevenue,
        totalRevenueUsd,
        totalPaid,
        totalPaidUsd,
        totalCost,
        totalCostUsd,
        grossProfit,
        grossProfitUsd,
        totalExpenses,
        totalExpensesUsd,
        netProfit,
        netProfitUsd,
      });
    } catch (err) {
      req.log.error({ err }, "Daily report error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.get(
  "/finance/daily-invoices",
  requireAuth,
  requirePermission("finance", "reports"),
  async (req, res) => {
    try {
      const dateStr =
        (req.query.date as string) || new Date().toLocaleDateString("en-CA");

      const invoices = await query(
        `
      SELECT
        i.id, (i.total_lyd + i.returned_lyd) AS total_lyd, (i.paid_lyd + i.refunded_lyd) AS paid_lyd,
        COALESCE(i.total_usd + i.returned_usd, 0) AS total_usd,
        COALESCE(i.paid_usd + i.refunded_usd, 0) AS paid_usd,
        i.returned_lyd, i.created_by,
        COALESCE(i.exchange_rate, 7.0) AS exchange_rate,
        i.payment_method, i.status, i.created_at,
        COALESCE(c.name, 'زبون نقدي') AS customer_name,
        COALESCE(SUM(ii.quantity * ii.unit_cost_lyd), 0) AS total_cost,
        COALESCE(SUM(ii.quantity * ii.unit_cost_usd), 0) AS total_cost_usd
      FROM invoices i
      LEFT JOIN customers c ON i.customer_id = c.id
      LEFT JOIN invoice_items ii ON ii.invoice_id = i.id
      WHERE DATE(i.created_at AT TIME ZONE 'UTC') = $1::date AND i.type != 'Proforma'
      GROUP BY i.id, c.name
      ORDER BY i.created_at ASC
    `,
        [dateStr],
      );

      const items = await query(
        `
      SELECT ii.invoice_id, p.name AS product_name,
             ii.quantity, ii.unit_price_lyd, ii.unit_price_usd,
             ii.unit_cost_lyd, ii.unit_cost_usd,
             (ii.quantity * ii.unit_price_lyd) AS line_total,
             (ii.quantity * ii.unit_price_usd) AS line_total_usd
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      JOIN products p ON ii.product_id = p.id
      WHERE DATE(i.created_at AT TIME ZONE 'UTC') = $1::date AND i.type != 'Proforma'
      ORDER BY ii.invoice_id, ii.id
    `,
        [dateStr],
      );

      const itemsByInvoice: Record<number, any[]> = {};
      for (const row of items.rows) {
        const invId = Number(row.invoice_id);
        if (!itemsByInvoice[invId])
          itemsByInvoice[invId] = [];
        itemsByInvoice[invId].push({
          productName: row.product_name,
          quantity: Number(row.quantity),
          unitPrice: Number(row.unit_price_lyd),
          unitPriceUsd: Number(row.unit_price_usd),
          unitCost: Number(row.unit_cost_lyd),
          unitCostUsd: Number(row.unit_cost_usd),
          lineTotal: Number(row.line_total),
          lineTotalUsd: Number(row.line_total_usd),
        });
      }

      const daySettle = await settlementsByInvoice();
      const dayReturnRows = await query(
        `SELECT r.id, r.invoice_id, r.value_lyd, r.value_usd, r.refund_lyd, r.created_at, r.created_by,
                COALESCE(c.name, 'زبون نقدي') AS customer_name
         FROM invoice_returns r LEFT JOIN customers c ON c.id = r.customer_id
         WHERE DATE(r.created_at AT TIME ZONE 'UTC') = $1::date ORDER BY r.id`,
        [dateStr],
      );
      res.json({
        date: dateStr,
        returns: (dayReturnRows.rows as any[]).map((r) => ({
          id: Number(r.id),
          invoiceId: Number(r.invoice_id),
          customerName: r.customer_name,
          valueLyd: Number(r.value_lyd || 0),
          valueUsd: Number(r.value_usd || 0),
          refundLyd: Number(r.refund_lyd || 0),
          createdBy: r.created_by || "",
          createdAt: safeIsoString(r.created_at),
        })),
        invoices: invoices.rows.map((r: any) => {
          const tLyd = Number(r.total_lyd || 0);
          const rate = Number(r.exchange_rate || 7.0);
          const tUsd = Number(r.total_usd != null && Number(r.total_usd) > 0 ? r.total_usd : (rate > 0 ? tLyd / rate : 0));
          const pUsd = Number(r.paid_usd != null && Number(r.paid_usd) > 0 ? r.paid_usd : (rate > 0 ? Number(r.paid_lyd || 0) / rate : 0));
          const cLyd = Number(r.total_cost || 0);
          const cUsd = Number(r.total_cost_usd != null && Number(r.total_cost_usd) > 0 ? r.total_cost_usd : (rate > 0 ? cLyd / rate : 0));
          return {
            id: r.id,
            customerName: r.customer_name,
            totalLyd: tLyd,
            totalUsd: tUsd,
            paidLyd: Number(r.paid_lyd || 0),
            paidUsd: pUsd,
            exchangeRate: rate,
            totalCost: cLyd,
            totalCostUsd: cUsd,
            profit: tLyd - cLyd,
            profitUsd: tUsd - cUsd,
            paymentMethod: r.payment_method,
            status: r.status,
            createdAt: r.created_at,
            returnedLyd: Number(r.returned_lyd || 0),
            createdBy: r.created_by || "",
            ...(daySettle.get(Number(r.id)) ?? { settlements: [], paidMethods: [] }),
            items: itemsByInvoice[Number(r.id)] ?? [],
          };
        }),
      });
    } catch (err) {
      req.log.error({ err }, "Daily invoices error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.get(
  "/finance/profit-report",
  requireAuth,
  requirePermission("finance", "reports"),
  requireCostAccess,
  async (req, res) => {
    try {
      const from =
        (req.query.from as string) ||
        new Date(Date.now() - 29 * 86400000).toLocaleDateString("en-CA");
      const to =
        (req.query.to as string) || new Date().toLocaleDateString("en-CA");

      // Revenue from invoices only (no JOIN to avoid fan-out)
      const totals = await query(
        `
      SELECT COUNT(*)::int AS invoice_count,
             COALESCE(SUM(total_lyd + returned_lyd),0) AS total_revenue,
             COALESCE(SUM(total_usd + returned_usd),0) AS total_revenue_usd,
             COALESCE(SUM(paid_lyd + refunded_lyd),0) AS total_paid,
             COALESCE(SUM(paid_usd + refunded_usd),0) AS total_paid_usd
      FROM invoices
      WHERE DATE(created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date AND type != 'Proforma'
    `,
        [from, to],
      );

      // Cost computed separately to avoid multiplying total_lyd by item count
      const costTotals = await query(
        `
      SELECT COALESCE(SUM(ii.quantity * ii.unit_cost_lyd),0) AS total_cost,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd),0) AS total_cost_usd
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      WHERE DATE(i.created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date AND i.type != 'Proforma'
    `,
        [from, to],
      );

      const expTotal = await query(
        `
      SELECT COALESCE(SUM(amount_lyd),0) AS total_expenses,
             COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end),0) AS total_expenses_usd
      FROM expenses
      WHERE DATE(created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date
    `,
        [from, to],
      );

      const byMethod = await query(
        `
      SELECT payment_method, COUNT(DISTINCT id)::int AS count,
             COALESCE(SUM(paid_lyd),0) AS total_lyd,
             COALESCE(SUM(paid_usd),0) AS total_usd
      FROM ${tenders}
      WHERE DATE(created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date
      GROUP BY payment_method ORDER BY total_lyd DESC
    `,
        [from, to],
      );

      const custPayByMethodProfit = await query(
        `
      SELECT payment_method, COUNT(*)::int AS count,
             COALESCE(SUM(amount_lyd),0) AS total_lyd,
             COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end),0) AS total_usd
      FROM customer_payments
      WHERE DATE(created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date
      GROUP BY payment_method ORDER BY total_lyd DESC
    `,
        [from, to],
      );

      // Revenue per day — invoices only (no JOIN)
      const byDay = await query(
        `
      SELECT DATE(created_at AT TIME ZONE 'UTC')::text AS date,
             COUNT(*)::int AS invoice_count,
             COALESCE(SUM(total_lyd + returned_lyd),0) AS revenue,
             COALESCE(SUM(total_usd + returned_usd),0) AS revenue_usd
      FROM invoices
      WHERE DATE(created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date AND type != 'Proforma'
      GROUP BY DATE(created_at AT TIME ZONE 'UTC')
      ORDER BY DATE(created_at AT TIME ZONE 'UTC') ASC
    `,
        [from, to],
      );

      // Cost per day — from invoice_items separately
      const costByDay = await query(
        `
      SELECT DATE(i.created_at AT TIME ZONE 'UTC')::text AS date,
             COALESCE(SUM(ii.quantity * ii.unit_cost_lyd),0) AS cost,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd),0) AS cost_usd
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      WHERE DATE(i.created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date AND i.type != 'Proforma'
      GROUP BY DATE(i.created_at AT TIME ZONE 'UTC')
    `,
        [from, to],
      );

      const expByDay = await query(
        `
      SELECT DATE(created_at AT TIME ZONE 'UTC')::text AS date,
             COALESCE(SUM(amount_lyd),0) AS expenses,
             COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end),0) AS expenses_usd
      FROM expenses
      WHERE DATE(created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date
      GROUP BY DATE(created_at AT TIME ZONE 'UTC')
    `,
        [from, to],
      );

      const txTotals = await query(
        `
      SELECT COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_lyd ELSE 0 END),0) AS total_in,
             COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_usd ELSE 0 END),0) AS total_in_usd,
             COALESCE(SUM(CASE WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN amount_lyd ELSE 0 END),0) AS total_out,
             COALESCE(SUM(CASE WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN amount_usd ELSE 0 END),0) AS total_out_usd
      FROM transactions
      WHERE ${independentCash} AND DATE(created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date
    `,
        [from, to],
      );

      const txByDay = await query(
        `
      SELECT DATE(created_at AT TIME ZONE 'UTC')::text AS date,
             COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_lyd ELSE 0 END),0) AS total_in,
             COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_usd ELSE 0 END),0) AS total_in_usd,
             COALESCE(SUM(CASE WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN amount_lyd ELSE 0 END),0) AS total_out,
             COALESCE(SUM(CASE WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN amount_usd ELSE 0 END),0) AS total_out_usd
      FROM transactions
      WHERE ${independentCash} AND DATE(created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date
      GROUP BY DATE(created_at AT TIME ZONE 'UTC')
    `,
        [from, to],
      );

      const topProducts = await query(
        `
      SELECT p.name,
             SUM(ii.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)) AS total_qty,
             COALESCE(SUM(ii.quantity * ii.unit_price_lyd),0) AS revenue,
             COALESCE(SUM(ii.quantity * ii.unit_price_usd),0) AS revenue_usd,
             COALESCE(SUM(ii.quantity * ii.unit_cost_lyd),0) AS cost,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd),0) AS cost_usd
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      JOIN products p ON ii.product_id = p.id
      WHERE DATE(i.created_at AT TIME ZONE 'UTC') BETWEEN $1::date AND $2::date AND i.type != 'Proforma'
      GROUP BY p.id, p.name ORDER BY revenue DESC LIMIT 20
    `,
        [from, to],
      );

      const expMap: Record<string, number> = {};
      const expUsdMap: Record<string, number> = {};
      for (const r of expByDay.rows as any[]) {
        expMap[r.date] = Number(r.expenses);
        expUsdMap[r.date] = Number(r.expenses_usd);
      }

      const costMap: Record<string, number> = {};
      const costUsdMap: Record<string, number> = {};
      for (const r of costByDay.rows as any[]) {
        costMap[r.date] = Number(r.cost);
        costUsdMap[r.date] = Number(r.cost_usd);
      }

      const txInMap: Record<string, number> = {};
      const txInUsdMap: Record<string, number> = {};
      const txOutMap: Record<string, number> = {};
      const txOutUsdMap: Record<string, number> = {};
      for (const r of txByDay.rows as any[]) {
        txInMap[r.date] = Number(r.total_in);
        txInUsdMap[r.date] = Number(r.total_in_usd);
        txOutMap[r.date] = Number(r.total_out);
        txOutUsdMap[r.date] = Number(r.total_out_usd);
      }

      const [profitSetting] = await db
        .select()
        .from(companySettingsTable)
        .where(eq(companySettingsTable.id, 1));
      const usdRate = Number((profitSetting as any)?.usd_exchange_rate || 7.0);

      // Invoices count at their original value on the sale day; returns come off on the day they happen
      const returnsMap = await returnsByDay(from, to, normalizePaymentMethod);
      const rangeReturns = sumReturns(returnsMap);
      const returnedItems = await returnedItemsByProduct(from, to);
      const totalRevenue = Number(totals.rows[0]?.total_revenue ?? 0) - rangeReturns.valueLyd;
      const totalRevenueUsd = Number(totals.rows[0]?.total_revenue_usd ?? 0) - rangeReturns.valueUsd;
      const totalPaid = Number(totals.rows[0]?.total_paid ?? 0) - rangeReturns.refundLyd;
      const totalPaidUsd = Number(totals.rows[0]?.total_paid_usd ?? 0) - rangeReturns.refundUsd;
      const totalCost = Number(costTotals.rows[0]?.total_cost ?? 0) - rangeReturns.costLyd;
      const totalCostUsd = Number(costTotals.rows[0]?.total_cost_usd ?? 0) - rangeReturns.costUsd;
      const totalExpenses = Number(expTotal.rows[0]?.total_expenses ?? 0);
      const totalExpensesUsd = Number(expTotal.rows[0]?.total_expenses_usd ?? (usdRate > 0 ? totalExpenses / usdRate : 0));
      const totalTransactionsIn = Number(txTotals.rows[0]?.total_in ?? 0);
      const totalTransactionsInUsd = Number(txTotals.rows[0]?.total_in_usd ?? 0);
      const totalTransactionsOut = Number(txTotals.rows[0]?.total_out ?? 0);
      const totalTransactionsOutUsd = Number(txTotals.rows[0]?.total_out_usd ?? 0);
      const grossProfit = totalRevenue - totalCost;
      const grossProfitUsd = totalRevenueUsd - totalCostUsd;
      const netProfit = totalRevenue - totalCost - totalExpenses;
      const netProfitUsd = totalRevenueUsd - totalCostUsd - totalExpensesUsd;

      const profitMethodMap: Record<
        string,
        { method: string; count: number; totalLyd: number; totalUsd: number }
      > = {
        CASH: { method: "CASH", count: 0, totalLyd: 0, totalUsd: 0 },
        BANK_TRANSFER: { method: "BANK_TRANSFER", count: 0, totalLyd: 0, totalUsd: 0 },
        BANK_CARD: { method: "BANK_CARD", count: 0, totalLyd: 0, totalUsd: 0 },
        CERTIFIED_CHECK: { method: "CERTIFIED_CHECK", count: 0, totalLyd: 0, totalUsd: 0 },
      };
      for (const r of byMethod.rows as any[]) {
        const m = normalizePaymentMethod(r.payment_method);
        const amt = Number(r.total_lyd || 0);
        const amtUsd = Number(r.total_usd || (usdRate > 0 ? amt / usdRate : 0));
        profitMethodMap[m].count += Number(r.count || 0);
        profitMethodMap[m].totalLyd += amt;
        profitMethodMap[m].totalUsd += amtUsd;
      }
      for (const r of custPayByMethodProfit.rows as any[]) {
        const m = normalizePaymentMethod(r.payment_method);
        const amt = Number(r.total_lyd || 0);
        const amtUsd = Number(r.total_usd != null && Number(r.total_usd) > 0 ? r.total_usd : (usdRate > 0 ? amt / usdRate : 0));
        profitMethodMap[m].count += Number(r.count || 0);
        profitMethodMap[m].totalLyd += amt;
        profitMethodMap[m].totalUsd += amtUsd;
      }

      for (const [m, v] of Object.entries(rangeReturns.refundByMethod)) {
        if (profitMethodMap[m]) {
          profitMethodMap[m].totalLyd -= v.lyd;
          profitMethodMap[m].totalUsd -= v.usd;
        }
      }
      // Days that only had returns still need a row
      const byDayRows = [...(byDay.rows as any[])];
      for (const d of returnsMap.keys()) {
        if (!byDayRows.some((r) => r.date === d)) byDayRows.push({ date: d, invoice_count: 0, revenue: 0, revenue_usd: 0 });
      }
      byDayRows.sort((a, b) => String(a.date).localeCompare(String(b.date)));

      res.json({
        from,
        to,
        usdRate,
        returnsLyd: rangeReturns.valueLyd,
        returnsCount: rangeReturns.count,
        refundsLyd: rangeReturns.refundLyd,
        invoiceCount: Number(totals.rows[0]?.invoice_count ?? 0),
        totalRevenue,
        totalRevenueUsd,
        totalPaid,
        totalPaidUsd,
        totalCost,
        totalCostUsd,
        grossProfit,
        grossProfitUsd,
        totalExpenses,
        totalExpensesUsd,
        totalTransactionsIn,
        totalTransactionsInUsd,
        totalTransactionsOut,
        totalTransactionsOutUsd,
        netProfit,
        netProfitUsd,
        byMethod: Object.values(profitMethodMap),
        byDay: byDayRows.map((r) => {
          const ret = returnsMap.get(r.date);
          const rev = Number(r.revenue) - (ret?.valueLyd ?? 0);
          const revUsd = Number(r.revenue_usd || 0) - (ret?.valueUsd ?? 0);
          const cost = (costMap[r.date] ?? 0) - (ret?.costLyd ?? 0);
          const costUsd = (costUsdMap[r.date] ?? 0) - (ret?.costUsd ?? 0);
          const exp = expMap[r.date] ?? 0;
          const expUsd = expUsdMap[r.date] ?? (usdRate > 0 ? exp / usdRate : 0);
          const txIn = txInMap[r.date] ?? 0;
          const txInUsd = txInUsdMap[r.date] ?? 0;
          const txOut = txOutMap[r.date] ?? 0;
          const txOutUsd = txOutUsdMap[r.date] ?? 0;
          const gp = rev - cost;
          const gpUsd = revUsd - costUsd;
          const np = rev - cost - exp;
          const npUsd = revUsd - costUsd - expUsd;
          return {
            date: r.date,
            invoiceCount: Number(r.invoice_count),
            revenue: rev,
            revenueUsd: revUsd,
            cost,
            costUsd,
            grossProfit: gp,
            grossProfitUsd: gpUsd,
            expenses: exp,
            expensesUsd: expUsd,
            transactionsIn: txIn,
            transactionsInUsd: txInUsd,
            transactionsOut: txOut,
            transactionsOutUsd: txOutUsd,
            netProfit: np,
            netProfitUsd: npUsd,
          };
        }),
        topProducts: (topProducts.rows as any[]).map((r) => {
          const ret = returnedItems.get(r.name) ?? { qty: 0, revenue: 0, revenueUsd: 0, cost: 0, costUsd: 0 };
          const rev = Number(r.revenue) - ret.revenue;
          const revUsd = Number(r.revenue_usd || 0) - ret.revenueUsd;
          const cost = Number(r.cost) - ret.cost;
          const costUsd = Number(r.cost_usd || 0) - ret.costUsd;
          const prof = rev - cost;
          const profUsd = revUsd - costUsd;
          return {
            name: r.name,
            totalQty: Number(r.total_qty) - ret.qty,
            revenue: rev,
            revenueUsd: revUsd,
            cost: cost,
            costUsd: costUsd,
            profit: prof,
            profitUsd: profUsd,
          };
        }),
      });
    } catch (err) {
      req.log.error({ err }, "Profit report error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.get(
  "/finance/customer-debts",
  requireAuth,
  requirePermission("finance", "reports"),
  async (req, res) => {
    try {
      // All customers with true remaining debt = total_lyd - paid_lyd - customer_payments
      const customers = await query(`
      SELECT
        c.id,
        c.name,
        c.phone,
        COUNT(i.id)::int AS invoice_count,
        COALESCE(SUM(i.total_lyd), 0) AS total_lyd,
        COALESCE(SUM(i.total_usd), 0) AS total_usd,
        COALESCE(SUM(i.paid_lyd), 0) AS paid_lyd,
        COALESCE(SUM(i.paid_usd), 0) AS paid_usd,
        COALESCE((SELECT SUM(cp.amount_lyd) FROM customer_payments cp WHERE cp.customer_id = c.id), 0) AS customer_payments_lyd,
        GREATEST(
          COALESCE(SUM(i.total_lyd), 0)
          - COALESCE(SUM(i.paid_lyd), 0)
          - COALESCE((SELECT SUM(cp.amount_lyd) FROM customer_payments cp WHERE cp.customer_id = c.id), 0),
          0
        ) AS debt_lyd,
        MAX(i.created_at) AS last_invoice_at
      FROM customers c
      LEFT JOIN invoices i ON i.customer_id = c.id AND i.type != 'Proforma'
      WHERE c.is_general = 0
      GROUP BY c.id, c.name, c.phone
      HAVING GREATEST(
        COALESCE(SUM(i.total_lyd), 0)
        - COALESCE(SUM(i.paid_lyd), 0)
        - COALESCE((SELECT SUM(cp.amount_lyd) FROM customer_payments cp WHERE cp.customer_id = c.id), 0),
        0
      ) > 0
      ORDER BY debt_lyd DESC
    `);

      // Summary totals including customer_payments
      const summary = await query(`
      SELECT
        COUNT(*)::int AS debtor_count,
        COALESCE(SUM(total_lyd), 0) AS total_lyd,
        COALESCE(SUM(total_usd), 0) AS total_usd,
        COALESCE(SUM(paid_lyd + customer_payments_lyd), 0) AS paid_lyd,
        COALESCE(SUM(paid_usd), 0) AS paid_usd,
        COALESCE(SUM(debt_lyd), 0) AS debt_lyd
      FROM (
        SELECT
          c.id,
          COALESCE(SUM(i.total_lyd), 0) AS total_lyd,
          COALESCE(SUM(i.total_usd), 0) AS total_usd,
          COALESCE(SUM(i.paid_lyd), 0) AS paid_lyd,
          COALESCE(SUM(i.paid_usd), 0) AS paid_usd,
          COALESCE((SELECT SUM(cp.amount_lyd) FROM customer_payments cp WHERE cp.customer_id = c.id), 0) AS customer_payments_lyd,
          GREATEST(
            COALESCE(SUM(i.total_lyd), 0)
            - COALESCE(SUM(i.paid_lyd), 0)
            - COALESCE((SELECT SUM(cp.amount_lyd) FROM customer_payments cp WHERE cp.customer_id = c.id), 0),
            0
          ) AS debt_lyd
        FROM customers c
        LEFT JOIN invoices i ON i.customer_id = c.id AND i.type != 'Proforma'
        WHERE c.is_general = 0
        GROUP BY c.id
        HAVING GREATEST(
          COALESCE(SUM(i.total_lyd), 0)
          - COALESCE(SUM(i.paid_lyd), 0)
          - COALESCE((SELECT SUM(cp.amount_lyd) FROM customer_payments cp WHERE cp.customer_id = c.id), 0),
          0
        ) > 0
      ) sub
    `);

      const [debtSetting] = await db
        .select()
        .from(companySettingsTable)
        .where(eq(companySettingsTable.id, 1));
      const usdRate = Number((debtSetting as any)?.usd_exchange_rate || 7.0);

      const summaryTotalLyd = Number(summary.rows[0]?.total_lyd ?? 0);
      const summaryTotalUsd = Number(summary.rows[0]?.total_usd ?? (usdRate > 0 ? summaryTotalLyd / usdRate : 0));
      const summaryPaidLyd = Number(summary.rows[0]?.paid_lyd ?? 0);
      const summaryDebtLyd = Number(summary.rows[0]?.debt_lyd ?? 0);
      const debtUsd = await customerDebtsUsd();
      const summaryDebtUsd = (customers.rows as any[]).reduce((s, r) => s + (debtUsd.get(Number(r.id)) ?? 0), 0);

      res.json({
        usdRate,
        customers: customers.rows.map((r: any) => {
          const tLyd = Number(r.total_lyd);
          const tUsd = Number(r.total_usd || (usdRate > 0 ? tLyd / usdRate : 0));
          const pLyd = Number(r.paid_lyd) + Number(r.customer_payments_lyd);
          const dLyd = Number(r.debt_lyd);
          const dUsd = debtUsd.get(Number(r.id)) ?? 0; // each open sale at the dollar of its own day
          const pUsd = Math.max(0, tUsd - dUsd);
          return {
            id: r.id,
            name: r.name,
            phone: r.phone ?? null,
            invoiceCount: r.invoice_count,
            totalLyd: tLyd,
            totalUsd: tUsd,
            paidLyd: pLyd,
            paidUsd: pUsd,
            debtLyd: dLyd,
            debtUsd: dUsd,
            lastInvoiceAt: r.last_invoice_at,
          };
        }),
        summary: {
          debtorCount: Number(summary.rows[0]?.debtor_count ?? 0),
          totalLyd: summaryTotalLyd,
          totalUsd: summaryTotalUsd,
          paidLyd: summaryPaidLyd,
          paidUsd: Math.max(0, summaryTotalUsd - summaryDebtUsd),
          debtLyd: summaryDebtLyd,
          debtUsd: summaryDebtUsd,
        },
      });
    } catch (err) {
      req.log.error({ err }, "Customer debts error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.get(
  "/finance/customer-invoices/:customerId",
  requireAuth,
  requirePermission("finance", "reports"),
  async (req, res) => {
    try {
      const customerId = Number(req.params.customerId);
      if (!Number.isInteger(customerId)) {
        res.status(400).json({ error: "Invalid id" });
        return;
      }
      const invoices = await query(
        `
      SELECT i.id, i.total_lyd, i.paid_lyd,
             COALESCE(i.total_usd, 0) AS total_usd,
             COALESCE(i.paid_usd, 0) AS paid_usd,
             COALESCE(i.exchange_rate, 7.0) AS exchange_rate,
             i.payment_method, i.status, i.created_at, i.type
      FROM invoices i
      WHERE i.customer_id = $1
      ORDER BY i.created_at ASC
    `,
        [customerId],
      );

      const payRes = await query(
        `SELECT COALESCE(SUM(amount_lyd), 0) AS total FROM customer_payments WHERE customer_id = $1`,
        [customerId],
      );
      let remPay = Number((payRes.rows[0] as any)?.total ?? 0);
      const settle = await settlementsByInvoice([customerId]);

      const processed = (invoices.rows as any[]).map((r: any) => {
        const total = Number(r.total_lyd ?? 0);
        const paidAtSale = Number(r.paid_lyd ?? 0);
        const unpaid = Math.max(0, total - paidAtSale);
        let alloc = 0;
        if (r.type !== "Proforma" && unpaid > 0 && remPay > 0) {
          alloc = Math.min(unpaid, remPay);
          remPay -= alloc;
        }
        let effPaid = Math.min(total, paidAtSale + alloc);
        let effStatus = r.status;
        if (r.type !== "Proforma") {
          if (effPaid >= total && total > 0) effStatus = "PAID";
          else if (effPaid > 0 && effPaid < total) effStatus = "PARTIAL";
          else if (effPaid === 0 && total > 0) effStatus = "UNPAID";
        }
        const remaining = r.type === "Proforma" ? 0 : Math.max(0, total - effPaid);
        const rate = Number(r.exchange_rate || 7.0);
        const totalUsd = Number(r.total_usd || (rate > 0 ? total / rate : 0));
        // Derive from the effective LYD paid so later customer payments are reflected in USD too
        const paidUsd = rate > 0 ? effPaid / rate : 0;
        const remainingUsd = r.type === "Proforma" ? 0 : Math.max(0, totalUsd - paidUsd);
        return {
          id: r.id,
          totalLyd: total,
          totalUsd,
          paidLyd: effPaid,
          paidUsd,
          remainingLyd: remaining,
          remainingUsd,
          exchangeRate: rate,
          paymentMethod: r.payment_method,
          status: effStatus,
          type: r.type,
          createdAt: safeIsoString(r.created_at),
          ...(settle.get(Number(r.id)) ?? { settlements: [], paidMethods: [] }),
        };
      });

      processed.reverse();
      res.json({ invoices: processed });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Customer invoices error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Monthly report: revenue / cost / expenses per month for a given year ── */
router.get(
  "/finance/monthly-report",
  requireAuth,
  requirePermission("finance", "reports"),
  async (req, res) => {
    try {
      const year = parseInt(
        (req.query.year as string) || String(new Date().getFullYear()),
      );
      if (isNaN(year)) {
        res.status(400).json({ error: "Invalid year" });
        return;
      }

      const revenue = await query(
        `
      SELECT EXTRACT(MONTH FROM created_at AT TIME ZONE 'UTC')::int AS month,
             COALESCE(SUM(total_lyd + returned_lyd),0) AS revenue,
             COALESCE(SUM(total_usd + returned_usd),0) AS revenue_usd,
             COUNT(*)::int AS invoice_count
      FROM invoices
      WHERE EXTRACT(YEAR FROM created_at AT TIME ZONE 'UTC') = $1 AND type != 'Proforma'
      GROUP BY month ORDER BY month
    `,
        [year],
      );

      const cost = await query(
        `
      SELECT EXTRACT(MONTH FROM i.created_at AT TIME ZONE 'UTC')::int AS month,
             COALESCE(SUM(ii.quantity * ii.unit_cost_lyd),0) AS cost,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd),0) AS cost_usd
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      WHERE EXTRACT(YEAR FROM i.created_at AT TIME ZONE 'UTC') = $1 AND i.type != 'Proforma'
      GROUP BY month
    `,
        [year],
      );

      const expenses = await query(
        `
      SELECT EXTRACT(MONTH FROM created_at AT TIME ZONE 'UTC')::int AS month,
             COALESCE(SUM(amount_lyd),0) AS expenses,
             COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end),0) AS expenses_usd
      FROM expenses
      WHERE EXTRACT(YEAR FROM created_at AT TIME ZONE 'UTC') = $1
      GROUP BY month
    `,
        [year],
      );

      const txMonthly = await query(
        `
      SELECT EXTRACT(MONTH FROM created_at AT TIME ZONE 'UTC')::int AS month,
             COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_lyd ELSE 0 END),0) AS total_in,
             COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_usd ELSE 0 END),0) AS total_in_usd,
             COALESCE(SUM(CASE WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN amount_lyd ELSE 0 END),0) AS total_out,
             COALESCE(SUM(CASE WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN amount_usd ELSE 0 END),0) AS total_out_usd
      FROM transactions
      WHERE ${independentCash} AND EXTRACT(YEAR FROM created_at AT TIME ZONE 'UTC') = $1
      GROUP BY month
    `,
        [year],
      );

      const expCats = await query(
        `
      SELECT category, COALESCE(SUM(amount_lyd),0) AS total,
             COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end),0) AS total_usd
      FROM expenses
      WHERE EXTRACT(YEAR FROM created_at AT TIME ZONE 'UTC') = $1
      GROUP BY category ORDER BY total DESC
    `,
        [year],
      );

      const [monthSetting] = await db
        .select()
        .from(companySettingsTable)
        .where(eq(companySettingsTable.id, 1));
      const usdRate = Number((monthSetting as any)?.usd_exchange_rate || 7.0);

      const costMap: Record<number, number> = {};
      const costUsdMap: Record<number, number> = {};
      for (const r of cost.rows as any[]) {
        costMap[r.month] = Number(r.cost);
        costUsdMap[r.month] = Number(r.cost_usd);
      }
      const expMap: Record<number, number> = {};
      const expUsdMap: Record<number, number> = {};
      for (const r of expenses.rows as any[]) {
        expMap[r.month] = Number(r.expenses);
        expUsdMap[r.month] = Number(r.expenses_usd);
      }
      const txInMap: Record<number, number> = {};
      const txInUsdMap: Record<number, number> = {};
      const txOutMap: Record<number, number> = {};
      const txOutUsdMap: Record<number, number> = {};
      for (const r of txMonthly.rows as any[]) {
        txInMap[r.month] = Number(r.total_in);
        txInUsdMap[r.month] = Number(r.total_in_usd);
        txOutMap[r.month] = Number(r.total_out);
        txOutUsdMap[r.month] = Number(r.total_out_usd);
      }

      const MONTHS = [
        "يناير",
        "فبراير",
        "مارس",
        "أبريل",
        "مايو",
        "يونيو",
        "يوليو",
        "أغسطس",
        "سبتمبر",
        "أكتوبر",
        "نوفمبر",
        "ديسمبر",
      ];

      // Build all 12 months (fill zeros for months with no data)
      const revenueMap: Record<
        number,
        { revenue: number; revenueUsd: number; invoiceCount: number }
      > = {};
      for (const r of revenue.rows as any[])
        revenueMap[r.month] = {
          revenue: Number(r.revenue),
          revenueUsd: Number(r.revenue_usd),
          invoiceCount: Number(r.invoice_count),
        };

      // Returns come off in the month they happen
      const yearReturns = await returnsByDay(`${year}-01-01`, `${year}-12-31`);
      const byMonth = Array.from({ length: 12 }, (_, i) => {
        const m = i + 1;
        const ret = sumReturns(yearReturns, `${year}-${String(m).padStart(2, "0")}`);
        const rev = (revenueMap[m]?.revenue ?? 0) - ret.valueLyd;
        const revUsd = (revenueMap[m]?.revenueUsd ?? 0) - ret.valueUsd;
        const c = (costMap[m] ?? 0) - ret.costLyd;
        const cUsd = (costUsdMap[m] ?? 0) - ret.costUsd;
        const exp = expMap[m] ?? 0;
        const expUsd = expUsdMap[m] ?? (usdRate > 0 ? exp / usdRate : 0);
        const txIn = txInMap[m] ?? 0;
        const txInUsd = txInUsdMap[m] ?? 0;
        const txOut = txOutMap[m] ?? 0;
        const txOutUsd = txOutUsdMap[m] ?? 0;
        const gp = rev - c;
        const gpUsd = revUsd - cUsd;
        const np = rev - c - exp;
        const npUsd = revUsd - cUsd - expUsd;
        return {
          month: m,
          monthName: MONTHS[i],
          invoiceCount: revenueMap[m]?.invoiceCount ?? 0,
          revenue: rev,
          revenueUsd: revUsd,
          cost: c,
          costUsd: cUsd,
          grossProfit: gp,
          grossProfitUsd: gpUsd,
          expenses: exp,
          expensesUsd: expUsd,
          transactionsIn: txIn,
          transactionsInUsd: txInUsd,
          transactionsOut: txOut,
          transactionsOutUsd: txOutUsd,
          netProfit: np,
          netProfitUsd: npUsd,
        };
      });

      const totalRevenue = byMonth.reduce((s, r) => s + r.revenue, 0);
      const totalRevenueUsd = byMonth.reduce((s, r) => s + r.revenueUsd, 0);
      const totalCost = byMonth.reduce((s, r) => s + r.cost, 0);
      const totalCostUsd = byMonth.reduce((s, r) => s + r.costUsd, 0);
      const totalExpenses = byMonth.reduce((s, r) => s + r.expenses, 0);
      const totalExpensesUsd = byMonth.reduce((s, r) => s + r.expensesUsd, 0);
      const totalTransactionsIn = byMonth.reduce((s, r) => s + (r.transactionsIn || 0), 0);
      const totalTransactionsInUsd = byMonth.reduce((s, r) => s + (r.transactionsInUsd || 0), 0);
      const totalTransactionsOut = byMonth.reduce((s, r) => s + (r.transactionsOut || 0), 0);
      const totalTransactionsOutUsd = byMonth.reduce((s, r) => s + (r.transactionsOutUsd || 0), 0);
      const netProfit = byMonth.reduce((s, r) => s + r.netProfit, 0);
      const netProfitUsd = byMonth.reduce((s, r) => s + r.netProfitUsd, 0);

      res.json({
        year,
        usdRate,
        byMonth,
        totalRevenue,
        totalRevenueUsd,
        totalCost,
        totalCostUsd,
        totalExpenses,
        totalExpensesUsd,
        totalTransactionsIn,
        totalTransactionsInUsd,
        totalTransactionsOut,
        totalTransactionsOutUsd,
        netProfit,
        netProfitUsd,
        expensesByCategory: (expCats.rows as any[]).map((r) => ({
          category: r.category,
          total: Number(r.total),
          totalUsd: Number(r.total_usd),
        })),
      });
    } catch (err) {
      req.log.error({ err }, "Monthly report error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Yearly report: revenue / cost / expenses per year ── */
router.get(
  "/finance/yearly-report",
  requireAuth,
  requirePermission("finance", "reports"),
  async (req, res) => {
    try {
      const [yearSetting] = await db
        .select()
        .from(companySettingsTable)
        .where(eq(companySettingsTable.id, 1));
      const usdRate = Number((yearSetting as any)?.usd_exchange_rate || 7.0);

      const revenue = await query(`
      SELECT EXTRACT(YEAR FROM created_at AT TIME ZONE 'UTC')::int AS year,
             COALESCE(SUM(total_lyd + returned_lyd),0) AS revenue,
             COALESCE(SUM(total_usd + returned_usd),0) AS revenue_usd,
             COUNT(*)::int AS invoice_count
      FROM invoices
      WHERE type != 'Proforma'
      GROUP BY year ORDER BY year
    `);

      const cost = await query(`
      SELECT EXTRACT(YEAR FROM i.created_at AT TIME ZONE 'UTC')::int AS year,
             COALESCE(SUM(ii.quantity * ii.unit_cost_lyd),0) AS cost,
             COALESCE(SUM(ii.quantity * ii.unit_cost_usd),0) AS cost_usd
      FROM invoice_items ii
      JOIN invoices i ON ii.invoice_id = i.id
      WHERE i.type != 'Proforma'
      GROUP BY year
    `);

      const expenses = await query(`
      SELECT EXTRACT(YEAR FROM created_at AT TIME ZONE 'UTC')::int AS year,
             COALESCE(SUM(amount_lyd),0) AS expenses,
             COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end),0) AS expenses_usd
      FROM expenses
      GROUP BY year
    `);

      const txYearly = await query(`
      SELECT EXTRACT(YEAR FROM created_at AT TIME ZONE 'UTC')::int AS year,
             COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_lyd ELSE 0 END),0) AS total_in,
             COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_usd ELSE 0 END),0) AS total_in_usd,
             COALESCE(SUM(CASE WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN amount_lyd ELSE 0 END),0) AS total_out,
             COALESCE(SUM(CASE WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN amount_usd ELSE 0 END),0) AS total_out_usd
      FROM transactions
      WHERE ${independentCash}
      GROUP BY year
    `);

      const costMap: Record<number, number> = {};
      const costUsdMap: Record<number, number> = {};
      for (const r of cost.rows as any[]) {
        costMap[r.year] = Number(r.cost);
        costUsdMap[r.year] = Number(r.cost_usd);
      }
      const expMap: Record<number, number> = {};
      const expUsdMap: Record<number, number> = {};
      for (const r of expenses.rows as any[]) {
        expMap[r.year] = Number(r.expenses);
        expUsdMap[r.year] = Number(r.expenses_usd);
      }
      const txInMap: Record<number, number> = {};
      const txInUsdMap: Record<number, number> = {};
      const txOutMap: Record<number, number> = {};
      const txOutUsdMap: Record<number, number> = {};
      for (const r of txYearly.rows as any[]) {
        txInMap[r.year] = Number(r.total_in);
        txInUsdMap[r.year] = Number(r.total_in_usd);
        txOutMap[r.year] = Number(r.total_out);
        txOutUsdMap[r.year] = Number(r.total_out_usd);
      }

      // Returns come off in the year they happen
      const allReturns = await returnsByDay("0000-01-01", "9999-12-31");
      const byYear = (revenue.rows as any[]).map((r) => {
        const ret = sumReturns(allReturns, String(r.year));
        const rev = Number(r.revenue) - ret.valueLyd;
        const revUsd = Number(r.revenue_usd || 0) - ret.valueUsd;
        const c = (costMap[r.year] ?? 0) - ret.costLyd;
        const cUsd = (costUsdMap[r.year] ?? 0) - ret.costUsd;
        const exp = expMap[r.year] ?? 0;
        const expUsd = expUsdMap[r.year] ?? (usdRate > 0 ? exp / usdRate : 0);
        const txIn = txInMap[r.year] ?? 0;
        const txInUsd = txInUsdMap[r.year] ?? 0;
        const txOut = txOutMap[r.year] ?? 0;
        const txOutUsd = txOutUsdMap[r.year] ?? 0;
        const gp = rev - c;
        const gpUsd = revUsd - cUsd;
        const np = rev - c - exp;
        const npUsd = revUsd - cUsd - expUsd;
        return {
          year: r.year,
          invoiceCount: Number(r.invoice_count),
          revenue: rev,
          revenueUsd: revUsd,
          cost: c,
          costUsd: cUsd,
          grossProfit: gp,
          grossProfitUsd: gpUsd,
          expenses: exp,
          expensesUsd: expUsd,
          transactionsIn: txIn,
          transactionsInUsd: txInUsd,
          transactionsOut: txOut,
          transactionsOutUsd: txOutUsd,
          netProfit: np,
          netProfitUsd: npUsd,
        };
      });

      res.json({ usdRate, byYear });
    } catch (err) {
      req.log.error({ err }, "Yearly report error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ─────────────── Multi-Vaults & Bank Accounts ─────────────── */

router.get("/finance/vaults", requireAuth, requirePermission("finance", "can_manage_vaults"), async (req, res) => {
  try {
    const vaultsRes = await sqliteClient.execute("SELECT * FROM vaults ORDER BY id ASC");
    res.json(vaultsRes.rows);
  } catch (err) {
    req.log.error({ err }, "List vaults error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/finance/vaults", requireAuth, requirePermission("finance", "can_manage_vaults"), async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    if (!name) {
      res.status(400).json({ error: "اسم الخزينة أو الحساب مطلوب" });
      return;
    }
    const type = String(req.body.type || "MAIN_VAULT");
    const currency = String(req.body.currency || "LYD");
    const initialBalance = Number(req.body.balance || 0);
    if (!Number.isFinite(initialBalance) || Math.abs(initialBalance) > MAX_AMOUNT) {
      res.status(400).json({ error: "الرصيد الافتتاحي غير صحيح", code: "INVALID_AMOUNT" });
      return;
    }
    const notes = String(req.body.notes || "");

    const insertRes = await sqliteClient.execute({
      sql: "INSERT INTO vaults (name, type, currency, balance, is_default, notes) VALUES (?, ?, ?, ?, 0, ?) RETURNING *",
      args: [name, type, currency, initialBalance, notes],
    });
    const created = insertRes.rows[0];

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "vault_created",
      entityType: "vault",
      entityId: Number((created as any).id),
      description: `إنشاء حساب/خزينة جديدة: "${name}" — رصيد افتتاحي: ${initialBalance.toLocaleString("ar-LY")} ${currency}`,
    });

    res.status(201).json(created);
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create vault error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/finance/vaults/transfer", requireAuth, requirePermission("finance", "can_manage_vaults"), async (req, res) => {
  try {
    const fromId = Number(req.body.fromVaultId);
    const toId = Number(req.body.toVaultId);
    const amount = Number(req.body.amount || 0);
    const notes = String(req.body.notes || "").trim();
    const currency = String(req.body.currency || "LYD").toUpperCase();

    if (!fromId || !toId || fromId === toId) {
      res.status(400).json({ error: "يرجى اختيار خزينتين مختلفتين للتحويل" });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
      res.status(400).json({ error: "مبلغ التحويل يجب أن يكون أكبر من صفر" });
      return;
    }
    // Both vaults must exist: updating a missing id does nothing, so money would appear or vanish
    const vaultRows = Number.isInteger(fromId) && Number.isInteger(toId)
      ? ((await sqliteClient.execute({ sql: "SELECT id, currency FROM vaults WHERE id IN (?, ?)", args: [fromId, toId] })).rows as any[])
      : [];
    const fromVault = vaultRows.find((v) => Number(v.id) === fromId);
    const toVault = vaultRows.find((v) => Number(v.id) === toId);
    if (!fromVault || !toVault) {
      res.status(404).json({ error: "الخزينة غير موجودة", code: "VAULT_NOT_FOUND" });
      return;
    }

    const bodyRate = Number(req.body.exchangeRate);
    const currentRate = Number.isFinite(bodyRate) && bodyRate > 0 ? bodyRate : await getCurrentRate();
    // `amount` is in `currency`; each vault moves by that amount in its own currency (dollar rate for LYD <-> USD)
    const inVaultCurrency = (vaultCurrency: unknown) => {
      const vc = String(vaultCurrency || "LYD").toUpperCase();
      if (vc === currency) return amount;
      if (currency === "LYD" && vc === "USD") return currentRate > 0 ? round2(amount / currentRate) : NaN;
      if (currency === "USD" && vc === "LYD") return round2(amount * currentRate);
      return NaN;
    };
    const fromAmount = inVaultCurrency(fromVault.currency);
    const toAmount = inVaultCurrency(toVault.currency);
    if (!(fromAmount > 0) || !(toAmount > 0)) {
      res.status(400).json({ error: "لا يمكن التحويل بين هاتين العملتين", code: "CURRENCY_MISMATCH" });
      return;
    }

    const transferNum = `TRF-${Date.now().toString().slice(-6)}`;
    const createdBy = req.user?.username ?? "admin";
    const nowIso = new Date().toISOString();

    // Atomic update of from-vault, to-vault, and insert transfer record
    await sqliteClient.batch(
      [
        {
          sql: "UPDATE vaults SET balance = balance - ? WHERE id = ?",
          args: [fromAmount, fromId],
        },
        {
          sql: "UPDATE vaults SET balance = balance + ? WHERE id = ?",
          args: [toAmount, toId],
        },
        {
          sql: `INSERT INTO vault_transfers (transfer_number, from_vault_id, to_vault_id, amount, currency, exchange_rate, notes, created_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [transferNum, fromId, toId, amount, currency, currentRate, notes, createdBy, nowIso],
        },
        // Taking cash out of a drawer during its shift is not the cashier's shortage
        ...(await shiftMovesSql(fromId, -fromAmount, `تحويل إلى خزينة أخرى ${transferNum}`, req.user?.userId)),
        ...(await shiftMovesSql(toId, toAmount, `تحويل من خزينة أخرى ${transferNum}`, req.user?.userId)),
      ],
      "write"
    );

    void logAudit({
      userId: req.user?.userId,
      username: createdBy,
      action: "vault_transfer",
      entityType: "vault_transfer",
      description: `تحويل سيولة: ${amount.toLocaleString("ar-LY")} ${currency} من خزانة #${fromId} إلى خزانة #${toId} — إيصال: ${transferNum}`,
      metadata: { fromId, toId, amount, currency, fromAmount, toAmount, exchangeRate: currentRate, transferNum, notes },
    });

    res.status(201).json({ success: true, transferNumber: transferNum, fromAmount, toAmount });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Vault transfer error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/finance/vault-transfers", requireAuth, requirePermission("finance"), async (req, res) => {
  try {
    const listRes = await sqliteClient.execute(`
      SELECT vt.*,
             vf.name as from_vault_name,
             vtgt.name as to_vault_name
      FROM vault_transfers vt
      LEFT JOIN vaults vf ON vf.id = vt.from_vault_id
      LEFT JOIN vaults vtgt ON vtgt.id = vt.to_vault_id
      ORDER BY vt.id DESC
      LIMIT 100
    `);
    res.json(listRes.rows);
  } catch (err) {
    req.log.error({ err }, "List vault transfers error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Cash Flow Statement ─────────────── */

router.get("/finance/cash-flow", requireAuth, requirePermission("finance", "reports", "can_view_cash_flow"), async (req, res) => {
  try {
    const startDate = String(req.query.startDate || req.query.from || today());
    const endDate = String(req.query.endDate || req.query.to || today());
    const usdRate = await getCurrentRate();

    // 1. Inflows from Cash Invoices
    const cashSalesRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(paid_lyd + refunded_lyd), 0) AS total_gross_cash,
               COALESCE(SUM(case when paid_usd > 0 then paid_usd + refunded_usd when exchange_rate > 0 then (paid_lyd + refunded_lyd) / exchange_rate else 0 end), 0) AS total_gross_cash_usd
        FROM invoices
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
          AND payment_method = 'CASH' AND type != 'Proforma'
      `,
      args: [startDate, endDate],
    });

    // Multi-tender split payment portions (cash & non-cash breakdown)
    const splitPayRes = await sqliteClient.execute({
      sql: `
        SELECT ip.payment_method,
               COALESCE(SUM(ip.amount_lyd), 0) AS amount_lyd,
               COALESCE(SUM(CASE WHEN i.exchange_rate > 0 THEN ip.amount_lyd / i.exchange_rate ELSE 0 END), 0) AS amount_usd
        FROM invoice_payments ip
        JOIN invoices i ON i.id = ip.invoice_id
        WHERE ${localDate("i.created_at")} >= ? AND ${localDate("i.created_at")} <= ?
          AND i.payment_method = 'MULTI' AND i.type != 'Proforma'
        GROUP BY ip.payment_method
      `,
      args: [startDate, endDate],
    });

    const splitCashRow = (splitPayRes.rows as any[]).find((r) => normalizePaymentMethod(r.payment_method) === "CASH");
    const splitCashLyd = Number(splitCashRow?.amount_lyd || 0);
    const splitCashUsd = Number(splitCashRow?.amount_usd || 0);

    // Returns on cash invoices
    const dayReturns = sumReturns(await returnsByDay(startDate, endDate, normalizePaymentMethod));
    const cashRefundsLyd = round2(dayReturns.refundByMethod.CASH?.lyd ?? 0);
    const cashRefundsUsd = round2(dayReturns.refundByMethod.CASH?.usd ?? 0);

    const grossCashSalesLyd = round2(Number((cashSalesRes.rows[0] as any)?.total_gross_cash || 0) + splitCashLyd);
    const grossCashSalesUsd = round2(Number((cashSalesRes.rows[0] as any)?.total_gross_cash_usd || 0) + splitCashUsd);

    const netCashSalesLyd = round2(grossCashSalesLyd - cashRefundsLyd);
    const netCashSalesUsd = round2(grossCashSalesUsd - cashRefundsUsd);

    // 2. Inflows from Customer Debt Cash Payments
    const debtCashRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(amount_lyd), 0) AS total_debt_cash,
               COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end), 0) AS total_debt_cash_usd
        FROM customer_payments
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
          AND payment_method = 'CASH'
      `,
      args: [startDate, endDate],
    });
    const debtCashLyd = Number((debtCashRes.rows[0] as any)?.total_debt_cash || 0);
    const debtCashUsd = Number((debtCashRes.rows[0] as any)?.total_debt_cash_usd || 0);

    // 3. Inflows from Transactions (IN / إيرادات / فائض كاشير). CASH_IN / CASH_OUT rows are written
    // next to a source document (payment, deletion refund, expense...) that is already counted from
    // its own table, so they are left out here; the cash moves that have no other document are
    // read from their own tables below (POS cash moves, salary advances, landed costs).
    const txInRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(amount_lyd), 0) AS total_tx_in,
               COALESCE(SUM(amount_usd), 0) AS total_tx_in_usd
        FROM transactions
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
          AND (type = 'IN' OR type = 'فائض كاشير' OR type = 'INCOME')
      `,
      args: [startDate, endDate],
    });
    const posMovesRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(CASE WHEN type = 'IN' THEN amount_lyd ELSE 0 END), 0) AS cash_in,
               COALESCE(SUM(CASE WHEN type = 'OUT' THEN amount_lyd ELSE 0 END), 0) AS cash_out,
               COALESCE(SUM(CASE WHEN type = 'IN' THEN amount_lyd / ${rateAtSql("pos_cash_moves.created_at")} ELSE 0 END), 0) AS cash_in_usd,
               COALESCE(SUM(CASE WHEN type = 'OUT' THEN amount_lyd / ${rateAtSql("pos_cash_moves.created_at")} ELSE 0 END), 0) AS cash_out_usd
        FROM pos_cash_moves
        WHERE COALESCE(source_kind, '') != 'document' -- counted from the document that moved the cash
          AND ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
      `,
      args: [startDate, endDate],
    });
    const posCashInLyd = Number((posMovesRes.rows[0] as any)?.cash_in || 0);
    const posCashOutLyd = Number((posMovesRes.rows[0] as any)?.cash_out || 0);
    const txInLyd = Number((txInRes.rows[0] as any)?.total_tx_in || 0) + posCashInLyd;
    const txInUsd = Number((txInRes.rows[0] as any)?.total_tx_in_usd || 0) + Number((posMovesRes.rows[0] as any)?.cash_in_usd || 0);

    // Non-cash electronic collections (Bank Cards, Transfers, Checks — single + split tenders)
    const nonCashRes = await sqliteClient.execute({
      sql: `
        SELECT payment_method,
               COALESCE(SUM(paid_lyd), 0) AS amount_lyd,
               COALESCE(SUM(case when paid_usd > 0 then paid_usd when exchange_rate > 0 then paid_lyd / exchange_rate else 0 end), 0) AS amount_usd
        FROM invoices
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
          AND payment_method != 'CASH' AND payment_method != 'MULTI' AND type != 'Proforma'
        GROUP BY payment_method
      `,
      args: [startDate, endDate],
    });
    const nonCashTotalFor = (method: string) => {
      const single = Number((nonCashRes.rows as any[]).find((r) => r.payment_method === method)?.amount_lyd || 0);
      const split = Number((splitPayRes.rows as any[]).find((r) => normalizePaymentMethod(r.payment_method) === method)?.amount_lyd || 0);
      return single + split;
    };
    const cardSalesLyd = nonCashTotalFor("BANK_CARD");
    const transferSalesLyd = nonCashTotalFor("BANK_TRANSFER");
    const checkSalesLyd = nonCashTotalFor("CERTIFIED_CHECK");

    // Total Operating Inflows (Gross cash sales + customer collections + manual deposits)
    // cashRefundsLyd is accounted for under outflows, ensuring zero double-deduction.
    const totalInflowLyd = round2(grossCashSalesLyd + debtCashLyd + txInLyd);
    const totalInflowUsd = round2(grossCashSalesUsd + debtCashUsd + txInUsd);

    // 4. Outflows: Cash Expenses
    const expRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(amount_lyd), 0) AS total_expenses,
               COALESCE(SUM(case when amount_usd > 0 then amount_usd when exchange_rate > 0 then amount_lyd / exchange_rate else 0 end), 0) AS total_expenses_usd
        FROM expenses
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
          AND COALESCE(category, '') != 'خسائر وتوالف' -- scrap losses are stock written off, not cash paid
          AND NOT EXISTS (SELECT 1 FROM salary_advances a WHERE a.linked_expense_id = expenses.id) -- shown on its own line below
      `,
      args: [startDate, endDate],
    });
    const expensesLyd = Number((expRes.rows[0] as any)?.total_expenses || 0);
    const expensesUsd = Number((expRes.rows[0] as any)?.total_expenses_usd || 0);

    // 5. Outflows: Supplier Cash Payments in Period
    const suppPayRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(amount_lyd), 0) AS total_supp_pay,
               COALESCE(SUM(CASE WHEN amount_usd > 0 THEN amount_usd ELSE amount_lyd / ${rateAtSql("supplier_payments.created_at")} END), 0) AS total_supp_pay_usd
        FROM supplier_payments
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
      `,
      args: [startDate, endDate],
    });
    const suppPayLyd = Number((suppPayRes.rows[0] as any)?.total_supp_pay || 0);
    const suppPayUsd = Number((suppPayRes.rows[0] as any)?.total_supp_pay_usd || 0);

    // 6. Outflows: Purchases paid at creation (reconstructed by subtracting allocated supplier_payments to prevent double-counting)
    const purchasesInRange = (await sqliteClient.execute({
      sql: `
        SELECT id, supplier_id, total_lyd, paid_lyd, exchange_rate
        FROM purchases
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
      `,
      args: [startDate, endDate],
    })).rows as any[];

    const suppIds = [...new Set(purchasesInRange.map((p) => p.supplier_id))];
    const suppAllocMap = new Map<number, number>();

    if (suppIds.length > 0) {
      const allPurchases = (await sqliteClient.execute({
        sql: `SELECT id, supplier_id, total_lyd, paid_lyd FROM purchases WHERE supplier_id IN (${suppIds.map(() => '?').join(',')}) ORDER BY id ASC`,
        args: suppIds,
      })).rows as any[];

      const allSuppPayments = (await sqliteClient.execute({
        sql: `SELECT id, supplier_id, amount_lyd FROM supplier_payments WHERE supplier_id IN (${suppIds.map(() => '?').join(',')}) ORDER BY id ASC`,
        args: suppIds,
      })).rows as any[];

      const payQueues = new Map<number, number>();
      for (const sp of allSuppPayments) {
        const sid = Number(sp.supplier_id);
        payQueues.set(sid, (payQueues.get(sid) ?? 0) + Number(sp.amount_lyd || 0));
      }

      for (const p of allPurchases) {
        const sid = Number(p.supplier_id);
        const avail = payQueues.get(sid) ?? 0;
        const totalPaid = Number(p.paid_lyd || 0);
        const applied = Math.min(avail, totalPaid);
        suppAllocMap.set(Number(p.id), applied);
        payQueues.set(sid, Math.max(0, avail - applied));
      }
    }

    // Cash handed over when the purchase was recorded is stored as its 'purchase_creation' allocation
    // (supplier credit used and later payments have their own rows). Older purchases without any
    // allocation rows keep the reconstruction above.
    const creationCash = new Map<number, number>();
    if (purchasesInRange.length > 0) {
      const allocRows = (await sqliteClient.execute({
        sql: `SELECT purchase_id, COALESCE(SUM(CASE WHEN allocated_by = 'purchase_creation' THEN amount_lyd ELSE 0 END), 0) AS cash
              FROM purchase_payment_allocations
              WHERE purchase_id IN (${purchasesInRange.map(() => "?").join(",")})
              GROUP BY purchase_id`,
        args: purchasesInRange.map((p) => Number(p.id)),
      })).rows as any[];
      for (const r of allocRows) creationCash.set(Number(r.purchase_id), Number(r.cash || 0));
    }

    let initialPurchasesPaidLyd = 0;
    let initialPurchasesPaidUsd = 0;
    for (const p of purchasesInRange) {
      const allocated = suppAllocMap.get(Number(p.id)) ?? 0;
      const initialPaid = creationCash.has(Number(p.id))
        ? creationCash.get(Number(p.id))!
        : Math.max(0, Number(p.paid_lyd || 0) - allocated);
      const rate = Number(p.exchange_rate) || usdRate || 7.0;
      initialPurchasesPaidLyd += initialPaid;
      initialPurchasesPaidUsd += rate > 0 ? initialPaid / rate : 0;
    }

    // 7. Outflows from Transactions (OUT / عجز) plus cash that left a vault with no other document:
    // POS cash withdrawals, salary advances paid from a vault and landed costs paid from a vault
    const txOutRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(amount_lyd), 0) AS total_tx_out,
               COALESCE(SUM(amount_usd), 0) AS total_tx_out_usd
        FROM transactions
        WHERE ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
          AND (type = 'OUT' OR type = 'عجز كاشير' OR type = 'EXPENSE')
      `,
      args: [startDate, endDate],
    });
    const advancesRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(amount_lyd), 0) AS total, COALESCE(SUM(amount_lyd / ${rateAtSql("salary_advances.created_at")}), 0) AS total_usd
        FROM salary_advances
        WHERE type = 'advance' AND vault_id IS NOT NULL
          AND ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
      `,
      args: [startDate, endDate],
    });
    const landedRes = await sqliteClient.execute({
      sql: `
        SELECT COALESCE(SUM(amount_lyd), 0) AS total, COALESCE(SUM(amount_lyd / ${rateAtSql("purchase_landed_costs.created_at")}), 0) AS total_usd
        FROM purchase_landed_costs
        WHERE vault_id IS NOT NULL
          AND ${localDate("created_at")} >= ? AND ${localDate("created_at")} <= ?
      `,
      args: [startDate, endDate],
    });
    const salaryAdvancesLyd = Number((advancesRes.rows[0] as any)?.total || 0);
    const landedCostsPaidLyd = Number((landedRes.rows[0] as any)?.total || 0);
    const otherCashOutLyd = posCashOutLyd + salaryAdvancesLyd + landedCostsPaidLyd;
    const txOutLyd = Number((txOutRes.rows[0] as any)?.total_tx_out || 0) + otherCashOutLyd;
    const txOutUsd = Number((txOutRes.rows[0] as any)?.total_tx_out_usd || 0) + Number((posMovesRes.rows[0] as any)?.cash_out_usd || 0)
      + Number((advancesRes.rows[0] as any)?.total_usd || 0) + Number((landedRes.rows[0] as any)?.total_usd || 0);

    // Total Operating Outflows (Zero double-counting of supplier payments)
    const purchasesPaidLyd = round2(initialPurchasesPaidLyd);
    const purchasesPaidUsd = round2(initialPurchasesPaidUsd);
    const totalOutflowLyd = round2(expensesLyd + purchasesPaidLyd + suppPayLyd + txOutLyd + cashRefundsLyd);
    const totalOutflowUsd = round2(expensesUsd + purchasesPaidUsd + suppPayUsd + txOutUsd + cashRefundsUsd);

    // Net Cash Flow
    const netCashFlowLyd = round2(totalInflowLyd - totalOutflowLyd);
    const netCashFlowUsd = round2(totalInflowUsd - totalOutflowUsd);

    res.json({
      startDate,
      endDate,
      usdRate,
      inflows: {
        salesCashLyd: grossCashSalesLyd,
        grossCashSalesLyd,
        grossCashSalesUsd,
        salesCardLyd: round2(cardSalesLyd),
        salesTransferLyd: round2(transferSalesLyd),
        salesCheckLyd: round2(checkSalesLyd),
        customerPaymentsLyd: round2(debtCashLyd),
        manualDepositsLyd: round2(txInLyd),
        netCashSalesLyd,
        netCashSalesUsd,
        debtCashLyd: round2(debtCashLyd),
        debtCashUsd: round2(debtCashUsd),
        txInLyd: round2(txInLyd),
        txInUsd: round2(txInUsd),
        posCashInLyd: round2(posCashInLyd),
        totalInflowLyd,
        totalInflowsLyd: totalInflowLyd,
        totalInflowUsd,
        totalInflowsUsd: totalInflowUsd,
      },
      outflows: {
        purchasesPaidLyd,
        supplierPaymentsLyd: round2(suppPayLyd),
        expensesLyd: round2(expensesLyd),
        manualWithdrawalsLyd: round2(txOutLyd),
        customerRefundsLyd: round2(cashRefundsLyd),
        expensesUsd: round2(expensesUsd),
        suppPayLyd: round2(suppPayLyd),
        suppPayUsd: round2(suppPayUsd),
        txOutLyd: round2(txOutLyd),
        txOutUsd: round2(txOutUsd),
        posCashOutLyd: round2(posCashOutLyd),
        salaryAdvancesLyd: round2(salaryAdvancesLyd),
        landedCostsPaidLyd: round2(landedCostsPaidLyd),
        totalOutflowLyd,
        totalOutflowsLyd: totalOutflowLyd,
        totalOutflowUsd,
        totalOutflowsUsd: totalOutflowUsd,
      },
      netCashFlowLyd,
      netCashFlowUsd,
      electronicCollections: nonCashRes.rows,
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Cash flow error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Budget vs Actuals ─────────────── */

router.get("/finance/budget", requireAuth, requirePermission("finance", "can_manage_budget"), async (req, res) => {
  try {
    const month = String(req.query.month || today().slice(0, 7)).trim();
    const budgets = await db
      .select()
      .from(budgetsTable)
      .where(eq(budgetsTable.month, month));

    const expRes = await sqliteClient.execute({
      sql: `
        SELECT 
          CASE WHEN category = 'راتب' THEN 'رواتب' ELSE category END AS category,
          COALESCE(SUM(amount_lyd), 0) AS actual_lyd
        FROM expenses
        WHERE id NOT IN (SELECT linked_expense_id FROM salary_payments WHERE linked_expense_id IS NOT NULL)
          AND strftime('%Y-%m', ${localDate("created_at")}) = ?
        GROUP BY CASE WHEN category = 'راتب' THEN 'رواتب' ELSE category END
      `,
      args: [month],
    });

    const purRes = await sqliteClient.execute({
      sql: `SELECT COALESCE(SUM(total_lyd), 0) AS actual_lyd FROM purchases WHERE strftime('%Y-%m', ${localDate("created_at")}) = ?`,
      args: [month],
    });
    const purchasesActual = Number((purRes.rows[0] as any)?.actual_lyd || 0);

    const salRes = await sqliteClient.execute({
      sql: `SELECT COALESCE(SUM(COALESCE(net_paid_lyd, amount_lyd)), 0) AS actual_lyd FROM salary_payments WHERE payment_month = ? OR (payment_month IS NULL AND strftime('%Y-%m', ${localDate("payment_date")}) = ?)`,
      args: [month, month],
    });
    const salariesActual = Number((salRes.rows[0] as any)?.actual_lyd || 0);

    const actualMap = new Map<string, number>();
    for (const r of expRes.rows as any[]) {
      const cat = String(r.category || "عام");
      actualMap.set(cat, (actualMap.get(cat) || 0) + Number(r.actual_lyd || 0));
    }

    if (purchasesActual > 0) {
      actualMap.set("بضاعة ومشتريات", (actualMap.get("بضاعة ومشتريات") || 0) + purchasesActual);
    }
    if (salariesActual > 0) {
      actualMap.set("رواتب", (actualMap.get("رواتب") || 0) + salariesActual);
    }

    const defaultCategories = ["إيجار", "رواتب", "كهرباء", "صيانة", "بضاعة ومشتريات", "نظافة وضيافة", "عام"];
    const allCatSet = new Set<string>([
      ...defaultCategories,
      ...budgets.map((b) => b.category),
      ...actualMap.keys(),
    ]);

    const budgetMap = new Map<string, typeof budgetsTable.$inferSelect>();
    for (const b of budgets) {
      budgetMap.set(b.category, b);
    }

    const categories = Array.from(allCatSet).map((cat) => {
      const bEntry = budgetMap.get(cat);
      const budgetLyd = Number(bEntry?.budgetLyd || 0);
      const actualLyd = Number(actualMap.get(cat) || 0);
      const varianceLyd = budgetLyd - actualLyd;
      const utilization = budgetLyd > 0 ? (actualLyd / budgetLyd) * 100 : (actualLyd > 0 ? 100 : 0);
      let status: "ok" | "warning" | "over" | "unbudgeted" = "ok";
      if (budgetLyd === 0 && actualLyd > 0) {
        status = "unbudgeted";
      } else if (actualLyd > budgetLyd && budgetLyd > 0) {
        status = "over";
      } else if (budgetLyd > 0 && utilization >= 85) {
        status = "warning";
      }

      return {
        budgetId: bEntry?.id ?? null,
        category: cat,
        budgetLyd: round2(budgetLyd),
        actualLyd: round2(actualLyd),
        varianceLyd: round2(varianceLyd),
        utilizationPercent: round2(utilization),
        status,
        notes: bEntry?.notes || "",
      };
    });

    const totalBudgetLyd = round2(categories.reduce((s, c) => s + c.budgetLyd, 0));
    const totalActualLyd = round2(categories.reduce((s, c) => s + c.actualLyd, 0));
    const totalVarianceLyd = round2(totalBudgetLyd - totalActualLyd);
    const overallUtilization = totalBudgetLyd > 0 ? round2((totalActualLyd / totalBudgetLyd) * 100) : 0;

    res.json({
      month,
      categories,
      totals: {
        totalBudgetLyd,
        totalActualLyd,
        totalVarianceLyd,
        overallUtilization,
      },
    });
  } catch (err) {
    req.log.error({ err }, "Get budget error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/finance/budget", requireAuth, requirePermission("finance", "can_manage_budget"), async (req, res) => {
  try {
    const month = String(req.body.month || "").trim();
    const category = String(req.body.category || "").trim();
    const budgetLyd = Number(req.body.budgetLyd ?? req.body.budget_lyd ?? 0);
    const notes = String(req.body.notes || "").trim();

    if (!month || !category) {
      res.status(400).json({ error: "الشهر وبند الميزانية مطلوبان" });
      return;
    }
    if (!Number.isFinite(budgetLyd) || budgetLyd < 0 || budgetLyd > MAX_AMOUNT) {
      res.status(400).json({ error: "قيمة الميزانية غير صحيحة", code: "INVALID_AMOUNT" });
      return;
    }

    const [existing] = await db
      .select()
      .from(budgetsTable)
      .where(and(eq(budgetsTable.month, month), eq(budgetsTable.category, category)));

    let savedId: number;
    if (existing) {
      await db
        .update(budgetsTable)
        .set({ budgetLyd, notes })
        .where(eq(budgetsTable.id, existing.id));
      savedId = existing.id;
    } else {
      const [inserted] = await db
        .insert(budgetsTable)
        .values({ month, category, budgetLyd, notes })
        .returning();
      savedId = inserted.id;
    }

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "budget_updated",
      entityType: "budget",
      entityId: savedId,
      description: `تحديد ميزانية لشهر ${month} لبند ${category} بقيمة ${budgetLyd.toLocaleString("ar-LY")} د.ل`,
      metadata: { month, category, budgetLyd, notes },
    });

    res.json({ success: true, id: savedId, month, category, budgetLyd, notes });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Save budget error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/finance/budget/:id", requireAuth, requirePermission("finance", "can_manage_budget"), async (req, res) => {
  try {
    const id = parseInt(req.params.id as string);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    await db.delete(budgetsTable).where(eq(budgetsTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete budget error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ── Unified Partner Running Statement Ledger (v_partner_ledger) ── */
router.get("/finance/partner-ledger", requireAuth, async (req, res) => {
  try {
    const partnerType = String(req.query.type || "customer").toLowerCase();
    const partnerId = Number(req.query.id);
    if (!partnerId || isNaN(partnerId)) {
      res.status(400).json({ error: "معرف الشريك (العميل أو المورد) مطلوب" });
      return;
    }

    if (partnerType === "supplier") {
      const [supRes, purRows, retRows, payRows, upfrontRows] = await Promise.all([
        sqliteClient.execute({ sql: "SELECT * FROM suppliers WHERE id = ?", args: [partnerId] }),
        sqliteClient.execute({
          sql: "SELECT id, created_at, total_lyd, paid_lyd, returned_lyd FROM purchases WHERE supplier_id = ? ORDER BY created_at ASC, id ASC",
          args: [partnerId],
        }),
        sqliteClient.execute({
          sql: "SELECT id, created_at, purchase_id, value_lyd FROM purchase_returns WHERE supplier_id = ? ORDER BY created_at ASC, id ASC",
          args: [partnerId],
        }),
        sqliteClient.execute({
          sql: "SELECT id, created_at, amount_lyd, payment_method, description FROM supplier_payments WHERE supplier_id = ? ORDER BY created_at ASC, id ASC",
          args: [partnerId],
        }),
        // One row per purchase that has allocation rows: the cash handed over at purchase time. A purchase
        // paid only from supplier credit has rows but no cash; only purchases older than the allocation
        // ledger (no rows at all) fall back to the old guess below.
        sqliteClient.execute({
          sql: `SELECT purchase_id,
                       COALESCE(SUM(CASE WHEN payment_id IS NULL AND allocated_by = 'purchase_creation' THEN amount_lyd ELSE 0 END), 0) AS amount_lyd
                FROM purchase_payment_allocations WHERE supplier_id = ? GROUP BY purchase_id`,
          args: [partnerId],
        }),
      ]);
      if (!supRes.rows.length) {
        res.status(404).json({ error: "المورد غير موجود" });
        return;
      }
      const supplier = supRes.rows[0] as any;
      const upfrontMap = new Map<number, number>();
      for (const r of upfrontRows.rows as any[]) {
        upfrontMap.set(Number(r.purchase_id), Number(r.amount_lyd || 0));
      }

      const events: { date: string; type: "PURCHASE" | "RETURN" | "PAYMENT"; row: any }[] = [];
      for (const pur of purRows.rows as any[]) events.push({ date: pur.created_at, type: "PURCHASE", row: pur });
      for (const ret of retRows.rows as any[]) events.push({ date: ret.created_at, type: "RETURN", row: ret });
      for (const pay of payRows.rows as any[]) events.push({ date: pay.created_at, type: "PAYMENT", row: pay });
      events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      let running = 0;
      const lines = events.map((ev) => {
        let debit = 0;
        let credit = 0;
        let desc = "";
        let docNum = "";
        if (ev.type === "PURCHASE") {
          credit = Number(ev.row.total_lyd || 0) + Number(ev.row.returned_lyd || 0);
          const upfrontPaid = upfrontMap.has(Number(ev.row.id))
            ? (upfrontMap.get(Number(ev.row.id)) || 0)
            : (payRows.rows.length === 0 ? Number(ev.row.paid_lyd || 0) : 0);
          debit = round2(upfrontPaid);
          docNum = `PUR-${ev.row.id}`;
          desc = `فاتورة مشتريات #${ev.row.id}${debit > 0 ? ` (مدفوع نقداً عند الشراء: ${debit.toFixed(2)} د.ل)` : ""}`;
          running += (credit - debit);
        } else if (ev.type === "RETURN") {
          debit = Number(ev.row.value_lyd || 0);
          docNum = `PRET-${ev.row.id}`;
          desc = `مرتجع مشتريات عن فاتورة #${ev.row.purchase_id}`;
          running -= debit;
        } else if (ev.type === "PAYMENT") {
          debit = Number(ev.row.amount_lyd || 0);
          docNum = `SPAY-${ev.row.id}`;
          desc = `سداد دفعة للمورد${ev.row.description ? ` — ${ev.row.description}` : ""}`;
          running -= debit;
        }
        return {
          date: safeIsoString(ev.date),
          docType: ev.type,
          docId: ev.row.id,
          docNumber: docNum,
          description: desc,
          debitLyd: round2(debit),
          creditLyd: round2(credit),
          balanceLyd: round2(running),
        };
      });

      res.json({
        partnerType: "supplier",
        partner: { id: supplier.id, name: supplier.name, contact: supplier.contact },
        currentBalanceLyd: round2(running),
        lines,
      });
    } else {
      const [custRes, invRows, retRows, payRows] = await Promise.all([
        sqliteClient.execute({ sql: "SELECT * FROM customers WHERE id = ?", args: [partnerId] }),
        sqliteClient.execute({
          sql: "SELECT id, created_at, total_lyd, paid_lyd, returned_lyd, refunded_lyd FROM invoices WHERE customer_id = ? AND type != 'Proforma' ORDER BY created_at ASC, id ASC",
          args: [partnerId],
        }),
        sqliteClient.execute({
          sql: "SELECT id, created_at, invoice_id, value_lyd, refund_lyd FROM invoice_returns WHERE customer_id = ? ORDER BY created_at ASC, id ASC",
          args: [partnerId],
        }),
        sqliteClient.execute({
          sql: "SELECT id, created_at, amount_lyd, description FROM customer_payments WHERE customer_id = ? ORDER BY created_at ASC, id ASC",
          args: [partnerId],
        }),
      ]);
      if (!custRes.rows.length) {
        res.status(404).json({ error: "العميل غير موجود" });
        return;
      }
      const customer = custRes.rows[0] as any;
      const events: { date: string; type: "INVOICE" | "RETURN" | "PAYMENT"; row: any }[] = [];
      for (const inv of invRows.rows as any[]) events.push({ date: inv.created_at, type: "INVOICE", row: inv });
      for (const ret of retRows.rows as any[]) events.push({ date: ret.created_at, type: "RETURN", row: ret });
      for (const pay of payRows.rows as any[]) events.push({ date: pay.created_at, type: "PAYMENT", row: pay });
      events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

      let running = 0;
      const lines = events.map((ev) => {
        let debit = 0;
        let credit = 0;
        let desc = "";
        let docNum = "";
        if (ev.type === "INVOICE") {
          debit = Number(ev.row.total_lyd || 0) + Number(ev.row.returned_lyd || 0);
          credit = Number(ev.row.paid_lyd || 0) + Number(ev.row.refunded_lyd || 0);
          docNum = `INV-${ev.row.id}`;
          desc = `فاتورة مبيعات #${ev.row.id}${credit > 0 ? ` (مدفوع: ${credit.toFixed(2)} د.ل)` : ""}`;
          running += (debit - credit);
        } else if (ev.type === "RETURN") {
          credit = Number(ev.row.value_lyd || 0);
          debit = Number(ev.row.refund_lyd || 0);
          docNum = `RET-${ev.row.id}`;
          desc = `مرتجع مبيعات عن فاتورة #${ev.row.invoice_id}${debit > 0 ? ` (مسترد نقداً: ${debit.toFixed(2)} د.ل)` : ""}`;
          running += (debit - credit);
        } else if (ev.type === "PAYMENT") {
          credit = Number(ev.row.amount_lyd || 0);
          docNum = `PAY-${ev.row.id}`;
          desc = `سداد دفعة نقدية${ev.row.description ? ` — ${ev.row.description}` : ""}`;
          running -= credit;
        }
        return {
          date: safeIsoString(ev.date),
          docType: ev.type,
          docId: ev.row.id,
          docNumber: docNum,
          description: desc,
          debitLyd: round2(debit),
          creditLyd: round2(credit),
          balanceLyd: round2(running),
        };
      });

      res.json({
        partnerType: "customer",
        partner: { id: customer.id, name: customer.name, phone: customer.phone },
        currentBalanceLyd: round2(running),
        lines,
      });
    }
  } catch (err) {
    req.log.error({ err }, "Partner ledger error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ─────────────── Daily Financial Rollup Summaries (P2) ─────────────── */

router.get("/finance/daily-summaries", requireAuth, requirePermission("finance"), async (req, res) => {
  try {
    const from = String(req.query.from || req.query.startDate || "");
    const to = String(req.query.to || req.query.endDate || "");
    let sqlQuery = "SELECT * FROM daily_finance_summaries";
    const args: any[] = [];
    if (from && to) {
      sqlQuery += " WHERE date >= ? AND date <= ?";
      args.push(from, to);
    } else if (from) {
      sqlQuery += " WHERE date >= ?";
      args.push(from);
    }
    sqlQuery += " ORDER BY date DESC LIMIT 100";
    const rows = (await sqliteClient.execute({ sql: sqlQuery, args })).rows;
    res.json(rows);
  } catch (err) {
    req.log.error({ err }, "Get daily finance summaries error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/finance/daily-summaries/rollup", requireAuth, requirePermission("finance"), async (req, res) => {
  try {
    const targetDate = String(req.body.date || today());

    // Calculate aggregated metrics for targetDate (gross sale-day values + split tender breakdown)
    const [salesRow] = (await sqliteClient.execute({
      sql: `SELECT 
              ROUND(COALESCE(SUM(total_lyd + returned_lyd), 0), 2) as total_sales_lyd,
              ROUND(COALESCE(SUM(total_usd + returned_usd), 0), 2) as total_sales_usd,
              ROUND(COALESCE(SUM(CASE WHEN payment_method = 'CASH' THEN paid_lyd + refunded_lyd ELSE 0 END), 0), 2) as cash_sales_lyd,
              ROUND(COALESCE(SUM(CASE WHEN payment_method = 'BANK_CARD' THEN paid_lyd + refunded_lyd ELSE 0 END), 0), 2) as card_sales_lyd,
              ROUND(COALESCE(SUM(CASE WHEN payment_method = 'BANK_TRANSFER' THEN paid_lyd + refunded_lyd ELSE 0 END), 0), 2) as transfer_sales_lyd,
              ROUND(COALESCE(SUM(CASE WHEN payment_method = 'CERTIFIED_CHECK' THEN paid_lyd + refunded_lyd ELSE 0 END), 0), 2) as check_sales_lyd,
              COUNT(id) as invoice_count
            FROM invoices 
            WHERE ${localDate("created_at")} = ? AND type != 'Proforma'`,
      args: [targetDate],
    })).rows as any[];

    const splitSummaryRows = (await sqliteClient.execute({
      sql: `SELECT ip.payment_method, COALESCE(SUM(ip.amount_lyd), 0) as amount_lyd
            FROM invoice_payments ip
            JOIN invoices i ON i.id = ip.invoice_id
            WHERE ${localDate("i.created_at")} = ? AND i.payment_method = 'MULTI' AND i.type != 'Proforma'
            GROUP BY ip.payment_method`,
      args: [targetDate],
    })).rows as any[];

    const splitAmt = (method: string) =>
      round2(Number(splitSummaryRows.find((r) => normalizePaymentMethod(r.payment_method) === method)?.amount_lyd || 0));

    const [returnsRow] = (await sqliteClient.execute({
      sql: `SELECT 
              ROUND(COALESCE(SUM(value_lyd), 0), 2) as returns_lyd, SUM(cost_lyd) AS returned_cost,
              ROUND(COALESCE(SUM(refund_lyd), 0), 2) as cash_refunds_lyd
            FROM invoice_returns 
            WHERE ${localDate("created_at")} = ?`,
      args: [targetDate],
    })).rows as any[];

    const [cogsRow] = (await sqliteClient.execute({
      sql: `SELECT 
              ROUND(COALESCE(SUM(ii.quantity * ii.unit_cost_lyd), 0), 2) as cogs_lyd
            FROM invoice_items ii
            JOIN invoices i ON i.id = ii.invoice_id
            WHERE ${localDate("i.created_at")} = ? AND i.type != 'Proforma'`,
      args: [targetDate],
    })).rows as any[];

    const [custPayRow] = (await sqliteClient.execute({
      sql: `SELECT ROUND(COALESCE(SUM(amount_lyd), 0), 2) as customer_payments_lyd
            FROM customer_payments
            WHERE ${localDate("created_at")} = ?`,
      args: [targetDate],
    })).rows as any[];

    const [expRow] = (await sqliteClient.execute({
      sql: `SELECT ROUND(COALESCE(SUM(amount_lyd), 0), 2) as expenses_lyd
            FROM expenses
            WHERE ${localDate("created_at")} = ?`,
      args: [targetDate],
    })).rows as any[];

    const [purRow] = (await sqliteClient.execute({
      sql: `SELECT ROUND(COALESCE(SUM(paid_lyd), 0), 2) as purchases_paid_lyd
            FROM purchases
            WHERE ${localDate("created_at")} = ?`,
      args: [targetDate],
    })).rows as any[];

    const [suppPayRow] = (await sqliteClient.execute({
      sql: `SELECT ROUND(COALESCE(SUM(amount_lyd), 0), 2) as supplier_payments_lyd
            FROM supplier_payments
            WHERE ${localDate("created_at")} = ?`,
      args: [targetDate],
    })).rows as any[];

    const totalSalesLyd = Number(salesRow?.total_sales_lyd || 0);
    const returnsLyd = Number(returnsRow?.returns_lyd || 0);
    const cogsLyd = round2(Number(cogsRow?.cogs_lyd || 0) - Number(returnsRow?.returned_cost || 0));
    const expensesLyd = Number(expRow?.expenses_lyd || 0);
    const grossProfitLyd = round2(totalSalesLyd - returnsLyd - cogsLyd);
    const netProfitLyd = round2(grossProfitLyd - expensesLyd);

    const cashSalesLyd = round2(Number(salesRow?.cash_sales_lyd || 0) + splitAmt("CASH"));
    const cardSalesLyd = round2(Number(salesRow?.card_sales_lyd || 0) + splitAmt("BANK_CARD"));
    const transferSalesLyd = round2(Number(salesRow?.transfer_sales_lyd || 0) + splitAmt("BANK_TRANSFER"));
    const checkSalesLyd = round2(Number(salesRow?.check_sales_lyd || 0) + splitAmt("CERTIFIED_CHECK"));
    const cashRefundsLyd = Number(returnsRow?.cash_refunds_lyd || 0);
    const customerPaymentsLyd = Number(custPayRow?.customer_payments_lyd || 0);
    const purchasesPaidLyd = Number(purRow?.purchases_paid_lyd || 0);
    const supplierPaymentsLyd = Number(suppPayRow?.supplier_payments_lyd || 0);

    const netCashFlowLyd = round2(
      (cashSalesLyd + customerPaymentsLyd) - (expensesLyd + purchasesPaidLyd + supplierPaymentsLyd + cashRefundsLyd)
    );

    await sqliteClient.execute({
      sql: `INSERT INTO daily_finance_summaries (
              date, total_sales_lyd, total_sales_usd, cash_sales_lyd, card_sales_lyd,
              transfer_sales_lyd, check_sales_lyd, returns_lyd, cash_refunds_lyd,
              customer_payments_lyd, expenses_lyd, purchases_paid_lyd, supplier_payments_lyd,
              net_cash_flow_lyd, cogs_lyd, gross_profit_lyd, net_profit_lyd, invoice_count,
              notes, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(date) DO UPDATE SET
              total_sales_lyd = excluded.total_sales_lyd,
              total_sales_usd = excluded.total_sales_usd,
              cash_sales_lyd = excluded.cash_sales_lyd,
              card_sales_lyd = excluded.card_sales_lyd,
              transfer_sales_lyd = excluded.transfer_sales_lyd,
              check_sales_lyd = excluded.check_sales_lyd,
              returns_lyd = excluded.returns_lyd,
              cash_refunds_lyd = excluded.cash_refunds_lyd,
              customer_payments_lyd = excluded.customer_payments_lyd,
              expenses_lyd = excluded.expenses_lyd,
              purchases_paid_lyd = excluded.purchases_paid_lyd,
              supplier_payments_lyd = excluded.supplier_payments_lyd,
              net_cash_flow_lyd = excluded.net_cash_flow_lyd,
              cogs_lyd = excluded.cogs_lyd,
              gross_profit_lyd = excluded.gross_profit_lyd,
              net_profit_lyd = excluded.net_profit_lyd,
              invoice_count = excluded.invoice_count,
              updated_at = datetime('now')`,
      args: [
        targetDate,
        totalSalesLyd,
        Number(salesRow?.total_sales_usd || 0),
        cashSalesLyd,
        cardSalesLyd,
        transferSalesLyd,
        checkSalesLyd,
        returnsLyd,
        cashRefundsLyd,
        customerPaymentsLyd,
        expensesLyd,
        purchasesPaidLyd,
        supplierPaymentsLyd,
        netCashFlowLyd,
        cogsLyd,
        grossProfitLyd,
        netProfitLyd,
        Number(salesRow?.invoice_count || 0),
        `Rollup generated on ${new Date().toISOString()}`,
      ],
    });

    const [updatedRow] = (await sqliteClient.execute({
      sql: "SELECT * FROM daily_finance_summaries WHERE date = ?",
      args: [targetDate],
    })).rows;

    res.json(updatedRow);
  } catch (err) {
    req.log.error({ err }, "Rollup daily finance summary error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
