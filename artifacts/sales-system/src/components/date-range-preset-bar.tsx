import React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RefreshCw, FileSpreadsheet, Printer, Calendar } from "lucide-react";
import { cn } from "@/lib/utils";

export interface DateRangePresetBarProps {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onExport?: () => void;
  onPrint?: () => void;
  children?: React.ReactNode;
  className?: string;
  showAllTime?: boolean;
}

export function getLocalToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function getDateOffset(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function getMonthStart(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-01`;
}

export function getLastMonthRange(): { from: string; to: string } {
  const d = new Date();
  const firstOfThisMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  const lastDayOfLastMonth = new Date(firstOfThisMonth.getTime() - 86400000);
  const firstDayOfLastMonth = new Date(lastDayOfLastMonth.getFullYear(), lastDayOfLastMonth.getMonth(), 1);
  const toStr = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return {
    from: toStr(firstDayOfLastMonth),
    to: toStr(lastDayOfLastMonth),
  };
}

export function getYearStart(): string {
  const d = new Date();
  return `${d.getFullYear()}-01-01`;
}

export function DateRangePresetBar({
  from,
  to,
  onChange,
  onRefresh,
  isRefreshing,
  onExport,
  onPrint,
  children,
  className,
  showAllTime = true,
}: DateRangePresetBarProps) {
  const today = getLocalToday();
  const yesterday = getDateOffset(-1);
  const last7 = getDateOffset(-6);
  const last30 = getDateOffset(-29);
  const thisMonthStart = getMonthStart();
  const lastMonth = getLastMonthRange();
  const thisYearStart = getYearStart();

  // Detect which preset is currently active
  const isToday = from === today && to === today;
  const isYesterday = from === yesterday && to === yesterday;
  const isLast7 = from === last7 && to === today;
  const isLast30 = from === last30 && to === today;
  const isThisMonth = from === thisMonthStart && to === today;
  const isLastMonth = from === lastMonth.from && to === lastMonth.to;
  const isThisYear = from === thisYearStart && to === today;
  const isAllTime = from === "2020-01-01" && to === today;

  const presets = [
    { label: "اليوم", active: isToday, onClick: () => onChange(today, today) },
    { label: "أمس", active: isYesterday, onClick: () => onChange(yesterday, yesterday) },
    { label: "آخر 7 أيام", active: isLast7, onClick: () => onChange(last7, today) },
    { label: "آخر 30 يوماً", active: isLast30, onClick: () => onChange(last30, today) },
    { label: "هذا الشهر", active: isThisMonth, onClick: () => onChange(thisMonthStart, today) },
    { label: "الشهر السابق", active: isLastMonth, onClick: () => onChange(lastMonth.from, lastMonth.to) },
    { label: "هذا العام", active: isThisYear, onClick: () => onChange(thisYearStart, today) },
    ...(showAllTime
      ? [{ label: "الكل", active: isAllTime, onClick: () => onChange("2020-01-01", today) }]
      : []),
  ];

  return (
    <div
      className={cn(
        "no-print bg-card/80 backdrop-blur-sm rounded-xl border border-border/80 p-3.5 shadow-sm space-y-3",
        className
      )}
    >
      {/* Quick Preset Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-muted-foreground flex items-center gap-1 ml-1">
            <Calendar className="h-3.5 w-3.5 text-primary" />
            الفترة:
          </span>
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={p.onClick}
              className={cn(
                "text-xs px-2.5 py-1 rounded-lg border font-medium transition-all duration-150 select-none",
                p.active
                  ? "bg-primary text-primary-foreground border-primary shadow-xs font-bold"
                  : "bg-muted/40 hover:bg-muted text-foreground border-border/60 hover:border-primary/40"
              )}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Action Buttons (Refresh, Export, Print) */}
        <div className="flex items-center gap-1.5 mr-auto">
          {onRefresh && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="h-8 px-2.5 text-xs gap-1.5 border-border/70 hover:bg-muted"
              title="تحديث البيانات لحظياً"
            >
              <RefreshCw className={cn("h-3.5 w-3.5 text-primary", isRefreshing && "animate-spin")} />
              <span>تحديث</span>
            </Button>
          )}
          {onExport && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onExport}
              className="h-8 px-2.5 text-xs gap-1.5 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
              title="تصدير إلى ملف إكسل Excel"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>تصدير إكسل</span>
            </Button>
          )}
          {onPrint && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onPrint}
              className="h-8 px-2.5 text-xs gap-1.5 border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
              title="طباعة التقرير"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>طباعة</span>
            </Button>
          )}
        </div>
      </div>

      {/* Inputs & Custom Slots */}
      <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-border/50 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <span>من:</span>
          <Input
            type="date"
            value={from}
            onChange={(e) => onChange(e.target.value, to)}
            className="h-8 w-36 text-xs font-mono bg-background"
          />
          <span>إلى:</span>
          <Input
            type="date"
            value={to}
            onChange={(e) => onChange(from, e.target.value)}
            className="h-8 w-36 text-xs font-mono bg-background"
          />
        </div>

        {children && <div className="flex items-center gap-2 flex-wrap">{children}</div>}
      </div>
    </div>
  );
}
