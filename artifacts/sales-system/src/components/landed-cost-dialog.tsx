import React, { useState, useMemo, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Calculator, ArrowRightLeft, DollarSign, Check, Layers } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export interface PurchaseItemLine {
  id: number;
  productId: number;
  productName?: string;
  quantity: number;
  unitCostLyd: number;
  totalLyd?: number;
}

export interface LandedCostDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  purchaseInvoiceId: number;
  items: PurchaseItemLine[];
  onSuccess?: () => void;
}

export function LandedCostDialog({
  open,
  onOpenChange,
  purchaseInvoiceId,
  items,
  onSuccess,
}: LandedCostDialogProps) {
  const { toast } = useToast();
  const [shippingLyd, setShippingLyd] = useState<number>(0);
  const [customsLyd, setCustomsLyd] = useState<number>(0);
  const [clearanceLyd, setClearanceLyd] = useState<number>(0);
  const [costType, setCostType] = useState<string>("شحن بحري وجوي");
  const [method, setMethod] = useState<"by_value" | "by_quantity">("by_value");
  const [selectedVaultId, setSelectedVaultId] = useState<string>("none");
  const [vaults, setVaults] = useState<{ id: number; name: string; balance: number }[]>([]);
  const [notes, setNotes] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (open) {
      // Fetch vaults
      const token = localStorage.getItem("token");
      fetch("/api/vaults", {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
        .then((r) => (r.ok ? r.json() : []))
        .then((data) => setVaults(Array.isArray(data) ? data : []))
        .catch(() => setVaults([]));
    }
  }, [open]);

  const totalExtraCost = useMemo(() => {
    return (
      (Number(shippingLyd) || 0) +
      (Number(customsLyd) || 0) +
      (Number(clearanceLyd) || 0)
    );
  }, [shippingLyd, customsLyd, clearanceLyd]);

  const invoiceSubtotal = useMemo(() => {
    return items.reduce((sum, i) => sum + (i.totalLyd || i.quantity * i.unitCostLyd), 0);
  }, [items]);

  const totalQuantity = useMemo(() => {
    return items.reduce((sum, i) => sum + Number(i.quantity || 1), 0);
  }, [items]);

  // Distribution Engine with Certified Penny-Rounding Safeguard
  const calculatedLines = useMemo(() => {
    if (totalExtraCost <= 0 || items.length === 0) {
      return items.map((item) => ({
        ...item,
        allocatedCost: 0,
        newUnitCost: item.unitCostLyd,
      }));
    }

    let runningAllocated = 0;
    return items.map((item, index) => {
      const isLast = index === items.length - 1;
      let allocated = 0;
      const lineVal = item.totalLyd || item.quantity * item.unitCostLyd;

      if (isLast) {
        // Last item absorbs penny rounding difference
        allocated = Math.round((totalExtraCost - runningAllocated) * 100) / 100;
      } else {
        if (method === "by_value") {
          const ratio = invoiceSubtotal > 0 ? lineVal / invoiceSubtotal : 1 / items.length;
          allocated = Math.round(ratio * totalExtraCost * 100) / 100;
        } else {
          const ratio = totalQuantity > 0 ? item.quantity / totalQuantity : 1 / items.length;
          allocated = Math.round(ratio * totalExtraCost * 100) / 100;
        }
        runningAllocated += allocated;
      }

      const extraPerUnit = item.quantity > 0 ? allocated / item.quantity : 0;
      const newUnitCost = Math.round((item.unitCostLyd + extraPerUnit) * 100) / 100;

      return {
        ...item,
        allocatedCost: allocated,
        newUnitCost,
      };
    });
  }, [items, totalExtraCost, method, invoiceSubtotal, totalQuantity]);

  const handleApply = async () => {
    if (totalExtraCost <= 0) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى إدخال مبالغ التكاليف الإضافية" });
      return;
    }

    setIsSubmitting(true);
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`/api/purchases/${purchaseInvoiceId}/landed-costs`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          costType: costType.trim(),
          amountLyd: totalExtraCost,
          allocationMethod: method,
          vaultId: selectedVaultId !== "none" ? Number(selectedVaultId) : undefined,
          notes: notes.trim(),
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "فشل توزيع تكاليف الشحن والجمارك");
      }

      toast({
        title: "تم توزيع التكاليف الإضافية بنجاح",
        description: `تم توزيع ${totalExtraCost.toFixed(2)} د.ل على ${items.length} أصناف وتحديث متوسط التكلفة (AVCO)`,
      });

      onOpenChange(false);
      if (onSuccess) onSuccess();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err.message,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <Calculator className="h-5 w-5 text-primary" />
            توزيع تكاليف الشحن والجمارك (Landed Costs) — فاتورة مشتريات #{purchaseInvoiceId}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2 text-xs">
          {/* Cost Inputs Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-muted/40 p-3 rounded-xl border">
            <div>
              <Label className="text-[11px] font-bold">مصاريف الشحن والنقل (د.ل):</Label>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="0.00"
                value={shippingLyd || ""}
                onChange={(e) => setShippingLyd(parseFloat(e.target.value) || 0)}
                className="h-8 text-xs font-mono font-bold mt-1"
              />
            </div>
            <div>
              <Label className="text-[11px] font-bold">الرسوم الجمركية والضرائب (د.ل):</Label>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="0.00"
                value={customsLyd || ""}
                onChange={(e) => setCustomsLyd(parseFloat(e.target.value) || 0)}
                className="h-8 text-xs font-mono font-bold mt-1"
              />
            </div>
            <div>
              <Label className="text-[11px] font-bold">التخليص والمناولة والتأمين (د.ل):</Label>
              <Input
                type="number"
                min="0"
                step="any"
                placeholder="0.00"
                value={clearanceLyd || ""}
                onChange={(e) => setClearanceLyd(parseFloat(e.target.value) || 0)}
                className="h-8 text-xs font-mono font-bold mt-1"
              />
            </div>
          </div>

          {/* Allocation Settings */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <Label className="text-[11px] font-bold">بيان نوع التكلفة:</Label>
              <Select value={costType} onValueChange={setCostType}>
                <SelectTrigger className="h-8 text-xs mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="شحن بحري وجوي">شحن بحري وجوي</SelectItem>
                  <SelectItem value="جمارك ومناولة ميناء">جمارك ومناولة ميناء</SelectItem>
                  <SelectItem value="نقل وتوزيع داخلي">نقل وتوزيع داخلي</SelectItem>
                  <SelectItem value="تأمين وتخليص جمركي">تأمين وتخليص جمركي</SelectItem>
                  <SelectItem value="أخرى">أخرى</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-[11px] font-bold">طريقة التوزيع (Allocation Method):</Label>
              <Select value={method} onValueChange={(v: any) => setMethod(v)}>
                <SelectTrigger className="h-8 text-xs mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="by_value">نسبة وتناسب حسب القيمة (By Value)</SelectItem>
                  <SelectItem value="by_quantity">بالتساوي حسب الكمية (By Quantity)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-[11px] font-bold">الصرف من الخزينة (اختياري):</Label>
              <Select value={selectedVaultId} onValueChange={setSelectedVaultId}>
                <SelectTrigger className="h-8 text-xs mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">بدون خصم نقدي من الخزينة</SelectItem>
                  {vaults.map((v) => (
                    <SelectItem key={v.id} value={String(v.id)}>
                      {v.name} ({Number(v.balance).toFixed(2)} د.ل)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Total Impact Banner */}
          <div className="bg-primary/10 border border-primary/20 p-3 rounded-xl flex items-center justify-between">
            <div className="space-y-0.5">
              <span className="font-bold text-foreground">إجمالي التكاليف المراد تحميلها:</span>
              <div className="text-[11px] text-muted-foreground">
                طريقة التوزيع: {method === "by_value" ? "حسب قيمة البند بالفاتورة" : "حسب عدد القطع"} (مع توازن الكسور التلقائي)
              </div>
            </div>
            <span className="font-mono font-bold text-base text-primary">
              {totalExtraCost.toLocaleString("en-US", { minimumFractionDigits: 2 })} د.ل
            </span>
          </div>

          {/* Allocation Preview Table */}
          <div className="border rounded-xl overflow-hidden">
            <div className="p-2.5 bg-muted/60 font-bold border-b text-[11px] flex items-center justify-between">
              <span>معاينة توزيع التكلفة وتعديل متوسط التكلفة المرجح (AVCO):</span>
              <span className="text-muted-foreground font-mono">
                {items.length} أصناف
              </span>
            </div>
            <div className="overflow-x-auto max-h-56">
              <table className="w-full text-[11px]">
                <thead className="bg-muted/40 border-b text-muted-foreground sticky top-0">
                  <tr>
                    <th className="p-2 text-right">الصنف</th>
                    <th className="p-2 text-center">الكمية</th>
                    <th className="p-2 text-left">التكلفة السابقة</th>
                    <th className="p-2 text-left">الحصة المحملة</th>
                    <th className="p-2 text-left text-primary font-bold">التكلفة المعدلة (AVCO)</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {calculatedLines.map((line) => (
                    <tr key={line.id} className="hover:bg-muted/20">
                      <td className="p-2 font-medium">{line.productName || `صنف #${line.productId}`}</td>
                      <td className="p-2 text-center font-mono">{line.quantity}</td>
                      <td className="p-2 text-left font-mono">{line.unitCostLyd.toFixed(2)} د.ل</td>
                      <td className="p-2 text-left font-mono text-amber-600 font-bold">
                        +{line.allocatedCost.toFixed(2)} د.ل
                      </td>
                      <td className="p-2 text-left font-mono text-primary font-black">
                        {line.newUnitCost.toFixed(2)} د.ل
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <Label className="text-xs">ملاحظات التوزيع:</Label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="بيانات بوليصة الشحن، رقم البيان الجمركي..."
              className="text-xs mt-1"
            />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0 flex-row-reverse justify-between pt-2 border-t">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            إلغاء
          </Button>
          <Button
            onClick={handleApply}
            disabled={totalExtraCost <= 0 || isSubmitting}
            className="gap-2 font-bold bg-primary"
          >
            <Check className="h-4 w-4" />
            {isSubmitting ? "جاري التوزيع..." : "اعتماد وتحديث تكلفة المخزون (AVCO)"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
