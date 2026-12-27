/**
 * The whole-invoice discount of the sell screen: how much it is, and whether the server will accept it.
 * It repeats the server's own sums (`checkSaleLines` in api-server/src/routes/invoices.ts) so the cashier
 * hears about a limit while typing. The server still decides; SCN-20 in scripts/api-robustness-test.mjs
 * fails when the two disagree. No imports here: that test loads this file directly.
 */

/** A discount as it was applied. A final price agreed with the customer is kept as a fixed amount. */
export type SaleDiscount = { mode: "lyd" | "pct"; value: number };

export type DiscountLine = {
  name: string;
  quantity: number;
  unitPriceLyd: number;
  /** The shop's price before any discount. 0 = not known here, left to the server. */
  listPriceLyd: number;
  /** Lowest price the item may be sold at. 0 = none. */
  minPriceLyd: number;
};

export type DiscountProblem =
  | { kind: "too-big" }
  | { kind: "min-price"; name: string; minPriceLyd: number; unitPriceLyd: number }
  | { kind: "limit"; name: string; pct: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

export const subtotalOf = (lines: Pick<DiscountLine, "quantity" | "unitPriceLyd">[]) =>
  round2(lines.reduce((sum, l) => sum + l.quantity * l.unitPriceLyd, 0));

/** The discount in dinars. It can be more than the invoice when items were removed after it was applied. */
export function discountAmountLyd(discount: SaleDiscount | null, subtotalLyd: number): number {
  if (!discount || !(discount.value > 0)) return 0;
  return round2(discount.mode === "pct" ? subtotalLyd * (discount.value / 100) : discount.value);
}

/** Unit prices once the discount is shared over the lines, to the penny, the way the server shares it. */
function discountedUnitPrices(lines: DiscountLine[], amountLyd: number): number[] {
  const gross = lines.map((l) => Math.max(0, Math.round(l.quantity * l.unitPriceLyd * 100)));
  const sum = gross.reduce((a, b) => a + b, 0);
  const target = Math.max(0, Math.round((subtotalOf(lines) - amountLyd) * 100));
  if (!(amountLyd > 0.005) || sum <= 0 || target >= sum) return lines.map((l) => l.unitPriceLyd);
  const shares = gross.map((pennies, idx) => {
    const exact = (pennies / sum) * target;
    return { idx, gross: pennies, pennies: Math.floor(exact), rem: exact - Math.floor(exact) };
  });
  let left = target - shares.reduce((s, x) => s + x.pennies, 0);
  for (const share of [...shares].sort((a, b) => b.rem - a.rem || b.gross - a.gross)) {
    if (left-- <= 0) break;
    share.pennies += 1;
  }
  return shares.map((s) => Math.round((s.pennies / 100 / lines[s.idx].quantity) * 1e6) / 1e6);
}

/** Why a sale with this discount would be refused, or null. `maxPct` is the user's own limit (Infinity = none). */
export function discountProblem(lines: DiscountLine[], amountLyd: number, maxPct: number): DiscountProblem | null {
  if (amountLyd > subtotalOf(lines) + 0.005) return { kind: "too-big" };
  const prices = discountedUnitPrices(lines, amountLyd);
  for (const [i, line] of lines.entries()) {
    const unitPriceLyd = prices[i];
    if (line.minPriceLyd > 0 && unitPriceLyd < line.minPriceLyd - 0.005) {
      return { kind: "min-price", name: line.name, minPriceLyd: line.minPriceLyd, unitPriceLyd };
    }
    if (line.listPriceLyd > 0 && unitPriceLyd < line.listPriceLyd - 0.005) {
      const pct = ((line.listPriceLyd - unitPriceLyd) / line.listPriceLyd) * 100;
      if (pct > maxPct + 0.01) return { kind: "limit", name: line.name, pct };
    }
  }
  return null;
}

/** The lowest total these items can be sold for, or null when an item is already priced too low by itself. */
export function lowestTotalLyd(lines: DiscountLine[], maxPct: number): number | null {
  if (discountProblem(lines, 0, maxPct)) return null;
  const subtotalLyd = subtotalOf(lines);
  let ratio = 0;
  for (const l of lines) {
    if (!(l.unitPriceLyd > 0)) continue;
    const floor = Math.max(l.minPriceLyd, Number.isFinite(maxPct) ? l.listPriceLyd * (1 - maxPct / 100) : 0);
    ratio = Math.max(ratio, floor / l.unitPriceLyd);
  }
  // Sharing whole pennies can push one line just under its floor, so go up until the real check passes
  const all = Math.round(subtotalLyd * 100);
  let step = 1;
  for (let pennies = Math.ceil(all * ratio - 1e-6), tries = 1; pennies < all; pennies += step, tries++) {
    if (!discountProblem(lines, round2(subtotalLyd - pennies / 100), maxPct)) return pennies / 100;
    if (tries % 50 === 0) step *= 2;
  }
  return subtotalLyd;
}
