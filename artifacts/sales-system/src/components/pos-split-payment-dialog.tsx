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
import {
  CreditCard,
  Banknote,
  Send,
  FileCheck2,
  Trash2,
  Plus,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";

export interface PaymentLine {
  paymentMethod: "CASH" | "BANK_CARD" | "BANK_TRANSFER" | "CERTIFIED_CHECK";
  amountLyd: number;
  referenceNumber?: string;
}

const methodNames: Record<string, { label: string; icon: any }> = {
  CASH: { label: "نقدي", icon: Banknote },
  BANK_CARD: { label: "بطاقة مصرفية", icon: CreditCard },
  BANK_TRANSFER: { label: "حوالة مصرفية", icon: Send },
  CERTIFIED_CHECK: { label: "صك مصدق", icon: FileCheck2 },
};

export function POSSplitPaymentDialog({
  open,
  onOpenChange,
  totalLyd,
  currentPaidLyd,
  initialLines,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  totalLyd: number;
  currentPaidLyd: number;
  initialLines?: PaymentLine[] | null;
  onConfirm: (lines: PaymentLine[]) => void;
}) {
  const [lines, setLines] = useState<PaymentLine[]>([
    { paymentMethod: "CASH", amountLyd: currentPaidLyd > 0 ? currentPaidLyd : totalLyd },
  ]);

  useEffect(() => {
    if (open) {
      setLines(initialLines?.length ? initialLines : [
        { paymentMethod: "CASH", amountLyd: currentPaidLyd > 0 ? currentPaidLyd : totalLyd },
      ]);
    }
  }, [open, totalLyd, currentPaidLyd, initialLines]);

  const totalPaid = useMemo(() => {
    return Math.round(lines.reduce((s, l) => s + (l.amountLyd || 0), 0) * 100) / 100;
  }, [lines]);

  const remaining = Math.round((totalLyd - totalPaid) * 100) / 100;

  const updateLine = (idx: number, patch: Partial<PaymentLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  const removeLine = (idx: number) => {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const addLine = (method: PaymentLine["paymentMethod"] = "BANK_CARD") => {
    const amt = remaining > 0 ? remaining : 0;
    setLines((prev) => [...prev, { paymentMethod: method, amountLyd: amt }]);
  };

  const handleFillRemaining = (idx: number) => {
    const others = lines.reduce((s, l, i) => (i === idx ? s : s + (l.amountLyd || 0)), 0);
    const needed = Math.max(0, Math.round((totalLyd - others) * 100) / 100);
    updateLine(idx, { amountLyd: needed });
  };

  const handleApplySplitEvenly = () => {
    const half = Math.round((totalLyd / 2) * 100) / 100;
    const secondHalf = Math.round((totalLyd - half) * 100) / 100;
    setLines([
      { paymentMethod: "CASH", amountLyd: half },
      { paymentMethod: "BANK_CARD", amountLyd: secondHalf },
    ]);
  };

  const handleConfirm = () => {
    const validLines = lines.filter((l) => l.amountLyd > 0);
    onConfirm(validLines);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[540px]" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-bold text-lg text-primary">
            <CreditCard className="h-5 w-5 text-primary" />
            الدفع المجزأ (Split Tender) — إجمالي: {totalLyd.toLocaleString("ar-LY")} د.ل
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Quick presets */}
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="text-muted-foreground self-center me-1">توزيع سريع:</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={handleApplySplitEvenly}
            >
              مناصفة (50% نقدي + 50% بطاقة)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() =>
                setLines([{ paymentMethod: "BANK_CARD", amountLyd: totalLyd }])
              }
            >
              كامل المبلغ بطاقة
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() =>
                setLines([{ paymentMethod: "CASH", amountLyd: totalLyd }])
              }
            >
              كامل المبلغ نقدي
            </Button>
          </div>

          {/* Payment Lines */}
          <div className="space-y-2.5 max-h-[280px] overflow-y-auto pe-1">
            {lines.map((line, idx) => {
              const Icon = methodNames[line.paymentMethod]?.icon || Banknote;
              return (
                <div
                  key={idx}
                  className="flex flex-wrap items-center gap-2 p-2 rounded-lg border bg-card text-card-foreground shadow-2xs"
                >
                  <div className="flex items-center gap-1.5 min-w-[140px]">
                    <Icon className="h-4 w-4 text-primary shrink-0" />
                    <select
                      value={line.paymentMethod}
                      onChange={(e) =>
                        updateLine(idx, {
                          paymentMethod: e.target.value as PaymentLine["paymentMethod"],
                        })
                      }
                      className="text-xs font-semibold bg-background border rounded px-1.5 py-1"
                    >
                      <option value="CASH">نقدي</option>
                      <option value="BANK_CARD">بطاقة مصرفية</option>
                      <option value="BANK_TRANSFER">حوالة مصرفية</option>
                      <option value="CERTIFIED_CHECK">صك مصدق</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-1.5 flex-1 min-w-[120px]">
                    <NumericInput
                      value={line.amountLyd}
                      onChange={(val) => updateLine(idx, { amountLyd: val })}
                      className="h-8 text-xs font-mono font-bold"
                      placeholder="0.00"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-[11px] text-primary whitespace-nowrap"
                      onClick={() => handleFillRemaining(idx)}
                      title="ملء المتبقي"
                    >
                      المتبقي
                    </Button>
                  </div>

                  {line.paymentMethod !== "CASH" && (
                    <Input
                      value={line.referenceNumber || ""}
                      onChange={(e) =>
                        updateLine(idx, { referenceNumber: e.target.value })
                      }
                      placeholder="رقم الإيصال / المرجع (اختياري)"
                      className="h-8 text-xs flex-1 min-w-[130px]"
                    />
                  )}

                  {lines.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-rose-500 hover:text-rose-700 hover:bg-rose-50"
                      onClick={() => removeLine(idx)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Add Line button */}
          <div className="flex justify-between items-center pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => addLine("BANK_CARD")}
              className="text-xs gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              إضافة طريقة دفع أخرى
            </Button>
          </div>

          {/* Summary status */}
          <div className="p-3 bg-muted/60 rounded-lg border text-xs space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">إجمالي الفاتورة:</span>
              <span className="font-mono font-bold">
                {totalLyd.toLocaleString("ar-LY")} د.ل
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">مجموع المدفوع:</span>
              <span className="font-mono font-bold text-emerald-600">
                {totalPaid.toLocaleString("ar-LY")} د.ل
              </span>
            </div>
            <div className="flex justify-between border-t pt-1.5 font-bold">
              <span>المتبقي (آجل):</span>
              <span
                className={`font-mono ${
                  remaining > 0 ? "text-amber-600" : "text-emerald-600"
                }`}
              >
                {remaining.toLocaleString("ar-LY")} د.ل
              </span>
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            إلغاء
          </Button>
          <Button
            type="button"
            onClick={handleConfirm}
            className="bg-primary hover:bg-primary/90 text-white font-bold gap-1.5"
          >
            <CheckCircle2 className="h-4 w-4" />
            اعتماد طرق الدفع
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
