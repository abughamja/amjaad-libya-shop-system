import React, { useState, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building,
  Landmark,
  Wallet,
  Coins,
  Lock,
  Printer,
  RefreshCw,
  FileSpreadsheet,
  ArrowRightLeft,
  ArrowUpRight,
  ArrowDownLeft,
  TrendingUp,
  TrendingDown,
  Calculator,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Loader2,
  Calendar,
  CalendarDays,
  ShieldCheck,
  Check,
  Percent,
  Send,
  FileText,
} from "lucide-react";
import { openWhatsApp, shiftClosureSummaryMessage } from "@/lib/whatsapp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { exportToExcel } from "@/lib/export";
import { DateRangePresetBar } from "@/components/date-range-preset-bar";
import { TableSkeleton, KpiGridSkeleton, EmptyState } from "@/components/ui-states";
import { EditOnly } from "@/lib/auth";

async function apiFetch<T = unknown>(path: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw { data, status: res.status };
  return data as T;
}

const fmt = (n?: number) =>
  Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtUsd = (n?: number) =>
  `$ ${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () => new Date().toLocaleDateString("en-CA");
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA");

function getDatePreset(preset: "today" | "yesterday" | "last7" | "thisMonth" | "lastMonth") {
  const now = new Date();
  const toIso = (d: Date) => d.toLocaleDateString("en-CA");
  if (preset === "today") {
    const t = toIso(now);
    return { from: t, to: t };
  }
  if (preset === "yesterday") {
    const y = new Date(Date.now() - 86400000);
    const t = toIso(y);
    return { from: t, to: t };
  }
  if (preset === "last7") {
    const f = new Date(Date.now() - 7 * 86400000);
    return { from: toIso(f), to: toIso(now) };
  }
  if (preset === "thisMonth") {
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: toIso(firstDay), to: toIso(now) };
  }
  if (preset === "lastMonth") {
    const firstDayPrev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastDayPrev = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: toIso(firstDayPrev), to: toIso(lastDayPrev) };
  }
  return { from: toIso(now), to: toIso(now) };
}

function GrowthBadge({ value, invert = false }: { value: number | null | undefined; invert?: boolean }) {
  if (value === null || value === undefined || isNaN(value)) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const isPositive = value > 0;
  const isGood = invert ? !isPositive : isPositive;
  const color = isGood
    ? "text-emerald-700 bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300"
    : "text-red-700 bg-red-100 dark:bg-red-950/60 dark:text-red-300 border-red-300";
  return (
    <span
      className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-xs font-mono font-bold border ${color}`}
      title="مقارنة بالفترة السابقة المماثلة"
    >
      {isPositive ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
      {isPositive ? `+${value}%` : `${value}%`}
    </span>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   1. قائمة الدخل والأرباح الشاملة (P&L Income Statement)
   ═══════════════════════════════════════════════════════════════════════════ */

/** The answer of GET /api/reports/pnl. Typed by name: this page once read names the server never sent and showed NaN. */
interface PnlPeriod {
  invoiceCount: number;
  grossSalesLyd: number; grossSalesUsd: number;
  returnsLyd: number; returnsUsd: number;
  netRevenueLyd: number; netRevenueUsd: number;
  netCogsLyd: number; netCogsUsd: number;
  grossProfitLyd: number; grossProfitUsd: number; grossMarginPct: number;
  totalExpensesLyd: number; totalExpensesUsd: number;
  expensesByCategory: { category: string; totalLyd: number; totalUsd: number }[];
  netProfitLyd: number; netProfitUsd: number; netMarginPct: number;
}
interface PnlReport {
  current: PnlPeriod;
  /** null when there is nothing to compare with */
  growth: Record<"revenueGrowthPct" | "grossProfitGrowthPct" | "expensesGrowthPct" | "netProfitGrowthPct", number | null>;
}

export function PnlStatementTab() {
  const [activePreset, setActivePreset] = useState<string>("thisMonth");
  const initialDates = useMemo(() => getDatePreset("thisMonth"), []);
  const [from, setFrom] = useState(initialDates.from);
  const [to, setTo] = useState(initialDates.to);

  const { data, isLoading, refetch } = useQuery<PnlReport>({
    queryKey: ["finance-pnl", from, to],
    queryFn: () => apiFetch(`/api/reports/pnl?from=${from}&to=${to}`),
  });

  const setPreset = (preset: "today" | "yesterday" | "last7" | "thisMonth" | "lastMonth") => {
    setActivePreset(preset);
    const dates = getDatePreset(preset);
    setFrom(dates.from);
    setTo(dates.to);
  };

  const cur = data?.current;
  const growth = data?.growth;

  const handlePrint = () => {
    window.print();
  };

  const handleExport = () => {
    if (!cur) return;
    const rows = [
      ["إيرادات المبيعات الإجمالية (Gross Sales)", cur.grossSalesLyd, cur.grossSalesUsd],
      ["يُطرح: مردودات المبيعات (Sales Returns)", cur.returnsLyd, cur.returnsUsd],
      ["صافي إيرادات المبيعات (Net Revenue)", cur.netRevenueLyd, cur.netRevenueUsd],
      ["يُطرح: تكلفة البضاعة المباعة (COGS)", cur.netCogsLyd, cur.netCogsUsd],
      ["مجمل الربح التشغيلي (Gross Profit)", cur.grossProfitLyd, cur.grossProfitUsd],
      ["هامش مجمل الربح %", `${cur.grossMarginPct}%`, ""],
      ["المصروفات التشغيلية (Operating Expenses):", "", ""],
      ...cur.expensesByCategory.map((e) => [`  - مصروفات: ${e.category}`, e.totalLyd, e.totalUsd]),
      ["إجمالي المصروفات التشغيلية", cur.totalExpensesLyd, cur.totalExpensesUsd],
      ["صافي الربح النهائي (Net Profit)", cur.netProfitLyd, cur.netProfitUsd],
      ["هامش صافي الربح %", `${cur.netMarginPct}%`, ""],
    ];

    exportToExcel(
      `قائمة-الدخل-والأرباح-${from}-إلى-${to}`,
      ["البند المحاسبي", "القيمة بالدينار الليبي (د.ل)", "القيمة بالدولار ($)"],
      rows,
    );
  };

  return (
    <div className="space-y-6">
      {/* Date Presets and Custom Filter Toolbar */}
      <DateRangePresetBar
        from={from}
        to={to}
        onChange={(f, t) => {
          setFrom(f);
          setTo(t);
        }}
        onRefresh={() => refetch()}
        isRefreshing={isLoading}
        onExport={handleExport}
        onPrint={handlePrint}
      />

      {isLoading ? (
        <div className="space-y-4">
          <KpiGridSkeleton count={4} columns={4} />
          <TableSkeleton rows={8} columns={4} />
        </div>
      ) : !cur ? (
        <EmptyState
          icon={Calculator}
          title="تعذر تحميل بيانات قائمة الدخل"
          description="يرجى التحقق من صحة التواريخ أو إعادة المحاولة."
        />
      ) : (
        <>
          {/* Top KPI Cards with Growth Indicators */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="bg-card border shadow-sm">
              <CardHeader className="p-4 pb-2">
                <div className="flex justify-between items-start">
                  <span className="text-xs font-medium text-muted-foreground">صافي إيرادات المبيعات</span>
                  <GrowthBadge value={growth?.revenueGrowthPct} />
                </div>
                <CardTitle className="text-2xl font-black font-mono text-foreground mt-1">
                  {fmt(cur.netRevenueLyd)} <span className="text-sm font-normal text-muted-foreground">د.ل</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                <div className="text-xs text-muted-foreground flex justify-between items-center mt-1">
                  <span>{fmtUsd(cur.netRevenueUsd)}</span>
                  <span>{cur.invoiceCount} فاتورة</span>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card border shadow-sm">
              <CardHeader className="p-4 pb-2">
                <div className="flex justify-between items-start">
                  <span className="text-xs font-medium text-muted-foreground">مجمل الربح التشغيلي</span>
                  <GrowthBadge value={growth?.grossProfitGrowthPct} />
                </div>
                <CardTitle className="text-2xl font-black font-mono text-emerald-600 mt-1">
                  {fmt(cur.grossProfitLyd)} <span className="text-sm font-normal text-muted-foreground">د.ل</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                <div className="text-xs text-muted-foreground flex justify-between items-center mt-1">
                  <span>{fmtUsd(cur.grossProfitUsd)}</span>
                  <span className="font-bold text-emerald-600">هامش {cur.grossMarginPct}%</span>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card border shadow-sm">
              <CardHeader className="p-4 pb-2">
                <div className="flex justify-between items-start">
                  <span className="text-xs font-medium text-muted-foreground">المصروفات التشغيلية</span>
                  <GrowthBadge value={growth?.expensesGrowthPct} invert />
                </div>
                <CardTitle className="text-2xl font-black font-mono text-red-600 mt-1">
                  {fmt(cur.totalExpensesLyd)} <span className="text-sm font-normal text-muted-foreground">د.ل</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                <div className="text-xs text-muted-foreground flex justify-between items-center mt-1">
                  <span>{fmtUsd(cur.totalExpensesUsd)}</span>
                  <span>{cur.expensesByCategory.length} بنود مصروفات</span>
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card border shadow-sm ring-1 ring-emerald-500/30">
              <CardHeader className="p-4 pb-2">
                <div className="flex justify-between items-start">
                  <span className="text-xs font-bold text-foreground">صافي الربح النهائي (Net Profit)</span>
                  <GrowthBadge value={growth?.netProfitGrowthPct} />
                </div>
                <CardTitle
                  className={`text-2xl font-black font-mono mt-1 ${
                    cur.netProfitLyd >= 0 ? "text-emerald-600" : "text-red-600"
                  }`}
                >
                  {fmt(cur.netProfitLyd)} <span className="text-sm font-normal text-muted-foreground">د.ل</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                <div className="text-xs text-muted-foreground flex justify-between items-center mt-1">
                  <span>{fmtUsd(cur.netProfitUsd)}</span>
                  <span
                    className={`font-bold ${
                      cur.netProfitLyd >= 0 ? "text-emerald-600" : "text-red-600"
                    }`}
                  >
                    صافي الهامش {cur.netMarginPct}%
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Structured Accounting Income Statement Table */}
          <div className="bg-card rounded-xl border shadow-sm overflow-hidden" dir="rtl">
            <div className="p-4 border-b bg-muted/40 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-base text-foreground">
                  قائمة الأرباح والخسائر الشاملة (Income Statement)
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  الفترة من {from} إلى {to} — المحاسبة التحليلية لصافي النتائج التشغيلية
                </p>
              </div>
              <Badge variant="outline" className="font-mono text-xs">
                العملة: دينار ليبي ودولار مجمد
              </Badge>
            </div>

            <Table>
              <TableHeader>
                <TableRow className="bg-muted/20">
                  <TableHead className="text-right w-1/2">البند المحاسبي</TableHead>
                  <TableHead className="text-center font-mono">القيمة بالدينار (د.ل)</TableHead>
                  <TableHead className="text-center font-mono">القيمة بالدولار ($)</TableHead>
                  <TableHead className="text-center font-mono">النسبة من المبيعات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {/* 1. الإيرادات الإجمالية */}
                <TableRow className="hover:bg-muted/10">
                  <TableCell className="font-medium text-foreground pr-6">
                    إيرادات المبيعات الإجمالية (Gross Sales)
                  </TableCell>
                  <TableCell className="text-center font-mono font-semibold">
                    {fmt(cur.grossSalesLyd)}
                  </TableCell>
                  <TableCell className="text-center font-mono text-muted-foreground">
                    {fmtUsd(cur.grossSalesUsd)}
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs text-muted-foreground">
                    100.0%
                  </TableCell>
                </TableRow>

                {/* 2. المردودات */}
                <TableRow className="hover:bg-muted/10 text-red-600">
                  <TableCell className="pr-10 text-sm">
                    (-) يُطرح: مردودات المبيعات (Sales Returns)
                  </TableCell>
                  <TableCell className="text-center font-mono font-semibold">
                    ({fmt(cur.returnsLyd)})
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    ({fmtUsd(cur.returnsUsd)})
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    {cur.grossSalesLyd > 0
                      ? `(${((cur.returnsLyd / cur.grossSalesLyd) * 100).toFixed(1)}%)`
                      : "0.0%"}
                  </TableCell>
                </TableRow>

                {/* 3. صافي المبيعات */}
                <TableRow className="bg-muted/30 font-bold">
                  <TableCell className="text-foreground pr-6">
                    (=) صافي إيرادات المبيعات (Net Revenue)
                  </TableCell>
                  <TableCell className="text-center font-mono font-bold text-foreground">
                    {fmt(cur.netRevenueLyd)}
                  </TableCell>
                  <TableCell className="text-center font-mono text-muted-foreground">
                    {fmtUsd(cur.netRevenueUsd)}
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    100.0%
                  </TableCell>
                </TableRow>

                {/* 4. تكلفة البضاعة المباعة */}
                <TableRow className="hover:bg-muted/10 text-amber-700 dark:text-amber-400">
                  <TableCell className="pr-10 text-sm">
                    (-) يُطرح: تكلفة البضاعة المباعة (COGS)
                  </TableCell>
                  <TableCell className="text-center font-mono font-semibold">
                    ({fmt(cur.netCogsLyd)})
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    ({fmtUsd(cur.netCogsUsd)})
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    {cur.netRevenueLyd > 0
                      ? `${((cur.netCogsLyd / cur.netRevenueLyd) * 100).toFixed(1)}%`
                      : "0.0%"}
                  </TableCell>
                </TableRow>

                {/* 5. مجمل الربح */}
                <TableRow className="bg-emerald-500/10 font-bold border-y-2 border-emerald-500/20">
                  <TableCell className="text-emerald-700 dark:text-emerald-300 pr-6">
                    (=) مجمل الربح التجاري (Gross Profit)
                  </TableCell>
                  <TableCell className="text-center font-mono font-black text-emerald-700 dark:text-emerald-400">
                    {fmt(cur.grossProfitLyd)}
                  </TableCell>
                  <TableCell className="text-center font-mono text-emerald-700 dark:text-emerald-400">
                    {fmtUsd(cur.grossProfitUsd)}
                  </TableCell>
                  <TableCell className="text-center font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {cur.grossMarginPct}%
                  </TableCell>
                </TableRow>

                {/* 6. المصروفات التشغيلية مفصلة */}
                <TableRow className="bg-muted/10 font-semibold">
                  <TableCell colSpan={4} className="pr-6 text-xs text-muted-foreground">
                    المصروفات التشغيلية والإدارية (Operating Expenses):
                  </TableCell>
                </TableRow>

                {cur.expensesByCategory.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-xs text-muted-foreground py-2">
                      لا توجد مصروفات مسجلة في هذه الفترة
                    </TableCell>
                  </TableRow>
                ) : (
                  cur.expensesByCategory.map(({ category, totalLyd, totalUsd }) => (
                    <TableRow key={category} className="hover:bg-muted/10 text-red-600">
                      <TableCell className="pr-12 text-xs">
                        • مصروفات: {category}
                      </TableCell>
                      <TableCell className="text-center font-mono text-xs">
                        ({fmt(totalLyd)})
                      </TableCell>
                      <TableCell className="text-center font-mono text-xs text-muted-foreground">
                        ({fmtUsd(totalUsd)})
                      </TableCell>
                      <TableCell className="text-center font-mono text-xs">
                        {cur.netRevenueLyd > 0
                          ? `${((totalLyd / cur.netRevenueLyd) * 100).toFixed(1)}%`
                          : "0.0%"}
                      </TableCell>
                    </TableRow>
                  ))
                )}

                {/* 7. إجمالي المصروفات */}
                <TableRow className="bg-red-500/5 font-semibold text-red-700 dark:text-red-400 border-t">
                  <TableCell className="pr-8 text-sm">
                    (-) إجمالي المصروفات التشغيلية (Total Operating Expenses)
                  </TableCell>
                  <TableCell className="text-center font-mono font-bold">
                    ({fmt(cur.totalExpensesLyd)})
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    ({fmtUsd(cur.totalExpensesUsd)})
                  </TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    {cur.netRevenueLyd > 0
                      ? `${((cur.totalExpensesLyd / cur.netRevenueLyd) * 100).toFixed(1)}%`
                      : "0.0%"}
                  </TableCell>
                </TableRow>

                {/* 8. صافي الربح النهائي */}
                <TableRow
                  className={`font-black text-base border-t-2 border-b-2 ${
                    cur.netProfitLyd >= 0
                      ? "bg-emerald-500/15 border-emerald-500 text-emerald-800 dark:text-emerald-300"
                      : "bg-red-500/15 border-red-500 text-red-800 dark:text-red-300"
                  }`}
                >
                  <TableCell className="pr-6">
                    (★) صافي الربح النهائي للفترة (Net Profit)
                  </TableCell>
                  <TableCell className="text-center font-mono font-black text-lg">
                    {fmt(cur.netProfitLyd)} د.ل
                  </TableCell>
                  <TableCell className="text-center font-mono font-bold">
                    {fmtUsd(cur.netProfitUsd)}
                  </TableCell>
                  <TableCell className="text-center font-mono font-black">
                    {cur.netMarginPct}%
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. الخزائن المتعددة والحسابات المصرفية (Multi-Vaults & Cash Flow)
   ═══════════════════════════════════════════════════════════════════════════ */

export function VaultsAndCashFlowTab() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [cashFlowFrom, setCashFlowFrom] = useState(daysAgo(29));
  const [cashFlowTo, setCashFlowTo] = useState(today());

  // Dialogs
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [isAddVaultOpen, setIsAddVaultOpen] = useState(false);
  const [transferSubmitting, setTransferSubmitting] = useState(false);

  // Transfer Form State
  const [fromVaultId, setFromVaultId] = useState<string>("");
  const [toVaultId, setToVaultId] = useState<string>("");
  const [transferAmount, setTransferAmount] = useState<number>(0);
  const [transferCurrency, setTransferCurrency] = useState<"LYD" | "USD">("LYD");
  const [transferNotes, setTransferNotes] = useState<string>("");

  // Add Vault Form State
  const [newVaultName, setNewVaultName] = useState<string>("");
  const [newVaultType, setNewVaultType] = useState<string>("BANK");
  const [newVaultCurrency, setNewVaultCurrency] = useState<string>("LYD");
  const [newVaultNotes, setNewVaultNotes] = useState<string>("");

  // Queries
  const { data: vaultsData, isLoading: vaultsLoading } = useQuery<any>({
    queryKey: ["finance-vaults"],
    queryFn: () => apiFetch("/api/finance/vaults"),
  });

  const { data: transfersData, isLoading: transfersLoading } = useQuery<any>({
    queryKey: ["finance-vault-transfers"],
    queryFn: () => apiFetch("/api/finance/vault-transfers?limit=50"),
  });

  const { data: cashFlowData, isLoading: cashFlowLoading } = useQuery<any>({
    queryKey: ["finance-cash-flow", cashFlowFrom, cashFlowTo],
    queryFn: () => apiFetch(`/api/finance/cash-flow?from=${cashFlowFrom}&to=${cashFlowTo}`),
  });

  const vaults: any[] = Array.isArray(vaultsData) ? vaultsData : (vaultsData?.vaults || []);
  const transfers: any[] = Array.isArray(transfersData) ? transfersData : (transfersData?.transfers || []);
  const cashFlow = cashFlowData;

  const handleCreateVault = async () => {
    if (!newVaultName.trim()) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى كتابة اسم الخزينة أو الحساب" });
      return;
    }
    try {
      await apiFetch("/api/finance/vaults", {
        method: "POST",
        body: JSON.stringify({
          name: newVaultName.trim(),
          type: newVaultType,
          currency: newVaultCurrency,
          notes: newVaultNotes.trim(),
        }),
      });
      toast({ title: "تم إنشاء الحساب بنجاح", description: newVaultName });
      setIsAddVaultOpen(false);
      setNewVaultName("");
      setNewVaultNotes("");
      queryClient.invalidateQueries({ queryKey: ["finance-vaults"] });
      queryClient.invalidateQueries({ queryKey: ["finance-cash-flow"] });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err?.data?.error || "فشل إنشاء الحساب" });
    }
  };

  const handleTransfer = async () => {
    if (!fromVaultId || !toVaultId) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى تحديد الخزينة المصدر والخزينة الوجهة" });
      return;
    }
    if (fromVaultId === toVaultId) {
      toast({ variant: "destructive", title: "تنبيه", description: "لا يمكن التحويل لنفس الخزينة" });
      return;
    }
    if (!transferAmount || transferAmount <= 0) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى إدخال مبلغ صحيح للتحويل" });
      return;
    }

    setTransferSubmitting(true);
    try {
      await apiFetch("/api/finance/vaults/transfer", {
        method: "POST",
        body: JSON.stringify({
          fromVaultId: Number(fromVaultId),
          toVaultId: Number(toVaultId),
          amount: transferAmount,
          currency: transferCurrency,
          notes: transferNotes.trim() || undefined,
        }),
      });
      toast({
        title: "تم التحويل بنجاح",
        description: `تم تحويل ${fmt(transferAmount)} ${transferCurrency} بنجاح`,
      });
      setIsTransferOpen(false);
      setTransferAmount(0);
      setTransferNotes("");
      queryClient.invalidateQueries({ queryKey: ["finance-vaults"] });
      queryClient.invalidateQueries({ queryKey: ["finance-vault-transfers"] });
      queryClient.invalidateQueries({ queryKey: ["finance-cash-flow"] });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في التحويل",
        description: err?.data?.error || "فشلت عملية التحويل",
      });
    } finally {
      setTransferSubmitting(false);
    }
  };

  const handleExportCashFlow = () => {
    if (!cashFlow) return;
    const inf = cashFlow.inflows;
    const out = cashFlow.outflows;
    const rows = [
      ["المقبوضات النقدية والمصرفية (Inflows):", ""],
      ["مبيعات نقدية (درج الكاشير)", inf.salesCashLyd],
      ["مبيعات بطاقات مصرفية", inf.salesCardLyd],
      ["مبيعات حوالات مصرفية", inf.salesTransferLyd],
      ["مبيعات صكوك مصدقة", inf.salesCheckLyd],
      ["سداد ديون العملاء المباشرة", inf.customerPaymentsLyd],
      ["إيداعات نقدية يدوية", inf.manualDepositsLyd],
      ["إجمالي المقبوضات (Total Inflows)", inf.totalInflowsLyd],
      ["", ""],
      ["المدفوعات والمصروفات (Outflows):", ""],
      ["مشتريات مسددة نقداً ومصرفياً", out.purchasesPaidLyd],
      ["سداد مستحقات الموردين", out.supplierPaymentsLyd],
      ["مصروفات تشغيلية وإدارية", out.expensesLyd],
      ["سحوبات نقدية يدوية", out.manualWithdrawalsLyd],
      ["رد مبالغ للعملاء (مرتجعات)", out.customerRefundsLyd],
      ["إجمالي المدفوعات (Total Outflows)", out.totalOutflowsLyd],
      ["", ""],
      ["صافي التدفق النقدي للفترة (Net Cash Flow)", cashFlow.netCashFlowLyd],
    ];

    exportToExcel(
      `كشف-التدفقات-النقدية-${cashFlowFrom}-إلى-${cashFlowTo}`,
      ["البند", "القيمة بالدينار الليبي (د.ل)"],
      rows,
    );
  };

  const vaultIcon = (type: string, currency: string) => {
    if (currency === "USD") return <Coins className="h-5 w-5 text-amber-500" />;
    if (type === "BANK") return <Landmark className="h-5 w-5 text-blue-500" />;
    return <Wallet className="h-5 w-5 text-emerald-500" />;
  };

  return (
    <div className="space-y-6">
      {/* Vault Cards Section */}
      <div className="space-y-3">
        <div className="flex justify-between items-center flex-wrap gap-2">
          <div>
            <h3 className="text-base font-bold text-foreground">الخزائن والحسابات المصرفية</h3>
            <p className="text-xs text-muted-foreground">
              متابعة أرصدة الخزينة الرئيسية، درج نقطة البيع، وحسابات البطاقات والحوالات المصرفية
            </p>
          </div>
          <div className="flex items-center gap-2">
            <EditOnly section="finance">
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => setIsAddVaultOpen(true)}
              >
                <Plus className="h-4 w-4" /> إضافة حساب / خزينة
              </Button>
            </EditOnly>
            <EditOnly section="finance">
              <Button
                size="sm"
                className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                onClick={() => setIsTransferOpen(true)}
              >
                <ArrowRightLeft className="h-4 w-4" /> تحويل بين الخزائن
              </Button>
            </EditOnly>
          </div>
        </div>

        {vaultsLoading ? (
          <div className="py-8 text-center text-muted-foreground flex justify-center items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> جاري تحميل أرصدة الخزائن...
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            {vaults.map((v) => (
              <Card key={v.id} className="bg-card border shadow-sm hover:border-primary/40 transition-all">
                <CardHeader className="p-3.5 pb-2">
                  <div className="flex justify-between items-start">
                    <div className="p-1.5 bg-muted rounded-lg">{vaultIcon(v.type, v.currency)}</div>
                    {Boolean(v.is_default) && (
                      <Badge variant="secondary" className="text-[10px]">
                        افتراضي
                      </Badge>
                    )}
                  </div>
                  <CardTitle className="text-sm font-bold mt-2 truncate" title={v.name}>
                    {v.name}
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-3.5 pt-0">
                  <div className="font-mono font-bold text-lg text-foreground mt-1">
                    {v.currency === "USD"
                      ? fmtUsd(v.balanceUsd ?? v.balance_usd ?? v.balance)
                      : `${fmt(v.balanceLyd ?? v.balance_lyd ?? v.balance)} د.ل`}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-1">
                    {v.type === "BANK" ? "حساب مصرفي" : v.currency === "USD" ? "خزينة نقد أجنبي" : "خزينة نقدية"}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Cash Flow Statement Section */}
      <div className="bg-card rounded-xl border p-5 shadow-sm space-y-4" dir="rtl">
        <div>
          <h3 className="font-bold text-base text-foreground">
            كشف التدفقات النقدية الشامل (Cash Flow Statement)
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            حركة الأموال الفعلية الداخلة والخارجة من المبيعات، المشتريات، المصروفات وسداد الديون
          </p>
        </div>

        <DateRangePresetBar
          from={cashFlowFrom}
          to={cashFlowTo}
          onChange={(f, t) => {
            setCashFlowFrom(f);
            setCashFlowTo(t);
          }}
          onExport={handleExportCashFlow}
        />

        {cashFlowLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <KpiGridSkeleton count={3} columns={3} />
          </div>
        ) : !cashFlow ? (
          <EmptyState
            icon={TrendingUp}
            title="تعذر احتساب التدفق النقدي"
            description="يرجى مراجعة التواريخ المختارة أو إعادة المحاولة."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Inflows Column */}
            <div className="bg-emerald-500/5 rounded-xl border border-emerald-500/20 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-emerald-500/20 pb-2">
                <span className="font-bold text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                  <ArrowDownLeft className="h-4 w-4 text-emerald-600" /> المقبوضات (Inflows)
                </span>
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                  {fmt(cashFlow.inflows.totalInflowsLyd)} د.ل
                </span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">مبيعات نقدية (كاشير):</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.inflows.salesCashLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">مبيعات بطاقات مصرفية:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.inflows.salesCardLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">مبيعات حوالات مصرفية:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.inflows.salesTransferLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">مبيعات صكوك مصدقة:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.inflows.salesCheckLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">سداد ديون العملاء:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.inflows.customerPaymentsLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">إيداعات نقدية يدوية:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.inflows.manualDepositsLyd)}</span>
                </div>
              </div>
            </div>

            {/* Outflows Column */}
            <div className="bg-red-500/5 rounded-xl border border-red-500/20 p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-red-500/20 pb-2">
                <span className="font-bold text-sm text-red-800 dark:text-red-300 flex items-center gap-1.5">
                  <ArrowUpRight className="h-4 w-4 text-red-600" /> المدفوعات (Outflows)
                </span>
                <span className="font-mono font-bold text-red-700 dark:text-red-400">
                  {fmt(cashFlow.outflows.totalOutflowsLyd)} د.ل
                </span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">مشتريات مسددة:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.outflows.purchasesPaidLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">سداد مستحقات الموردين:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.outflows.supplierPaymentsLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">مصروفات تشغيلية وإدارية:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.outflows.expensesLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">سحوبات نقدية يدوية:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.outflows.manualWithdrawalsLyd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">مبالغ مردودة للعملاء:</span>
                  <span className="font-mono font-medium">{fmt(cashFlow.outflows.customerRefundsLyd)}</span>
                </div>
              </div>
            </div>

            {/* Net Cash Flow Summary */}
            <div className="bg-muted/40 rounded-xl border p-4 flex flex-col justify-between space-y-3">
              <div>
                <span className="text-xs font-bold text-muted-foreground block">
                  صافي التدفق النقدي للفترة
                </span>
                <div
                  className={`text-2xl font-black font-mono mt-2 ${
                    cashFlow.netCashFlowLyd >= 0 ? "text-emerald-600" : "text-red-600"
                  }`}
                >
                  {fmt(cashFlow.netCashFlowLyd)} د.ل
                </div>
                <p className="text-[11px] text-muted-foreground mt-2 leading-relaxed">
                  الفرق بين كامل السيولة الداخلة للمنشأة والخارجة منها خلال الفترة المحددة.
                </p>
              </div>
              <div className="pt-2 border-t text-xs flex justify-between items-center text-muted-foreground">
                <span>حالة السيولة:</span>
                <Badge
                  variant={cashFlow.netCashFlowLyd >= 0 ? "default" : "destructive"}
                  className="font-bold"
                >
                  {cashFlow.netCashFlowLyd >= 0 ? "فائض سيولة إيجابي" : "عجز سيولة مؤقت"}
                </Badge>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Recent Inter-vault Transfers Log */}
      <div className="bg-card rounded-xl border shadow-sm overflow-hidden" dir="rtl">
        <div className="p-4 border-b bg-muted/40 flex justify-between items-center">
          <h4 className="font-bold text-sm text-foreground">سجل حركات التحويل بين الخزائن والحسابات</h4>
          <span className="text-xs text-muted-foreground">آخر 50 عملية</span>
        </div>

        {transfersLoading ? (
          <div className="py-6 text-center text-muted-foreground text-xs">جاري تحميل سجل التحويلات...</div>
        ) : transfers.length === 0 ? (
          <div className="py-6 text-center text-muted-foreground text-xs">لا توجد حركات تحويل مسجلة بعد</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">التاريخ والوقت</TableHead>
                <TableHead className="text-right">من خزينة / حساب</TableHead>
                <TableHead className="text-right">إلى خزينة / حساب</TableHead>
                <TableHead className="text-center font-mono">المبلغ المحول</TableHead>
                <TableHead className="text-right">البيان / الملاحظات</TableHead>
                <TableHead className="text-center">المستخدم</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transfers.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="text-xs font-mono">
                    {t.createdAt || t.created_at ? new Date(t.createdAt || t.created_at).toLocaleString("en-GB") : "—"}
                  </TableCell>
                  <TableCell className="text-xs font-medium text-red-600">
                    {t.fromVaultName || t.from_vault_name || `خزينة #${t.fromVaultId || t.from_vault_id}`}
                  </TableCell>
                  <TableCell className="text-xs font-medium text-emerald-600">
                    {t.toVaultName || t.to_vault_name || `خزينة #${t.toVaultId || t.to_vault_id}`}
                  </TableCell>
                  <TableCell className="text-center font-mono font-bold">
                    {t.currency === "USD" ? fmtUsd(t.amount) : `${fmt(t.amount)} د.ل`}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {t.notes || "—"}
                  </TableCell>
                  <TableCell className="text-center text-xs">
                    {t.createdBy || t.created_by || "النظام"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Dialog: Inter-vault Transfer */}
      <Dialog open={isTransferOpen} onOpenChange={setIsTransferOpen}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowRightLeft className="h-5 w-5 text-blue-600" />
              تحويل رصيد بين الخزائن والحسابات
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div>
              <label className="text-xs font-bold text-muted-foreground block mb-1">
                من حساب / خزينة (المصدر)
              </label>
              <Select value={fromVaultId} onValueChange={setFromVaultId}>
                <SelectTrigger>
                  <SelectValue placeholder="اختر الخزينة المصدر" />
                </SelectTrigger>
                <SelectContent dir="rtl">
                  {vaults.map((v) => (
                    <SelectItem key={v.id} value={String(v.id)}>
                      {v.name} (الرصيد: {v.currency === "USD" ? fmtUsd(v.balanceUsd ?? v.balance_usd ?? v.balance) : `${fmt(v.balanceLyd ?? v.balance_lyd ?? v.balance)} د.ل`})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label className="text-xs font-bold text-muted-foreground block mb-1">
                إلى حساب / خزينة (المستلم)
              </label>
              <Select value={toVaultId} onValueChange={setToVaultId}>
                <SelectTrigger>
                  <SelectValue placeholder="اختر الخزينة الوجهة" />
                </SelectTrigger>
                <SelectContent dir="rtl">
                  {vaults
                    .filter((v) => String(v.id) !== fromVaultId)
                    .map((v) => (
                      <SelectItem key={v.id} value={String(v.id)}>
                        {v.name} (الرصيد: {v.currency === "USD" ? fmtUsd(v.balanceUsd ?? v.balance_usd ?? v.balance) : `${fmt(v.balanceLyd ?? v.balance_lyd ?? v.balance)} د.ل`})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  المبلغ المراد تحويله
                </label>
                <Input
                  type="number"
                  min="0.01"
                  step="any"
                  value={transferAmount || ""}
                  onChange={(e) => setTransferAmount(Number(e.target.value) || 0)}
                  placeholder="0.00"
                  className="font-mono font-bold"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">العملة</label>
                <Select
                  value={transferCurrency}
                  onValueChange={(v: "LYD" | "USD") => setTransferCurrency(v)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent dir="rtl">
                    <SelectItem value="LYD">دينار ليبي (د.ل)</SelectItem>
                    <SelectItem value="USD">دولار أمريكي ($)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-muted-foreground block mb-1">
                سبب التحويل / ملاحظات
              </label>
              <Input
                value={transferNotes}
                onChange={(e) => setTransferNotes(e.target.value)}
                placeholder="مثال: توريد نقدية من درج الكاشير إلى الخزينة الرئيسية"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:justify-start">
            <Button
              onClick={handleTransfer}
              disabled={transferSubmitting || !transferAmount || !fromVaultId || !toVaultId}
              className="bg-blue-600 hover:bg-blue-700 text-white gap-1.5"
            >
              {transferSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              تأكيد التحويل الآن
            </Button>
            <Button variant="outline" onClick={() => setIsTransferOpen(false)}>
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Add New Vault */}
      <Dialog open={isAddVaultOpen} onOpenChange={setIsAddVaultOpen}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building className="h-5 w-5 text-emerald-600" />
              إضافة خزينة أو حساب مصرفي جديد
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div>
              <label className="text-xs font-bold text-muted-foreground block mb-1">
                اسم الحساب أو الخزينة
              </label>
              <Input
                value={newVaultName}
                onChange={(e) => setNewVaultName(e.target.value)}
                placeholder="مثال: حساب مصرف الجمهورية، خزينة الفرع 2"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">نوع الحساب</label>
                <Select value={newVaultType} onValueChange={setNewVaultType}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent dir="rtl">
                    <SelectItem value="BANK">حساب مصرفي (Bank Account)</SelectItem>
                    <SelectItem value="CASH">خزينة نقدية (Cash Safe)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">العملة الأساسية</label>
                <Select value={newVaultCurrency} onValueChange={setNewVaultCurrency}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent dir="rtl">
                    <SelectItem value="LYD">دينار ليبي (LYD)</SelectItem>
                    <SelectItem value="USD">دولار أمريكي (USD)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-muted-foreground block mb-1">ملاحظات / وصف</label>
              <Input
                value={newVaultNotes}
                onChange={(e) => setNewVaultNotes(e.target.value)}
                placeholder="رقم الحساب أو الفرع..."
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:justify-start">
            <Button onClick={handleCreateVault} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              حفظ الحساب
            </Button>
            <Button variant="outline" onClick={() => setIsAddVaultOpen(false)}>
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   3. حاسبة عد النقدية وقفل الورديات (Cash Denominations & Shift Closures)
   ═══════════════════════════════════════════════════════════════════════════ */

export function ShiftClosureCalculator({
  dailyReport,
  queryDate,
  usdRate,
  onSaved,
}: {
  dailyReport: any;
  queryDate: string;
  usdRate: number;
  onSaved?: () => void;
}) {
  const { toast } = useToast();
  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 600000,
  });
  const [shiftName, setShiftName] = useState<string>("كامل اليوم");
  const [cashierName, setCashierName] = useState<string>("");
  const [saving, setSaving] = useState<boolean>(false);

  // Libyan Denominations count
  const [c50, setC50] = useState<number>(0);
  const [c20, setC20] = useState<number>(0);
  const [c10, setC10] = useState<number>(0);
  const [c5, setC5] = useState<number>(0);
  const [c1, setC1] = useState<number>(0);

  // Calculate totals
  const totalCountedCash = useMemo(() => {
    return c50 * 50 + c20 * 20 + c10 * 10 + c5 * 5 + c1 * 1;
  }, [c50, c20, c10, c5, c1]);

  // Expected cash from daily report: cash sales - expenses
  const getMethodTotal = (mName: string) => {
    if (!dailyReport) return 0;
    if (dailyReport.byPaymentMethod && dailyReport.byPaymentMethod[mName] !== undefined) {
      return Number(dailyReport.byPaymentMethod[mName]) || 0;
    }
    const found = (dailyReport.salesByMethod || []).find(
      (m: any) => m.method === mName || m.paymentMethod === mName,
    );
    return Number(found?.totalLyd || found?.amount || found?.total || 0);
  };

  const expectedCash = useMemo(() => {
    if (!dailyReport) return 0;
    // What was taken in cash less what was paid out of the drawer; salaries and importers paid from the safe
    // never were in the cashier's hands
    return Math.max(0, Number(dailyReport.expectedDrawerCashLyd || 0));
  }, [dailyReport]);

  const cardTotal = getMethodTotal("BANK_CARD");
  const transferTotal = getMethodTotal("BANK_TRANSFER");
  const checkTotal = getMethodTotal("CERTIFIED_CHECK");

  const discrepancy = useMemo(() => {
    return totalCountedCash - expectedCash;
  }, [totalCountedCash, expectedCash]);

  const handleSaveClosure = async () => {
    if (!dailyReport) return;
    setSaving(true);
    try {
      await apiFetch("/api/finance/register-closures", {
        method: "POST",
        body: JSON.stringify({
          totalSales: dailyReport.totalRevenue,
          totalExpenses: dailyReport.totalExpenses,
          netCash: dailyReport.netProfit,
          shiftName,
          cashierName: cashierName.trim() || undefined,
          denominations: {
            c50,
            c20,
            c10,
            c5,
            c1,
            totalCounted: totalCountedCash,
            expectedCash,
            discrepancy,
          },
          cardTotal,
          transferTotal,
          checkTotal,
          notes: `قفل ${shiftName} ليوم ${queryDate} — الكاشير: ${cashierName || "عام"} (عد نقدي: ${fmt(
            totalCountedCash,
          )} د.ل / فارق: ${fmt(discrepancy)} د.ل)`,
        }),
      });

      toast({
        title: "تم حفظ قفل الوردية والخزينة بنجاح",
        description: `${shiftName} — يوم ${queryDate}`,
      });
      if (onSaved) onSaved();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err?.data?.error || "تعذر حفظ قفل الوردية",
      });
    } finally {
      setSaving(false);
    }
  };

  const handlePrintSlip = () => {
    window.print();
  };

  return (
    <div className="bg-card rounded-xl border p-5 shadow-sm space-y-5" dir="rtl">
      {/* Header and Shift selection */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
        <div className="flex items-center gap-2">
          <Calculator className="h-5 w-5 text-emerald-600" />
          <div>
            <h3 className="font-bold text-base text-foreground">
              حاسبة جرد النقدية وقفل الوردية (Cash Denomination Counter)
            </h3>
            <p className="text-xs text-muted-foreground">
              جرد فئات الدينار الليبي بدقة واحتساب العجز أو الفائض آلياً مع توثيق الوردية
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">الوردية:</span>
            <Select value={shiftName} onValueChange={setShiftName}>
              <SelectTrigger className="h-8 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent dir="rtl">
                <SelectItem value="كامل اليوم">كامل اليوم</SelectItem>
                <SelectItem value="الوردية الصباحية">الوردية الصباحية</SelectItem>
                <SelectItem value="الوردية المسائية">الوردية المسائية</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">الكاشير المسلم:</span>
            <Input
              value={cashierName}
              onChange={(e) => setCashierName(e.target.value)}
              placeholder="اسم الكاشير..."
              className="h-8 w-36 text-xs"
            />
          </div>
        </div>
      </div>

      {/* Denominations Counter Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {/* 50 LYD */}
        <div className="bg-muted/40 border rounded-xl p-3 text-center space-y-2">
          <div className="text-xs font-bold text-foreground">فئة 50 دينار</div>
          <Input
            type="number"
            min="0"
            value={c50 || ""}
            onChange={(e) => setC50(Math.max(0, parseInt(e.target.value, 10) || 0))}
            placeholder="0"
            className="text-center font-mono font-bold h-9"
          />
          <div className="text-xs font-mono font-semibold text-emerald-600">
            = {fmt(c50 * 50)} د.ل
          </div>
        </div>

        {/* 20 LYD */}
        <div className="bg-muted/40 border rounded-xl p-3 text-center space-y-2">
          <div className="text-xs font-bold text-foreground">فئة 20 دينار</div>
          <Input
            type="number"
            min="0"
            value={c20 || ""}
            onChange={(e) => setC20(Math.max(0, parseInt(e.target.value, 10) || 0))}
            placeholder="0"
            className="text-center font-mono font-bold h-9"
          />
          <div className="text-xs font-mono font-semibold text-emerald-600">
            = {fmt(c20 * 20)} د.ل
          </div>
        </div>

        {/* 10 LYD */}
        <div className="bg-muted/40 border rounded-xl p-3 text-center space-y-2">
          <div className="text-xs font-bold text-foreground">فئة 10 دينار</div>
          <Input
            type="number"
            min="0"
            value={c10 || ""}
            onChange={(e) => setC10(Math.max(0, parseInt(e.target.value, 10) || 0))}
            placeholder="0"
            className="text-center font-mono font-bold h-9"
          />
          <div className="text-xs font-mono font-semibold text-emerald-600">
            = {fmt(c10 * 10)} د.ل
          </div>
        </div>

        {/* 5 LYD */}
        <div className="bg-muted/40 border rounded-xl p-3 text-center space-y-2">
          <div className="text-xs font-bold text-foreground">فئة 5 دينار</div>
          <Input
            type="number"
            min="0"
            value={c5 || ""}
            onChange={(e) => setC5(Math.max(0, parseInt(e.target.value, 10) || 0))}
            placeholder="0"
            className="text-center font-mono font-bold h-9"
          />
          <div className="text-xs font-mono font-semibold text-emerald-600">
            = {fmt(c5 * 5)} د.ل
          </div>
        </div>

        {/* 1 LYD / Coins */}
        <div className="bg-muted/40 border rounded-xl p-3 text-center space-y-2">
          <div className="text-xs font-bold text-foreground">فئة 1 دينار / فكة</div>
          <Input
            type="number"
            min="0"
            value={c1 || ""}
            onChange={(e) => setC1(Math.max(0, parseInt(e.target.value, 10) || 0))}
            placeholder="0"
            className="text-center font-mono font-bold h-9"
          />
          <div className="text-xs font-mono font-semibold text-emerald-600">
            = {fmt(c1 * 1)} د.ل
          </div>
        </div>
      </div>

      {/* Discrepancy & Verification Summary */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 p-4 rounded-xl bg-muted/20 border">
        <div>
          <span className="text-xs text-muted-foreground block">إجمالي النقد الفعلي المحسوب:</span>
          <span className="text-xl font-black font-mono text-foreground mt-1 block">
            {fmt(totalCountedCash)} د.ل
          </span>
          <span className="text-[11px] text-muted-foreground">مجموع الفئات النقدية بالدرج</span>
        </div>

        <div>
          <span className="text-xs text-muted-foreground block">النقد المتوقع حسب فواتير النظام:</span>
          <span className="text-xl font-black font-mono text-blue-600 mt-1 block">
            {fmt(expectedCash)} د.ل
          </span>
          <span className="text-[11px] text-muted-foreground">المبيعات النقدية - المصروفات</span>
        </div>

        <div>
          <span className="text-xs text-muted-foreground block">المدفوعات الإلكترونية:</span>
          <span className="text-sm font-mono font-bold text-foreground mt-1 block">
            بطاقات: {fmt(cardTotal)} | حوالات: {fmt(transferTotal)}
          </span>
          <span className="text-[11px] text-muted-foreground">لا تدخل في عد الدرج النقدي</span>
        </div>

        <div>
          <span className="text-xs text-muted-foreground block mb-1">المطابقة والنقص / الزيادة:</span>
          {discrepancy === 0 ? (
            <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1 py-1 px-3 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5" /> متطابق تماماً (0.00 د.ل)
            </Badge>
          ) : discrepancy > 0 ? (
            <Badge className="bg-blue-600 hover:bg-blue-700 text-white gap-1 py-1 px-3 text-xs font-mono">
              <TrendingUp className="h-3.5 w-3.5" /> فائض نقدية: +{fmt(discrepancy)} د.ل
            </Badge>
          ) : (
            <Badge variant="destructive" className="gap-1 py-1 px-3 text-xs font-mono">
              <AlertTriangle className="h-3.5 w-3.5" /> عجز نقدية: {fmt(discrepancy)} د.ل
            </Badge>
          )}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap justify-between items-center gap-2 pt-2">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={handlePrintSlip}
            disabled={!dailyReport}
          >
            <Printer className="h-4 w-4" /> طباعة تقرير الجرد
          </Button>

          <Button
            variant="outline"
            size="sm"
            className="gap-2 bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-400"
            onClick={() => {
              const ownerPhone = (companySettings as any)?.owner_phone || "";
              if (!ownerPhone) {
                toast({ title: "تنبيه", description: "لم يتم حفظ رقم هاتف للمالك في الإعدادات، سيتم فتح واتساب لاختيار جهة الاتصال" });
              }
              const msg = shiftClosureSummaryMessage({
                shopName: companySettings?.name || "متجرنا",
                shiftName,
                cashierName: cashierName || "admin",
                date: queryDate,
                totalSalesLyd: dailyReport?.totalRevenue || 0,
                totalExpensesLyd: dailyReport?.totalExpenses || 0,
                netCashLyd: expectedCash,
                actualCashLyd: totalCountedCash,
                differenceLyd: discrepancy,
                cardTotalLyd: cardTotal,
                transferTotalLyd: transferTotal,
                checkTotalLyd: checkTotal,
              });
              openWhatsApp(ownerPhone || "", msg);
            }}
            disabled={!dailyReport}
          >
            <Send className="h-4 w-4" /> إرسال للمدير عبر واتساب
          </Button>
        </div>

        <EditOnly section="finance">
          <Button
            onClick={handleSaveClosure}
            disabled={saving || !dailyReport}
            className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
            اعتماد وحفظ قفل الخزينة والوردية
          </Button>
        </EditOnly>
      </div>
    </div>
  );
}

/* ─────────────── Budget vs Actuals Tab ─────────────── */

export function BudgetVsActualTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));

  const { data, isLoading } = useQuery<any>({
    queryKey: ["finance-budget", month],
    queryFn: () => apiFetch(`/api/finance/budget?month=${month}`),
  });

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [inputBudget, setInputBudget] = useState<string>("");
  const [inputNotes, setInputNotes] = useState<string>("");
  const [saving, setSaving] = useState(false);

  const openEditModal = (cat: string, currentBudget: number, currentNotes: string) => {
    setSelectedCategory(cat);
    setInputBudget(String(currentBudget || ""));
    setInputNotes(currentNotes || "");
    setDialogOpen(true);
  };

  const handleSaveBudget = async () => {
    if (!selectedCategory.trim()) {
      toast({ variant: "destructive", title: "يرجى تحديد بند الميزانية" });
      return;
    }
    setSaving(true);
    try {
      await apiFetch("/api/finance/budget", {
        method: "POST",
        body: JSON.stringify({
          month,
          category: selectedCategory.trim(),
          budgetLyd: Number(inputBudget || 0),
          notes: inputNotes.trim(),
        }),
      });
      toast({ title: "تم حفظ ميزانية البند بنجاح" });
      queryClient.invalidateQueries({ queryKey: ["finance-budget", month] });
      setDialogOpen(false);
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err?.data?.error || "فشل حفظ الميزانية" });
    } finally {
      setSaving(false);
    }
  };

  const totals = data?.totals ?? {
    totalBudgetLyd: 0,
    totalActualLyd: 0,
    totalVarianceLyd: 0,
    overallUtilization: 0,
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* Month Picker and Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-card border rounded-xl p-4 shadow-sm">
        <div>
          <h2 className="font-bold text-lg text-foreground flex items-center gap-2">
            <Calculator className="h-5 w-5 text-primary" />
            تخطيط الميزانية والمصروف الفعلي (Budget vs Actual)
          </h2>
          <p className="text-xs text-muted-foreground">
            متابعة بنود الإنفاق الشهري ومقارنة الميزانيات المحددة بالمصروفات الفعلية واكتشاف التجاوزات
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">الشهر:</span>
            <Input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="h-9 w-40 text-xs font-mono font-bold"
            />
          </div>

          <EditOnly section="finance">
            <Button
              size="sm"
              onClick={() => openEditModal("", 0, "")}
              className="gap-1.5 bg-primary text-primary-foreground font-medium"
            >
              <Plus className="h-4 w-4" /> إضافة ميزانية بند
            </Button>
          </EditOnly>

          {data?.categories && data.categories.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() =>
                exportToExcel(
                  `الميزانية-الشهرية-${month}`,
                  ["البند", "الميزانية المحددة (د.ل)", "المنفق الفعلي (د.ل)", "الفارق (د.ل)", "نسبة الاستهلاك (%)", "الحالة", "ملاحظات"],
                  data.categories.map((c: any) => [
                    c.category,
                    c.budgetLyd,
                    c.actualLyd,
                    c.varianceLyd,
                    `${c.utilizationPercent}%`,
                    c.status === "over"
                      ? "تجاوز الميزانية"
                      : c.status === "warning"
                      ? "قريب من الحد"
                      : c.status === "unbudgeted"
                      ? "غير مدرج بميزانية"
                      : "ضمن الميزانية",
                    c.notes || "",
                  ]),
                )
              }
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
            </Button>
          )}
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">إجمالي الميزانية المخططة</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black font-mono text-primary">
              {fmt(totals.totalBudgetLyd)} <span className="text-xs font-normal">د.ل</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">سقف الإنفاق التقديري لشهر {month}</p>
          </CardContent>
        </Card>

        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">إجمالي المنصرف الفعلي</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black font-mono text-foreground">
              {fmt(totals.totalActualLyd)} <span className="text-xs font-normal">د.ل</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">المصروفات + المشتريات + الرواتب الفعلية</p>
          </CardContent>
        </Card>

        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">الفارق (الوفر / العجز)</CardTitle>
          </CardHeader>
          <CardContent>
            <div
              className={`text-2xl font-black font-mono ${
                totals.totalVarianceLyd >= 0 ? "text-emerald-600" : "text-red-600"
              }`}
            >
              {totals.totalVarianceLyd >= 0 ? `+${fmt(totals.totalVarianceLyd)}` : fmt(totals.totalVarianceLyd)}{" "}
              <span className="text-xs font-normal">د.ل</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              {totals.totalVarianceLyd >= 0 ? "وفر فائض ضمن السقف المالي" : "تجاوز السقف المالي التقديري"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">نسبة استهلاك الميزانية</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <span className="text-2xl font-black font-mono text-foreground">
                {totals.overallUtilization}%
              </span>
              <Badge
                variant={
                  totals.overallUtilization > 100
                    ? "destructive"
                    : totals.overallUtilization >= 85
                    ? "outline"
                    : "default"
                }
                className={
                  totals.overallUtilization <= 85
                    ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                    : totals.overallUtilization >= 85 && totals.overallUtilization <= 100
                    ? "bg-amber-100 text-amber-800 border-amber-300"
                    : ""
                }
              >
                {totals.overallUtilization > 100
                  ? "تجاوز"
                  : totals.overallUtilization >= 85
                  ? "تحذير"
                  : "سليم"}
              </Badge>
            </div>
            <div className="w-full bg-muted rounded-full h-2 mt-2 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  totals.overallUtilization > 100
                    ? "bg-red-600"
                    : totals.overallUtilization >= 85
                    ? "bg-amber-500"
                    : "bg-emerald-600"
                }`}
                style={{ width: `${Math.min(100, totals.overallUtilization)}%` }}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Main Budget vs Actuals Table */}
      <Card className="border-border/60 shadow-sm overflow-hidden">
        <CardHeader className="border-b py-3 px-5 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-primary" />
            تفاصيل بنود الميزانية والإنفاق الفعلي ({month})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="py-12 flex justify-center items-center gap-2 text-muted-foreground text-sm">
              <Loader2 className="h-5 w-5 animate-spin" />
              جاري تحميل بيانات الميزانية...
            </div>
          ) : !data?.categories || data.categories.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground text-sm">
              لا توجد بيانات مسجلة لهذا الشهر. اضغط "إضافة ميزانية بند" للبدء.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead className="text-right">البند / التصنيف</TableHead>
                  <TableHead className="text-right">الميزانية المحددة</TableHead>
                  <TableHead className="text-right">المصروف الفعلي</TableHead>
                  <TableHead className="text-right">الفارق (الوفر / العجز)</TableHead>
                  <TableHead className="text-center">الاستهلاك</TableHead>
                  <TableHead className="text-center">الحالة</TableHead>
                  <TableHead className="text-right">ملاحظات</TableHead>
                  <TableHead className="text-center w-24">إجراءات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.categories.map((cat: any) => {
                  const isOver = cat.status === "over";
                  const isWarn = cat.status === "warning";
                  const isUnbudgeted = cat.status === "unbudgeted";

                  return (
                    <TableRow key={cat.category} className="hover:bg-muted/40 transition-colors">
                      <TableCell className="font-bold text-foreground">{cat.category}</TableCell>
                      <TableCell className="font-mono font-medium">
                        {cat.budgetLyd > 0 ? `${fmt(cat.budgetLyd)} د.ل` : <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="font-mono font-semibold text-foreground">
                        {fmt(cat.actualLyd)} د.ل
                      </TableCell>
                      <TableCell className="font-mono font-bold">
                        <span className={cat.varianceLyd >= 0 ? "text-emerald-600" : "text-red-600"}>
                          {cat.varianceLyd >= 0 ? `+${fmt(cat.varianceLyd)}` : fmt(cat.varianceLyd)} د.ل
                        </span>
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex flex-col items-center gap-1">
                          <span className="text-xs font-mono font-bold">{cat.utilizationPercent}%</span>
                          <div className="w-16 bg-muted rounded-full h-1.5 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                isOver ? "bg-red-600" : isWarn ? "bg-amber-500" : "bg-emerald-600"
                              }`}
                              style={{ width: `${Math.min(100, cat.utilizationPercent)}%` }}
                            />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        {isOver ? (
                          <Badge variant="destructive" className="gap-1 text-[11px] py-0.5">
                            <AlertTriangle className="h-3 w-3" /> تجاوز
                          </Badge>
                        ) : isWarn ? (
                          <Badge className="bg-amber-100 text-amber-800 border-amber-300 gap-1 text-[11px] py-0.5">
                            قريب من السقف
                          </Badge>
                        ) : isUnbudgeted ? (
                          <Badge variant="outline" className="text-muted-foreground text-[11px] py-0.5">
                            غير مدرج
                          </Badge>
                        ) : (
                          <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1 text-[11px] py-0.5">
                            <Check className="h-3 w-3" /> ضمن الميزانية
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-xs truncate">
                        {cat.notes || "—"}
                      </TableCell>
                      <TableCell className="text-center">
                        <EditOnly section="finance">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 px-2 text-xs text-primary hover:text-primary hover:bg-primary/10"
                            onClick={() => openEditModal(cat.category, cat.budgetLyd, cat.notes)}
                          >
                            تعديل
                          </Button>
                        </EditOnly>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Edit / Add Budget Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-[420px]" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Calculator className="h-5 w-5 text-primary" />
              تحديد ميزانية بند ({month})
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold">بند المصروف / التصنيف</label>
              <Input
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                placeholder="مثال: إيجار، رواتب، كهرباء، صيانة..."
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">الميزانية المحددة (د.ل)</label>
              <Input
                type="number"
                step="any"
                min="0"
                value={inputBudget}
                onChange={(e) => setInputBudget(e.target.value)}
                placeholder="0.00"
                className="font-mono font-bold"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold">ملاحظات توضيحية (اختياري)</label>
              <Input
                value={inputNotes}
                onChange={(e) => setInputNotes(e.target.value)}
                placeholder="أي ملاحظات حول هذا البند..."
              />
            </div>
          </div>

          <DialogFooter className="flex gap-2">
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              إلغاء
            </Button>
            <Button onClick={handleSaveBudget} disabled={saving} className="font-bold">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "حفظ الميزانية"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
