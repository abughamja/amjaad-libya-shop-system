import { sqliteClient } from "@workspace/db";

// Which money settled each invoice: what was paid at the sale, plus later customer
// (debt) payments. Payments settle a customer's oldest invoices first — the same
// rule used for balances and statuses — so a debt paid later by card shows on
// the invoice as paid by card.

export type PaymentMethodCode = "CASH" | "BANK_TRANSFER" | "BANK_CARD" | "CERTIFIED_CHECK";

export function normalizePaymentMethod(method?: string | null): PaymentMethodCode {
  const m = String(method || "").toUpperCase();
  if (m.includes("CARD") || m.includes("بطاقة")) return "BANK_CARD";
  if (m.includes("TRANSFER") || m.includes("حوالة") || m === "BANK") return "BANK_TRANSFER";
  if (m.includes("CHECK") || m.includes("صك")) return "CERTIFIED_CHECK";
  return "CASH";
}

export interface Settlement {
  method: PaymentMethodCode;
  amountLyd: number;
  date: string;
  source: "sale" | "payment";
  paymentId?: number;
}

export interface InvoiceSettlement {
  settlements: Settlement[];
  /** Distinct methods that actually paid this invoice, largest amount first. Empty = nothing paid yet. */
  paidMethods: PaymentMethodCode[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// SQLite CURRENT_TIMESTAMP gives "YYYY-MM-DD HH:MM:SS" in UTC without a zone marker
const isoUtc = (v: unknown) => {
  const s = String(v ?? "");
  return s.includes(" ") && !s.includes("T") ? s.replace(" ", "T") + "Z" : s;
};

/**
 * Settlements for every non-quote invoice, keyed by invoice id.
 * Pass customer ids to limit the work to those customers.
 */
export async function settlementsByInvoice(customerIds?: number[]): Promise<Map<number, InvoiceSettlement>> {
  const filter = customerIds?.length ? `AND customer_id IN (${customerIds.map(() => "?").join(",")})` : "";
  const args = customerIds?.length ? customerIds : [];
  const invoices = (
    await sqliteClient.execute({
      sql: `SELECT id, customer_id, created_at, total_lyd, paid_lyd, payment_method
            FROM invoices WHERE type != 'Proforma' ${filter}
            ORDER BY customer_id, created_at ASC, id ASC`,
      args,
    })
  ).rows as any[];
  const payments = (
    await sqliteClient.execute({
      sql: `SELECT id, customer_id, created_at, amount_lyd, payment_method
            FROM customer_payments WHERE 1 = 1 ${filter}
            ORDER BY customer_id, created_at ASC, id ASC`,
      args,
    })
  ).rows as any[];

  // Remaining amount of each payment, queued per customer in date order
  const queues = new Map<number, { id: number; date: string; method: PaymentMethodCode; left: number }[]>();
  for (const p of payments) {
    const cid = Number(p.customer_id);
    const q = queues.get(cid) ?? [];
    q.push({ id: Number(p.id), date: isoUtc(p.created_at), method: normalizePaymentMethod(p.payment_method), left: Number(p.amount_lyd) || 0 });
    queues.set(cid, q);
  }

  const result = new Map<number, InvoiceSettlement>();
  for (const inv of invoices) {
    const total = Number(inv.total_lyd) || 0;
    const paidAtSale = Math.min(total, Number(inv.paid_lyd) || 0);
    const settlements: Settlement[] = [];
    if (paidAtSale > 0.005) {
      settlements.push({ method: normalizePaymentMethod(inv.payment_method), amountLyd: round2(paidAtSale), date: isoUtc(inv.created_at), source: "sale" });
    }
    let unpaid = total - paidAtSale;
    const queue = queues.get(Number(inv.customer_id)) ?? [];
    while (unpaid > 0.005 && queue.length) {
      const pay = queue[0];
      const used = Math.min(pay.left, unpaid);
      if (used > 0.005) {
        settlements.push({ method: pay.method, amountLyd: round2(used), date: pay.date, source: "payment", paymentId: pay.id });
      }
      pay.left -= used;
      unpaid -= used;
      if (pay.left <= 0.005) queue.shift();
    }
    const byMethod = new Map<PaymentMethodCode, number>();
    for (const s of settlements) byMethod.set(s.method, (byMethod.get(s.method) ?? 0) + s.amountLyd);
    result.set(Number(inv.id), {
      settlements,
      paidMethods: [...byMethod.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m),
    });
  }
  return result;
}
