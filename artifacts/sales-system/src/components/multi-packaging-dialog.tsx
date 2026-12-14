import React, { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Package, Boxes, Plus, Trash2, Check, Barcode, Printer } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { generateBarcodeSvg } from "@/lib/barcode-svg";

export interface ProductPackagingOption {
  id: number;
  productId: number;
  packageName: string; // "كرتونة (24 قطعة)", "باكت (6 قطع)"
  barcode: string;
  containedUnits: number; // e.g. 24
  salePriceLyd: number;
  salePriceUsd?: number;
  isDefaultSale?: number;
}

export interface MultiPackagingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: {
    id: number;
    name: string;
    barcode?: string | null;
    stock: number;
    unit: string;
    sellPriceLyd: number;
  } | null;
  onSelectPackaging?: (pkg: ProductPackagingOption, count: number) => void;
  onPrintLabel?: (payload: { name: string; barcode: string; sellPriceLyd: number }) => void;
}

async function apiFetch<T = unknown>(path: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem("token");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const res = await fetch(`/api${path}`, { ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Request failed with status ${res.status}`);
  }
  return res.json();
}

export function MultiPackagingDialog({
  open,
  onOpenChange,
  product,
  onSelectPackaging,
  onPrintLabel,
}: MultiPackagingDialogProps) {
  const { toast } = useToast();
  const [packagings, setPackagings] = useState<ProductPackagingOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [quantity, setQuantity] = useState<number>(1);

  // Form to add a new packaging tier
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState("");
  const [newBarcode, setNewBarcode] = useState("");
  const [newUnits, setNewUnits] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [savingNew, setSavingNew] = useState(false);

  const fetchPackagings = async () => {
    if (!product) return;
    setLoading(true);
    try {
      const data = await apiFetch<ProductPackagingOption[]>(`/products/${product.id}/packagings`);
      setPackagings(data);
      if (data.length > 0 && selectedId === null) {
        setSelectedId(data[0].id);
      }
    } catch {
      // Silently fail or empty
      setPackagings([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && product) {
      fetchPackagings();
      setQuantity(1);
      setShowAddForm(false);
    } else {
      setSelectedId(null);
    }
  }, [open, product]);

  if (!product) return null;

  const baseStock = Number(product.stock || 0);
  const baseUnit = product.unit || "قطعة";

  const selectedPkg = packagings.find((p) => p.id === selectedId) || null;
  const totalUnitsNeeded = (selectedPkg?.containedUnits || 1) * quantity;
  const isAvailable = baseStock >= totalUnitsNeeded;
  const previewLabel = selectedPkg
    ? {
        name: `${product.name} — ${selectedPkg.packageName}`,
        barcode: selectedPkg.barcode,
        sellPriceLyd: Number(selectedPkg.salePriceLyd || 0),
      }
    : product.barcode
      ? {
          name: product.name,
          barcode: product.barcode,
          sellPriceLyd: Number(product.sellPriceLyd || 0),
        }
      : null;

  const previewSvg = previewLabel?.barcode
    ? generateBarcodeSvg(previewLabel.barcode, {
        symbology: "auto",
        moduleWidth: 2,
        bwr: 0,
        height: 40,
        showText: false,
        unit: "px",
      })
    : "";

  const handleCreatePackaging = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newBarcode.trim() || !newUnits || !newPrice) {
      toast({ variant: "destructive", title: "بيانات غير مكتملة", description: "يرجى تعبئة كافة الحقول" });
      return;
    }
    setSavingNew(true);
    try {
      const created = await apiFetch<ProductPackagingOption>(`/products/${product.id}/packagings`, {
        method: "POST",
        body: JSON.stringify({
          packageName: newName.trim(),
          barcode: newBarcode.trim(),
          containedUnits: Number(newUnits),
          salePriceLyd: Number(newPrice),
        }),
      });
      toast({ title: "تم حفظ العبوة", description: `تمت إضافة "${created.packageName}" بنجاح` });
      setNewName("");
      setNewBarcode("");
      setNewUnits("");
      setNewPrice("");
      setShowAddForm(false);
      await fetchPackagings();
      setSelectedId(created.id);
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ في الحفظ", description: err.message });
    } finally {
      setSavingNew(false);
    }
  };

  const handleDeletePackaging = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await apiFetch(`/packagings/${id}`, { method: "DELETE" });
      toast({ title: "تم الحذف", description: "تم حذف مستوى التعبئة بنجاح" });
      await fetchPackagings();
      if (selectedId === id) setSelectedId(null);
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ في الحذف", description: err.message });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir="rtl"
        className="fixed left-0 right-auto top-0 bottom-0 translate-x-0 translate-y-0 h-dvh w-full max-w-md rounded-none sm:rounded-none sm:rounded-r-2xl border-r border-l-0 border-border p-0 gap-0 flex flex-col overflow-hidden bg-background shadow-2xl data-[state=open]:zoom-in-100 data-[state=closed]:zoom-out-100 data-[state=open]:slide-in-from-left data-[state=closed]:slide-out-to-left"
      >
        <DialogHeader className="border-b border-border bg-muted/30 px-5 py-4 pr-11 text-right shrink-0">
          <DialogTitle className="flex items-center gap-2.5 text-base font-bold text-foreground">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F2942] text-emerald-400 shrink-0">
              <Boxes className="h-4 w-4" />
            </span>
            <span className="truncate">مستويات التعبئة والباركود</span>
          </DialogTitle>
          <p className="text-xs text-muted-foreground mt-1 truncate pr-10">{product.name}</p>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {/* Base Product Stock & Unit Price Ribbon */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-border bg-card p-3">
              <span className="text-muted-foreground block text-xs mb-1">الرصيد الأساسي</span>
              <span className="tabular-nums font-extrabold text-base text-foreground">
                {baseStock.toLocaleString("en-US")} {baseUnit}
              </span>
            </div>
            <div className="rounded-xl border border-border bg-card p-3">
              <span className="text-muted-foreground block text-xs mb-1">سعر الوحدة الأساسية</span>
              <span className="tabular-nums font-extrabold text-base text-emerald-600 dark:text-emerald-400">
                {Number(product.sellPriceLyd).toFixed(2)} د.ل
              </span>
            </div>
          </div>

          {/* Packaging Tiers Hierarchy */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-foreground">سلسلة التعبئة (قطعة ◂ عبوة ◂ كرتونة)</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1.5 rounded-lg transition-colors"
                onClick={() => setShowAddForm(!showAddForm)}
              >
                <Plus className="h-3.5 w-3.5" />
                {showAddForm ? "إلغاء" : "إضافة عبوة"}
              </Button>
            </div>

            {/* Level 0 Base Reference */}
            <div
              onClick={() => setSelectedId(null)}
              className={`rounded-xl border px-3 py-2.5 flex items-center justify-between transition-all cursor-pointer ${
                selectedId === null
                  ? "border-[#0F2942]/60 dark:border-emerald-500/60 bg-muted/50"
                  : "border-dashed border-border bg-muted/25 hover:bg-muted/40"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-background border border-border text-[11px] font-bold tabular-nums text-muted-foreground shrink-0">
                  1×
                </span>
                <div className="min-w-0">
                  <div className="font-bold text-foreground truncate">{baseUnit} أساسية</div>
                  <div className="text-xs text-muted-foreground tabular-nums truncate">
                    {product.barcode ? `باركود: ${product.barcode}` : "بدون باركود أساسي"}
                  </div>
                </div>
              </div>
              <span className="tabular-nums font-bold text-sm text-foreground shrink-0">
                {Number(product.sellPriceLyd).toFixed(2)} د.ل
              </span>
            </div>

            {/* Inline Add Packaging Form */}
            {showAddForm && (
              <form onSubmit={handleCreatePackaging} className="p-3.5 bg-muted/40 rounded-xl border border-border space-y-3">
                <div className="font-bold text-foreground flex items-center gap-1.5 text-xs">
                  <Package className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  تعريف مستوى تعبئة جديد
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <Label className="text-xs">اسم العبوة</Label>
                    <Input
                      placeholder="مثال: كرتونة (24 قطعة)"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      className="h-8 text-xs mt-1"
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-xs">باركود العبوة</Label>
                    <Input
                      placeholder="امسح أو اكتب الباركود"
                      value={newBarcode}
                      onChange={(e) => setNewBarcode(e.target.value)}
                      className="h-8 text-xs tabular-nums mt-1"
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-xs">عدد القطع بالعبوة</Label>
                    <Input
                      type="number"
                      min="1"
                      placeholder="24"
                      value={newUnits}
                      onChange={(e) => setNewUnits(e.target.value)}
                      className="h-8 text-xs tabular-nums font-bold mt-1"
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-xs">سعر بيع العبوة (د.ل)</Label>
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="36.00"
                      value={newPrice}
                      onChange={(e) => setNewPrice(e.target.value)}
                      className="h-8 text-xs tabular-nums font-bold mt-1"
                      required
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setShowAddForm(false)}>
                    إلغاء
                  </Button>
                  <Button type="submit" size="sm" disabled={savingNew} className="gap-1 font-bold bg-emerald-600 hover:bg-emerald-700 text-white">
                    <Check className="h-3.5 w-3.5" />
                    {savingNew ? "جاري الحفظ..." : "حفظ العبوة"}
                  </Button>
                </div>
              </form>
            )}

            {packagings.length === 0 && !loading && (
              <div className="text-center py-5 text-muted-foreground border rounded-xl border-dashed bg-muted/15">
                <Boxes className="h-7 w-7 mx-auto mb-1.5 opacity-40" />
                <p className="font-medium text-xs">لا توجد عبوات إضافية معرفة لهذا المنتج.</p>
                <p className="text-xs opacity-80 mt-0.5">أضف كرتونة أو باكت للبيع المباشر بالباركود.</p>
              </div>
            )}

            <div className="grid gap-2">
              {packagings.map((pkg, idx) => {
                const maxPossible = Math.floor(baseStock / pkg.containedUnits);
                const isSelected = pkg.id === selectedId;

                return (
                  <div
                    key={pkg.id}
                    onClick={() => setSelectedId(pkg.id)}
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between gap-2 ${
                      isSelected
                        ? "border-emerald-500 bg-emerald-500/10 ring-1 ring-emerald-500/30 shadow-xs"
                        : "border-border hover:border-primary/40 bg-card"
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="flex h-6 px-1.5 items-center justify-center rounded-md bg-muted text-xs font-bold tabular-nums text-foreground">
                          {pkg.containedUnits}×
                        </span>
                        <span className="text-sm font-bold text-foreground truncate">{pkg.packageName}</span>
                        <Badge variant="secondary" className="text-xs tabular-nums">
                          {pkg.containedUnits} {baseUnit}
                        </Badge>
                      </div>
                      <div className="text-xs tabular-nums text-muted-foreground flex items-center gap-1.5 mr-1">
                        <Barcode className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{pkg.barcode}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="text-left space-y-0.5 ml-1">
                        <div className="text-sm font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {Number(pkg.salePriceLyd).toFixed(2)} د.ل
                        </div>
                        <div className="text-xs tabular-nums text-muted-foreground">
                          متاح: {maxPossible}
                        </div>
                      </div>
                      {onPrintLabel && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-primary"
                          title="طباعة ملصق العبوة"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPrintLabel({
                              name: `${product.name} - ${pkg.packageName}`,
                              barcode: pkg.barcode,
                              sellPriceLyd: Number(pkg.salePriceLyd || 0),
                            });
                          }}
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-rose-600"
                        title="حذف مستوى التعبئة"
                        onClick={(e) => handleDeletePackaging(pkg.id, e)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live 203-DPI Thermal Label Preview */}
          {previewLabel && previewSvg && (
            <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Barcode className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  معاينة ملصق الباركود الحراري (203 DPI)
                </span>
                {onPrintLabel && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs gap-1.5 rounded-lg"
                    onClick={() => onPrintLabel(previewLabel)}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة الملصق
                  </Button>
                )}
              </div>
              <div className="bg-white text-slate-900 rounded-xl border border-slate-200 px-3 py-2.5 text-center shadow-xs max-w-[260px] mx-auto">
                <div className="text-xs font-bold text-slate-900 truncate mb-1.5">
                  {previewLabel.name}
                </div>
                <div
                  className="flex justify-center overflow-hidden"
                  dangerouslySetInnerHTML={{ __html: previewSvg }}
                />
                <div className="text-xs font-bold text-slate-900 tabular-nums tracking-widest mt-1" dir="ltr">
                  {previewLabel.barcode}
                </div>
                <div className="text-xs font-extrabold text-emerald-700 tabular-nums mt-0.5">
                  السعر: {previewLabel.sellPriceLyd.toFixed(2)} د.ل
                </div>
              </div>
            </div>
          )}

          {/* Quantity Selector for POS addition */}
          {onSelectPackaging && selectedPkg && (
            <div className="space-y-2 pt-2 border-t border-border">
              <div className="flex items-center justify-between">
                <span className="font-bold text-foreground text-xs">عدد العبوات المطلوبة للبيع:</span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 w-8 p-0"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  >
                    -
                  </Button>
                  <span className="tabular-nums font-bold text-sm w-10 text-center">{quantity}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 w-8 p-0"
                    onClick={() => setQuantity((q) => q + 1)}
                  >
                    +
                  </Button>
                </div>
              </div>

              {!isAvailable && (
                <div className="text-xs text-rose-600 font-semibold bg-rose-500/10 p-2.5 rounded-lg border border-rose-500/20">
                  الرصيد الأساسي المتاح ({baseStock} {baseUnit}) لا يكفي لصرف {totalUnitsNeeded} {baseUnit}
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 flex-row-reverse justify-between px-5 py-3.5 border-t border-border bg-card shrink-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            إغلاق
          </Button>
          {onSelectPackaging && selectedPkg && (
            <Button
              disabled={!isAvailable}
              onClick={() => {
                if (selectedPkg && isAvailable) {
                  onSelectPackaging(selectedPkg, quantity);
                  onOpenChange(false);
                }
              }}
              className="gap-2 font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <Package className="h-4 w-4" />
              <span className="tabular-nums">إضافة للسلة ({Number(selectedPkg.salePriceLyd * quantity).toFixed(2)} د.ل)</span>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
