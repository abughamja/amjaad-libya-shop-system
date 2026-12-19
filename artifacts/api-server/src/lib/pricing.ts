import {
  db,
  companySettingsTable,
  productPriceTiersTable,
  customersTable,
  invoicesTable,
  customerPaymentsTable,
  usersTable,
  productsTable,
  exchangeRateHistoryTable,
} from "@workspace/db";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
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
  return Number(tier.priceUsd) > 0 ? round2(Number(tier.priceUsd) * rate) : Number(tier.priceLyd);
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

/**
 * Re-price every product (and quantity tier) that is priced in dollars at the
 * new rate. Already-sold invoice lines are untouched: they keep the USD price,
 * rate and LYD price frozen at the moment of sale.
 */
export async function repriceProductsForRate(rate: number): Promise<number> {
  if (!(rate > 0)) return 0;
  const products = await db.select().from(productsTable);
  const updates = [];
  for (const p of products) {
    const set: Partial<typeof productsTable.$inferInsert> = {};
    if (Number(p.sellPriceUsd || 0) > 0) set.sellPriceLyd = round2(Number(p.sellPriceUsd) * rate);
    if (Number(p.costUsd || 0) > 0) set.costLyd = round2(Number(p.costUsd) * rate);
    if (Number(p.minSellPriceUsd || 0) > 0) set.minSellPriceLyd = round2(Number(p.minSellPriceUsd) * rate);
    if (Object.keys(set).length > 0) {
      updates.push(db.update(productsTable).set(set).where(eq(productsTable.id, p.id)));
    }
  }
  const tierUpdate = db
    .update(productPriceTiersTable)
    .set({ priceLyd: sql`ROUND(${productPriceTiersTable.priceUsd} * ${rate}, 2)` })
    .where(sql`${productPriceTiersTable.priceUsd} > 0`);
  await db.batch([tierUpdate, ...updates] as any);
  return updates.length;
}

/** Keep a history of dollar rate changes so past pricing can be explained. */
export async function recordRateChange(rate: number, changedBy: string): Promise<void> {
  const [last] = await db
    .select({ rate: exchangeRateHistoryTable.rate })
    .from(exchangeRateHistoryTable)
    .orderBy(desc(exchangeRateHistoryTable.id))
    .limit(1);
  if (last && Number(last.rate) === rate) return;
  await db.insert(exchangeRateHistoryTable).values({ rate, changedBy, createdAt: new Date().toISOString() });
}
