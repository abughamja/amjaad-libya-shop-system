import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessageCircle, CalendarDays, Copy } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { openWhatsApp } from "@/lib/whatsapp";

async function apiFetch<T = unknown>(path: string): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json();
  if (!res.ok) throw { data, status: res.status };
  return data as T;
}

const fmt = (n: number) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** End-of-day summary for the owner, ready to send on WhatsApp. */
export function DailySummaryCard() {
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const { toast } = useToast();
  const { data, isLoading, isError } = useQuery<any>({
    queryKey: ["daily-summary", date],
    queryFn: () => apiFetch(`/api/reports/daily-summary?date=${date}`),
    refetchInterval: 60_000,
  });

  if (isError) return null; // user lacks permission for this summary

  const rows: [string, string, string?][] = data
    ? [
        ["صافي المبيعات", `${fmt(data.netSalesLyd)} د.ل`, `$${fmt(data.netSalesUsd)}`],
        ["عدد الفواتير", String(data.invoiceCount)],
        ...(data.grossProfitLyd === undefined
          ? [] // removed by the server for users who may not see profit
          : [["مجمل الربح", `${fmt(data.grossProfitLyd)} د.ل`] as [string, string]]),
        ["المقبوضات", `${fmt(data.collectedLyd)} د.ل`],
        ["مبيعات آجلة جديدة", `${fmt(data.newCreditLyd)} د.ل`],
        ["المرتجعات", data.returnsLyd ? `${fmt(data.returnsLyd)} د.ل (${data.returnCount})` : "—"],
        ["الخصومات", data.discountLyd ? `${fmt(data.discountLyd)} د.ل` : "—"],
        ["المصروفات", `${fmt(data.expensesLyd)} د.ل`],
      ]
    : [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2 flex-wrap">
        <CardTitle className="text-base flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-primary" />
          ملخص اليوم
        </CardTitle>
        <div className="flex items-center gap-2">
          <Input type="date" className="h-8 w-40" value={date} onChange={(e) => setDate(e.target.value)} />
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1"
            disabled={!data}
            onClick={() => {
              void navigator.clipboard?.writeText(data.message);
              toast({ title: "تم نسخ الملخص" });
            }}
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            className="h-8 gap-1 bg-emerald-600 hover:bg-emerald-700"
            disabled={!data}
            title={data?.ownerPhone ? `إرسال إلى ${data.ownerPhone}` : "أضف رقم هاتف المالك من الإعدادات"}
            onClick={() => openWhatsApp(data.ownerPhone, data.message)}
          >
            <MessageCircle className="h-3.5 w-3.5" />
            إرسال للمالك
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {isLoading || !data ? (
          <div className="text-sm text-muted-foreground py-4">جاري التحميل...</div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {rows.map(([label, value, sub]) => (
                <div key={label} className="rounded-xl bg-muted/40 border border-border/60 p-3">
                  <div className="text-xs text-muted-foreground mb-1">{label}</div>
                  <div className="font-bold text-base tabular-nums text-foreground">{value}</div>
                  {sub && <div className="text-xs text-muted-foreground tabular-nums mt-0.5" dir="ltr">{sub}</div>}
                </div>
              ))}
            </div>
            {data.topProducts.length > 0 && (
              <div className="text-xs text-muted-foreground">
                الأكثر مبيعاً: {data.topProducts.map((t: any) => `${t.name} (${fmt(t.quantity)})`).join("، ")}
              </div>
            )}
            <div className="text-xs text-muted-foreground flex gap-4 flex-wrap">
              <span>إجمالي ديون العملاء: <b>{fmt(data.outstandingDebtLyd)} د.ل</b></span>
              <span>أصناف تحت الحد الأدنى: <b>{data.lowStockCount}</b></span>
              <span>سعر الدولار: <b>{data.usdRate}</b></span>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
