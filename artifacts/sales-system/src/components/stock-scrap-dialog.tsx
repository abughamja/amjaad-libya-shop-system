import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { NumericInput } from "@/components/numeric-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Trash2, AlertTriangle } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { WarehouseBadge } from "@/components/warehouse-badge";
import { useToast } from "@/hooks/use-toast";
import {
  apiFetch,
  getProductWarehouseStock,
  getWarehouseDisplayName,
  invalidateAllStockQueries,
  isWarehouseActive,
  ProductWarehouseStock,
  Warehouse,
  WAREHOUSES_QUERY_KEY,
} from "@/lib/warehouses";
import { useCanSeeCosts } from "@/lib/auth";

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
    warehouseStocks?: ProductWarehouseStock[];
  } | null;
  initialWarehouseId?: number;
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
  initialWarehouseId = 1,
  onScrapSuccess,
}: StockScrapModalProps) {
  const canSeeCosts = useCanSeeCosts();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [warehouseId, setWarehouseId] = useState<number>(initialWarehouseId || 1);
  const [scrapQty, setScrapQty] = useState<number>(1);
  const [reason, setReason] = useState<string>("EXPIRED");
  const [notes, setNotes] = useState<string>("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { data: warehouses = [] } = useQuery<Warehouse[]>({
    queryKey: WAREHOUSES_QUERY_KEY,
    queryFn: () => apiFetch<Warehouse[]>("/api/warehouses"),
    enabled: open && !!product,
  });
  const activeWarehouses = warehouses.filter((w) => isWarehouseActive(w));

  useEffect(() => {
    if (open && product) {
      setWarehouseId(initialWarehouseId || 1);
      setScrapQty(1);
      setNotes("");
    }
  }, [open, product?.id, initialWarehouseId]);

  if (!product) return null;

  const selectedWarehouse =
    activeWarehouses.find((w) => w.id === warehouseId) ??
    warehouses.find((w) => w.id === warehouseId) ??
    null;
  const currentStock = product.warehouseStocks?.length
    ? getProductWarehouseStock(product, warehouseId)
    : Number(warehouseId === 1 ? product.stock || 0 : 0);
  const unitCost = Number(product.costLyd ?? product.cost_lyd ?? 0);
  const totalLoss = Math.round(scrapQty * unitCost * 100) / 100;
  const isValidQty = scrapQty > 0 && scrapQty <= currentStock;

  const handleExecute = async () => {
    setIsSubmitting(true);
    try {
      await apiFetch("/api/scraps", {
        method: "POST",
        body: JSON.stringify({
          productId: product.id,
          warehouseId,
          quantity: scrapQty,
          reason,
          notes,
        }),
      });

      toast({
        title: "تم تسجيل الإتلاف بنجاح",
        description: `تم إهلاك ${scrapQty} ${product.unit || "قطعة"} من "${product.name}" (${getWarehouseDisplayName(selectedWarehouse)}) وتسجيل خسارة بقيمة ${totalLoss.toFixed(2)} د.ل`,
      });

      invalidateAllStockQueries(queryClient);
      setConfirmOpen(false);
      onOpenChange(false);
      setScrapQty(1);
      setNotes("");
      if (onScrapSuccess) onScrapSuccess();
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err?.error || err?.message || "فشل تسجيل الهالك",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader className="text-right pr-8">
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-rose-600 dark:text-rose-400 text-right">
              <Trash2 className="h-5 w-5" />
              تسجيل إتلاف / هالك مخزني — {product.name}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            {activeWarehouses.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs font-bold">المخزن:</Label>
                  <WarehouseBadge warehouse={selectedWarehouse} compact />
                </div>
                <Select
                  value={String(warehouseId)}
                  onValueChange={(v) => setWarehouseId(Number(v))}
                >
                  <SelectTrigger className="h-9 text-xs font-semibold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {activeWarehouses.map((w) => {
                      const stk = product.warehouseStocks?.length
                        ? getProductWarehouseStock(product, w.id)
                        : Number(w.id === 1 ? product.stock || 0 : 0);
                      return (
                        <SelectItem key={w.id} value={String(w.id)}>
                          {getWarehouseDisplayName(w)} — المتوفر: {stk} {product.unit || "قطعة"}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 bg-muted/40 p-2.5 rounded-xl border">
              <div>
                <span className="text-muted-foreground block text-[11px]">الرصيد الحالي بالمخزن المحدد:</span>
                <span className="font-mono font-bold text-foreground tabular-nums">
                  {currentStock} {product.unit || "قطعة"}
                </span>
              </div>
              {canSeeCosts && (
                <div>
                  <span className="text-muted-foreground block text-[11px]">متوسط التكلفة (AVCO):</span>
                  <span className="font-mono font-bold text-foreground tabular-nums">
                    {unitCost.toFixed(2)} د.ل
                  </span>
                </div>
              )}
            </div>

            <div>
              <Label className="text-xs font-bold">الكمية المراد إتلافها:</Label>
              <NumericInput
                min={0.001}
                value={scrapQty}
                onChange={(val) => setScrapQty(Math.max(0, val))}
                className="font-mono font-bold text-sm mt-1"
              />
              {scrapQty > currentStock && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3" />
                  الكمية تتجاوز المتوفر في هذا المخزن ({currentStock})
                </p>
              )}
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
            {canSeeCosts && (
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
            )}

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

          <DialogFooter className="gap-2 sm:space-x-0 flex-row-reverse justify-between pt-2 border-t">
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
