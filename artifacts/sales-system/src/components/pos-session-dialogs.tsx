import React, { useState, useEffect, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { NumericInput } from "@/components/numeric-input";
import { useToast } from "@/hooks/use-toast";
import {
  Coins,
  ArrowDownCircle,
  ArrowUpCircle,
  Lock,
  Unlock,
  AlertTriangle,
  CheckCircle2,
  TrendingDown,
  TrendingUp,
  Receipt,
  User,
  Clock,
  Wallet,
} from "lucide-react";

async function apiFetch<T = unknown>(
  path: string,
  options?: RequestInit,
): Promise<T> {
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

export interface POSSessionInfo {
  id: number;
  sessionNumber: string;
  cashierUserId: number;
  cashierName: string;
  vaultId: number;
  status: "opened" | "closed";
  openingFloatLyd: number;
  openedAt: string;
  closedAt?: string | null;
  cashSalesLyd: number;
  cashRefundsLyd: number;
  cashInLyd: number;
  cashOutLyd: number;
  expectedCashLyd: number;
  countedCashLyd: number;
  differenceLyd: number;
  denominationsJson: string;
  closingNotes: string;
}

export interface POSLiveMetrics {
  session: POSSessionInfo;
  openingFloatLyd: number;
  cashSalesLyd: number;
  cashRefundsLyd: number;
  cashInLyd: number;
  cashOutLyd: number;
  expectedCashLyd: number;
  cardSalesLyd: number;
  transferSalesLyd: number;
  checkSalesLyd: number;
  invoiceCount: number;
}

/* ──────────────────────────────────────────────────────────── */
/* 1. Modal: Open POS Shift Session (العهدة الافتتاحية)          */
/* ──────────────────────────────────────────────────────────── */
export function POSShiftOpenDialog({
  open,
  onOpenChange,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}) {
  const [openingFloatLyd, setOpeningFloatLyd] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const handleOpen = async () => {
    setLoading(true);
    try {
      await apiFetch("/api/register/sessions/open", {
        method: "POST",
        body: JSON.stringify({ openingFloatLyd }),
      });
      toast({
        title: "تم فتح الوردية بنجاح",
        description: `العهدة الافتتاحية المسجلة: ${openingFloatLyd.toLocaleString("ar-LY")} د.ل`,
      });
      onOpenChange(false);
      onSuccess();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "فشل فتح الوردية",
        description: err?.data?.error || "حدث خطأ غير متوقع",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-primary font-bold text-lg">
            <Unlock className="h-5 w-5 text-emerald-600" />
            افتتاح وردية نقطة البيع (فتح الدرج)
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-300">
            أدخل مبلغ العهدة النقدية الموجودة في درج الكاشير عند بدء العمل. سيتم
            احتساب هذا المبلغ تلقائياً ضمن النقد المتوقع عند إغلاق الوردية.
          </div>

          <div className="space-y-2">
            <label className="text-sm font-semibold text-foreground">
              مبلغ العهدة الافتتاحية (د.ل):
            </label>
            <NumericInput
              value={openingFloatLyd}
              onChange={setOpeningFloatLyd}
              className="text-lg font-mono font-bold h-11"
              placeholder="0.00"
              autoFocus
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <span className="text-xs text-muted-foreground self-center me-1">
              قيم سريعة:
            </span>
            {[0, 50, 100, 200, 500].map((val) => (
              <Button
                key={val}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs font-mono"
                onClick={() => setOpeningFloatLyd(val)}
              >
                {val} د.ل
              </Button>
            ))}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            إلغاء
          </Button>
          <Button
            type="button"
            onClick={handleOpen}
            disabled={loading}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-2"
          >
            <Unlock className="h-4 w-4" />
            {loading ? "جاري الفتح..." : "بدء الوردية والبيع"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ──────────────────────────────────────────────────────────── */
/* 2. Modal: Cash In / Cash Out (إيداع / سحب نقدية)              */
/* ──────────────────────────────────────────────────────────── */
export function POSCashMoveDialog({
  open,
  onOpenChange,
  session,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session?: POSSessionInfo | null;
  onSuccess: () => void;
}) {
  const [type, setType] = useState<"IN" | "OUT">("IN");
  const [amountLyd, setAmountLyd] = useState<number>(0);
  const [reason, setReason] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const quickReasonsIn = ["تغذية فكة إضافية", "إيداع نقدي إضافي", "استرداد سلفة"];
  const quickReasonsOut = ["مصروف نثريات طارئ", "شراء ضيافة ومستلزمات", "سحب نقدية للخزينة", "دفعة مورد نقدية"];

  const handleSubmit = async () => {
    if (!session?.id) return;
    if (amountLyd <= 0) {
      toast({ variant: "destructive", title: "المبلغ يجب أن يكون أكبر من صفر" });
      return;
    }
    if (!reason.trim()) {
      toast({ variant: "destructive", title: "يرجى كتابة سبب الحركة النقدية" });
      return;
    }

    setLoading(true);
    try {
      await apiFetch(`/api/register/sessions/${session.id}/cash-move`, {
        method: "POST",
        body: JSON.stringify({ type, amountLyd, reason: reason.trim() }),
      });
      toast({
        title: type === "IN" ? "تم تسجيل الإيداع النقدي" : "تم تسجيل السحب النقدي",
        description: `المبلغ: ${amountLyd.toLocaleString("ar-LY")} د.ل — ${reason}`,
      });
      setAmountLyd(0);
      setReason("");
      onOpenChange(false);
      onSuccess();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "فشل تسجيل الحركة النقدية",
        description: err?.data?.error || "حدث خطأ غير متوقع",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-bold text-lg">
            <Coins className="h-5 w-5 text-amber-600" />
            حركة نقدية بالدرج — وردية ({session?.sessionNumber || "—"})
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Toggle Type */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-muted rounded-lg">
            <button
              type="button"
              className={`flex items-center justify-center gap-2 py-2 rounded-md font-bold text-sm transition-all ${
                type === "IN"
                  ? "bg-emerald-600 text-white shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setType("IN")}
            >
              <ArrowDownCircle className="h-4 w-4" />
              إيداع نقدية (CASH IN)
            </button>
            <button
              type="button"
              className={`flex items-center justify-center gap-2 py-2 rounded-md font-bold text-sm transition-all ${
                type === "OUT"
                  ? "bg-rose-600 text-white shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={() => setType("OUT")}
            >
              <ArrowUpCircle className="h-4 w-4" />
              سحب نقدية (CASH OUT)
            </button>
          </div>

          {/* Amount */}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-foreground">
              المبلغ (د.ل):
            </label>
            <NumericInput
              value={amountLyd}
              onChange={setAmountLyd}
              className="text-lg font-mono font-bold h-10"
              placeholder="0.00"
              autoFocus
            />
          </div>

          {/* Reason */}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-foreground">
              سبب الحركة:
            </label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="اكتب سبب الحركة..."
              className="text-sm"
            />
          </div>

          {/* Quick Reasons */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            <span className="text-[11px] text-muted-foreground self-center me-1">
              اقتراحات سريعة:
            </span>
            {(type === "IN" ? quickReasonsIn : quickReasonsOut).map((qr) => (
              <button
                key={qr}
                type="button"
                className="text-[11px] bg-secondary hover:bg-secondary/80 text-secondary-foreground px-2 py-1 rounded-md border"
                onClick={() => setReason(qr)}
              >
                {qr}
              </button>
            ))}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            إلغاء
          </Button>
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={loading || amountLyd <= 0}
            className={
              type === "IN"
                ? "bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                : "bg-rose-600 hover:bg-rose-700 text-white font-bold"
            }
          >
            {loading ? "جاري الحفظ..." : "تأكيد الحركة النقدية"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ──────────────────────────────────────────────────────────── */
/* 3. Modal: Close POS Shift Session (إغلاق الوردية وجرد الفئات) */
/* ──────────────────────────────────────────────────────────── */
export function POSShiftCloseDialog({
  open,
  onOpenChange,
  session,
  liveMetrics,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session?: POSSessionInfo | null;
  liveMetrics?: POSLiveMetrics | null;
  onSuccess: () => void;
}) {
  // Libyan currency denominations count
  const [denoms, setDenoms] = useState<Record<string, number>>({
    "50": 0,
    "20": 0,
    "10": 0,
    "5": 0,
    "1": 0,
    "0.5": 0,
  });
  const [closingNotes, setClosingNotes] = useState("");
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const countedCashLyd = useMemo(() => {
    return (
      (denoms["50"] || 0) * 50 +
      (denoms["20"] || 0) * 20 +
      (denoms["10"] || 0) * 10 +
      (denoms["5"] || 0) * 5 +
      (denoms["1"] || 0) * 1 +
      (denoms["0.5"] || 0) * 0.5
    );
  }, [denoms]);

  const expectedCashLyd = Number(liveMetrics?.expectedCashLyd || 0);
  const differenceLyd = Math.round((countedCashLyd - expectedCashLyd) * 100) / 100;

  const updateDenom = (denomKey: string, count: number) => {
    setDenoms((prev) => ({
      ...prev,
      [denomKey]: Math.max(0, count || 0),
    }));
  };

  const handleClose = async () => {
    if (!session?.id) return;
    setLoading(true);
    try {
      await apiFetch(`/api/register/sessions/${session.id}/close`, {
        method: "POST",
        body: JSON.stringify({
          countedCashLyd,
          denominations: denoms,
          closingNotes,
        }),
      });
      toast({
        title: "تم إغلاق الوردية بنجاح",
        description: `المتوقع: ${expectedCashLyd.toLocaleString("ar-LY")} د.ل — الفعلي: ${countedCashLyd.toLocaleString("ar-LY")} د.ل — الفارق: ${differenceLyd >= 0 ? "+" : ""}${differenceLyd.toLocaleString("ar-LY")} د.ل`,
      });
      onOpenChange(false);
      onSuccess();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "فشل إغلاق الوردية",
        description: err?.data?.error || "حدث خطأ أثناء الإغلاق",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[620px] max-h-[92vh] overflow-y-auto" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-bold text-lg text-primary">
            <Lock className="h-5 w-5 text-rose-600" />
            إغلاق وردية نقطة البيع وجرد الدرج — ({session?.sessionNumber || "—"})
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1 text-sm">
          {/* Shift Summary Card */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 bg-muted/60 p-3 rounded-lg border">
            <div>
              <span className="text-xs text-muted-foreground block">العهدة الافتتاحية:</span>
              <span className="font-mono font-bold">
                {Number(liveMetrics?.openingFloatLyd || 0).toLocaleString("ar-LY")} د.ل
              </span>
            </div>
            <div>
              <span className="text-xs text-muted-foreground block">مبيعات نقدية (+):</span>
              <span className="font-mono font-bold text-emerald-600">
                +{Number(liveMetrics?.cashSalesLyd || 0).toLocaleString("ar-LY")} د.ل
              </span>
            </div>
            <div>
              <span className="text-xs text-muted-foreground block">مرتجعات نقدية (-):</span>
              <span className="font-mono font-bold text-rose-600">
                -{Number(liveMetrics?.cashRefundsLyd || 0).toLocaleString("ar-LY")} د.ل
              </span>
            </div>
            <div>
              <span className="text-xs text-muted-foreground block">إيداعات نقدية (+):</span>
              <span className="font-mono font-bold text-emerald-700">
                +{Number(liveMetrics?.cashInLyd || 0).toLocaleString("ar-LY")} د.ل
              </span>
            </div>
            <div>
              <span className="text-xs text-muted-foreground block">سحوبات نقدية (-):</span>
              <span className="font-mono font-bold text-rose-700">
                -{Number(liveMetrics?.cashOutLyd || 0).toLocaleString("ar-LY")} د.ل
              </span>
            </div>
            <div className="bg-background/80 p-1.5 rounded border">
              <span className="text-xs font-semibold text-primary block">النقد المتوقع بالدرج:</span>
              <span className="font-mono font-extrabold text-base text-primary">
                {expectedCashLyd.toLocaleString("ar-LY")} د.ل
              </span>
            </div>
          </div>

          {/* Denomination Counter Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-xs flex items-center gap-1.5">
                <Coins className="h-4 w-4 text-amber-600" />
                جرد الفئات النقدية بالدرج:
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 text-xs text-primary"
                onClick={() =>
                  setDenoms({ "50": 0, "20": 0, "10": 0, "5": 0, "1": 0, "0.5": 0 })
                }
              >
                تصفير العداد
              </Button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {[
                { key: "50", label: "50 د.ل (ورقة)", mult: 50 },
                { key: "20", label: "20 د.ل (ورقة)", mult: 20 },
                { key: "10", label: "10 د.ل (ورقة)", mult: 10 },
                { key: "5", label: "5 د.ل (ورقة)", mult: 5 },
                { key: "1", label: "1 د.ل (ورقة/قطعة)", mult: 1 },
                { key: "0.5", label: "0.5 د.ل (نصف)", mult: 0.5 },
              ].map(({ key, label, mult }) => (
                <div
                  key={key}
                  className="flex flex-col p-2 rounded-md border bg-card text-card-foreground shadow-xs"
                >
                  <span className="text-[11px] font-semibold text-muted-foreground mb-1">
                    {label}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <NumericInput
                      allowDecimals={false}
                      value={denoms[key] || 0}
                      onChange={(cnt) => updateDenom(key, cnt)}
                      className="h-8 text-xs font-mono font-bold text-center"
                      placeholder="0"
                    />
                    <span className="text-[11px] font-mono text-muted-foreground whitespace-nowrap">
                      = {((denoms[key] || 0) * mult).toLocaleString("ar-LY")}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Real-time Variance Box */}
          <div
            className={`p-3 rounded-lg border flex flex-col sm:flex-row items-center justify-between gap-3 ${
              Math.abs(differenceLyd) <= 0.005
                ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200"
                : differenceLyd < -0.005
                ? "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200"
                : "bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-800 text-blue-900 dark:text-blue-200"
            }`}
          >
            <div>
              <span className="text-xs block text-muted-foreground">النقد الفعلي المحسوب:</span>
              <span className="font-mono font-bold text-lg">
                {countedCashLyd.toLocaleString("ar-LY")} د.ل
              </span>
            </div>

            <div className="flex items-center gap-2">
              {Math.abs(differenceLyd) <= 0.005 ? (
                <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white text-xs py-1 px-2.5 gap-1.5 font-bold">
                  <CheckCircle2 className="h-4 w-4" />
                  الدرج متطابق تماماً (الفارق 0.00 د.ل)
                </Badge>
              ) : differenceLyd < -0.005 ? (
                <Badge className="bg-rose-600 hover:bg-rose-600 text-white text-xs py-1 px-2.5 gap-1.5 font-bold">
                  <TrendingDown className="h-4 w-4" />
                  عجز في الدرج ({differenceLyd.toLocaleString("ar-LY")} د.ل)
                </Badge>
              ) : (
                <Badge className="bg-blue-600 hover:bg-blue-600 text-white text-xs py-1 px-2.5 gap-1.5 font-bold">
                  <TrendingUp className="h-4 w-4" />
                  فائض في الدرج (+{differenceLyd.toLocaleString("ar-LY")} د.ل)
                </Badge>
              )}
            </div>
          </div>

          {/* Notes */}
          <div className="space-y-1">
            <label className="text-xs font-semibold text-foreground">
              ملاحظات الإغلاق والتسليم:
            </label>
            <Input
              value={closingNotes}
              onChange={(e) => setClosingNotes(e.target.value)}
              placeholder="أي ملاحظات حول الوردية أو الفروقات..."
              className="text-xs"
            />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            إلغاء
          </Button>
          <Button
            type="button"
            onClick={handleClose}
            disabled={loading}
            className="bg-rose-600 hover:bg-rose-700 text-white font-bold gap-2"
          >
            <Lock className="h-4 w-4" />
            {loading ? "جاري الإغلاق..." : "تأكيد إغلاق الوردية وترحيل الفارق"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ──────────────────────────────────────────────────────────── */
/* 4. Bar: POS Session Status Pill & Controls Bar                */
/* ──────────────────────────────────────────────────────────── */
export function POSSessionStatusBanner({
  session,
  liveMetrics,
  onOpenShift,
  onCashMove,
  onCloseShift,
}: {
  session?: POSSessionInfo | null;
  liveMetrics?: POSLiveMetrics | null;
  onOpenShift: () => void;
  onCashMove: () => void;
  onCloseShift: () => void;
}) {
  if (!session) {
    return (
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-lg text-amber-900 dark:text-amber-200">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0" />
          <div className="text-xs">
            <span className="font-bold block text-sm">
              لا توجد وردية مفتوحة حالياً للكاشير
            </span>
            <span>
              يرجى فتح وردية نقطة البيع وتحديد العهدة الافتتاحية لتمكين البيع وإدارة
              الدرج النقدي.
            </span>
          </div>
        </div>
        <Button
          type="button"
          onClick={onOpenShift}
          className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold gap-1.5 h-8 shrink-0"
        >
          <Unlock className="h-3.5 w-3.5" />
          افتتاح الوردية (العهدة النقدية)
        </Button>
      </div>
    );
  }

  const expected = liveMetrics?.expectedCashLyd ?? session.openingFloatLyd;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-card border rounded-lg shadow-2xs text-xs">
      <div className="flex flex-wrap items-center gap-2 sm:gap-4">
        {/* Active badge */}
        <div className="flex items-center gap-1.5">
          <span className="relative flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
          </span>
          <span className="font-bold text-foreground">
            {session.sessionNumber}
          </span>
        </div>

        {/* Cashier */}
        <div className="flex items-center gap-1 text-muted-foreground">
          <User className="h-3.5 w-3.5" />
          <span>{session.cashierName}</span>
        </div>

        {/* Float */}
        <div className="hidden sm:flex items-center gap-1 text-muted-foreground">
          <span>العهدة:</span>
          <span className="font-mono font-bold text-foreground">
            {session.openingFloatLyd.toLocaleString("ar-LY")} د.ل
          </span>
        </div>

        {/* Expected Cash in Till */}
        <div className="flex items-center gap-1 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
          <Wallet className="h-3.5 w-3.5" />
          <span className="text-[11px] font-medium">نقد بالدرج:</span>
          <span className="font-mono font-bold">
            {Number(expected).toLocaleString("ar-LY")} د.ل
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCashMove}
          className="h-7 text-xs gap-1"
          title="تسجيل إيداع أو سحب نقدية من الدرج (F7)"
        >
          <Coins className="h-3.5 w-3.5 text-amber-600" />
          حركة نقدية (F7)
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCloseShift}
          className="h-7 text-xs gap-1 text-rose-600 hover:text-rose-700 hover:bg-rose-50 border-rose-200"
          title="إغلاق الوردية وجرد الدرج (F12)"
        >
          <Lock className="h-3.5 w-3.5" />
          إغلاق الوردية (F12)
        </Button>
      </div>
    </div>
  );
}
