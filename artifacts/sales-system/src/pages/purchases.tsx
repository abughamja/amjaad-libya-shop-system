import React, { useState, useRef, useEffect } from "react";
import {
  useListPurchases,
  useCreatePurchase,
  useListProducts,
  useListSuppliers,
  getListPurchasesQueryKey,
  getListSuppliersQueryKey,
  Product,
} from "@workspace/api-client-react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/numeric-input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Plus,
  Trash2,
  ArrowRight,
  Package,
  ChevronRight,
  Search,
  Coins,
  DollarSign,
  ShoppingBag,
  TrendingDown,
  Clock,
  Printer,
  Undo2,
  Loader2,
  Calculator,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { LandedCostDialog } from "@/components/landed-cost-dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { EditOnly, useIsAdmin } from "@/lib/auth";
import { WarehouseBadge } from "@/components/warehouse-badge";
import {
  getProductWarehouseStock,
  getWarehouseDisplayName,
  invalidateAllStockQueries,
  isWarehouseActive,
  Warehouse,
  WAREHOUSES_QUERY_KEY,
} from "@/lib/warehouses";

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

const purchaseSchema = z.object({
  supplierId: z.coerce.number<number>().min(1, "اختر المورد"),
  paidLyd: z.coerce.number<number>().min(0, "المبلغ المدفوع (د.ل)"),
  paidUsd: z.coerce.number<number>().min(0, "المبلغ المدفوع ($)").optional(),
});

const fmt = (n?: number) => `${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} د.ل`;
const fmtUsd = (n?: number) => `$ ${(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ─── Searchable product picker ────────────────────────────────────────────────
function ProductSearch({
  products,
  onSelect,
}: {
  products: Product[] | undefined;
  onSelect: (product: Product) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const matches =
    query.trim().length === 0
      ? []
      : (products ?? [])
          .filter((p) => {
            const q = query.toLowerCase();
            return (
              p.name.toLowerCase().includes(q) ||
              (p.barcode ?? "").toLowerCase().includes(q)
            );
          })
          .slice(0, 10);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const handleSelect = (product: Product) => {
    setQuery("");
    setOpen(false);
    onSelect(product);
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <Search className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        <Input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="ابحث باسم المنتج أو الباركود..."
          className="pr-9 text-sm"
          dir="rtl"
        />
      </div>
      {open && matches.length > 0 && (
        <ul className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg max-h-52 overflow-y-auto">
          {matches.map((p) => (
            <li
              key={p.id}
              className="flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-primary/5 gap-2 border-b last:border-0"
              onMouseDown={(e) => {
                e.preventDefault();
                handleSelect(p);
              }}
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{p.name}</p>
                {p.barcode && (
                  <p className="text-xs text-muted-foreground font-mono">
                    {p.barcode}
                  </p>
                )}
              </div>
              <div className="text-left font-mono shrink-0">
                <span className="text-xs font-bold text-foreground block">
                  {fmt(p.sellPriceLyd)}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  تكلفة: {fmt(p.costLyd)} ({fmtUsd(p.costUsd)})
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {open && query.trim().length > 0 && matches.length === 0 && (
        <div className="absolute z-50 mt-1 w-full bg-card border border-border rounded-lg shadow-lg px-3 py-3 text-sm text-muted-foreground text-center">
          لا توجد منتجات مطابقة
        </div>
      )}
    </div>
  );
}

// ─── Purchase detail view ─────────────────────────────────────────────────────
function PurchaseDetail({
  purchaseId,
  onBack,
}: {
  purchaseId: number;
  onBack: () => void;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isAdmin = useIsAdmin();

  const { data: purchase, isLoading } = useQuery<any>({
    queryKey: ["purchase", purchaseId],
    queryFn: () => apiFetch(`/api/purchases/${purchaseId}`),
  });

  // Return goods to the supplier: quantity per purchase line
  const [isReturnOpen, setIsReturnOpen] = useState(false);
  const [returnQty, setReturnQty] = useState<Record<number, number>>({});
  const [returnNote, setReturnNote] = useState("");
  const [isReturning, setIsReturning] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isLandedCostOpen, setIsLandedCostOpen] = useState(false);
  const returnable = (item: any) =>
    Math.max(0, Math.min(Number(item.quantity) - Number(item.returnedQuantity || 0), Number(item.stock ?? Infinity)));

  const submitReturn = async () => {
    const items = Object.entries(returnQty)
      .filter(([, q]) => q > 0)
      .map(([purchaseItemId, qty]) => ({ purchaseItemId: Number(purchaseItemId), qty }));
    if (!items.length) {
      toast({ variant: "destructive", title: "حدد كمية واحدة على الأقل" });
      return;
    }
    setIsReturning(true);
    try {
      const res: any = await apiFetch(`/api/purchases/${purchaseId}/returns`, {
        method: "POST",
        body: JSON.stringify({ items, note: returnNote }),
      });
      toast({
        title: "تم إرجاع البضاعة للمورد",
        description: `القيمة ${fmt(res.valueLyd)}${res.creditLyd > 0 ? ` — أُضيف ${fmt(res.creditLyd)} رصيداً دائناً لدى المورد` : ""}`,
      });
      setIsReturnOpen(false);
      setReturnQty({});
      setReturnNote("");
      queryClient.invalidateQueries({ queryKey: ["purchase", purchaseId] });
      queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListSuppliersQueryKey() });
      invalidateAllStockQueries(queryClient);
    } catch (err: any) {
      toast({ variant: "destructive", title: "تعذر الإرجاع", description: err?.data?.error });
    } finally {
      setIsReturning(false);
    }
  };

  const confirmDelete = async () => {
    try {
      await apiFetch(`/api/purchases/${purchaseId}`, { method: "DELETE" });
      toast({ title: "تم حذف الفاتورة وتحديث المخزون" });
      queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey() });
      invalidateAllStockQueries(queryClient);
      setIsDeleteDialogOpen(false);
      onBack();
    } catch {
      toast({ variant: "destructive", title: "خطأ", description: "فشل حذف الفاتورة" });
    }
  };

  if (isLoading)
    return (
      <div className="py-20 text-center text-muted-foreground">
        جاري تحميل تفاصيل الفاتورة...
      </div>
    );
  if (!purchase) return null;

  const remainingLyd = Number(purchase.totalLyd || 0) - Number(purchase.paidLyd || 0);
  const remainingUsd = Number(purchase.totalUsd || 0) - Number(purchase.paidUsd || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="icon"
            onClick={onBack}
            className="h-9 w-9 rounded-lg"
          >
            <ArrowRight className="h-4 w-4" />
          </Button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold text-foreground">
                فاتورة مشتريات #{purchase.id}
              </h1>
              <Badge
                variant={remainingLyd > 0.01 ? "destructive" : "secondary"}
                className={remainingLyd <= 0.01 ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-0" : ""}
              >
                {remainingLyd > 0.01 ? "غير مسدّدة بالكامل" : "مسدّدة"}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-4 mt-1 text-xs text-muted-foreground">
              <span>
                المورد: <strong className="text-foreground">{purchase.supplierName}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                المخزن المستلم:
                <WarehouseBadge
                  warehouse={{
                    id: purchase.warehouseId || 1,
                    name: purchase.warehouseName,
                    isDefault: (purchase.warehouseId || 1) === 1 ? 1 : 0,
                  }}
                  compact
                />
              </span>
              <span>
                التاريخ: <strong className="text-foreground">{new Date(purchase.createdAt).toLocaleDateString("ar-LY")}</strong>
              </span>
              <span>
                سعر الدولار وقت العملية: <strong className="font-mono text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950 px-2 py-0.5 rounded border border-amber-300">1 $ = {purchase.exchangeRate ?? purchase.usdRate ?? 7.0} د.ل</strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex gap-2">
          <EditOnly section="purchases">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-primary border-primary/40 hover:bg-primary/5 font-bold"
              onClick={() => setIsLandedCostOpen(true)}
            >
              <Calculator className="h-4 w-4" />
              شحن وجمارك (Landed Costs)
            </Button>
          </EditOnly>
          <EditOnly section="purchases">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 text-amber-700 hover:text-amber-800"
              onClick={() => setIsReturnOpen(true)}
              disabled={!purchase.items?.some((i: any) => returnable(i) > 0)}
            >
              <Undo2 className="h-4 w-4" />
              إرجاع للمورد
            </Button>
          </EditOnly>
          {isAdmin && (
            <Button variant="outline" size="sm" className="gap-1.5 text-red-600 hover:text-red-700" onClick={() => setIsDeleteDialogOpen(true)}>
              <Trash2 className="h-4 w-4" />
              حذف الفاتورة
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">إجمالي الفاتورة</p>
          <p className="text-2xl font-black text-foreground font-mono mt-1">
            {fmt(purchase.totalLyd)}
          </p>
          <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-blue-600 bg-blue-50 dark:bg-blue-950">
            {fmtUsd(purchase.totalUsd)}
          </Badge>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">المبلغ المدفوع</p>
          <p className="text-2xl font-black text-emerald-600 font-mono mt-1">
            {fmt(purchase.paidLyd)}
          </p>
          <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950">
            {fmtUsd(purchase.paidUsd)}
          </Badge>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">المتبقي (دين على المنظومة)</p>
          <p
            className={`text-2xl font-black font-mono mt-1 ${remainingLyd > 0.01 ? "text-red-600" : "text-muted-foreground"}`}
          >
            {remainingLyd > 0.01 ? fmt(remainingLyd) : "مسدّد بالكامل"}
          </p>
          {remainingLyd > 0.01 && (
            <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-red-700 bg-red-50 dark:bg-red-950">
              {fmtUsd(remainingUsd)}
            </Badge>
          )}
        </div>
      </div>

      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b flex items-center justify-between bg-muted/20">
          <div className="flex items-center gap-2">
            <Package className="h-4 w-4 text-primary" />
            <span className="font-bold text-sm">
              المنتجات المشتراة ({purchase.items?.length ?? 0})
            </span>
          </div>
          <span className="text-xs text-muted-foreground font-mono">الأسعار بالدينار والدولار</span>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">المنتج</TableHead>
              <TableHead className="text-center">الكمية</TableHead>
              <TableHead className="text-right">سعر الوحدة (د.ل / $)</TableHead>
              <TableHead className="text-right">الإجمالي (د.ل / $)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!purchase.items?.length ? (
              <TableRow>
                <TableCell
                  colSpan={4}
                  className="text-center py-8 text-muted-foreground"
                >
                  لا توجد أصناف في هذه الفاتورة
                </TableCell>
              </TableRow>
            ) : (
              purchase.items?.map((item: any) => {
                // Net of goods returned to the supplier, so the lines add up to the purchase total
                const keptQty = item.quantity - Number(item.returnedQuantity || 0);
                const totalItemLyd = keptQty * item.unitCostLyd;
                const totalItemUsd = keptQty * item.unitCostUsd;
                return (
                  <TableRow key={item.id} className="hover:bg-muted/50">
                    <TableCell className="font-semibold text-foreground">
                      {item.productName}
                    </TableCell>
                    <TableCell className="text-center font-bold font-mono">
                      {item.quantity}
                      {Number(item.returnedQuantity) > 0 && (
                        <div className="text-[10px] font-normal text-amber-700">مرتجع للمورد {item.returnedQuantity}</div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-mono font-bold text-foreground">{fmt(item.unitCostLyd)}</div>
                      <div className="text-xs font-mono text-muted-foreground">{fmtUsd(item.unitCostUsd)}</div>
                    </TableCell>
                    <TableCell>
                      <div className="font-mono font-bold text-primary">{fmt(totalItemLyd)}</div>
                      <div className="text-xs font-mono text-muted-foreground">{fmtUsd(totalItemUsd)}</div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {purchase.returns?.length > 0 && (
        <div className="bg-card rounded-xl border shadow-sm p-4 space-y-2">
          <div className="font-bold text-sm flex items-center gap-2">
            <Undo2 className="h-4 w-4 text-amber-700" />
            المرتجعات للمورد (إجمالي {fmt(purchase.returnedLyd)})
          </div>
          {purchase.returns.map((r: any) => (
            <div key={r.id} className="flex justify-between text-sm border-t pt-2">
              <span>
                {new Date(r.createdAt).toLocaleDateString("en-CA")} — {r.createdBy || "—"}
                {r.note ? ` — ${r.note}` : ""}
              </span>
              <span className="font-mono">
                {fmt(r.valueLyd)}
                {r.creditLyd > 0 && <span className="text-emerald-700 text-xs"> (رصيد دائن {fmt(r.creditLyd)})</span>}
              </span>
            </div>
          ))}
        </div>
      )}

      <Dialog open={isReturnOpen} onOpenChange={setIsReturnOpen}>
        <DialogContent className="sm:max-w-[520px]" dir="rtl">
          <DialogHeader>
            <DialogTitle>إرجاع بضاعة للمورد — مشتريات #{purchase.id}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            {purchase.items?.map((item: any) => {
              const max = returnable(item);
              return (
                <div key={item.id} className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="font-medium truncate">{item.productName}</div>
                    <div className="text-xs text-muted-foreground">
                      يمكن إرجاع حتى {max} — {fmt(item.unitCostLyd)} للوحدة
                    </div>
                  </div>
                  <Input
                    type="number"
                    min={0}
                    max={max}
                    step="any"
                    disabled={max <= 0}
                    className="w-24 h-8 font-mono"
                    value={returnQty[item.id] ?? ""}
                    onChange={(e) =>
                      setReturnQty((q) => ({ ...q, [item.id]: Math.min(max, Math.max(0, Number(e.target.value) || 0)) }))
                    }
                  />
                </div>
              );
            })}
            <Input placeholder="ملاحظة (اختياري) — سبب الإرجاع" value={returnNote} onChange={(e) => setReturnNote(e.target.value)} />
            <div className="flex justify-between items-center border-t pt-3">
              <span>
                قيمة المرتجع:{" "}
                <b className="font-mono">
                  {fmt(
                    (purchase.items ?? []).reduce(
                      (s: number, i: any) => s + (returnQty[i.id] ?? 0) * Number(i.unitCostLyd || 0),
                      0,
                    ),
                  )}
                </b>
              </span>
              <Button onClick={() => void submitReturn()} disabled={isReturning} className="gap-1.5">
                {isReturning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                تأكيد الإرجاع
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              تُخصم الكمية من المخزون وتُخفض قيمة الفاتورة. إن كان المدفوع أكثر من القيمة الجديدة يُسجل الفرق رصيداً دائناً لدى المورد
              ويُستخدم تلقائياً في المشتريات القادمة منه.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isDeleteDialogOpen}
        onOpenChange={setIsDeleteDialogOpen}
        title="تأكيد حذف فاتورة المشتريات"
        description="هل أنت متأكد من حذف فاتورة المشتريات هذه؟ سيتم استرجاع الكميات المضافة للمخزون."
        confirmText="حذف الفاتورة"
        variant="destructive"
        onConfirm={confirmDelete}
      />

      <LandedCostDialog
        open={isLandedCostOpen}
        onOpenChange={setIsLandedCostOpen}
        purchaseInvoiceId={purchase.id}
        items={(purchase.items || []).map((i: any) => ({
          id: i.id,
          productId: i.productId,
          productName: i.productName || i.name,
          quantity: Number(i.quantity || 1),
          unitCostLyd: Number(i.unitCostLyd || i.unitCost || 0),
          totalLyd: Number(i.quantity || 1) * Number(i.unitCostLyd || i.unitCost || 0),
        }))}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ["purchases"] });
          queryClient.invalidateQueries({ queryKey: ["purchase", purchase.id] });
          queryClient.invalidateQueries({ queryKey: ["products"] });
        }}
      />
    </div>
  );
}

// ─── Main Purchases Component ──────────────────────────────────────────────────
export default function Purchases() {
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [selectedPurchaseId, setSelectedPurchaseId] = useState<number | null>(null);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number>(1);

  // Selected items inside the new invoice dialog
  const [selectedItems, setSelectedItems] = useState<
    {
      product: Product;
      quantity: number;
      costCurrency: "LYD" | "USD";
      unitCost: number; // cost in the selected currency
      unitCostLyd: number;
      unitCostUsd: number;
      sellPriceLyd?: number;
      sellPriceUsd?: number;
    }[]
  >([]);

  // Item input state in creation dialog
  const [pendingProduct, setPendingProduct] = useState<Product | null>(null);
  const [itemCurrency, setItemCurrency] = useState<"LYD" | "USD">("LYD");
  const [quantityToAdd, setQuantityToAdd] = useState<number>(1);
  const [costToAdd, setCostToAdd] = useState<number>(0);
  const [sellPriceToAdd, setSellPriceToAdd] = useState<number>(0);

  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
  });
  const usdRate = Number((companySettings as any)?.usd_exchange_rate || 7.0);
  const [customExchangeRate, setCustomExchangeRate] = useState<number>(7.0);

  useEffect(() => {
    if ((companySettings as any)?.usd_exchange_rate) {
      setCustomExchangeRate(Number((companySettings as any).usd_exchange_rate));
    }
  }, [companySettings]);

  const activeRate = customExchangeRate > 0 ? customExchangeRate : usdRate;

  const { data: purchases, isLoading } = useListPurchases({
    query: { queryKey: getListPurchasesQueryKey() },
  });
  const { data: suppliers } = useListSuppliers();
  const { data: products } = useListProducts();
  const { data: warehouses = [] } = useQuery<Warehouse[]>({
    queryKey: WAREHOUSES_QUERY_KEY,
    queryFn: () => apiFetch<Warehouse[]>("/api/warehouses"),
  });
  const activeWarehouses = warehouses.filter((w) => isWarehouseActive(w));
  const createMutation = useCreatePurchase();

  const form = useForm<z.infer<typeof purchaseSchema>>({
    resolver: zodResolver(purchaseSchema),
    defaultValues: { supplierId: 0, paidLyd: 0, paidUsd: 0 },
  });

  // Calculate overall totals of currently drafted invoice
  const totalInvoiceLyd = selectedItems.reduce(
    (acc, item) => acc + item.quantity * item.unitCostLyd,
    0,
  );
  const totalInvoiceUsd = selectedItems.reduce(
    (acc, item) => acc + item.quantity * item.unitCostUsd,
    0,
  );

  const watchedSupplierId = form.watch("supplierId");
  useEffect(() => {
    if (!watchedSupplierId || !suppliers) return;
    const supplier = suppliers.find((s) => s.id === Number(watchedSupplierId));
    if (supplier && Number((supplier as any).totalDebt ?? 0) <= 0) {
      form.setValue("paidLyd", totalInvoiceLyd);
      form.setValue("paidUsd", totalInvoiceUsd);
    }
  }, [watchedSupplierId, suppliers, totalInvoiceLyd, totalInvoiceUsd]);

  const handleProductSelect = (product: Product) => {
    setPendingProduct(product);
    const prefCurrency = product.costCurrency === "USD" ? "USD" : "LYD";
    setItemCurrency(prefCurrency);
    if (prefCurrency === "USD") {
      setCostToAdd(product.costUsd > 0 ? product.costUsd : (activeRate > 0 ? product.costLyd / activeRate : 0));
    } else {
      setCostToAdd(product.costLyd);
    }
    setSellPriceToAdd(product.sellPriceLyd);
    setQuantityToAdd(1);
  };

  const handleAddProduct = () => {
    if (!pendingProduct || quantityToAdd <= 0) return;

    const unitCostNum = Number(costToAdd || 0);
    const unitCostLyd = itemCurrency === "USD" ? unitCostNum * activeRate : unitCostNum;
    const unitCostUsd = itemCurrency === "USD" ? unitCostNum : (activeRate > 0 ? unitCostNum / activeRate : 0);

    setSelectedItems((prev) => {
      const existing = prev.findIndex(
        (i) => i.product.id === pendingProduct.id,
      );
      if (existing !== -1) {
        return prev.map((item, idx) =>
          idx === existing
            ? {
                ...item,
                quantity: item.quantity + quantityToAdd,
                costCurrency: itemCurrency,
                unitCost: unitCostNum,
                unitCostLyd,
                unitCostUsd,
                sellPriceLyd: sellPriceToAdd > 0 ? sellPriceToAdd : undefined,
              }
            : item,
        );
      }
      return [
        ...prev,
        {
          product: pendingProduct,
          quantity: quantityToAdd,
          costCurrency: itemCurrency,
          unitCost: unitCostNum,
          unitCostLyd,
          unitCostUsd,
          sellPriceLyd: sellPriceToAdd > 0 ? sellPriceToAdd : undefined,
        },
      ];
    });

    setPendingProduct(null);
    setQuantityToAdd(1);
    setCostToAdd(0);
    setSellPriceToAdd(0);
  };

  const handleRemoveProduct = (index: number) =>
    setSelectedItems((prev) => prev.filter((_, i) => i !== index));

  const onSubmit = (data: z.infer<typeof purchaseSchema>) => {
    if (selectedItems.length === 0) {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: "يجب إضافة صنف واحد على الأقل في الفاتورة",
      });
      return;
    }

    createMutation.mutate(
      {
        data: {
          supplierId: data.supplierId,
          warehouseId: selectedWarehouseId || 1,
          paidLyd: data.paidLyd,
          paidUsd: data.paidUsd ?? (activeRate > 0 ? data.paidLyd / activeRate : 0),
          exchangeRate: activeRate,
          items: selectedItems.map((item) => ({
            productId: item.product.id,
            quantity: item.quantity,
            unitCost: item.unitCost,
            costCurrency: item.costCurrency,
            unitCostLyd: item.unitCostLyd,
            unitCostUsd: item.unitCostUsd,
            sellPriceLyd: item.sellPriceLyd,
          })),
        } as any,
      },
      {
        onSuccess: () => {
          toast({ title: "تم إنشاء فاتورة المشتريات وتحديث أسعار وتكاليف المخزون بنجاح" });
          setIsAddOpen(false);
          form.reset();
          setSelectedWarehouseId(1);
          setSelectedItems([]);
          setPendingProduct(null);
          queryClient.invalidateQueries({ queryKey: getListPurchasesQueryKey() });
          queryClient.invalidateQueries({ queryKey: ["suppliers"] });
          queryClient.invalidateQueries({ queryKey: ["finance-summary"] });
          invalidateAllStockQueries(queryClient);
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error || "تعذر إنشاء الفاتورة",
          });
        },
      },
    );
  };

  // Summary KPIs for purchases list
  const totalPurchasesLyd = (purchases || []).reduce((s, p) => s + Number(p.totalLyd || 0), 0);
  const totalPurchasesUsd = (purchases || []).reduce((s, p: any) => s + Number(p.totalUsd || (Number(p.exchangeRate || usdRate) > 0 ? Number(p.totalLyd || 0) / Number(p.exchangeRate || usdRate) : 0)), 0);

  const totalPaidLyd = (purchases || []).reduce((s, p) => s + Number(p.paidLyd || 0), 0);
  const totalPaidUsd = (purchases || []).reduce((s, p: any) => s + Number(p.paidUsd || (Number(p.exchangeRate || usdRate) > 0 ? Number(p.paidLyd || 0) / Number(p.exchangeRate || usdRate) : 0)), 0);

  const totalDebtLyd = totalPurchasesLyd - totalPaidLyd;
  const totalDebtUsd = totalPurchasesUsd - totalPaidUsd;

  if (selectedPurchaseId !== null) {
    return (
      <PurchaseDetail
        purchaseId={selectedPurchaseId}
        onBack={() => setSelectedPurchaseId(null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-2 border-b">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <ShoppingBag className="h-6 w-6 text-primary" />
            <span>المشتريات وفواتير التوريد</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            تسجيل فواتير المشتريات بالدولار والدينار، وتحديث تكاليف وأسعار المخزون تلقائياً
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 bg-amber-500/10 border border-amber-300 dark:border-amber-700/60 rounded-xl px-3.5 py-1.5 shadow-sm">
            <Coins className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="text-xs text-muted-foreground font-medium">سعر صرف الدولار:</span>
            <span className="font-mono font-black text-amber-800 dark:text-amber-300 text-sm bg-amber-100 dark:bg-amber-950 px-2 py-0.5 rounded border border-amber-300">
              1 $ = {usdRate} د.ل
            </span>
          </div>

          <EditOnly section="purchases">
            <Button className="gap-2 font-bold" onClick={() => setIsAddOpen(true)}>
              <Plus className="h-4 w-4" />
              فاتورة مشتريات جديدة
            </Button>
          </EditOnly>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">إجمالي المشتريات الكلي</p>
          <p className="text-2xl font-black text-blue-600 font-mono mt-1">
            {fmt(totalPurchasesLyd)}
          </p>
          <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-blue-700 bg-blue-50 dark:bg-blue-950">
            {fmtUsd(totalPurchasesUsd)}
          </Badge>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">إجمالي المدفوع للموردين</p>
          <p className="text-2xl font-black text-emerald-600 font-mono mt-1">
            {fmt(totalPaidLyd)}
          </p>
          <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950">
            {fmtUsd(totalPaidUsd)}
          </Badge>
        </div>

        <div className="bg-card border rounded-xl p-4 shadow-sm">
          <p className="text-xs text-muted-foreground font-medium">الديون المستحقة للموردين</p>
          <p className={`text-2xl font-black font-mono mt-1 ${totalDebtLyd > 0.01 ? "text-amber-600" : "text-muted-foreground"}`}>
            {fmt(totalDebtLyd)}
          </p>
          <Badge variant="outline" className="mt-1 font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950">
            {fmtUsd(totalDebtUsd)}
          </Badge>
        </div>
      </div>

      {/* Purchases Table */}
      <div className="bg-card rounded-xl border shadow-sm overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">رقم الفاتورة</TableHead>
              <TableHead className="text-right">التاريخ</TableHead>
              <TableHead className="text-right">المورد</TableHead>
              <TableHead className="text-right">سعر الدولار وقت الشراء</TableHead>
              <TableHead className="text-right">الإجمالي (د.ل / $)</TableHead>
              <TableHead className="text-right">المدفوع (د.ل / $)</TableHead>
              <TableHead className="text-right">المتبقي (د.ل / $)</TableHead>
              <TableHead className="w-8"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-10 text-muted-foreground">
                  جاري التحميل...
                </TableCell>
              </TableRow>
            ) : !purchases?.length ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-10 text-muted-foreground">
                  لا توجد فواتير مشتريات مسجلة
                </TableCell>
              </TableRow>
            ) : (
              purchases.map((purchase: any) => {
                const pRate = Number(purchase.exchangeRate || usdRate);
                const totalLyd = Number(purchase.totalLyd || 0);
                const paidLyd = Number(purchase.paidLyd || 0);
                const totalUsd = Number(purchase.totalUsd || (pRate > 0 ? totalLyd / pRate : 0));
                const paidUsd = Number(purchase.paidUsd || (pRate > 0 ? paidLyd / pRate : 0));
                const remainingLyd = totalLyd - paidLyd;
                const remainingUsd = totalUsd - paidUsd;

                return (
                  <TableRow
                    key={purchase.id}
                    className="hover:bg-primary/5 cursor-pointer transition-colors"
                    onClick={() => setSelectedPurchaseId(purchase.id)}
                  >
                    <TableCell className="font-bold font-mono text-primary">
                      #{purchase.id}
                    </TableCell>
                    <TableCell className="text-xs">
                      {new Date(purchase.createdAt).toLocaleDateString("ar-LY")}
                    </TableCell>
                    <TableCell className="font-semibold text-foreground">
                      <div>{purchase.supplierName}</div>
                      {purchase.warehouseId && (
                        <div className="mt-1">
                          <WarehouseBadge
                            warehouse={{
                              id: purchase.warehouseId,
                              name: purchase.warehouseName,
                              isDefault: purchase.warehouseId === 1 ? 1 : 0,
                            }}
                            compact
                          />
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300">
                        1 $ = {pRate} د.ل
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="font-mono font-bold text-foreground">{fmt(totalLyd)}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(totalUsd)}</div>
                    </TableCell>
                    <TableCell>
                      <div className="font-mono font-bold text-emerald-600">{fmt(paidLyd)}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(paidUsd)}</div>
                    </TableCell>
                    <TableCell>
                      {remainingLyd > 0.01 ? (
                        <div>
                          <div className="font-mono font-bold text-red-600">{fmt(remainingLyd)}</div>
                          <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(remainingUsd)}</div>
                        </div>
                      ) : (
                        <Badge variant="secondary" className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-0 text-xs">
                          مسدّدة
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* New Purchase Invoice Dialog */}
      <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader className="text-right pr-8">
            <DialogTitle className="flex items-center justify-between text-right">
              <span className="flex items-center gap-2">
                <ShoppingBag className="h-5 w-5 text-primary" />
                <span>فاتورة مشتريات جديدة</span>
              </span>
              <Badge variant="outline" className="bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700 font-mono text-xs">
                سعر الصرف المعتمد: 1 $ = {activeRate} د.ل
              </Badge>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-5 pt-2">
            {/* Supplier, Warehouse & Exchange Rate Header */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-muted/30 p-3 rounded-xl border">
              <div>
                <label className="text-xs font-bold text-foreground block mb-1">المورد</label>
                <Select
                  value={String(form.watch("supplierId") || "")}
                  onValueChange={(val) => form.setValue("supplierId", Number(val), { shouldValidate: true })}
                >
                  <SelectTrigger aria-invalid={!!form.formState.errors.supplierId}>
                    <SelectValue placeholder="اختر المورد..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(suppliers || []).map((s: any) => (
                      <SelectItem key={s.id} value={String(s.id)}>
                        {s.name} {s.phone ? `(${s.phone})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {form.formState.errors.supplierId && (
                  <p role="alert" className="text-xs text-destructive mt-1">{form.formState.errors.supplierId.message}</p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-foreground">استلام في مخزن</label>
                  <WarehouseBadge
                    warehouse={
                      activeWarehouses.find((w) => w.id === selectedWarehouseId) ?? {
                        id: selectedWarehouseId,
                        isDefault: selectedWarehouseId === 1 ? 1 : 0,
                      }
                    }
                    compact
                  />
                </div>
                <Select
                  value={String(selectedWarehouseId)}
                  onValueChange={(val) => setSelectedWarehouseId(Number(val))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="اختر المخزن..." />
                  </SelectTrigger>
                  <SelectContent>
                    {activeWarehouses.length > 0 ? (
                      activeWarehouses.map((w) => (
                        <SelectItem key={w.id} value={String(w.id)}>
                          {getWarehouseDisplayName(w)}
                        </SelectItem>
                      ))
                    ) : (
                      <SelectItem value="1">المحل — المستودع الرئيسي</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-foreground">
                    سعر الدولار وقت العملية (1$ = X د.ل)
                  </label>
                  <span className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-300/40">
                    مجمد للفاتورة
                  </span>
                </div>
                <NumericInput
                  min={0.01}
                  value={customExchangeRate}
                  emptyAsZero={false}
                  onChange={(newRate) => {
                    const effectiveRate = newRate > 0 ? newRate : 1;
                    setCustomExchangeRate(effectiveRate);
                    // Recalculate selected items
                    setSelectedItems((prev) =>
                      prev.map((item) => {
                        const uCost = item.unitCost;
                        const isUsd = item.costCurrency === "USD";
                        return {
                          ...item,
                          unitCostLyd: isUsd ? uCost * effectiveRate : uCost,
                          unitCostUsd: isUsd ? uCost : (effectiveRate > 0 ? uCost / effectiveRate : 0),
                        };
                      })
                    );
                  }}
                  className="font-mono font-black text-amber-700 dark:text-amber-300"
                />
              </div>
            </div>

            {/* Add Item Section */}
            <div className="bg-card border-2 border-primary/20 rounded-xl p-4 space-y-3">
              <h3 className="text-xs font-bold text-foreground">إضافة أصناف للفاتورة</h3>

              <div>
                <label className="text-xs text-muted-foreground block mb-1">اختيار الصنف</label>
                <ProductSearch products={products} onSelect={handleProductSelect} />
              </div>

              {pendingProduct && (
                <div className="bg-primary/5 border border-primary/20 rounded-xl p-3.5 space-y-3">
                  <div className="flex justify-between items-center gap-2 flex-wrap">
                    <span className="font-bold text-sm text-primary">{pendingProduct.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      بالمخزن المحدد: <b className="text-foreground">{getProductWarehouseStock(pendingProduct, selectedWarehouseId)}</b> • الإجمالي: {pendingProduct.stock} {(pendingProduct as any).unit ?? ""}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="text-xs font-bold block mb-1">الكمية المشتراة</label>
                      <NumericInput
                        min={0.001}
                        value={quantityToAdd}
                        emptyAsZero={false}
                        onChange={(val) => setQuantityToAdd(val > 0 ? val : 1)}
                        className="font-mono font-bold"
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold block mb-1">عملة التكلفة</label>
                      <Select
                        value={itemCurrency}
                        onValueChange={(val: "LYD" | "USD") => {
                          setItemCurrency(val);
                          if (val === "USD" && itemCurrency === "LYD") {
                            setCostToAdd(activeRate > 0 ? Number(costToAdd) / activeRate : 0);
                          } else if (val === "LYD" && itemCurrency === "USD") {
                            setCostToAdd(Number(costToAdd) * activeRate);
                          }
                        }}
                      >
                        <SelectTrigger className="font-bold">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="LYD">دينار (د.ل)</SelectItem>
                          <SelectItem value="USD">دولار ($)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div>
                      <label className="text-xs font-bold block mb-1">
                        سعر التكلفة للوحدة ({itemCurrency === "USD" ? "$" : "د.ل"})
                      </label>
                      <NumericInput
                        min={0}
                        value={costToAdd}
                        onChange={setCostToAdd}
                        className="font-mono font-bold text-primary"
                        placeholder="0.00"
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold block mb-1">سعر البيع المقترح (د.ل)</label>
                      <NumericInput
                        min={0}
                        value={sellPriceToAdd}
                        onChange={setSellPriceToAdd}
                        className="font-mono font-bold"
                        placeholder="0.00"
                      />
                    </div>
                  </div>

                  {/* Live calculation for pending item */}
                  <div className="flex flex-wrap justify-between items-center bg-card p-2 rounded-lg border text-xs font-mono">
                    <span className="text-muted-foreground">
                      المعادل: {itemCurrency === "USD" ? `${fmt(costToAdd * activeRate)} للقطعة` : `${fmtUsd(activeRate > 0 ? costToAdd / activeRate : 0)} للقطعة`}
                    </span>
                    <span className="font-bold text-foreground">
                      إجمالي البند: {itemCurrency === "USD" ? `${fmtUsd(quantityToAdd * costToAdd)} = ${fmt(quantityToAdd * costToAdd * activeRate)}` : `${fmt(quantityToAdd * costToAdd)} = ${fmtUsd(activeRate > 0 ? (quantityToAdd * costToAdd) / activeRate : 0)}`}
                    </span>
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setPendingProduct(null)}>
                      إلغاء
                    </Button>
                    <Button size="sm" onClick={handleAddProduct} className="font-bold gap-1.5">
                      <Plus className="h-4 w-4" />
                      إدراج في الفاتورة
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Invoice items table */}
            <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
              <div className="px-4 py-2.5 border-b font-bold text-xs bg-muted/20 flex justify-between items-center">
                <span>بنود الفاتورة الحالية ({selectedItems.length})</span>
                <span>المبالغ بالدينار والدولار</span>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-right">المنتج</TableHead>
                    <TableHead className="text-center">الكمية</TableHead>
                    <TableHead className="text-right">سعر الوحدة</TableHead>
                    <TableHead className="text-right">الإجمالي</TableHead>
                    <TableHead className="w-10"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selectedItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-6 text-muted-foreground text-xs">
                        لم يتم إضافة أي منتجات بعد. استخدم البحث بالأعلى لإضافة الأصناف.
                      </TableCell>
                    </TableRow>
                  ) : (
                    selectedItems.map((item, idx) => (
                      <TableRow key={idx}>
                        <TableCell className="font-medium text-sm">{item.product.name}</TableCell>
                        <TableCell className="text-center font-bold font-mono">{item.quantity}</TableCell>
                        <TableCell>
                          <div className="font-mono font-bold text-foreground">{fmt(item.unitCostLyd)}</div>
                          <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(item.unitCostUsd)}</div>
                        </TableCell>
                        <TableCell>
                          <div className="font-mono font-bold text-primary">{fmt(item.quantity * item.unitCostLyd)}</div>
                          <div className="text-[11px] font-mono text-muted-foreground">{fmtUsd(item.quantity * item.unitCostUsd)}</div>
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-red-500 hover:text-red-700"
                            onClick={() => handleRemoveProduct(idx)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {/* Summary and payment fields */}
            {selectedItems.length > 0 && (
              <div className="bg-muted/40 p-4 rounded-xl border space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-card p-3 rounded-lg border text-center">
                    <span className="text-xs text-muted-foreground block">إجمالي الفاتورة بالدينار</span>
                    <span className="text-2xl font-black text-primary font-mono">{fmt(totalInvoiceLyd)}</span>
                  </div>
                  <div className="bg-card p-3 rounded-lg border text-center">
                    <span className="text-xs text-muted-foreground block">إجمالي الفاتورة بالدولار</span>
                    <span className="text-2xl font-black text-amber-600 font-mono">{fmtUsd(totalInvoiceUsd)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="text-xs font-bold block mb-1">المبلغ المدفوع للمورد (د.ل)</label>
                    <NumericInput
                      min={0}
                      value={form.watch("paidLyd")}
                      onChange={(val) => {
                        form.setValue("paidLyd", val);
                        const rate = customExchangeRate > 0 ? customExchangeRate : usdRate;
                        form.setValue("paidUsd", rate > 0 ? Math.round((val / rate) * 100) / 100 : 0);
                      }}
                      className="font-mono font-bold text-emerald-600"
                      placeholder="0.00"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold block mb-1">المبلغ المدفوع للمورد ($)</label>
                    <NumericInput
                      min={0}
                      value={form.watch("paidUsd")}
                      onChange={(val) => {
                        form.setValue("paidUsd", val);
                        const rate = customExchangeRate > 0 ? customExchangeRate : usdRate;
                        form.setValue("paidLyd", Math.round(val * rate * 100) / 100);
                      }}
                      className="font-mono font-bold text-emerald-600"
                      placeholder="0.00"
                    />
                  </div>
                </div>

                <div className="flex justify-between items-center text-xs font-semibold px-2">
                  <span>المتبقي ديناً على المنظومة:</span>
                  <span className="font-mono font-bold text-red-600">
                    {fmt(Math.max(0, totalInvoiceLyd - Number(form.watch("paidLyd") || 0)))} ({fmtUsd(Math.max(0, totalInvoiceUsd - Number(form.watch("paidUsd") || 0)))})
                  </span>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button type="button" variant="outline" onClick={() => setIsAddOpen(false)}>
                إلغاء
              </Button>
              <Button
                type="button"
                onClick={form.handleSubmit(onSubmit)}
                disabled={createMutation.isPending || selectedItems.length === 0}
                className="font-bold bg-primary hover:bg-primary/90"
              >
                حفظ فاتورة المشتريات
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
