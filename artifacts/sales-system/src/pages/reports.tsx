import React, { useState, useCallback, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useListProducts, getListProductsQueryKey } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ComposedChart,
  Area,
} from "recharts";
import {
  TrendingUp,
  TrendingDown,
  ShoppingCart,
  Package,
  BarChart3,
  RefreshCw,
  FileText,
  ChevronDown,
  ChevronUp,
  Users,
  AlertCircle,
  Phone,
  LineChart as LineChartIcon,
  CalendarDays,
  Printer,
  Clock,
  Receipt,
  Wallet,
  Trash2,
  Lock,
  Banknote,
  ShoppingBag,
  Coins,
  Eye,
  Search,
  Edit,
  Info,
  Loader2,
  Hourglass,
  PackageSearch,
  PackageX,
  PackageCheck,
  PieChart as PieChartIcon,
  UserCheck,
  Award,
  Layers,
} from "lucide-react";
import {
  DebtAgeingTab,
  ReorderTab,
  DeadStockTab,
  ProfitByItemTab,
  CashierHoursTab,
  SupplierAgeingTab,
  CustomerProfitabilityTab,
  CategoryProfitabilityTab,
  TaxRegisterTab,
  InventoryValuationTab,
} from "@/components/insight-tabs";
import { PaidVia, SettlementList } from "@/components/paid-via";
import { DateRangePresetBar } from "@/components/date-range-preset-bar";
import { useCanChangeRate, useCanSeeCosts } from "@/lib/auth";
import { TableSkeleton, KpiGridSkeleton, ChartSkeleton, EmptyState } from "@/components/ui-states";

async function apiFetch<T = unknown>(path: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw data;
  return data as T;
}

const paymentLabel = (m: string) =>
  ({
    CASH: "نقدي",
    BANK_TRANSFER: "حوالة مصرفية",
    BANK_CARD: "بطاقة مصرفية",
    CERTIFIED_CHECK: "صك مصدق",
  })[m] ?? m;

const paymentBadgeColor = (m: string) =>
  ({
    CASH: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
    BANK_TRANSFER: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
    BANK_CARD: "bg-purple-500/10 text-purple-700 dark:text-purple-400",
    CERTIFIED_CHECK: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  })[m] ?? "bg-muted text-muted-foreground";

const fmt = (n: number) => `${Number(n).toLocaleString("en-US")} د.ل`;
const fmtUsd = (n?: number) => `$ ${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtShort = (n: number) => {
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
};

function StatCard({
  title,
  value,
  sub,
  color,
  icon: Icon,
}: {
  title: string;
  value: string;
  sub?: string;
  color: string;
  icon: any;
}) {
  return (
    <Card className={`border-r-4 ${color} shadow-sm`}>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          {title}
        </CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold text-foreground">{value}</div>
        {sub && <div className="text-xs text-muted-foreground mt-1">{sub}</div>}
      </CardContent>
    </Card>
  );
}

/* ── Custom tooltip for charts ── */
function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-card border rounded-lg shadow-lg p-3 text-sm min-w-[160px]">
      <p className="font-bold text-foreground mb-2">{label}</p>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex justify-between gap-4 text-xs">
          <span style={{ color: p.color }}>{p.name}</span>
          <span className="font-semibold">{fmt(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

/* ── Charts Tab ── */
function ChartsTab({
  printLabel,
  setPrintLabel,
  onEditUsdRate,
}: {
  printLabel: string;
  setPrintLabel: (s: string) => void;
  onEditUsdRate?: () => void;
}) {
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState(currentYear);

  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 1000 * 60 * 10,
  });

  const { data: monthly, isLoading: mlLoading } = useQuery<any>({
    queryKey: ["monthly-report", selectedYear],
    queryFn: () => apiFetch(`/api/finance/monthly-report?year=${selectedYear}`),
  });

  const { data: yearly, isLoading: yrLoading } = useQuery<any>({
    queryKey: ["yearly-report"],
    queryFn: () => apiFetch("/api/finance/yearly-report"),
  });

  const usdRate = Number(monthly?.usdRate || yearly?.usdRate || (companySettings as any)?.usd_exchange_rate || 7.0);

  return (
    <div className="space-y-6">
      {/* ── Yearly overview ── */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-primary" />
            الإيرادات السنوية
          </CardTitle>
          <Badge
            variant="outline"
            onClick={onEditUsdRate}
            className={`font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300 ${onEditUsdRate ? "cursor-pointer hover:bg-amber-100 transition-colors" : ""}`}
            title="انقر لتعديل سعر صرف الدولار"
          >
            1 $ = {usdRate} د.ل
          </Badge>
        </CardHeader>
        <CardContent>
          {yrLoading && (
            <ChartSkeleton height={240} />
          )}
          {yearly?.byYear?.length === 0 && !yrLoading && (
            <EmptyState
              icon={BarChart3}
              title="لا توجد بيانات إيرادات سنوية"
              description="لم تسجل أي بيانات مالية أو إيرادات للسنوات السابقة بعد."
            />
          )}
          {yearly?.byYear?.length > 0 && (
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart
                data={yearly.byYear}
                margin={{ top: 10, right: 10, left: 10, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="hsl(var(--border))"
                />
                <XAxis
                  dataKey="year"
                  tick={{ fontSize: 12, fill: "hsl(var(--muted-foreground))" }}
                />
                <YAxis
                  tickFormatter={fmtShort}
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  width={55}
                />
                <Tooltip content={<ChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar
                  dataKey="revenue"
                  name="الإيرادات"
                  fill="#3b82f6"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="grossProfit"
                  name="الربح الإجمالي"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="expenses"
                  name="المصروفات"
                  fill="#f97316"
                  radius={[4, 4, 0, 0]}
                />
                <Line
                  dataKey="netProfit"
                  name="صافي الربح"
                  stroke="#8b5cf6"
                  strokeWidth={2}
                  dot={{ r: 4 }}
                  type="monotone"
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
          {yearly?.byYear?.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 text-xs">
                    <TableHead className="text-right">السنة</TableHead>
                    <TableHead className="text-right">الفواتير</TableHead>
                    <TableHead className="text-right">الإيرادات (د.ل / $)</TableHead>
                    <TableHead className="text-right">رأس المال المباع (د.ل / $)</TableHead>
                    <TableHead className="text-right">الربح الإجمالي (د.ل / $)</TableHead>
                    <TableHead className="text-right">المصروفات (د.ل / $)</TableHead>
                    <TableHead className="text-right">صافي الربح (د.ل / $)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(yearly?.byYear || []).map((r: any) => {
                    const rUsd = r.revenueUsd ?? (usdRate > 0 ? r.revenue / usdRate : 0);
                    const cUsd = r.costUsd ?? (usdRate > 0 ? r.cost / usdRate : 0);
                    const gpUsd = r.grossProfitUsd ?? (usdRate > 0 ? r.grossProfit / usdRate : 0);
                    const expUsd = r.expensesUsd ?? (usdRate > 0 ? r.expenses / usdRate : 0);
                    const npUsd = r.netProfitUsd ?? (usdRate > 0 ? r.netProfit / usdRate : 0);

                    return (
                      <TableRow
                        key={r.year}
                        className="text-sm hover:bg-muted/40"
                      >
                        <TableCell className="font-bold">{r.year}</TableCell>
                        <TableCell className="font-mono">{r.invoiceCount}</TableCell>
                        <TableCell>
                          <div className="text-blue-600 font-semibold font-mono">{fmt(r.revenue)}</div>
                          <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(rUsd)}</div>
                        </TableCell>
                        <TableCell>
                          <div className="text-orange-600 font-mono">{fmt(r.cost)}</div>
                          <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(cUsd)}</div>
                        </TableCell>
                        <TableCell>
                          <div className="text-emerald-600 font-semibold font-mono">{fmt(r.grossProfit)}</div>
                          <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(gpUsd)}</div>
                        </TableCell>
                        <TableCell>
                          <div className="text-red-500 font-mono">{r.expenses > 0 ? fmt(r.expenses) : "—"}</div>
                          {r.expenses > 0 && <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(expUsd)}</div>}
                        </TableCell>
                        <TableCell>
                          <div className={`font-bold font-mono ${r.netProfit >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                            {fmt(r.netProfit)}
                          </div>
                          <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(npUsd)}</div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Monthly overview ── */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-primary" />
            الإيرادات الشهرية
          </CardTitle>
          <div className="flex items-center gap-3 no-print">
            <Badge
              variant="outline"
              className="font-mono text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300"
              title="القيم بالدولار والدينار تمثل المبالغ الفعلية المجمدة وقت كل عملية تاريخياً"
            >
              أسعار الصرف مجمدة تاريخياً لكل عملية
            </Badge>
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">السنة:</span>
              <select
                value={selectedYear}
                onChange={(e) => {
                  setSelectedYear(Number(e.target.value));
                  setPrintLabel(`الإيرادات الشهرية — ${e.target.value}`);
                }}
                className="text-sm border rounded-md px-2 py-1 bg-card text-foreground focus:outline-none focus:ring-1 focus:ring-primary font-bold"
              >
                {Array.from({ length: 5 }, (_, i) => currentYear - i).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {mlLoading && (
            <ChartSkeleton height={240} />
          )}
          {monthly && (
            <>
              {/* Summary strip with dual currency */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
                {[
                  {
                    label: "الإيرادات",
                    value: monthly.totalRevenue,
                    usdValue: monthly.totalRevenueUsd,
                    color: "text-blue-600",
                  },
                  {
                    label: "رأس المال المباع",
                    value: monthly.totalCost,
                    usdValue: monthly.totalCostUsd,
                    color: "text-orange-600",
                  },
                  {
                    label: "المصروفات",
                    value: monthly.totalExpenses,
                    usdValue: monthly.totalExpensesUsd,
                    color: "text-red-500",
                  },
                  {
                    label: "صافي الربح",
                    value: monthly.netProfit,
                    usdValue: monthly.netProfitUsd,
                    color:
                      monthly.netProfit >= 0
                        ? "text-emerald-600"
                        : "text-red-600",
                  },
                ].map((s) => (
                  <div
                    key={s.label}
                    className="bg-muted/40 rounded-xl p-3 text-center border"
                  >
                    <p className="text-xs text-muted-foreground mb-1 font-medium">
                      {s.label}
                    </p>
                    <p className={`text-base font-black font-mono ${s.color}`}>
                      {fmt(s.value)}
                    </p>
                    <p className="text-xs font-mono text-muted-foreground mt-0.5">
                      {fmtUsd(s.usdValue || (usdRate > 0 ? s.value / usdRate : 0))}
                    </p>
                  </div>
                ))}
              </div>

              <ResponsiveContainer width="100%" height={300}>
                <ComposedChart
                  data={monthly.byMonth}
                  margin={{ top: 10, right: 10, left: 10, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="hsl(var(--border))"
                  />
                  <XAxis
                    dataKey="monthName"
                    tick={{
                      fontSize: 11,
                      fill: "hsl(var(--muted-foreground))",
                    }}
                  />
                  <YAxis
                    tickFormatter={fmtShort}
                    tick={{
                      fontSize: 11,
                      fill: "hsl(var(--muted-foreground))",
                    }}
                    width={55}
                  />
                  <Tooltip content={<ChartTooltip />} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar
                    dataKey="revenue"
                    name="الإيرادات"
                    fill="#3b82f6"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="grossProfit"
                    name="الربح الإجمالي"
                    fill="#10b981"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="expenses"
                    name="المصروفات"
                    fill="#f97316"
                    radius={[3, 3, 0, 0]}
                  />
                  <Line
                    dataKey="netProfit"
                    name="صافي الربح"
                    stroke="#8b5cf6"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    type="monotone"
                  />
                </ComposedChart>
              </ResponsiveContainer>

              {/* Monthly table with dual currency */}
              <div className="mt-4 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50 text-xs">
                      <TableHead className="text-right">الشهر</TableHead>
                      <TableHead className="text-right">الفواتير</TableHead>
                      <TableHead className="text-right">الإيرادات (د.ل / $)</TableHead>
                      <TableHead className="text-right">رأس المال المباع (د.ل / $)</TableHead>
                      <TableHead className="text-right">
                        الربح الإجمالي (د.ل / $)
                      </TableHead>
                      <TableHead className="text-right">المصروفات (د.ل / $)</TableHead>
                      <TableHead className="text-right">صافي الربح (د.ل / $)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(monthly?.byMonth || [])
                      .filter((r: any) => r.revenue > 0 || r.expenses > 0)
                      .map((r: any) => {
                        const mRevUsd = r.revenueUsd ?? (usdRate > 0 ? r.revenue / usdRate : 0);
                        const mCostUsd = r.costUsd ?? (usdRate > 0 ? r.cost / usdRate : 0);
                        const mGpUsd = r.grossProfitUsd ?? (usdRate > 0 ? r.grossProfit / usdRate : 0);
                        const mExpUsd = r.expensesUsd ?? (usdRate > 0 ? r.expenses / usdRate : 0);
                        const mNpUsd = r.netProfitUsd ?? (usdRate > 0 ? r.netProfit / usdRate : 0);

                        return (
                          <TableRow
                            key={r.month}
                            className="text-sm hover:bg-muted/40"
                          >
                            <TableCell className="font-semibold">
                              {r.monthName}
                            </TableCell>
                            <TableCell className="font-mono">{r.invoiceCount}</TableCell>
                            <TableCell>
                              <div className="text-blue-600 font-semibold font-mono">{r.revenue > 0 ? fmt(r.revenue) : "—"}</div>
                              {r.revenue > 0 && <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(mRevUsd)}</div>}
                            </TableCell>
                            <TableCell>
                              <div className="text-orange-600 font-mono">{r.cost > 0 ? fmt(r.cost) : "—"}</div>
                              {r.cost > 0 && <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(mCostUsd)}</div>}
                            </TableCell>
                            <TableCell>
                              <div className="text-emerald-600 font-semibold font-mono">{r.grossProfit > 0 ? fmt(r.grossProfit) : "—"}</div>
                              {r.grossProfit > 0 && <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(mGpUsd)}</div>}
                            </TableCell>
                            <TableCell>
                              <div className="text-red-500 font-mono">{r.expenses > 0 ? fmt(r.expenses) : "—"}</div>
                              {r.expenses > 0 && <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(mExpUsd)}</div>}
                            </TableCell>
                            <TableCell>
                              <div
                                className={`font-bold font-mono ${r.netProfit >= 0 ? "text-emerald-700" : "text-red-600"}`}
                              >
                                {r.revenue > 0 || r.expenses > 0
                                  ? fmt(r.netProfit)
                                  : "—"}
                              </div>
                              {(r.revenue > 0 || r.expenses > 0) && (
                                <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(mNpUsd)}</div>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    <TableRow className="bg-muted font-bold border-t-2 text-sm">
                      <TableCell>الإجمالي</TableCell>
                      <TableCell className="font-mono">
                        {monthly.byMonth.reduce(
                          (s: number, r: any) => s + r.invoiceCount,
                          0,
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="text-blue-700 font-mono">{fmt(monthly.totalRevenue)}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(monthly.totalRevenueUsd || (usdRate > 0 ? monthly.totalRevenue / usdRate : 0))}</div>
                      </TableCell>
                      <TableCell>
                        <div className="text-orange-700 font-mono">{fmt(monthly.totalCost)}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(monthly.totalCostUsd || (usdRate > 0 ? monthly.totalCost / usdRate : 0))}</div>
                      </TableCell>
                      <TableCell>
                        <div className="text-emerald-700 font-mono">{fmt(monthly.totalRevenue - monthly.totalCost)}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd((monthly.totalRevenueUsd != null && monthly.totalCostUsd != null) ? (monthly.totalRevenueUsd - monthly.totalCostUsd) : (usdRate > 0 ? (monthly.totalRevenue - monthly.totalCost) / usdRate : 0))}</div>
                      </TableCell>
                      <TableCell>
                        <div className="text-red-600 font-mono">{fmt(monthly.totalExpenses)}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(monthly.totalExpensesUsd || (usdRate > 0 ? monthly.totalExpenses / usdRate : 0))}</div>
                      </TableCell>
                      <TableCell>
                        <div
                          className={`font-mono ${
                            monthly.netProfit >= 0
                              ? "text-emerald-800"
                              : "text-red-700"
                          }`}
                        >
                          {fmt(monthly.netProfit)}
                        </div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(monthly.netProfitUsd || (usdRate > 0 ? monthly.netProfit / usdRate : 0))}</div>
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>

              {/* Expense breakdown */}
              {monthly.expensesByCategory?.length > 0 && (
                <div className="mt-6">
                  <h3 className="text-sm font-semibold text-foreground mb-3">
                    توزيع المصروفات حسب الفئة — {selectedYear}
                  </h3>
                  <div className="grid grid-cols-2 gap-4">
                    <ResponsiveContainer width="100%" height={200}>
                      <BarChart
                        data={monthly.expensesByCategory}
                        layout="vertical"
                        margin={{ top: 0, right: 10, left: 0, bottom: 0 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="hsl(var(--border))"
                        />
                        <XAxis
                          type="number"
                          tickFormatter={fmtShort}
                          tick={{
                            fontSize: 10,
                            fill: "hsl(var(--muted-foreground))",
                          }}
                        />
                        <YAxis
                          dataKey="category"
                          type="category"
                          tick={{
                            fontSize: 11,
                            fill: "hsl(var(--muted-foreground))",
                          }}
                          width={90}
                        />
                        <Tooltip content={<ChartTooltip />} />
                        <Bar
                          dataKey="total"
                          name="المبلغ"
                          fill="#f97316"
                          radius={[0, 4, 4, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                    <div className="space-y-2">
                      {(monthly?.expensesByCategory || []).map(
                        (c: any, i: number) => {
                          const pct =
                            monthly.totalExpenses > 0
                              ? (
                                  (c.total / monthly.totalExpenses) *
                                  100
                                ).toFixed(1)
                              : "0";
                          const colors = [
                            "bg-orange-500",
                            "bg-red-500",
                            "bg-amber-500",
                            "bg-rose-500",
                            "bg-yellow-500",
                          ];
                          return (
                            <div
                              key={c.category}
                              className="flex items-center gap-2"
                            >
                              <div
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${colors[i % colors.length]}`}
                              />
                              <span className="text-xs text-foreground flex-1 truncate">
                                {c.category}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {pct}%
                              </span>
                              <span className="text-xs font-semibold text-orange-600">
                                {fmt(c.total)}
                              </span>
                            </div>
                          );
                        },
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/* ── Day invoices dialog ── */
function DayInvoicesDialog({
  date,
  open,
  onClose,
}: {
  date: string;
  open: boolean;
  onClose: () => void;
}) {
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const { data, isLoading } = useQuery<any>({
    queryKey: ["daily-invoices", date],
    queryFn: () => apiFetch(`/api/finance/daily-invoices?date=${date}`),
    enabled: open && !!date,
  });
  const toggle = (id: number) =>
    setExpandedId((prev) => (prev === id ? null : id));

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-right flex items-center gap-2">
            <FileText className="h-5 w-5 text-primary" />
            فواتير مبيعات يوم{" "}
            {date
              ? new Date(date).toLocaleDateString("ar-LY", {
                  weekday: "long",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })
              : ""}
          </DialogTitle>
        </DialogHeader>
        {isLoading && (
          <div className="py-12 text-center text-muted-foreground">
            جاري التحميل...
          </div>
        )}
        {data && !isLoading && (
          <>
            <div className="grid grid-cols-3 gap-3 mb-4">
              <div className="bg-blue-500/10 rounded-lg p-3 text-center">
                <p className="text-xs text-muted-foreground">عدد الفواتير</p>
                <p className="text-xl font-bold text-blue-600 font-mono">
                  {data.invoices.length}
                </p>
              </div>
              <div className="bg-emerald-500/10 rounded-lg p-3 text-center">
                <p className="text-xs text-muted-foreground">إجمالي المبيعات</p>
                <p className="text-lg font-bold text-emerald-600 font-mono">
                  {fmt(
                    data.invoices.reduce(
                      (s: number, i: any) => s + i.totalLyd,
                      0,
                    ),
                  )}
                </p>
              </div>
              <div className="bg-purple-500/10 rounded-lg p-3 text-center">
                <p className="text-xs text-muted-foreground">صافي الربح</p>
                <p className="text-lg font-bold text-purple-600 font-mono">
                  {fmt(
                    data.invoices.reduce(
                      (s: number, i: any) => s + i.profit,
                      0,
                    ),
                  )}
                </p>
              </div>
            </div>
            {!data?.invoices || data.invoices.length === 0 ? (
              <div className="py-10 text-center text-muted-foreground">
                لا توجد فواتير في هذا اليوم
              </div>
            ) : (
              <div className="space-y-2">
                {(data?.invoices || []).map((inv: any) => {
                  const invRate = Number(inv.exchangeRate || 7.0);
                  const invTotalUsd = inv.totalUsd ?? (invRate > 0 ? inv.totalLyd / invRate : 0);
                  const invProfitUsd = inv.profitUsd ?? (invRate > 0 ? inv.profit / invRate : 0);

                  return (
                    <div
                      key={inv.id}
                      className="border rounded-lg overflow-hidden"
                    >
                      <div
                        className="flex items-center gap-3 px-4 py-3 bg-muted/50 cursor-pointer hover:bg-muted transition-colors"
                        onClick={() => toggle(inv.id)}
                      >
                        <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
                          <div>
                            <span className="text-xs text-muted-foreground block">
                              رقم الفاتورة
                            </span>
                            <span className="font-bold text-primary text-sm font-mono">
                              #{inv.id}
                            </span>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground block">
                              العميل
                            </span>
                            <span className="font-medium text-sm truncate block">
                              {inv.customerName}
                            </span>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground block">
                              الإجمالي
                            </span>
                            <div className="font-bold text-blue-600 text-sm font-mono">
                              {fmt(inv.totalLyd)}
                            </div>
                            <div className="text-[11px] font-mono text-muted-foreground">
                              {fmtUsd(invTotalUsd)}
                            </div>
                          </div>
                          <div>
                            <span className="text-xs text-muted-foreground block mb-0.5">
                              الدفع
                            </span>
                            <PaidVia paidMethods={inv.paidMethods} settlements={inv.settlements} fallbackMethod={inv.paymentMethod} type={inv.type} />
                          </div>
                        </div>
                        <div className="flex items-center gap-3 text-sm">
                          <div className="text-right">
                            <span className="text-xs text-muted-foreground block">
                              الربح
                            </span>
                            <div
                              className={`font-semibold font-mono ${inv.profit >= 0 ? "text-emerald-600" : "text-red-500"}`}
                            >
                              {fmt(inv.profit)}
                            </div>
                            <div className="text-[11px] font-mono text-muted-foreground">
                              {fmtUsd(invProfitUsd)}
                            </div>
                          </div>
                          {expandedId === inv.id ? (
                            <ChevronUp className="h-4 w-4 text-muted-foreground shrink-0" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                          )}
                        </div>
                      </div>
                      {expandedId === inv.id && (
                        <div className="border-t bg-card">
                          <Table>
                            <TableHeader>
                              <TableRow className="bg-muted/50 text-xs">
                                <TableHead className="text-right">الصنف</TableHead>
                                <TableHead className="text-center">الكمية</TableHead>
                                <TableHead className="text-right">سعر البيع (د.ل / $)</TableHead>
                                <TableHead className="text-right">رأس المال المباع (د.ل / $)</TableHead>
                                <TableHead className="text-right">الإجمالي (د.ل / $)</TableHead>
                                <TableHead className="text-right">الربح (د.ل / $)</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {inv.items.map((item: any, idx: number) => {
                                const unitPriceUsd = item.unitPriceUsd ?? (invRate > 0 ? item.unitPrice / invRate : 0);
                                const unitCostUsd = item.unitCostUsd ?? (invRate > 0 ? item.unitCost / invRate : 0);
                                const lineTotalUsd = item.lineTotalUsd ?? (invRate > 0 ? item.lineTotal / invRate : 0);
                                const lineProfitLyd = (item.unitPrice - item.unitCost) * item.quantity;
                                const lineProfitUsd = (item.lineTotalUsd != null && item.unitCostUsd != null)
                                  ? (item.lineTotalUsd - item.quantity * item.unitCostUsd)
                                  : (invRate > 0 ? lineProfitLyd / invRate : 0);

                                return (
                                  <TableRow key={idx} className="hover:bg-muted/50 text-xs">
                                    <TableCell className="font-medium text-foreground">
                                      {item.productName}
                                    </TableCell>
                                    <TableCell className="text-center font-bold font-mono">
                                      {item.quantity}
                                    </TableCell>
                                    <TableCell>
                                      <div className="font-mono font-medium">{fmt(item.unitPrice)}</div>
                                      <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(unitPriceUsd)}</div>
                                    </TableCell>
                                    <TableCell>
                                      <div className="font-mono font-medium text-orange-500">{fmt(item.unitCost)}</div>
                                      <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(unitCostUsd)}</div>
                                    </TableCell>
                                    <TableCell>
                                      <div className="font-mono font-semibold text-blue-600">{fmt(item.lineTotal)}</div>
                                      <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(lineTotalUsd)}</div>
                                    </TableCell>
                                    <TableCell>
                                      <div className={`font-mono font-semibold ${lineProfitLyd >= 0 ? "text-emerald-600" : "text-red-500"}`}>
                                        {fmt(lineProfitLyd)}
                                      </div>
                                      <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(lineProfitUsd)}</div>
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                              <TableRow className="bg-muted/50 font-bold text-xs">
                                <TableCell colSpan={4}>الإجمالي</TableCell>
                                <TableCell>
                                  <div className="text-blue-700 font-mono">{fmt(inv.totalLyd)}</div>
                                  <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(invTotalUsd)}</div>
                                </TableCell>
                                <TableCell>
                                  <div className={`font-mono ${inv.profit >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                                    {fmt(inv.profit)}
                                  </div>
                                  <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(invProfitUsd)}</div>
                                </TableCell>
                              </TableRow>
                            </TableBody>
                          </Table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ── Customer invoices dialog ── */
function CustomerInvoicesDialog({
  customer,
  open,
  onClose,
}: {
  customer: any | null;
  open: boolean;
  onClose: () => void;
}) {
  const { data, isLoading } = useQuery<any>({
    queryKey: ["customer-invoices", customer?.id],
    queryFn: () => apiFetch(`/api/finance/customer-invoices/${customer.id}`),
    enabled: open && !!customer,
  });

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-right flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            كشف حساب العميل — {customer?.name}
          </DialogTitle>
        </DialogHeader>
        {customer && (
          <div className="grid grid-cols-3 gap-3 mb-4">
            <div className="bg-blue-500/10 rounded-lg p-3 text-center">
              <p className="text-xs text-muted-foreground">إجمالي المشتريات</p>
              <p className="text-lg font-bold text-blue-600 font-mono">
                {fmt(customer.totalLyd)}
              </p>
            </div>
            <div className="bg-emerald-500/10 rounded-lg p-3 text-center">
              <p className="text-xs text-muted-foreground">المدفوع</p>
              <p className="text-lg font-bold text-emerald-600 font-mono">
                {fmt(customer.paidLyd)}
              </p>
            </div>
            <div className="bg-red-500/10 rounded-lg p-3 text-center">
              <p className="text-xs text-muted-foreground">المتبقي (الدين)</p>
              <p className="text-lg font-bold text-red-600 font-mono">
                {fmt(customer.debtLyd)}
              </p>
            </div>
          </div>
        )}
        {isLoading && (
          <div className="py-8 text-center text-muted-foreground">
            جاري التحميل...
          </div>
        )}
        {data && !isLoading && (
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 text-xs">
                <TableHead className="text-right">#</TableHead>
                <TableHead className="text-right">التاريخ</TableHead>
                <TableHead className="text-right">الإجمالي (د.ل / $)</TableHead>
                <TableHead className="text-right">المدفوع (د.ل / $)</TableHead>
                <TableHead className="text-right">المتبقي (د.ل / $)</TableHead>
                <TableHead className="text-right">طريقة الدفع</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.invoices || []).map((inv: any) => {
                const isFullyPaid =
                  inv.status === "PAID" || inv.status === "Completed";
                const displayRemaining = isFullyPaid ? 0 : inv.remainingLyd;
                const invRate = Number(inv.exchangeRate || 7.0);
                const totalUsd = inv.totalUsd ?? (invRate > 0 ? inv.totalLyd / invRate : 0);
                const paidUsd = inv.paidUsd ?? (invRate > 0 ? inv.paidLyd / invRate : 0);
                const remainingUsd = inv.remainingUsd ?? (invRate > 0 ? displayRemaining / invRate : 0);

                return (
                  <TableRow key={inv.id} className="hover:bg-muted/50 text-sm">
                    <TableCell className="font-bold text-primary font-mono">
                      #{inv.id}
                    </TableCell>
                    <TableCell className="text-xs">
                      {new Date(inv.createdAt).toLocaleDateString("ar-LY")}
                    </TableCell>
                    <TableCell>
                      <div className="font-semibold text-blue-600 font-mono">{fmt(inv.totalLyd)}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(totalUsd)}</div>
                    </TableCell>
                    <TableCell>
                      <div className="text-emerald-600 font-mono font-medium">{fmt(inv.paidLyd)}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(paidUsd)}</div>
                    </TableCell>
                    <TableCell>
                      {displayRemaining > 0 ? (
                        <div>
                          <div className="font-bold text-red-600 font-mono">
                            {fmt(displayRemaining)}
                          </div>
                          <div className="text-[11px] font-mono text-muted-foreground">
                            {fmtUsd(remainingUsd)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-xs">
                          مسدّد
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <PaidVia paidMethods={inv.paidMethods} settlements={inv.settlements} fallbackMethod={inv.paymentMethod} type={inv.type} />
                    </TableCell>
                  </TableRow>
                );
              })}
              <TableRow className="bg-muted/50 font-bold border-t-2 text-xs">
                <TableCell colSpan={2}>الإجمالي</TableCell>
                <TableCell className="text-blue-700 font-mono">
                  {fmt(
                    (data?.invoices || []).reduce(
                      (s: number, i: any) => s + i.totalLyd,
                      0,
                    ),
                  )}
                </TableCell>
                <TableCell className="text-emerald-700 font-mono">
                  {fmt(
                    (data?.invoices || []).reduce(
                      (s: number, i: any) => s + i.paidLyd,
                      0,
                    ),
                  )}
                </TableCell>
                <TableCell className="text-red-700 font-mono">
                  {fmt(
                    (data?.invoices || []).reduce(
                      (s: number, i: any) => s + i.remainingLyd,
                      0,
                    ),
                  )}
                </TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ── Purchases Report Tab ── */
function PurchasesReportTab() {
  const today = new Date().toLocaleDateString("en-CA");
  const thirtyDaysAgo = new Date(Date.now() - 29 * 86400000).toLocaleDateString("en-CA");

  const [from, setFrom] = useState(thirtyDaysAgo);
  const [to, setTo] = useState(today);
  const [search, setSearch] = useState("");
  const [selectedPurchase, setSelectedPurchase] = useState<any | null>(null);

  const { data: purchases, isLoading, refetch } = useQuery<any[]>({
    queryKey: ["purchases-report"],
    queryFn: () => apiFetch("/api/purchases"),
    staleTime: 0,
  });

  const filteredPurchases = React.useMemo(() => {
    if (!purchases) return [];
    return purchases.filter((p: any) => {
      const pDate = p.createdAt ? p.createdAt.slice(0, 10) : "";
      const matchesDate = (!from || pDate >= from) && (!to || pDate <= to);
      const q = search.trim().toLowerCase();
      const matchesSearch = !q || (p.supplierName ?? "").toLowerCase().includes(q) || String(p.id).includes(q);
      return matchesDate && matchesSearch;
    });
  }, [purchases, from, to, search]);

  const totalPurchasesLyd = filteredPurchases.reduce((s, p) => s + Number(p.totalLyd || 0), 0);
  const totalPurchasesUsd = filteredPurchases.reduce((s, p) => s + Number(p.totalUsd || 0), 0);
  const totalPaidLyd = filteredPurchases.reduce((s, p) => s + Number(p.paidLyd || 0), 0);
  const totalPaidUsd = filteredPurchases.reduce((s, p) => s + Number(p.paidUsd || 0), 0);
  const totalDebtLyd = Math.max(0, totalPurchasesLyd - totalPaidLyd);
  const totalDebtUsd = Math.max(0, totalPurchasesUsd - totalPaidUsd);

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-primary" />
            تقرير المشتريات والموردين
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            سجل المشتريات من الموردين وتتبع سعر الصرف في وقت كل معاملة شراء
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} className="gap-2 no-print">
          <RefreshCw className="h-4 w-4" />
          تحديث
        </Button>
      </div>

      {/* Filters */}
      <DateRangePresetBar
        from={from}
        to={to}
        onChange={(f, t) => {
          setFrom(f);
          setTo(t);
        }}
        onRefresh={() => refetch()}
        isRefreshing={isLoading}
      >
        <div className="flex items-center gap-1.5">
          <span className="text-xs">المورد:</span>
          <div className="relative">
            <Search className="h-3.5 w-3.5 absolute right-2.5 top-2.5 text-muted-foreground" />
            <Input
              type="text"
              placeholder="اسم المورد أو رقم الفاتورة..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 pr-8 w-52 text-xs bg-background"
            />
          </div>
        </div>
      </DateRangePresetBar>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">إجمالي المشتريات</p>
          <p className="text-xl font-bold text-foreground font-mono mt-1">{fmt(totalPurchasesLyd)}</p>
          <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-blue-600 bg-blue-50 dark:bg-blue-950 border-blue-200">
            {fmtUsd(totalPurchasesUsd)}
          </Badge>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">إجمالي المدفوع</p>
          <p className="text-xl font-bold text-emerald-600 font-mono mt-1">{fmt(totalPaidLyd)}</p>
          <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950 border-emerald-200">
            {fmtUsd(totalPaidUsd)}
          </Badge>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">الديون المستحقة للموردين</p>
          <p className={`text-xl font-bold font-mono mt-1 ${totalDebtLyd > 0.01 ? "text-red-600" : "text-muted-foreground"}`}>
            {totalDebtLyd > 0.01 ? fmt(totalDebtLyd) : "مسددة بالكامل"}
          </p>
          {totalDebtLyd > 0.01 && (
            <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-red-700 bg-red-50 dark:bg-red-950 border-red-200">
              {fmtUsd(totalDebtUsd)}
            </Badge>
          )}
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">عدد فواتير الشراء</p>
          <p className="text-2xl font-bold text-primary font-mono mt-1">{filteredPurchases.length}</p>
          <span className="text-xs text-muted-foreground">فاتورة شراء مسجلة</span>
        </div>
      </div>

      {/* Table */}
      {isLoading ? (
        <TableSkeleton rows={6} columns={8} />
      ) : filteredPurchases.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="لا توجد فواتير مشتريات في هذه الفترة"
          description="جرب تغيير نطاق التواريخ أو تصفية البحث للاطلاع على فواتير أخرى."
        />
      ) : (
        <div className="bg-card rounded-xl border shadow-sm overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 text-xs">
                <TableHead className="text-right">#</TableHead>
                <TableHead className="text-right">التاريخ</TableHead>
                <TableHead className="text-right">المورد</TableHead>
                <TableHead className="text-right">سعر الدولار وقت العملية</TableHead>
                <TableHead className="text-right">الإجمالي (د.ل / $)</TableHead>
                <TableHead className="text-right">المدفوع (د.ل / $)</TableHead>
                <TableHead className="text-right">المتبقي (د.ل / $)</TableHead>
                <TableHead className="text-center">الحالة</TableHead>
                <TableHead className="text-center no-print">التفاصيل</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredPurchases.map((purchase: any) => {
                const pRate = Number(purchase.exchangeRate || 7.0);
                const totalLyd = Number(purchase.totalLyd || 0);
                const paidLyd = Number(purchase.paidLyd || 0);
                const totalUsd = Number(purchase.totalUsd || (pRate > 0 ? totalLyd / pRate : 0));
                const paidUsd = Number(purchase.paidUsd || (pRate > 0 ? paidLyd / pRate : 0));
                const remainingLyd = Math.max(0, totalLyd - paidLyd);
                const remainingUsd = Math.max(0, totalUsd - paidUsd);
                const isPaid = remainingLyd <= 0.01;

                return (
                  <TableRow key={purchase.id} className="hover:bg-muted/50 text-sm">
                    <TableCell className="font-bold text-primary font-mono">#{purchase.id}</TableCell>
                    <TableCell className="text-xs">
                      {new Date(purchase.createdAt).toLocaleDateString("ar-LY")}
                    </TableCell>
                    <TableCell className="font-semibold text-foreground">{purchase.supplierName}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300">
                        1 $ = {pRate} د.ل
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="font-bold font-mono text-foreground">{fmt(totalLyd)}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(totalUsd)}</div>
                    </TableCell>
                    <TableCell>
                      <div className="font-bold font-mono text-emerald-600">{fmt(paidLyd)}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(paidUsd)}</div>
                    </TableCell>
                    <TableCell>
                      {remainingLyd > 0.01 ? (
                        <div>
                          <div className="font-bold font-mono text-red-600">{fmt(remainingLyd)}</div>
                          <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(remainingUsd)}</div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-xs">مسدّد</span>
                      )}
                    </TableCell>
                    <TableCell className="text-center">
                      <Badge variant={isPaid ? "secondary" : "destructive"} className={isPaid ? "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300" : ""}>
                        {isPaid ? "مسدّدة" : "دين غير مسدد"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-center no-print">
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-1 text-xs h-7 px-2"
                        onClick={() => setSelectedPurchase(purchase)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        عرض
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              <TableRow className="bg-muted font-bold border-t-2">
                <TableCell colSpan={4}>الإجمالي الكلي</TableCell>
                <TableCell>
                  <div className="font-bold text-blue-700">{fmt(totalPurchasesLyd)}</div>
                  <div className="text-xs font-mono">{fmtUsd(totalPurchasesUsd)}</div>
                </TableCell>
                <TableCell>
                  <div className="font-bold text-emerald-700">{fmt(totalPaidLyd)}</div>
                  <div className="text-xs font-mono">{fmtUsd(totalPaidUsd)}</div>
                </TableCell>
                <TableCell>
                  <div className="font-bold text-red-700">{fmt(totalDebtLyd)}</div>
                  <div className="text-xs font-mono">{fmtUsd(totalDebtUsd)}</div>
                </TableCell>
                <TableCell colSpan={2} />
              </TableRow>
            </TableBody>
          </Table>
        </div>
      )}

      {/* Purchase Detail Modal */}
      {selectedPurchase && (
        <PurchaseDetailsDialog
          purchaseId={selectedPurchase.id}
          open={!!selectedPurchase}
          onClose={() => setSelectedPurchase(null)}
        />
      )}
    </div>
  );
}

/* ── Purchase Details Dialog for Reports ── */
function PurchaseDetailsDialog({
  purchaseId,
  open,
  onClose,
}: {
  purchaseId: number;
  open: boolean;
  onClose: () => void;
}) {
  const { data: purchase, isLoading } = useQuery<any>({
    queryKey: ["purchase-detail", purchaseId],
    queryFn: () => apiFetch(`/api/purchases/${purchaseId}`),
    enabled: open && !!purchaseId,
  });

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between">
            <span className="flex items-center gap-2">
              <ShoppingBag className="h-5 w-5 text-primary" />
              <span>تفاصيل فاتورة مشتريات #{purchaseId}</span>
            </span>
            {purchase && (
              <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300">
                سعر الصرف وقت الشراء: 1 $ = {purchase.exchangeRate || 7.0} د.ل
              </Badge>
            )}
          </DialogTitle>
        </DialogHeader>

        {isLoading && <div className="py-12 text-center text-muted-foreground">جاري تحميل التفاصيل...</div>}

        {purchase && !isLoading && (
          <div className="space-y-4 pt-2">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-muted/40 p-3 rounded-lg border text-xs">
              <div>
                <span className="text-muted-foreground block">المورد:</span>
                <span className="font-bold text-foreground">{purchase.supplierName}</span>
              </div>
              <div>
                <span className="text-muted-foreground block">التاريخ:</span>
                <span className="font-medium text-foreground">{new Date(purchase.createdAt).toLocaleDateString("ar-LY")}</span>
              </div>
              <div>
                <span className="text-muted-foreground block">إجمالي الفاتورة:</span>
                <span className="font-bold text-primary font-mono">{fmt(purchase.totalLyd)} ({fmtUsd(purchase.totalUsd)})</span>
              </div>
              <div>
                <span className="text-muted-foreground block">المتبقي:</span>
                <span className={`font-bold font-mono ${Number(purchase.totalLyd) - Number(purchase.paidLyd) > 0.01 ? "text-red-600" : "text-emerald-600"}`}>
                  {Number(purchase.totalLyd) - Number(purchase.paidLyd) > 0.01 ? fmt(Number(purchase.totalLyd) - Number(purchase.paidLyd)) : "مسدد بالكامل"}
                </span>
              </div>
            </div>

            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 text-xs">
                    <TableHead className="text-right">المنتج</TableHead>
                    <TableHead className="text-center">الكمية</TableHead>
                    <TableHead className="text-right">سعر الوحدة (د.ل / $)</TableHead>
                    <TableHead className="text-right">الإجمالي (د.ل / $)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(!purchase.items || purchase.items.length === 0) ? (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center py-6 text-muted-foreground text-xs">
                        لا توجد أصناف
                      </TableCell>
                    </TableRow>
                  ) : (
                    purchase.items.map((item: any) => {
                      const totalItemLyd = Number(item.quantity) * Number(item.unitCostLyd || item.unitCost || 0);
                      const totalItemUsd = Number(item.quantity) * Number(item.unitCostUsd || 0);
                      return (
                        <TableRow key={item.id} className="text-xs">
                          <TableCell className="font-medium">{item.productName}</TableCell>
                          <TableCell className="text-center font-bold font-mono">{item.quantity}</TableCell>
                          <TableCell>
                            <div className="font-mono font-bold">{fmt(item.unitCostLyd || item.unitCost)}</div>
                            <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(item.unitCostUsd)}</div>
                          </TableCell>
                          <TableCell>
                            <div className="font-mono font-bold text-primary">{fmt(totalItemLyd)}</div>
                            <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(totalItemUsd)}</div>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ── Customer Debts Tab ── */
function CustomerDebtsTab() {
  const [selectedCustomer, setSelectedCustomer] = useState<any | null>(null);
  const { data, isLoading, refetch } = useQuery<any>({
    queryKey: ["customer-debts"],
    queryFn: () => apiFetch("/api/finance/customer-debts"),
    staleTime: 0,
  });

  const usdRate = Number(data?.usdRate || 7.0);

  return (
    <div className="space-y-5">
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-bold text-foreground">ديون العملاء (مستحقات لنا)</h2>
          <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300">
            1 $ = {usdRate} د.ل
          </Badge>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          className="gap-2"
        >
          <RefreshCw className="h-4 w-4" />
          تحديث
        </Button>
      </div>

      {isLoading && (
        <div className="py-16 text-center text-muted-foreground">
          جاري التحميل...
        </div>
      )}

      {data && !isLoading && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-card border rounded-xl p-4 text-center shadow-sm">
              <p className="text-xs text-muted-foreground mb-1 font-medium">عدد العملاء المدينين</p>
              <p className="text-3xl font-black text-primary font-mono">
                {data.summary.debtorCount}
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">عليهم ديون قائمة</p>
            </div>
            <div className="bg-card border rounded-xl p-4 text-center shadow-sm">
              <p className="text-xs text-muted-foreground mb-1 font-medium">
                إجمالي المبيعات للمدينين
              </p>
              <p className="text-xl font-black text-blue-600 font-mono">
                {fmt(data.summary.totalLyd)}
              </p>
              <p className="text-xs font-mono text-muted-foreground mt-0.5 font-bold">
                {fmtUsd(data.summary.totalUsd || (usdRate > 0 ? data.summary.totalLyd / usdRate : 0))}
              </p>
            </div>
            <div className="bg-red-500/10 border border-red-200 dark:border-red-900/40 rounded-xl p-4 text-center shadow-sm">
              <p className="text-xs text-muted-foreground mb-1 font-medium">
                إجمالي الديون المستحقة القائمة
              </p>
              <p className="text-xl font-black text-red-600 font-mono">
                {fmt(data.summary.debtLyd)}
              </p>
              <p className="text-xs font-mono text-red-700 dark:text-red-400 mt-0.5 font-bold">
                {fmtUsd(data.summary.debtUsd || (usdRate > 0 ? data.summary.debtLyd / usdRate : 0))}
              </p>
            </div>
          </div>

          {data.customers.length === 0 ? (
            <div className="py-20 text-center text-muted-foreground">
              <AlertCircle className="h-12 w-12 mx-auto mb-3 opacity-20" />
              <p>لا توجد ديون مستحقة</p>
            </div>
          ) : (
            <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/50 text-xs">
                    <TableHead className="text-right pr-4">العميل</TableHead>
                    <TableHead className="text-right">رقم الهاتف</TableHead>
                    <TableHead className="text-center">الفواتير</TableHead>
                    <TableHead className="text-right">
                      إجمالي المشتريات (د.ل / $)
                    </TableHead>
                    <TableHead className="text-right">المدفوع (د.ل / $)</TableHead>
                    <TableHead className="text-right">الدين المتبقي (د.ل / $)</TableHead>
                    <TableHead className="text-right">آخر فاتورة</TableHead>
                    <TableHead className="pl-4 no-print"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data?.customers || []).map((c: any) => {
                    const cTotUsd = c.totalUsd ?? (usdRate > 0 ? c.totalLyd / usdRate : 0);
                    const cPaidUsd = c.paidUsd ?? (usdRate > 0 ? c.paidLyd / usdRate : 0);
                    const cDebtUsd = c.debtUsd ?? (usdRate > 0 ? c.debtLyd / usdRate : 0);

                    return (
                      <TableRow
                        key={c.id}
                        className="hover:bg-red-50/30 dark:hover:bg-red-950/20 border-b text-sm"
                      >
                        <TableCell className="font-bold pr-4 text-foreground">
                          {c.name}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">
                          {c.phone ? (
                            <a
                              href={`tel:${c.phone}`}
                              className="flex items-center gap-1 text-blue-600 hover:underline"
                            >
                              <Phone className="h-3 w-3" />
                              {c.phone}
                            </a>
                          ) : (
                            <span className="text-muted-foreground/40">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-center font-mono font-bold">{c.invoiceCount}</TableCell>
                        <TableCell>
                          <div className="text-blue-600 font-mono font-bold">{fmt(c.totalLyd)}</div>
                          <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(cTotUsd)}</div>
                        </TableCell>
                        <TableCell>
                          <div className="text-emerald-600 font-mono font-bold">{fmt(c.paidLyd)}</div>
                          <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(cPaidUsd)}</div>
                        </TableCell>
                        <TableCell>
                          <div className="font-black text-red-600 text-base font-mono">
                            {fmt(c.debtLyd)}
                          </div>
                          <div className="text-[10px] text-red-700 dark:text-red-400 font-mono font-bold">
                            {fmtUsd(cDebtUsd)}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {c.lastInvoiceAt
                            ? new Date(c.lastInvoiceAt).toLocaleDateString(
                                "ar-LY",
                              )
                            : "—"}
                        </TableCell>
                        <TableCell className="pl-4 no-print">
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-1.5 text-xs h-7 px-2"
                            onClick={() => setSelectedCustomer(c)}
                          >
                            <FileText className="h-3.5 w-3.5" />
                            الكشف
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  <TableRow className="bg-muted font-bold border-t-2 text-sm">
                    <TableCell className="pr-4" colSpan={3}>
                      الإجمالي الكلي
                    </TableCell>
                    <TableCell>
                      <div className="text-blue-700 font-mono font-black">{fmt(data.summary.totalLyd)}</div>
                      <div className="text-[10px] text-muted-foreground font-mono font-bold">{fmtUsd(data.summary.totalUsd || (usdRate > 0 ? data.summary.totalLyd / usdRate : 0))}</div>
                    </TableCell>
                    <TableCell>
                      <div className="text-emerald-700 font-mono font-black">{fmt(data.summary.paidLyd)}</div>
                      <div className="text-[10px] text-muted-foreground font-mono font-bold">{fmtUsd(data.summary.paidUsd || (usdRate > 0 ? data.summary.paidLyd / usdRate : 0))}</div>
                    </TableCell>
                    <TableCell>
                      <div className="text-red-700 text-base font-mono font-black">
                        {fmt(data.summary.debtLyd)}
                      </div>
                      <div className="text-[10px] text-red-800 dark:text-red-300 font-mono font-bold">
                        {fmtUsd(data.summary.debtUsd || (usdRate > 0 ? data.summary.debtLyd / usdRate : 0))}
                      </div>
                    </TableCell>
                    <TableCell colSpan={2} />
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}

      <CustomerInvoicesDialog
        customer={selectedCustomer}
        open={!!selectedCustomer}
        onClose={() => setSelectedCustomer(null)}
      />
    </div>
  );
}

/* ── Audit Log Tab ── */
const ACTION_META: Record<string, { label: string; color: string; icon: any }> =
  {
    invoice_created: {
      label: "فاتورة جديدة",
      color: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
      icon: Receipt,
    },
    customer_payment_received: {
      label: "دفعة عميل",
      color: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      icon: Wallet,
    },
    expense_created: {
      label: "مصروف جديد",
      color: "bg-orange-500/10 text-orange-700 dark:text-orange-300",
      icon: Banknote,
    },
    expense_deleted: {
      label: "حذف مصروف",
      color: "bg-red-500/10 text-red-700 dark:text-red-300",
      icon: Trash2,
    },
    register_closed: {
      label: "قفل الخزينة",
      color: "bg-purple-500/10 text-purple-700 dark:text-purple-300",
      icon: Lock,
    },
    salary_paid: {
      label: "صرف راتب",
      color: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
      icon: Banknote,
    },
    purchase_created: {
      label: "مشتريات جديدة",
      color: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
      icon: ShoppingBag,
    },
  };

function AuditLogTab() {
  const today = new Date().toLocaleDateString("en-CA");
  const [from, setFrom] = useState(
    new Date(Date.now() - 29 * 86400000).toLocaleDateString("en-CA"),
  );
  const [to, setTo] = useState(today);
  const [actionFilter, setActionFilter] = useState("");
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState({
    from: new Date(Date.now() - 29 * 86400000).toLocaleDateString("en-CA"),
    to: today,
    action: "",
    search: "",
  });

  const { data, isLoading, isFetching, refetch } = useQuery<any>({
    queryKey: ["audit-logs", applied],
    queryFn: () => {
      const p = new URLSearchParams({
        from: applied.from,
        to: applied.to,
        limit: "200",
      });
      if (applied.action) p.set("action", applied.action);
      if (applied.search) p.set("search", applied.search);
      return apiFetch(`/api/audit-logs?${p}`);
    },
    staleTime: 0,
  });

  const apply = () => {
    const next = { from, to, action: actionFilter, search };
    // Same filters = same query key, which would not ask the server again
    if (JSON.stringify(next) === JSON.stringify(applied)) void refetch();
    else setApplied(next);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
          <Clock className="h-5 w-5 text-primary" />
          سجل المراجعة
        </h2>
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          className="gap-2"
        >
          <RefreshCw className="h-4 w-4" />
          تحديث
        </Button>
      </div>

      {/* Filters */}
      <DateRangePresetBar
        from={from}
        to={to}
        onChange={(f, t) => {
          setFrom(f);
          setTo(t);
        }}
        onRefresh={apply}
        isRefreshing={isFetching}
      >
        <div className="flex items-center gap-1.5">
          <span>نوع الإجراء:</span>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="h-8 text-xs border rounded-md px-2 bg-background min-w-[140px]"
          >
            <option value="">الكل</option>
            {Object.entries(ACTION_META).map(([key, m]) => (
              <option key={key} value={key}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1.5">
          <span>بحث:</span>
          <Input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="اسم عميل أو موظف..."
            className="h-8 w-44 text-xs bg-background"
          />
        </div>
        <Button onClick={apply} size="sm" className="h-8 text-xs">
          تطبيق
        </Button>
      </DateRangePresetBar>

      {/* Summary counts */}
      {data && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="text-sm text-muted-foreground bg-card border rounded-lg px-3 py-2">
            إجمالي السجلات:{" "}
            <span className="font-bold text-foreground">{data.total}</span>
          </div>
          {Object.entries(ACTION_META).map(([key, m]) => {
            const count = (data.logs as any[]).filter(
              (l: any) => l.action === key,
            ).length;
            if (!count) return null;
            return (
              <div
                key={key}
                className={`text-xs px-3 py-1.5 rounded-full font-medium ${m.color}`}
              >
                {m.label}: {count}
              </div>
            );
          })}
        </div>
      )}

      {isLoading && (
        <TableSkeleton rows={8} columns={5} />
      )}

      {data && !isLoading && data.logs.length === 0 && (
        <EmptyState
          icon={Clock}
          title="لا توجد سجلات تدقيق في هذه الفترة"
          description="لم تسجل أي إجراءات أو تعديلات حساسة في نطاق التاريخ المحدد."
        />
      )}

      {data && data.logs.length > 0 && (
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead className="text-right pr-4">
                  التاريخ والوقت
                </TableHead>
                <TableHead className="text-right">المستخدم</TableHead>
                <TableHead className="text-right">نوع الإجراء</TableHead>
                <TableHead className="text-right">التفاصيل</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.logs || []).map((log: any) => {
                const meta = ACTION_META[log.action] ?? {
                  label: log.action,
                  color: "bg-muted text-muted-foreground",
                  icon: Clock,
                };
                const Icon = meta.icon;
                return (
                  <TableRow key={log.id} className="hover:bg-muted/40 border-b">
                    <TableCell className="pr-4 text-sm text-muted-foreground whitespace-nowrap">
                      <div>
                        {new Date(log.createdAt).toLocaleDateString("ar-LY")}
                      </div>
                      <div className="text-xs opacity-70">
                        {new Date(log.createdAt).toLocaleTimeString("ar-LY", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-7 w-7 rounded-full bg-primary/10 flex items-center justify-center text-xs font-bold text-primary">
                          {log.username.slice(0, 1)}
                        </div>
                        <span className="text-sm font-medium">
                          {log.username}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium ${meta.color}`}
                      >
                        <Icon className="h-3 w-3" />
                        {meta.label}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm max-w-xs">
                      <p className="leading-relaxed">{log.description}</p>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

/* ── Inventory Analysis Tab ── */
function InventoryAnalysisTab({ onEditUsdRate }: { onEditUsdRate?: () => void }) {
  const { data: products, isLoading, refetch } = useListProducts();

  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 1000 * 60 * 10,
  });
  const usdRate = Number((companySettings as any)?.usd_exchange_rate || 7.0);

  if (isLoading)
    return (
      <div className="py-20 text-center text-muted-foreground">
        جاري التحميل...
      </div>
    );

  const totalQuantity = products?.reduce((s, p) => s + Number(p.stock), 0) || 0;
  const totalCostValue =
    products?.reduce((s, p) => s + Number(p.stock) * Number(p.costLyd), 0) || 0;
  const totalCostValueUsd = usdRate > 0 ? totalCostValue / usdRate : 0;

  const totalExpectedValue =
    products?.reduce(
      (s, p) => s + Number(p.stock) * Number(p.sellPriceLyd),
      0,
    ) || 0;
  const totalExpectedValueUsd = usdRate > 0 ? totalExpectedValue / usdRate : 0;

  const totalExpectedProfit = totalExpectedValue - totalCostValue;
  const totalExpectedProfitUsd = usdRate > 0 ? totalExpectedProfit / usdRate : 0;

  // Most profitable items (highest margin per item)
  const mostProfitable = [...(products || [])]
    .map((p) => ({ ...p, margin: Number(p.sellPriceLyd) - Number(p.costLyd) }))
    .sort((a, b) => b.margin - a.margin)
    .slice(0, 5);

  // Items to reduce (highest total cost tied in stock)
  const itemsToReduce = [...(products || [])]
    .map((p) => ({ ...p, tiedCapital: Number(p.stock) * Number(p.costLyd) }))
    .sort((a, b) => b.tiedCapital - a.tiedCapital)
    .slice(0, 5);

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-bold text-foreground">تحليل وتقييم المخزون</h2>
          <Badge
            variant="outline"
            onClick={onEditUsdRate}
            className={`font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300 ${onEditUsdRate ? "cursor-pointer hover:bg-amber-100 transition-colors" : ""}`}
            title="انقر لتعديل سعر صرف الدولار"
          >
            1 $ = {usdRate} د.ل
          </Badge>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => refetch()}
          className="gap-2"
        >
          <RefreshCw className="h-4 w-4" />
          تحديث
        </Button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard
          title="إجمالي كمية البضائع"
          value={fmtShort(totalQuantity)}
          sub="إجمالي القطع المتوفرة"
          color="border-blue-500"
          icon={Package}
        />
        <StatCard
          title="رأس مال المخزون (بالتكلفة)"
          value={fmt(totalCostValue)}
          sub={`المعادل: ${fmtUsd(totalCostValueUsd)}`}
          color="border-orange-500"
          icon={Wallet}
        />
        <StatCard
          title="القيمة البيعية للمخزون"
          value={fmt(totalExpectedValue)}
          sub={`المعادل: ${fmtUsd(totalExpectedValueUsd)}`}
          color="border-emerald-500"
          icon={Banknote}
        />
        <StatCard
          title="الربح الإجمالي المتوقع"
          value={fmt(totalExpectedProfit)}
          sub={`المعادل: ${fmtUsd(totalExpectedProfitUsd)}`}
          color="border-purple-500"
          icon={TrendingUp}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-500" /> البضائع الأكثر
              ربحية (للقطعة)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50 text-xs">
                  <TableHead className="text-right">المنتج</TableHead>
                  <TableHead className="text-right">التكلفة (د.ل / $)</TableHead>
                  <TableHead className="text-right">البيع (د.ل / $)</TableHead>
                  <TableHead className="text-right">هامش الربح (د.ل / $)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {mostProfitable.map((p) => {
                  const costUsd = usdRate > 0 ? Number(p.costLyd) / usdRate : 0;
                  const sellUsd = usdRate > 0 ? Number(p.sellPriceLyd) / usdRate : 0;
                  const marginUsd = usdRate > 0 ? Number(p.margin) / usdRate : 0;

                  return (
                    <TableRow key={p.id} className="text-sm hover:bg-muted/40">
                      <TableCell className="font-semibold">{p.name}</TableCell>
                      <TableCell>
                        <div className="font-mono">{fmt(p.costLyd)}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(costUsd)}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-mono">{fmt(p.sellPriceLyd)}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(sellUsd)}</div>
                      </TableCell>
                      <TableCell>
                        <div className="text-emerald-600 font-bold font-mono">{fmt(p.margin)}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(marginUsd)}</div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-red-500" /> بضائع يُنصح
              بتقليلها (أعلى رأس مال مجمد)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50 text-xs">
                  <TableHead className="text-right">المنتج</TableHead>
                  <TableHead className="text-center">الكمية</TableHead>
                  <TableHead className="text-right">التكلفة للقطعة (د.ل / $)</TableHead>
                  <TableHead className="text-right">رأس المال المجمد (د.ل / $)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {itemsToReduce.map((p) => {
                  const unitCostUsd = usdRate > 0 ? Number(p.costLyd) / usdRate : 0;
                  const tiedUsd = usdRate > 0 ? Number(p.tiedCapital) / usdRate : 0;

                  return (
                    <TableRow key={p.id} className="text-sm hover:bg-muted/40">
                      <TableCell className="font-semibold">{p.name}</TableCell>
                      <TableCell className="text-center font-bold font-mono">{fmtShort(p.stock)}</TableCell>
                      <TableCell>
                        <div className="font-mono">{fmt(p.costLyd)}</div>
                        <div className="text-[10px] text-muted-foreground font-mono">{fmtUsd(unitCostUsd)}</div>
                      </TableCell>
                      <TableCell>
                        <div className="text-red-600 font-bold font-mono">{fmt(p.tiedCapital)}</div>
                        <div className="text-[10px] text-red-700 dark:text-red-400 font-mono">{fmtUsd(tiedUsd)}</div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/* ── Main Reports Page ── */
export default function Reports() {
  const queryClient = useQueryClient();
  const canSeeCosts = useCanSeeCosts();
  const canChangeRate = useCanChangeRate();
  const firstTab = canSeeCosts ? "charts" : "debts";
  const { toast } = useToast();

  const today = new Date().toLocaleDateString("en-CA");
  const thirtyDaysAgo = new Date(Date.now() - 29 * 86400000)
    .toLocaleDateString("en-CA");

  const [from, setFrom] = useState(thirtyDaysAgo);
  const [to, setTo] = useState(today);
  const [queryFrom, setQueryFrom] = useState(thirtyDaysAgo);
  const [queryTo, setQueryTo] = useState(today);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState(firstTab);
  const [chartsPrintLabel, setChartsPrintLabel] = useState(
    `الإيرادات الشهرية — ${new Date().getFullYear()}`,
  );

  const [isUsdRateOpen, setIsUsdRateOpen] = useState(false);
  const [newUsdRate, setNewUsdRate] = useState("");
  const [syncProductsOnRateChange, setSyncProductsOnRateChange] = useState(true);
  const [isSavingRate, setIsSavingRate] = useState(false);

  const tabLabel: Record<string, string> = {
    charts: chartsPrintLabel,
    profits: `الأرباح والإيرادات — ${queryFrom} إلى ${queryTo}`,
    purchases: "تقرير المشتريات والموردين",
    debts: "ديون العملاء",
    inventory: "تحليل المخزون",
    audit: "سجل المراجعة",
    ageing: "أعمار الديون",
    supplierageing: "ديون الموردين",
    reorder: "اقتراحات إعادة الطلب",
    dead: "المخزون الراكد",
    itemprofit: "ربحية الأصناف والفئات",
    cashiers: "المبيعات حسب الكاشير والساعة",
    customerprofit: "ربحية العملاء",
    categoryprofit: "ربحية التصنيفات",
    inventoryvaluation: "تقييم المخزون (FIFO / AVCO)",
    taxregister: "سجل الضرائب المجمعة",
  };

  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 1000 * 60 * 10,
  });

  const { data, isLoading, error, refetch } = useQuery<any>({
    queryKey: ["profit-report", queryFrom, queryTo],
    queryFn: () =>
      apiFetch(`/api/finance/profit-report?from=${queryFrom}&to=${queryTo}`),
    enabled: canSeeCosts,
  });

  const applyFilter = () => {
    setQueryFrom(from);
    setQueryTo(to);
  };

  const setRange = useCallback((days: number) => {
    const t = new Date().toLocaleDateString("en-CA");
    const f = new Date(Date.now() - (days - 1) * 86400000)
      .toLocaleDateString("en-CA");
    setFrom(f);
    setTo(t);
    setQueryFrom(f);
    setQueryTo(t);
  }, []);

  const usdRate = Number((companySettings as any)?.usd_exchange_rate || data?.usdRate || 7.0);

  useEffect(() => {
    if (usdRate && !newUsdRate) {
      setNewUsdRate(String(usdRate));
    }
  }, [usdRate, newUsdRate]);

  const openUsdRateDialog = () => {
    setNewUsdRate(String(usdRate));
    setIsUsdRateOpen(true);
  };

  const handleSaveUsdRate = async () => {
    const rateVal = parseFloat(newUsdRate);
    if (isNaN(rateVal) || rateVal <= 0) {
      toast({
        variant: "destructive",
        title: "سعر غير صالح",
        description: "يرجى إدخال سعر صرف صحيح أكبر من 0",
      });
      return;
    }

    setIsSavingRate(true);
    try {
      const res = await apiFetch<{ success: boolean; message: string; updatedCount: number }>(
        "/api/settings/exchange-rate",
        {
          method: "POST",
          body: JSON.stringify({
            rate: rateVal,
            syncProducts: syncProductsOnRateChange,
          }),
        },
      );

      toast({
        title: "تم تحديث سعر صرف الدولار",
        description: res.message || `تم ضبط سعر الدولار على ${rateVal} د.ل بنجاح`,
      });

      setIsUsdRateOpen(false);
      // Immediately update company-settings cache so all indicators reflect the new rate
      queryClient.setQueryData(["company-settings"], (old: any) =>
        old ? { ...old, usd_exchange_rate: rateVal } : old,
      );
      // Invalidate queries so that dynamic rates and indicators refresh
      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
      queryClient.invalidateQueries({ queryKey: ["profit-report"] });
      queryClient.invalidateQueries({ queryKey: ["monthly-report"] });
      queryClient.invalidateQueries({ queryKey: ["yearly-report"] });
      queryClient.invalidateQueries({ queryKey: ["customer-debts"] });
      queryClient.invalidateQueries({ queryKey: ["daily-report"] });
      queryClient.invalidateQueries({ queryKey: getListProductsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في التحديث",
        description: err?.error || err?.data?.error || "فشل حفظ سعر صرف الدولار",
      });
    } finally {
      setIsSavingRate(false);
    }
  };

  const handlePrint = () => window.print();

  return (
    <div id="print-report" className="space-y-6">
      {/* ── Print-only header ── */}
      <div
        className="print-only"
        style={{
          borderBottom: "2px solid #1e3a5f",
          paddingBottom: 14,
          marginBottom: 16,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {companySettings?.logo_url && (
              <img
                src={companySettings.logo_url}
                alt="logo"
                style={{
                  width: companySettings.logo_width ? `${companySettings.logo_width}px` : "100px",
                  maxWidth: "200px",
                  maxHeight: "65px",
                  objectFit: "contain",
                }}
              />
            )}
            <div>
              <h1
                style={{
                  fontSize: 20,
                  fontWeight: "bold",
                  color: "#1e3a5f",
                  margin: 0,
                }}
              >
                {companySettings?.name || "نظام المبيعات"}
              </h1>
              {companySettings?.address && (
                <p style={{ fontSize: 11, color: "#555", margin: "2px 0 0 0" }}>
                  {companySettings.address}
                </p>
              )}
              {companySettings?.phone && (
                <p style={{ fontSize: 11, color: "#555", margin: "1px 0 0 0" }}>
                  {companySettings.phone}
                </p>
              )}
              <p style={{ fontSize: 13, color: "#1e3a5f", marginTop: 4 }}>
                التقارير المالية — {tabLabel[activeTab]} | سعر صرف الدولار: 1 $ = {usdRate} د.ل
              </p>
            </div>
          </div>
          <div style={{ textAlign: "left", fontSize: 12, color: "#555" }}>
            <p>تاريخ الطباعة</p>
            <p style={{ fontWeight: "bold" }}>
              {new Date().toLocaleDateString("ar-LY", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </p>
          </div>
        </div>
      </div>

      {/* ── Screen header ── */}
      <div className="no-print flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-foreground">التقارير</h1>
          <Button
            type="button"
            variant="outline"
            onClick={openUsdRateDialog}
            disabled={!canChangeRate}
            className="tabular-nums text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-500/10 border-amber-500/30 hover:bg-amber-500/15 px-3.5 py-2 h-auto rounded-xl flex items-center gap-2 shadow-xs transition-all cursor-pointer"
            title="انقر لتعديل سعر صرف الدولار ($)"
          >
            <Coins className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <span>سعر الصرف: 1 $ = {usdRate} د.ل</span>
            {canChangeRate && (
              <span className="text-xs text-amber-700 dark:text-amber-300 font-bold flex items-center gap-1">
                <Edit className="h-3 w-3" />
                تعديل
              </span>
            )}
          </Button>
        </div>
        <Button onClick={handlePrint} variant="outline" className="gap-2 font-bold rounded-xl">
          <Printer className="h-4 w-4" />
          تصدير PDF
        </Button>
      </div>

      <Tabs
        defaultValue={firstTab}
        onValueChange={setActiveTab}
        className="w-full"
      >
        <TabsList className="no-print flex flex-wrap h-auto w-full justify-start gap-1.5 bg-muted/50 border border-border p-1.5 rounded-2xl mb-6">
          {canSeeCosts && (
            <TabsTrigger value="charts" className="gap-2 rounded-xl text-xs font-bold py-2">
              <LineChartIcon className="h-4 w-4" />
              الرسوم البيانية
            </TabsTrigger>
          )}
          {canSeeCosts && (
            <TabsTrigger value="profits" className="gap-2 rounded-xl text-xs font-bold py-2">
              <BarChart3 className="h-4 w-4" />
              الأرباح والإيرادات
            </TabsTrigger>
          )}
          {canSeeCosts && (
            <TabsTrigger value="purchases" className="gap-2 rounded-xl text-xs font-bold py-2">
              <ShoppingBag className="h-4 w-4" />
              المشتريات
            </TabsTrigger>
          )}
          {canSeeCosts && (
            <TabsTrigger value="inventory" className="gap-2 rounded-xl text-xs font-bold py-2">
              <Package className="h-4 w-4" />
              تحليل المخزون
            </TabsTrigger>
          )}
          <TabsTrigger value="debts" className="gap-2 rounded-xl text-xs font-bold py-2">
            <Users className="h-4 w-4" />
            ديون العملاء
          </TabsTrigger>
          <TabsTrigger value="ageing" className="gap-2 rounded-xl text-xs font-bold py-2">
            <Hourglass className="h-4 w-4" />
            أعمار الديون
          </TabsTrigger>
          <TabsTrigger value="supplierageing" className="gap-2 rounded-xl text-xs font-bold py-2">
            <Hourglass className="h-4 w-4" />
            ديون الموردين
          </TabsTrigger>
          {canSeeCosts && (
            <TabsTrigger value="itemprofit" className="gap-2 rounded-xl text-xs font-bold py-2">
              <PieChartIcon className="h-4 w-4" />
              ربحية الأصناف
            </TabsTrigger>
          )}
          {canSeeCosts && (
            <TabsTrigger value="customerprofit" className="gap-2 rounded-xl text-xs font-bold py-2">
              <Award className="h-4 w-4" />
              ربحية العملاء
            </TabsTrigger>
          )}
          {canSeeCosts && (
            <TabsTrigger value="categoryprofit" className="gap-2 rounded-xl text-xs font-bold py-2">
              <Layers className="h-4 w-4" />
              ربحية الأقسام
            </TabsTrigger>
          )}
          <TabsTrigger value="cashiers" className="gap-2 rounded-xl text-xs font-bold py-2">
            <UserCheck className="h-4 w-4" />
            الكاشير والساعات
          </TabsTrigger>
          <TabsTrigger value="reorder" className="gap-2 rounded-xl text-xs font-bold py-2">
            <PackageSearch className="h-4 w-4" />
            إعادة الطلب
          </TabsTrigger>
          <TabsTrigger value="dead" className="gap-2 rounded-xl text-xs font-bold py-2">
            <PackageX className="h-4 w-4" />
            المخزون الراكد
          </TabsTrigger>
          {canSeeCosts && (
            <TabsTrigger value="inventoryvaluation" className="gap-2 rounded-xl text-xs font-bold py-2">
              <PackageCheck className="h-4 w-4" />
              تقييم المخزون (FIFO / AVCO)
            </TabsTrigger>
          )}
          <TabsTrigger value="taxregister" className="gap-2 rounded-xl text-xs font-bold py-2">
            <Receipt className="h-4 w-4" />
            سجل الضرائب
          </TabsTrigger>
          <TabsTrigger value="audit" className="gap-2 rounded-xl text-xs font-bold py-2">
            <Clock className="h-4 w-4" />
            سجل المراجعة
          </TabsTrigger>
        </TabsList>

        <TabsContent value="ageing" className="mt-0"><DebtAgeingTab /></TabsContent>
        <TabsContent value="supplierageing" className="mt-0"><SupplierAgeingTab /></TabsContent>
        <TabsContent value="itemprofit" className="mt-0"><ProfitByItemTab /></TabsContent>
        <TabsContent value="customerprofit" className="mt-0"><CustomerProfitabilityTab /></TabsContent>
        <TabsContent value="categoryprofit" className="mt-0"><CategoryProfitabilityTab /></TabsContent>
        <TabsContent value="cashiers" className="mt-0"><CashierHoursTab /></TabsContent>
        <TabsContent value="reorder" className="mt-0"><ReorderTab /></TabsContent>
        <TabsContent value="dead" className="mt-0"><DeadStockTab /></TabsContent>
        <TabsContent value="inventoryvaluation" className="mt-0"><InventoryValuationTab /></TabsContent>
        <TabsContent value="taxregister" className="mt-0"><TaxRegisterTab /></TabsContent>

        {/* ── Charts Tab ── */}
        <TabsContent value="charts" className="mt-0">
          <ChartsTab
            printLabel={chartsPrintLabel}
            setPrintLabel={setChartsPrintLabel}
            onEditUsdRate={openUsdRateDialog}
          />
        </TabsContent>

        {/* ── Purchases Tab ── */}
        <TabsContent value="purchases" className="mt-0">
          <PurchasesReportTab />
        </TabsContent>

        {/* ── Inventory Tab ── */}
        <TabsContent value="inventory" className="mt-0">
          <InventoryAnalysisTab onEditUsdRate={openUsdRateDialog} />
        </TabsContent>

        {/* ── Profits Tab ── */}
        <TabsContent value="profits" className="space-y-6 mt-0">
          {/* Date filter */}
          <DateRangePresetBar
            from={from}
            to={to}
            onChange={(f, t) => {
              setFrom(f);
              setTo(t);
              setQueryFrom(f);
              setQueryTo(t);
            }}
            onRefresh={() => {
              setQueryFrom(from);
              setQueryTo(to);
              refetch();
            }}
            isRefreshing={isLoading}
          />

          {isLoading && (
            <div className="space-y-4">
              <KpiGridSkeleton count={6} columns={6} />
              <TableSkeleton rows={6} columns={6} />
            </div>
          )}
          {error && (
            <div className="py-10 text-center text-red-500">
              حدث خطأ في تحميل التقرير
            </div>
          )}

          {data && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                <StatCard
                  title="إجمالي الإيرادات"
                  value={fmt(data.totalRevenue)}
                  sub={`${data.invoiceCount} فاتورة • ${fmtUsd(data.totalRevenueUsd || (data.usdRate > 0 ? data.totalRevenue / data.usdRate : 0))}`}
                  color="border-r-primary"
                  icon={ShoppingCart}
                />
                <StatCard
                  title="إجمالي التكلفة"
                  value={fmt(data.totalCost)}
                  sub={`تكلفة: ${fmtUsd(data.totalCostUsd || (data.usdRate > 0 ? data.totalCost / data.usdRate : 0))}`}
                  color="border-r-orange-400"
                  icon={Package}
                />
                <StatCard
                  title="الربح الإجمالي"
                  value={fmt(data.grossProfit)}
                  sub={`المعادل: ${fmtUsd(data.grossProfitUsd || (data.usdRate > 0 ? data.grossProfit / data.usdRate : 0))} (${data.totalRevenue > 0 ? ((data.grossProfit / data.totalRevenue) * 100).toFixed(1) : 0}%)`}
                  color="border-r-emerald-500"
                  icon={TrendingUp}
                />
                <StatCard
                  title="حركة الخزينة (دخول)"
                  value={fmt(data.totalTransactionsIn || 0)}
                  sub={`المعادل: ${fmtUsd(data.totalTransactionsInUsd || (data.usdRate > 0 ? (data.totalTransactionsIn || 0) / data.usdRate : 0))}`}
                  color="border-r-emerald-500"
                  icon={TrendingUp}
                />
                <StatCard
                  title="حركة الخزينة (خروج)"
                  value={fmt(data.totalTransactionsOut || 0)}
                  sub={`المعادل: ${fmtUsd(data.totalTransactionsOutUsd || (data.usdRate > 0 ? (data.totalTransactionsOut || 0) / data.usdRate : 0))}`}
                  color="border-r-orange-500"
                  icon={TrendingDown}
                />
                <StatCard
                  title="صافي الربح / الخزينة"
                  value={fmt(data.netProfit)}
                  sub={`المعادل: ${fmtUsd(data.netProfitUsd || (data.usdRate > 0 ? data.netProfit / data.usdRate : 0))}`}
                  color={
                    data.netProfit >= 0
                      ? "border-r-blue-500"
                      : "border-r-red-500"
                  }
                  icon={data.netProfit >= 0 ? TrendingUp : TrendingDown}
                />
              </div>

              {/* Daily revenue chart */}
              {data.byDay?.length > 1 && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <LineChartIcon className="h-5 w-5 text-primary" />
                      الإيرادات اليومية
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ResponsiveContainer width="100%" height={240}>
                      <ComposedChart
                        data={data.byDay}
                        margin={{ top: 5, right: 10, left: 10, bottom: 0 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="hsl(var(--border))"
                        />
                        <XAxis
                          dataKey="date"
                          tick={{
                            fontSize: 10,
                            fill: "hsl(var(--muted-foreground))",
                          }}
                          tickFormatter={(d) =>
                            new Date(d).toLocaleDateString("ar-LY", {
                              month: "short",
                              day: "numeric",
                            })
                          }
                        />
                        <YAxis
                          tickFormatter={fmtShort}
                          tick={{
                            fontSize: 10,
                            fill: "hsl(var(--muted-foreground))",
                          }}
                          width={50}
                        />
                        <Tooltip content={<ChartTooltip />} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Area
                          dataKey="revenue"
                          name="الإيرادات"
                          fill="#3b82f620"
                          stroke="#3b82f6"
                          strokeWidth={2}
                          type="monotone"
                        />
                        <Line
                          dataKey="netProfit"
                          name="صافي الربح"
                          stroke="#10b981"
                          strokeWidth={2}
                          dot={false}
                          type="monotone"
                        />
                        <Bar
                          dataKey="expenses"
                          name="المصروفات"
                          fill="#f9731680"
                          radius={[2, 2, 0, 0]}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              )}

              {data.byMethod?.length > 0 && (
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center justify-between">
                      <span className="flex items-center gap-2">
                        <BarChart3 className="h-5 w-5 text-primary" />
                        المبيعات حسب طريقة الدفع (بالدينار والدولار)
                      </span>
                      <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300">
                        1 $ = {data.usdRate || 7.0} د.ل
                      </Badge>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      {data.byMethod.map((m: any) => (
                        <div
                          key={m.method}
                          className="bg-muted/50 rounded-xl p-3 text-center border"
                        >
                          <div className="text-xs text-muted-foreground mb-1 font-medium">
                            {paymentLabel(m.method)}
                          </div>
                          <div className="text-lg font-black text-primary font-mono">
                            {fmt(m.totalLyd)}
                          </div>
                          <div className="text-xs font-mono text-emerald-600 font-bold mt-0.5">
                            {fmtUsd(m.totalUsd || (data.usdRate > 0 ? m.totalLyd / data.usdRate : 0))}
                          </div>
                          <div className="text-[10px] text-muted-foreground mt-1">
                            {m.count} فاتورة
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}

              {data.byDay?.length > 0 && (
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center justify-between">
                      <span>التفصيل اليومي للأرباح والإيرادات</span>
                      <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300">
                        1 $ = {data.usdRate || 7.0} د.ل
                      </Badge>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-0">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/50 text-xs">
                          <TableHead className="text-right pr-4">
                            التاريخ
                          </TableHead>
                          <TableHead className="text-center">الفواتير</TableHead>
                          <TableHead className="text-right">
                            الإيرادات (د.ل / $)
                          </TableHead>
                          <TableHead className="text-right">رأس المال المباع (د.ل / $)</TableHead>
                          <TableHead className="text-right">
                            الربح الإجمالي (د.ل / $)
                          </TableHead>
                          <TableHead className="text-right">
                            المصروفات (د.ل / $)
                          </TableHead>
                          <TableHead className="text-right">
                            حركة (دخول)
                          </TableHead>
                          <TableHead className="text-right">
                            حركة (خروج)
                          </TableHead>
                          <TableHead className="text-right">
                            صافي الربح (د.ل / $)
                          </TableHead>
                          <TableHead className="pl-4 no-print"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.byDay.map((d: any) => {
                          const revUsd = d.revenueUsd ?? (data.usdRate > 0 ? d.revenue / data.usdRate : 0);
                          const costUsd = d.costUsd ?? (data.usdRate > 0 ? d.cost / data.usdRate : 0);
                          const gpUsd = d.grossProfitUsd ?? (data.usdRate > 0 ? d.grossProfit / data.usdRate : 0);
                          const expUsd = d.expensesUsd ?? (data.usdRate > 0 ? d.expenses / data.usdRate : 0);
                          const npUsd = d.netProfitUsd ?? (data.usdRate > 0 ? d.netProfit / data.usdRate : 0);

                          return (
                            <TableRow key={d.date} className="hover:bg-muted/35 text-sm transition-colors">
                              <TableCell className="font-medium pr-4 text-xs tabular-nums">
                                {new Date(d.date).toLocaleDateString("ar-LY")}
                              </TableCell>
                              <TableCell className="text-center tabular-nums font-bold">{d.invoiceCount}</TableCell>
                              <TableCell className="tabular-nums">
                                <div className="text-sky-600 dark:text-sky-400 font-bold">{fmt(d.revenue)}</div>
                                <div className="text-xs text-muted-foreground">{fmtUsd(revUsd)}</div>
                              </TableCell>
                              <TableCell className="tabular-nums">
                                <div className="text-amber-600 dark:text-amber-400 font-medium">{fmt(d.cost)}</div>
                                <div className="text-xs text-muted-foreground">{fmtUsd(costUsd)}</div>
                              </TableCell>
                              <TableCell className="tabular-nums">
                                <div className="text-emerald-600 dark:text-emerald-400 font-bold">{fmt(d.grossProfit)}</div>
                                <div className="text-xs text-muted-foreground">{fmtUsd(gpUsd)}</div>
                              </TableCell>
                              <TableCell className="tabular-nums">
                                <div className="text-rose-600 dark:text-rose-400 font-medium">{d.expenses > 0 ? fmt(d.expenses) : "—"}</div>
                                {d.expenses > 0 && <div className="text-xs text-muted-foreground">{fmtUsd(expUsd)}</div>}
                              </TableCell>
                              <TableCell className="text-emerald-600 dark:text-emerald-400 tabular-nums text-xs font-medium">
                                {d.transactionsIn > 0 ? fmt(d.transactionsIn) : "—"}
                              </TableCell>
                              <TableCell className="text-amber-600 dark:text-amber-400 tabular-nums text-xs font-medium">
                                {d.transactionsOut > 0 ? fmt(d.transactionsOut) : "—"}
                              </TableCell>
                              <TableCell className="tabular-nums">
                                <div
                                  className={`font-extrabold ${d.netProfit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
                                >
                                  {fmt(d.netProfit)}
                                </div>
                                <div className="text-xs text-muted-foreground">{fmtUsd(npUsd)}</div>
                              </TableCell>
                              <TableCell className="pl-4 no-print">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="gap-1.5 text-xs h-7 px-2.5 rounded-lg"
                                  onClick={() => setSelectedDate(d.date)}
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  الفواتير
                                </Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                        <TableRow className="bg-muted/60 font-bold border-t-2 border-border text-sm">
                          <TableCell className="pr-4">الإجمالي</TableCell>
                          <TableCell className="text-center tabular-nums font-bold">{data.invoiceCount}</TableCell>
                          <TableCell className="tabular-nums">
                            <div className="text-sky-700 dark:text-sky-300 font-extrabold">{fmt(data.totalRevenue)}</div>
                            <div className="text-xs text-muted-foreground font-bold">{fmtUsd(data.totalRevenueUsd || (data.usdRate > 0 ? data.totalRevenue / data.usdRate : 0))}</div>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            <div className="text-amber-700 dark:text-amber-300 font-extrabold">{fmt(data.totalCost)}</div>
                            <div className="text-xs text-muted-foreground font-bold">{fmtUsd(data.totalCostUsd || (data.usdRate > 0 ? data.totalCost / data.usdRate : 0))}</div>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            <div className="text-emerald-700 dark:text-emerald-300 font-extrabold">{fmt(data.grossProfit)}</div>
                            <div className="text-xs text-muted-foreground font-bold">{fmtUsd(data.grossProfitUsd || (data.usdRate > 0 ? data.grossProfit / data.usdRate : 0))}</div>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            <div className="text-rose-600 dark:text-rose-400 font-extrabold">{fmt(data.totalExpenses)}</div>
                            <div className="text-xs text-muted-foreground font-bold">{fmtUsd(data.totalExpensesUsd || (data.usdRate > 0 ? data.totalExpenses / data.usdRate : 0))}</div>
                          </TableCell>
                          <TableCell className="text-emerald-700 dark:text-emerald-400 font-bold tabular-nums text-xs">
                            {fmt(data.totalTransactionsIn || 0)}
                          </TableCell>
                          <TableCell className="text-amber-700 dark:text-amber-400 font-bold tabular-nums text-xs">
                            {fmt(data.totalTransactionsOut || 0)}
                          </TableCell>
                          <TableCell className="tabular-nums">
                            <div
                              className={`font-extrabold ${
                                data.netProfit >= 0
                                  ? "text-emerald-800 dark:text-emerald-300"
                                  : "text-rose-700 dark:text-rose-400"
                              }`}
                            >
                              {fmt(data.netProfit)}
                            </div>
                            <div className="text-xs text-muted-foreground font-bold">{fmtUsd(data.netProfitUsd || (data.usdRate > 0 ? data.netProfit / data.usdRate : 0))}</div>
                          </TableCell>
                          <TableCell className="no-print" />
                        </TableRow>
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              )}

              {data.topProducts?.length > 0 && (
                <Card className="rounded-2xl border-border shadow-xs">
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-base">
                        <Package className="h-5 w-5 text-primary" />
                        أعلى المنتجات مبيعاً وأرباحاً
                      </span>
                      <Badge variant="outline" className="tabular-nums text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30">
                        1 $ = {data.usdRate || 7.0} د.ل
                      </Badge>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40 text-xs">
                          <TableHead className="text-right">المنتج</TableHead>
                          <TableHead className="text-center">الكمية المباعة</TableHead>
                          <TableHead className="text-right">
                            الإيرادات (د.ل / $)
                          </TableHead>
                          <TableHead className="text-right">رأس المال المباع (د.ل / $)</TableHead>
                          <TableHead className="text-right">صافي الربح (د.ل / $)</TableHead>
                          <TableHead className="text-right">الهامش</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.topProducts.map((p: any, i: number) => {
                          const pRevUsd = p.revenueUsd ?? (data.usdRate > 0 ? p.revenue / data.usdRate : 0);
                          const pCostUsd = p.costUsd ?? (data.usdRate > 0 ? p.cost / data.usdRate : 0);
                          const pProfUsd = p.profitUsd ?? (data.usdRate > 0 ? p.profit / data.usdRate : 0);

                          return (
                            <TableRow key={p.name} className="hover:bg-muted/35 text-sm transition-colors">
                              <TableCell>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-bold tabular-nums text-muted-foreground w-5">
                                    {i + 1}
                                  </span>
                                  <span className="font-semibold text-foreground">{p.name}</span>
                                </div>
                              </TableCell>
                              <TableCell className="text-center font-bold tabular-nums">
                                {p.totalQty.toLocaleString("en-US")}
                              </TableCell>
                              <TableCell className="tabular-nums">
                                <div className="text-sky-600 dark:text-sky-400 font-bold">{fmt(p.revenue)}</div>
                                <div className="text-xs text-muted-foreground">{fmtUsd(pRevUsd)}</div>
                              </TableCell>
                              <TableCell className="tabular-nums">
                                <div className="text-amber-600 dark:text-amber-400 font-medium">{fmt(p.cost)}</div>
                                <div className="text-xs text-muted-foreground">{fmtUsd(pCostUsd)}</div>
                              </TableCell>
                              <TableCell className="tabular-nums">
                                <div className="font-bold text-emerald-600 dark:text-emerald-400">{fmt(p.profit)}</div>
                                <div className="text-xs text-muted-foreground">{fmtUsd(pProfUsd)}</div>
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant={
                                    p.revenue > 0 && p.profit / p.revenue >= 0.2
                                      ? "default"
                                      : "secondary"
                                  }
                                  className="tabular-nums text-xs"
                                >
                                  {p.revenue > 0
                                    ? `${((p.profit / p.revenue) * 100).toFixed(1)}%`
                                    : "—"}
                                </Badge>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>
              )}

              {data.byDay?.length === 0 && (
                <div className="text-center py-16 text-muted-foreground">
                  <BarChart3 className="h-12 w-12 mx-auto mb-3 opacity-20" />
                  <p>لا توجد بيانات في هذه الفترة</p>
                </div>
              )}
            </>
          )}
        </TabsContent>

        {/* ── Debts Tab ── */}
        <TabsContent value="debts" className="mt-0">
          <CustomerDebtsTab />
        </TabsContent>

        {/* ── Audit Log Tab ── */}
        <TabsContent value="audit" className="mt-0">
          <AuditLogTab />
        </TabsContent>
      </Tabs>

      <DayInvoicesDialog
        date={selectedDate ?? ""}
        open={!!selectedDate}
        onClose={() => setSelectedDate(null)}
      />

      {/* Dollar Exchange Rate Dialog */}
      <Dialog open={isUsdRateOpen} onOpenChange={setIsUsdRateOpen}>
        <DialogContent className="max-w-md no-print" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-900 dark:text-amber-300 font-bold text-base">
              <Coins className="h-5 w-5 text-amber-600" />
              <span>تعديل سعر صرف الدولار ($)</span>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            <div className="bg-amber-500/10 border border-amber-200 dark:border-amber-900/50 rounded-lg p-3 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <Info className="h-4 w-4 text-amber-600 shrink-0" />
                <span>تغيير سعر الدولار وتأثيره على المؤشرات والمخزون:</span>
              </p>
              <p className="text-muted-foreground">
                تعديل سعر الصرف هنا يقوم بتحديث مؤشرات الدولار اللحظية وتقييم المخزون فوراً مع الحفاظ على استقرار الفواتير السابقة.
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-foreground block">
                سعر صرف الدولار مقابل الدينار الليبي (د.ل):
              </label>
              <div className="relative">
                <Input
                  type="number"
                  step="0.01"
                  min="0.1"
                  value={newUsdRate}
                  onChange={(e) => setNewUsdRate(e.target.value)}
                  placeholder="7.00"
                  className="font-bold text-lg text-primary pl-14 text-center font-mono"
                  dir="ltr"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveUsdRate();
                    }
                  }}
                />
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-muted-foreground">
                  د.ل / $
                </span>
              </div>
            </div>

            {/* Live calculation preview */}
            {parseFloat(newUsdRate) > 0 && (
              <div className="bg-muted/50 rounded-lg p-2.5 border text-xs space-y-1 text-muted-foreground font-mono">
                <div className="flex justify-between">
                  <span>منتج بقيمة 10 $ سيعادل:</span>
                  <span className="font-bold text-foreground">{(10 * parseFloat(newUsdRate)).toFixed(2)} د.ل</span>
                </div>
                <div className="flex justify-between">
                  <span>منتج بقيمة 100 $ سيعادل:</span>
                  <span className="font-bold text-foreground">{(100 * parseFloat(newUsdRate)).toFixed(2)} د.ل</span>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 bg-muted/40 p-2.5 rounded-lg border text-xs">
              <input
                type="checkbox"
                id="sync-products-reports"
                checked={syncProductsOnRateChange}
                onChange={(e) => setSyncProductsOnRateChange(e.target.checked)}
                className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
              />
              <label htmlFor="sync-products-reports" className="cursor-pointer select-none font-medium text-foreground">
                تحديث أسعار بيع وتكلفة المنتجات المرتبطة بالدولار في المخزون فوراً
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <Button
                variant="outline"
                onClick={() => setIsUsdRateOpen(false)}
                disabled={isSavingRate}
              >
                إلغاء
              </Button>
              <Button
                onClick={handleSaveUsdRate}
                disabled={isSavingRate}
                className="gap-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold"
              >
                {isSavingRate ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
                حفظ وتحديث الأسعار
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
