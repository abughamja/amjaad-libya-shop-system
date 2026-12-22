// Fields that reveal what the shop paid or earned: cost, profit, margin, COGS, working capital,
// and scrap losses and stock-count differences in money (quantity x cost). New fields that carry a cost must match this pattern.
const COST_KEY = /cost|profit|margin|cogs|loss|working_?capital|netAfterExpenses|netVariance|(shortage|surplus)(Lyd|Usd)/i;

/**
 * Copy of a response body without its cost and profit figures. Applied by requireAuth to every
 * response for users who may not see costs, so a new route cannot leak them by forgetting to.
 * Keys are removed rather than set to 0: a zero would read as a real cost.
 */
export function hideCosts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideCosts);
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (COST_KEY.test(key) && (v === null || typeof v !== "object") && key !== "costCurrency") continue;
    out[key] = hideCosts(v);
  }
  return out;
}
