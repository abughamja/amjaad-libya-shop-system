import React, { useState } from "react";
import { Link, useLocation } from "wouter";
import {
  useGetDashboardStats,
  useGetRecentInvoices,
  useGetTopProducts,
  getGetDashboardStatsQueryKey,
  getGetRecentInvoicesQueryKey,
  getGetTopProductsQueryKey,
  getListProductsQueryKey,
} from "@workspace/api-client-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Package,
  ShoppingCart,
  ShoppingBag,
  Users,
  Wallet,
  AlertTriangle,
  ArrowLeft,
  Landmark,
  DollarSign,
  Loader2,
  ClipboardList,
  ArrowLeftRight,
  Warehouse,
} from "lucide-react";
import {
  classifyLowStockAlert,
  triggerQuickTransferNavigation,
} from "@/lib/warehouses";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { useHasPermission, useIsAdmin } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { DailySummaryCard } from "@/components/daily-summary-card";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  Tooltip,
} from "recharts";

async function apiFetch<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw data;
  return data as T;
}

export default function Dashboard() {
  const [, setLocation] = useLocation();
  const isAdmin = useIsAdmin();
  const canSell = useHasPermission("sales");
  const canInventory = useHasPermission("inventory");
  const canCustomers = useHasPermission("customers");
  const canPurchases = useHasPermission("purchases");
  const canFinance = useHasPermission("finance");
  const canRequisitions = useHasPermission("requisitions");
  const canChangeRate = useHasPermission([
    "settings",
    "can_change_dollar_rate",
    "can_change_price",
  ]);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [rateDialogOpen, setRateDialogOpen] = useState(false);
  const [rateInput, setRateInput] = useState("");

  const { data: stats, isLoading: statsLoading } = useGetDashboardStats({
    query: { queryKey: getGetDashboardStatsQueryKey() },
  });
  const { data: recentInvoices, isLoading: invoicesLoading } =
    useGetRecentInvoices({
      query: { queryKey: getGetRecentInvoicesQueryKey() },
    });
  const { data: topProducts, isLoading: productsLoading } = useGetTopProducts({
    query: { queryKey: getGetTopProductsQueryKey() },
  });
  const { data: lowStockItems } = useQuery<any[]>({
    queryKey: ["dashboard-low-stock"],
    queryFn: () => apiFetch("/api/dashboard/low-stock"),
    staleTime: 1000 * 60 * 2,
  });
  const { data: vaults } = useQuery<any[]>({
    queryKey: ["dashboard-vaults"],
    queryFn: () => apiFetch("/api/finance/vaults"),
    enabled: isAdmin,
    staleTime: 1000 * 60 * 2,
  });
  const { data: dailySummaries } = useQuery<any[]>({
    queryKey: ["dashboard-daily-summaries"],
    queryFn: () => apiFetch("/api/finance/daily-summaries"),
    enabled: isAdmin,
    staleTime: 1000 * 60 * 5,
  });
  const { data: shopSettings } = useQuery<{ usd_exchange_rate?: number }>({
    queryKey: ["dashboard-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 1000 * 30,
  });

  const currentUsdRate = Number(shopSettings?.usd_exchange_rate || 7.0);

  const updateRateMutation = useMutation({
    mutationFn: (newRate: number) =>
      apiFetch<{
        success: boolean;
        usd_exchange_rate: number;
        updatedCount: number;
        message: string;
      }>("/api/settings/exchange-rate", {
        method: "POST",
        body: JSON.stringify({
          rate: newRate,
          usd_exchange_rate: newRate,
          syncProducts: true,
        }),
      }),
    onSuccess: (res) => {
      setRateDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["dashboard-settings"] });
      void queryClient.invalidateQueries({ queryKey: getListProductsQueryKey() });
      void queryClient.invalidateQueries({ refetchType: "active" });
      toast({
        title: "تم تحديث سعر الدولار",
        description: res.message,
      });
    },
    onError: (err: any) => {
      toast({
        title: "تعذر تحديث سعر الصرف",
        description: err?.error || "تحقق من القيمة المدخلة والصلاحية",
        variant: "destructive",
      });
    },
  });

  const openRateDialog = () => {
    setRateInput(String(currentUsdRate));
    setRateDialogOpen(true);
  };

  const fmt = (amount: number) => `${Number(amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل`;

  if (statsLoading || invoicesLoading || productsLoading) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        جاري التحميل...
      </div>
    );
  }

  const chartData =
    dailySummaries && dailySummaries.length > 0
      ? [...dailySummaries]
          .slice(0, 14)
          .reverse()
          .map((d) => ({
            label: String(d.date).slice(5),
            sales: Number(d.total_sales_lyd || 0),
            expenses: Number(d.expenses_lyd || 0),
          }))
      : (recentInvoices || [])
          .slice(0, 8)
          .reverse()
          .map((inv) => ({
            label: `#${inv.id}`,
            sales: Number(inv.totalLyd || 0),
            expenses: 0,
          }));

  const topMaxVal = Math.max(
    1,
    ...(topProducts || []).map((p) => Number(isAdmin ? p.revenue : p.totalSold) || 0),
  );

  const classifiedLowStock = (lowStockItems || []).map((item) => ({
    item,
    alert: classifyLowStockAlert(item),
  }));
  const transferNeededItems = classifiedLowStock.filter((x) => x.alert.needsShopTransfer);
  const supplierReorderItems = classifiedLowStock.filter((x) => !x.alert.needsShopTransfer && x.alert.needsSupplierReorder);

  const quickActions = [
    {
      key: "pos",
      title: "فاتورة بيع جديدة",
      subtitle: "كاشير سريع بالباركود أو الميزان",
      icon: ShoppingCart,
      iconBg: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      cardAccent: "hover:border-emerald-500/60 hover:bg-emerald-500/[0.04]",
      visible: canSell,
      href: "#/sales",
    },
    {
      key: "inventory",
      title: "المنتجات والمخزون",
      subtitle: "الأصناف، الباركود، وتجزئة العلب",
      icon: Package,
      iconBg: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
      cardAccent: "hover:border-sky-500/60 hover:bg-sky-500/[0.04]",
      visible: canInventory,
      href: "#/inventory",
    },
    {
      key: "customers",
      title: "العملاء والذمم",
      subtitle: "سداد الديون وكشوفات الحساب",
      icon: Users,
      iconBg: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
      cardAccent: "hover:border-indigo-500/60 hover:bg-indigo-500/[0.04]",
      visible: canCustomers,
      href: "#/customers",
    },
    {
      key: "purchases",
      title: "فواتير المشتريات",
      subtitle: "توريد البضاعة وحساب الموردين",
      icon: ShoppingBag,
      iconBg: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
      cardAccent: "hover:border-violet-500/60 hover:bg-violet-500/[0.04]",
      visible: canPurchases,
      href: "#/purchases",
    },
    {
      key: "finance",
      title: "المالية والخزائن",
      subtitle: "المصاريف اليومية والتحويلات",
      icon: Wallet,
      iconBg: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
      cardAccent: "hover:border-rose-500/60 hover:bg-rose-500/[0.04]",
      visible: canFinance,
      href: "#/finance",
    },
    {
      key: "usd_rate",
      title: "سعر صرف الدولار",
      subtitle: `السعر الحالي: 1$ = ${currentUsdRate.toFixed(2)} د.ل`,
      icon: DollarSign,
      iconBg: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
      cardAccent: "hover:border-amber-500/60 hover:bg-amber-500/[0.04]",
      visible: canChangeRate,
      onClick: openRateDialog,
    },
  ].filter((a) => a.visible);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight">
            نظرة عامة — لوحة التحكم
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            وصول سريع للمهام اليومية ومراقبة المبيعات والمخزون لحظياً
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div
            className="px-3 py-1.5 rounded-lg border bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-bold tabular-nums"
            dir="ltr"
          >
            1$ = {currentUsdRate.toFixed(2)} LYD
          </div>
          {canSell && (
            <Link href="#/sales">
              <Button size="sm" className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer">
                <ShoppingCart className="h-4 w-4" />
                فتح شاشة الكاشير
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* Quick Actions Grid */}
      {quickActions.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          {quickActions.map((action) => {
            const Icon = action.icon;
            const inner = (
              <Card
                className={`h-full shadow-xs border transition-all duration-150 group-hover:-translate-y-0.5 ${action.cardAccent}`}
              >
                <CardContent className="p-3.5 flex items-start gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${action.iconBg}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-extrabold text-foreground leading-snug truncate">
                      {action.title}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug line-clamp-2">
                      {action.subtitle}
                    </p>
                  </div>
                </CardContent>
              </Card>
            );

            return action.href ? (
              <Link key={action.key} href={action.href} className="block group focus:outline-none">
                {inner}
              </Link>
            ) : (
              <button
                key={action.key}
                type="button"
                onClick={action.onClick}
                className="block w-full text-right group focus:outline-none cursor-pointer"
              >
                {inner}
              </button>
            );
          })}
        </div>
      )}

      {/* Asymmetric Editorial Bento Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {isAdmin ? (
          <Card className="lg:col-span-8 shadow-xs flex flex-col justify-between overflow-hidden">
            <CardHeader className="pb-2 flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle className="text-sm font-semibold text-muted-foreground">
                  إجمالي المبيعات والأداء النقدي
                </CardTitle>
                <div className="text-3xl font-extrabold text-foreground tabular-nums mt-1">
                  {fmt(stats?.totalSalesLyd || 0)}
                </div>
              </div>
              <div className="text-left">
                <span className="text-xs text-muted-foreground block">الصافي (نقدي)</span>
                <span className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {fmt(stats?.netCashLyd || 0)}
                </span>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {chartData.length > 1 && (
                <div className="h-44 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 6, right: 8, left: 8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="amjaadSalesGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0F2942" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#0F2942" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="amjaadExpGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#E11D48" stopOpacity={0.18} />
                          <stop offset="95%" stopColor="#E11D48" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="#94a3b8" />
                      <Tooltip
                        formatter={(val: any) => [`${Number(val || 0).toLocaleString("en-US")} د.ل`]}
                      />
                      <Area
                        type="monotone"
                        dataKey="sales"
                        name="المبيعات"
                        stroke="#059669"
                        strokeWidth={2.5}
                        fill="url(#amjaadSalesGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="expenses"
                        name="المصروفات"
                        stroke="#E11D48"
                        strokeWidth={2}
                        fill="url(#amjaadExpGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t">
                <div>
                  <span className="text-xs text-muted-foreground block">المشتريات</span>
                  <span className="text-base font-bold tabular-nums text-foreground">
                    {fmt((stats as any)?.totalPurchasesLyd || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">المصروفات</span>
                  <span className="text-base font-bold tabular-nums text-rose-600 dark:text-rose-400">
                    {fmt(stats?.totalExpensesLyd || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">إجمالي العملاء</span>
                  <span className="text-base font-bold tabular-nums text-foreground">
                    {stats?.totalCustomers || 0}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground block">إجمالي الأصناف</span>
                  <span className="text-base font-bold tabular-nums text-foreground">
                    {stats?.productsCount || 0}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Card className="shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  العملاء المسجلون
                </CardTitle>
                <Users className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-extrabold tabular-nums text-foreground">
                  {stats?.totalCustomers || 0}
                </div>
              </CardContent>
            </Card>
            <Card className="shadow-xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  نواقص المخزون
                </CardTitle>
                <AlertTriangle className={stats?.lowStockCount ? "h-4 w-4 text-amber-500" : "h-4 w-4 text-muted-foreground"} />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-extrabold tabular-nums text-foreground">
                  {stats?.lowStockCount || 0}
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Left Column: Vaults Balances & Low Stock Replenish Alert */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          {isAdmin && vaults && vaults.length > 0 && (
            <Card className="shadow-xs flex-1">
              <CardHeader className="pb-2.5 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Landmark className="h-4 w-4 text-primary" />
                  أرصدة الخزائن والحسابات
                </CardTitle>
                <Link href="#/finance" className="text-xs text-primary hover:underline font-medium">
                  التفاصيل
                </Link>
              </CardHeader>
              <CardContent className="space-y-2">
                {vaults.slice(0, 5).map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between py-1.5 border-b last:border-b-0 border-border/60 text-sm"
                  >
                    <span className="text-muted-foreground truncate ml-2">{v.name}</span>
                    <span className="font-bold tabular-nums shrink-0 text-foreground" dir="ltr">
                      {v.currency === "USD"
                        ? `$${Number(v.balance || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`
                        : `${Number(v.balance || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل`}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <Card
            className={
              stats?.lowStockCount || classifiedLowStock.length > 0
                ? "border-amber-300/80 bg-amber-50/70 dark:bg-amber-950/25 dark:border-amber-800/70 shadow-xs"
                : "shadow-xs"
            }
          >
            <CardContent className="p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-sm font-bold text-amber-900 dark:text-amber-300">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>نواقص المخزون: {Math.max(Number(stats?.lowStockCount || 0), classifiedLowStock.length)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {classifiedLowStock.length > 0
                      ? `${transferNeededItems.length} للتحويل للمحل • ${supplierReorderItems.length} للشراء من المورد`
                      : stats?.lowStockCount
                        ? "توجد أصناف بلغت الحد الأدنى للطلب"
                        : "جميع أرصدة الأصناف في المستوى الآمن"}
                  </p>
                </div>
                {canRequisitions && (
                  <Link href="#/requisitions">
                    <Button size="sm" variant="outline" className="text-xs gap-1 shrink-0 cursor-pointer">
                      التموين
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                )}
              </div>
              {transferNeededItems.length > 0 && canInventory && (
                <Link href="#/warehouses" className="block">
                  <Button
                    size="sm"
                    className="w-full h-8 text-xs gap-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    تحويل سريع من المخزن الخارجي ({transferNeededItems.length})
                  </Button>
                </Link>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <DailySummaryCard />

      {/* Low Stock Alert Table */}
      {classifiedLowStock.length > 0 && (
        <Card className="border-amber-300/70 bg-card dark:border-amber-800/70 shadow-xs">
          <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <CardTitle className="text-base flex items-center gap-2 text-amber-800 dark:text-amber-400">
                <AlertTriangle className="h-5 w-5" />
                تنبيهات المخزون وإعادة التموين ({classifiedLowStock.length})
              </CardTitle>
              {transferNeededItems.length > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                  تحويل للمحل: {transferNeededItems.length}
                </span>
              )}
              {supplierReorderItems.length > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                  شراء من المورد: {supplierReorderItems.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {canInventory && transferNeededItems.length > 0 && (
                <Link href="#/warehouses">
                  <Button size="sm" variant="outline" className="h-8 text-xs gap-1.5 cursor-pointer border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500/10">
                    <Warehouse className="h-3.5 w-3.5" />
                    المخازن والتحويلات
                  </Button>
                </Link>
              )}
              {canRequisitions && (
                <Link href="#/requisitions">
                  <Button size="sm" variant="outline" className="h-8 text-xs gap-1.5 cursor-pointer border-border bg-background hover:bg-muted">
                    <ClipboardList className="h-3.5 w-3.5" />
                    إنشاء طلب شراء
                  </Button>
                </Link>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 border-b border-border">
                    <TableHead className="text-right font-bold text-xs text-muted-foreground">المنتج</TableHead>
                    <TableHead className="text-center font-bold text-xs text-muted-foreground">المحل</TableHead>
                    <TableHead className="text-center font-bold text-xs text-muted-foreground">خارجي</TableHead>
                    <TableHead className="text-center font-bold text-xs text-muted-foreground">الحد الأدنى</TableHead>
                    <TableHead className="text-right font-bold text-xs text-muted-foreground">التوصية والحالة</TableHead>
                    <TableHead className="text-center font-bold text-xs text-muted-foreground">إجراء</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {classifiedLowStock.map(({ item, alert }) => (
                    <TableRow key={item.id} className="hover:bg-muted/35 border-b border-border/60">
                      <TableCell>
                        <div className="font-semibold text-foreground">{item.name}</div>
                        <div className="text-muted-foreground text-xs">{item.category}</div>
                      </TableCell>
                      <TableCell className="text-center">
                        <span
                          className={`font-bold text-sm tabular-nums ${
                            alert.shopStock <= 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-amber-700 dark:text-amber-300"
                          }`}
                        >
                          {alert.shopStock.toLocaleString("en-US")}
                        </span>
                      </TableCell>
                      <TableCell className="text-center">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold tabular-nums ${
                            alert.externalStock > 0
                              ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30"
                              : "text-muted-foreground"
                          }`}
                        >
                          {alert.externalStock.toLocaleString("en-US")}
                        </span>
                      </TableCell>
                      <TableCell className="text-center text-muted-foreground tabular-nums">
                        {alert.minStock.toLocaleString("en-US")}
                      </TableCell>
                      <TableCell>
                        {alert.needsShopTransfer ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                            {alert.label}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                            {alert.label}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        {alert.needsShopTransfer && canInventory ? (
                          <Button
                            size="sm"
                            className="h-7 text-xs font-bold gap-1 bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer"
                            onClick={() =>
                              triggerQuickTransferNavigation(setLocation, {
                                productId: item.id,
                              })
                            }
                          >
                            <ArrowLeftRight className="h-3 w-3" />
                            تحويل سريع
                          </Button>
                        ) : canRequisitions ? (
                          <Link href="#/requisitions">
                            <Button size="sm" variant="outline" className="h-7 text-xs gap-1 cursor-pointer">
                              <ClipboardList className="h-3 w-3" />
                              طلب شراء
                            </Button>
                          </Link>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Bottom Split: Recent Invoices & Top Products with visual progress bars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-base font-bold">أحدث الفواتير</CardTitle>
            <Link href="#/sales" className="text-xs text-primary hover:underline font-medium">
              كل الفواتير
            </Link>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>رقم</TableHead>
                  <TableHead>العميل</TableHead>
                  {isAdmin && <TableHead>القيمة</TableHead>}
                  <TableHead>الحالة</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentInvoices?.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell className="font-bold tabular-nums">#{invoice.id}</TableCell>
                    <TableCell>{invoice.customerName}</TableCell>
                    {isAdmin && (
                      <TableCell className="font-semibold tabular-nums">
                        {fmt(invoice.totalLyd)}
                      </TableCell>
                    )}
                    <TableCell>
                      <Badge
                        variant={invoice.status === "PAID" ? "default" : "secondary"}
                        className={
                          invoice.status === "PAID"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 border-0"
                            : invoice.status === "PARTIAL"
                              ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-0"
                              : "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-0"
                        }
                      >
                        {invoice.status === "PAID"
                          ? "مدفوعة"
                          : invoice.status === "PARTIAL"
                            ? "جزئي"
                            : "آجلة"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
                {!recentInvoices?.length && (
                  <TableRow>
                    <TableCell colSpan={isAdmin ? 4 : 3} className="text-center text-muted-foreground py-8">
                      لا توجد فواتير حديثة
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5 shadow-xs">
          <CardHeader className="pb-3">
            <CardTitle className="text-base font-bold">المنتجات الأكثر مبيعاً وحركة</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3.5">
            {topProducts?.map((product) => {
              const metric = Number(isAdmin ? product.revenue : product.totalSold) || 0;
              const pct = Math.min(100, Math.round((metric / topMaxVal) * 100));
              return (
                <div key={product.id} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="font-semibold truncate text-foreground">{product.name}</span>
                    <span className="font-bold tabular-nums shrink-0 text-primary dark:text-emerald-400">
                      {isAdmin ? fmt(product.revenue) : `${product.totalSold} قطعة`}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-[width] duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    الكمية المباعة: {product.totalSold}
                  </div>
                </div>
              );
            })}
            {!topProducts?.length && (
              <div className="text-center text-muted-foreground py-8 text-sm">
                لا توجد بيانات مبيعات بعد
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog
        open={rateDialogOpen}
        onOpenChange={(open) => {
          if (!updateRateMutation.isPending) setRateDialogOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-extrabold">
              <DollarSign className="h-5 w-5 text-amber-600" />
              تغيير سعر صرف الدولار
            </DialogTitle>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number(rateInput.replace(",", "."));
              if (!parsed || parsed <= 0 || Number.isNaN(parsed)) return;
              updateRateMutation.mutate(parsed);
            }}
          >
            <p className="text-xs text-muted-foreground leading-relaxed">
              سيتم تحديث السعر وإعادة تسعير كافة الأصناف المرتبطة بالدولار تلقائياً ومزامنته مع تطبيق الهاتف فوراً.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="dashboard-usd-rate">سعر 1 دولار بالدينار الليبي (د.ل)</Label>
              <Input
                id="dashboard-usd-rate"
                type="number"
                step="any"
                min="0.01"
                value={rateInput}
                onChange={(e) => setRateInput(e.target.value)}
                dir="ltr"
                className="font-bold text-base tabular-nums"
                autoFocus
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRateDialogOpen(false)}
                disabled={updateRateMutation.isPending}
              >
                إلغاء
              </Button>
              <Button
                type="submit"
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
                disabled={
                  updateRateMutation.isPending ||
                  !(Number(rateInput.replace(",", ".")) > 0)
                }
              >
                {updateRateMutation.isPending && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                حفظ ومزامنة الأسعار
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
