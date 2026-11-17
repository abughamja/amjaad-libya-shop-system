// How an invoice was actually paid: the method used at the sale plus any later
// debt payments that settled it (e.g. sold on credit, paid later by card).

export interface Settlement {
  method: string;
  amountLyd: number;
  date: string;
  source: "sale" | "payment";
}

const LABELS: Record<string, string> = {
  CASH: "نقدي",
  BANK_TRANSFER: "حوالة مصرفية",
  BANK_CARD: "بطاقة مصرفية",
  CERTIFIED_CHECK: "صك مصدق",
};

const COLORS: Record<string, string> = {
  CASH: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  BANK_TRANSFER: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  BANK_CARD: "bg-violet-500/10 text-violet-700 dark:text-violet-400",
  CERTIFIED_CHECK: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
};

const label = (m: string) => LABELS[m] ?? m;

interface Props {
  paidMethods?: string[];
  settlements?: Settlement[];
  /** The invoice's own payment method, used when no settlement data was returned */
  fallbackMethod?: string;
  type?: string;
}

export function PaidVia({ paidMethods, settlements, fallbackMethod, type }: Props) {
  if (type === "Proforma" || !paidMethods) {
    return <span>{label(String(fallbackMethod ?? ""))}</span>;
  }
  if (paidMethods.length === 0) {
    return (
      <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-red-500/10 text-red-700 dark:text-red-400">
        آجل
      </span>
    );
  }
  const details = (settlements ?? [])
    .map(
      (s) =>
        `${label(s.method)}: ${Number(s.amountLyd).toLocaleString("en-US")} د.ل — ${
          s.source === "sale" ? "عند البيع" : `دفعة بتاريخ ${new Date(s.date).toLocaleDateString("en-CA")}`
        }`,
    )
    .join("\n");
  return (
    <span className="inline-flex flex-wrap gap-1" title={details}>
      {paidMethods.map((m) => (
        <span key={m} className={`text-xs px-2 py-0.5 rounded-full font-medium ${COLORS[m] ?? "bg-muted text-foreground"}`}>
          {label(m)}
        </span>
      ))}
    </span>
  );
}

/** Lines like "بطاقة مصرفية: 30 د.ل — دفعة بتاريخ 2026-10-30" for invoice detail views. */
export function SettlementList({ settlements }: { settlements?: Settlement[] }) {
  if (!settlements?.length) return null;
  return (
    <ul className="text-xs space-y-0.5">
      {settlements.map((s, i) => (
        <li key={i} className="flex justify-between gap-3">
          <span>
            {label(s.method)} — {s.source === "sale" ? "عند البيع" : `دفعة ${new Date(s.date).toLocaleDateString("en-CA")}`}
          </span>
          <span className="font-mono">{Number(s.amountLyd).toLocaleString("en-US")} د.ل</span>
        </li>
      ))}
    </ul>
  );
}
