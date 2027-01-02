import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  LockKeyhole,
  Trash2,
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Banknote,
  Receipt,
  CreditCard,
  Building2,
  FileCheck,
  Coins,
  Info,
  Loader2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useToast } from "@/hooks/use-toast";
import {
  getListExpensesQueryKey,
  getListProductsQueryKey,
  getListTransactionsQueryKey,
} from "@workspace/api-client-react";
import { EditOnly, useCanChangeRate } from "@/lib/auth";

async function apiFetch<T = unknown>(
  path: string,
  opts?: RequestInit,
): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw data;
  return data as T;
}

const fmt = (n?: number) => `${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} د.ل`;
const fmtUsd = (n?: number) => `$ ${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const paymentLabel = (m: string) =>
  ({
    CASH: "نقدي",
    BANK_TRANSFER: "حوالة مصرفية",
    BANK_CARD: "بطاقة مصرفية",
    CERTIFIED_CHECK: "صك مصدق",
  })[m] ?? m;

interface Preview {
  date: string;
  usdRate?: number;
  invoiceCount: number;
  totalSales: number;
  totalSalesUsd?: number;
  totalPaid: number;
  totalPaidUsd?: number;
  cashSales: number;
  cashSalesUsd?: number;
  bankTransfer: number;
  bankTransferUsd?: number;
  bankCard: number;
  bankCardUsd?: number;
  certifiedCheck: number;
  certifiedCheckUsd?: number;
  totalExpenses: number;
  totalExpensesUsd?: number;
  totalTransactionsIn: number;
  totalTransactionsInUsd?: number;
  totalTransactionsOut: number;
  totalTransactionsOutUsd?: number;
  netCash: number;
  netCashUsd?: number;
  /** Paid out of another vault that day, so not expected in the drawer */
  paidFromOtherVaultsLyd?: number;
  totalCustomerPayments?: number;
  totalCustomerPaymentsUsd?: number;
  salesByMethod: { method: string; count: number; totalLyd: number; totalUsd?: number }[];
  expenses: { description: string; amountLyd: number; amountUsd?: number; category: string }[];
  transactions: {
    id: number;
    type: string;
    amount: number;
    currency?: string;
    exchangeRate?: number;
    amountLyd?: number;
    amountUsd?: number;
    description: string;
    createdAt?: string;
  }[];
}

interface Closure {
  id: number;
  totalSales: number;
  totalExpenses: number;
  netCash: number;
  actualCash: number;
  difference: number;
  notes: string;
  closedAt: string;
}

export default function Register() {
  const canChangeRate = useCanChangeRate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const today = new Date().toLocaleDateString("en-CA");
  const [previewDate, setPreviewDate] = useState(today);
  const [queryDate, setQueryDate] = useState(today);
  const [actualCash, setActualCash] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [deleteClosureId, setDeleteClosureId] = useState<number | null>(null);

  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 1000 * 60 * 10,
  });

  const {
    data: preview,
    isLoading: previewLoading,
    refetch: refetchPreview,
  } = useQuery<Preview>({
    queryKey: ["register-preview", queryDate],
    queryFn: () => apiFetch(`/api/register/preview?date=${queryDate}`),
    staleTime: 0,
  });

  const { data: closures, isLoading: closuresLoading } = useQuery<Closure[]>({
    queryKey: ["register-closures"],
    queryFn: () => apiFetch("/api/register/closures"),
    staleTime: 0,
  });

  const usdRate = Number(preview?.usdRate || (companySettings as any)?.usd_exchange_rate || 7.0);

  // USD exchange rate dialog state
  const [isUsdRateOpen, setIsUsdRateOpen] = useState(false);
  const [newUsdRate, setNewUsdRate] = useState(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
  const [syncProductsOnRateChange, setSyncProductsOnRateChange] = useState(true);
  const [isSavingRate, setIsSavingRate] = useState(false);

  React.useEffect(() => {
    if (companySettings && (companySettings as any).usd_exchange_rate) {
      setNewUsdRate(String((companySettings as any).usd_exchange_rate));
    }
  }, [companySettings]);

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

      // Instant optimistic/direct cache update for immediate UI reactivity
      queryClient.setQueryData(["company-settings"], (old: any) => ({
        ...old,
        usd_exchange_rate: rateVal,
      }));

      // Invalidate queries so all indicators and calculations update immediately
      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
      queryClient.invalidateQueries({ queryKey: ["register-preview"] });
      queryClient.invalidateQueries({ queryKey: ["register-closures"] });
      queryClient.invalidateQueries({ queryKey: ["finance-summary"] });
      queryClient.invalidateQueries({ queryKey: ["daily-report"] });
      queryClient.invalidateQueries({ queryKey: ["reports-summary"] });
      queryClient.invalidateQueries({ queryKey: ["reports-daily"] });
      queryClient.invalidateQueries({ queryKey: ["reports-profit"] });
      queryClient.invalidateQueries({ queryKey: ["reports-monthly"] });
      queryClient.invalidateQueries({ queryKey: ["reports-yearly"] });
      queryClient.invalidateQueries({ queryKey: ["reports-customer-debts"] });
      queryClient.invalidateQueries({ queryKey: ["reports-inventory-analysis"] });
      queryClient.invalidateQueries({ queryKey: ["inventory-valuation"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: getListProductsQueryKey() });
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

  const actualCashNum = parseFloat(actualCash) || 0;
  const actualCashUsd = usdRate > 0 ? actualCashNum / usdRate : 0;
  const difference = preview ? actualCashNum - preview.netCash : 0;
  const differenceUsd = usdRate > 0 ? difference / usdRate : 0;

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["register-closures"] });
    queryClient.invalidateQueries({ queryKey: ["register-preview"] });
    queryClient.invalidateQueries({ queryKey: ["finance-summary"] });
    queryClient.invalidateQueries({ queryKey: ["daily-report"] });
    // Keys used by the finance page's expense / cash-movement lists (generated client).
    queryClient.invalidateQueries({ queryKey: getListExpensesQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListTransactionsQueryKey() });
  };

  async function handleClose() {
    if (!actualCash || isNaN(actualCashNum)) {
      toast({
        title: "خطأ",
        description: "أدخل المبلغ الفعلي",
        variant: "destructive",
      });
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch("/api/register/closures", {
        method: "POST",
        body: JSON.stringify({
          date: queryDate,
          actualCash: actualCashNum,
          notes: notes || undefined,
        }),
      });
      toast({ title: "تمت التسوية", description: "تم إغلاق الكاشير بنجاح" });
      invalidateAll();
      setActualCash("");
      setNotes("");
    } catch (e: any) {
      toast({
        title: "خطأ",
        description: e?.error ?? "حدث خطأ",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDelete() {
    if (!deleteClosureId) return;
    setDeleting(deleteClosureId);
    try {
      await apiFetch(`/api/register/closures/${deleteClosureId}`, { method: "DELETE" });
      toast({ title: "تم الحذف" });
      invalidateAll();
    } catch {
      toast({ title: "خطأ في الحذف", variant: "destructive" });
    } finally {
      setDeleting(null);
      setDeleteClosureId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-2 border-b">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-primary/10 text-primary">
            <LockKeyhole className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-foreground">تسوية وإغلاق الكاشير</h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              مطابقة النقدية والمقبوضات اليومية بالدينار الليبي والدولار الأمريكي
            </p>
          </div>
        </div>

        {/* Live USD Exchange Rate Button */}
        <button
          type="button"
          onClick={() => {
            if (!canChangeRate) return;
            setNewUsdRate(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
            setIsUsdRateOpen(true);
          }}
          className="flex items-center gap-2 bg-gradient-to-r from-amber-500/15 via-amber-500/10 to-amber-500/5 hover:bg-amber-500/20 border border-amber-300 dark:border-amber-700/60 rounded-xl px-3.5 py-1.5 shadow-sm hover:shadow transition-all cursor-pointer group active:scale-95"
          title="انقر لتعديل سعر صرف الدولار وتحديث مؤشرات الكاشير"
        >
          <Coins className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 group-hover:scale-110 transition-transform" />
          <span className="text-xs text-muted-foreground font-medium">سعر الصرف المعتمد:</span>
          <span className="font-mono font-black text-amber-800 dark:text-amber-300 text-sm bg-amber-100 dark:bg-amber-950 px-2 py-0.5 rounded border border-amber-300">
            1 $ = {usdRate} د.ل
          </span>
          <span className="text-[10px] bg-amber-200/80 dark:bg-amber-900/80 text-amber-900 dark:text-amber-200 px-1.5 py-0.5 rounded font-bold">
            تعديل
          </span>
        </button>
      </div>

      {/* Date selector + refresh */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold text-foreground">
            تاريخ تسوية الكاشير
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-center gap-3">
            <Input
              type="date"
              value={previewDate}
              onChange={(e) => {
                setPreviewDate(e.target.value);
                setQueryDate(e.target.value);
              }}
              className="w-48 text-foreground font-medium"
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setQueryDate(previewDate);
                refetchPreview();
              }}
              className="gap-2"
            >
              <RefreshCw className="h-4 w-4" />
              تحديث البيانات
            </Button>
            <span className="text-xs text-muted-foreground">
              عرض الحركة المالية ليوم:{" "}
              <strong>
                {new Date(queryDate).toLocaleDateString("ar-LY", {
                  weekday: "long",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })}
              </strong>
            </span>
          </div>
        </CardContent>
      </Card>

      {previewLoading ? (
        <div className="text-center text-muted-foreground py-16">
          جاري تحميل بيانات الكاشير...
        </div>
      ) : preview ? (
        <>
          {/* Summary cards with dual currency */}
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
            <Card className="border-r-4 border-r-primary shadow-sm">
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <Receipt className="h-3.5 w-3.5 text-primary" />
                    إجمالي المبيعات
                  </span>
                  <span className="text-[10px] text-muted-foreground font-mono">{preview.invoiceCount} فاتورة</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-black text-foreground font-mono">
                  {fmt(preview.totalSales)}
                </div>
                <div className="text-xs font-mono text-muted-foreground mt-0.5">
                  {fmtUsd(preview.totalSalesUsd != null ? preview.totalSalesUsd : (usdRate > 0 ? preview.totalSales / usdRate : 0))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-emerald-500 shadow-sm">
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center gap-1">
                  <Banknote className="h-3.5 w-3.5 text-emerald-600" />
                  نقدي (Cash)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 font-mono">
                  {fmt(preview.cashSales)}
                </div>
                <div className="text-xs font-mono text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {fmtUsd(preview.cashSalesUsd != null ? preview.cashSalesUsd : (usdRate > 0 ? preview.cashSales / usdRate : 0))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-blue-500 shadow-sm">
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center gap-1">
                  <CreditCard className="h-3.5 w-3.5 text-blue-600" />
                  بطاقة مصرفية
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-black text-blue-600 dark:text-blue-400 font-mono">
                  {fmt(preview.bankCard || 0)}
                </div>
                <div className="text-xs font-mono text-blue-700 dark:text-blue-300 mt-0.5">
                  {fmtUsd(preview.bankCardUsd != null ? preview.bankCardUsd : (usdRate > 0 ? (preview.bankCard || 0) / usdRate : 0))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-purple-500 shadow-sm">
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center gap-1">
                  <Building2 className="h-3.5 w-3.5 text-purple-600" />
                  حوالة مصرفية
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-black text-purple-600 dark:text-purple-400 font-mono">
                  {fmt(preview.bankTransfer || 0)}
                </div>
                <div className="text-xs font-mono text-purple-700 dark:text-purple-300 mt-0.5">
                  {fmtUsd(preview.bankTransferUsd != null ? preview.bankTransferUsd : (usdRate > 0 ? (preview.bankTransfer || 0) / usdRate : 0))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-amber-500 shadow-sm">
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center gap-1">
                  <FileCheck className="h-3.5 w-3.5 text-amber-600" />
                  صك مصدق
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-black text-amber-600 dark:text-amber-400 font-mono">
                  {fmt(preview.certifiedCheck || 0)}
                </div>
                <div className="text-xs font-mono text-amber-700 dark:text-amber-300 mt-0.5">
                  {fmtUsd(preview.certifiedCheckUsd != null ? preview.certifiedCheckUsd : (usdRate > 0 ? (preview.certifiedCheck || 0) / usdRate : 0))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-destructive shadow-sm">
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center gap-1">
                  <TrendingDown className="h-3.5 w-3.5 text-destructive" />
                  المصروفات اليومية
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-black text-destructive font-mono">
                  {fmt(preview.totalExpenses)}
                </div>
                <div className="text-xs font-mono text-red-700 dark:text-red-400 mt-0.5">
                  {fmtUsd(preview.totalExpensesUsd || (usdRate > 0 ? preview.totalExpenses / usdRate : 0))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-emerald-500 shadow-sm">
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center gap-1">
                  <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
                  حركة الخزينة (دخول)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 font-mono">
                  {fmt(preview.totalTransactionsIn || 0)}
                </div>
                <div className="text-xs font-mono text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {fmtUsd(preview.totalTransactionsInUsd || (usdRate > 0 ? (preview.totalTransactionsIn || 0) / usdRate : 0))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-orange-500 shadow-sm">
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center gap-1">
                  <TrendingDown className="h-3.5 w-3.5 text-orange-600" />
                  حركة الخزينة (خروج)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-lg font-black text-orange-600 dark:text-orange-400 font-mono">
                  {fmt(preview.totalTransactionsOut || 0)}
                </div>
                <div className="text-xs font-mono text-orange-700 dark:text-orange-300 mt-0.5">
                  {fmtUsd(preview.totalTransactionsOutUsd || (usdRate > 0 ? (preview.totalTransactionsOut || 0) / usdRate : 0))}
                </div>
              </CardContent>
            </Card>

            <Card
              className={`border-r-4 ${preview.netCash >= 0 ? "border-r-green-500" : "border-r-destructive"} shadow-sm col-span-2`}
            >
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs text-muted-foreground flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <TrendingUp className="h-3.5 w-3.5 text-green-600" />
                    صافي النقدية المتوقع في الكاشير
                  </span>
                  <span className="text-[10px] text-muted-foreground">نقدي − مصروفات + حركات</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div
                  className={`text-2xl font-black font-mono ${preview.netCash >= 0 ? "text-green-600 dark:text-green-400" : "text-destructive"}`}
                >
                  {fmt(preview.netCash)}
                </div>
                <div className="text-xs font-mono font-bold text-muted-foreground mt-0.5">
                  {fmtUsd(preview.netCashUsd || (usdRate > 0 ? preview.netCash / usdRate : 0))}
                </div>
                {Number(preview.paidFromOtherVaultsLyd) > 0 && (
                  <div className="text-xs text-muted-foreground mt-1.5">
                    لا يشمل {fmt(preview.paidFromOtherVaultsLyd)} دُفعت اليوم من خزينة أخرى (رواتب، موردون...)
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Sales by method with dual currency */}
          {preview.salesByMethod.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-bold text-foreground flex justify-between items-center">
                  <span>المبيعات والمقبوضات حسب طريقة الدفع</span>
                  <Badge
                    variant="outline"
                    onClick={() => {
                      if (!canChangeRate) return;
                      setNewUsdRate(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
                      setIsUsdRateOpen(true);
                    }}
                    className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300 cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-900 transition-colors"
                    title="انقر لتعديل سعر الصرف"
                  >
                    1 $ = {usdRate} د.ل (تعديل)
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead>طريقة الدفع</TableHead>
                      <TableHead className="text-center">عدد الفواتير</TableHead>
                      <TableHead>الإجمالي (د.ل)</TableHead>
                      <TableHead>المعادل بالدولار ($)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.salesByMethod.map((m) => {
                      const methodUsd = m.totalUsd ?? (usdRate > 0 ? m.totalLyd / usdRate : 0);
                      return (
                        <TableRow key={m.method} className="hover:bg-muted/50">
                          <TableCell className="font-medium text-foreground">
                            {paymentLabel(m.method)}
                          </TableCell>
                          <TableCell className="text-center text-foreground font-mono font-bold">
                            {m.count}
                          </TableCell>
                          <TableCell className="font-bold text-foreground font-mono">
                            {fmt(m.totalLyd)}
                          </TableCell>
                          <TableCell className="font-mono text-emerald-600 font-semibold">
                            {fmtUsd(methodUsd)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {/* Expenses */}
          {preview.expenses.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-bold text-foreground">
                  المصروفات المسجلة لهذا اليوم
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead>البيان</TableHead>
                      <TableHead>التصنيف</TableHead>
                      <TableHead>القيمة (د.ل)</TableHead>
                      <TableHead>المعادل بالدولار ($)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.expenses.map((e, i) => {
                      const expUsd = e.amountUsd ?? (usdRate > 0 ? e.amountLyd / usdRate : 0);
                      return (
                        <TableRow key={i} className="hover:bg-muted/50">
                          <TableCell className="text-foreground font-medium">
                            {e.description}
                          </TableCell>
                          <TableCell className="text-muted-foreground text-xs">
                            {e.category}
                          </TableCell>
                          <TableCell className="font-bold text-destructive font-mono">
                            {fmt(e.amountLyd)}
                          </TableCell>
                          <TableCell className="font-mono text-red-700 dark:text-red-400 text-xs">
                            {fmtUsd(expUsd)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {/* Transactions */}
          {preview.transactions && preview.transactions.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-bold text-foreground">
                  حركات الخزينة (دخول / خروج)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead>البيان</TableHead>
                      <TableHead>النوع</TableHead>
                      <TableHead>العملة الأصلية</TableHead>
                      <TableHead>القيمة بالدينار (د.ل)</TableHead>
                      <TableHead>القيمة بالدولار ($)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {preview.transactions.map((tx, i) => {
                      const isIn = tx.type === "IN" || tx.type === "فائض كاشير" || tx.type === "INCOME" || tx.type === "CASH_IN";
                      const amtLyd = tx.amountLyd ?? (tx.currency === "USD" ? (tx.amount || 0) * (tx.exchangeRate || usdRate) : (tx.amount || tx.amountLyd || 0));
                      const amtUsd = tx.amountUsd ?? (tx.currency === "USD" ? tx.amount : (usdRate > 0 ? (amtLyd / usdRate) : 0));

                      return (
                        <TableRow key={i} className="hover:bg-muted/50">
                          <TableCell className="text-foreground font-medium">
                            {tx.description || (isIn ? "قبض دخول" : "صرف خروج")}
                          </TableCell>
                          <TableCell>
                            <span
                              className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${
                                isIn
                                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                  : "bg-orange-500/10 text-orange-700 dark:text-orange-400"
                              }`}
                            >
                              {isIn ? "قبض (دخول)" : "صرف (خروج)"}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="font-mono text-xs font-bold">
                              {tx.currency === "USD" ? fmtUsd(tx.amount) : fmt(tx.amount)}
                            </Badge>
                          </TableCell>
                          <TableCell
                            className={`font-bold font-mono ${
                              isIn ? "text-emerald-600 dark:text-emerald-400" : "text-orange-600 dark:text-orange-400"
                            }`}
                          >
                            {isIn ? `+ ${fmt(amtLyd)}` : `- ${fmt(amtLyd)}`}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground font-bold">
                            {isIn ? `+ ${fmtUsd(amtUsd)}` : `- ${fmtUsd(amtUsd)}`}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}

          {/* Close register form */}
          <Card className="border-2 border-primary/30 shadow-md">
            <CardHeader className="bg-muted/20 border-b pb-3">
              <CardTitle className="text-base font-bold text-foreground flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <LockKeyhole className="h-5 w-5 text-primary" />
                  <span>تأكيد إغلاق الكاشير ليوم {queryDate}</span>
                </span>
                <Badge
                  variant="outline"
                  onClick={() => {
                    if (!canChangeRate) return;
                    setNewUsdRate(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
                    setIsUsdRateOpen(true);
                  }}
                  className="bg-amber-100 dark:bg-amber-950 font-mono text-xs font-bold text-amber-800 dark:text-amber-300 border-amber-300 cursor-pointer hover:bg-amber-200/70 transition-colors"
                  title="انقر لتعديل سعر الصرف"
                >
                  سعر الصرف المعتمد: 1 $ = {usdRate} د.ل (تعديل)
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2 bg-muted/40 p-4 rounded-xl border">
                  <Label className="text-xs font-bold text-muted-foreground block">
                    صافي النقدية المحسوب (المتوقع في الدرج)
                  </Label>
                  <div className="flex items-baseline justify-between">
                    <div className="text-2xl font-black text-foreground font-mono">
                      {fmt(preview.netCash)}
                    </div>
                    <div className="text-sm font-bold font-mono text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-200">
                      {fmtUsd(preview.netCashUsd || (usdRate > 0 ? preview.netCash / usdRate : 0))}
                    </div>
                  </div>
                </div>

                <div className="space-y-2 bg-muted/40 p-4 rounded-xl border">
                  <div className="flex justify-between items-center">
                    <Label htmlFor="actualCash" className="text-xs font-bold text-foreground">
                      المبلغ النقدي الفعلي الموجود بالدرج (بالدينار د.ل) *
                    </Label>
                    {actualCash && !isNaN(actualCashNum) && (
                      <span className="text-xs font-mono font-bold text-blue-600 dark:text-blue-400">
                        معادل: {fmtUsd(actualCashUsd)}
                      </span>
                    )}
                  </div>
                  <Input
                    id="actualCash"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="أدخل المبلغ الفعلي بالدينار..."
                    value={actualCash}
                    onChange={(e) => setActualCash(e.target.value)}
                    className="text-foreground font-bold font-mono text-lg"
                  />
                </div>
              </div>

              {actualCash && !isNaN(actualCashNum) && (
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 p-4 rounded-xl border ${
                    Math.abs(difference) < 0.01
                      ? "bg-emerald-500/10 border-emerald-300 text-emerald-700 dark:text-emerald-300"
                      : difference > 0
                        ? "bg-blue-500/10 border-blue-300 text-blue-700 dark:text-blue-300"
                        : "bg-destructive/10 border-destructive/30 text-destructive"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm">
                      {Math.abs(difference) < 0.01
                        ? "حالة المطابقة:"
                        : difference > 0
                          ? "يوجد فائض في الكاشير:"
                          : "يوجد عجز في الكاشير:"}
                    </span>
                    <span className="font-black text-xl font-mono">
                      {Math.abs(difference) < 0.01 ? "✓ متطابق تماماً" : `${difference > 0 ? "+" : ""}${fmt(difference)}`}
                    </span>
                  </div>
                  {Math.abs(difference) >= 0.01 && (
                    <div className="font-mono font-bold text-sm bg-background/80 px-2.5 py-1 rounded-md border">
                      المعادل: {difference > 0 ? "+" : ""}{fmtUsd(differenceUsd)}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="notes" className="text-xs font-bold text-foreground">
                  ملاحظات التسوية (اختياري)
                </Label>
                <Textarea
                  id="notes"
                  placeholder="أي ملاحظات حول فروقات التسوية أو تفاصيل الإغلاق..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  className="text-foreground"
                />
              </div>

              <EditOnly section="register">
                <Button
                  onClick={handleClose}
                  disabled={submitting || !actualCash}
                  className="w-full gap-2 h-11 text-base font-bold bg-primary hover:bg-primary/90"
                >
                  <LockKeyhole className="h-5 w-5" />
                  {submitting ? "جاري الحفظ وإغلاق الكاشير..." : "تأكيد إغلاق وقفل الخزينة"}
                </Button>
              </EditOnly>
            </CardContent>
          </Card>
        </>
      ) : null}

      {/* Closures history */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-bold text-foreground">
            سجل التسويات والإغلاقات السابقة
          </CardTitle>
        </CardHeader>
        <CardContent>
          {closuresLoading ? (
            <div className="text-center text-muted-foreground py-8">
              جاري التحميل...
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 text-xs">
                  <TableHead>تاريخ ووقت الإغلاق</TableHead>
                  <TableHead>إجمالي المبيعات (د.ل / $)</TableHead>
                  <TableHead>صافي النقدية المتوقع (د.ل / $)</TableHead>
                  <TableHead>المبلغ الفعلي (د.ل / $)</TableHead>
                  <TableHead>الفرق (د.ل / $)</TableHead>
                  <TableHead>ملاحظات</TableHead>
                  <TableHead className="w-12"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {closures?.map((c) => {
                  const salesUsd = usdRate > 0 ? c.totalSales / usdRate : 0;
                  const netUsd = usdRate > 0 ? c.netCash / usdRate : 0;
                  const actualUsd = usdRate > 0 ? c.actualCash / usdRate : 0;
                  const diffUsd = usdRate > 0 ? c.difference / usdRate : 0;

                  return (
                    <TableRow key={c.id} className="hover:bg-muted/40 text-sm">
                      <TableCell className="text-foreground text-xs whitespace-nowrap">
                        {new Date(c.closedAt).toLocaleString("ar-LY", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </TableCell>
                      <TableCell>
                        <div className="font-bold font-mono text-foreground">{fmt(c.totalSales)}</div>
                        <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(salesUsd)}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-bold font-mono text-foreground">{fmt(c.netCash)}</div>
                        <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(netUsd)}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-bold font-mono text-blue-600">{fmt(c.actualCash)}</div>
                        <div className="text-[10px] font-mono text-muted-foreground">{fmtUsd(actualUsd)}</div>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={c.difference === 0 ? "default" : "secondary"}
                          className={
                            c.difference === 0
                              ? "bg-emerald-600 text-white font-mono"
                              : c.difference > 0
                                ? "bg-blue-500/10 text-blue-700 dark:text-blue-400 border border-blue-200 font-mono"
                                : "bg-destructive/10 text-destructive border border-destructive/20 font-mono"
                          }
                        >
                          {c.difference > 0 ? "+" : ""}
                          {fmt(c.difference)} ({c.difference > 0 ? "+" : ""}{fmtUsd(diffUsd)})
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs max-w-40 truncate">
                        {c.notes || "—"}
                      </TableCell>
                      <TableCell>
                        <EditOnly section="register">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteClosureId(c.id)}
                            disabled={deleting === c.id}
                            className="text-destructive hover:text-destructive hover:bg-destructive/10 h-8 w-8 p-0"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </EditOnly>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {!closures?.length && (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="text-center text-muted-foreground py-10"
                    >
                      لا توجد تسويات مسجلة حتى الآن
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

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
                <span>تغيير سعر الدولار وتأثيره على تسوية الكاشير:</span>
              </p>
              <p className="text-muted-foreground">
                تعديل سعر الصرف هنا يقوم بتحديث مؤشرات النقدية والمبيعات بالدولار في تسوية اليوم فوراً مع الحفاظ على استقرار الفواتير السابقة.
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
                id="sync-products-register"
                checked={syncProductsOnRateChange}
                onChange={(e) => setSyncProductsOnRateChange(e.target.checked)}
                className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
              />
              <label htmlFor="sync-products-register" className="cursor-pointer select-none font-medium text-foreground">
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

      <ConfirmDialog
        open={deleteClosureId !== null}
        onOpenChange={(open) => !open && setDeleteClosureId(null)}
        title="تأكيد حذف التسوية"
        description="هل تريد حذف هذه التسوية؟ لا يمكن التراجع عن هذه العملية."
        confirmText="حذف التسوية"
        variant="destructive"
        onConfirm={confirmDelete}
      />
    </div>
  );
}
