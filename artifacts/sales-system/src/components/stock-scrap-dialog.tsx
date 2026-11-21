import React, { useState } from "react";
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
import { Trash2, AlertTriangle } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useToast } from "@/hooks/use-toast";

export interface StockScrapModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: {
    id: number;
    name: string;
    stock: number;
    unit?: string;
    costLyd?: number;
    cost_lyd?: number;
  } | null;
  onScrapSuccess?: () => void;
}

const SCRAP_REASONS = [
  { code: "EXPIRED", label: "انتهاء تاريخ الصلاحية" },
  { code: "TRANSIT_DAMAGE", label: "تلف أثناء الشحن والنقل" },
  { code: "STORAGE_DEFECT", label: "سوء تخزين / رطوبة" },
  { code: "FACTORY_DEFECT", label: "عيب مصنعي غير قابل للإرجاع" },
  { code: "BREAKAGE", label: "كسر أو تلف داخل المعرض" },
  { code: "OTHER", label: "أخرى (تحدد في الملاحظات)" },
];

export function StockScrapDialog({
  open,
  onOpenChange,
  product,
  onScrapSuccess,
}: StockScrapModalProps) {
  const { toast } = useToast();
  const [scrapQty, setScrapQty] = useState<number>(1);
  const [reason, setReason] = useState<string>("EXPIRED");
  const [notes, setNotes] = useState<string>("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!product) return null;

  const currentStock = Number(product.stock || 0);
  const unitCost = Number(product.costLyd ?? product.cost_lyd ?? 0);
  const totalLoss = Math.round(scrapQty * unitCost * 100) / 100;
  const isValidQty = scrapQty > 0 && scrapQty <= currentStock;

  const handleExecute = async () => {
    setIsSubmitting(true);
    try {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/scraps", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          productId: product.id,
          quantity: scrapQty,
          reason,
          notes,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "فشل تسجيل الهالك");
      }

      toast({
        title: "تم تسجيل الإتلاف بنجاح",
        description: `تم إهلاك ${scrapQty} ${product.unit || "قطعة"} من "${product.name}" وتسجيل خسارة بقيمة ${totalLoss.toFixed(2)} د.ل`,
      });

      setConfirmOpen(false);
      onOpenChange(false);
      setScrapQty(1);
      setNotes("");
      if (onScrapSuccess) onScrapSuccess();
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
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-rose-600">
              <Trash2 className="h-5 w-5" />
              تسجيل إتلاف / هالك مخزني — {product.name}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="grid grid-cols-2 gap-2 bg-muted/40 p-2.5 rounded-xl border">
              <div>
                <span className="text-muted-foreground block text-[11px]">الرصيد الحالي بالمخزن:</span>
                <span className="font-mono font-bold text-foreground">
                  {currentStock} {product.unit || "قطعة"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block text-[11px]">متوسط التكلفة (AVCO):</span>
                <span className="font-mono font-bold text-foreground">
                  {unitCost.toFixed(2)} د.ل
                </span>
              </div>
            </div>

            <div>
              <Label className="text-xs font-bold">الكمية المراد إتلافها:</Label>
              <Input
                type="number"
                min="0.001"
                max={currentStock}
                step="any"
                value={scrapQty || ""}
                onChange={(e) => setScrapQty(parseFloat(e.target.value) || 0)}
                className="font-mono font-bold text-sm mt-1"
                required
              />
            </div>

            <div>
              <Label className="text-xs font-bold">سبب الإتلاف والشطب:</Label>
              <Select value={reason} onValueChange={setReason}>
                <SelectTrigger className="h-9 text-xs mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCRAP_REASONS.map((r) => (
                    <SelectItem key={r.code} value={r.code}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Total Loss Impact Banner */}
            <div className="bg-rose-500/10 border border-rose-500/30 p-3 rounded-xl flex items-center justify-between">
              <div>
                <div className="font-bold text-rose-800 dark:text-rose-300">
                  إجمالي قيمة الخسارة المحملة:
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {scrapQty} × {unitCost.toFixed(2)} د.ل (تسجل كخسائر مخزون)
                </div>
              </div>
              <div className="font-mono font-black text-base text-rose-700 dark:text-rose-400">
                {totalLoss.toLocaleString("en-US", { minimumFractionDigits: 2 })} د.ل
              </div>
            </div>

            <div>
              <Label className="text-xs">ملاحظات ومحضر الإتلاف:</Label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="رقم المحضر، سبب مفصل، اسم المشرف المعتمد..."
                className="text-xs mt-1"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0 flex-row-reverse justify-between pt-2 border-t">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              إلغاء
            </Button>
            <Button
              variant="destructive"
              disabled={!isValidQty || isSubmitting}
              onClick={() => setConfirmOpen(true)}
              className="gap-2 font-bold"
            >
              <Trash2 className="h-4 w-4" />
              تأكيد وإهلاك التالف
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Non-blocking Confirm Dialog */}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="تأكيد شطب وإهلاك البضاعة التالفة"
        description={`هل أنت متأكد من شطب ${scrapQty} ${product.unit || "قطعة"} من صنف "${product.name}"؟ سيتم خصم الكمية من المخزون فورياً وتسجيل مصروف خسارة بقيمة ${totalLoss.toFixed(2)} د.ل.`}
        confirmText="نعم، قم بالإتلاف والشطب"
        cancelText="تراجع"
        variant="destructive"
        onConfirm={handleExecute}
      />
    </>
  );
}
