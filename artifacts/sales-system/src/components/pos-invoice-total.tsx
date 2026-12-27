import React, { useRef, useState } from "react";
import { AlertTriangle, Percent, X } from "lucide-react";
import { NumericInput } from "@/components/numeric-input";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DiscountLine,
  DiscountProblem,
  SaleDiscount,
  discountAmountLyd,
  discountProblem,
  lowestTotalLyd,
  subtotalOf,
} from "@/lib/discount";
import { cn } from "@/lib/utils";

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const round2 = (n: number) => Math.round(n * 100) / 100;

/** «10%» or «2 د.ل», as the cashier typed it. */
export const discountLabel = (d: SaleDiscount) => (d.mode === "pct" ? `${money(d.value)}%` : `${money(d.value)} د.ل`);

export function discountProblemText(problem: DiscountProblem, maxPct: number, subtotalLyd: number): string {
  if (problem.kind === "too-big") return `الخصم أكبر من إجمالي الفاتورة (${money(subtotalLyd)} د.ل)`;
  if (problem.kind === "min-price") return `أقل من الحد الأدنى لسعر «${problem.name}» (${money(problem.minPriceLyd)} د.ل)`;
  return `يتجاوز حد الخصم المسموح لك (${money(maxPct)}%) على «${problem.name}»`;
}

type Tab = "lyd" | "pct" | "final";
const TABS: [Tab, string][] = [
  ["lyd", "مبلغ"],
  ["pct", "نسبة %"],
  ["final", "السعر النهائي"],
];
const PRESETS = [5, 10, 15];

type Limits = { lines: DiscountLine[]; maxPct: number };

/** Mounted only while the window is open, so it always starts from the applied discount. */
function DiscountForm({
  lines,
  maxPct,
  discount,
  onApply,
  onCancel,
  inputRef,
}: Limits & {
  discount: SaleDiscount | null;
  onApply: (discount: SaleDiscount) => void;
  onCancel: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const [tab, setTab] = useState<Tab>(discount?.mode ?? "pct");
  const [value, setValue] = useState(discount?.value ?? 0);

  const subtotalLyd = subtotalOf(lines);
  const typed: SaleDiscount =
    tab === "final" ? { mode: "lyd", value: round2(subtotalLyd - value) } : { mode: tab, value };
  const amountLyd = discountAmountLyd(typed, subtotalLyd);

  let error: string | null = null;
  let lowest: number | null = null;
  if (value > 0) {
    if (tab === "final" && value > subtotalLyd + 0.005) error = `السعر النهائي أكبر من إجمالي الفاتورة (${money(subtotalLyd)} د.ل)`;
    else if (tab === "pct" && value > 100) error = "النسبة لا يمكن أن تزيد على 100%";
    else {
      const problem = discountProblem(lines, amountLyd, maxPct);
      if (problem) error = discountProblemText(problem, maxPct, subtotalLyd);
      if (problem && problem.kind !== "too-big") lowest = lowestTotalLyd(lines, maxPct);
    }
  }
  const canApply = !error && amountLyd > 0;

  // The typed number stays when the tab changes: it is often typed before the right tab is chosen
  const focusInput = () => {
    inputRef.current?.focus();
    inputRef.current?.select();
  };

  return (
    <form
      className="space-y-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (canApply) onApply(typed);
      }}
    >
      <div className="flex gap-1 rounded-lg bg-muted p-1" role="group" aria-label="طريقة الخصم">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => {
              setTab(key);
              focusInput();
            }}
            className={cn(
              "flex-1 h-9 rounded-md text-xs font-bold transition-colors cursor-pointer",
              tab === key ? "bg-primary text-primary-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="relative">
        <NumericInput
          ref={inputRef}
          value={value}
          onChange={setValue}
          placeholder="0"
          dir="ltr"
          aria-label={tab === "final" ? "السعر النهائي" : "قيمة الخصم"}
          aria-invalid={error !== null}
          className={cn(
            "h-12 text-center text-xl md:text-xl font-black font-mono border-2 px-12",
            error ? "border-rose-500 focus-visible:ring-rose-500" : "border-emerald-600 focus-visible:ring-emerald-600",
          )}
        />
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-muted-foreground">
          {tab === "pct" ? "%" : "د.ل"}
        </span>
      </div>

      {tab === "pct" && (
        <div className="flex gap-1.5">
          {PRESETS.map((pct) => (
            <button
              key={pct}
              type="button"
              disabled={pct > maxPct}
              title={pct > maxPct ? `الحد المسموح لك ${money(maxPct)}%` : undefined}
              onClick={() => {
                setValue(pct);
                inputRef.current?.focus();
              }}
              className={cn(
                "flex-1 h-9 rounded-lg border text-sm font-mono font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                value === pct ? "bg-emerald-600 text-white border-emerald-600" : "bg-background hover:bg-muted text-foreground",
              )}
            >
              {pct}%
            </button>
          ))}
        </div>
      )}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-xs font-bold leading-relaxed text-rose-700 dark:text-rose-300"
        >
          <div>{error}</div>
          {lowest !== null && <div>أقل إجمالي ممكن لهذه الفاتورة: {money(lowest)} د.ل</div>}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 text-xs min-h-7">
          <span className="text-muted-foreground">
            الخصم{" "}
            <b className="text-rose-600 dark:text-rose-400">
              <bdi dir="ltr" className="font-mono">{amountLyd > 0 ? `−${money(amountLyd)}` : "0"}</bdi> د.ل
            </b>
            {tab !== "pct" && amountLyd > 0 && (
              <>
                {" "}
                <bdi dir="ltr" className="font-mono">({((amountLyd / subtotalLyd) * 100).toFixed(1)}%)</bdi>
              </>
            )}
          </span>
          <span className="font-bold text-foreground">
            يدفع الزبون{" "}
            <b className="font-mono text-lg text-emerald-700 dark:text-emerald-400">{money(round2(subtotalLyd - amountLyd))}</b> د.ل
          </span>
        </div>
      )}
      {Number.isFinite(maxPct) && !error && (
        <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">الحد المسموح لك: {money(maxPct)}%</div>
      )}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!canApply}
          className="flex-1 h-10 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition-colors cursor-pointer disabled:bg-muted disabled:text-muted-foreground disabled:cursor-not-allowed"
        >
          تطبيق (Enter)
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-10 px-4 rounded-lg border bg-background hover:bg-muted text-sm font-bold text-foreground transition-colors cursor-pointer"
        >
          إلغاء
        </button>
      </div>
    </form>
  );
}

/** The total under the cart, with the whole-invoice discount: a button, its window, and one line once applied. */
export function PosInvoiceTotal({
  lines,
  maxPct,
  discount,
  onDiscountChange,
  canGiveDiscount,
  itemDiscountLyd,
  usdRate,
  open,
  onOpenChange,
  onClosed,
}: Limits & {
  discount: SaleDiscount | null;
  onDiscountChange: (discount: SaleDiscount | null) => void;
  canGiveDiscount: boolean;
  /** Reductions typed on the items themselves, already inside the lines' prices. */
  itemDiscountLyd: number;
  usdRate: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Done with the discount: give the focus back to the search box, so the next scan lands there. */
  onClosed: () => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const leftForElsewhere = useRef(false);
  const subtotalLyd = subtotalOf(lines);
  const amountLyd = discountAmountLyd(discount, subtotalLyd);
  const totalLyd = Math.max(0, round2(subtotalLyd - amountLyd));
  // The cart can change after the discount was applied, so it is checked again here
  const problem = discount ? discountProblem(lines, amountLyd, maxPct) : null;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverAnchor asChild>
        <div className="px-3 py-2 bg-primary/5 border-t border-b space-y-1.5" data-testid="pos-invoice-total">
          {discount && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs font-bold text-rose-700 dark:text-rose-300">
              <div className="flex items-center gap-2 h-9 ps-2.5">
                <span className="shrink-0">خصم{discount.mode === "pct" ? ` ${money(discount.value)}%` : ""}</span>
                <span className="shrink-0">
                  <bdi dir="ltr" className="font-mono">−{money(amountLyd)}</bdi> د.ل
                </span>
                <span className="font-medium text-muted-foreground truncate">من {money(subtotalLyd)} د.ل</span>
                <div className="ms-auto flex items-center shrink-0">
                  <PopoverTrigger asChild>
                    <button type="button" className="h-9 px-2 text-foreground hover:underline cursor-pointer">
                      تعديل
                    </button>
                  </PopoverTrigger>
                  <button
                    type="button"
                    onClick={() => {
                      onDiscountChange(null);
                      onClosed();
                    }}
                    title="إلغاء الخصم"
                    aria-label="إلغاء الخصم"
                    className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-rose-500/15 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {problem && (
                <div role="alert" className="flex items-start gap-1.5 border-t border-rose-500/30 px-2.5 py-1.5 leading-relaxed">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>{discountProblemText(problem, maxPct, subtotalLyd)}</span>
                </div>
              )}
            </div>
          )}

          {itemDiscountLyd > 0.005 && (
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>تخفيض أسعار الأصناف</span>
              <span className="font-bold text-rose-600 dark:text-rose-400">
                <bdi dir="ltr" className="font-mono">−{money(itemDiscountLyd)}</bdi> د.ل
              </span>
            </div>
          )}

          <div className="flex justify-between items-center gap-2">
            <div className="flex flex-col">
              <span className="text-sm font-semibold text-foreground">الإجمالي النهائي</span>
              {usdRate > 0 && (
                <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  المعادل: ${(totalLyd / usdRate).toFixed(2)} USD
                </span>
              )}
            </div>
            <span className="text-lg font-black text-primary font-mono">
              {totalLyd.toLocaleString("en-US")} <span className="text-xs font-normal">د.ل</span>
            </span>
            {canGiveDiscount && !discount && (
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border bg-card text-sm font-bold text-foreground hover:bg-muted data-[state=open]:border-emerald-600 transition-colors cursor-pointer shrink-0"
                >
                  <Percent className="h-3.5 w-3.5 text-emerald-600" />
                  خصم
                  <kbd className="font-mono px-1 py-0.5 rounded bg-muted border text-[10px] font-normal text-muted-foreground">F3</kbd>
                </button>
              </PopoverTrigger>
            )}
          </div>
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        sideOffset={6}
        collisionPadding={8}
        dir="rtl"
        aria-label="خصم على الفاتورة"
        className="w-[calc(var(--radix-popover-trigger-width)-1.25rem)] min-w-[300px] max-w-[400px] rounded-xl p-3 shadow-xl no-print"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          leftForElsewhere.current = false;
          inputRef.current?.focus();
          inputRef.current?.select();
        }}
        onInteractOutside={() => {
          leftForElsewhere.current = true;
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          // Closed by going to another box: leave the focus there
          if (!leftForElsewhere.current) onClosed();
        }}
      >
        <DiscountForm
          lines={lines}
          maxPct={maxPct}
          discount={discount}
          inputRef={inputRef}
          onApply={(d) => {
            onDiscountChange(d);
            onOpenChange(false);
          }}
          onCancel={() => onOpenChange(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
