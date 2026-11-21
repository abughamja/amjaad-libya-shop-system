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
import { Package, Boxes, Plus, Trash2, Check, Barcode } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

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
    stock: number;
    unit: string;
    sellPriceLyd: number;
  } | null;
  onSelectPackaging?: (pkg: ProductPackagingOption, count: number) => void;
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
      <DialogContent dir="rtl" className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <Boxes className="h-5 w-5 text-primary" />
            مستويات التعبئة والعبوات — {product.name}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          {/* Base Product Stock Banner */}
          <div className="flex items-center justify-between bg-muted/60 p-2.5 rounded-xl border">
            <div>
              <span className="text-muted-foreground block text-[11px]">الرصيد الأساسي الموحد:</span>
              <span className="font-mono font-bold text-sm text-foreground">
                {baseStock} {baseUnit}
              </span>
            </div>
            <div className="text-left">
              <span className="text-muted-foreground block text-[11px]">سعر القطعة الفردية:</span>
              <span className="font-mono font-bold text-sm text-primary">
                {Number(product.sellPriceLyd).toFixed(2)} د.ل
              </span>
            </div>
          </div>

          {/* List of Packagings */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-foreground">خيارات العبوات المتوفرة:</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1"
                onClick={() => setShowAddForm(!showAddForm)}
              >
                <Plus className="h-3.5 w-3.5" />
                {showAddForm ? "إلغاء الإضافة" : "إضافة عبوة جديدة"}
              </Button>
            </div>

            {/* Inline Add Packaging Form */}
            {showAddForm && (
              <form onSubmit={handleCreatePackaging} className="p-3 bg-primary/5 rounded-xl border border-primary/20 space-y-2.5">
                <div className="font-bold text-primary flex items-center gap-1.5">
                  <Package className="h-4 w-4" />
                  تعريف مستوى تعبئة جديد (كرتونة / باكت / صندوق)
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px]">اسم العبوة:</Label>
                    <Input
                      placeholder="مثال: كرتونة (24 قطعة)"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      className="h-8 text-xs mt-1"
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">باركود العبوة:</Label>
                    <Input
                      placeholder="امسح أو اكتب الباركود"
                      value={newBarcode}
                      onChange={(e) => setNewBarcode(e.target.value)}
                      className="h-8 text-xs font-mono mt-1"
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">عدد القطع الأساسية بالعبوة:</Label>
                    <Input
                      type="number"
                      min="1"
                      placeholder="مثال: 24"
                      value={newUnits}
                      onChange={(e) => setNewUnits(e.target.value)}
                      className="h-8 text-xs font-mono font-bold mt-1"
                      required
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">سعر بيع العبوة (د.ل):</Label>
                    <Input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="مثال: 36.00"
                      value={newPrice}
                      onChange={(e) => setNewPrice(e.target.value)}
                      className="h-8 text-xs font-mono font-bold mt-1"
                      required
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setShowAddForm(false)}>
                    إلغاء
                  </Button>
                  <Button type="submit" size="sm" disabled={savingNew} className="gap-1 font-bold">
                    <Check className="h-3.5 w-3.5" />
                    {savingNew ? "جاري الحفظ..." : "حفظ العبوة"}
                  </Button>
                </div>
              </form>
            )}

            {packagings.length === 0 && !loading && (
              <div className="text-center py-6 text-muted-foreground border rounded-xl border-dashed">
                <Boxes className="h-8 w-8 mx-auto mb-2 opacity-30" />
                <p>لا توجد عبوات معرفة لهذا المنتج حتى الآن.</p>
                <p className="text-[11px]">يمكنك إضافة كرتونة أو باكت لتسهيل البيع المباشر بالباركود.</p>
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
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center justify-between ${
                      isSelected
                        ? "border-primary bg-primary/10 shadow-sm ring-1 ring-primary/40"
                        : "border-border hover:border-primary/40 bg-card"
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-muted-foreground w-4">
                          [{idx + 1}]
                        </span>
                        <span className="text-sm font-bold text-foreground">{pkg.packageName}</span>
                        <Badge variant="secondary" className="text-[10px] font-mono">
                          {pkg.containedUnits} {baseUnit}
                        </Badge>
                      </div>
                      <div className="text-[11px] font-mono text-muted-foreground flex items-center gap-1.5 mr-6">
                        <Barcode className="h-3.5 w-3.5" />
                        باركود: {pkg.barcode}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-left space-y-0.5">
                        <div className="text-sm font-bold font-mono text-primary">
                          {Number(pkg.salePriceLyd).toFixed(2)} د.ل
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          متاح: {maxPossible} عبوة
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-rose-600"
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

          {/* Quantity Selector for POS addition */}
          {onSelectPackaging && selectedPkg && (
            <div className="space-y-2 pt-2 border-t">
              <div className="flex items-center justify-between">
                <span className="font-bold text-foreground">عدد العبوات المطلوبة للبيع:</span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 w-8 p-0"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  >
                    -
                  </Button>
                  <span className="font-mono font-bold text-sm w-10 text-center">{quantity}</span>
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
                <div className="text-xs text-rose-600 font-semibold bg-rose-500/10 p-2 rounded-lg border border-rose-500/20">
                  ⚠️ الرصيد الأساسي المتاح ({baseStock} {baseUnit}) لا يكفي لصرف {totalUnitsNeeded} {baseUnit}
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0 flex-row-reverse justify-between pt-2 border-t">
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
              className="gap-2 font-bold bg-primary"
            >
              <Package className="h-4 w-4" />
              إضافة للسلة ({Number(selectedPkg.salePriceLyd * quantity).toFixed(2)} د.ل)
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
