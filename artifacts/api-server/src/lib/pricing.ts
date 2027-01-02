import {
  db,
  companySettingsTable,
  productPriceTiersTable,
  customersTable,
  invoicesTable,
  customerPaymentsTable,
  usersTable,
  productsTable,
  productPackagingsTable,
} from "@workspace/db";
import { and, eq, inArray, ne, sql, type AnyColumn } from "drizzle-orm";
import type { AuthPayload } from "../middlewares/auth.js";

export const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Upper bound for a single amount, price or quantity typed into the system (one billion).
 * Nothing a shop records comes close; values above it are typing or client errors that
 * would otherwise be stored and poison every total built on them.
 */
export const MAX_AMOUNT = 1e9;

export async function getCurrentRate(): Promise<number> {
  const [settings] = await db
    .select({ rate: companySettingsTable.usd_exchange_rate })
    .from(companySettingsTable)
    .where(eq(companySettingsTable.id, 1));
  const rate = Number(settings?.rate);
  return rate > 0 ? rate : 7.0;
}

export type PriceTier = typeof productPriceTiersTable.$inferSelect;

/** LYD unit price of a tier at the given dollar rate. */
export function tierPriceLyd(tier: PriceTier, rate: number): number {
  return Number(tier.priceUsd) > 0 ? lydFromUsd(Number(tier.priceUsd), rate) : Number(tier.priceLyd);
}

/**
 * The price the shop asks for `qty` units before any manual discount:
 * the product's current LYD price, or a cheaper quantity tier when qty reaches it.
 */
export function listPriceLyd(
  product: { sellPriceLyd: number },
  tiers: PriceTier[],
  qty: number,
  rate: number,
): number {
  let price = Number(product.sellPriceLyd) || 0;
  for (const t of tiers) {
    if (qty >= Number(t.minQty)) {
      const p = tierPriceLyd(t, rate);
      if (p > 0 && p < price) price = p;
    }
  }
  return price;
}

export async function loadTiers(productIds: number[]): Promise<Map<number, PriceTier[]>> {
  const map = new Map<number, PriceTier[]>();
  if (productIds.length === 0) return map;
  const rows = await db
    .select()
    .from(productPriceTiersTable)
    .where(inArray(productPriceTiersTable.productId, productIds));
  for (const r of rows) {
    const list = map.get(r.productId) ?? [];
    list.push(r);
    map.set(r.productId, list);
  }
  return map;
}

/** Outstanding debt of a customer in LYD (Proforma quotes excluded). */
export async function customerDebtLyd(customerId: number): Promise<number> {
  const [inv] = await db
    .select({
      total: sql<number>`coalesce(sum(total_lyd), 0)`,
      paid: sql<number>`coalesce(sum(paid_lyd), 0)`,
    })
    .from(invoicesTable)
    .where(and(eq(invoicesTable.customerId, customerId), ne(invoicesTable.type, "Proforma")));
  const [pay] = await db
    .select({ paid: sql<number>`coalesce(sum(amount_lyd), 0)` })
    .from(customerPaymentsTable)
    .where(eq(customerPaymentsTable.customerId, customerId));
  return Math.max(0, Number(inv?.total ?? 0) - Number(inv?.paid ?? 0) - Number(pay?.paid ?? 0));
}

/**
 * Returns an error message when adding `newDebtLyd` would push the customer past
 * their credit limit, otherwise null. A limit of 0 means unlimited.
 */
export async function creditLimitError(customerId: number, newDebtLyd: number): Promise<string | null> {
  if (newDebtLyd <= 0.005) return null;
  const [customer] = await db.select().from(customersTable).where(eq(customersTable.id, customerId));
  if (!customer) return null;
  const limit = Number(customer.creditLimitLyd) || 0;
  if (limit <= 0) return null;
  const current = await customerDebtLyd(customerId);
  if (current + newDebtLyd > limit + 0.005) {
    return `تجاوز حد الائتمان للعميل "${customer.name}": الدين الحالي ${round2(current)} د.ل + هذه الفاتورة ${round2(newDebtLyd)} د.ل يتجاوز الحد ${limit} د.ل`;
  }
  return null;
}

/** Largest discount (percent below list price) the user may give. Infinity = unlimited. */
export async function maxDiscountPctFor(user: AuthPayload | undefined): Promise<number> {
  if (!user) return 0;
  if (user.role === "admin") return Infinity;
  const allowed = user.permissions.includes("can_give_discount") || user.permissions.includes("can_change_price");
  if (!allowed) return 0;
  const [row] = await db
    .select({ max: usersTable.maxDiscountPct })
    .from(usersTable)
    .where(eq(usersTable.id, user.userId));
  const max = Number(row?.max ?? 0);
  // 0 means "no limit" for users who hold a discount permission
  return max > 0 ? max : Infinity;
}

/** A dollar price in dinars. The tiny addend makes an exact half piastre round up, as SQLite does below. */
export const lydFromUsd = (usd: number, rate: number) => round2(usd * rate + 1e-9);

/**
 * Everything a dollar change may touch: today's prices and costs of products, quantity prices and cartons that
 * are kept in dollars. Each row is computed from its own dollar price, so any number of changes a day adds no
 * rounding error. Sales, purchases, payments and debts are not here: they keep the dollar of their own day.
 */
function repriceStatements(rate: number) {
  const lyd = (usd: AnyColumn, current: AnyColumn) => sql`CASE WHEN ${usd} > 0 THEN ROUND(${usd} * ${rate} + 1e-9, 2) ELSE ${current} END`;
  const p = productsTable;
  return [
    db.update(p).set({
      sellPriceLyd: lyd(p.sellPriceUsd, p.sellPriceLyd),
      costLyd: lyd(p.costUsd, p.costLyd),
      minSellPriceLyd: lyd(p.minSellPriceUsd, p.minSellPriceLyd),
    }).where(sql`${p.sellPriceUsd} > 0 OR ${p.costUsd} > 0 OR ${p.minSellPriceUsd} > 0`),
    db.update(productPriceTiersTable)
      .set({ priceLyd: lyd(productPriceTiersTable.priceUsd, productPriceTiersTable.priceLyd) })
      .where(sql`${productPriceTiersTable.priceUsd} > 0`),
    db.update(productPackagingsTable)
      .set({ salePriceLyd: lyd(productPackagingsTable.salePriceUsd, productPackagingsTable.salePriceLyd) })
      .where(sql`${productPackagingsTable.salePriceUsd} > 0`),
  ] as const;
}

/** Re-price the stock at a rate without changing the rate itself. */
export async function repriceProductsForRate(rate: number): Promise<number> {
  if (!(rate > 0)) return 0;
  const [products] = await db.batch(repriceStatements(rate) as any);
  return Number((products as any)?.rowsAffected ?? 0);
}

/**
 * Save a new dollar rate, its history and the new stock prices in one step, so a sale made at the same moment
 * sees either the old dollar with the old prices or the new one with the new prices, never a mix.
 */
export async function changeDollarRate(rate: number, changedBy: string, { syncProducts = true } = {}): Promise<number> {
  const now = new Date().toISOString();
  const [, , products] = await db.batch([
    db.update(companySettingsTable).set({ usd_exchange_rate: rate, updatedAt: now }).where(eq(companySettingsTable.id, 1)),
    // Keep a history of the changes, so past pricing can be explained; saving the same rate again adds nothing
    db.run(sql`INSERT INTO exchange_rate_history (rate, changed_by, created_at)
      SELECT ${rate}, ${changedBy}, ${now}
      WHERE COALESCE((SELECT rate FROM exchange_rate_history ORDER BY id DESC LIMIT 1), 0) <> ${rate}`),
    ...(syncProducts ? repriceStatements(rate) : []),
  ] as any);
  return Number((products as any)?.rowsAffected ?? 0);
}
