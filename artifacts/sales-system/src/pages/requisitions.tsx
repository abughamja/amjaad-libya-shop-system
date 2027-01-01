import React, { useState, useRef } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/numeric-input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useToast } from "@/hooks/use-toast";
import {
  Plus,
  Trash2,
  Printer,
  ClipboardList,
  Eye,
  Pencil,
  X,
  Check,
  Sparkles,
  ShoppingCart,
  Loader2,
  AlertTriangle,
  ArrowLeftRight,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  apiFetch,
  classifyLowStockAlert,
  getWarehouseDisplayName,
  invalidateAllStockQueries,
  isWarehouseActive,
  triggerQuickTransferNavigation,
  Warehouse,
  WAREHOUSES_QUERY_KEY,
} from "@/lib/warehouses";
import { EditOnly } from "@/lib/auth";
import { unitChoices, useUnits } from "@/lib/units";

type Requisition = {
  id: number;
  title: string;
  notes: string;
  status?: string;
  supplierId?: number;
  purchaseId?: number;
  createdAt: string;
};
type RequisitionItem = {
  id: number;
  requisitionId: number;
  name: string;
  quantity: number;
  unit: string;
  notes: string;
};
type RequisitionFull = Requisition & { items: RequisitionItem[] };

function PrintView({ req }: { req: RequisitionFull }) {
  return (
    <div
      id="print-requisition"
      style={{
        fontFamily: "Cairo, Arial, sans-serif",
        direction: "rtl",
        padding: "20mm",
        maxWidth: "210mm",
        margin: "0 auto",
        color: "#000",
      }}
    >
      <div
        style={{
          textAlign: "center",
          borderBottom: "2px solid #000",
          paddingBottom: "12px",
          marginBottom: "16px",
        }}
      >
        <h1 style={{ fontSize: "22px", fontWeight: "bold", margin: "0 0 4px" }}>
          قائمة المطلوبات
        </h1>
        <h2 style={{ fontSize: "16px", fontWeight: "600", margin: "0 0 4px" }}>
          {req.title}
        </h2>
        <p style={{ fontSize: "12px", color: "#555", margin: 0 }}>
          التاريخ: {new Date(req.createdAt).toLocaleDateString("ar-LY")}
        </p>
      </div>

      {req.notes && (
        <div
          style={{
            marginBottom: "14px",
            padding: "8px 12px",
            border: "1px solid #ccc",
            borderRadius: "6px",
            fontSize: "13px",
            color: "#333",
          }}
        >
          <strong>ملاحظات:</strong> {req.notes}
        </div>
      )}

      <table
        style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}
      >
        <thead>
          <tr style={{ backgroundColor: "#f0f0f0" }}>
            <th
              style={{
                border: "1px solid #ccc",
                padding: "8px 10px",
                textAlign: "right",
                fontWeight: "bold",
              }}
            >
              #
            </th>
            <th
              style={{
                border: "1px solid #ccc",
                padding: "8px 10px",
                textAlign: "right",
                fontWeight: "bold",
              }}
            >
              الصنف
            </th>
            <th
              style={{
                border: "1px solid #ccc",
                padding: "8px 10px",
                textAlign: "center",
                fontWeight: "bold",
              }}
            >
              الكمية
            </th>
            <th
              style={{
                border: "1px solid #ccc",
                padding: "8px 10px",
                textAlign: "right",
                fontWeight: "bold",
              }}
            >
              الوحدة
            </th>
            <th
              style={{
                border: "1px solid #ccc",
                padding: "8px 10px",
                textAlign: "right",
                fontWeight: "bold",
              }}
            >
              ملاحظات
            </th>
            <th
              style={{
                border: "1px solid #ccc",
                padding: "8px 10px",
                textAlign: "center",
                fontWeight: "bold",
              }}
            >
              ✓
            </th>
          </tr>
        </thead>
        <tbody>
          {req.items.map((item, i) => (
            <tr
              key={item.id}
              style={{ backgroundColor: i % 2 === 0 ? "#fff" : "#fafafa" }}
            >
              <td
                style={{
                  border: "1px solid #ccc",
                  padding: "8px 10px",
                  textAlign: "right",
                  color: "#888",
                }}
              >
                {i + 1}
              </td>
              <td
                style={{
                  border: "1px solid #ccc",
                  padding: "8px 10px",
                  textAlign: "right",
                  fontWeight: "500",
                }}
              >
                {item.name}
              </td>
              <td
                style={{
                  border: "1px solid #ccc",
                  padding: "8px 10px",
                  textAlign: "center",
                }}
              >
                {item.quantity}
              </td>
              <td
                style={{
                  border: "1px solid #ccc",
                  padding: "8px 10px",
                  textAlign: "right",
                }}
              >
                {item.unit}
              </td>
              <td
                style={{
                  border: "1px solid #ccc",
                  padding: "8px 10px",
                  textAlign: "right",
                  color: "#555",
                  fontSize: "12px",
                }}
              >
                {item.notes}
              </td>
              <td
                style={{
                  border: "1px solid #ccc",
                  padding: "8px 10px",
                  textAlign: "center",
                  width: "30px",
                }}
              ></td>
            </tr>
          ))}
          {req.items.length === 0 && (
            <tr>
              <td
                colSpan={6}
                style={{
                  border: "1px solid #ccc",
                  padding: "16px",
                  textAlign: "center",
                  color: "#999",
                }}
              >
                لا توجد أصناف
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div
        style={{
          marginTop: "32px",
          display: "flex",
          justifyContent: "space-between",
          fontSize: "12px",
          color: "#555",
        }}
      >
        <span>
          إجمالي الأصناف: <strong>{req.items.length}</strong>
        </span>
        <div
          style={{
            borderTop: "1px solid #000",
            paddingTop: "4px",
            width: "160px",
            textAlign: "center",
          }}
        >
          التوقيع
        </div>
      </div>
    </div>
  );
}

export default function Requisitions() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [openReqId, setOpenReqId] = useState<number | null>(null);
  const [isPrintOpen, setIsPrintOpen] = useState(false);
  const [printReqId, setPrintReqId] = useState<number | null>(null);
  const [deleteReqId, setDeleteReqId] = useState<number | null>(null);
  const [isAutoReplenishing, setIsAutoReplenishing] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [convertWarehouseId, setConvertWarehouseId] = useState<number>(1);

  const [newItemName, setNewItemName] = useState("");
  const [newItemQty, setNewItemQty] = useState<number>(1);
  const { units, defaultUnit } = useUnits();
  // Empty = the first unit of the shop's list
  const [chosenUnit, setNewItemUnit] = useState("");
  const newItemUnit = chosenUnit || defaultUnit;
  const [newItemNotes, setNewItemNotes] = useState("");
  const [editingItem, setEditingItem] = useState<RequisitionItem | null>(null);

  const nameRef = useRef<HTMLInputElement>(null);

  const { data: requisitions = [], isLoading } = useQuery<Requisition[]>({
    queryKey: ["requisitions"],
    queryFn: () => apiFetch("/api/requisitions"),
  });

  const { data: lowStockItems = [] } = useQuery<any[]>({
    queryKey: ["dashboard-low-stock"],
    queryFn: () => apiFetch("/api/dashboard/low-stock"),
  });

  const { data: warehouses = [] } = useQuery<Warehouse[]>({
    queryKey: WAREHOUSES_QUERY_KEY,
    queryFn: () => apiFetch<Warehouse[]>("/api/warehouses"),
  });
  const activeWarehouses = warehouses.filter((w) => isWarehouseActive(w));

  const classifiedAlerts = lowStockItems.map((item) => ({
    item,
    alert: classifyLowStockAlert(item),
  }));
  const shopTransferCount = classifiedAlerts.filter((x) => x.alert.needsShopTransfer).length;
  const supplierReorderCount = classifiedAlerts.filter(
    (x) => !x.alert.needsShopTransfer && x.alert.needsSupplierReorder,
  ).length;

  const { data: openReq } = useQuery<RequisitionFull>({
    queryKey: ["requisition", openReqId],
    queryFn: () => apiFetch(`/api/requisitions/${openReqId}`),
    enabled: openReqId !== null,
  });

  const { data: printReq } = useQuery<RequisitionFull>({
    queryKey: ["requisition", printReqId],
    queryFn: () => apiFetch(`/api/requisitions/${printReqId}`),
    enabled: printReqId !== null,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["requisitions"] });
    if (openReqId)
      queryClient.invalidateQueries({ queryKey: ["requisition", openReqId] });
    if (printReqId)
      queryClient.invalidateQueries({ queryKey: ["requisition", printReqId] });
  };

  const createRequisition = async () => {
    if (!newTitle.trim()) {
      toast({ variant: "destructive", title: "أدخل عنوان القائمة" });
      return;
    }
    try {
      await apiFetch("/api/requisitions", {
        method: "POST",
        body: JSON.stringify({ title: newTitle, notes: newNotes }),
      });
      toast({ title: "تم إنشاء القائمة" });
      setIsCreateOpen(false);
      setNewTitle("");
      setNewNotes("");
      invalidate();
    } catch {
      toast({ variant: "destructive", title: "خطأ في الإنشاء" });
    }
  };

  const handleAutoReplenish = async () => {
    setIsAutoReplenishing(true);
    try {
      const res = await apiFetch<{ created: boolean; itemsCount?: number; message?: string }>(
        "/api/requisitions/auto-replenish",
        { method: "POST" },
      );
      if (res.created) {
        toast({
          title: "تم توليد طلب التموين التلقائي",
          description: `تم حصر ${res.itemsCount} صنف ناقص بنجاح`,
        });
        invalidate();
      } else {
        toast({
          title: "المخزون متوفر",
          description: res.message || "لا توجد أصناف وصلت للحد الأدنى لإعادة الطلب",
        });
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في التوليد التلقائي",
        description: err?.data?.error || "تعذر توليد الطلب",
      });
    } finally {
      setIsAutoReplenishing(false);
    }
  };

  const handleConvertToPurchase = async (reqId: number) => {
    setIsConverting(true);
    try {
      const res = await apiFetch<{ success: boolean; purchaseId?: number; message?: string }>(
        `/api/requisitions/${reqId}/convert-to-purchase`,
        {
          method: "POST",
          body: JSON.stringify({ warehouseId: convertWarehouseId || 1 }),
        },
      );
      toast({
        title: "تم التحويل بنجاح",
        description: res.message || `تم إنشاء فاتورة مشتريات #${res.purchaseId}`,
      });
      invalidate();
      invalidateAllStockQueries(queryClient);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في التحويل",
        description: err?.data?.error || "فشل تحويل الطلب إلى مشتريات",
      });
    } finally {
      setIsConverting(false);
    }
  };

  const confirmDeleteRequisition = async () => {
    if (!deleteReqId) return;
    try {
      await apiFetch(`/api/requisitions/${deleteReqId}`, { method: "DELETE" });
      toast({ title: "تم الحذف" });
      if (openReqId === deleteReqId) setOpenReqId(null);
      invalidate();
    } catch {
      toast({ variant: "destructive", title: "خطأ في الحذف" });
    } finally {
      setDeleteReqId(null);
    }
  };

  const addItem = async () => {
    if (!newItemName.trim()) {
      nameRef.current?.focus();
      return;
    }
    try {
      await apiFetch(`/api/requisitions/${openReqId}/items`, {
        method: "POST",
        body: JSON.stringify({
          name: newItemName,
          quantity: newItemQty,
          unit: newItemUnit,
          notes: newItemNotes,
        }),
      });
      setNewItemName("");
      setNewItemQty(1);
      setNewItemUnit("");
      setNewItemNotes("");
      nameRef.current?.focus();
      invalidate();
    } catch {
      toast({ variant: "destructive", title: "خطأ في إضافة الصنف" });
    }
  };

  const saveEditItem = async () => {
    if (!editingItem) return;
    try {
      await apiFetch(`/api/requisitions/items/${editingItem.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: editingItem.name,
          quantity: editingItem.quantity,
          unit: editingItem.unit,
          notes: editingItem.notes,
        }),
      });
      setEditingItem(null);
      invalidate();
    } catch {
      toast({ variant: "destructive", title: "خطأ في التعديل" });
    }
  };

  const deleteItem = async (itemId: number) => {
    try {
      await apiFetch(`/api/requisitions/items/${itemId}`, { method: "DELETE" });
      invalidate();
    } catch {
      toast({ variant: "destructive", title: "خطأ في الحذف" });
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const openForPrint = (id: number) => {
    setPrintReqId(id);
    setIsPrintOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Print-only view */}
      {isPrintOpen && printReq && (
        <div className="print-only">
          <PrintView req={printReq} />
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between no-print">
        <div className="flex items-center gap-3">
          <ClipboardList className="h-7 w-7 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">المطلوبات</h1>
            <p className="text-sm text-muted-foreground">
              قوائم الأصناف المطلوبة من السوق
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <EditOnly section="requisitions">
            <Button
              variant="outline"
              onClick={handleAutoReplenish}
              disabled={isAutoReplenishing}
              className="gap-2 border-primary/50 text-primary hover:bg-primary/5 font-bold"
            >
              {isAutoReplenishing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 text-amber-500" />
              )}
              توليد إعادة تموين تلقائي للنواقص
            </Button>
          </EditOnly>
          <EditOnly section="requisitions">
            <Button onClick={() => setIsCreateOpen(true)} className="gap-2 font-bold">
              <Plus className="h-4 w-4" />
              قائمة جديدة
            </Button>
          </EditOnly>
        </div>
      </div>

      {/* Low-Stock Intelligence: Transfer vs Supplier Order */}
      {classifiedAlerts.length > 0 && (
        <Card className="border-border bg-card shadow-xs no-print">
          <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <CardTitle className="text-base font-extrabold flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                تحليل النواقص (تحويل داخلي مقابل شراء من المورد)
              </CardTitle>
              {shopTransferCount > 0 && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                  تحويل من المخزن الخارجي: {shopTransferCount}
                </span>
              )}
              {supplierReorderCount > 0 && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                  شراء من المورد: {supplierReorderCount}
                </span>
              )}
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 border-b border-border">
                  <TableHead className="text-right font-bold text-xs text-muted-foreground">الصنف</TableHead>
                  <TableHead className="text-center font-bold text-xs text-muted-foreground">في المحل</TableHead>
                  <TableHead className="text-center font-bold text-xs text-muted-foreground">في المخزن الخارجي</TableHead>
                  <TableHead className="text-center font-bold text-xs text-muted-foreground">الحد الأدنى</TableHead>
                  <TableHead className="text-right font-bold text-xs text-muted-foreground">التصنيف</TableHead>
                  <TableHead className="text-center font-bold text-xs text-muted-foreground">الإجراء</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {classifiedAlerts.map(({ item, alert }) => (
                  <TableRow key={item.id} className="hover:bg-muted/35 border-b border-border/60">
                    <TableCell>
                      <div className="font-bold text-foreground">{item.name}</div>
                      <div className="text-xs text-muted-foreground">{item.category}</div>
                    </TableCell>
                    <TableCell className="text-center font-mono font-bold tabular-nums">
                      <span className={alert.shopStock <= 0 ? "text-rose-600 dark:text-rose-400" : "text-amber-700 dark:text-amber-300"}>
                        {alert.shopStock.toLocaleString("en-US")}
                      </span>
                    </TableCell>
                    <TableCell className="text-center font-mono font-bold tabular-nums">
                      <span
                        className={
                          alert.externalStock > 0
                            ? "inline-flex items-center px-2 py-0.5 rounded-full text-xs bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30"
                            : "text-muted-foreground"
                        }
                      >
                        {alert.externalStock.toLocaleString("en-US")}
                      </span>
                    </TableCell>
                    <TableCell className="text-center font-mono text-muted-foreground tabular-nums">
                      {alert.minStock.toLocaleString("en-US")}
                    </TableCell>
                    <TableCell>
                      {alert.needsShopTransfer ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                          {alert.label}
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                          {alert.label}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-center">
                      {alert.needsShopTransfer ? (
                        <Button
                          size="sm"
                          className="h-7 text-xs font-bold gap-1 bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer"
                          onClick={() =>
                            triggerQuickTransferNavigation(setLocation, {
                              productId: item.id,
                            })
                          }
                        >
                          <ArrowLeftRight className="h-3 w-3" />
                          تحويل سريع
                        </Button>
                      ) : (
                        <EditOnly section="requisitions">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs gap-1 cursor-pointer"
                            disabled={isAutoReplenishing}
                            onClick={handleAutoReplenish}
                          >
                            <Sparkles className="h-3 w-3 text-amber-500" />
                            تموين مورد
                          </Button>
                        </EditOnly>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* List of requisitions */}
      <div className="no-print">
        {isLoading ? (
          <div className="text-center py-16 text-muted-foreground">
            جاري التحميل...
          </div>
        ) : requisitions.length === 0 ? (
          <div className="text-center py-20 text-muted-foreground flex flex-col items-center gap-3">
            <ClipboardList className="h-14 w-14 opacity-20" />
            <p className="text-base">لا توجد قوائم مطلوبات بعد</p>
            <EditOnly section="requisitions">
              <Button
                variant="outline"
                onClick={() => setIsCreateOpen(true)}
                className="gap-2"
              >
                <Plus className="h-4 w-4" />
                أنشئ أول قائمة
              </Button>
            </EditOnly>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {requisitions.map((req) => (
              <div
                key={req.id}
                className="border rounded-xl bg-card p-4 flex flex-col gap-3 shadow-sm hover:shadow-md transition-shadow"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-semibold text-base truncate">
                      {req.title}
                    </h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {new Date(req.createdAt).toLocaleDateString("ar-LY")}
                    </p>
                    {req.notes && (
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                        {req.notes}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {req.status === "converted" && (
                      <Badge variant="outline" className="text-emerald-700 bg-emerald-50 border-emerald-300 text-[10px] font-bold">
                        مشتريات #{req.purchaseId}
                      </Badge>
                    )}
                    <Badge variant="secondary" className="text-xs">
                      #{req.id}
                    </Badge>
                  </div>
                </div>
                <div className="flex gap-2 mt-auto">
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1 gap-1.5"
                    onClick={() => setOpenReqId(req.id)}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    فتح
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => openForPrint(req.id)}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة
                  </Button>
                  <EditOnly section="requisitions">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:text-destructive hover:bg-destructive/10"
                      onClick={() => setDeleteReqId(req.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </EditOnly>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* CREATE DIALOG */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="sm:max-w-[420px]" dir="rtl">
          <DialogHeader className="text-right pr-8">
            <DialogTitle className="flex items-center gap-2 text-right">
              <ClipboardList className="h-5 w-5 text-primary" />
              قائمة مطلوبات جديدة
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 pt-1">
            <div>
              <label className="text-sm font-medium mb-1.5 block">
                عنوان القائمة <span className="text-destructive">*</span>
              </label>
              <Input
                placeholder="مثال: مشتريات الأسبوع..."
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && createRequisition()}
                autoFocus
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-1.5 block">
                ملاحظات
              </label>
              <Input
                placeholder="ملاحظات اختيارية..."
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
              />
            </div>
            <div className="flex gap-2 pt-1">
              <Button className="flex-1" onClick={createRequisition}>
                إنشاء
              </Button>
              <Button variant="outline" onClick={() => setIsCreateOpen(false)}>
                إلغاء
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* OPEN/EDIT REQUISITION DIALOG */}
      <Dialog
        open={openReqId !== null}
        onOpenChange={(v) => {
          if (!v) setOpenReqId(null);
        }}
      >
        <DialogContent className="sm:max-w-[720px] max-h-[90vh] flex flex-col no-print" dir="rtl">
          <DialogHeader className="shrink-0 text-right pr-8">
            <DialogTitle className="flex items-center gap-2 flex-wrap text-right">
              <ClipboardList className="h-5 w-5 text-primary" />
              {openReq?.title ?? "..."}
              {openReq && (
                <div className="flex items-center gap-2 flex-wrap mr-auto">
                  {openReq.status === "converted" ? (
                    <Badge variant="outline" className="text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 border-emerald-500/30 font-bold">
                      تم التحويل لمشتريات #{openReq.purchaseId}
                    </Badge>
                  ) : (
                    <EditOnly section={["purchases", "can_create_purchase"]}>
                      {activeWarehouses.length > 1 && (
                        <Select
                          value={String(convertWarehouseId)}
                          onValueChange={(v) => setConvertWarehouseId(Number(v))}
                        >
                          <SelectTrigger className="h-8 w-44 text-xs font-semibold">
                            <SelectValue placeholder="استلام في مخزن" />
                          </SelectTrigger>
                          <SelectContent>
                            {activeWarehouses.map((w) => (
                              <SelectItem key={w.id} value={String(w.id)}>
                                {getWarehouseDisplayName(w)}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <Button
                        size="sm"
                        onClick={() => handleConvertToPurchase(openReq.id)}
                        disabled={isConverting}
                        className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                      >
                        {isConverting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ShoppingCart className="h-3.5 w-3.5" />
                        )}
                        تحويل إلى فاتورة مشتريات (1-Click PO)
                      </Button>
                    </EditOnly>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => openForPrint(openReq.id)}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة
                  </Button>
                </div>
              )}
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto space-y-4 px-1">
            {/* Add item row */}
            <EditOnly section="requisitions">
              <div className="bg-muted/50 border rounded-lg p-3 space-y-2">
                <p className="text-sm font-semibold text-muted-foreground">
                  إضافة صنف جديد
                </p>
                <div className="flex gap-2 flex-wrap">
                  <Input
                    ref={nameRef}
                    placeholder="اسم الصنف *"
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addItem()}
                    className="flex-1 min-w-[150px]"
                  />
                  <NumericInput
                    min={0}
                    value={newItemQty}
                    onChange={setNewItemQty}
                    className="w-20 text-center font-mono font-bold"
                    placeholder="الكمية"
                  />
                  <select
                    value={newItemUnit}
                    onChange={(e) => setNewItemUnit(e.target.value)}
                    className="border rounded-md px-2 py-1.5 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    {unitChoices(units, newItemUnit).map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                  <Input
                    placeholder="ملاحظة (اختياري)"
                    value={newItemNotes}
                    onChange={(e) => setNewItemNotes(e.target.value)}
                    className="flex-1 min-w-[120px]"
                  />
                  <Button onClick={addItem} className="gap-1.5 shrink-0">
                    <Plus className="h-4 w-4" />
                    إضافة
                  </Button>
                </div>
              </div>
            </EditOnly>

            {/* Items table */}
            {openReq &&
              (openReq.items.length === 0 ? (
                <div className="text-center py-10 text-muted-foreground text-sm">
                  لا توجد أصناف بعد — أضف أول صنف أعلاه
                </div>
              ) : (
                <div className="border rounded-lg overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/50">
                        <TableHead className="text-right">#</TableHead>
                        <TableHead className="text-right">الصنف</TableHead>
                        <TableHead className="text-right w-20">
                          الكمية
                        </TableHead>
                        <TableHead className="text-right w-24">
                          الوحدة
                        </TableHead>
                        <TableHead className="text-right">ملاحظات</TableHead>
                        <TableHead className="w-20"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {openReq.items.map((item, idx) => (
                        <TableRow key={item.id}>
                          <TableCell className="text-muted-foreground text-sm">
                            {idx + 1}
                          </TableCell>
                          {editingItem?.id === item.id ? (
                            <>
                              <TableCell>
                                <Input
                                  value={editingItem.name}
                                  onChange={(e) =>
                                    setEditingItem({
                                      ...editingItem,
                                      name: e.target.value,
                                    })
                                  }
                                  className="h-7 text-sm"
                                  autoFocus
                                />
                              </TableCell>
                              <TableCell>
                                <Input
                                  type="number"
                                  value={editingItem.quantity}
                                  onChange={(e) =>
                                    setEditingItem({
                                      ...editingItem,
                                      quantity: Number(e.target.value),
                                    })
                                  }
                                  className="h-7 text-sm w-16 text-center"
                                  step="any"
                                />
                              </TableCell>
                              <TableCell>
                                <select
                                  value={editingItem.unit}
                                  onChange={(e) =>
                                    setEditingItem({
                                      ...editingItem,
                                      unit: e.target.value,
                                    })
                                  }
                                  className="border rounded px-1 py-0.5 text-xs bg-background w-full"
                                >
                                  {unitChoices(units, editingItem.unit).map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </select>
                              </TableCell>
                              <TableCell>
                                <Input
                                  value={editingItem.notes}
                                  onChange={(e) =>
                                    setEditingItem({
                                      ...editingItem,
                                      notes: e.target.value,
                                    })
                                  }
                                  className="h-7 text-sm"
                                />
                              </TableCell>
                              <TableCell>
                                <div className="flex gap-1">
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-green-600"
                                    onClick={saveEditItem}
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7"
                                    onClick={() => setEditingItem(null)}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              </TableCell>
                            </>
                          ) : (
                            <>
                              <TableCell className="font-medium">
                                {item.name}
                              </TableCell>
                              <TableCell className="text-center font-semibold text-primary">
                                {item.quantity}
                              </TableCell>
                              <TableCell className="text-muted-foreground text-sm">
                                {item.unit}
                              </TableCell>
                              <TableCell className="text-muted-foreground text-sm">
                                {item.notes || "—"}
                              </TableCell>
                              <TableCell>
                                <div className="flex gap-1">
                                  <EditOnly section="requisitions">
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7"
                                      onClick={() => setEditingItem(item)}
                                    >
                                      <Pencil className="h-3.5 w-3.5" />
                                    </Button>
                                  </EditOnly>
                                  <EditOnly section="requisitions">
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7 text-destructive hover:text-destructive"
                                      onClick={() => deleteItem(item.id)}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  </EditOnly>
                                </div>
                              </TableCell>
                            </>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <div className="bg-muted/30 px-4 py-2 border-t flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">
                      إجمالي الأصناف
                    </span>
                    <Badge variant="secondary">
                      {openReq.items.length} صنف
                    </Badge>
                  </div>
                </div>
              ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* PRINT PREVIEW DIALOG */}
      <Dialog
        open={isPrintOpen}
        onOpenChange={(v) => {
          if (!v) {
            setIsPrintOpen(false);
          }
        }}
      >
        <DialogContent className="sm:max-w-[700px] max-h-[90vh] flex flex-col no-print">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <Printer className="h-5 w-5 text-primary" />
              معاينة الطباعة — {printReq?.title}
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto">
            {printReq ? (
              <div className="border rounded-lg overflow-hidden bg-white text-black">
                <PrintView req={printReq} />
              </div>
            ) : (
              <div className="py-16 text-center text-muted-foreground">
                جاري التحميل...
              </div>
            )}
          </div>
          <div className="flex gap-2 pt-3 shrink-0 border-t">
            <Button className="flex-1 gap-2" onClick={handlePrint}>
              <Printer className="h-4 w-4" />
              طباعة
            </Button>
            <Button variant="outline" onClick={() => setIsPrintOpen(false)}>
              إغلاق
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteReqId !== null}
        onOpenChange={(open) => !open && setDeleteReqId(null)}
        title="تأكيد حذف قائمة النواقص"
        description="هل أنت متأكد من حذف هذه القائمة؟ لا يمكن التراجع عن هذه العملية."
        confirmText="حذف القائمة"
        variant="destructive"
        onConfirm={confirmDeleteRequisition}
      />
    </div>
  );
}
