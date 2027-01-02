import { sqliteClient } from "@workspace/db";
import { localDate } from "./sqlDates.js";

// Invoices keep their original date while returns are recorded on the day they
// happen. Date-based reports therefore count each invoice at its original
// (pre-return) value on the sale day, and subtract returns on the return day.

/** SQL for an invoice's value as it was when sold, before any later returns. */
export const GROSS_TOTAL_LYD = "(total_lyd + returned_lyd)";
export const GROSS_TOTAL_USD = "(total_usd + returned_usd)";
export const GROSS_PAID_LYD = "(paid_lyd + refunded_lyd)";
export const GROSS_PAID_USD = "(paid_usd + refunded_usd)";

export interface ReturnsDay {
  date: string;
  count: number;
  valueLyd: number;
  valueUsd: number;
  costLyd: number;
  costUsd: number;
  refundLyd: number;
  refundUsd: number;
  refundByMethod: Record<string, { lyd: number; usd: number }>;
}

export const emptyReturns = (date = ""): ReturnsDay => ({
  date,
  count: 0,
  valueLyd: 0,
  valueUsd: 0,
  costLyd: 0,
  costUsd: 0,
  refundLyd: 0,
  refundUsd: 0,
  refundByMethod: {},
});

/** Returns recorded between two local dates (inclusive), grouped by local day. */
export async function returnsByDay(
  from: string,
  to: string,
  normalizeMethod: (m: string) => string = (m) => m,
): Promise<Map<string, ReturnsDay>> {
  const rows = (
    await sqliteClient.execute({
      sql: `SELECT ${localDate("created_at")} AS day, payment_method,
                   COUNT(*) AS cnt,
                   SUM(value_lyd) AS value_lyd, SUM(value_usd) AS value_usd,
                   SUM(cost_lyd) AS cost_lyd, SUM(cost_usd) AS cost_usd,
                   SUM(refund_lyd) AS refund_lyd, SUM(refund_usd) AS refund_usd
            FROM invoice_returns
            WHERE ${localDate("created_at")} BETWEEN ? AND ?
            GROUP BY day, payment_method`,
      args: [from, to],
    })
  ).rows as any[];
  const map = new Map<string, ReturnsDay>();
  for (const r of rows) {
    const day = String(r.day);
    const d = map.get(day) ?? emptyReturns(day);
    d.count += Number(r.cnt) || 0;
    d.valueLyd += Number(r.value_lyd) || 0;
    d.valueUsd += Number(r.value_usd) || 0;
    d.costLyd += Number(r.cost_lyd) || 0;
    d.costUsd += Number(r.cost_usd) || 0;
    d.refundLyd += Number(r.refund_lyd) || 0;
    d.refundUsd += Number(r.refund_usd) || 0;
    // The refund leaves the cash drawer regardless of the original tender.
    const m = normalizeMethod("CASH");
    const rm = d.refundByMethod[m] ?? { lyd: 0, usd: 0 };
    rm.lyd += Number(r.refund_lyd) || 0;
    rm.usd += Number(r.refund_usd) || 0;
    d.refundByMethod[m] = rm;
    map.set(day, d);
  }
  return map;
}

/** Sum of all days in the map (optionally only those whose date starts with `prefix`, e.g. "2026-10"). */
export function sumReturns(map: Map<string, ReturnsDay>, prefix = ""): ReturnsDay {
  const total = emptyReturns(prefix);
  for (const d of map.values()) {
    if (prefix && !d.date.startsWith(prefix)) continue;
    total.count += d.count;
    total.valueLyd += d.valueLyd;
    total.valueUsd += d.valueUsd;
    total.costLyd += d.costLyd;
    total.costUsd += d.costUsd;
    total.refundLyd += d.refundLyd;
    total.refundUsd += d.refundUsd;
    for (const [m, v] of Object.entries(d.refundByMethod)) {
      const t = total.refundByMethod[m] ?? { lyd: 0, usd: 0 };
      t.lyd += v.lyd;
      t.usd += v.usd;
      total.refundByMethod[m] = t;
    }
  }
  return total;
}

/** Returned quantities/value per product name between two local dates. */
export async function returnedItemsByProduct(from: string, to: string) {
  const rows = (
    await sqliteClient.execute({
      sql: `SELECT COALESCE(p.name, 'منتج محذوف') AS product_name,
                   SUM(ri.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)) AS qty,
                   SUM(ri.quantity * ri.unit_price_lyd) AS revenue,
                   SUM(ri.quantity * ri.unit_price_usd) AS revenue_usd,
                   SUM(ri.quantity * ri.unit_cost_lyd) AS cost,
                   SUM(ri.quantity * ri.unit_cost_usd) AS cost_usd
            FROM invoice_return_items ri
            JOIN invoice_returns r ON r.id = ri.return_id
            LEFT JOIN invoice_items ii ON ii.id = ri.invoice_item_id
            LEFT JOIN products p ON p.id = ri.product_id
            WHERE ${localDate("r.created_at")} BETWEEN ? AND ?
            GROUP BY ri.product_id`,
      args: [from, to],
    })
  ).rows as any[];
  return new Map(
    rows.map((r) => [
      String(r.product_name),
      {
        qty: Number(r.qty) || 0,
        revenue: Number(r.revenue) || 0,
        revenueUsd: Number(r.revenue_usd) || 0,
        cost: Number(r.cost) || 0,
        costUsd: Number(r.cost_usd) || 0,
      },
    ]),
  );
}
