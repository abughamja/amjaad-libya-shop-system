import React, { useState, useRef } from "react";
import { shopDate, shopDateTime } from "@/lib/dates";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useListExpenses,
  useListTransactions,
  useCreateExpense,
  useCreateTransaction,
  getListExpensesQueryKey,
  getListTransactionsQueryKey,
  getListProductsQueryKey,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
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
import { VaultSelect } from "@/components/vault-select";
import { NumericInput } from "@/components/numeric-input";
import { Plus, Printer, Lock, RefreshCw, Coins, ArrowDownLeft, ArrowUpRight, TrendingUp, TrendingDown, DollarSign, Info, Loader2, ChevronDown, ChevronLeft, Landmark, FileText, Calculator, BadgeDollarSign, Users } from "lucide-react";
import { PnlStatementTab, VaultsAndCashFlowTab, ShiftClosureCalculator, BudgetVsActualTab } from "@/components/finance-tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { EditOnly, useCanChangeRate, useCanSeeCosts } from "@/lib/auth";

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

const expenseSchema = z.object({
  description: z.string().min(1, "البيان مطلوب"),
  amount: z.coerce.number<number>().min(0.01, "القيمة مطلوبة"),
  currency: z.enum(["LYD", "USD"]),
  category: z.string().min(1, "التصنيف مطلوب"),
});

const transactionSchema = z.object({
  type: z.string().min(1, "النوع مطلوب"),
  amount: z.coerce.number<number>().min(0.01, "القيمة مطلوبة"),
  currency: z.enum(["LYD", "USD"]),
  description: z.string().optional(),
});

const fmt = (n?: number) => `${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} د.ل`;
const fmtUsd = (n?: number) => `$ ${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const paymentLabel = (m: string) =>
  ({
    CASH: "نقدي",
    BANK_TRANSFER: "حوالة مصرفية",
    BANK_CARD: "بطاقة مصرفية",
    CERTIFIED_CHECK: "صك مصدق",
  })[m] ?? m;

const methodColor = (m: string) =>
  ({
    CASH: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/40",
    BANK_TRANSFER: "bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-900/40",
    BANK_CARD: "bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-200 dark:border-purple-900/40",
    CERTIFIED_CHECK: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-900/40",
  })[m] ?? "bg-muted text-muted-foreground border-border";

export default function Finance() {
  const [, setLocation] = useLocation();
  const canSeeCosts = useCanSeeCosts();
  const canChangeRate = useCanChangeRate();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const today = new Date().toLocaleDateString("en-CA");
  const [closureDate, setClosureDate] = useState(today);
  const [queryDate, setQueryDate] = useState(today);
  // Sold items expanded to show the invoices behind them
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  const [salesViewMode, setSalesViewMode] = useState<"operations" | "products">("operations");
  const toggleItem = (name: string) =>
    setExpandedItems((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 1000 * 60 * 10,
  });
  const usdRate = Number((companySettings as any)?.usd_exchange_rate || 7.0);

  // USD exchange rate dialog state
  const [isUsdRateOpen, setIsUsdRateOpen] = useState(false);
  const [newUsdRate, setNewUsdRate] = useState(String((companySettings as any)?.usd_exchange_rate || 7.0));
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
      queryClient.invalidateQueries({ queryKey: getListExpensesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListTransactionsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ["register-preview"] });
      queryClient.invalidateQueries({ queryKey: ["register-closures"] });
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

  const { data: summary } = useQuery<any>({
    queryKey: ["finance-summary"],
    queryFn: () => apiFetch("/api/finance/summary"),
    staleTime: 0,
  });
  const { data: salarySummary } = useQuery<any>({
    queryKey: ["salary-summary"],
    queryFn: () => apiFetch("/api/salaries/summary").catch(() => null),
  });
  const { data: expenses, isLoading: expensesLoading } = useListExpenses({
    query: { queryKey: getListExpensesQueryKey() },
  });
  const { data: transactions, isLoading: transactionsLoading } =
    useListTransactions({ query: { queryKey: getListTransactionsQueryKey() } });

  const {
    data: dailyReport,
    isLoading: reportLoading,
    isFetching: reportFetching,
    refetch: refetchReport,
  } = useQuery<any>({
    queryKey: ["daily-report", queryDate],
    queryFn: () => apiFetch(`/api/finance/daily-report?date=${queryDate}`),
    enabled: canSeeCosts,
  });

  const allSoldOperations = React.useMemo(() => {
    const list: any[] = [];
    (dailyReport?.itemsSold || []).forEach((item: any) => {
      (item.lines || []).forEach((line: any) => {
        list.push({
          ...line,
          productName: item.productName,
        });
      });
    });
    return list.sort((a, b) => Number(a.invoiceId) - Number(b.invoiceId));
  }, [dailyReport?.itemsSold]);

  const createExpenseMutation = useCreateExpense();
  const createTransactionMutation = useCreateTransaction();

  const [isExpenseOpen, setIsExpenseOpen] = useState(false);
  const [isTransactionOpen, setIsTransactionOpen] = useState(false);

  const expenseForm = useForm<z.infer<typeof expenseSchema>>({
    resolver: zodResolver(expenseSchema),
    defaultValues: { description: "", amount: 0, currency: "LYD", category: "يومي" },
  });

  const transactionForm = useForm<z.infer<typeof transactionSchema>>({
    resolver: zodResolver(transactionSchema),
    defaultValues: { type: "IN", amount: 0, currency: "LYD", description: "" },
  });

  const expenseCurrency = expenseForm.watch("currency");
  const expenseAmount = expenseForm.watch("amount");

  const txCurrency = transactionForm.watch("currency");
  const txAmount = transactionForm.watch("amount");

  // 0 = nobody chose a vault: the main safe, or the dollar vault for dollars
  const [expenseVaultId, setExpenseVaultId] = useState(0);
  const [txVaultId, setTxVaultId] = useState(0);

  const onExpenseSubmit = (data: z.infer<typeof expenseSchema>) => {
    const finalAmountLyd = data.currency === "USD" ? data.amount * usdRate : data.amount;
    createExpenseMutation.mutate(
      {
        data: {
          description: data.currency === "USD" ? `${data.description} ($${data.amount})` : data.description,
          amountLyd: finalAmountLyd,
          category: data.category,
          vaultId: expenseVaultId || undefined,
        } as any,
      },
      {
        onSuccess: () => {
          toast({ title: "تم إضافة المصروف بنجاح" });
          setIsExpenseOpen(false);
          setExpenseVaultId(0);
          queryClient.invalidateQueries({ queryKey: ["finance-vaults"] });
          expenseForm.reset();
          queryClient.invalidateQueries({ queryKey: getListExpensesQueryKey() });
          queryClient.invalidateQueries({ queryKey: ["finance-summary"] });
          queryClient.invalidateQueries({ queryKey: ["daily-report"] });
          queryClient.invalidateQueries({ queryKey: ["register-preview"] });
        },
        onError: (err: any) =>
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error ?? "تعذر إضافة المصروف",
          }),
      },
    );
  };

  const onTransactionSubmit = (data: z.infer<typeof transactionSchema>) => {
    createTransactionMutation.mutate(
      { data: { ...data, vaultId: txVaultId || undefined } as any },
      {
        onSuccess: () => {
          toast({ title: "تم إضافة الحركة بنجاح" });
          setIsTransactionOpen(false);
          setTxVaultId(0);
          queryClient.invalidateQueries({ queryKey: ["finance-vaults"] });
          transactionForm.reset();
          queryClient.invalidateQueries({ queryKey: getListTransactionsQueryKey() });
          queryClient.invalidateQueries({ queryKey: ["finance-summary"] });
          queryClient.invalidateQueries({ queryKey: ["daily-report"] });
          queryClient.invalidateQueries({ queryKey: ["register-preview"] });
        },
        onError: (err: any) =>
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error ?? "تعذر إضافة الحركة",
          }),
      },
    );
  };

  const handlePrint = () => window.print();

  const saveRegisterClosure = async () => {
    if (!dailyReport) return;
    try {
      await apiFetch("/api/finance/register-closures", {
        method: "POST",
        body: JSON.stringify({
          totalSales: dailyReport.totalRevenue,
          totalExpenses: dailyReport.totalExpenses,
          netCash: dailyReport.netProfit,
          notes: `تقرير يوم ${queryDate} — ${dailyReport.invoiceCount} فاتورة (سعر الصرف: ${usdRate} د.ل)`,
        }),
      });
      toast({
        title: "تم حفظ قفل الخزينة بنجاح",
        description: `يوم ${queryDate}`,
      });
    } catch {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: "تعذر حفظ القفل",
      });
    }
  };

  const reportUsdRate = Number(dailyReport?.usdRate || usdRate || 7.0);

  return (
    <div className="space-y-6">
      {/* Print-only closure report */}
      <div className="print-only" id="register-closure-print">
        {dailyReport && (
          <div
            style={{
              fontFamily: "Cairo, sans-serif",
              direction: "rtl",
              width: "100%",
              maxWidth: "185mm",
              margin: "0 auto",
              padding: "5mm",
              boxSizing: "border-box",
            }}
          >
            <div
              style={{
                textAlign: "center",
                borderBottom: "3px double #000",
                paddingBottom: "10px",
                marginBottom: "16px",
              }}
            >
              {companySettings?.logo_url && (
                <div
                  style={{
                    display: "flex",
                    justifyContent:
                      companySettings.logo_position === "right"
                        ? "flex-start"
                        : companySettings.logo_position === "left"
                        ? "flex-end"
                        : "center",
                    marginBottom: 6,
                  }}
                >
                  <img
                    src={companySettings.logo_url}
                    alt="logo"
                    style={{
                      width: companySettings.logo_width ? `${companySettings.logo_width}px` : "120px",
                      maxWidth: "280px",
                      maxHeight: "80px",
                      objectFit: "contain",
                    }}
                  />
                </div>
              )}
              {companySettings?.name && (
                <p style={{ margin: "0 0 4px 0", fontSize: "16px", fontWeight: "bold" }}>
                  {companySettings.name}
                </p>
              )}
              {companySettings?.address && (
                <p style={{ margin: "2px 0", fontSize: "11px", color: "#555" }}>
                  {companySettings.address}
                </p>
              )}
              {companySettings?.phone && (
                <p style={{ margin: "2px 0", fontSize: "11px", color: "#555" }}>
                  {companySettings.phone}
                </p>
              )}
              <div style={{ borderTop: "1px dashed #ccc", marginTop: 6, paddingTop: 6 }}>
                <h1 style={{ margin: 0, fontSize: "18px", fontWeight: "bold" }}>
                  تقرير قفل الخزينة المالي
                </h1>
                <p style={{ margin: "4px 0", fontSize: "13px" }}>
                  تاريخ:{" "}
                  {new Date(queryDate).toLocaleDateString("ar-LY", {
                    weekday: "long",
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  })}{" "}
                  | سعر صرف الدولار: 1 $ = {reportUsdRate} د.ل
                </p>
                <p style={{ margin: "2px 0", fontSize: "11px", color: "#555" }}>
                  وقت الطباعة: {new Date().toLocaleString("ar-LY")}
                </p>
              </div>
            </div>

            <h3 style={{ fontSize: "14px", fontWeight: "bold", borderBottom: "1px solid #ccc", paddingBottom: "4px", marginBottom: "8px" }}>
              المبيعات حسب طريقة الدفع (بالدينار والدولار)
            </h3>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px", marginBottom: "16px" }}>
              <thead>
                <tr style={{ backgroundColor: "#f3f4f6" }}>
                  <th style={{ textAlign: "right", padding: "6px 8px", border: "1px solid #ddd" }}>طريقة الدفع</th>
                  <th style={{ textAlign: "center", padding: "6px 8px", border: "1px solid #ddd" }}>عدد الفواتير</th>
                  <th style={{ textAlign: "left", padding: "6px 8px", border: "1px solid #ddd" }}>الإجمالي (د.ل)</th>
                  <th style={{ textAlign: "left", padding: "6px 8px", border: "1px solid #ddd" }}>المعادل ($ دولار)</th>
                </tr>
              </thead>
              <tbody>
                {dailyReport.salesByMethod.map((m: any) => (
                  <tr key={m.method}>
                    <td style={{ padding: "5px 8px", border: "1px solid #ddd" }}>{paymentLabel(m.method)}</td>
                    <td style={{ textAlign: "center", padding: "5px 8px", border: "1px solid #ddd" }}>{m.count}</td>
                    <td style={{ textAlign: "left", padding: "5px 8px", border: "1px solid #ddd", fontWeight: "bold" }}>{fmt(m.totalLyd)}</td>
                    <td style={{ textAlign: "left", padding: "5px 8px", border: "1px solid #ddd", color: "#059669", fontFamily: "monospace" }}>
                      {fmtUsd(m.totalUsd != null ? m.totalUsd : (reportUsdRate > 0 ? m.totalLyd / reportUsdRate : 0))}
                    </td>
                  </tr>
                ))}
                <tr style={{ backgroundColor: "#eff6ff", fontWeight: "bold" }}>
                  <td style={{ padding: "6px 8px", border: "1px solid #ddd" }}>الإجمالي الكلي</td>
                  <td style={{ textAlign: "center", padding: "6px 8px", border: "1px solid #ddd" }}>{dailyReport.invoiceCount}</td>
                  <td style={{ textAlign: "left", padding: "6px 8px", border: "1px solid #ddd", color: "#2563eb" }}>{fmt(dailyReport.totalRevenue)}</td>
                  <td style={{ textAlign: "left", padding: "6px 8px", border: "1px solid #ddd", color: "#059669", fontFamily: "monospace" }}>
                    {fmtUsd(dailyReport.totalRevenueUsd)}
                  </td>
                </tr>
              </tbody>
            </table>

            <div style={{ borderTop: "3px double #000", paddingTop: "12px", marginTop: "8px" }}>
              <table style={{ width: "100%", fontSize: "13px" }}>
                <tbody>
                  <tr>
                    <td style={{ padding: "4px 0" }}>إجمالي المبيعات:</td>
                    <td style={{ textAlign: "left", fontWeight: "bold", color: "#2563eb" }}>
                      {fmt(dailyReport.totalRevenue)} ({fmtUsd(dailyReport.totalRevenueUsd)})
                    </td>
                  </tr>
                  <tr>
                    <td style={{ padding: "4px 0" }}>إجمالي التكلفة (رأس المال المباع):</td>
                    <td style={{ textAlign: "left", color: "#d97706" }}>
                      {fmt(dailyReport.totalCost)} ({fmtUsd(dailyReport.totalCostUsd)})
                    </td>
                  </tr>
                  <tr>
                    <td style={{ padding: "4px 0" }}>الربح الإجمالي:</td>
                    <td style={{ textAlign: "left", color: "#059669", fontWeight: "bold" }}>
                      {fmt(dailyReport.grossProfit)} ({fmtUsd(dailyReport.grossProfitUsd)})
                    </td>
                  </tr>
                  <tr>
                    <td style={{ padding: "4px 0" }}>المصروفات:</td>
                    <td style={{ textAlign: "left", color: "#dc2626" }}>
                      {fmt(dailyReport.totalExpenses)} ({fmtUsd(dailyReport.totalExpensesUsd)})
                    </td>
                  </tr>
                  <tr style={{ fontSize: "16px", fontWeight: "bold", borderTop: "2px solid #000", marginTop: "6px" }}>
                    <td style={{ paddingTop: "6px" }}>صافي الربح اليومي:</td>
                    <td style={{ textAlign: "left", paddingTop: "6px", color: dailyReport.netProfit >= 0 ? "#059669" : "#dc2626" }}>
                      {fmt(dailyReport.netProfit)} ({fmtUsd(dailyReport.netProfitUsd)})
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Screen View */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-2 border-b">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <span>المالية والخزينة</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            إدارة الحسابات، قفل الخزينة، مراقبة المصروفات، وتقييم رأس المال بالدينار والدولار
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Quick link to Salaries & Advances */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLocation("/salaries")}
            className="flex items-center gap-2 bg-card hover:bg-primary/5 hover:border-primary/50 text-foreground border-border shadow-sm rounded-xl px-3.5 py-1.5 h-auto transition-all"
            title="الانتقال إلى مسير الرواتب والسلفيات والاستقطاعات"
          >
            <BadgeDollarSign className="h-4 w-4 text-primary" />
            <span className="text-xs font-semibold">الرواتب والسلفيات</span>
            {(salarySummary?.pendingAdvances || 0) > 0 && (
              <Badge variant="destructive" className="text-xs px-1.5 py-0 h-5 tabular-nums font-bold">
                {salarySummary.pendingAdvances} د.ل سلف
              </Badge>
            )}
          </Button>

          {/* Live USD exchange rate button */}
          <button
            type="button"
            onClick={() => {
              setNewUsdRate(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
              setIsUsdRateOpen(true);
            }}
            disabled={!canChangeRate}
            className="flex items-center gap-2 bg-amber-500/10 enabled:hover:bg-amber-500/15 border border-amber-500/30 rounded-xl px-3.5 py-1.5 shadow-xs transition-all enabled:cursor-pointer group enabled:active:scale-95"
            title="انقر لتعديل سعر صرف الدولار وتحديث مؤشرات رأس المال والأسعار"
          >
            <Coins className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 group-hover:scale-110 transition-transform" />
            <span className="text-xs text-muted-foreground font-medium">سعر الصرف:</span>
            <span className="tabular-nums font-extrabold text-amber-800 dark:text-amber-300 text-sm bg-background/80 px-2 py-0.5 rounded-lg border border-amber-500/25">
              1 $ = {usdRate} د.ل
            </span>
            {canChangeRate && (
              <span className="text-xs text-amber-700 dark:text-amber-300 font-bold">
                تعديل
              </span>
            )}
          </button>
        </div>
      </div>

      <Tabs defaultValue={canSeeCosts ? "pnl" : "expenses"} className="space-y-6">
        <TabsList className="w-full h-auto mb-6 bg-muted/50 border border-border flex overflow-x-auto justify-start p-1 rounded-2xl gap-1">
          {canSeeCosts && (
            <TabsTrigger value="pnl" className="gap-1.5 px-4 py-2 rounded-xl font-bold text-xs">
              <FileText className="h-4 w-4" />
              <span>قائمة الدخل والأرباح (P&L)</span>
            </TabsTrigger>
          )}
          <TabsTrigger value="budget" className="gap-1.5 px-4 py-2 rounded-xl font-bold text-xs">
            <Calculator className="h-4 w-4" />
            <span>الميزانية التقديرية (Budget)</span>
          </TabsTrigger>
          <TabsTrigger value="vaults" className="gap-1.5 px-4 py-2 rounded-xl font-bold text-xs">
            <Landmark className="h-4 w-4" />
            <span>الخزائن والحسابات المصرفية</span>
          </TabsTrigger>
          {canSeeCosts && (
            <TabsTrigger value="closure" className="gap-1.5 px-4 py-2 rounded-xl font-bold text-xs">
              <Lock className="h-4 w-4" />
              <span>قفل الخزينة والورديات</span>
            </TabsTrigger>
          )}
          {canSeeCosts && (
            <TabsTrigger value="summary" className="gap-1.5 px-4 py-2 rounded-xl font-bold text-xs">
              <TrendingUp className="h-4 w-4" />
              <span>ملخص الخزينة ورأس المال</span>
            </TabsTrigger>
          )}
          <TabsTrigger value="expenses" className="gap-1.5 px-4 py-2 rounded-xl font-bold text-xs">
            <ArrowUpRight className="h-4 w-4 text-rose-500" />
            <span>المصروفات</span>
          </TabsTrigger>
          <TabsTrigger value="transactions" className="gap-1.5 px-4 py-2 rounded-xl font-bold text-xs">
            <ArrowDownLeft className="h-4 w-4 text-emerald-500" />
            <span>حركة الخزينة (دخول / خروج)</span>
          </TabsTrigger>
        </TabsList>

        {canSeeCosts && (
          <TabsContent value="pnl" className="mt-0">
            <PnlStatementTab />
          </TabsContent>
        )}

        <TabsContent value="budget" className="mt-0">
          <BudgetVsActualTab />
        </TabsContent>

        <TabsContent value="vaults" className="mt-0">
          <VaultsAndCashFlowTab />
        </TabsContent>

        {/* ── قفل الخزينة والتقرير اليومي ── */}
        <TabsContent value="closure" className="space-y-6 mt-0">
          {/* Date picker & Actions bar */}
          <div className="bg-card rounded-xl border p-4 flex flex-wrap items-end justify-between gap-3 shadow-sm">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="text-xs font-bold text-muted-foreground block mb-1">
                  تاريخ التقرير
                </label>
                <Input
                  type="date"
                  value={closureDate}
                  onChange={(e) => {
                    setClosureDate(e.target.value);
                    setQueryDate(e.target.value);
                  }}
                  className="h-9 w-full sm:w-44 text-sm font-medium"
                />
              </div>
              <Button onClick={() => void refetchReport()} className="h-9 gap-2">
                <RefreshCw className={`h-3.5 w-3.5 ${reportFetching ? "animate-spin" : ""}`} />
                تحديث التقرير
              </Button>
              {dailyReport && (
                <button
                  type="button"
                  onClick={() => {
                    setNewUsdRate(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
                    setIsUsdRateOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/80 dark:hover:bg-amber-900 border border-amber-300 dark:border-amber-700/60 rounded-lg text-xs cursor-pointer transition-colors"
                  title="انقر لتعديل سعر الصرف"
                >
                  <Coins className="h-4 w-4 text-amber-600 shrink-0" />
                  <span className="text-muted-foreground">سعر الصرف المعتمد:</span>
                  <strong className="font-mono text-amber-800 dark:text-amber-300">1 $ = {dailyReport.usdRate || usdRate || 7.0} د.ل</strong>
                  <span className="text-[10px] bg-amber-200/80 dark:bg-amber-900 text-amber-900 dark:text-amber-200 px-1 py-0.2 rounded font-bold">تعديل</span>
                </button>
              )}
            </div>

            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-2"
                onClick={handlePrint}
                disabled={!dailyReport}
              >
                <Printer className="h-4 w-4" />
                طباعة التقرير
              </Button>
              <EditOnly section="finance">
                <Button
                  size="sm"
                  className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                  onClick={saveRegisterClosure}
                  disabled={!dailyReport}
                >
                  <Lock className="h-4 w-4" />
                  حفظ قفل الخزينة
                </Button>
              </EditOnly>
            </div>
          </div>

          {reportLoading && (
            <div className="py-16 text-center text-muted-foreground">جاري تحميل البيانات...</div>
          )}

          {dailyReport && !reportLoading && (
            <>
              {/* Cash Denominations and Shift Closure Interactive Calculator */}
              <ShiftClosureCalculator
                dailyReport={dailyReport}
                queryDate={queryDate}
                usdRate={usdRate}
                onSaved={() => queryClient.invalidateQueries({ queryKey: ["daily-report"] })}
              />

              {/* Header KPI summary row with dual currency */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                <div className="bg-card rounded-2xl border border-border p-4 text-center shadow-xs flex flex-col justify-between">
                  <p className="text-xs text-muted-foreground mb-1 font-medium">عدد الفواتير</p>
                  <p className="text-2xl font-extrabold text-foreground tabular-nums">{dailyReport.invoiceCount}</p>
                  <p className="text-xs text-muted-foreground mt-1">فاتورة مسجلة</p>
                </div>

                <div className="bg-card rounded-2xl border border-border p-4 text-center shadow-xs flex flex-col justify-between">
                  <p className="text-xs text-muted-foreground font-bold mb-1">إجمالي المبيعات</p>
                  <p className="text-xl font-extrabold text-foreground tabular-nums">{fmt(dailyReport.totalRevenue)}</p>
                  <p className="text-xs font-bold tabular-nums text-sky-600 dark:text-sky-400 mt-1">
                    {fmtUsd(dailyReport.totalRevenueUsd)}
                  </p>
                </div>

                <div className="bg-card rounded-2xl border border-border p-4 text-center shadow-xs flex flex-col justify-between">
                  <p className="text-xs text-muted-foreground font-bold mb-1">تكلفة البضاعة المباعة</p>
                  <p className="text-xl font-extrabold text-amber-600 dark:text-amber-400 tabular-nums">{fmt(dailyReport.totalCost)}</p>
                  <p className="text-xs font-bold tabular-nums text-muted-foreground mt-1">
                    {fmtUsd(dailyReport.totalCostUsd)}
                  </p>
                </div>

                <div className="bg-card rounded-2xl border border-border p-4 text-center shadow-xs flex flex-col justify-between">
                  <p className="text-xs text-muted-foreground font-bold mb-1">الربح الإجمالي</p>
                  <p className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">{fmt(dailyReport.grossProfit)}</p>
                  <p className="text-xs font-bold tabular-nums text-emerald-600/80 dark:text-emerald-400/80 mt-1">
                    {fmtUsd(dailyReport.grossProfitUsd)}
                  </p>
                </div>

                <div className="bg-card rounded-2xl border border-border p-4 text-center shadow-xs flex flex-col justify-between">
                  <p className="text-xs text-muted-foreground font-bold mb-1">المصروفات اليومية</p>
                  <p className="text-xl font-extrabold text-rose-600 dark:text-rose-400 tabular-nums">{fmt(dailyReport.totalExpenses)}</p>
                  <p className="text-xs font-bold tabular-nums text-muted-foreground mt-1">
                    {fmtUsd(dailyReport.totalExpensesUsd)}
                  </p>
                </div>

                <div className={`rounded-2xl border p-4 text-center shadow-xs flex flex-col justify-between ${dailyReport.netProfit >= 0 ? "bg-emerald-500/10 border-emerald-500/40" : "bg-rose-500/10 border-rose-500/40"}`}>
                  <p className="text-xs font-bold mb-1 text-foreground">صافي الربح اليومي</p>
                  <p className={`text-xl font-extrabold tabular-nums ${dailyReport.netProfit >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600 dark:text-rose-400"}`}>
                    {fmt(dailyReport.netProfit)}
                  </p>
                  <p className="text-xs font-bold tabular-nums text-muted-foreground mt-1">
                    {fmtUsd(dailyReport.netProfitUsd)}
                  </p>
                </div>
              </div>

              {/* Sales by payment method */}
              <div className="bg-card rounded-2xl border border-border shadow-xs overflow-hidden">
                <div className="px-5 py-3 border-b border-border font-bold text-sm text-foreground flex items-center justify-between bg-muted/25">
                  <div className="flex items-center gap-2">
                    <span>الإيرادات والمقبوضات حسب طريقة الدفع</span>
                    <span className="text-xs font-normal text-muted-foreground">(مبيعات + تحصيل ديون)</span>
                  </div>
                  <span className="text-xs text-muted-foreground tabular-nums">1 $ = {reportUsdRate} د.ل</span>
                </div>
                <div className="p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {(dailyReport?.salesByMethod || []).map((m: any) => {
                      const methodUsd = Number(m.totalUsd != null ? m.totalUsd : (reportUsdRate > 0 ? m.totalLyd / reportUsdRate : 0));
                      return (
                        <div key={m.method} className={`rounded-2xl border p-4 text-center ${methodColor(m.method)} flex flex-col justify-between min-h-[112px]`}>
                          <div className="flex justify-between items-center mb-1">
                            <span className="text-xs font-bold">{paymentLabel(m.method)}</span>
                            <Badge variant="secondary" className="text-xs py-0 tabular-nums">{m.count} عملية</Badge>
                          </div>
                          <p className="text-xl font-extrabold tabular-nums my-1">{fmt(m.totalLyd)}</p>
                          <div className="flex justify-between items-center text-xs opacity-85 pt-1.5 border-t border-current/15">
                            <span>المعادل بالدولار:</span>
                            <span className="tabular-nums font-bold">{fmtUsd(methodUsd)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Items sold table with dual currency */}
              {(dailyReport.itemsSold?.length > 0 || allSoldOperations.length > 0) && (
                <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
                  <div className="px-5 py-3 border-b font-bold text-sm text-foreground flex flex-wrap justify-between items-center gap-3 bg-muted/20">
                    <div>
                      <span className="font-bold">
                        {salesViewMode === "operations"
                          ? `سجل عمليات البيع اليومية (${allSoldOperations.length} عملية منفصلة — غير مجمعة)`
                          : `الأصناف المباعة (${dailyReport.itemsSold.length} صنف مجمع)`}
                      </span>
                      <span className="text-xs text-muted-foreground font-mono block sm:inline sm:mr-2">
                        — كل عملية بسعر صرفها المستقل دون جمع أو دمج
                      </span>
                    </div>

                    <div className="flex items-center gap-1 bg-muted p-1 rounded-lg text-xs border">
                      <button
                        type="button"
                        onClick={() => setSalesViewMode("operations")}
                        className={`px-3 py-1 rounded-md font-bold transition-all ${
                          salesViewMode === "operations"
                            ? "bg-card text-foreground shadow-sm border text-primary"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        عرض كل عملية منفصلة (الموصى به)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSalesViewMode("products")}
                        className={`px-3 py-1 rounded-md font-medium transition-all ${
                          salesViewMode === "products"
                            ? "bg-card text-foreground shadow-sm border text-primary"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        تجميع إجمالي حسب الصنف
                      </button>
                    </div>
                  </div>

                  {salesViewMode === "operations" ? (
                    <div className="overflow-x-auto" dir="rtl">
                      <Table className="table-fixed min-w-[860px]">
                        <TableHeader>
                          <TableRow className="bg-muted/40">
                            <TableHead className="text-right w-[24%]">الفاتورة والعميل</TableHead>
                            <TableHead className="text-right w-[20%]">الصنف</TableHead>
                            <TableHead className="text-center w-[10%]">الكمية</TableHead>
                            <TableHead className="text-center w-[16%]">سعر الدولار وقت العملية</TableHead>
                            <TableHead className="text-center w-[14%]">الإيراد (د.ل / $)</TableHead>
                            <TableHead className="text-center w-[14%]">رأس المال المباع (د.ل / $)</TableHead>
                            <TableHead className="text-center w-[14%]">الربح (د.ل / $)</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {allSoldOperations.map((op: any, idx: number) => {
                            const opRate = Number(op.exchangeRate || reportUsdRate || 7.0);
                            return (
                              <TableRow
                                key={`op-${op.invoiceId}-${op.productName}-${idx}`}
                                className={`hover:bg-muted/50 ${op.kind === "return" ? "bg-red-500/5" : ""}`}
                              >
                                <TableCell className="text-right">
                                  <div className="font-bold text-foreground">
                                    {op.kind === "return" ? "↩ مرتجع من " : ""}فاتورة #{op.invoiceId}
                                  </div>
                                  <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                                    <span>{op.customerName || "زبون نقدي"}</span>
                                    {op.createdAt && (
                                      <span>
                                        — {new Date(op.createdAt).toLocaleTimeString("ar-LY", { hour: "2-digit", minute: "2-digit" })}
                                      </span>
                                    )}
                                    {op.paymentMethod && <span>— {paymentLabel(op.paymentMethod)}</span>}
                                  </div>
                                </TableCell>
                                <TableCell className="text-right font-semibold text-foreground">
                                  {op.productName}
                                </TableCell>
                                <TableCell className="text-center font-mono font-bold">
                                  <span className={op.quantity < 0 ? "text-red-600" : ""}>{op.quantity}</span>
                                  <div className="text-[10px] text-muted-foreground font-normal" dir="ltr">
                                    × {fmt(op.unitPriceLyd)}
                                  </div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <Badge
                                    variant="outline"
                                    className="font-mono text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border-amber-300 whitespace-nowrap"
                                  >
                                    1 $ = {opRate.toFixed(2)} د.ل
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="font-mono font-bold text-blue-600" dir="ltr">{fmt(op.revenue)}</div>
                                  <div className="text-[11px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(op.revenueUsd)}</div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className="font-mono font-bold text-amber-600" dir="ltr">{fmt(op.cost)}</div>
                                  <div className="text-[11px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(op.costUsd)}</div>
                                </TableCell>
                                <TableCell className="text-center">
                                  <div className={`font-mono font-bold ${op.profit >= 0 ? "text-emerald-600" : "text-red-500"}`} dir="ltr">
                                    {fmt(op.profit)}
                                  </div>
                                  <div className="text-[11px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(op.profitUsd)}</div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                          {/* Total Row */}
                          <TableRow className="bg-primary/5 font-bold border-t-2">
                            <TableCell className="font-bold text-foreground">
                              الإجمالي الكلي ({allSoldOperations.length} عملية)
                            </TableCell>
                            <TableCell className="text-muted-foreground text-xs">—</TableCell>
                            <TableCell className="text-center font-mono font-bold">
                              {allSoldOperations.reduce((sum: number, op: any) => sum + Number(op.quantity || 0), 0)}
                            </TableCell>
                            <TableCell className="text-center font-mono text-xs text-muted-foreground">
                              — (لا يُجمع)
                            </TableCell>
                            <TableCell className="text-center font-mono font-bold text-blue-600">
                              <div>{fmt(allSoldOperations.reduce((s: number, o: any) => s + Number(o.revenue || 0), 0))}</div>
                              <div className="text-[11px] text-muted-foreground font-normal">{fmtUsd(allSoldOperations.reduce((s: number, o: any) => s + Number(o.revenueUsd || 0), 0))}</div>
                            </TableCell>
                            <TableCell className="text-center font-mono font-bold text-amber-600">
                              <div>{fmt(allSoldOperations.reduce((s: number, o: any) => s + Number(o.cost || 0), 0))}</div>
                              <div className="text-[11px] text-muted-foreground font-normal">{fmtUsd(allSoldOperations.reduce((s: number, o: any) => s + Number(o.costUsd || 0), 0))}</div>
                            </TableCell>
                            <TableCell className="text-center font-mono font-bold text-emerald-600">
                              <div>{fmt(allSoldOperations.reduce((s: number, o: any) => s + Number(o.profit || 0), 0))}</div>
                              <div className="text-[11px] text-muted-foreground font-normal">{fmtUsd(allSoldOperations.reduce((s: number, o: any) => s + Number(o.profitUsd || 0), 0))}</div>
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </div>
                  ) : (
                    <div className="overflow-x-auto" dir="rtl">
                      {/* Grouped by product view */}
                      <Table className="table-fixed min-w-[760px]">
                        <TableHeader>
                          <TableRow>
                            <TableHead className="text-right w-[36%]">الصنف</TableHead>
                            <TableHead className="text-center w-[16%]">الكمية</TableHead>
                            <TableHead className="text-center w-[16%]">الإيراد (د.ل / $)</TableHead>
                            <TableHead className="text-center w-[16%]">رأس المال المباع (د.ل / $)</TableHead>
                            <TableHead className="text-center w-[16%]">الربح (د.ل / $)</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {(dailyReport?.itemsSold || []).map((item: any) => {
                            const revUsd = Number(item.revenueUsd != null ? item.revenueUsd : (reportUsdRate > 0 ? item.revenue / reportUsdRate : 0));
                            const costUsd = Number(item.costUsd != null ? item.costUsd : (reportUsdRate > 0 ? item.cost / reportUsdRate : 0));
                            const profitUsd = Number(item.profitUsd != null ? item.profitUsd : (revUsd - costUsd));
                            const lines: any[] = item.lines ?? [];
                            const isOpen = expandedItems.has(item.productName);
                            return (
                              <React.Fragment key={item.productName}>
                                <TableRow
                                  className={`hover:bg-muted/50 ${lines.length ? "cursor-pointer" : ""} ${isOpen ? "bg-muted/40" : ""}`}
                                  onClick={() => lines.length && toggleItem(item.productName)}
                                  title={lines.length ? "اضغط لعرض الفواتير" : undefined}
                                >
                                  <TableCell className="font-semibold text-foreground text-right">
                                    <div className="flex items-center gap-1.5">
                                      {lines.length > 0 &&
                                        (isOpen ? (
                                          <ChevronDown className="h-4 w-4 shrink-0 text-primary" />
                                        ) : (
                                          <ChevronLeft className="h-4 w-4 shrink-0 text-muted-foreground" />
                                        ))}
                                      <span className="truncate">{item.productName}</span>
                                      {lines.length > 0 && (
                                        <span className="text-[10px] font-normal text-muted-foreground shrink-0">
                                          ({lines.length} {lines.length === 1 ? "فاتورة" : "فواتير"})
                                        </span>
                                      )}
                                    </div>
                                  </TableCell>
                                  <TableCell className="text-center font-bold font-mono">
                                    {item.quantity}
                                    {Number(item.returnedQuantity) > 0 && (
                                      <div className="text-[10px] font-normal text-red-500">مرتجع {item.returnedQuantity}</div>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <div className="font-mono font-bold text-blue-600" dir="ltr">{fmt(item.revenue)}</div>
                                    <div className="text-[11px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(revUsd)}</div>
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <div className="font-mono font-medium text-amber-600" dir="ltr">{fmt(item.cost)}</div>
                                    <div className="text-[11px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(costUsd)}</div>
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <div className={`font-mono font-bold ${item.profit >= 0 ? "text-emerald-600" : "text-red-500"}`} dir="ltr">
                                      {fmt(item.profit)}
                                    </div>
                                    <div className="text-[11px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(profitUsd)}</div>
                                  </TableCell>
                                </TableRow>
                                {isOpen &&
                                  lines.map((l: any, idx: number) => (
                                    <TableRow
                                      key={`${item.productName}-${l.kind}-${l.invoiceId}-${idx}`}
                                      className={`text-xs ${l.kind === "return" ? "bg-red-500/5" : "bg-muted/20"}`}
                                    >
                                      <TableCell className="text-right pr-8">
                                        <div className="font-medium">
                                          {l.kind === "return" ? "↩ مرتجع من " : ""}فاتورة #{l.invoiceId} — {l.customerName}
                                        </div>
                                        <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 flex-wrap mt-0.5">
                                          {new Date(l.createdAt).toLocaleTimeString("ar-LY", { hour: "2-digit", minute: "2-digit" })}
                                          {l.createdBy ? ` — ${l.createdBy}` : ""}
                                          {l.kind === "sale" && l.paymentMethod ? ` — ${paymentLabel(l.paymentMethod)}` : ""}
                                          {Number(l.exchangeRate) > 0 && (
                                            <Badge variant="outline" className="text-[10px] py-0 px-1 font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border-amber-300">
                                              سعر الدولار وقت العملية: 1 $ = {Number(l.exchangeRate).toFixed(2)} د.ل
                                            </Badge>
                                          )}
                                        </div>
                                      </TableCell>
                                      <TableCell className="text-center font-mono">
                                        <div className={l.quantity < 0 ? "text-red-500 font-bold" : "font-bold"}>{l.quantity}</div>
                                        <div className="text-[10px] text-muted-foreground" dir="ltr">
                                          × {fmt(l.unitPriceLyd)} {Number(l.exchangeRate) > 0 ? `($${Number(l.unitPriceUsd).toFixed(2)} @ ${l.exchangeRate})` : ""}
                                        </div>
                                      </TableCell>
                                      <TableCell className="text-center">
                                        <div className="font-mono text-blue-600" dir="ltr">{fmt(l.revenue)}</div>
                                        <div className="text-[10px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(l.revenueUsd)}</div>
                                      </TableCell>
                                      <TableCell className="text-center">
                                        <div className="font-mono text-amber-600" dir="ltr">{fmt(l.cost)}</div>
                                        <div className="text-[10px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(l.costUsd)}</div>
                                      </TableCell>
                                      <TableCell className="text-center">
                                        <div className={`font-mono ${l.profit >= 0 ? "text-emerald-600" : "text-red-500"}`} dir="ltr">{fmt(l.profit)}</div>
                                        <div className="text-[10px] font-mono text-muted-foreground" dir="ltr">{fmtUsd(l.profitUsd)}</div>
                                      </TableCell>
                                    </TableRow>
                                  ))}
                              </React.Fragment>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              )}

              {/* Net financial summary card */}
              <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
                <div className="flex justify-between items-center border-b pb-3">
                  <h3 className="font-bold text-base text-foreground">الملخص المالي اليومي الشامل</h3>
                  <Badge variant="outline" className="bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-300 font-mono text-xs">
                    1 $ = {reportUsdRate} د.ل
                  </Badge>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                  <div className="flex justify-between items-center p-3 rounded-lg bg-muted/40 border">
                    <span className="text-muted-foreground">إجمالي المبيعات:</span>
                    <div className="text-left font-mono">
                      <span className="font-bold text-blue-600 block">{fmt(dailyReport.totalRevenue)}</span>
                      <span className="text-xs text-muted-foreground">{fmtUsd(dailyReport.totalRevenueUsd)}</span>
                    </div>
                  </div>

                  <div className="flex justify-between items-center p-3 rounded-lg bg-muted/40 border">
                    <span className="text-muted-foreground">تكلفة البضاعة المباعة:</span>
                    <div className="text-left font-mono">
                      <span className="font-bold text-amber-600 block">{fmt(dailyReport.totalCost)}</span>
                      <span className="text-xs text-muted-foreground">{fmtUsd(dailyReport.totalCostUsd)}</span>
                    </div>
                  </div>

                  <div className="flex justify-between items-center p-3 rounded-lg bg-emerald-500/10 border border-emerald-200 dark:border-emerald-900/40">
                    <span className="font-bold text-emerald-900 dark:text-emerald-300">الربح الإجمالي:</span>
                    <div className="text-left font-mono">
                      <span className="font-bold text-emerald-600 block">{fmt(dailyReport.grossProfit)}</span>
                      <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">{fmtUsd(dailyReport.grossProfitUsd)}</span>
                    </div>
                  </div>

                  <div className="flex justify-between items-center p-3 rounded-lg bg-red-500/10 border border-red-200 dark:border-red-900/40">
                    <span className="font-bold text-red-900 dark:text-red-300">المصروفات:</span>
                    <div className="text-left font-mono">
                      <span className="font-bold text-red-600 block">{fmt(dailyReport.totalExpenses)}</span>
                      <span className="text-xs text-red-700 dark:text-red-400 font-semibold">{fmtUsd(dailyReport.totalExpensesUsd)}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t flex justify-between items-center bg-gradient-to-r from-emerald-500/10 to-transparent p-4 rounded-xl border">
                  <div>
                    <span className="text-lg font-black block text-foreground">صافي الربح اليومي</span>
                    <span className="text-xs text-muted-foreground">الأرباح الصافية بعد خصم التكلفة والمصروفات</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className={`text-2xl font-black block ${dailyReport.netProfit >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"}`}>
                      {fmt(dailyReport.netProfit)}
                    </span>
                    <span className="text-sm font-bold text-emerald-600 dark:text-emerald-300">
                      {fmtUsd(dailyReport.netProfitUsd)}
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}
        </TabsContent>

        {/* ── ملخص الخزينة ورأس المال ── */}
        <TabsContent value="summary" className="space-y-6 mt-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Master Working Capital & Capital Protection Card */}
            <Card className="border-2 border-emerald-500/40 bg-gradient-to-br from-card via-card to-emerald-500/5 shadow-md md:col-span-2">
              <CardHeader className="pb-3 border-b flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-lg font-black flex items-center gap-2 text-foreground">
                    <Coins className="h-6 w-6 text-amber-600 dark:text-amber-400" />
                    <span>إجمالي رأس المال العامل الفعلي وحماية رأس المال</span>
                  </CardTitle>
                  <CardDescription className="text-xs mt-1">
                    الموقف المالي الشامل المحسوب بالدينار الليبي والدولار الأمريكي (1 $ = {usdRate} د.ل)
                  </CardDescription>
                </div>
                <Badge
                  variant="outline"
                  onClick={() => {
                    setNewUsdRate(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
                    setIsUsdRateOpen(true);
                  }}
                  className="bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border-amber-300 font-mono text-xs font-bold px-3 py-1 shadow-sm cursor-pointer hover:bg-amber-200/70 transition-colors"
                  title="انقر لتعديل سعر الصرف"
                >
                  سعر الصرف المعتمد: 1 $ = {usdRate} د.ل (تعديل)
                </Badge>
              </CardHeader>
              <CardContent className="pt-4 space-y-4">
                {/* Total Working Capital Main Display */}
                <div className="bg-gradient-to-r from-emerald-500/15 via-emerald-500/10 to-transparent p-5 rounded-2xl border border-emerald-300 dark:border-emerald-800/60 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <span className="text-xs font-bold text-muted-foreground block mb-1">
                      إجمالي رأس المال العامل الصافي (بضاعة + نقدية + ديون عملاء − ديون موردين)
                    </span>
                    <span className="text-3xl sm:text-4xl font-black font-mono text-emerald-700 dark:text-emerald-300">
                      {fmt((summary as any)?.totalWorkingCapitalLyd ?? (((summary as any)?.inventoryCostLyd || 0) + ((summary as any)?.netLyd || 0) + ((summary as any)?.totalOutstandingDebt || 0) - ((summary as any)?.totalSupplierDebt || 0)))}
                    </span>
                  </div>
                  <div className="text-left font-mono">
                    <span className="text-xs text-muted-foreground block mb-1">المعادل الصافي بالدولار</span>
                    <span className="text-2xl sm:text-3xl font-black text-emerald-600 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-950 px-3 py-1 rounded-xl border border-emerald-300">
                      {fmtUsd((summary as any)?.totalWorkingCapitalUsd ?? (usdRate > 0 ? (((summary as any)?.totalWorkingCapitalLyd || 0) / usdRate) : 0))}
                    </span>
                  </div>
                </div>

                {/* Formula Breakdown Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                  {/* 1. Inventory Cost */}
                  <div className="bg-emerald-500/10 border border-emerald-200 dark:border-emerald-900/50 p-3.5 rounded-xl flex flex-col justify-between">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs font-bold text-emerald-900 dark:text-emerald-300">١. بضاعة المخزون (بالتكلفة)</span>
                      <Badge variant="secondary" className="text-[10px] bg-emerald-100 dark:bg-emerald-950 text-emerald-800">أصل ثابت</Badge>
                    </div>
                    <div className="my-1">
                      <span className="text-xl font-black text-emerald-700 dark:text-emerald-400 font-mono block">
                        {fmt((summary as any)?.inventoryCostLyd)}
                      </span>
                      <span className="text-xs text-muted-foreground font-mono font-bold">
                        {fmtUsd((summary as any)?.inventoryCostUsd)}
                      </span>
                    </div>
                    <span className="text-[10px] text-muted-foreground mt-1">القيمة البيعية: {fmt((summary as any)?.inventoryRetailLyd)}</span>
                  </div>

                  {/* 2. Treasury Cash */}
                  <div className="bg-blue-500/10 border border-blue-200 dark:border-blue-900/50 p-3.5 rounded-xl flex flex-col justify-between">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs font-bold text-blue-900 dark:text-blue-300">٢. صافي رصيد الخزينة</span>
                      <Badge variant="secondary" className="text-[10px] bg-blue-100 dark:bg-blue-950 text-blue-800">سيولة نقدية</Badge>
                    </div>
                    <div className="my-1">
                      <span className="text-xl font-black text-blue-700 dark:text-blue-400 font-mono block">
                        {fmt((summary as any)?.netLyd)}
                      </span>
                      <span className="text-xs text-muted-foreground font-mono font-bold">
                        {fmtUsd((summary as any)?.netLydUsdEquivalent)}
                      </span>
                    </div>
                    <span className="text-[10px] text-muted-foreground mt-1">المقبوضات − المصروفات والخارج</span>
                  </div>

                  {/* 3. Customer Debt (Receivables) */}
                  <div className="bg-amber-500/10 border border-amber-200 dark:border-amber-900/50 p-3.5 rounded-xl flex flex-col justify-between">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs font-bold text-amber-900 dark:text-amber-300">٣. ديون العملاء (لنا)</span>
                      <Badge variant="secondary" className="text-[10px] bg-amber-100 dark:bg-amber-950 text-amber-800">+ مستحقات</Badge>
                    </div>
                    <div className="my-1">
                      <span className="text-xl font-black text-amber-700 dark:text-amber-400 font-mono block">
                        {fmt((summary as any)?.totalOutstandingDebt)}
                      </span>
                      <span className="text-xs text-muted-foreground font-mono font-bold">
                        {fmtUsd((summary as any)?.totalOutstandingDebtUsd || (usdRate > 0 ? ((summary as any)?.totalOutstandingDebt || 0) / usdRate : 0))}
                      </span>
                    </div>
                    <span className="text-[10px] text-muted-foreground mt-1">على {(summary as any)?.debtorCount ?? 0} عميل بالآجل</span>
                  </div>

                  {/* 4. Supplier Debt (Payables) */}
                  <div className="bg-red-500/10 border border-red-200 dark:border-red-900/50 p-3.5 rounded-xl flex flex-col justify-between">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs font-bold text-red-900 dark:text-red-300">٤. ديون الموردين (علينا)</span>
                      <Badge variant="destructive" className="text-[10px] bg-red-100 dark:bg-red-950 text-red-800 border-0">− التزامات</Badge>
                    </div>
                    <div className="my-1">
                      <span className="text-xl font-black text-red-600 dark:text-red-400 font-mono block">
                        {fmt((summary as any)?.totalSupplierDebt ?? 0)}
                      </span>
                      <span className="text-xs text-muted-foreground font-mono font-bold">
                        {fmtUsd((summary as any)?.totalSupplierDebtUsd || (usdRate > 0 ? ((summary as any)?.totalSupplierDebt || 0) / usdRate : 0))}
                      </span>
                    </div>
                    <span className="text-[10px] text-muted-foreground mt-1">متبقي فواتير الشراء</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Treasury summary card */}
            <Card className="border-t-4 border-t-primary shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="flex justify-between items-center text-base">
                  <span>تفصيل الخزينة والمقبوضات</span>
                  <Badge
                    variant="outline"
                    onClick={() => {
                      setNewUsdRate(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
                      setIsUsdRateOpen(true);
                    }}
                    className="font-mono text-xs font-bold text-primary cursor-pointer hover:bg-primary/10 transition-colors"
                    title="انقر لتعديل سعر الصرف"
                  >
                    1 $ = {usdRate} د.ل (تعديل)
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between items-center bg-green-500/10 border border-green-200 dark:border-green-900/40 p-3.5 rounded-xl">
                  <div>
                    <span className="text-foreground font-bold block text-sm">إجمالي المقبوضات الكلي</span>
                    <span className="text-xs text-muted-foreground">مبيعات نقدية + دفعات تحصيل الديون</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className="font-black text-green-600 text-xl block">
                      {fmt((summary as any)?.totalCollectedLyd ?? (summary as any)?.cashSalesLyd)}
                    </span>
                    <span className="text-xs text-green-700 dark:text-green-300 font-bold">
                      {fmtUsd((summary as any)?.totalCollectedUsd)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2.5 rounded-lg flex justify-between items-center">
                    <div>
                      <span className="font-bold text-emerald-800 dark:text-emerald-200 block">نقدي (Cash)</span>
                      <span className="text-[10px] text-muted-foreground font-mono">{fmtUsd((summary as any)?.cashSalesUsd)}</span>
                    </div>
                    <span className="font-mono font-bold text-emerald-600">{fmt((summary as any)?.cashSalesLyd)}</span>
                  </div>

                  <div className="bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 p-2.5 rounded-lg flex justify-between items-center">
                    <div>
                      <span className="font-bold text-purple-800 dark:text-purple-200 block">بطاقة مصرفية</span>
                      <span className="text-[10px] text-muted-foreground font-mono">{fmtUsd((summary as any)?.bankCardSalesUsd)}</span>
                    </div>
                    <span className="font-mono font-bold text-purple-600">{fmt((summary as any)?.bankCardSalesLyd)}</span>
                  </div>

                  <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 p-2.5 rounded-lg flex justify-between items-center">
                    <div>
                      <span className="font-bold text-blue-800 dark:text-blue-200 block">حوالة مصرفية</span>
                      <span className="text-[10px] text-muted-foreground font-mono">{fmtUsd((summary as any)?.bankTransferSalesUsd)}</span>
                    </div>
                    <span className="font-mono font-bold text-blue-600">{fmt((summary as any)?.bankTransferSalesLyd)}</span>
                  </div>

                  <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-2.5 rounded-lg flex justify-between items-center">
                    <div>
                      <span className="font-bold text-amber-800 dark:text-amber-200 block">صك مصدق</span>
                      <span className="text-[10px] text-muted-foreground font-mono">{fmtUsd((summary as any)?.checkSalesUsd)}</span>
                    </div>
                    <span className="font-mono font-bold text-amber-600">{fmt((summary as any)?.checkSalesLyd)}</span>
                  </div>
                </div>

                <div className="flex justify-between items-center bg-red-500/10 border border-red-200 dark:border-red-900/40 p-3 rounded-xl">
                  <div>
                    <span className="text-foreground font-bold block text-sm">إجمالي الخارج</span>
                    <span className="text-xs text-muted-foreground">مرتبات + إيجار + حركات الصرف</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className="font-black text-red-600 text-lg block">{fmt(summary?.totalOutLyd)}</span>
                    <span className="text-xs text-red-700 dark:text-red-400 font-bold">{fmtUsd(summary?.totalOutUsdEquiv || (usdRate > 0 ? (summary?.totalOutLyd || 0) / usdRate : 0))}</span>
                  </div>
                </div>

                <div className="flex justify-between items-center bg-orange-500/10 border border-orange-200 dark:border-orange-900/40 p-3 rounded-xl">
                  <div>
                    <span className="text-foreground font-bold block text-sm">المصروفات المتنوعة</span>
                    <span className="text-xs text-muted-foreground">المصروفات والتشغيل</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className="font-black text-orange-600 text-lg block">{fmt(summary?.dailyExpensesLyd)}</span>
                    <span className="text-xs text-orange-700 dark:text-orange-400 font-bold">{fmtUsd(summary?.dailyExpensesUsd || (usdRate > 0 ? (summary?.dailyExpensesLyd || 0) / usdRate : 0))}</span>
                  </div>
                </div>

                <div className="pt-3 border-t-2 flex justify-between items-center">
                  <div>
                    <span className="font-black text-base block text-foreground">صافي رصيد الخزينة</span>
                    <span className="text-xs text-muted-foreground">الداخل − الخارج − المصروفات</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className={`font-black text-2xl block ${(summary?.netLyd ?? 0) >= 0 ? "text-primary" : "text-red-600"}`}>
                      {fmt(summary?.netLyd)}
                    </span>
                    <span className="text-xs font-bold text-muted-foreground">
                      {fmtUsd((summary as any)?.netLydUsdEquivalent)}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Customer & Supplier Debts Summary Card */}
            <Card className="border-t-4 border-t-amber-500 shadow-sm">
              <CardHeader className="pb-3">
                <CardTitle className="flex justify-between items-center text-base">
                  <span>الديون والالتزامات المالية</span>
                  <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 dark:text-amber-300">
                    {(summary as any)?.debtorCount ?? 0} مدين
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {/* Customer debt */}
                <div className="flex justify-between items-center bg-amber-500/10 border border-amber-200 dark:border-amber-900/40 p-3.5 rounded-xl">
                  <div>
                    <span className="text-foreground font-bold block text-sm">ديون العملاء (مستحقة لنا)</span>
                    <span className="text-xs text-muted-foreground">المتبقي للتحصيل من مبيعات الآجل</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className="font-black text-amber-600 text-xl block">
                      {fmt((summary as any)?.totalOutstandingDebt ?? 0)}
                    </span>
                    <span className="text-xs font-bold text-amber-700 dark:text-amber-300">
                      {fmtUsd((summary as any)?.totalOutstandingDebtUsd || (usdRate > 0 ? ((summary as any)?.totalOutstandingDebt ?? 0) / usdRate : 0))}
                    </span>
                  </div>
                </div>

                {/* Supplier debt */}
                <div className="flex justify-between items-center bg-red-500/10 border border-red-200 dark:border-red-900/40 p-3.5 rounded-xl">
                  <div>
                    <span className="text-foreground font-bold block text-sm">ديون الموردين (التزام علينا)</span>
                    <span className="text-xs text-muted-foreground">المتبقي سداده من فواتير الشراء</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className="font-black text-red-600 text-xl block">
                      {fmt((summary as any)?.totalSupplierDebt ?? 0)}
                    </span>
                    <span className="text-xs font-bold text-red-700 dark:text-red-400">
                      {fmtUsd((summary as any)?.totalSupplierDebtUsd || (usdRate > 0 ? ((summary as any)?.totalSupplierDebt ?? 0) / usdRate : 0))}
                    </span>
                  </div>
                </div>

                <div className="flex justify-between items-center p-3 rounded-lg border bg-muted/30 text-xs">
                  <div>
                    <span className="text-foreground font-semibold block">إجمالي مبيعات الآجل الكلية</span>
                    <span className="text-muted-foreground">كل ما بِيع بالدين</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className="font-bold text-foreground block">{fmt((summary as any)?.totalSalesLyd)}</span>
                    <span className="text-muted-foreground">{fmtUsd((summary as any)?.totalSalesUsd || (usdRate > 0 ? ((summary as any)?.totalSalesLyd ?? 0) / usdRate : 0))}</span>
                  </div>
                </div>

                <div className="flex justify-between items-center p-3 rounded-lg border bg-muted/30 text-xs">
                  <div>
                    <span className="text-foreground font-semibold block">تم تحصيله من العملاء</span>
                    <span className="text-muted-foreground">مدفوعات فورية + دفعات لاحقة</span>
                  </div>
                  <div className="text-left font-mono">
                    <span className="font-bold text-green-600 block">
                      {fmt(((summary as any)?.totalSalesLyd ?? 0) - ((summary as any)?.totalOutstandingDebt ?? 0))}
                    </span>
                    <span className="text-green-700 dark:text-green-300 font-semibold">
                      {fmtUsd(usdRate > 0 ? (((summary as any)?.totalSalesLyd ?? 0) - ((summary as any)?.totalOutstandingDebt ?? 0)) / usdRate : 0)}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Employee Payroll & Advances Card */}
            <Card className="border-t-4 border-t-indigo-500 shadow-sm md:col-span-2">
              <CardHeader className="pb-3 flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <BadgeDollarSign className="h-5 w-5 text-indigo-600" />
                    <span>الرواتب ومستحقات الموظفين (شهر {salarySummary?.currentMonth || "الحالي"})</span>
                  </CardTitle>
                  <CardDescription className="text-xs mt-1">
                    متابعة مسير الرواتب الشهري، السلفيات النقدية المصروفة، وصافي المستحق للصرف
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setLocation("/salaries")}
                  className="gap-1.5 text-xs border-indigo-200 hover:border-indigo-500 hover:bg-indigo-50 text-indigo-700 dark:text-indigo-300"
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>فتح مسير الرواتب والسلفيات</span>
                  <ChevronLeft className="h-3.5 w-3.5" />
                </Button>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/40">
                    <span className="text-muted-foreground block text-[11px] mb-1">إجمالي الرواتب الأساسية</span>
                    <span className="text-base font-bold font-mono text-indigo-700 dark:text-indigo-300 block">
                      {fmt(salarySummary?.monthlyPayroll || 0)}
                    </span>
                    <span className="text-[10px] text-muted-foreground">لعدد {salarySummary?.activeEmployees || 0} موظف نشط</span>
                  </div>

                  <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40">
                    <span className="text-muted-foreground block text-[11px] mb-1">سلفيات الشهر (قيد الاستقطاع)</span>
                    <span className="text-base font-bold font-mono text-amber-700 dark:text-amber-300 block">
                      {fmt(salarySummary?.pendingAdvances || 0)}
                    </span>
                    <span className="text-[10px] text-amber-800 dark:text-amber-400">تستقطع تلقائياً عند تسليم الراتب</span>
                  </div>

                  <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/40">
                    <span className="text-muted-foreground block text-[11px] mb-1">صافي الرواتب المصروفة</span>
                    <span className="text-base font-bold font-mono text-emerald-700 dark:text-emerald-300 block">
                      {fmt(salarySummary?.paidThisMonth || 0)}
                    </span>
                    <span className="text-[10px] text-muted-foreground">صُرفت خلال الشهر</span>
                  </div>

                  <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/40">
                    <span className="text-muted-foreground block text-[11px] mb-1">الصافي المتبقي للصرف</span>
                    <span className="text-base font-bold font-mono text-blue-700 dark:text-blue-300 block">
                      {fmt(salarySummary?.remainingThisMonth || 0)}
                    </span>
                    <span className="text-[10px] text-blue-800 dark:text-blue-400 font-medium">الالتزام الصافي المتبقي</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ── المصروفات ── */}
        <TabsContent value="expenses" className="space-y-4 mt-0">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h2 className="text-xl font-bold">سجل المصروفات</h2>
              <p className="text-xs text-muted-foreground">تسجيل ومتابعة مصروفات التشغيل والرواتب والإيجار</p>
            </div>

            <Dialog open={isExpenseOpen} onOpenChange={setIsExpenseOpen}>
              <EditOnly section="finance">
                <DialogTrigger asChild>
                  <Button className="gap-2 font-bold">
                    <Plus className="h-4 w-4" />
                    مصروف جديد
                  </Button>
                </DialogTrigger>
              </EditOnly>
              <DialogContent className="max-w-md" dir="rtl">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <Plus className="h-4 w-4 text-primary" />
                    <span>إضافة مصروف جديد</span>
                  </DialogTitle>
                </DialogHeader>
                <Form {...expenseForm}>
                  <form onSubmit={expenseForm.handleSubmit(onExpenseSubmit)} className="space-y-4 pt-2">
                    <FormField
                      control={expenseForm.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs font-bold">البيان / الوصف</FormLabel>
                          <FormControl>
                            <Input placeholder="مثال: فاتورة كهرباء، صيانة، وقود..." {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <div className="grid grid-cols-2 gap-3">
                      <FormField
                        control={expenseForm.control}
                        name="amount"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-xs font-bold">القيمة</FormLabel>
                            <FormControl>
                              <NumericInput
                                min={0.01}
                                placeholder="0.00"
                                value={field.value}
                                onChange={field.onChange}
                                className="font-mono font-bold"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={expenseForm.control}
                        name="currency"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-xs font-bold">العملة</FormLabel>
                            <Select onValueChange={field.onChange} defaultValue={field.value}>
                              <FormControl>
                                <SelectTrigger className="font-bold">
                                  <SelectValue />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                <SelectItem value="LYD">دينار ليبي (د.ل)</SelectItem>
                                <SelectItem value="USD">دولار أمريكي ($)</SelectItem>
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                    {/* Live conversion box */}
                    {expenseAmount > 0 && (
                      <div className="bg-muted/50 p-2.5 rounded-lg border text-xs font-mono flex justify-between items-center">
                        <span className="text-muted-foreground">المعادل المحسوب للخزينة:</span>
                        <span className="font-bold text-foreground">
                          {expenseCurrency === "USD"
                            ? `${fmt(expenseAmount * usdRate)} (بسعر 1$ = ${usdRate} د.ل)`
                            : fmtUsd(usdRate > 0 ? expenseAmount / usdRate : 0)}
                        </span>
                      </div>
                    )}

                    <FormField
                      control={expenseForm.control}
                      name="category"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs font-bold">التصنيف</FormLabel>
                          <Select onValueChange={field.onChange} defaultValue={field.value}>
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="يومي">مصروف يومي / تشغيلي</SelectItem>
                              <SelectItem value="راتب">رواتب ومستحقات</SelectItem>
                              <SelectItem value="إيجار">إيجار ومرافق</SelectItem>
                              <SelectItem value="بضاعة">مشتريات وبضاعة</SelectItem>
                              <SelectItem value="أخرى">أخرى</SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <VaultSelect label="تُدفع من" currency="LYD" value={expenseVaultId} onChange={setExpenseVaultId} />

                    <div className="flex justify-end gap-2 pt-3 border-t">
                      <Button type="button" variant="outline" onClick={() => setIsExpenseOpen(false)}>
                        إلغاء
                      </Button>
                      <Button type="submit" disabled={createExpenseMutation.isPending} className="font-bold">
                        حفظ المصروف
                      </Button>
                    </div>
                  </form>
                </Form>
              </DialogContent>
            </Dialog>
          </div>

          <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">رقم</TableHead>
                  <TableHead className="text-right">التاريخ</TableHead>
                  <TableHead className="text-right">البيان</TableHead>
                  <TableHead className="text-right">التصنيف</TableHead>
                  <TableHead className="text-left">القيمة (د.ل)</TableHead>
                  <TableHead className="text-left">المعادل ($ دولار)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {expensesLoading ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                      جاري التحميل...
                    </TableCell>
                  </TableRow>
                ) : !expenses?.length ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                      لا توجد مصروفات مسجلة
                    </TableCell>
                  </TableRow>
                ) : (
                  expenses.map((expense) => {
                    const expUsd = usdRate > 0 ? expense.amountLyd / usdRate : 0;
                    return (
                      <TableRow key={expense.id} className="hover:bg-muted/50">
                        <TableCell className="text-muted-foreground font-mono">#{expense.id}</TableCell>
                        <TableCell className="text-xs">{shopDate(expense.createdAt)}</TableCell>
                        <TableCell className="font-semibold text-foreground">{expense.description}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">{expense.category}</Badge>
                        </TableCell>
                        <TableCell className="text-left font-mono font-bold text-red-600">
                          {fmt(expense.amountLyd)}
                        </TableCell>
                        <TableCell className="text-left font-mono text-xs text-muted-foreground">
                          {fmtUsd(expUsd)}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        {/* ── حركة الخزينة (دخول / خروج) ── */}
        <TabsContent value="transactions" className="space-y-4 mt-0">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h2 className="text-xl font-bold">حركة الخزينة (دخول / خروج)</h2>
              <p className="text-xs text-muted-foreground">تسجيل عمليات القبض والصرف اليدوية وحساب الفائض والعجز</p>
            </div>

            <Dialog open={isTransactionOpen} onOpenChange={setIsTransactionOpen}>
              <EditOnly section="finance">
                <DialogTrigger asChild>
                  <Button className="gap-2 font-bold">
                    <Plus className="h-4 w-4" />
                    حركة جديدة
                  </Button>
                </DialogTrigger>
              </EditOnly>
              <DialogContent className="max-w-md" dir="rtl">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <Plus className="h-4 w-4 text-primary" />
                    <span>تسجيل حركة خزينة</span>
                  </DialogTitle>
                </DialogHeader>
                <Form {...transactionForm}>
                  <form onSubmit={transactionForm.handleSubmit(onTransactionSubmit)} className="space-y-4 pt-2">
                    <FormField
                      control={transactionForm.control}
                      name="type"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs font-bold">نوع الحركة</FormLabel>
                          <Select onValueChange={field.onChange} defaultValue={field.value}>
                            <FormControl>
                              <SelectTrigger className="font-bold">
                                <SelectValue />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              <SelectItem value="IN">قبض (دخول نقدية للخزينة)</SelectItem>
                              <SelectItem value="OUT">صرف (خروج نقدية من الخزينة)</SelectItem>
                              <SelectItem value="فائض كاشير">فائض كاشير</SelectItem>
                              <SelectItem value="عجز كاشير">عجز كاشير</SelectItem>
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <div className="grid grid-cols-2 gap-3">
                      <FormField
                        control={transactionForm.control}
                        name="amount"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-xs font-bold">القيمة</FormLabel>
                            <FormControl>
                              <NumericInput
                                min={0.01}
                                placeholder="0.00"
                                value={field.value}
                                onChange={field.onChange}
                                className="font-mono font-bold"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={transactionForm.control}
                        name="currency"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-xs font-bold">العملة</FormLabel>
                            <Select onValueChange={field.onChange} defaultValue={field.value}>
                              <FormControl>
                                <SelectTrigger className="font-bold">
                                  <SelectValue />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                <SelectItem value="LYD">دينار ليبي (د.ل)</SelectItem>
                                <SelectItem value="USD">دولار أمريكي ($)</SelectItem>
                              </SelectContent>
                            </Select>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                    {/* Live conversion */}
                    {txAmount > 0 && (
                      <div className="bg-muted/50 p-2.5 rounded-lg border text-xs font-mono flex justify-between items-center">
                        <span className="text-muted-foreground">المعادل:</span>
                        <span className="font-bold text-foreground">
                          {txCurrency === "USD"
                            ? `${fmt(txAmount * usdRate)} (بسعر 1$ = ${usdRate} د.ل)`
                            : fmtUsd(usdRate > 0 ? txAmount / usdRate : 0)}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center gap-2 p-2 bg-amber-500/10 border border-amber-300 dark:border-amber-700/60 rounded-lg text-xs">
                      <Coins className="h-4 w-4 text-amber-600 shrink-0" />
                      <span className="text-muted-foreground">سعر الصرف المعتمد والمثبت للحركة:</span>
                      <strong className="font-mono text-amber-800 dark:text-amber-300">1 $ = {usdRate} د.ل</strong>
                    </div>

                    <VaultSelect label="الخزينة" currency={txCurrency} value={txVaultId} onChange={setTxVaultId} />

                    <FormField
                      control={transactionForm.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs font-bold">البيان / السبب</FormLabel>
                          <FormControl>
                            <Input placeholder="مثال: توريد نقدية، عهدة، سحب رصيد..." {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <div className="flex justify-end gap-2 pt-3 border-t">
                      <Button type="button" variant="outline" onClick={() => setIsTransactionOpen(false)}>
                        إلغاء
                      </Button>
                      <Button type="submit" disabled={createTransactionMutation.isPending} className="font-bold">
                        حفظ الحركة
                      </Button>
                    </div>
                  </form>
                </Form>
              </DialogContent>
            </Dialog>
          </div>

          <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">النوع</TableHead>
                  <TableHead className="text-right">التاريخ</TableHead>
                  <TableHead className="text-right">البيان</TableHead>
                  <TableHead className="text-right">سعر الدولار وقت العملية</TableHead>
                  <TableHead className="text-center">العملة</TableHead>
                  <TableHead className="text-left">القيمة المسجلة</TableHead>
                  <TableHead className="text-left">المعادل بالعملة الأخرى</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactionsLoading ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                      جاري التحميل...
                    </TableCell>
                  </TableRow>
                ) : !transactions?.length ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                      لا توجد حركات مسجلة
                    </TableCell>
                  </TableRow>
                ) : (
                  transactions.map((tx: any) => {
                    const isIn = tx.type === "IN" || tx.type === "فائض كاشير" || tx.type === "INCOME" || tx.type === "CASH_IN";
                    const isUsd = tx.currency === "USD";
                    const txRate = Number(tx.exchangeRate || usdRate || 7.0);
                    const rawAmt = Number(tx.amount || tx.amountLyd || 0);
                    const equivLyd = isUsd ? rawAmt * txRate : (tx.amountLyd ? Number(tx.amountLyd) : rawAmt);
                    const equivUsd = isUsd ? rawAmt : (txRate > 0 ? equivLyd / txRate : 0);

                    return (
                      <TableRow key={tx.id} className="hover:bg-muted/50">
                        <TableCell>
                          <Badge variant={isIn ? "default" : "destructive"} className="px-2.5 py-0.5 text-xs font-bold">
                            {isIn ? "قبض (دخول)" : "صرف (خروج)"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">{shopDateTime(tx.createdAt)}</TableCell>
                        <TableCell className="font-semibold text-foreground">{tx.description || "—"}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300">
                            1 $ = {txRate} د.ل
                          </Badge>
                        </TableCell>
                        <TableCell className="text-center">
                          <Badge variant="outline" className={`font-mono font-bold text-xs ${isUsd ? "bg-emerald-500/10 text-emerald-700 border-emerald-300" : "bg-blue-500/10 text-blue-700 border-blue-300"}`}>
                            {isUsd ? "$ USD" : "د.ل LYD"}
                          </Badge>
                        </TableCell>
                        <TableCell className={`text-left font-mono font-bold ${isIn ? "text-green-600" : "text-red-600"}`}>
                          {isIn ? "+" : "-"} {isUsd ? fmtUsd(rawAmt) : fmt(equivLyd)}
                        </TableCell>
                        <TableCell className="text-left font-mono text-xs text-muted-foreground">
                          {isUsd ? fmt(equivLyd) : fmtUsd(equivUsd)}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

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
                <span>تغيير سعر الدولار وتأثيره على المؤشرات المالية:</span>
              </p>
              <p className="text-muted-foreground">
                تعديل سعر الصرف هنا يقوم بتحديث مؤشرات رأس المال والسيولة النقدية والديون بالدولار فوراً مع الحفاظ على استقرار الفواتير والعمليات السابقة.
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
                id="sync-products-finance"
                checked={syncProductsOnRateChange}
                onChange={(e) => setSyncProductsOnRateChange(e.target.checked)}
                className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
              />
              <label htmlFor="sync-products-finance" className="cursor-pointer select-none font-medium text-foreground">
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
