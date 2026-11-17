import { useEffect, useState } from "react";
import { PackageOpen, ArrowRightLeft, Layers, Loader2, CheckCircle2, AlertCircle, Barcode, RefreshCw } from "lucide-react";
import ReactBarcode from "react-barcode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput, normalizeNumerals } from "@/components/numeric-input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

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
  if (!res.ok) throw data;
  return data as T;
}

interface UnpackInfo {
  parent: {
    id: number;
    name: string;
    unit: string;
    stock: number;
    sellPriceLyd: number;
    sell_price_lyd: number;
    costLyd: number;
    cost_lyd: number;
    package_size?: number | null;
    packageSize?: number | null;
  };
  child: {
    id: number;
    name: string;
    unit: string;
    barcode?: string | null;
    stock: number;
    sell_price_lyd: number;
    cost_lyd: number;
  } | null;
  suggestedBarcode?: string;
  usdRate: number;
}

interface Props {
  product: {
    id: number;
    name: string;
    unit?: string;
    stock?: number;
    sellPriceLyd?: number;
    sell_price_lyd?: number;
    costLyd?: number;
    cost_lyd?: number;
  } | null;
  onClose: () => void;
  onSuccess: () => void;
}

export function UnpackDialog({ product, onClose, onSuccess }: Props) {
  const [info, setInfo] = useState<UnpackInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Form states
  const [packagesCount, setPackagesCount] = useState<number>(1);
  const [piecesPerPackage, setPiecesPerPackage] = useState<number>(10);
  const [piecePriceLyd, setPiecePriceLyd] = useState<string>("");
  const [userEditedPrice, setUserEditedPrice] = useState<boolean>(false);
  const [childName, setChildName] = useState<string>("");
  const [childUnit, setChildUnit] = useState<string>("قطعة");
  const [childBarcode, setChildBarcode] = useState<string>("");

  const { toast } = useToast();

  useEffect(() => {
    if (!product) return;
    setLoading(true);
    setUserEditedPrice(false);
    apiFetch<UnpackInfo>(`/api/products/${product.id}/unpack-info`)
      .then((data) => {
        setInfo(data);
        const parent = data.parent;
        const initialPieces = Number(parent.package_size || parent.packageSize) || 10;
        setPiecesPerPackage(initialPieces);
        setPackagesCount(1);

        const parentSell = Number(parent.sell_price_lyd ?? parent.sellPriceLyd) || 0;
        const autoPiecePrice = initialPieces > 0 ? (parentSell / initialPieces).toFixed(2) : "0.00";
        setPiecePriceLyd(autoPiecePrice);

        if (data.child) {
          setChildName(data.child.name);
          setChildUnit(data.child.unit || "قطعة");
          if (Number(data.child.sell_price_lyd) > 0) {
            setPiecePriceLyd(Number(data.child.sell_price_lyd).toFixed(2));
            setUserEditedPrice(true);
          }
        } else {
          setChildName(`${parent.name} (بالقطعة)`);
          setChildUnit("قطعة");
        }

        const barcode = data.child?.barcode || data.suggestedBarcode || "";
        setChildBarcode(barcode);
      })
      .catch((err) => {
        toast({
          title: "خطأ في تحميل تفاصيل العلبة",
          description: err?.error || "تعذر الاتصال بالخادم",
          variant: "destructive",
        });
      })
      .finally(() => setLoading(false));
  }, [product?.id]);

  // Recalculate default piece price when pieces per package change (if not manually edited)
  const handlePiecesChange = (val: number) => {
    setPiecesPerPackage(val);
    if (!userEditedPrice && info?.parent) {
      const parentSell = Number(info.parent.sell_price_lyd ?? info.parent.sellPriceLyd) || 0;
      const autoPrice = val > 0 ? (parentSell / val).toFixed(2) : "0.00";
      setPiecePriceLyd(autoPrice);
    }
  };

  const handleRegenerateBarcode = () => {
    const prefix = "200";
    const digits = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10)).join("");
    const body = prefix + digits;
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      sum += parseInt(body[i]) * (i % 2 === 0 ? 1 : 3);
    }
    const check = (10 - (sum % 10)) % 10;
    setChildBarcode(body + check);
  };

  if (!product) return null;

  const parentStock = Number(info?.parent.stock ?? product.stock ?? 0);
  const parentUnit = info?.parent.unit ?? product.unit ?? "علبة";
  const parentSellLyd = Number(info?.parent.sell_price_lyd ?? info?.parent.sellPriceLyd ?? product.sell_price_lyd ?? product.sellPriceLyd ?? 0);
  const parentCostLyd = Number(info?.parent.cost_lyd ?? info?.parent.costLyd ?? product.cost_lyd ?? product.costLyd ?? 0);

  const totalPieces = Math.max(0, packagesCount * piecesPerPackage);
  const calculatedPieceSellLyd = piecesPerPackage > 0 ? parentSellLyd / piecesPerPackage : 0;
  const calculatedPieceCostLyd = piecesPerPackage > 0 ? parentCostLyd / piecesPerPackage : 0;

  const isStockInsufficient = packagesCount > parentStock;
  const isInvalidCount = packagesCount <= 0 || piecesPerPackage <= 0;

  const handleConfirm = async () => {
    if (isInvalidCount) {
      toast({ title: "تنبيه", description: "يرجى تحديد أرقام صحيحة أكبر من الصفر", variant: "destructive" });
      return;
    }
    if (isStockInsufficient) {
      toast({
        title: "المخزون غير كافٍ",
        description: `المخزون المتوفر (${parentStock} ${parentUnit}) لا يكفي لفتح ${packagesCount} علبة`,
        variant: "destructive",
      });
      return;
    }

    setSubmitting(true);
    try {
      const finalPrice = parseFloat(piecePriceLyd) || calculatedPieceSellLyd;
      const res: any = await apiFetch(`/api/products/${product.id}/unpack`, {
        method: "POST",
        body: JSON.stringify({
          packagesCount,
          piecesPerPackage,
          piecePriceLyd: finalPrice,
          childName,
          childUnit,
          childBarcode: childBarcode || undefined,
        }),
      });

      toast({
        title: "تم فتح العلبة وتجزئة المخزون بنجاح ✅",
        description: `تم فتح ${packagesCount} ${parentUnit} وإضافة ${totalPieces} ${childUnit} لمخزون التجزئة.`,
      });
      onSuccess();
      onClose();
    } catch (err: any) {
      toast({
        title: "فشل فتح العلبة",
        description: err?.error || "حدث خطأ أثناء تنفيذ عملية التجزئة",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={!!product} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[560px] dir-rtl text-right" dir="rtl">
        <DialogHeader>
          <div className="flex items-center gap-2 text-primary font-bold">
            <PackageOpen className="h-6 w-6 text-amber-500" />
            <DialogTitle className="text-xl">فتح علبة وتجزئة المخزون</DialogTitle>
          </div>
        </DialogHeader>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-10 text-muted-foreground gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p>جارٍ جلب تفاصيل المنتج والربط المخزني...</p>
          </div>
        ) : (
          <div className="space-y-4 pt-2">
            {/* Parent Product Info Card */}
            <div className="rounded-xl border bg-muted/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs text-muted-foreground">صنف العلبة الرئيسي:</span>
                  <div className="text-base font-bold text-foreground">{product.name}</div>
                </div>
                <div className="text-left">
                  <span className="text-xs text-muted-foreground">المخزون المتوفر:</span>
                  <div className={`text-base font-bold ${parentStock <= 0 ? "text-red-500" : "text-emerald-600"}`}>
                    {parentStock} {parentUnit}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 text-xs text-muted-foreground pt-1 border-t border-border/50">
                <span>سعر بيع العلبة: <b className="text-foreground">{parentSellLyd.toFixed(2)} د.ل</b></span>
                {parentCostLyd > 0 && (
                  <span>تكلفة العلبة: <b className="text-foreground">{parentCostLyd.toFixed(2)} د.ل</b></span>
                )}
              </div>
            </div>

            {/* Inputs: Packages count & Pieces per package */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  كم {parentUnit} تريد فتحها؟
                </label>
                <NumericInput
                  min={1}
                  allowDecimals={false}
                  emptyAsZero={false}
                  value={packagesCount}
                  onChange={(val) => setPackagesCount(val > 0 ? val : 1)}
                  className="font-bold text-base"
                />
                {isStockInsufficient && (
                  <p className="text-[11px] text-red-500 flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" /> الكمية أكبر من المخزون المتوفر!
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  محتوى العلبة (عدد القطع في العلبة)
                </label>
                <NumericInput
                  min={1}
                  allowDecimals={false}
                  emptyAsZero={false}
                  value={piecesPerPackage}
                  onChange={(val) => handlePiecesChange(val > 0 ? val : 1)}
                  className="font-bold text-base text-amber-600"
                />
                <span className="text-[11px] text-muted-foreground">
                  سيتم حفظ هذا المعيار تلقائياً
                </span>
              </div>
            </div>

            {/* Price Calculations */}
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">سعر بيع القطعة المحسوب (العلبة ÷ القطع):</span>
                <span className="font-semibold text-foreground">{calculatedPieceSellLyd.toFixed(2)} د.ل</span>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1 border-t border-border/40">
                <label className="text-xs font-bold text-foreground">
                  سعر بيع القطعة النهائي:
                </label>
                <div className="flex items-center gap-1.5 w-36">
                  <Input
                    type="text"
                    inputMode="decimal"
                    value={piecePriceLyd}
                    onChange={(e) => {
                      setPiecePriceLyd(normalizeNumerals(e.target.value));
                      setUserEditedPrice(true);
                    }}
                    className="font-bold text-left h-8 text-sm"
                  />
                  <span className="text-xs font-medium text-muted-foreground">د.ل</span>
                </div>
              </div>

              {calculatedPieceCostLyd > 0 && (
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>تكلفة القطعة المحسوبة تلقائياً:</span>
                  <span>{calculatedPieceCostLyd.toFixed(2)} د.ل</span>
                </div>
              )}
            </div>

            {/* Child Product Details */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-foreground">
                  اسم صنف التجزئة المجزأ:
                </label>
                {info?.child && (
                  <span className="text-[11px] bg-emerald-500/10 text-emerald-600 px-2 py-0.5 rounded-full font-medium">
                    مرتبط مسبقاً (مخزونه الحالي: {info.child.stock} {info.child.unit})
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <Input
                    value={childName}
                    onChange={(e) => setChildName(e.target.value)}
                    placeholder="اسم صنف التجزئة"
                    className="text-sm font-medium"
                  />
                </div>
                <div>
                  <Input
                    value={childUnit}
                    onChange={(e) => setChildUnit(e.target.value)}
                    placeholder="الوحدة (قطعة / متر)"
                    className="text-sm text-center"
                  />
                </div>
              </div>

              {/* Barcode Section */}
              <div className="rounded-lg border bg-muted/20 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-semibold text-foreground flex items-center gap-1.5">
                    <Barcode className="h-4 w-4 text-primary" />
                    باركود صنف التجزئة (تلقائي):
                  </label>
                  <button
                    type="button"
                    onClick={handleRegenerateBarcode}
                    className="text-[11px] text-primary hover:underline flex items-center gap-1 cursor-pointer font-medium"
                  >
                    <RefreshCw className="h-3 w-3" /> توليد باركود جديد
                  </button>
                </div>
                <div className="flex gap-2 items-center">
                  <Input
                    value={childBarcode}
                    onChange={(e) => setChildBarcode(e.target.value)}
                    placeholder="الباركود"
                    className="font-mono text-xs tracking-wider text-center font-bold h-8"
                  />
                </div>
                {childBarcode && childBarcode.length >= 8 && (
                  <div className="flex justify-center bg-white py-1 px-3 rounded border shadow-2xs max-w-[220px] mx-auto overflow-hidden">
                    <ReactBarcode
                      value={childBarcode}
                      width={1.2}
                      height={30}
                      fontSize={11}
                      margin={2}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Preview Summary */}
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 space-y-1.5 text-xs">
              <div className="font-bold text-primary flex items-center gap-1.5 pb-1 border-b border-primary/10">
                <CheckCircle2 className="h-4 w-4" />
                معاينة نتيجة العملية قبل التأكيد:
              </div>
              <div className="flex items-center justify-between text-muted-foreground">
                <span>🔻 مخزون العلب المغلقة سيصبح:</span>
                <span className="font-bold text-foreground">
                  {Math.max(0, parentStock - packagesCount)} {parentUnit}
                </span>
              </div>
              <div className="flex items-center justify-between text-muted-foreground">
                <span>🔺 مخزون التجزئة ({childName}) سيزيد:</span>
                <span className="font-bold text-emerald-600">
                  +{totalPieces} {childUnit} (سعر: {parseFloat(piecePriceLyd) || calculatedPieceSellLyd} د.ل {childBarcode ? `| باركود: ${childBarcode}` : ""})
                </span>
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t mt-2">
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            إلغاء
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={loading || submitting || isStockInsufficient || isInvalidCount || parentStock <= 0}
            className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2 font-bold px-6"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                جارٍ التقسيم...
              </>
            ) : (
              <>
                <PackageOpen className="h-4 w-4" />
                تأكيد فتح العلبة والتقسيم
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
