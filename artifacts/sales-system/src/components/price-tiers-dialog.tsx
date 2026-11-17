import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/numeric-input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  if (!res.ok) throw { data, status: res.status };
  return data as T;
}

type Tier = { minQty: number; priceUsd: number; priceLyd: number };

interface Props {
  product: { id: number; name: string; sellPriceLyd: number; sellPriceUsd?: number } | null;
  usdRate: number;
  onClose: () => void;
}

/**
 * Quantity pricing ("3 for 25"): buying at least N units gives a lower unit price.
 * Tiers entered in dollars follow the exchange rate like the product price.
 */
export function PriceTiersDialog({ product, usdRate, onClose }: Props) {
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const priceInUsd = Number(product?.sellPriceUsd || 0) > 0;

  useEffect(() => {
    if (!product) return;
    setLoading(true);
    apiFetch<Tier[]>(`/api/products/${product.id}/tiers`)
      .then((rows) =>
        setTiers(
          rows.map((r) => ({
            minQty: r.minQty,
            // A dinar-only tier on a dollar-priced product is edited in dollars
            priceUsd: r.priceUsd > 0 ? r.priceUsd : priceInUsd && usdRate > 0 ? Math.round((r.priceLyd / usdRate) * 100) / 100 : 0,
            priceLyd: r.priceLyd,
          })),
        ),
      )
      .catch(() => setTiers([]))
      .finally(() => setLoading(false));
  }, [product?.id]);

  const update = (i: number, patch: Partial<Tier>) =>
    setTiers((prev) => prev.map((t, idx) => (idx === i ? { ...t, ...patch } : t)));

  const save = async () => {
    if (!product) return;
    setSaving(true);
    try {
      await apiFetch(`/api/products/${product.id}/tiers`, {
        method: "PUT",
        body: JSON.stringify({
          tiers: tiers.map((t) => (priceInUsd ? { minQty: t.minQty, priceUsd: t.priceUsd } : { minQty: t.minQty, priceLyd: t.priceLyd })),
        }),
      });
      toast({ title: "تم حفظ أسعار الكميات" });
      queryClient.invalidateQueries({ queryKey: ["price-tiers"] });
      onClose();
    } catch (err: any) {
      toast({ variant: "destructive", title: "تعذر الحفظ", description: err?.data?.error });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={product !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>أسعار الكميات — {product?.name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground text-xs">
            السعر العادي: <b>{Number(product?.sellPriceLyd || 0).toLocaleString("en-US")} د.ل</b>
            {priceInUsd && <> (${Number(product?.sellPriceUsd).toFixed(2)}) — أسعار الشرائح بالدولار وتتبع سعر الصرف</>}
            . عند شراء الكمية الدنيا أو أكثر يُطبق سعر الشريحة تلقائياً في نقطة البيع.
          </p>
          {loading ? (
            <div className="py-6 flex justify-center"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : (
            <div className="space-y-2">
              {tiers.length === 0 && <div className="text-center text-muted-foreground py-3">لا توجد شرائح</div>}
              {tiers.map((t, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="text-xs w-16 shrink-0">من كمية</span>
                  <NumericInput min={2} allowDecimals={false} emptyAsZero={false} className="h-8 w-20 font-mono" value={t.minQty || ""} onChange={(val) => update(i, { minQty: val })} />
                  <span className="text-xs shrink-0">سعر القطعة</span>
                  {priceInUsd ? (
                    <>
                      <NumericInput min={0} className="h-8 w-24 font-mono" value={t.priceUsd || ""} onChange={(val) => update(i, { priceUsd: val })} />
                      <span className="text-xs text-muted-foreground font-mono shrink-0">$ ≈ {(t.priceUsd * usdRate).toFixed(2)} د.ل</span>
                    </>
                  ) : (
                    <>
                      <NumericInput min={0} className="h-8 w-24 font-mono" value={t.priceLyd || ""} onChange={(val) => update(i, { priceLyd: val })} />
                      <span className="text-xs shrink-0">د.ل</span>
                    </>
                  )}
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-red-500 mr-auto" onClick={() => setTiers((p) => p.filter((_, idx) => idx !== i))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="gap-1"
                onClick={() => setTiers((p) => [...p, { minQty: (p[p.length - 1]?.minQty ?? 1) + 1 + (p.length ? 2 : 1), priceUsd: 0, priceLyd: 0 }])}
              >
                <Plus className="h-4 w-4" /> إضافة شريحة
              </Button>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>إلغاء</Button>
            <Button onClick={() => void save()} disabled={saving || loading}>
              {saving && <Loader2 className="h-4 w-4 animate-spin ml-1" />}
              حفظ
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
