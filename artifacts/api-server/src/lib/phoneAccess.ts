import { canSeeCosts, canView, type AuthPayload } from "../middlewares/auth.js";
import type { LiveShopEvent } from "./liveBus.js";

// What a phone shows follows the account it is signed in with, by the same rules as the PC's screens.

/** «ملخص اليوم»: today's sales and money, like the PC's dashboard and daily summary. */
export const canSeeToday = (user: AuthPayload | undefined) =>
  canView(user, "dashboard") || canView(user, "reports") || canView(user, "finance");

/** Longer periods belong to the reports and finance pages. */
export const canSeePeriods = (user: AuthPayload | undefined) => canView(user, "reports") || canView(user, "finance");

/** Who owes the shop, by name. */
export const canSeeDebtors = (user: AuthPayload | undefined) =>
  canView(user, "customers") || canView(user, "finance") || canView(user, "reports");

export const canSeeLowStock = (user: AuthPayload | undefined) =>
  canView(user, "inventory") || canView(user, "purchases") || canView(user, "reports") || canView(user, "dashboard");

export const canSeeVaults = (user: AuthPayload | undefined) =>
  canView(user, "finance") || canView(user, "can_manage_vaults");

// What happens at the counter and in the store. Everything else (salaries, safes, purchases, accounts) is for
// people who may open the audit log.
const SHOP_FLOOR = new Set([
  "invoice", "customer", "customer_payment", "product", "product_packaging", "unit",
  "warehouse", "stock_transfer", "stocktaking", "pos_session", "requisition",
]);

/** The event as this user may read it, or null when it is not for them. */
export function readableEvent(user: AuthPayload | undefined, evt: LiveShopEvent): LiveShopEvent | null {
  const floor = SHOP_FLOOR.has(String(evt.entityType ?? "").toLowerCase());
  if (!canView(user, "reports") && !(floor && canView(user, "dashboard"))) return null;
  // Amounts of purchases and the like are costs, and hideCosts cannot tell them by their name
  return floor || canSeeCosts(user) ? evt : { ...evt, amountLyd: undefined };
}

/**
 * What the live stream sends. Somebody who may not read an event still learns that something changed, so the
 * prices and stock on their phone stay fresh, and the new dollar, which every phone shows.
 */
export function streamedEvent(user: AuthPayload | undefined, evt: LiveShopEvent): LiveShopEvent {
  const readable = readableEvent(user, evt);
  if (readable) return readable;
  const rate = evt.newUsdRate;
  return {
    id: evt.id,
    timestamp: evt.timestamp,
    type: rate ? evt.type : "shop_changed",
    severity: "info",
    title: rate ? `سعر الدولار الآن ${rate} د.ل` : "تحديث في المحل",
    description: "",
    actor: "",
    sourceDevice: evt.sourceDevice,
    newUsdRate: rate,
    quiet: true,
  };
}
