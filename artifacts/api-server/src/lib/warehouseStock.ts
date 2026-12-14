import { db, warehousesTable, warehouseStockTable, productsTable } from "@workspace/db";
import { eq, asc, desc, inArray, sql, type SQL } from "drizzle-orm";
import { stockMovement, type StockReason } from "./stockLedger.js";

export interface ProductWarehouseStockDto {
  warehouseId: number;
  warehouseName: string;
  code: string;
  isDefault: boolean;
  isActive: boolean;
  stock: number;
  minStock: number;
  maxStock: number;
  locationRack: string;
}

export type WarehouseAlertType = "shop_transfer_needed" | "supplier_reorder";

export type WarehouseRow = typeof warehousesTable.$inferSelect;

/**
 * Validate and resolve a warehouse ID (defaults to Warehouse #1 when omitted).
 */
export async function resolveWarehouse(
  rawWarehouseId?: unknown,
  opts?: { requireActive?: boolean },
): Promise<{ warehouse: WarehouseRow } | { error: string; status: 400 | 404 }> {
  const hasExplicit =
    rawWarehouseId !== undefined &&
    rawWarehouseId !== null &&
    String(rawWarehouseId).trim() !== "";
  const id = hasExplicit ? Number(rawWarehouseId) : 1;

  if (!Number.isInteger(id) || id <= 0) {
    return { error: "معرف المخزن غير صالح", status: 400 };
  }

  const [warehouse] = await db
    .select()
    .from(warehousesTable)
    .where(eq(warehousesTable.id, id));

  if (!warehouse) {
    return { error: `المخزن رقم #${id} غير موجود`, status: 404 };
  }

  const requireActive = opts?.requireActive !== false;
  if (requireActive && Number(warehouse.isActive) !== 1 && Number(warehouse.isDefault) !== 1) {
    return { error: `المخزن "${warehouse.name}" معطّل ولا يمكن تنفيذ حركات مخزنية عليه`, status: 400 };
  }

  return { warehouse };
}

/**
 * Atomically adjust `warehouse_stock` for `(warehouseId, productId)` via UPSERT
 * with relative SQL addition/subtraction clamped at 0. Safe for `db.batch([...])`.
 */
export function adjustWarehouseStock(
  warehouseId: number,
  productId: number | SQL,
  delta: number,
  opts?: { minStock?: number; maxStock?: number | null },
) {
  const safeInitStock = Math.max(0, delta);
  return db
    .insert(warehouseStockTable)
    .values({
      warehouseId,
      productId: productId as number,
      stock: safeInitStock,
      minStock:
        opts?.minStock !== undefined
          ? opts.minStock
          : (sql`COALESCE((SELECT min_stock FROM products WHERE id = ${productId}), 5)` as unknown as number),
      maxStock:
        opts?.maxStock !== undefined && opts.maxStock !== null
          ? opts.maxStock
          : (sql`COALESCE((SELECT max_stock FROM products WHERE id = ${productId}), 100)` as unknown as number),
      locationRack: "",
      updatedAt: sql`CURRENT_TIMESTAMP` as unknown as string,
    })
    .onConflictDoUpdate({
      target: [warehouseStockTable.warehouseId, warehouseStockTable.productId],
      set: {
        stock: sql`MAX(0, ${warehouseStockTable.stock} + ${delta})`,
        updatedAt: sql`CURRENT_TIMESTAMP`,
      },
    });
}

/**
 * Recompute `products.stock` directly from `SUM(warehouse_stock.stock)` inside
 * the same `db.batch([...])` so total stock always matches across all warehouses.
 */
export function syncProductTotalStock(
  productId: number | SQL,
  extraFields: Record<string, unknown> = {},
) {
  return db
    .update(productsTable)
    .set({
      ...extraFields,
      stock: sql`COALESCE((SELECT SUM(stock) FROM warehouse_stock WHERE product_id = ${productId}), 0)`,
    })
    .where(eq(productsTable.id, productId as any));
}

/**
 * Build the coupled atomic batch statements for any warehouse stock mutation:
 * 1) Adjust `warehouse_stock` in `warehouseId`
 * 2) Sync `products.stock = SUM(warehouse_stock.stock)` (+ optional product fields)
 * 3) Append a `stock_movements` row attributed to `warehouseId`
 */
export function applyWarehouseStockDelta(opts: {
  warehouseId?: number;
  productId: number | SQL;
  delta: number;
  extraProductFields?: Record<string, unknown>;
  reason: StockReason;
  refType?: "invoice" | "purchase" | "stocktake" | "product" | "stock_scrap" | "stock_transfer";
  refId?: number | SQL | null;
  createdBy?: string;
  note?: string;
}) {
  const whId = opts.warehouseId && opts.warehouseId > 0 ? opts.warehouseId : 1;
  return [
    adjustWarehouseStock(whId, opts.productId, opts.delta),
    syncProductTotalStock(opts.productId, opts.extraProductFields),
    stockMovement({
      productId: opts.productId,
      warehouseId: whId,
      change: opts.delta,
      reason: opts.reason,
      refType: opts.refType,
      refId: opts.refId,
      createdBy: opts.createdBy,
      note: opts.note,
    }),
  ];
}

/** Fetch a `productId -> stock` map for a single warehouse. */
export async function getWarehouseStockMap(
  warehouseId: number,
  productIds?: number[],
): Promise<Map<number, number>> {
  const rows = productIds && productIds.length > 0
    ? await db
        .select({
          productId: warehouseStockTable.productId,
          stock: warehouseStockTable.stock,
        })
        .from(warehouseStockTable)
        .where(
          sql`${warehouseStockTable.warehouseId} = ${warehouseId} AND ${inArray(warehouseStockTable.productId, productIds)}`,
        )
    : await db
        .select({
          productId: warehouseStockTable.productId,
          stock: warehouseStockTable.stock,
        })
        .from(warehouseStockTable)
        .where(eq(warehouseStockTable.warehouseId, warehouseId));

  return new Map(rows.map((r) => [Number(r.productId), Number(r.stock || 0)]));
}

/**
 * Load all warehouses and build per-product warehouse stock breakdowns (`warehouseStocks`).
 */
export async function getAllWarehouseStocksForProducts(
  productIds?: number[],
): Promise<{
  warehouses: WarehouseRow[];
  byProduct: Map<number, ProductWarehouseStockDto[]>;
  cellMap: Map<string, typeof warehouseStockTable.$inferSelect>;
}> {
  const warehouses = await db
    .select()
    .from(warehousesTable)
    .orderBy(desc(warehousesTable.isDefault), asc(warehousesTable.id));

  const stockRows = productIds
    ? productIds.length > 0
      ? await db
          .select()
          .from(warehouseStockTable)
          .where(inArray(warehouseStockTable.productId, productIds))
      : []
    : await db.select().from(warehouseStockTable);

  const cellMap = new Map<string, typeof warehouseStockTable.$inferSelect>();
  const productFallbackMin = new Map<number, number>();
  const productFallbackMax = new Map<number, number>();

  for (const row of stockRows) {
    cellMap.set(`${row.warehouseId}:${row.productId}`, row);
  }

  if (productIds && productIds.length > 0) {
    const prods = await db
      .select({ id: productsTable.id, minStock: productsTable.minStock, maxStock: productsTable.maxStock })
      .from(productsTable)
      .where(inArray(productsTable.id, productIds));
    for (const p of prods) {
      productFallbackMin.set(p.id, Number(p.minStock ?? 5));
      productFallbackMax.set(p.id, Number(p.maxStock ?? 100));
    }
  } else if (!productIds) {
    const prods = await db
      .select({ id: productsTable.id, minStock: productsTable.minStock, maxStock: productsTable.maxStock })
      .from(productsTable);
    for (const p of prods) {
      productFallbackMin.set(p.id, Number(p.minStock ?? 5));
      productFallbackMax.set(p.id, Number(p.maxStock ?? 100));
    }
  }

  const targetIds = productIds ?? [...productFallbackMin.keys()];
  const byProduct = new Map<number, ProductWarehouseStockDto[]>();

  for (const pid of targetIds) {
    const defMin = productFallbackMin.get(pid) ?? 5;
    const defMax = productFallbackMax.get(pid) ?? 100;
    const entries: ProductWarehouseStockDto[] = [];

    for (const w of warehouses) {
      const cell = cellMap.get(`${w.id}:${pid}`);
      const stock = Number(cell?.stock ?? 0);
      const isDefault = Number(w.isDefault) === 1 || w.id === 1;
      const isActive = isDefault || Number(w.isActive) === 1;
      if (!isActive && stock <= 0) continue;

      entries.push({
        warehouseId: w.id,
        warehouseName: w.name,
        code: w.code,
        isDefault,
        isActive,
        stock,
        minStock: Number(cell?.minStock ?? defMin),
        maxStock: Number(cell?.maxStock ?? defMax),
        locationRack: String(cell?.locationRack ?? ""),
      });
    }
    byProduct.set(pid, entries);
  }

  return { warehouses, byProduct, cellMap };
}

/** Compute shop (#1) vs external stock split and warehouse alert tags for a product. */
export function computeProductWarehouseSplit(
  entries: ProductWarehouseStockDto[],
  totalStock: number,
  minStock: number,
): {
  shopStock: number;
  externalStock: number;
  shopTransferNeeded: boolean;
  supplierReorderNeeded: boolean;
  warehouseAlerts: WarehouseAlertType[];
} {
  let shopStock = 0;
  let externalStock = 0;
  for (const e of entries) {
    if (e.isDefault || e.warehouseId === 1) {
      shopStock += Number(e.stock || 0);
    } else {
      externalStock += Number(e.stock || 0);
    }
  }
  // Fallback if warehouse_stock entries weren't populated yet
  if (entries.length === 0) {
    shopStock = totalStock;
  }

  const shopTransferNeeded = shopStock <= minStock && externalStock > 0;
  const supplierReorderNeeded = totalStock <= minStock;
  const warehouseAlerts: WarehouseAlertType[] = [];
  if (shopTransferNeeded) warehouseAlerts.push("shop_transfer_needed");
  if (supplierReorderNeeded) warehouseAlerts.push("supplier_reorder");

  return {
    shopStock,
    externalStock,
    shopTransferNeeded,
    supplierReorderNeeded,
    warehouseAlerts,
  };
}
