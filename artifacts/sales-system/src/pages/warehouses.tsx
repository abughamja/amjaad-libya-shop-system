import React, { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeftRight,
  Boxes,
  Building2,
  CheckCircle2,
  FileText,
  Loader2,
  MapPin,
  Package,
  Pencil,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Store,
  Trash2,
  Warehouse as WarehouseIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, KpiGridSkeleton, TableSkeleton } from "@/components/ui-states";
import { WarehouseBadge } from "@/components/warehouse-badge";
import { useToast } from "@/hooks/use-toast";
import {
  apiFetch,
  classifyLowStockAlert,
  getWarehouseDisplayName,
  invalidateAllStockQueries,
  isShopWarehouse,
  isWarehouseActive,
  QUICK_TRANSFER_STORAGE_KEY,
  STOCK_MATRIX_QUERY_KEY,
  StockMatrixItem,
  StockMatrixResponse,
  StockTransfer,
  TRANSFERS_QUERY_KEY,
  Warehouse,
  WAREHOUSES_QUERY_KEY,
} from "@/lib/warehouses";
import { EditOnly } from "@/lib/auth";

export { QUICK_TRANSFER_STORAGE_KEY };

interface QuickTransferDraft {
  fromWarehouseId?: number;
  toWarehouseId?: number;
  productId: number;
  quantity?: number;
  notes?: string;
}

interface TransferLineDraft {
  productId: number;
  name: string;
  barcode?: string | null;
  unit: string;
  quantity: number;
}

interface RackEditTarget {
  warehouse: Warehouse;
  item: StockMatrixItem;
  locationRack: string;
  minStock: number;
}

function formatQty(val: number | undefined | null) {
  return Number(val || 0).toLocaleString("en-US", { maximumFractionDigits: 3 });
}

function getMatrixCell(item: StockMatrixItem, warehouseId: number) {
  return (
    item.byWarehouse?.[String(warehouseId)] ??
    (item.byWarehouse as any)?.[warehouseId] ?? {
      stock: 0,
      minStock: item.minStock ?? 0,
      locationRack: "",
    }
  );
}

/* ─────────────────── Transfer Voucher Printable Body ─────────────────── */

function TransferVoucherBody({
  transfer,
  companySettings,
}: {
  transfer: StockTransfer;
  companySettings?: any;
}) {
  const shopName = companySettings?.name || companySettings?.company_name || "منظومة أمجاد ليبيا";
  const shopPhone = companySettings?.phone || companySettings?.company_phone || "";
  const shopAddress = companySettings?.address || companySettings?.company_address || "";
  const totalQty = (transfer.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);

  return (
    <div
      id="print-transfer"
      dir="rtl"
      className="bg-white text-slate-950 p-6 sm:p-8 text-sm space-y-5"
      style={{ fontFamily: "Cairo, Arial, sans-serif" }}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
        <div>
          <h2 className="text-xl font-extrabold text-slate-950">{shopName}</h2>
          {shopAddress && <p className="text-xs text-slate-600 mt-0.5">{shopAddress}</p>}
          {shopPhone && (
            <p className="text-xs text-slate-600 font-mono" dir="ltr">
              {shopPhone}
            </p>
          )}
        </div>
        <div className="text-left">
          <h3 className="text-lg font-extrabold text-slate-950">سند تحويل مخزني داخلي</h3>
          <p className="text-xs font-mono font-bold text-slate-700 mt-0.5" dir="ltr">
            {transfer.transferNumber}
          </p>
          <p className="text-xs text-slate-600 mt-0.5">
            {new Date(transfer.createdAt).toLocaleString("ar-LY")}
          </p>
        </div>
      </div>

      {/* Source / Destination */}
      <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-300 rounded-lg p-3.5 text-xs">
        <div>
          <span className="text-slate-500 block mb-0.5">من المخزن (المُرسِل):</span>
          <strong className="text-sm text-slate-950">
            {transfer.fromWarehouseName ||
              (transfer.fromWarehouseId === 1 ? "المحل — المستودع الرئيسي" : `مخزن #${transfer.fromWarehouseId}`)}
          </strong>
        </div>
        <div>
          <span className="text-slate-500 block mb-0.5">إلى المخزن (المُستلِم):</span>
          <strong className="text-sm text-slate-950">
            {transfer.toWarehouseName ||
              (transfer.toWarehouseId === 1 ? "المحل — المستودع الرئيسي" : `مخزن #${transfer.toWarehouseId}`)}
          </strong>
        </div>
        {transfer.dispatchedBy && (
          <div>
            <span className="text-slate-500">المُنفِّذ: </span>
            <strong className="text-slate-900">{transfer.dispatchedBy}</strong>
          </div>
        )}
        <div>
          <span className="text-slate-500">الحالة: </span>
          <strong className="text-emerald-700">
            {transfer.status === "completed" ? "مكتمل ومُرحل" : transfer.status}
          </strong>
        </div>
        {transfer.notes && (
          <div className="col-span-2 pt-1.5 border-t border-slate-200">
            <span className="text-slate-500">ملاحظات: </span>
            <span className="text-slate-900">{transfer.notes}</span>
          </div>
        )}
      </div>

      {/* Items Table */}
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="bg-slate-100 text-slate-900">
            <th className="border border-slate-300 px-2.5 py-2 text-right w-10">#</th>
            <th className="border border-slate-300 px-2.5 py-2 text-right">اسم الصنف</th>
            <th className="border border-slate-300 px-2.5 py-2 text-center w-32">الباركود</th>
            <th className="border border-slate-300 px-2.5 py-2 text-center w-24">الكمية المحولة</th>
            <th className="border border-slate-300 px-2.5 py-2 text-center w-20">الوحدة</th>
          </tr>
        </thead>
        <tbody>
          {(transfer.items || []).map((it, idx) => (
            <tr key={`${it.productId}-${idx}`}>
              <td className="border border-slate-300 px-2.5 py-2 text-center font-mono text-slate-500">
                {idx + 1}
              </td>
              <td className="border border-slate-300 px-2.5 py-2 font-bold text-slate-900">
                {it.productName}
              </td>
              <td className="border border-slate-300 px-2.5 py-2 text-center font-mono text-slate-600" dir="ltr">
                {it.barcode || "—"}
              </td>
              <td className="border border-slate-300 px-2.5 py-2 text-center font-mono font-extrabold text-slate-950">
                {formatQty(it.quantity)}
              </td>
              <td className="border border-slate-300 px-2.5 py-2 text-center text-slate-700">
                {it.unit || "قطعة"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Summary & Signatures */}
      <div className="flex items-center justify-between text-xs font-bold border-t border-slate-300 pt-2">
        <span>عدد الأصناف: {(transfer.items || []).length}</span>
        <span>إجمالي الوحدات المحولة: {formatQty(totalQty)}</span>
      </div>

      <div className="grid grid-cols-3 gap-6 pt-8 text-center text-xs text-slate-700">
        <div className="border-t border-slate-400 pt-2">توقيع أمين المخزن المُرسِل</div>
        <div className="border-t border-slate-400 pt-2">توقيع السائق / الناقل</div>
        <div className="border-t border-slate-400 pt-2">توقيع أمين المخزن المُستلِم</div>
      </div>
    </div>
  );
}

/* ─────────────────── Main Page ─────────────────── */

export default function WarehousesPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<"matrix" | "transfers">("matrix");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [alertFilter, setAlertFilter] = useState<"all" | "transfer_needed" | "total_low">("all");

  // Warehouse Add / Edit Modal state
  const [warehouseModalOpen, setWarehouseModalOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);
  const [whName, setWhName] = useState("");
  const [whCode, setWhCode] = useState("");
  const [whAddress, setWhAddress] = useState("");
  const [whPhone, setWhPhone] = useState("");
  const [whIsActive, setWhIsActive] = useState(true);

  // Rack Edit Modal state
  const [rackTarget, setRackTarget] = useState<RackEditTarget | null>(null);

  // Instant Transfer Creator Modal state
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [fromWhId, setFromWhId] = useState<number>(0);
  const [toWhId, setToWhId] = useState<number>(1);
  const [transferNotes, setTransferNotes] = useState("");
  const [transferLines, setTransferLines] = useState<TransferLineDraft[]>([]);
  const [transferProductSearch, setTransferProductSearch] = useState("");

  // Transfer Voucher Preview state
  const [previewTransfer, setPreviewTransfer] = useState<StockTransfer | null>(null);

  // Queries
  const {
    data: warehouses = [],
    isLoading: loadingWarehouses,
    refetch: refetchWarehouses,
  } = useQuery<Warehouse[]>({
    queryKey: WAREHOUSES_QUERY_KEY,
    queryFn: () => apiFetch<Warehouse[]>("/api/warehouses"),
  });

  const {
    data: stockMatrix,
    isLoading: loadingMatrix,
    refetch: refetchMatrix,
  } = useQuery<StockMatrixResponse>({
    queryKey: STOCK_MATRIX_QUERY_KEY,
    queryFn: () => apiFetch<StockMatrixResponse>("/api/warehouses/stock-matrix"),
  });

  const {
    data: transfers = [],
    isLoading: loadingTransfers,
    refetch: refetchTransfers,
  } = useQuery<StockTransfer[]>({
    queryKey: TRANSFERS_QUERY_KEY,
    queryFn: () => apiFetch<StockTransfer[]>("/api/warehouses/transfers"),
  });

  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
  });

  const matrixWarehouses = useMemo(
    () => (stockMatrix?.warehouses?.length ? stockMatrix.warehouses : warehouses),
    [stockMatrix?.warehouses, warehouses],
  );

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => isWarehouseActive(w)),
    [warehouses],
  );

  const shopWarehouse = useMemo(
    () => warehouses.find((w) => isShopWarehouse(w)) ?? warehouses[0] ?? null,
    [warehouses],
  );

  const externalWarehouses = useMemo(
    () => activeWarehouses.filter((w) => !isShopWarehouse(w)),
    [activeWarehouses],
  );

  const matrixItems = stockMatrix?.items ?? [];

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of matrixItems) {
      if (item.category) set.add(item.category);
    }
    return Array.from(set);
  }, [matrixItems]);

  const transferNeededCount = useMemo(
    () =>
      matrixItems.filter((it) => classifyLowStockAlert(it).needsShopTransfer).length,
    [matrixItems],
  );

  const totalLowCount = useMemo(
    () =>
      matrixItems.filter((it) => classifyLowStockAlert(it).needsSupplierReorder).length,
    [matrixItems],
  );

  const filteredMatrixItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return matrixItems.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) {
        return false;
      }
      const alert = classifyLowStockAlert(item);
      if (alertFilter === "transfer_needed" && !alert.needsShopTransfer) {
        return false;
      }
      if (alertFilter === "total_low" && !alert.needsSupplierReorder) {
        return false;
      }
      if (!q) return true;
      const matchesCore =
        item.name.toLowerCase().includes(q) ||
        (item.barcode ?? "").toLowerCase().includes(q) ||
        (item.category ?? "").toLowerCase().includes(q);
      if (matchesCore) return true;
      return matrixWarehouses.some((w) =>
        getMatrixCell(item, w.id).locationRack.toLowerCase().includes(q),
      );
    });
  }, [matrixItems, search, categoryFilter, alertFilter, matrixWarehouses]);

  // Open Quick Transfer from Dashboard / Requisitions handoff
  useEffect(() => {
    const raw = sessionStorage.getItem(QUICK_TRANSFER_STORAGE_KEY);
    if (!raw || warehouses.length === 0 || !stockMatrix) return;
    try {
      const draft: QuickTransferDraft = JSON.parse(raw);
      sessionStorage.removeItem(QUICK_TRANSFER_STORAGE_KEY);
      const item = stockMatrix.items.find((it) => it.productId === Number(draft.productId));
      if (!item) return;

      const shopId = shopWarehouse?.id ?? 1;
      let bestSourceId = draft.fromWarehouseId;
      if (!bestSourceId) {
        let bestStock = -1;
        for (const w of externalWarehouses) {
          const st = Number(getMatrixCell(item, w.id).stock || 0);
          if (st > bestStock) {
            bestStock = st;
            bestSourceId = w.id;
          }
        }
      }
      if (!bestSourceId && externalWarehouses[0]) {
        bestSourceId = externalWarehouses[0].id;
      }
      const sourceStock = bestSourceId
        ? Number(getMatrixCell(item, bestSourceId).stock || 0)
        : 0;
      const suggestedQty =
        draft.quantity && draft.quantity > 0
          ? Math.min(sourceStock || draft.quantity, draft.quantity)
          : Math.max(
              1,
              Math.min(
                sourceStock || 1,
                Math.max(1, item.minStock * 2 - item.shopStock),
              ),
            );

      setFromWhId(bestSourceId || shopId);
      setToWhId(draft.toWarehouseId ?? shopId);
      setTransferNotes(draft.notes || "تموين سريع لرف المحل");
      setTransferLines([
        {
          productId: item.productId,
          name: item.name,
          barcode: item.barcode,
          unit: item.unit || "قطعة",
          quantity: suggestedQty,
        },
      ]);
      setTransferProductSearch("");
      setTransferModalOpen(true);
    } catch {
      sessionStorage.removeItem(QUICK_TRANSFER_STORAGE_KEY);
    }
  }, [warehouses, stockMatrix, shopWarehouse, externalWarehouses]);

  // Mutations
  const saveWarehouseMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: whName.trim(),
        code: whCode.trim() || undefined,
        address: whAddress.trim(),
        phone: whPhone.trim(),
        ...(editingWarehouse && !isShopWarehouse(editingWarehouse)
          ? { isActive: whIsActive }
          : {}),
      };
      if (editingWarehouse) {
        return apiFetch<Warehouse>(`/api/warehouses/${editingWarehouse.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      }
      return apiFetch<Warehouse>("/api/warehouses", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      toast({
        title: editingWarehouse ? "تم تحديث بيانات المخزن" : "تمت إضافة المخزن الخارجي بنجاح",
      });
      setWarehouseModalOpen(false);
      invalidateAllStockQueries(queryClient);
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "تعذر حفظ المخزن",
        description: err?.error || err?.message || "تحقق من البيانات المدخلة",
      });
    },
  });

  const saveRackMutation = useMutation({
    mutationFn: async () => {
      if (!rackTarget) return;
      return apiFetch(`/api/warehouses/${rackTarget.warehouse.id}/rack`, {
        method: "PUT",
        body: JSON.stringify({
          productId: rackTarget.item.productId,
          locationRack: rackTarget.locationRack.trim(),
          minStock: rackTarget.minStock,
        }),
      });
    },
    onSuccess: () => {
      toast({ title: "تم حفظ كود الرف وحد التنبيه" });
      setRackTarget(null);
      invalidateAllStockQueries(queryClient);
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "تعذر تحديث الرف",
        description: err?.error || err?.message,
      });
    },
  });

  const createTransferMutation = useMutation({
    mutationFn: async () => {
      return apiFetch<StockTransfer>("/api/warehouses/transfers", {
        method: "POST",
        body: JSON.stringify({
          fromWarehouseId: fromWhId,
          toWarehouseId: toWhId,
          notes: transferNotes.trim(),
          items: transferLines.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
          })),
        }),
      });
    },
    onSuccess: (created) => {
      toast({
        title: "تم تنفيذ التحويل المخزني بنجاح",
        description: `رقم السند: ${created?.transferNumber || "جديد"} — تم تحديث أرصدة المخازن فورياً`,
      });
      setTransferModalOpen(false);
      setTransferLines([]);
      setTransferNotes("");
      invalidateAllStockQueries(queryClient);
      if (created?.id) {
        setPreviewTransfer(created);
      }
      setActiveTab("transfers");
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "تعذر إتمام التحويل",
        description: err?.error || err?.message || "تحقق من الكميات المتوفرة بالمصدر",
      });
    },
  });

  // Open helpers
  const openAddWarehouse = () => {
    setEditingWarehouse(null);
    setWhName("");
    setWhCode("");
    setWhAddress("");
    setWhPhone("");
    setWhIsActive(true);
    setWarehouseModalOpen(true);
  };

  const openEditWarehouse = (w: Warehouse) => {
    setEditingWarehouse(w);
    setWhName(w.name);
    setWhCode(w.code || "");
    setWhAddress(w.address || "");
    setWhPhone(w.phone || "");
    setWhIsActive(isWarehouseActive(w));
    setWarehouseModalOpen(true);
  };

  const openTransferModal = (prefill?: {
    fromWarehouseId?: number;
    toWarehouseId?: number;
    item?: StockMatrixItem;
  }) => {
    const defaultShopId = shopWarehouse?.id ?? 1;
    const firstExternalId = externalWarehouses[0]?.id ?? defaultShopId;

    let initialFrom = prefill?.fromWarehouseId ?? firstExternalId;
    const initialTo = prefill?.toWarehouseId ?? defaultShopId;

    if (prefill?.item && !prefill.fromWarehouseId) {
      let bestId = firstExternalId;
      let bestQty = -1;
      for (const w of activeWarehouses) {
        if (w.id === initialTo) continue;
        const st = Number(getMatrixCell(prefill.item, w.id).stock || 0);
        if (st > bestQty) {
          bestQty = st;
          bestId = w.id;
        }
      }
      initialFrom = bestId;
    }

    if (initialFrom === initialTo && activeWarehouses.length > 1) {
      const alt = activeWarehouses.find((w) => w.id !== initialTo);
      if (alt) initialFrom = alt.id;
    }

    setFromWhId(initialFrom);
    setToWhId(initialTo);
    setTransferNotes(prefill?.item ? "تموين رف المحل من المخزن الخارجي" : "");
    setTransferProductSearch("");

    if (prefill?.item) {
      const available = Number(getMatrixCell(prefill.item, initialFrom).stock || 0);
      const needed = Math.max(
        1,
        prefill.item.minStock * 2 - prefill.item.shopStock,
      );
      const qty = available > 0 ? Math.min(available, needed) : 1;
      setTransferLines([
        {
          productId: prefill.item.productId,
          name: prefill.item.name,
          barcode: prefill.item.barcode,
          unit: prefill.item.unit || "قطعة",
          quantity: qty,
        },
      ]);
    } else {
      setTransferLines([]);
    }

    setTransferModalOpen(true);
  };

  const swapTransferWarehouses = () => {
    setFromWhId(toWhId);
    setToWhId(fromWhId);
  };

  const addProductToTransfer = (item: StockMatrixItem) => {
    const existing = transferLines.find((l) => l.productId === item.productId);
    const avail = Number(getMatrixCell(item, fromWhId).stock || 0);
    if (existing) {
      toast({
        title: "الصنف مضاف مسبقاً",
        description: "يمكنك تعديل الكمية مباشرة من القائمة أدناه",
      });
      return;
    }
    if (avail <= 0) {
      toast({
        variant: "destructive",
        title: "الرصيد غير متوفر بالمصدر",
        description: `رصيد "${item.name}" في المخزن المصدر هو 0`,
      });
      return;
    }
    setTransferLines((prev) => [
      ...prev,
      {
        productId: item.productId,
        name: item.name,
        barcode: item.barcode,
        unit: item.unit || "قطعة",
        quantity: Math.min(avail, 1),
      },
    ]);
    setTransferProductSearch("");
  };

  const transferCandidateProducts = useMemo(() => {
    const q = transferProductSearch.trim().toLowerCase();
    const selectedIds = new Set(transferLines.map((l) => l.productId));
    return matrixItems
      .filter((item) => {
        if (selectedIds.has(item.productId)) return false;
        const sourceStock = Number(getMatrixCell(item, fromWhId).stock || 0);
        if (!q) return sourceStock > 0;
        return (
          item.name.toLowerCase().includes(q) ||
          (item.barcode ?? "").toLowerCase().includes(q)
        );
      })
      .slice(0, 12);
  }, [matrixItems, transferProductSearch, transferLines, fromWhId]);

  const transferValidation = useMemo(() => {
    if (activeWarehouses.length < 2) {
      return {
        valid: false,
        reason: "أضف مخزناً خارجياً واحداً على الأقل لإجراء التحويلات",
      };
    }
    if (!fromWhId || !toWhId || fromWhId === toWhId) {
      return {
        valid: false,
        reason: "يجب اختيار مخزن مصدر ومخزن وجهة مختلفين",
      };
    }
    if (transferLines.length === 0) {
      return { valid: false, reason: "أضف صنفاً واحداً على الأقل للتحويل" };
    }
    for (const line of transferLines) {
      const item = matrixItems.find((i) => i.productId === line.productId);
      const available = item ? Number(getMatrixCell(item, fromWhId).stock || 0) : 0;
      if (line.quantity <= 0) {
        return {
          valid: false,
          reason: `الكمية للصنف "${line.name}" يجب أن تكون أكبر من صفر`,
        };
      }
      if (line.quantity > available) {
        return {
          valid: false,
          reason: `الكمية المطلوبة من "${line.name}" (${formatQty(line.quantity)}) تتجاوز المتاح بالمصدر (${formatQty(available)})`,
        };
      }
    }
    return { valid: true, reason: "" };
  }, [activeWarehouses.length, fromWhId, toWhId, transferLines, matrixItems]);

  const handlePrintVoucher = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      {/* Print-only transfer voucher */}
      {previewTransfer && (
        <div className="print-only">
          <TransferVoucherBody
            transfer={previewTransfer}
            companySettings={companySettings}
          />
        </div>
      )}

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 no-print">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2">
              <WarehouseIcon className="h-6 w-6 text-primary" />
              المخازن والتحويلات
            </h1>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums bg-secondary text-secondary-foreground border border-border">
              {warehouses.length.toLocaleString("en-US")} مخزن
            </span>
            {transferNeededCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                <AlertTriangle className="h-3.5 w-3.5" />
                {transferNeededCount} صنف يحتاج تحويل للمحل
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            إدارة المستودع الرئيسي (المحل) والمخازن الخارجية، مصفوفة الأرصدة وأكواد الأرفف، والتحويلات الفورية
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 h-9 rounded-xl"
            onClick={() => {
              void refetchWarehouses();
              void refetchMatrix();
              void refetchTransfers();
            }}
          >
            <RefreshCw className="h-4 w-4" />
            تحديث
          </Button>
          <EditOnly section="inventory">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 h-9 rounded-xl"
              onClick={openAddWarehouse}
            >
              <Plus className="h-4 w-4" />
              إضافة مخزن خارجي
            </Button>
          </EditOnly>
          <EditOnly section="inventory">
            <Button
              size="sm"
              disabled={activeWarehouses.length < 2}
              className="gap-1.5 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs"
              onClick={() => openTransferModal()}
            >
              <ArrowLeftRight className="h-4 w-4" />
              تحويل مخزني جديد
            </Button>
          </EditOnly>
        </div>
      </div>

      {/* Warehouse Cards */}
      <div className="no-print">
        {loadingWarehouses ? (
          <KpiGridSkeleton count={3} columns={3} />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {warehouses.map((w) => {
              const isShop = isShopWarehouse(w);
              const active = isWarehouseActive(w);
              return (
                <Card
                  key={w.id}
                  className={`border shadow-xs transition-colors ${
                    !active
                      ? "opacity-65 bg-muted/30"
                      : isShop
                        ? "border-emerald-500/45 bg-card ring-1 ring-emerald-500/15"
                        : "border-border bg-card"
                  }`}
                >
                  <CardHeader className="pb-2.5 flex flex-row items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <WarehouseBadge warehouse={w} />
                        <span
                          className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-muted text-muted-foreground border border-border"
                          dir="ltr"
                        >
                          {w.code}
                        </span>
                        {!active && (
                          <Badge variant="outline" className="text-[10px] text-rose-600 dark:text-rose-400 border-rose-500/30">
                            معطل
                          </Badge>
                        )}
                      </div>
                      <CardTitle className="text-base font-extrabold text-foreground truncate pt-0.5">
                        {w.name}
                      </CardTitle>
                    </div>
                    <EditOnly section="inventory">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
                        title="تعديل بيانات المخزن"
                        onClick={() => openEditWarehouse(w)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </EditOnly>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5 bg-muted/40 rounded-xl p-2.5 border border-border/60">
                      <div>
                        <span className="text-[11px] text-muted-foreground block">
                          الأصناف المتوفرة
                        </span>
                        <span className="text-lg font-extrabold tabular-nums text-foreground">
                          {Number(w.productCount || 0).toLocaleString("en-US")}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-muted-foreground block">
                          إجمالي الوحدات
                        </span>
                        <span
                          className={`text-lg font-extrabold tabular-nums ${
                            isShop
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-sky-700 dark:text-sky-300"
                          }`}
                        >
                          {formatQty(w.totalUnits)}
                        </span>
                      </div>
                    </div>

                    {(w.address || w.phone) && (
                      <div className="space-y-1 text-xs text-muted-foreground">
                        {w.address && (
                          <div className="flex items-center gap-1.5 truncate">
                            <MapPin className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{w.address}</span>
                          </div>
                        )}
                        {w.phone && (
                          <div className="flex items-center gap-1.5">
                            <Phone className="h-3.5 w-3.5 shrink-0" />
                            <span className="font-mono" dir="ltr">
                              {w.phone}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Workspace Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "matrix" | "transfers")}
        className="space-y-4 no-print"
        dir="rtl"
      >
        <TabsList className="bg-muted/60 border border-border p-1 rounded-xl h-auto flex-wrap">
          <TabsTrigger
            value="matrix"
            className="gap-2 rounded-lg px-4 py-2 text-xs font-bold data-[state=active]:bg-card data-[state=active]:shadow-xs"
          >
            <Boxes className="h-4 w-4" />
            مصفوفة المخزون والأرفف
          </TabsTrigger>
          <TabsTrigger
            value="transfers"
            className="gap-2 rounded-lg px-4 py-2 text-xs font-bold data-[state=active]:bg-card data-[state=active]:shadow-xs"
          >
            <ArrowLeftRight className="h-4 w-4" />
            التحويلات الفورية وسجل السندات
            {transfers.length > 0 && (
              <Badge variant="secondary" className="text-[11px] px-1.5 py-0 tabular-nums">
                {transfers.length}
              </Badge>
            )}
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: STOCK MATRIX */}
        <TabsContent value="matrix" className="space-y-4 mt-0">
          {/* Search & Alert Filters */}
          <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
            <div className="flex flex-col sm:flex-row gap-2 flex-1">
              <div className="relative flex-1 max-w-md">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="بحث باسم المنتج، الباركود، أو كود الرف..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pr-9 h-9 bg-card border-border rounded-xl"
                />
              </div>

              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-full sm:w-44 h-9 bg-card rounded-xl text-xs font-semibold">
                  <SelectValue placeholder="كافة التصنيفات" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">كافة التصنيفات</SelectItem>
                  {categories.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setAlertFilter("all")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  alertFilter === "all"
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                الكل ({matrixItems.length})
              </button>
              <button
                type="button"
                onClick={() => setAlertFilter("transfer_needed")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  alertFilter === "transfer_needed"
                    ? "bg-amber-500 text-white border-amber-500"
                    : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30 hover:bg-amber-500/20"
                }`}
              >
                نقص بالمحل — متوفر خارجياً ({transferNeededCount})
              </button>
              <button
                type="button"
                onClick={() => setAlertFilter("total_low")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  alertFilter === "total_low"
                    ? "bg-rose-600 text-white border-rose-600"
                    : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20"
                }`}
              >
                نقص إجمالي ({totalLowCount})
              </button>
            </div>
          </div>

          {loadingMatrix ? (
            <TableSkeleton rows={6} columns={4 + matrixWarehouses.length} />
          ) : filteredMatrixItems.length === 0 ? (
            <EmptyState
              icon={Boxes}
              title="لا توجد أصناف مطابقة"
              description="عدّل كلمات البحث أو الفلتر المحدد لعرض أرصدة المخازن."
            />
          ) : (
            <div className="bg-card rounded-2xl border border-border shadow-xs overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40 border-b border-border">
                    <TableHead className="text-right font-bold text-xs text-muted-foreground min-w-[200px]">
                      الصنف والباركود
                    </TableHead>
                    {matrixWarehouses.map((w) => (
                      <TableHead
                        key={w.id}
                        className="text-center font-bold text-xs text-muted-foreground min-w-[130px]"
                      >
                        <div className="flex flex-col items-center gap-1 py-1">
                          <WarehouseBadge warehouse={w} compact />
                          {!isShopWarehouse(w) && (
                            <span className="text-[10px] font-mono text-muted-foreground" dir="ltr">
                              {w.code}
                            </span>
                          )}
                        </div>
                      </TableHead>
                    ))}
                    <TableHead className="text-center font-bold text-xs text-muted-foreground min-w-[110px]">
                      الإجمالي
                    </TableHead>
                    <TableHead className="text-center font-bold text-xs text-muted-foreground min-w-[140px]">
                      إجراء سريع
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredMatrixItems.map((item) => {
                    const alert = classifyLowStockAlert(item);
                    const needsShopTransfer = alert.needsShopTransfer;
                    const isTotalLow = alert.needsSupplierReorder;

                    return (
                      <TableRow
                        key={item.productId}
                        className="hover:bg-muted/35 transition-colors border-b border-border/60"
                      >
                        <TableCell>
                          <div className="font-bold text-foreground">{item.name}</div>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {item.barcode && (
                              <span
                                className="text-[11px] font-mono text-muted-foreground"
                                dir="ltr"
                              >
                                {item.barcode}
                              </span>
                            )}
                            <span className="text-[11px] text-muted-foreground">
                              {item.category} • {item.unit}
                            </span>
                          </div>
                        </TableCell>

                        {matrixWarehouses.map((w) => {
                          const cell = getMatrixCell(item, w.id);
                          const stockVal = Number(cell.stock || 0);
                          const isShop = isShopWarehouse(w);
                          const cellLow = isShop
                            ? stockVal <= Number(cell.minStock ?? item.minStock ?? 0)
                            : stockVal <= 0;

                          return (
                            <TableCell key={w.id} className="text-center align-middle">
                              <div className="flex flex-col items-center gap-1">
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold tabular-nums border ${
                                    isShop && needsShopTransfer
                                      ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30"
                                      : stockVal <= 0
                                        ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20"
                                        : cellLow && isShop
                                          ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30"
                                          : isShop
                                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                            : "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30"
                                  }`}
                                >
                                  {formatQty(stockVal)}
                                </span>

                                <EditOnly section="inventory">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRackTarget({
                                        warehouse: w,
                                        item,
                                        locationRack: cell.locationRack || "",
                                        minStock: Number(cell.minStock ?? item.minStock ?? 5),
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-[10px] font-mono text-muted-foreground hover:text-primary px-1.5 py-0.5 rounded hover:bg-muted transition-colors cursor-pointer"
                                    title="تعديل كود الرف وحد التنبيه"
                                  >
                                    <Pencil className="h-2.5 w-2.5" />
                                    {cell.locationRack ? (
                                      <>
                                        <span>رف:</span>
                                        <span dir="ltr" className="font-mono font-bold">
                                          {cell.locationRack}
                                        </span>
                                      </>
                                    ) : (
                                      <span>تحديد الرف</span>
                                    )}
                                  </button>
                                </EditOnly>
                              </div>
                            </TableCell>
                          );
                        })}

                        <TableCell className="text-center">
                          <div className="flex flex-col items-center gap-0.5">
                            <span
                              className={`text-sm font-extrabold tabular-nums ${
                                isTotalLow
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-foreground"
                              }`}
                            >
                              {formatQty(item.totalStock)}
                            </span>
                            <span className="text-[10px] text-muted-foreground tabular-nums">
                              الحد: {formatQty(item.minStock)}
                            </span>
                          </div>
                        </TableCell>

                        <TableCell className="text-center">
                          {needsShopTransfer ? (
                            <EditOnly section="inventory">
                              <Button
                                size="sm"
                                className="h-8 text-xs font-bold gap-1 bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer"
                                onClick={() =>
                                  openTransferModal({
                                    toWarehouseId: shopWarehouse?.id ?? 1,
                                    item,
                                  })
                                }
                              >
                                <ArrowLeftRight className="h-3.5 w-3.5" />
                                تحويل للمحل
                              </Button>
                            </EditOnly>
                          ) : item.totalStock > 0 && activeWarehouses.length >= 2 ? (
                            <EditOnly section="inventory">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 text-xs gap-1 cursor-pointer"
                                onClick={() => openTransferModal({ item })}
                              >
                                <ArrowLeftRight className="h-3.5 w-3.5" />
                                تحويل
                              </Button>
                            </EditOnly>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>

        {/* TAB 2: INSTANT TRANSFERS & HISTORY */}
        <TabsContent value="transfers" className="space-y-4 mt-0">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-card p-4 rounded-2xl border border-border shadow-xs">
            <div className="space-y-0.5">
              <h2 className="text-base font-extrabold text-foreground">
                سجل سندات التحويل المخزني
              </h2>
              <p className="text-xs text-muted-foreground">
                جميع حركات نقل البضائع بين المحل والمخازن الخارجية مع إمكانية طباعة سند التسليم
              </p>
            </div>
            <EditOnly section="inventory">
              <Button
                size="sm"
                disabled={activeWarehouses.length < 2}
                onClick={() => openTransferModal()}
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                <Plus className="h-4 w-4" />
                إنشاء تحويل فوري جديد
              </Button>
            </EditOnly>
          </div>

          {loadingTransfers ? (
            <TableSkeleton rows={5} columns={7} />
          ) : transfers.length === 0 ? (
            <EmptyState
              icon={ArrowLeftRight}
              title="لا توجد تحويلات مخزنية بعد"
              description="ابدأ بإنشاء تحويل فوري لنقل الأصناف من المخزن الخارجي إلى المحل أو العكس."
              action={
                activeWarehouses.length >= 2 ? (
                  <EditOnly section="inventory">
                    <Button
                      size="sm"
                      onClick={() => openTransferModal()}
                      className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                    >
                      <ArrowLeftRight className="h-4 w-4" />
                      تحويل مخزني جديد
                    </Button>
                  </EditOnly>
                ) : undefined
              }
            />
          ) : (
            <div className="bg-card rounded-2xl border border-border shadow-xs overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40 hover:bg-muted/40 border-b border-border">
                    <TableHead className="text-right font-bold text-xs text-muted-foreground">
                      رقم السند
                    </TableHead>
                    <TableHead className="text-right font-bold text-xs text-muted-foreground">
                      التاريخ
                    </TableHead>
                    <TableHead className="text-right font-bold text-xs text-muted-foreground">
                      من مخزن
                    </TableHead>
                    <TableHead className="text-right font-bold text-xs text-muted-foreground">
                      إلى مخزن
                    </TableHead>
                    <TableHead className="text-center font-bold text-xs text-muted-foreground">
                      الأصناف / الكمية
                    </TableHead>
                    <TableHead className="text-right font-bold text-xs text-muted-foreground">
                      المُنفِّذ والملاحظات
                    </TableHead>
                    <TableHead className="text-center font-bold text-xs text-muted-foreground">
                      السند
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transfers.map((tr) => {
                    const totalQty = (tr.items || []).reduce(
                      (s, it) => s + Number(it.quantity || 0),
                      0,
                    );
                    const fromWh = warehouses.find((w) => w.id === tr.fromWarehouseId);
                    const toWh = warehouses.find((w) => w.id === tr.toWarehouseId);

                    return (
                      <TableRow
                        key={tr.id}
                        className="hover:bg-muted/35 transition-colors border-b border-border/60"
                      >
                        <TableCell>
                          <div className="font-mono font-bold text-primary" dir="ltr">
                            {tr.transferNumber}
                          </div>
                          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-300 font-semibold">
                            <CheckCircle2 className="h-3 w-3" />
                            مكتمل
                          </span>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                          <div>{new Date(tr.createdAt).toLocaleDateString("ar-LY")}</div>
                          <div>
                            {new Date(tr.createdAt).toLocaleTimeString("ar-LY", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </div>
                        </TableCell>
                        <TableCell>
                          <WarehouseBadge
                            warehouse={
                              fromWh ?? {
                                id: tr.fromWarehouseId,
                                name: tr.fromWarehouseName,
                                isDefault: tr.fromWarehouseId === 1 ? 1 : 0,
                              }
                            }
                            compact
                          />
                        </TableCell>
                        <TableCell>
                          <WarehouseBadge
                            warehouse={
                              toWh ?? {
                                id: tr.toWarehouseId,
                                name: tr.toWarehouseName,
                                isDefault: tr.toWarehouseId === 1 ? 1 : 0,
                              }
                            }
                            compact
                          />
                        </TableCell>
                        <TableCell className="text-center tabular-nums">
                          <div className="font-bold text-foreground text-xs">
                            {(tr.items || []).length} صنف
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {formatQty(totalQty)} وحدة
                          </div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[220px]">
                          <div className="font-semibold text-foreground">
                            {tr.dispatchedBy || "النظام"}
                          </div>
                          {tr.notes && (
                            <div className="text-muted-foreground truncate" title={tr.notes}>
                              {tr.notes}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs gap-1.5 cursor-pointer"
                            onClick={() => setPreviewTransfer(tr)}
                          >
                            <FileText className="h-3.5 w-3.5" />
                            معاينة / طباعة
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* DIALOG 1: Add / Edit Warehouse */}
      <Dialog open={warehouseModalOpen} onOpenChange={setWarehouseModalOpen}>
        <DialogContent className="sm:max-w-[460px]" dir="rtl">
          <DialogHeader className="text-right pr-8">
            <DialogTitle className="flex items-center gap-2 text-right">
              {editingWarehouse && isShopWarehouse(editingWarehouse) ? (
                <Store className="h-5 w-5 text-emerald-600" />
              ) : (
                <Building2 className="h-5 w-5 text-sky-600" />
              )}
              {editingWarehouse ? "تعديل بيانات المخزن" : "إضافة مخزن خارجي جديد"}
            </DialogTitle>
            <DialogDescription className="text-right text-xs">
              {editingWarehouse && isShopWarehouse(editingWarehouse)
                ? "المحل / المستودع الرئيسي هو الموقع الافتراضي لنقطة البيع."
                : "أضف مخزناً خارجياً لحفظ الكميات الاحتياطية وتحويلها للمحل عند الحاجة."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">
                اسم المخزن <span className="text-rose-500">*</span>
              </Label>
              <Input
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                placeholder="مثال: المخزن الخارجي — قرقارش"
                autoFocus
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">رمز المخزن (اختياري)</Label>
                <Input
                  value={whCode}
                  onChange={(e) => setWhCode(e.target.value)}
                  placeholder="توليد تلقائي (WH-...)"
                  dir="ltr"
                  className="font-mono text-xs"
                  disabled={Boolean(editingWarehouse && isShopWarehouse(editingWarehouse))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">رقم الهاتف (اختياري)</Label>
                <Input
                  value={whPhone}
                  onChange={(e) => setWhPhone(e.target.value)}
                  placeholder="091-0000000"
                  dir="ltr"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">العنوان / الموقع (اختياري)</Label>
              <Input
                value={whAddress}
                onChange={(e) => setWhAddress(e.target.value)}
                placeholder="المنطقة، الشارع، أقرب نقطة دالة..."
              />
            </div>

            {editingWarehouse && !isShopWarehouse(editingWarehouse) && (
              <div className="flex items-center justify-between p-3 rounded-xl border bg-muted/30">
                <div>
                  <div className="text-xs font-bold text-foreground">حالة المخزن</div>
                  <div className="text-[11px] text-muted-foreground">
                    المخازن المعطلة لا تظهر في شاشات البيع والمشتريات الجديدة
                  </div>
                </div>
                <div dir="ltr" className="inline-flex items-center gap-2">
                  <Switch checked={whIsActive} onCheckedChange={setWhIsActive} />
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:space-x-0 pt-2 border-t">
            <Button
              variant="outline"
              onClick={() => setWarehouseModalOpen(false)}
              disabled={saveWarehouseMutation.isPending}
            >
              إلغاء
            </Button>
            <Button
              disabled={!whName.trim() || saveWarehouseMutation.isPending}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
              onClick={() => saveWarehouseMutation.mutate()}
            >
              {saveWarehouseMutation.isPending && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              {editingWarehouse ? "حفظ التعديلات" : "إضافة المخزن"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG 2: Edit Rack Code & Min Stock */}
      <Dialog open={rackTarget !== null} onOpenChange={(o) => !o && setRackTarget(null)}>
        <DialogContent className="sm:max-w-[420px]" dir="rtl">
          <DialogHeader className="text-right pr-8">
            <DialogTitle className="flex items-center gap-2 text-right">
              <MapPin className="h-5 w-5 text-primary" />
              تعديل موقع الرف وحد التنبيه
            </DialogTitle>
            <DialogDescription className="text-right text-xs">
              {rackTarget?.item.name} — {rackTarget ? getWarehouseDisplayName(rackTarget.warehouse) : ""}
            </DialogDescription>
          </DialogHeader>

          {rackTarget && (
            <div className="space-y-3.5 py-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">كود الرف / الممر (Location Rack)</Label>
                <Input
                  value={rackTarget.locationRack}
                  onChange={(e) =>
                    setRackTarget({ ...rackTarget, locationRack: e.target.value })
                  }
                  placeholder="مثال: A-04 أو ممر 2 - رف 3"
                  className="font-mono text-sm"
                  dir="auto"
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">الحد الأدنى في هذا المخزن</Label>
                <NumericInput
                  min={0}
                  value={rackTarget.minStock}
                  onChange={(val) =>
                    setRackTarget({ ...rackTarget, minStock: Math.max(0, val) })
                  }
                  className="font-mono font-bold"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:space-x-0 pt-2 border-t">
            <Button
              variant="outline"
              onClick={() => setRackTarget(null)}
              disabled={saveRackMutation.isPending}
            >
              إلغاء
            </Button>
            <Button
              disabled={saveRackMutation.isPending}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
              onClick={() => saveRackMutation.mutate()}
            >
              {saveRackMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              حفظ الموقع
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG 3: Instant Transfer Creator */}
      <Dialog open={transferModalOpen} onOpenChange={setTransferModalOpen}>
        <DialogContent className="sm:max-w-[700px] max-h-[90vh] flex flex-col" dir="rtl">
          <DialogHeader className="text-right pr-8 shrink-0">
            <DialogTitle className="flex items-center gap-2 text-right">
              <ArrowLeftRight className="h-5 w-5 text-emerald-600" />
              إنشاء تحويل مخزني فوري
            </DialogTitle>
            <DialogDescription className="text-right text-xs">
              نقل الكميات فوراً من مخزن المصدر إلى مخزن الوجهة مع خصم وإضافة ذرية وسجل حركة كامل
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 py-2 px-0.5">
            {/* Source & Destination Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-2.5 items-end bg-muted/40 p-3.5 rounded-xl border border-border">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">من مخزن (المصدر)</Label>
                <Select
                  value={String(fromWhId || "")}
                  onValueChange={(v) => setFromWhId(Number(v))}
                >
                  <SelectTrigger className="bg-card h-9 text-xs font-semibold">
                    <SelectValue placeholder="اختر المصدر" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeWarehouses.map((w) => (
                      <SelectItem key={w.id} value={String(w.id)}>
                        {getWarehouseDisplayName(w)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-9 w-9 shrink-0 mx-auto"
                title="تبديل المصدر والوجهة"
                onClick={swapTransferWarehouses}
              >
                <ArrowLeftRight className="h-4 w-4" />
              </Button>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">إلى مخزن (الوجهة)</Label>
                <Select
                  value={String(toWhId || "")}
                  onValueChange={(v) => setToWhId(Number(v))}
                >
                  <SelectTrigger className="bg-card h-9 text-xs font-semibold">
                    <SelectValue placeholder="اختر الوجهة" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeWarehouses.map((w) => (
                      <SelectItem key={w.id} value={String(w.id)}>
                        {getWarehouseDisplayName(w)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Product Search Picker */}
            <div className="space-y-2">
              <Label className="text-xs font-bold">إضافة أصناف للتحويل</Label>
              <div className="relative">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={transferProductSearch}
                  onChange={(e) => setTransferProductSearch(e.target.value)}
                  placeholder="ابحث بالاسم أو الباركود لإضافة صنف متوفر بالمصدر..."
                  className="pr-9 h-9 text-xs"
                />
              </div>
              {transferCandidateProducts.length > 0 && (
                <div className="border border-border rounded-xl bg-card max-h-40 overflow-y-auto divide-y divide-border/60">
                  {transferCandidateProducts.map((item) => {
                    const sourceCell = getMatrixCell(item, fromWhId);
                    const avail = Number(sourceCell.stock || 0);
                    return (
                      <button
                        key={item.productId}
                        type="button"
                        onClick={() => addProductToTransfer(item)}
                        disabled={avail <= 0}
                        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-right hover:bg-muted/40 transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-foreground truncate">
                            {item.name}
                          </div>
                          <div className="text-[11px] text-muted-foreground flex items-center gap-2">
                            {item.barcode && (
                              <span className="font-mono" dir="ltr">
                                {item.barcode}
                              </span>
                            )}
                            {sourceCell.locationRack && (
                              <span className="font-mono">رف: {sourceCell.locationRack}</span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded-full ${
                              avail > 0
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                            }`}
                          >
                            متاح: {formatQty(avail)}
                          </span>
                          <Plus className="h-4 w-4 text-primary" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Selected Transfer Lines */}
            <div className="bg-card rounded-xl border border-border overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/40">
                    <TableHead className="text-right text-xs font-bold">الصنف</TableHead>
                    <TableHead className="text-center text-xs font-bold w-28">
                      المتاح بالمصدر
                    </TableHead>
                    <TableHead className="text-center text-xs font-bold w-32">
                      الكمية المحولة
                    </TableHead>
                    <TableHead className="w-10"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transferLines.length === 0 ? (
                    <TableRow>
                      <TableCell
                        colSpan={4}
                        className="text-center py-6 text-xs text-muted-foreground"
                      >
                        اختر الأصناف من القائمة أعلاه لإضافتها إلى سند التحويل
                      </TableCell>
                    </TableRow>
                  ) : (
                    transferLines.map((line) => {
                      const item = matrixItems.find((i) => i.productId === line.productId);
                      const avail = item
                        ? Number(getMatrixCell(item, fromWhId).stock || 0)
                        : 0;
                      const overLimit = line.quantity > avail || line.quantity <= 0;

                      return (
                        <TableRow key={line.productId}>
                          <TableCell>
                            <div className="font-bold text-xs text-foreground">
                              {line.name}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {line.unit}
                            </div>
                          </TableCell>
                          <TableCell className="text-center">
                            <span
                              className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded-full ${
                                avail > 0
                                  ? "bg-muted text-foreground"
                                  : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                              }`}
                            >
                              {formatQty(avail)}
                            </span>
                          </TableCell>
                          <TableCell className="text-center">
                            <div className="flex items-center justify-center gap-1">
                              <NumericInput
                                min={0.001}
                                value={line.quantity}
                                onChange={(val) =>
                                  setTransferLines((prev) =>
                                    prev.map((l) =>
                                      l.productId === line.productId
                                        ? { ...l, quantity: val }
                                        : l,
                                    ),
                                  )
                                }
                                className={`h-8 w-20 text-center font-mono font-bold text-xs ${
                                  overLimit ? "border-rose-500 text-rose-600 dark:text-rose-400" : ""
                                }`}
                              />
                              {avail > 0 && line.quantity !== avail && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 px-1.5 text-[10px] text-primary"
                                  onClick={() =>
                                    setTransferLines((prev) =>
                                      prev.map((l) =>
                                        l.productId === line.productId
                                          ? { ...l, quantity: avail }
                                          : l,
                                      ),
                                    )
                                  }
                                >
                                  الكل
                                </Button>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-rose-500 hover:bg-rose-500/10"
                              onClick={() =>
                                setTransferLines((prev) =>
                                  prev.filter((l) => l.productId !== line.productId),
                                )
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">ملاحظات التحويل (اختياري)</Label>
              <Input
                value={transferNotes}
                onChange={(e) => setTransferNotes(e.target.value)}
                placeholder="مثال: تغذية أرفف المحل الصباحية / تسليم مع المندوب..."
                className="text-xs"
              />
            </div>

            {!transferValidation.valid && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{transferValidation.reason}</span>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:space-x-0 pt-3 border-t shrink-0">
            <Button
              variant="outline"
              onClick={() => setTransferModalOpen(false)}
              disabled={createTransferMutation.isPending}
            >
              إلغاء
            </Button>
            <Button
              disabled={!transferValidation.valid || createTransferMutation.isPending}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
              onClick={() => createTransferMutation.mutate()}
            >
              {createTransferMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowLeftRight className="h-4 w-4" />
              )}
              تأكيد وتنفيذ التحويل
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG 4: Transfer Voucher Print Preview */}
      <Dialog
        open={previewTransfer !== null}
        onOpenChange={(o) => !o && setPreviewTransfer(null)}
      >
        <DialogContent className="sm:max-w-[740px] max-h-[90vh] flex flex-col no-print" dir="rtl">
          <DialogHeader className="text-right pr-8 shrink-0">
            <DialogTitle className="flex items-center gap-2 text-right">
              <Printer className="h-5 w-5 text-primary" />
              معاينة سند التحويل —{" "}
              <span className="font-mono" dir="ltr">
                {previewTransfer?.transferNumber}
              </span>
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto overflow-x-hidden rounded-xl border border-border">
            {previewTransfer && (
              <TransferVoucherBody
                transfer={previewTransfer}
                companySettings={companySettings}
              />
            )}
          </div>

          <DialogFooter className="gap-2 sm:space-x-0 pt-3 border-t shrink-0">
            <Button variant="outline" onClick={() => setPreviewTransfer(null)}>
              إغلاق
            </Button>
            <Button
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-2"
              onClick={handlePrintVoucher}
            >
              <Printer className="h-4 w-4" />
              طباعة سند التحويل (A4)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
