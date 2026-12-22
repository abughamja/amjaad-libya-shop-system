import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageCircle, Loader2, ClipboardList, RefreshCw, FileSpreadsheet, Calculator, Receipt, PackageCheck, AlertTriangle, CheckCircle2, TrendingUp, TrendingDown, Percent, Layers, ShieldCheck, Inbox, Users, Package, ShoppingBag, ArrowLeftRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { openWhatsApp, debtReminderMessage } from "@/lib/whatsapp";
import { exportToExcel } from "@/lib/export";
import { DateRangePresetBar } from "@/components/date-range-preset-bar";
import { TableSkeleton, KpiGridSkeleton, EmptyState } from "@/components/ui-states";
import { classifyLowStockAlert, triggerQuickTransferNavigation } from "@/lib/warehouses";
import { EditOnly, useCanSeeCosts } from "@/lib/auth";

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

const fmt = (n: number) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const today = () => new Date().toLocaleDateString("en-CA");
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA");

function Loading({ rows = 6, cols = 6, kpis }: { rows?: number; cols?: number; kpis?: number }) {
  return (
    <div className="space-y-4">
      {kpis ? <KpiGridSkeleton count={kpis} columns={kpis > 4 ? 6 : 4} /> : null}
      <TableSkeleton rows={rows} columns={cols} />
    </div>
  );
}

function Empty({ text, icon }: { text: string; icon?: any }) {
  return <EmptyState title={text} icon={icon || Inbox} description="لا توجد بيانات مسجلة في هذا النطاق حالياً." />;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "red" | "green" | "amber" }) {
  const color = tone === "red" ? "text-red-600" : tone === "green" ? "text-emerald-600" : tone === "amber" ? "text-amber-600" : "text-foreground";
  return (
    <div className="bg-card border rounded-xl p-4 shadow-xs">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-xl font-bold font-mono mt-1 ${color}`}>{value}</div>
    </div>
  );
}

function DateRange({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  return (
    <DateRangePresetBar
      from={from}
      to={to}
      onChange={(f, t) => {
        onFrom(f);
        onTo(t);
      }}
    />
  );
}

/* ─────────────── Debt ageing ─────────────── */

export function DebtAgeingTab() {
  const { data, isLoading } = useQuery<any>({ queryKey: ["reports-debt-ageing"], queryFn: () => apiFetch("/api/reports/debt-ageing") });
  const { data: settings } = useQuery<any>({ queryKey: ["company-settings"], queryFn: () => apiFetch("/api/settings"), staleTime: 600000 });

  if (isLoading) return <Loading kpis={6} cols={8} rows={6} />;
  if (!data) return <Empty text="تعذر تحميل التقرير" icon={AlertTriangle} />;
  const t = data.totals;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <Stat label="0 – 30 يوم" value={`${fmt(t.d0_30)} د.ل`} />
        <Stat label="31 – 60 يوم" value={`${fmt(t.d31_60)} د.ل`} tone="amber" />
        <Stat label="61 – 90 يوم" value={`${fmt(t.d61_90)} د.ل`} tone="amber" />
        <Stat label="أكثر من 90 يوم" value={`${fmt(t.d90plus)} د.ل`} tone="red" />
        <Stat label="ديون متأخرة عن الاستحقاق" value={`${fmt(t.totalOverdue || 0)} د.ل`} tone={t.totalOverdue > 0 ? "red" : undefined} />
        <Stat label="إجمالي الديون" value={`${fmt(t.total)} د.ل`} tone="red" />
      </div>
      {data.customers.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="لا توجد ديون مستحقة"
          description="جميع حسابات العملاء مسددة بالكامل ولا توجد أي مبالغ متأخرة حالياً 🎉"
        />
      ) : (
        <>
          <div className="flex justify-between items-center">
            <div className="text-sm font-medium text-muted-foreground">تفاصيل ديون العملاء المتأخرة</div>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() =>
                exportToExcel(
                  "أعمار-ديون-العملاء",
                  ["العميل", "الهاتف", "0-30 يوم", "31-60 يوم", "61-90 يوم", "أكثر من 90 يوم", "الإجمالي د.ل", "أقدم فاتورة", "آخر دفعة"],
                  data.customers.map((c: any) => [
                    c.name,
                    c.phone || "",
                    c.buckets.d0_30 || 0,
                    c.buckets.d31_60 || 0,
                    c.buckets.d61_90 || 0,
                    c.buckets.d90plus || 0,
                    c.totalLyd || 0,
                    c.oldestUnpaidDate || "",
                    c.lastPaymentAt ? new Date(c.lastPaymentAt).toLocaleDateString("en-CA") : "",
                  ])
                )
              }
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
            </Button>
          </div>
          <div className="border rounded-xl overflow-auto bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>العميل</TableHead>
                <TableHead>0–30</TableHead>
                <TableHead>31–60</TableHead>
                <TableHead>61–90</TableHead>
                <TableHead>+90</TableHead>
                <TableHead>الإجمالي</TableHead>
                <TableHead>أقدم فاتورة</TableHead>
                <TableHead>آخر دفعة</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.customers.map((c: any) => (
                <TableRow key={c.customerId}>
                  <TableCell>
                    <div className="font-medium">{c.name}</div>
                    <div className="text-xs text-muted-foreground">{c.phone || "بدون هاتف"}</div>
                    {c.overLimit && <Badge variant="destructive" className="text-[10px] mt-1 ml-1">تجاوز حد الائتمان ({fmt(c.creditLimitLyd)})</Badge>}
                    {c.totalOverdueLyd > 0 && <Badge variant="destructive" className="text-[10px] mt-1 bg-red-700">متأخر عن تاريخ الاستحقاق ({fmt(c.totalOverdueLyd)})</Badge>}
                  </TableCell>
                  <TableCell className="font-mono">{c.buckets.d0_30 ? fmt(c.buckets.d0_30) : "—"}</TableCell>
                  <TableCell className="font-mono text-amber-600">{c.buckets.d31_60 ? fmt(c.buckets.d31_60) : "—"}</TableCell>
                  <TableCell className="font-mono text-amber-700">{c.buckets.d61_90 ? fmt(c.buckets.d61_90) : "—"}</TableCell>
                  <TableCell className="font-mono text-red-600 font-bold">{c.buckets.d90plus ? fmt(c.buckets.d90plus) : "—"}</TableCell>
                  <TableCell className="font-mono font-bold">{fmt(c.totalLyd)} د.ل</TableCell>
                  <TableCell className="text-xs">{c.oldestUnpaidDate ?? "—"}</TableCell>
                  <TableCell className="text-xs">{c.lastPaymentAt ? new Date(c.lastPaymentAt).toLocaleDateString("en-CA") : "لا يوجد"}</TableCell>
                  <TableCell>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1 text-emerald-700 border-emerald-300"
                      onClick={() =>
                        openWhatsApp(
                          c.phone,
                          debtReminderMessage({
                            shopName: settings?.name || "المحل",
                            shopPhone: settings?.phone,
                            customerName: c.name,
                            debtLyd: c.totalLyd,
                            oldestDate: c.oldestUnpaidDate,
                          }),
                        )
                      }
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> تذكير
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        </>
      )}
    </div>
  );
}

/* ─────────────── Reorder suggestions ─────────────── */

export function ReorderTab() {
  const canSeeCosts = useCanSeeCosts();
  const [, setLocation] = useLocation();
  const [days, setDays] = useState(30);
  const [leadDays, setLeadDays] = useState(7);
  const [coverDays, setCoverDays] = useState(30);
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [creating, setCreating] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data, isLoading, refetch } = useQuery<any>({
    queryKey: ["reports-reorder", days, leadDays, coverDays],
    queryFn: () => apiFetch(`/api/reports/reorder?days=${days}&leadDays=${leadDays}&coverDays=${coverDays}`),
  });

  const toggle = (id: number, qty: number) =>
    setSelected((s) => {
      const next = { ...s };
      if (id in next) delete next[id];
      else next[id] = qty;
      return next;
    });

  const createRequisition = async () => {
    const items = Object.entries(selected).map(([productId, quantity]) => ({ productId: Number(productId), quantity }));
    if (!items.length) return;
    setCreating(true);
    try {
      const res: any = await apiFetch("/api/reports/reorder/requisition", { method: "POST", body: JSON.stringify({ items }) });
      toast({ title: "تم إنشاء طلب الشراء", description: `${res.title} — ${items.length} صنف (من صفحة طلبات الشراء)` });
      setSelected({});
      queryClient.invalidateQueries({ queryKey: ["requisitions"] });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err?.data?.error });
    } finally {
      setCreating(false);
    }
  };

  const urgencyBadge = (u: string) =>
    u === "out" ? <Badge variant="destructive">نفد</Badge> : u === "critical" ? <Badge className="bg-amber-500">حرج</Badge> : <Badge variant="secondary">منخفض</Badge>;

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-3 flex-wrap text-sm">
        <label className="space-y-1">
          <div className="text-xs text-muted-foreground">فترة حساب المبيعات (يوم)</div>
          <Input type="number" className="h-9 w-24" value={days} onChange={(e) => setDays(Number(e.target.value) || 30)} />
        </label>
        <label className="space-y-1">
          <div className="text-xs text-muted-foreground">مدة توريد المورد (يوم)</div>
          <Input type="number" className="h-9 w-24" value={leadDays} onChange={(e) => setLeadDays(Number(e.target.value) || 0)} />
        </label>
        <label className="space-y-1">
          <div className="text-xs text-muted-foreground">تغطية مطلوبة (يوم)</div>
          <Input type="number" className="h-9 w-24" value={coverDays} onChange={(e) => setCoverDays(Number(e.target.value) || 30)} />
        </label>
        <Button variant="outline" size="sm" className="gap-1" onClick={() => refetch()}>
          <RefreshCw className="h-4 w-4" /> تحديث
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={!data?.suggestions?.length}
          onClick={() =>
            exportToExcel(
              "اقتراحات-إعادة-الطلب",
              ["الصنف", "الفئة", "الحالة", "المخزون الحالي", "حد الأمان", "متوسط المبيعات اليومية", "أيام التغطية المتبقية", "الكمية المقترحة", ...(canSeeCosts ? ["التكلفة التقديرية د.ل"] : []), "آخر مورد"],
              data.suggestions.map((s: any) => [
                s.name,
                s.category,
                s.urgency === "out" ? "نفد" : s.urgency === "critical" ? "حرج" : "منخفض",
                s.stock,
                s.minStock,
                s.avgDailySales,
                s.daysOfCover ?? "—",
                s.suggestedQty,
                ...(canSeeCosts ? [s.estCostLyd] : []),
                s.lastSupplier ?? "—",
              ])
            )
          }
        >
          <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
        </Button>
        <EditOnly section="requisitions">
          <Button size="sm" className="gap-1 mr-auto" disabled={!Object.keys(selected).length || creating} onClick={() => void createRequisition()}>
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardList className="h-4 w-4" />}
            إنشاء طلب شراء ({Object.keys(selected).length})
          </Button>
        </EditOnly>
      </div>
      {isLoading ? (
        <Loading rows={6} cols={9} />
      ) : !data?.suggestions?.length ? (
        <EmptyState
          icon={PackageCheck}
          title="المخزون مكتمل وفي وضع ممتاز"
          description="لا توجد أصناف وصلت لحد إعادة الطلب أو بحاجة لتوريد حالياً."
        />
      ) : (
        <>
          {canSeeCosts && (
            <div className="text-sm text-muted-foreground">
              التكلفة التقديرية لكل الاقتراحات: <b className="font-mono">{fmt(data.totalEstCostLyd)} د.ل</b>
            </div>
          )}
          <div className="border rounded-xl overflow-auto bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    {(() => {
                      const purchasable = data.suggestions.filter((s: any) => Number(s.suggestedQty) > 0);
                      return (
                        <Checkbox
                          aria-label="تحديد كل الأصناف المقترحة"
                          disabled={purchasable.length === 0}
                          checked={purchasable.length > 0 && purchasable.every((s: any) => s.productId in selected)}
                          onCheckedChange={(v) =>
                            setSelected(v ? Object.fromEntries(purchasable.map((s: any) => [s.productId, s.suggestedQty])) : {})
                          }
                        />
                      );
                    })()}
                  </TableHead>
                  <TableHead>الصنف</TableHead>
                  <TableHead>الحالة والتنبيه</TableHead>
                  <TableHead>المخزون (المحل / خارجي)</TableHead>
                  <TableHead>المبيع/يوم</TableHead>
                  <TableHead>يكفي لـ</TableHead>
                  <TableHead>الكمية المقترحة</TableHead>
                  <TableHead>التكلفة التقديرية</TableHead>
                  <TableHead>آخر مورد</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.suggestions.map((s: any) => {
                  const alert = classifyLowStockAlert(s);
                  return (
                  <TableRow key={s.productId}>
                    <TableCell>
                      {Number(s.suggestedQty) > 0 ? (
                        <Checkbox
                          aria-label={`تحديد ${s.name}`}
                          checked={s.productId in selected}
                          onCheckedChange={() => toggle(s.productId, s.suggestedQty)}
                        />
                      ) : (
                        <span className="text-[11px] text-muted-foreground" title="يتوفر رصيد في المخزن الخارجي">
                          —
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{s.name}</div>
                      <div className="text-xs text-muted-foreground">{s.category}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        {urgencyBadge(s.urgency)}
                        {alert.needsShopTransfer ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                            {alert.label}
                          </span>
                        ) : alert.needsSupplierReorder ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                            {alert.label}
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                            مخزون متوفر — معدل سحب مرتفع
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono">
                      <div>
                        {fmt(s.stock)} <span className="text-xs text-muted-foreground">(حد {fmt(s.minStock)})</span>
                      </div>
                      {(s.shopStock !== undefined || s.externalStock !== undefined) && (
                        <div className="flex items-center gap-1 flex-wrap mt-1">
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              alert.shopStock <= 0 && alert.externalStock > 0
                                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30"
                                : alert.shopStock <= 0
                                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30"
                                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                            }`}
                          >
                            المحل: {fmt(alert.shopStock)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              alert.externalStock > 0
                                ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30"
                                : "bg-muted text-muted-foreground border-border"
                            }`}
                          >
                            خارجي: {fmt(alert.externalStock)}
                          </span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="font-mono">{fmt(s.avgDailySales)}</TableCell>
                    <TableCell className="font-mono">{s.daysOfCover === null ? "—" : `${s.daysOfCover} يوم`}</TableCell>
                    <TableCell>
                      {Number(s.suggestedQty) > 0 ? (
                        <Input
                          type="number"
                          className="h-8 w-20 font-mono"
                          value={selected[s.productId] ?? s.suggestedQty}
                          onChange={(e) => setSelected((x) => ({ ...x, [s.productId]: Math.max(1, Number(e.target.value) || 1) }))}
                        />
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 tabular-nums">
                          تحويل {fmt(s.suggestedTransferQty || 1)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono">
                      {Number(s.suggestedQty) > 0 ? (canSeeCosts ? `${fmt(s.estCostLyd)} د.ل` : "—") : "تحويل داخلي"}
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="flex flex-col items-start gap-1">
                        <span>{s.lastSupplier ?? "—"}</span>
                        {alert.needsShopTransfer && (
                          <Button
                            size="sm"
                            className="h-6 px-2 text-[10px] font-bold gap-1 bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer"
                            onClick={() =>
                              triggerQuickTransferNavigation(setLocation, {
                                productId: s.productId,
                                quantity: Number(s.suggestedTransferQty || 1),
                              })
                            }
                          >
                            <ArrowLeftRight className="h-3 w-3" />
                            تحويل سريع
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}

/* ─────────────── Dead stock ─────────────── */

export function DeadStockTab() {
  const canSeeCosts = useCanSeeCosts();
  const [days, setDays] = useState(60);
  const { data, isLoading } = useQuery<any>({
    queryKey: ["reports-dead-stock", days],
    queryFn: () => apiFetch(`/api/reports/dead-stock?days=${days}`),
  });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm flex-wrap">
        <span>أصناف لم تُبع منذ</span>
        <Input type="number" className="h-9 w-24" value={days} onChange={(e) => setDays(Number(e.target.value) || 60)} />
        <span>يوماً (ولم تُشترَ حديثاً)</span>
      </div>
      {isLoading ? (
        <Loading kpis={3} rows={6} cols={6} />
      ) : !data?.items?.length ? (
        <EmptyState
          icon={PackageCheck}
          title="لا يوجد مخزون راكد"
          description="جميع أصناف المخزون تتحرك وتباع بانتظام ضمن الفترة المحددة 👍"
        />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <Stat label="عدد الأصناف الراكدة" value={String(data.items.length)} tone="amber" />
            {canSeeCosts && <Stat label="رأس مال مجمد (بالتكلفة)" value={`${fmt(data.totalCostValueLyd)} د.ل`} tone="red" />}
            {canSeeCosts && <Stat label="بالدولار" value={`$${fmt(data.totalCostValueUsd)}`} />}
          </div>
          <div className="flex justify-between items-center">
            <p className="text-xs text-muted-foreground">اقتراح: تخفيض السعر، أو بيعها ضمن عرض كمية، أو إرجاعها للمورد.</p>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                exportToExcel(
                  "المخزون-الراكد",
                  ["الصنف", "الفئة", "المخزون", "الوحدة", "تاريخ آخر بيع", "أيام الركود", "تاريخ آخر شراء", ...(canSeeCosts ? ["القيمة بالتكلفة د.ل"] : []), "القيمة بسعر البيع د.ل"],
                  data.items.map((i: any) => [
                    i.name,
                    i.category,
                    i.stock,
                    i.unit,
                    i.lastSaleDate ?? "لم يُبع أبداً",
                    i.daysSinceSale ?? "—",
                    i.lastPurchaseDate ?? "—",
                    ...(canSeeCosts ? [i.costValueLyd] : []),
                    i.retailValueLyd,
                  ])
                )
              }
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
            </Button>
          </div>
          <div className="border rounded-xl overflow-auto bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>الصنف</TableHead>
                  <TableHead>المخزون</TableHead>
                  <TableHead>آخر بيع</TableHead>
                  <TableHead>آخر شراء</TableHead>
                  {canSeeCosts && <TableHead>القيمة بالتكلفة</TableHead>}
                  <TableHead>القيمة بسعر البيع</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((i: any) => (
                  <TableRow key={i.productId}>
                    <TableCell>
                      <div className="font-medium">{i.name}</div>
                      <div className="text-xs text-muted-foreground">{i.category}</div>
                    </TableCell>
                    <TableCell className="font-mono">{fmt(i.stock)} {i.unit}</TableCell>
                    <TableCell className="text-xs">{i.lastSaleDate ? `${i.lastSaleDate} (${i.daysSinceSale} يوم)` : "لم يُبع أبداً"}</TableCell>
                    <TableCell className="text-xs">{i.lastPurchaseDate ?? "—"}</TableCell>
                    {canSeeCosts && <TableCell className="font-mono font-bold">{fmt(i.costValueLyd)} د.ل</TableCell>}
                    <TableCell className="font-mono">{fmt(i.retailValueLyd)} د.ل</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}

/* ─────────────── Profit per item and category ─────────────── */

export function ProfitByItemTab() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const [view, setView] = useState<"items" | "categories">("categories");
  const { data, isLoading } = useQuery<any>({
    queryKey: ["reports-profit-by-item", from, to],
    queryFn: () => apiFetch(`/api/reports/profit-by-item?from=${from}&to=${to}`),
  });
  const marginTone = (m: number) => (m < 10 ? "text-red-600" : m < 25 ? "text-amber-600" : "text-emerald-600");
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <div className="flex items-center gap-1.5 mr-auto">
          <Button size="sm" variant={view === "categories" ? "default" : "outline"} onClick={() => setView("categories")}>حسب الفئة</Button>
          <Button size="sm" variant={view === "items" ? "default" : "outline"} onClick={() => setView("items")}>حسب الصنف</Button>
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            disabled={!data}
            onClick={() => {
              if (view === "categories") {
                exportToExcel(
                  "ربحية-الفئات",
                  ["الفئة", "عدد الأصناف", "الكمية المباعة", "المبيعات د.ل", "التكلفة د.ل", "الربح د.ل", "الربح $", "هامش الربح %"],
                  data.categories.map((c: any) => [
                    c.category,
                    c.itemCount,
                    c.quantity,
                    c.revenueLyd,
                    c.costLyd,
                    c.profitLyd,
                    c.profitUsd,
                    `${c.marginPct}%`,
                  ])
                );
              } else {
                exportToExcel(
                  "ربحية-الأصناف",
                  ["الصنف", "الفئة", "الكمية المباعة", "المرتجع", "المبيعات د.ل", "التكلفة د.ل", "الربح د.ل", "هامش الربح %", "الخصومات"],
                  data.items.map((i: any) => [
                    i.name,
                    i.category,
                    i.quantity,
                    i.returnedQty,
                    i.revenueLyd,
                    i.costLyd,
                    i.profitLyd,
                    `${i.marginPct}%`,
                    i.discountLyd || 0,
                  ])
                );
              }
            }}
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
          </Button>
        </div>
      </div>
      {isLoading ? (
        <Loading rows={5} cols={7} />
      ) : !data ? (
        <Empty text="تعذر تحميل التقرير" icon={AlertTriangle} />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Stat label="صافي المبيعات" value={`${fmt(data.totals.revenueLyd)} د.ل`} />
            <Stat label="التكلفة" value={`${fmt(data.totals.costLyd)} د.ل`} />
            <Stat label="مجمل الربح" value={`${fmt(data.totals.profitLyd)} د.ل`} tone="green" />
            <Stat label="هامش الربح / الخصومات" value={`${fmt(data.totals.marginPct)}% / ${fmt(data.totals.discountLyd)} د.ل`} />
          </div>
          <div className="border rounded-xl overflow-auto bg-card">
            {view === "categories" ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>الفئة</TableHead>
                    <TableHead>أصناف</TableHead>
                    <TableHead>الكمية</TableHead>
                    <TableHead>المبيعات</TableHead>
                    <TableHead>التكلفة</TableHead>
                    <TableHead>الربح</TableHead>
                    <TableHead>الهامش</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.categories.map((c: any) => (
                    <TableRow key={c.category}>
                      <TableCell className="font-medium">{c.category}</TableCell>
                      <TableCell>{c.itemCount}</TableCell>
                      <TableCell className="font-mono">{fmt(c.quantity)}</TableCell>
                      <TableCell className="font-mono">{fmt(c.revenueLyd)}</TableCell>
                      <TableCell className="font-mono">{fmt(c.costLyd)}</TableCell>
                      <TableCell className="font-mono font-bold">{fmt(c.profitLyd)} <span className="text-xs text-muted-foreground">(${fmt(c.profitUsd)})</span></TableCell>
                      <TableCell className={`font-mono font-bold ${marginTone(c.marginPct)}`}>{fmt(c.marginPct)}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>الصنف</TableHead>
                    <TableHead>الكمية (مرتجع)</TableHead>
                    <TableHead>المبيعات</TableHead>
                    <TableHead>التكلفة</TableHead>
                    <TableHead>الربح</TableHead>
                    <TableHead>الهامش</TableHead>
                    <TableHead>خصومات</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((i: any) => (
                    <TableRow key={i.productId}>
                      <TableCell>
                        <div className="font-medium">{i.name}</div>
                        <div className="text-xs text-muted-foreground">{i.category}</div>
                      </TableCell>
                      <TableCell className="font-mono">{fmt(i.quantity)}{i.returnedQty > 0 && <span className="text-xs text-red-600"> ({fmt(i.returnedQty)})</span>}</TableCell>
                      <TableCell className="font-mono">{fmt(i.revenueLyd)}</TableCell>
                      <TableCell className="font-mono">{fmt(i.costLyd)}</TableCell>
                      <TableCell className="font-mono font-bold">{fmt(i.profitLyd)}</TableCell>
                      <TableCell className={`font-mono font-bold ${marginTone(i.marginPct)}`}>{fmt(i.marginPct)}%</TableCell>
                      <TableCell className="font-mono text-xs">{i.discountLyd ? fmt(i.discountLyd) : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/* ─────────────── Sales by cashier and by hour ─────────────── */

export function CashierHoursTab() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const { data, isLoading } = useQuery<any>({
    queryKey: ["reports-sales-by-cashier", from, to],
    queryFn: () => apiFetch(`/api/reports/sales-by-cashier?from=${from}&to=${to}`),
  });
  const maxHour = useMemo(() => Math.max(1, ...(data?.byHour ?? []).map((h: any) => h.salesLyd)), [data]);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={!data?.cashiers?.length}
          onClick={() =>
            exportToExcel(
              "مبيعات-الكاشير",
              ["الكاشير", "عدد الفواتير", "المبيعات د.ل", "المرتجعات د.ل", "عدد المرتجعات", "الصافي د.ل", "متوسط الفاتورة د.ل", "الخصومات د.ل"],
              data.cashiers.map((c: any) => [
                c.cashier,
                c.invoiceCount,
                c.salesLyd,
                c.returnsLyd,
                c.returnCount,
                c.netSalesLyd,
                c.avgTicketLyd,
                c.discountLyd || 0,
              ])
            )
          }
        >
          <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
        </Button>
      </div>
      {isLoading ? (
        <Loading rows={5} cols={7} />
      ) : !data ? (
        <Empty text="تعذر تحميل التقرير" icon={AlertTriangle} />
      ) : (
        <>
          <div className="border rounded-xl overflow-auto bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>الكاشير</TableHead>
                  <TableHead>الفواتير</TableHead>
                  <TableHead>المبيعات</TableHead>
                  <TableHead>المرتجعات</TableHead>
                  <TableHead>الصافي</TableHead>
                  <TableHead>متوسط الفاتورة</TableHead>
                  <TableHead>الخصومات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.cashiers.length === 0 ? (
                  <TableRow><TableCell colSpan={7}><Empty text="لا توجد مبيعات في هذه الفترة" /></TableCell></TableRow>
                ) : (
                  data.cashiers.map((c: any) => (
                    <TableRow key={c.cashier}>
                      <TableCell className="font-medium">{c.cashier}</TableCell>
                      <TableCell>{c.invoiceCount}</TableCell>
                      <TableCell className="font-mono">{fmt(c.salesLyd)}</TableCell>
                      <TableCell className="font-mono text-red-600">{c.returnsLyd ? `${fmt(c.returnsLyd)} (${c.returnCount})` : "—"}</TableCell>
                      <TableCell className="font-mono font-bold">{fmt(c.netSalesLyd)} د.ل</TableCell>
                      <TableCell className="font-mono">{fmt(c.avgTicketLyd)}</TableCell>
                      <TableCell className="font-mono">{c.discountLyd ? fmt(c.discountLyd) : "—"}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          <div className="bg-card border rounded-xl p-4">
            <div className="font-semibold mb-3 text-sm">المبيعات حسب ساعة اليوم</div>
            <div className="flex items-end gap-1 h-40" dir="ltr">
              {data.byHour.map((h: any) => (
                <div key={h.hour} className="flex-1 flex flex-col items-center justify-end h-full group" title={`${h.hour}:00 — ${fmt(h.salesLyd)} د.ل — ${h.invoiceCount} فاتورة`}>
                  <div
                    className="w-full rounded-t bg-primary/70 group-hover:bg-primary transition-colors"
                    style={{ height: `${(h.salesLyd / maxHour) * 100}%`, minHeight: h.salesLyd > 0 ? 2 : 0 }}
                  />
                  <div className="text-[9px] text-muted-foreground mt-1">{h.hour}</div>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground mt-2">مرّر المؤشر فوق العمود لرؤية القيمة. استخدمه لتحديد أوقات الذروة وتوزيع الموظفين.</p>
          </div>
        </>
      )}
    </div>
  );
}

/* ─────────────── Supplier debt ageing ─────────────── */

export function SupplierAgeingTab() {
  const { data, isLoading } = useQuery<any>({ queryKey: ["reports-supplier-ageing"], queryFn: () => apiFetch("/api/reports/supplier-ageing") });
  if (isLoading) return <Loading kpis={6} cols={8} rows={6} />;
  if (!data) return <Empty text="تعذر تحميل التقرير" icon={AlertTriangle} />;
  const t = data.totals;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <Stat label="0 – 30 يوم" value={`${fmt(t.d0_30)} د.ل`} />
        <Stat label="31 – 60 يوم" value={`${fmt(t.d31_60)} د.ل`} tone="amber" />
        <Stat label="61 – 90 يوم" value={`${fmt(t.d61_90)} د.ل`} tone="amber" />
        <Stat label="أكثر من 90 يوم" value={`${fmt(t.d90plus)} د.ل`} tone="red" />
        <Stat label="إجمالي المستحق للموردين" value={`${fmt(t.total)} د.ل`} tone="red" />
        <Stat label="أرصدتنا الدائنة لديهم" value={`${fmt(data.totalCreditLyd)} د.ل`} tone="green" />
      </div>
      {data.suppliers.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="لا توجد ديون مستحقة للموردين"
          description="رائع! جميع مستحقات وفواتير الموردين مسددة بالكامل 🎉"
        />
      ) : (
        <>
          <div className="flex justify-between items-center">
            <div className="text-sm font-medium text-muted-foreground">تفاصيل المستحقات للموردين</div>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() =>
                exportToExcel(
                  "أعمار-ديون-الموردين",
                  ["المورد", "جهة الاتصال", "0-30 يوم", "31-60 يوم", "61-90 يوم", "أكثر من 90 يوم", "الإجمالي د.ل", "أقدم فاتورة", "آخر دفعة", "رصيد دائن لنا د.ل"],
                  data.suppliers.map((s: any) => [
                    s.name,
                    s.contact || "",
                    s.buckets.d0_30 || 0,
                    s.buckets.d31_60 || 0,
                    s.buckets.d61_90 || 0,
                    s.buckets.d90plus || 0,
                    s.totalLyd || 0,
                    s.oldestUnpaidDate || "",
                    s.lastPaymentAt ? new Date(s.lastPaymentAt).toLocaleDateString("en-CA") : "",
                    s.creditLyd || 0,
                  ])
                )
              }
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
            </Button>
          </div>
          <div className="border rounded-xl overflow-auto bg-card" dir="rtl">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">المورد</TableHead>
                <TableHead className="text-center">0–30</TableHead>
                <TableHead className="text-center">31–60</TableHead>
                <TableHead className="text-center">61–90</TableHead>
                <TableHead className="text-center">+90</TableHead>
                <TableHead className="text-center">الإجمالي</TableHead>
                <TableHead className="text-center">أقدم فاتورة</TableHead>
                <TableHead className="text-center">آخر دفعة</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.suppliers.map((s: any) => (
                <TableRow key={s.supplierId}>
                  <TableCell className="text-right">
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-muted-foreground">{s.contact || "—"}</div>
                    {s.creditLyd > 0.005 && <div className="text-[10px] text-emerald-600">رصيد دائن لدينا {fmt(s.creditLyd)} د.ل</div>}
                  </TableCell>
                  <TableCell className="text-center font-mono">{s.buckets.d0_30 ? fmt(s.buckets.d0_30) : "—"}</TableCell>
                  <TableCell className="text-center font-mono text-amber-600">{s.buckets.d31_60 ? fmt(s.buckets.d31_60) : "—"}</TableCell>
                  <TableCell className="text-center font-mono text-amber-700">{s.buckets.d61_90 ? fmt(s.buckets.d61_90) : "—"}</TableCell>
                  <TableCell className="text-center font-mono text-red-600 font-bold">{s.buckets.d90plus ? fmt(s.buckets.d90plus) : "—"}</TableCell>
                  <TableCell className="text-center font-mono font-bold">{fmt(s.totalLyd)} د.ل</TableCell>
                  <TableCell className="text-center text-xs">{s.oldestUnpaidDate ?? "—"}</TableCell>
                  <TableCell className="text-center text-xs">{s.lastPaymentAt ? new Date(String(s.lastPaymentAt).replace(" ", "T") + (String(s.lastPaymentAt).includes("T") ? "" : "Z")).toLocaleDateString("en-CA") : "لا يوجد"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        </>
      )}
    </div>
  );
}

/* ─────────────── Customer profitability ─────────────── */

export function CustomerProfitabilityTab() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const { data, isLoading, refetch } = useQuery<any>({
    queryKey: ["reports-customer-profitability", from, to],
    queryFn: () => apiFetch(`/api/reports/customer-profitability?from=${from}&to=${to}`),
  });

  const marginTone = (m: number) => (m < 10 ? "text-red-600" : m < 25 ? "text-amber-600" : "text-emerald-600");

  const handleExport = () => {
    if (!data?.customers) return;
    exportToExcel(
      "تقرير-ربحية-العملاء",
      ["العميل", "الهاتف", "عدد الفواتير", "إجمالي المبيعات", "المرتجعات", "صافي المبيعات", "التكلفة", "صافي الربح د.ل", "صافي الربح $", "هامش الربح %"],
      data.customers.map((c: any) => [
        c.name || c.customerName || "عميل",
        c.phone || "",
        c.invoiceCount || 0,
        c.grossSalesLyd || 0,
        c.returnsLyd || 0,
        c.netRevenueLyd ?? c.netSalesLyd ?? 0,
        c.costLyd ?? c.cogsLyd ?? 0,
        c.netProfitLyd ?? c.profitLyd ?? 0,
        c.profitUsd ?? c.netProfitUsd ?? 0,
        `${c.marginPct || 0}%`,
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => refetch()}>
            <RefreshCw className="h-4 w-4" /> تحديث
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={handleExport} disabled={!data?.customers?.length}>
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
          </Button>
        </div>
      </div>

      {isLoading ? (
        <Loading rows={5} cols={7} />
      ) : !data ? (
        <Empty text="تعذر تحميل التقرير" icon={AlertTriangle} />
      ) : (
        <>
          {(() => {
            const totals = data.totals || {
              customersCount: data.customers?.length || 0,
              invoicesCount: 0,
              netRevenueLyd: 0,
              netProfitLyd: 0,
              marginPct: 0,
            };
            return (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <Stat label="إجمالي العملاء" value={String(totals.customersCount ?? data.customers?.length ?? 0)} />
                <Stat label="عدد الفواتير" value={String(totals.invoicesCount ?? 0)} />
                <Stat label="صافي المبيعات" value={`${fmt(totals.netRevenueLyd ?? totals.netSalesLyd ?? 0)} د.ل`} />
                <Stat label="صافي الربح المحقق" value={`${fmt(totals.netProfitLyd ?? totals.profitLyd ?? 0)} د.ل`} tone="green" />
                <Stat label="متوسط هامش الربح" value={`${fmt(totals.marginPct ?? 0)}%`} tone="amber" />
              </div>
            );
          })()}

          <div className="border rounded-xl overflow-auto bg-card" dir="rtl">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">العميل</TableHead>
                  <TableHead className="text-center">الفواتير</TableHead>
                  <TableHead className="text-center font-mono">إجمالي المبيعات</TableHead>
                  <TableHead className="text-center font-mono">المرتجعات</TableHead>
                  <TableHead className="text-center font-mono">صافي المبيعات</TableHead>
                  <TableHead className="text-center font-mono">التكلفة</TableHead>
                  <TableHead className="text-center font-mono">صافي الربح (د.ل / $)</TableHead>
                  <TableHead className="text-center font-mono">الهامش %</TableHead>
                  <TableHead className="text-center"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.customers.length === 0 ? (
                  <TableRow><TableCell colSpan={9}><Empty text="لا توجد بيانات عملاء في هذه الفترة" /></TableCell></TableRow>
                ) : (
                  data.customers.map((c: any) => (
                    <TableRow key={c.customerId || c.name}>
                      <TableCell className="text-right">
                        <div className="font-medium">{c.name || c.customerName || "عميل"}</div>
                        <div className="text-xs text-muted-foreground">{c.phone || "بدون هاتف"}</div>
                      </TableCell>
                      <TableCell className="text-center font-mono">{c.invoiceCount}</TableCell>
                      <TableCell className="text-center font-mono">{fmt(c.grossSalesLyd)}</TableCell>
                      <TableCell className="text-center font-mono text-red-600">{c.returnsLyd > 0 ? fmt(c.returnsLyd) : "—"}</TableCell>
                      <TableCell className="text-center font-mono font-semibold">{fmt(c.netRevenueLyd ?? c.netSalesLyd ?? 0)}</TableCell>
                      <TableCell className="text-center font-mono text-muted-foreground">{fmt(c.costLyd ?? c.cogsLyd ?? 0)}</TableCell>
                      <TableCell className="text-center font-mono font-bold text-emerald-600">
                        {fmt(c.netProfitLyd ?? c.profitLyd ?? 0)} <span className="text-xs text-muted-foreground">(${fmt(c.profitUsd ?? c.netProfitUsd ?? 0)})</span>
                      </TableCell>
                      <TableCell className={`text-center font-mono font-bold ${marginTone(c.marginPct)}`}>{fmt(c.marginPct)}%</TableCell>
                      <TableCell className="text-center">
                        {c.phone && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 w-8 p-0 text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50"
                            title="مراسلة العميل عبر واتساب"
                            onClick={() => openWhatsApp(c.phone, `مرحباً ${c.name}، شكراً لتعاملك الدائم معنا.`)}
                          >
                            <MessageCircle className="h-4 w-4" />
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}

/* ─────────────── Category profitability ─────────────── */

export function CategoryProfitabilityTab() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(today());
  const { data, isLoading, refetch } = useQuery<any>({
    queryKey: ["reports-category-profitability", from, to],
    queryFn: () => apiFetch(`/api/reports/category-profitability?from=${from}&to=${to}`),
  });

  const marginTone = (m: number) => (m < 10 ? "text-red-600" : m < 25 ? "text-amber-600" : "text-emerald-600");

  const handleExport = () => {
    if (!data?.categories) return;
    exportToExcel(
      "تقرير-ربحية-الأقسام",
      ["القسم / الفئة", "عدد الأصناف", "القطع المباعة", "صافي المبيعات", "التكلفة", "صافي الربح د.ل", "صافي الربح $", "هامش الربح %", "نسبة المساهمة في الأرباح %"],
      data.categories.map((c: any) => [
        c.category || c.categoryName || "غير مصنف",
        c.itemCount ?? c.distinctProducts ?? 0,
        c.unitsSold || 0,
        c.netRevenueLyd || 0,
        c.costLyd ?? c.cogsLyd ?? 0,
        c.netProfitLyd ?? c.profitLyd ?? 0,
        c.profitUsd ?? c.netProfitUsd ?? 0,
        `${c.marginPct || 0}%`,
        `${c.profitSharePct || 0}%`,
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => refetch()}>
            <RefreshCw className="h-4 w-4" /> تحديث
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={handleExport} disabled={!data?.categories?.length}>
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
          </Button>
        </div>
      </div>

      {isLoading ? (
        <Loading rows={5} cols={7} />
      ) : !data ? (
        <Empty text="تعذر تحميل التقرير" icon={AlertTriangle} />
      ) : (
        <>
          {(() => {
            const totals = data.totals || {
              categoryCount: data.categories?.length || 0,
              unitsSold: 0,
              netRevenueLyd: 0,
              netProfitLyd: 0,
              marginPct: 0,
            };
            return (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <Stat label="عدد الأقسام" value={String(totals.categoryCount ?? data.categories?.length ?? 0)} />
                <Stat label="إجمالي الوحدات المباعة" value={fmt(totals.unitsSold ?? 0)} />
                <Stat label="صافي المبيعات" value={`${fmt(totals.netRevenueLyd ?? 0)} د.ل`} />
                <Stat label="إجمالي الأرباح" value={`${fmt(totals.netProfitLyd ?? totals.profitLyd ?? 0)} د.ل`} tone="green" />
                <Stat label="متوسط هامش الربح" value={`${fmt(totals.marginPct ?? 0)}%`} tone="amber" />
              </div>
            );
          })()}

          <div className="border rounded-xl overflow-auto bg-card" dir="rtl">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">القسم / التصنيف</TableHead>
                  <TableHead className="text-center">الأصناف</TableHead>
                  <TableHead className="text-center">الكمية المباعة</TableHead>
                  <TableHead className="text-center font-mono">المبيعات (د.ل)</TableHead>
                  <TableHead className="text-center font-mono">التكلفة (د.ل)</TableHead>
                  <TableHead className="text-center font-mono">الربح (د.ل / $)</TableHead>
                  <TableHead className="text-center font-mono">الهامش %</TableHead>
                  <TableHead className="w-48 text-center">المساهمة في الأرباح</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.categories.length === 0 ? (
                  <TableRow><TableCell colSpan={8}><Empty text="لا توجد بيانات للأقسام في هذه الفترة" /></TableCell></TableRow>
                ) : (
                  data.categories.map((c: any) => (
                    <TableRow key={c.category || c.categoryName || "فئة"}>
                      <TableCell className="text-right font-semibold text-foreground">{c.category || c.categoryName || "غير مصنف"}</TableCell>
                      <TableCell className="text-center font-mono">{c.itemCount ?? c.distinctProducts ?? 0}</TableCell>
                      <TableCell className="text-center font-mono">{fmt(c.unitsSold)}</TableCell>
                      <TableCell className="text-center font-mono">{fmt(c.netRevenueLyd)}</TableCell>
                      <TableCell className="text-center font-mono text-muted-foreground">{fmt(c.costLyd ?? c.cogsLyd ?? 0)}</TableCell>
                      <TableCell className="text-center font-mono font-bold text-emerald-600">
                        {fmt(c.netProfitLyd ?? c.profitLyd ?? 0)} <span className="text-xs text-muted-foreground">(${fmt(c.profitUsd ?? c.netProfitUsd ?? 0)})</span>
                      </TableCell>
                      <TableCell className={`text-center font-mono font-bold ${marginTone(c.marginPct)}`}>{fmt(c.marginPct)}%</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2 justify-center">
                          <div className="w-24 bg-muted rounded-full h-2 overflow-hidden">
                            <div
                              className="bg-emerald-600 h-full rounded-full transition-all"
                              style={{ width: `${Math.min(100, Math.max(0, c.profitSharePct || 0))}%` }}
                            />
                          </div>
                          <span className="text-xs font-mono font-semibold w-10 text-left">{c.profitSharePct || 0}%</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}

/* ─────────────── Tax Register Tab ─────────────── */

export function TaxRegisterTab() {
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const [subTab, setSubTab] = useState<"sales" | "purchases">("sales");

  const { data, isLoading } = useQuery<any>({
    queryKey: ["reports-tax-register", from, to],
    queryFn: () => apiFetch(`/api/reports/tax-register?from=${from}&to=${to}`),
  });

  if (isLoading) return <Loading kpis={4} cols={7} rows={6} />;
  if (!data) return <Empty text="تعذر تحميل سجل الضرائب" icon={AlertTriangle} />;

  const t = data.totals;

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-card border rounded-xl p-4 shadow-sm">
        <div>
          <h2 className="font-bold text-lg text-foreground flex items-center gap-2">
            <Receipt className="h-5 w-5 text-primary" />
            سجل الضرائب والإقرارات الضريبية (Tax Register)
          </h2>
          <p className="text-xs text-muted-foreground">
            حصر الضرائب المحصلة على المبيعات والمدفوعة على المشتريات واحتساب صافي الالتزام الضريبي للفترة
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo} />

          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() =>
              exportToExcel(
                `سجل-الضرائب-${from}-إلى-${to}`,
                ["النوع", "رقم الفاتورة", "التاريخ", "الطرف (العميل/المورد)", "الإجمالي د.ل", "المرتجع د.ل", "الصافي د.ل", "الضريبة د.ل"],
                [
                  ...data.salesInvoices.map((inv: any) => [
                    "مبيعات",
                    inv.id,
                    inv.date,
                    inv.customerName,
                    inv.grossLyd,
                    inv.returnsLyd,
                    inv.netLyd,
                    inv.taxLyd,
                  ]),
                  ...data.purchases.map((pur: any) => [
                    "مشتريات",
                    pur.id,
                    pur.date,
                    pur.supplierName,
                    pur.grossLyd,
                    pur.returnsLyd,
                    pur.netLyd,
                    pur.taxLyd,
                  ]),
                ],
              )
            }
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
          </Button>
        </div>
      </div>

      {/* Tax Registration Info Banner */}
      <div className="bg-muted/40 border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ShieldCheck className="h-6 w-6 text-primary shrink-0" />
          <div>
            <div className="text-sm font-bold text-foreground">بيانات التسجيل الضريبي للمنشأة</div>
            <div className="text-xs text-muted-foreground flex items-center gap-4 mt-0.5">
              <span>الرقم الضريبي: <strong className="text-foreground font-mono">{data.company?.taxNumber || "غير محدد"}</strong></span>
              <span>نسبة الضريبة المسجلة: <strong className="text-foreground font-mono">{data.company?.taxRate ?? 0}%</strong></span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">حالة الموقف الضريبي:</span>
          <Badge
            variant={t.netTaxPayableLyd > 0 ? "destructive" : "default"}
            className={t.netTaxPayableLyd <= 0 ? "bg-emerald-600 hover:bg-emerald-700 text-white" : ""}
          >
            {t.taxStatus}
          </Badge>
        </div>
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat label="مبيعات خاضعة للضريبة" value={`${fmt(t.salesNetLyd)} د.ل`} />
        <Stat label="ضريبة المبيعات المحصلة (مخرجات)" value={`${fmt(t.taxCollectedOnSalesLyd)} د.ل`} tone="green" />
        <Stat label="مشتريات خاضعة للضريبة" value={`${fmt(t.purchasesNetLyd)} د.ل`} />
        <Stat label="ضريبة المشتريات المدفوعة (مدخلات)" value={`${fmt(t.taxPaidOnPurchasesLyd)} د.ل`} tone="amber" />
        <Stat
          label="صافي الضريبة المستحقة"
          value={`${fmt(t.netTaxPayableLyd)} د.ل`}
          tone={t.netTaxPayableLyd > 0 ? "red" : "green"}
        />
      </div>

      {/* Sub tabs: Sales Invoices vs Purchases */}
      <div className="space-y-3">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={subTab === "sales" ? "default" : "outline"}
              onClick={() => setSubTab("sales")}
              className="gap-1.5 text-xs font-semibold"
            >
              فواتير المبيعات الضريبية ({data.salesInvoices.length})
            </Button>
            <Button
              size="sm"
              variant={subTab === "purchases" ? "default" : "outline"}
              onClick={() => setSubTab("purchases")}
              className="gap-1.5 text-xs font-semibold"
            >
              فواتير المشتريات الضريبية ({data.purchases.length})
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">الفترة: {from} إلى {to}</span>
        </div>

        <div className="border rounded-xl overflow-hidden bg-card shadow-sm">
          {subTab === "sales" ? (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead className="text-right">رقم الفاتورة</TableHead>
                  <TableHead className="text-right">التاريخ</TableHead>
                  <TableHead className="text-right">العميل</TableHead>
                  <TableHead className="text-center font-mono">طريقة الدفع</TableHead>
                  <TableHead className="text-center font-mono">الإجمالي د.ل</TableHead>
                  <TableHead className="text-center font-mono">المرتجع د.ل</TableHead>
                  <TableHead className="text-center font-mono">الصافي د.ل</TableHead>
                  <TableHead className="text-center font-mono font-bold text-emerald-600">الضريبة د.ل</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.salesInvoices.length === 0 ? (
                  <TableRow><TableCell colSpan={8}><Empty text="لا توجد فواتير مبيعات في هذه الفترة" /></TableCell></TableRow>
                ) : (
                  data.salesInvoices.map((inv: any) => (
                    <TableRow key={inv.id} className="hover:bg-muted/40">
                      <TableCell className="font-mono font-bold">#{inv.id}</TableCell>
                      <TableCell className="text-xs">{inv.date}</TableCell>
                      <TableCell className="font-medium">{inv.customerName}</TableCell>
                      <TableCell className="text-center text-xs">{inv.paymentMethod}</TableCell>
                      <TableCell className="text-center font-mono">{fmt(inv.grossLyd)}</TableCell>
                      <TableCell className="text-center font-mono text-muted-foreground">{fmt(inv.returnsLyd)}</TableCell>
                      <TableCell className="text-center font-mono font-semibold">{fmt(inv.netLyd)}</TableCell>
                      <TableCell className="text-center font-mono font-bold text-emerald-600">{fmt(inv.taxLyd)} د.ل</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <TableHead className="text-right">رقم الفاتورة</TableHead>
                  <TableHead className="text-right">التاريخ</TableHead>
                  <TableHead className="text-right">المورد</TableHead>
                  <TableHead className="text-center font-mono">الإجمالي د.ل</TableHead>
                  <TableHead className="text-center font-mono">المرتجع د.ل</TableHead>
                  <TableHead className="text-center font-mono">الصافي د.ل</TableHead>
                  <TableHead className="text-center font-mono font-bold text-amber-600">الضريبة د.ل</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.purchases.length === 0 ? (
                  <TableRow><TableCell colSpan={7}><Empty text="لا توجد فواتير مشتريات في هذه الفترة" /></TableCell></TableRow>
                ) : (
                  data.purchases.map((pur: any) => (
                    <TableRow key={pur.id} className="hover:bg-muted/40">
                      <TableCell className="font-mono font-bold">#{pur.id}</TableCell>
                      <TableCell className="text-xs">{pur.date}</TableCell>
                      <TableCell className="font-medium">{pur.supplierName}</TableCell>
                      <TableCell className="text-center font-mono">{fmt(pur.grossLyd)}</TableCell>
                      <TableCell className="text-center font-mono text-muted-foreground">{fmt(pur.returnsLyd)}</TableCell>
                      <TableCell className="text-center font-mono font-semibold">{fmt(pur.netLyd)}</TableCell>
                      <TableCell className="text-center font-mono font-bold text-amber-600">{fmt(pur.taxLyd)} د.ل</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─────────────── Inventory Valuation (FIFO vs AVCO) Tab ─────────────── */

export function InventoryValuationTab() {
  const [search, setSearch] = useState("");

  const { data, isLoading } = useQuery<any>({
    queryKey: ["reports-inventory-valuation"],
    queryFn: () => apiFetch("/api/reports/inventory-valuation"),
  });

  const filteredItems = useMemo(() => {
    if (!data?.items) return [];
    if (!search.trim()) return data.items;
    const s = search.trim().toLowerCase();
    return data.items.filter(
      (item: any) =>
        item.name.toLowerCase().includes(s) ||
        (item.barcode && item.barcode.toLowerCase().includes(s)) ||
        (item.category && item.category.toLowerCase().includes(s)),
    );
  }, [data?.items, search]);

  if (isLoading) return <Loading kpis={4} cols={9} rows={8} />;
  if (!data) return <Empty text="تعذر تحميل تقييم المخزون" icon={AlertTriangle} />;

  const t = data.totals;

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header and Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-card border rounded-xl p-4 shadow-sm">
        <div>
          <h2 className="font-bold text-lg text-foreground flex items-center gap-2">
            <PackageCheck className="h-5 w-5 text-primary" />
            تقييم المخزون ورأس المال المحبوس (FIFO vs AVCO Valuation)
          </h2>
          <p className="text-xs text-muted-foreground">
            مقارنة تقييم البضاعة برأس المال المرجح (AVCO) وتكلفة الاستبدال / الشراء الأخير (FIFO) والقيمة السوقية البيعية
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative w-64">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم أو الباركود أو التصنيف..."
              className="h-9 text-xs"
            />
          </div>

          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() =>
              exportToExcel(
                "تقييم-المخزون-رأس-المال",
                ["الصنف", "الباركود", "التصنيف", "الرصيد", "الوحدة", "تكلفة AVCO د.ل", "إجمالي AVCO د.ل", "تكلفة FIFO د.ل", "إجمالي FIFO د.ل", "سعر البيع د.ل", "إجمالي البيع د.ل", "فارق التكلفة د.ل", "هامش الربح %"],
                data.items.map((it: any) => [
                  it.name,
                  it.barcode || "",
                  it.category || "عام",
                  it.stock,
                  it.unit || "قطعة",
                  it.avcoUnitCostLyd,
                  it.avcoTotalCostLyd,
                  it.fifoUnitCostLyd,
                  it.fifoTotalCostLyd,
                  it.retailUnitPriceLyd,
                  it.retailTotalValueLyd,
                  it.costVarianceLyd,
                  `${it.potentialMarginPct}%`,
                ]),
              )
            }
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> تصدير إكسل
          </Button>
        </div>
      </div>

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-card border rounded-xl p-4">
          <div className="text-xs text-muted-foreground">رأس المال بالتكلفة المرجحة (AVCO)</div>
          <div className="text-xl font-bold font-mono text-foreground mt-1">
            {fmt(t.totalAvcoCostLyd)} <span className="text-xs font-normal">د.ل</span>
          </div>
          <div className="text-[11px] font-mono text-muted-foreground mt-0.5">≈ ${fmt(t.totalAvcoCostUsd)} USD</div>
        </div>

        <div className="bg-card border rounded-xl p-4">
          <div className="text-xs text-muted-foreground">رأس المال بأحدث شراء (FIFO)</div>
          <div className="text-xl font-bold font-mono text-blue-600 mt-1">
            {fmt(t.totalFifoCostLyd)} <span className="text-xs font-normal">د.ل</span>
          </div>
          <div className="text-[11px] font-mono text-muted-foreground mt-0.5">≈ ${fmt(t.totalFifoCostUsd)} USD</div>
        </div>

        <div className="bg-card border rounded-xl p-4">
          <div className="text-xs text-muted-foreground">القيمة البيعية السوقية الكلية</div>
          <div className="text-xl font-bold font-mono text-primary mt-1">
            {fmt(t.totalRetailValueLyd)} <span className="text-xs font-normal">د.ل</span>
          </div>
          <div className="text-[11px] font-mono text-muted-foreground mt-0.5">≈ ${fmt(t.totalRetailValueUsd)} USD</div>
        </div>

        <div className="bg-card border rounded-xl p-4">
          <div className="text-xs text-muted-foreground">هامش الربح المتوقع في المخزن</div>
          <div className="text-xl font-bold font-mono text-emerald-600 mt-1">
            {fmt(t.totalPotentialProfitLyd)} <span className="text-xs font-normal">د.ل</span>
          </div>
          <div className="text-[11px] font-semibold text-emerald-700 mt-0.5">هامش ربح إجمالي {t.overallMarginPct}%</div>
        </div>

        <div className="bg-card border rounded-xl p-4">
          <div className="text-xs text-muted-foreground">فارق التكلفة (FIFO - AVCO)</div>
          <div className={`text-xl font-bold font-mono mt-1 ${t.capitalVarianceLyd >= 0 ? "text-amber-600" : "text-purple-600"}`}>
            {t.capitalVarianceLyd >= 0 ? `+${fmt(t.capitalVarianceLyd)}` : fmt(t.capitalVarianceLyd)}{" "}
            <span className="text-xs font-normal">د.ل</span>
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {t.capitalVarianceLyd >= 0 ? "ارتفاع تكلفة التوريدات الأخيرة" : "انخفاض تكلفة التوريدات الأخيرة"}
          </div>
        </div>
      </div>

      {/* Items Detailed Table */}
      <div className="border rounded-xl overflow-hidden bg-card shadow-sm">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30">
              <TableHead className="text-right">الصنف</TableHead>
              <TableHead className="text-center">التصنيف</TableHead>
              <TableHead className="text-center font-mono">الرصيد</TableHead>
              <TableHead className="text-center font-mono">تكلفة AVCO (قطعة)</TableHead>
              <TableHead className="text-center font-mono">تكلفة FIFO (قطعة)</TableHead>
              <TableHead className="text-center font-mono">سعر البيع (قطعة)</TableHead>
              <TableHead className="text-center font-mono font-semibold">إجمالي AVCO</TableHead>
              <TableHead className="text-center font-mono font-semibold text-blue-600">إجمالي FIFO</TableHead>
              <TableHead className="text-center font-mono font-bold text-primary">القيمة البيعية</TableHead>
              <TableHead className="text-center font-mono">فارق التكلفة</TableHead>
              <TableHead className="text-center font-mono font-bold text-emerald-600">هامش الربح</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredItems.length === 0 ? (
              <TableRow><TableCell colSpan={11}><Empty text="لا توجد أصناف تطابق البحث أو الرصيد صفر" /></TableCell></TableRow>
            ) : (
              filteredItems.map((item: any) => (
                <TableRow key={item.id} className="hover:bg-muted/40">
                  <TableCell>
                    <div className="font-semibold text-foreground">{item.name}</div>
                    {item.barcode && <div className="text-xs font-mono text-muted-foreground">{item.barcode}</div>}
                  </TableCell>
                  <TableCell className="text-center text-xs">{item.category}</TableCell>
                  <TableCell className="text-center font-mono font-bold">{fmt(item.stock)} {item.unit}</TableCell>
                  <TableCell className="text-center font-mono text-xs">{fmt(item.avcoUnitCostLyd)} د.ل</TableCell>
                  <TableCell className="text-center font-mono text-xs text-blue-600">{fmt(item.fifoUnitCostLyd)} د.ل</TableCell>
                  <TableCell className="text-center font-mono text-xs">{fmt(item.retailUnitPriceLyd)} د.ل</TableCell>
                  <TableCell className="text-center font-mono font-semibold">{fmt(item.avcoTotalCostLyd)} د.ل</TableCell>
                  <TableCell className="text-center font-mono font-semibold text-blue-600">{fmt(item.fifoTotalCostLyd)} د.ل</TableCell>
                  <TableCell className="text-center font-mono font-bold text-primary">{fmt(item.retailTotalValueLyd)} د.ل</TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    <span className={item.costVarianceLyd >= 0 ? "text-amber-600" : "text-purple-600"}>
                      {item.costVarianceLyd >= 0 ? `+${fmt(item.costVarianceLyd)}` : fmt(item.costVarianceLyd)} د.ل
                    </span>
                  </TableCell>
                  <TableCell className="text-center font-mono font-bold text-emerald-600">
                    {fmt(item.potentialMarginPct)}%
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
