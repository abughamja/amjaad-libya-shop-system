import { sqliteClient } from "@workspace/db";
import { independentCash, tenders } from "./tenders.js";
import { localDate } from "./sqlDates.js";
import { cashierVaults } from "./vaults.js";

const num = (v: unknown) => Number(v ?? 0) || 0;
const one = async (sql: string, args: any[] = []) => (await sqliteClient.execute({ sql, args })).rows[0] as any;

/** Scrapped goods are a loss without any cash leaving a vault. */
export const cashExpense = "NOT EXISTS (SELECT 1 FROM stock_scraps WHERE expense_id = expenses.id) AND COALESCE(category, '') != 'خسائر وتوالف'";

/**
 * What each customer owes in dollars: every open sale at the dollar of its own day, payments settling the oldest
 * sale first. Changing the dollar today therefore never changes an old debt, in dinars or in dollars.
 */
export async function customerDebtsUsd(): Promise<Map<number, number>> {
  const { rows } = await sqliteClient.execute(`
    SELECT customer_id, SUM(MAX(0, MIN(unpaid, until_here - pool)) / rate) AS usd
    FROM (
      SELECT i.customer_id, MAX(0, i.total_lyd - i.paid_lyd) AS unpaid, COALESCE(NULLIF(i.exchange_rate, 0), 7.0) AS rate,
             SUM(MAX(0, i.total_lyd - i.paid_lyd)) OVER (PARTITION BY i.customer_id ORDER BY i.created_at, i.id ROWS UNBOUNDED PRECEDING) AS until_here,
             COALESCE(p.pool, 0) AS pool
      FROM invoices i LEFT JOIN (SELECT customer_id, SUM(amount_lyd) AS pool FROM customer_payments GROUP BY customer_id) p ON p.customer_id = i.customer_id
      WHERE i.type != 'Proforma' AND i.total_lyd - i.paid_lyd > 0.005
    ) GROUP BY customer_id`);
  return new Map(rows.map((r) => [num(r.customer_id), num(r.usd)]));
}

/** What we owe each importer in dollars: every open purchase at the dollar of its own day. */
export async function supplierDebtsUsd(): Promise<Map<number, number>> {
  const { rows } = await sqliteClient.execute(`
    SELECT supplier_id, SUM((total_lyd - paid_lyd) / COALESCE(NULLIF(exchange_rate, 0), 7.0)) AS usd
    FROM purchases WHERE total_lyd - paid_lyd > 0.005 GROUP BY supplier_id`);
  return new Map(rows.map((r) => [num(r.supplier_id), num(r.usd)]));
}

/** All dinars received less all dinars paid out, whatever the vault. Opening balances are not part of it. */
export async function netCashPosition(): Promise<number> {
  const sales = await one(`SELECT SUM(paid_lyd) AS v FROM ${tenders}`);
  const row = await one(`SELECT
    (SELECT COALESCE(SUM(amount_lyd), 0) FROM customer_payments)
    - (SELECT COALESCE(SUM(refund_lyd), 0) FROM invoice_returns)
    - (SELECT COALESCE(SUM(amount_lyd), 0) FROM expenses WHERE ${cashExpense})
    + (SELECT COALESCE(SUM(CASE WHEN type IN ('IN', 'CASH_IN', 'فائض كاشير', 'INCOME') THEN amount_lyd
                                WHEN type IN ('OUT', 'CASH_OUT', 'عجز كاشير', 'EXPENSE') THEN -amount_lyd ELSE 0 END), 0)
         FROM transactions WHERE ${independentCash} AND COALESCE(currency, 'LYD') = 'LYD') AS v`);
  return num(sales?.v) + num(row?.v);
}

/**
 * The expenses and cash movements of one day that went through the cashier's hands. Salaries, importers and
 * shipping paid out of another vault that day are only reported, never expected back from the drawer. Rows
 * written before vaults were recorded have no vault and count as before.
 */
export async function drawerDay(date: string) {
  const ids = await cashierVaults(date, localDate);
  const inDrawer = (vault: string) => `(${vault} IS NULL OR ${vault} IN (${ids.length ? ids.join(",") : "0"}))`;
  const expenseVault = "COALESCE(vault_id, (SELECT sp.vault_id FROM salary_payments sp WHERE sp.linked_expense_id = expenses.id))";
  const expenses = (await sqliteClient.execute({
    sql: `SELECT description, amount_lyd, amount_usd, exchange_rate, category, ${inDrawer(expenseVault)} AS mine
          FROM expenses WHERE ${cashExpense} AND ${localDate("created_at")} = ? ORDER BY id`,
    args: [date],
  })).rows as any[];
  const moves = (await sqliteClient.execute({
    sql: `SELECT id, type, COALESCE(NULLIF(amount, 0), amount_lyd, 0) AS amount, COALESCE(currency, 'LYD') AS currency,
                 COALESCE(exchange_rate, 7.0) AS exchange_rate, description, created_at, ${inDrawer("vault_id")} AS mine
          FROM transactions WHERE ${independentCash} AND ${localDate("created_at")} = ? ORDER BY id`,
    args: [date],
  })).rows as any[];
  const IN = new Set(["IN", "CASH_IN", "فائض كاشير", "INCOME"]), OUT = new Set(["OUT", "CASH_OUT", "عجز كاشير", "EXPENSE"]);
  const lyd = (m: any) => (m.currency === "USD" ? num(m.amount) * num(m.exchange_rate) : num(m.amount));
  const usd = (m: any) => (m.currency === "USD" ? num(m.amount) : num(m.amount) / (num(m.exchange_rate) || 7));
  const expUsd = (e: any) => (num(e.amount_usd) > 0 ? num(e.amount_usd) : num(e.amount_lyd) / (num(e.exchange_rate) || 7));
  const sum = (list: any[], f: (x: any) => number) => list.reduce((s, x) => s + f(x), 0);
  const mine = (list: any[]) => list.filter((x) => num(x.mine) === 1), others = (list: any[]) => list.filter((x) => num(x.mine) !== 1);
  const moved = mine(moves);
  return {
    expenses: mine(expenses).map((e) => ({ description: e.description, amountLyd: num(e.amount_lyd), amountUsd: expUsd(e), category: e.category })),
    expensesLyd: sum(mine(expenses), (e) => num(e.amount_lyd)),
    expensesUsd: sum(mine(expenses), expUsd),
    moves: moved.map((m) => ({
      id: m.id, type: m.type, amount: num(m.amount), currency: m.currency, exchangeRate: num(m.exchange_rate) || 7,
      amountLyd: lyd(m), amountUsd: usd(m),
      description: m.description || (m.type === "IN" ? "قبض دخول" : "صرف خروج"), createdAt: m.created_at,
    })),
    inLyd: sum(moved.filter((m) => IN.has(m.type)), lyd),
    inUsd: sum(moved.filter((m) => IN.has(m.type)), usd),
    outLyd: sum(moved.filter((m) => OUT.has(m.type)), lyd),
    outUsd: sum(moved.filter((m) => OUT.has(m.type)), usd),
    /** Paid out of another vault that day: shown, but not expected from the cashier */
    paidElsewhereLyd: sum(others(expenses), (e) => num(e.amount_lyd)) + sum(others(moves).filter((m) => OUT.has(m.type)), lyd),
  };
}
