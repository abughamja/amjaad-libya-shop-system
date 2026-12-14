import { db, stockMovementsTable } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";

export type StockReason =
  | "opening"
  | "sale"
  | "sale_return"
  | "quote_converted"
  | "invoice_deleted"
  | "purchase"
  | "purchase_deleted"
  | "purchase_return"
  | "stocktake"
  | "unpack"
  | "scrap"
  | "manual_edit"
  | "transfer_out"
  | "transfer_in";

/**
 * A stock movement row for a batch. Place it right after the statement that
 * changes the product's stock, in the same db.batch: stock_after then reads the
 * new stock, and the change and the history are saved together or not at all.
 *
 * The recorded change is what actually happened (new stock minus the previous
 * balance in the history), not the requested amount — stock never goes below
 * zero, so e.g. deleting a purchase of 10 when only 7 are left moves 7. This
 * keeps the running balance equal to the product's stock.
 *
 * Internal warehouse transfers (`transfer_out` / `transfer_in`) preserve total
 * product stock across warehouses, so they record exact paired +/- deltas
 * whose net sum across the transfer is zero.
 */
export function stockMovement(opts: {
  productId: number | SQL;
  warehouseId?: number | SQL;
  /** Requested change; kept for readability at call sites, the stored value is the actual change */
  change: number;
  reason: StockReason;
  refType?: "invoice" | "purchase" | "stocktake" | "product" | "stock_scrap" | "stock_transfer";
  refId?: number | SQL | null;
  createdBy?: string;
  note?: string;
}) {
  const absChange = Math.abs(Number(opts.change) || 0);
  const changeExpr =
    opts.reason === "transfer_out"
      ? (sql`${-absChange}` as unknown as number)
      : opts.reason === "transfer_in"
        ? (sql`${absChange}` as unknown as number)
        : (sql`(SELECT stock FROM products WHERE id = ${opts.productId}) - COALESCE((SELECT stock_after FROM stock_movements WHERE product_id = ${opts.productId} ORDER BY id DESC LIMIT 1), 0)` as unknown as number);

  const stockAfterExpr =
    opts.reason === "transfer_out"
      ? (sql`MAX(0, (SELECT stock FROM products WHERE id = ${opts.productId}) - ${absChange})` as unknown as number)
      : (sql`(SELECT stock FROM products WHERE id = ${opts.productId})` as unknown as number);

  return db.insert(stockMovementsTable).values({
    createdAt: new Date().toISOString(),
    productId: opts.productId as number,
    warehouseId: (opts.warehouseId ?? 1) as number,
    change: changeExpr,
    stockAfter: stockAfterExpr,
    reason: opts.reason,
    refType: opts.refType ?? null,
    refId: (opts.refId ?? null) as number | null,
    createdBy: opts.createdBy ?? "",
    note: opts.note ?? "",
  });
}
