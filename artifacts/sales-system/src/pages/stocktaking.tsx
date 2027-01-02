import React, { useState, useRef, useEffect, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  DialogFooter,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { normalizeNumerals } from "@/components/numeric-input";
import { getListProductsQueryKey } from "@workspace/api-client-react";
import { EditOnly, useCanSeeCosts, useHasPermission, useIsAdmin } from "@/lib/auth";
import { WarehouseBadge } from "@/components/warehouse-badge";
import {
  getWarehouseDisplayName,
  invalidateAllStockQueries,
  isWarehouseActive,
  Warehouse,
  WAREHOUSES_QUERY_KEY,
} from "@/lib/warehouses";

function escapeHtml(s: string) {
  return (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
import {
  Boxes,
  Barcode,
  Search,
  Plus,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Printer,
  RotateCcw,
  Calendar,
  Layers,
  Sparkles,
  TrendingDown,
  TrendingUp,
  FileText,
  Trash2,
  Eye,
  Check,
  X,
  Play,
  Save,
  CheckCheck,
  Building2,
  RefreshCw,
  Clock,
  Filter,
} from "lucide-react";

async function apiFetch<T = unknown>(
  path: string,
  opts?: RequestInit
): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw data;
  return data as T;
}

// Play sound on barcode scan
function playBeep(success = true) {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = "sine";
    if (success) {
      osc.frequency.setValueAtTime(800, ctx.currentTime);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.1);
    } else {
      osc.frequency.setValueAtTime(300, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    }
  } catch (e) {
    // Ignore audio error
  }
}

type StocktakingSession = {
  id: number;
  sessionNumber: string;
  title: string;
  type: "annual" | "monthly" | "periodic" | "category" | "custom";
  category: string;
  warehouseId?: number;
  warehouseName?: string;
  status: "in_progress" | "completed" | "cancelled";
  notes: string;
  createdBy: string;
  appliedBy?: string | null;
  totalItemsCount: number;
  countedItemsCount: number;
  matchedItemsCount: number;
  surplusItemsCount: number;
  shortageItemsCount: number;
  totalShortageLyd: number;
  totalSurplusLyd: number;
  netVarianceLyd: number;
  totalShortageUsd: number;
  totalSurplusUsd: number;
  netVarianceUsd: number;
  createdAt: string;
  completedAt?: string | null;
};

type StocktakingItem = {
  id: number;
  sessionId: number;
  productId: number;
  productName: string;
  barcode?: string | null;
  category: string;
  unit: string;
  costLyd: number;
  costUsd: number;
  sellPriceLyd: number;
  sellPriceUsd: number;
  systemStock: number;
  countedStock: number | null;
  difference: number;
  varianceCostLyd: number;
  varianceCostUsd: number;
  isCounted: number;
  notes: string;
  updatedAt: string;
};

type SessionDetails = StocktakingSession & {
  items: StocktakingItem[];
};

type CompanySettings = {
  company_name?: string;
  company_phone?: string;
  company_address?: string;
  usd_exchange_rate?: number;
  logo_url?: string;
  logo_width?: number;
  logo_position?: "right" | "center" | "left";
};

const typeLabels: Record<string, string> = {
  annual: "جرد سنوي",
  monthly: "جرد شهري",
  periodic: "جرد دوري",
  category: "جرد قسم/تصنيف",
  custom: "جرد مخصص",
};

const fmtLyd = (n: number) => `${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} د.ل`;
const fmtUsd = (n: number) => `$ ${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function StocktakingCountInput({
  countedStock,
  onSave,
}: {
  countedStock: number | null;
  onSave: (val: number | null) => void;
}) {
  const [val, setVal] = useState<string>(countedStock !== null ? String(countedStock) : "");

  useEffect(() => {
    setVal(countedStock !== null ? String(countedStock) : "");
  }, [countedStock]);

  return (
    <Input
      type="text"
      inputMode="decimal"
      value={val}
      placeholder="أدخل..."
      onChange={(e) => {
        const raw = normalizeNumerals(e.target.value);
        let sanitized = "";
        let hasDot = false;
        for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
          if (ch >= "0" && ch <= "9") sanitized += ch;
          else if (ch === "." && !hasDot) {
            sanitized += ".";
            hasDot = true;
          }
        }
        setVal(sanitized);
      }}
      onBlur={() => {
        if (val === "") {
          if (countedStock !== null) onSave(null);
        } else {
          const parsed = parseFloat(normalizeNumerals(val));
          if (!isNaN(parsed) && parsed !== countedStock) {
            onSave(parsed);
          }
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.currentTarget.blur();
        }
      }}
      className="h-8 w-20 text-center font-bold text-sm bg-background font-mono pointer-events-auto"
    />
  );
}

export default function StocktakingPage() {
  const { toast } = useToast();
  const isAdmin = useIsAdmin();
  const canCount = useHasPermission("inventory");
  const canSeeCosts = useCanSeeCosts();
  const queryClient = useQueryClient();

  // Active view: list | session_detail
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);

  // Dialogs
  const [isNewDialogOpen, setIsNewDialogOpen] = useState(false);
  const [isApplyDialogOpen, setIsApplyDialogOpen] = useState(false);
  const [isBulkDialogOpen, setIsBulkDialogOpen] = useState(false);
  const [bulkActionType, setBulkActionType] = useState<"set_uncounted_zero" | "set_uncounted_system" | "reset_all">("set_uncounted_zero");
  const [isPrintCountSheetOpen, setIsPrintCountSheetOpen] = useState(false);
  const [isPrintVarianceReportOpen, setIsPrintVarianceReportOpen] = useState(false);
  const [printHideSystemStock, setPrintHideSystemStock] = useState(false);
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<{ id: number; title: string } | null>(null);

  // New Session Form State
  const [newTitle, setNewTitle] = useState("");
  const [newType, setNewType] = useState<"annual" | "monthly" | "periodic" | "category" | "custom">("periodic");
  const [newCategory, setNewCategory] = useState("all");
  const [newWarehouseId, setNewWarehouseId] = useState<number>(1);
  const [newNotes, setNewNotes] = useState("");

  // Live session search & filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "counted" | "uncounted" | "shortage" | "surplus" | "matched">("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [barcodeInput, setBarcodeInput] = useState("");
  const barcodeInputRef = useRef<HTMLInputElement>(null);

  // Queries
  const { data: sessions, isLoading: isLoadingSessions } = useQuery<StocktakingSession[]>({
    queryKey: ["/stocktaking"],
    queryFn: () => apiFetch<StocktakingSession[]>("/api/stocktaking"),
  });

  const { data: categories } = useQuery<{ id: number; name: string }[]>({
    queryKey: ["/categories"],
    queryFn: () => apiFetch<{ id: number; name: string }[]>("/api/categories"),
  });

  const { data: companySettings } = useQuery<CompanySettings>({
    queryKey: ["/settings"],
    queryFn: () => apiFetch<CompanySettings>("/api/settings"),
  });

  const { data: warehouses = [] } = useQuery<Warehouse[]>({
    queryKey: WAREHOUSES_QUERY_KEY,
    queryFn: () => apiFetch<Warehouse[]>("/api/warehouses"),
  });
  const activeWarehouses = warehouses.filter((w) => isWarehouseActive(w));

  const { data: activeSession, isLoading: isLoadingActiveSession } = useQuery<SessionDetails>({
    queryKey: ["/stocktaking", activeSessionId],
    queryFn: () => apiFetch<SessionDetails>(`/api/stocktaking/${activeSessionId}`),
    enabled: !!activeSessionId,
  });

  // Create Session Mutation
  const createMutation = useMutation({
    mutationFn: (data: { title: string; type: string; category: string; warehouseId: number; notes: string }) =>
      apiFetch<StocktakingSession>("/api/stocktaking", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    onSuccess: (newSess) => {
      queryClient.invalidateQueries({ queryKey: ["/stocktaking"] });
      toast({
        title: "تم بدء جلسة الجرد بنجاح",
        description: `تم إدراج ${newSess.totalItemsCount} صنف في الجلسة`,
      });
      setIsNewDialogOpen(false);
      setNewTitle("");
      setNewWarehouseId(1);
      setNewNotes("");
      setActiveSessionId(newSess.id);
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err?.error || "تعذر إنشاء جلسة الجرد",
      });
    },
  });

  // Update item count mutation
  const updateItemMutation = useMutation({
    mutationFn: ({ sessionId, itemId, countedStock, notes }: { sessionId: number; itemId: number; countedStock: number | null; notes?: string }) =>
      apiFetch<{ item: StocktakingItem; session: StocktakingSession }>(`/api/stocktaking/${sessionId}/items/${itemId}`, {
        method: "PUT",
        body: JSON.stringify({ countedStock, notes }),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(["/stocktaking", activeSessionId], (old: SessionDetails | undefined) => {
        if (!old) return old;
        return {
          ...old,
          ...data.session,
          items: old.items.map((it) => (it.id === data.item.id ? data.item : it)),
        };
      });
      queryClient.invalidateQueries({ queryKey: ["/stocktaking"] });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "خطأ في التحديث",
        description: err?.error || "تعذر حفظ الكمية",
      });
    },
  });

  // Barcode scan mutation
  const scanMutation = useMutation({
    mutationFn: ({ sessionId, barcode, quantity }: { sessionId: number; barcode: string; quantity?: number }) =>
      apiFetch<{ success: boolean; scannedProduct: string; item: StocktakingItem; session: StocktakingSession }>(
        `/api/stocktaking/${sessionId}/scan`,
        {
          method: "POST",
          body: JSON.stringify({ barcode, quantity }),
        }
      ),
    onSuccess: (data) => {
      playBeep(true);
      queryClient.setQueryData(["/stocktaking", activeSessionId], (old: SessionDetails | undefined) => {
        if (!old) return old;
        return {
          ...old,
          ...data.session,
          items: old.items.map((it) => (it.id === data.item.id ? data.item : it)),
        };
      });
      queryClient.invalidateQueries({ queryKey: ["/stocktaking"] });
      toast({
        title: `+1 ${data.scannedProduct}`,
        description: `الكمية المجرودة الحالية: ${data.item.countedStock}`,
      });
      setBarcodeInput("");
      if (barcodeInputRef.current) {
        barcodeInputRef.current.focus();
      }
    },
    onError: (err: any) => {
      playBeep(false);
      toast({
        variant: "destructive",
        title: "لم يتم العثور على الصنف",
        description: err?.error || "تأكد من رقم الباركود",
      });
      setBarcodeInput("");
      if (barcodeInputRef.current) {
        barcodeInputRef.current.focus();
      }
    },
  });

  // Bulk update mutation
  const bulkUpdateMutation = useMutation({
    mutationFn: ({ sessionId, action }: { sessionId: number; action: string }) =>
      apiFetch<{ session: StocktakingSession; items: StocktakingItem[] }>(`/api/stocktaking/${sessionId}/bulk-update`, {
        method: "POST",
        body: JSON.stringify({ action }),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(["/stocktaking", activeSessionId], (old: SessionDetails | undefined) => {
        if (!old) return old;
        return {
          ...old,
          ...data.session,
          items: data.items,
        };
      });
      queryClient.invalidateQueries({ queryKey: ["/stocktaking"] });
      setIsBulkDialogOpen(false);
      toast({ title: "تم تطبيق الإجراء الجماعي بنجاح" });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err?.error || "تعذر تنفيذ الإجراء",
      });
    },
  });

  // Apply Reconciliation mutation
  const applyMutation = useMutation({
    mutationFn: (sessionId: number) =>
      apiFetch<{ success: boolean; message: string; session: StocktakingSession }>(`/api/stocktaking/${sessionId}/apply`, {
        method: "POST",
      }),
    onSuccess: (data) => {
      invalidateAllStockQueries(queryClient);
      queryClient.invalidateQueries({ queryKey: ["/stocktaking", activeSessionId] });
      setIsApplyDialogOpen(false);
      toast({
        title: "تم اعتماد وترحيل الجرد بنجاح!",
        description: data.message,
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "خطأ في الاعتماد",
        description: err?.error || "تعذر اعتماد الجرد",
      });
    },
  });

  // Delete session mutation
  const deleteMutation = useMutation({
    mutationFn: (sessionId: number) =>
      apiFetch<{ success: boolean; message: string }>(`/api/stocktaking/${sessionId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/stocktaking"] });
      setActiveSessionId(null);
      toast({ title: "تم حذف جلسة الجرد بنجاح" });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err?.error || "تعذر حذف الجلسة",
      });
    },
  });

  // Handle barcode submit
  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeInput.trim() || !activeSessionId) return;
    scanMutation.mutate({
      sessionId: activeSessionId,
      barcode: barcodeInput.trim(),
      quantity: 1,
    });
  };

  // Filter items in active session
  const filteredItems = useMemo(() => {
    if (!activeSession?.items) return [];
    return activeSession.items.filter((it) => {
      // Search filter
      const matchesSearch =
        !searchQuery.trim() ||
        it.productName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (it.barcode && it.barcode.includes(searchQuery.trim()));

      // Category filter
      const matchesCategory =
        categoryFilter === "all" || it.category === categoryFilter;

      // Status filter
      let matchesStatus = true;
      if (statusFilter === "counted") {
        matchesStatus = it.isCounted === 1;
      } else if (statusFilter === "uncounted") {
        matchesStatus = it.isCounted === 0 || it.countedStock === null;
      } else if (statusFilter === "shortage") {
        matchesStatus = it.isCounted === 1 && it.difference < 0;
      } else if (statusFilter === "surplus") {
        matchesStatus = it.isCounted === 1 && it.difference > 0;
      } else if (statusFilter === "matched") {
        matchesStatus = it.isCounted === 1 && Math.abs(it.difference) < 0.0001;
      }

      return matchesSearch && matchesCategory && matchesStatus;
    });
  }, [activeSession?.items, searchQuery, categoryFilter, statusFilter]);

  // Export to CSV
  const handleExportCSV = () => {
    if (!activeSession) return;
    const headers = [
      "م",
      "اسم المنتج",
      "الباركود",
      "التصنيف",
      "الوحدة",
      "الكمية الدفترية",
      "الكمية المجرودة",
      "الفرق",
      ...(canSeeCosts ? ["سعر التكلفة (د.ل)", "قيمة الفرق (د.ل)", "قيمة الفرق (USD)"] : []),
      "الحالة",
      "ملاحظات",
    ];

    const rows = activeSession.items.map((it, idx) => [
      idx + 1,
      `"${it.productName.replace(/"/g, '""')}"`,
      `"${it.barcode || ""}"`,
      `"${it.category || ""}"`,
      `"${it.unit}"`,
      it.systemStock,
      it.countedStock !== null ? it.countedStock : "",
      it.isCounted === 1 ? it.difference : "",
      ...(canSeeCosts
        ? [it.costLyd, it.isCounted === 1 ? it.varianceCostLyd : "", it.isCounted === 1 ? it.varianceCostUsd : ""]
        : []),
      it.isCounted === 1 ? (it.difference === 0 ? "مطابق" : it.difference < 0 ? "عجز" : "زيادة") : "لم يُجرد",
      `"${it.notes.replace(/"/g, '""')}"`,
    ]);

    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `جرد_${activeSession.sessionNumber}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Trigger print window for count sheet or audit report
  const triggerPrint = (htmlContent: string) => {
    const printWindow = window.open("", "_blank", "width=900,height=700");
    if (!printWindow) return;
    printWindow.document.write(htmlContent);
    printWindow.document.close();
    printWindow.onload = () => {
      printWindow.print();
    };
  };

  // Generate Blank Field Count Sheet HTML
  const handlePrintCountSheet = () => {
    if (!activeSession) return;
    const company = (companySettings as any)?.name || companySettings?.company_name || "منظومة أمجاد ليبيا للمبيعات";
    const phone = (companySettings as any)?.phone || companySettings?.company_phone || "";
    const dateStr = new Date(activeSession.createdAt).toLocaleDateString("ar-LY");

    const rowsHtml = activeSession.items
      .map(
        (it, idx) => `
        <tr>
          <td style="border:1px solid #333;padding:6px;text-align:center;">${idx + 1}</td>
          <td style="border:1px solid #333;padding:6px;text-align:right;font-weight:600;">${escapeHtml(it.productName)}</td>
          <td style="border:1px solid #333;padding:6px;text-align:center;font-family:monospace;">${escapeHtml(it.barcode || "-")}</td>
          <td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(it.category || "-")}</td>
          <td style="border:1px solid #333;padding:6px;text-align:center;">${escapeHtml(it.unit)}</td>
          ${!printHideSystemStock ? `<td style="border:1px solid #333;padding:6px;text-align:center;font-weight:bold;background:#f3f4f6;">${it.systemStock}</td>` : ""}
          <td style="border:2px solid #000;padding:6px;text-align:center;min-width:70px;background:#fff;"></td>
          <td style="border:1px solid #333;padding:6px;text-align:right;min-width:120px;"></td>
        </tr>
      `
      )
      .join("");

    const html = `<!DOCTYPE html>
    <html dir="rtl" lang="ar">
    <head>
      <meta charset="UTF-8"/>
      <title>استمارة كشف الجرد الميداني - ${activeSession.sessionNumber}</title>
      <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin: 20px; font-size: 13px; color: #111; direction: rtl; }
        .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #222; padding-bottom: 12px; margin-bottom: 15px; }
        .title { text-align: center; margin: 10px 0; }
        .meta-box { display: flex; justify-content: space-between; background: #f9fafb; border: 1px solid #ddd; padding: 10px 15px; border-radius: 6px; margin-bottom: 15px; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; }
        th { background: #e5e7eb; border: 1px solid #333; padding: 8px; font-size: 13px; text-align: center; }
        .signatures { display: flex; justify-content: space-between; margin-top: 40px; page-break-inside: avoid; }
        .sig-box { width: 200px; text-align: center; border-top: 1px solid #333; padding-top: 6px; }
        @media print {
          @page { size: A4; margin: 12mm; }
          body { margin: 0; }
          .no-print { display: none; }
        }
      </style>
    </head>
    <body>
      <div class="header">
        <div>
          <h2 style="margin:0;font-size:18px;">${company}</h2>
          <p style="margin:2px 0 0;color:#555;font-size:12px;">هاتف: ${phone}</p>
        </div>
        <div style="text-align:left;">
          <h3 style="margin:0;color:#1e40af;">استمارة كشف الجرد الميداني</h3>
          <p style="margin:2px 0 0;font-family:monospace;font-size:12px;">رقم الجلسة: ${activeSession.sessionNumber}</p>
        </div>
      </div>

      <div class="meta-box">
        <div><strong>عنوان الجرد:</strong> ${activeSession.title}</div>
        <div><strong>المخزن:</strong> ${escapeHtml(activeSession.warehouseName || (activeSession.warehouseId && activeSession.warehouseId !== 1 ? `مخزن #${activeSession.warehouseId}` : "المحل — المستودع الرئيسي"))}</div>
        <div><strong>نوع الجرد:</strong> ${typeLabels[activeSession.type] || activeSession.type}</div>
        <div><strong>التصنيف:</strong> ${activeSession.category === "all" ? "كافة الأقسام" : activeSession.category}</div>
        <div><strong>التاريخ:</strong> ${dateStr}</div>
        <div><strong>إجمالي الأصناف:</strong> ${activeSession.totalItemsCount}</div>
      </div>

      <table>
        <thead>
          <tr>
            <th style="width:30px;">#</th>
            <th>اسم المنتج</th>
            <th style="width:110px;">الباركود</th>
            <th style="width:90px;">التصنيف</th>
            <th style="width:60px;">الوحدة</th>
            ${!printHideSystemStock ? '<th style="width:80px;">رصيد النظام</th>' : ""}
            <th style="width:90px;background:#fef08a;">الكمية الفعلية</th>
            <th>ملاحظات الجرد</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="signatures">
        <div class="sig-box">
          <p style="margin:0 0 35px 0;"><strong>أمين المخزن</strong></p>
          <span>التوقيع: .....................</span>
        </div>
        <div class="sig-box">
          <p style="margin:0 0 35px 0;"><strong>عضو لجنة الجرد</strong></p>
          <span>التوقيع: .....................</span>
        </div>
        <div class="sig-box">
          <p style="margin:0 0 35px 0;"><strong>اعتماد المدير العام</strong></p>
          <span>التوقيع: .....................</span>
        </div>
      </div>
    </body>
    </html>`;

    triggerPrint(html);
    setIsPrintCountSheetOpen(false);
  };

  // Generate Official Variance & Reconciliation Audit Report HTML
  const handlePrintVarianceReport = () => {
    if (!activeSession) return;
    const company = (companySettings as any)?.name || companySettings?.company_name || "منظومة أمجاد ليبيا للمبيعات";
    const phone = (companySettings as any)?.phone || companySettings?.company_phone || "";
    const dateStr = new Date(activeSession.createdAt).toLocaleDateString("ar-LY");
    const completedDateStr = activeSession.completedAt
      ? new Date(activeSession.completedAt).toLocaleDateString("ar-LY")
      : "قيد المراجعة";

    const rowsHtml = activeSession.items
      .filter((it) => it.isCounted === 1)
      .map((it, idx) => {
        const diffColor =
          it.difference === 0 ? "#166534" : it.difference < 0 ? "#991b1b" : "#854d0e";
        const diffBg =
          it.difference === 0 ? "#dcfce7" : it.difference < 0 ? "#fee2e2" : "#fef9c3";

        return `
        <tr>
          <td style="border:1px solid #ccc;padding:6px;text-align:center;">${idx + 1}</td>
          <td style="border:1px solid #ccc;padding:6px;text-align:right;font-weight:600;">${escapeHtml(it.productName)}</td>
          <td style="border:1px solid #ccc;padding:6px;text-align:center;font-family:monospace;font-size:11px;">${escapeHtml(it.barcode || "-")}</td>
          <td style="border:1px solid #ccc;padding:6px;text-align:center;">${escapeHtml(it.unit)}</td>
          <td style="border:1px solid #ccc;padding:6px;text-align:center;background:#f9fafb;">${it.systemStock}</td>
          <td style="border:1px solid #ccc;padding:6px;text-align:center;font-weight:bold;">${it.countedStock}</td>
          <td style="border:1px solid #ccc;padding:6px;text-align:center;font-weight:bold;color:${diffColor};background:${diffBg};">
            ${it.difference > 0 ? `+${it.difference}` : it.difference}
          </td>
          ${canSeeCosts ? `<td style="border:1px solid #ccc;padding:6px;text-align:center;">${it.costLyd.toFixed(2)} د.ل</td>
          <td style="border:1px solid #ccc;padding:6px;text-align:center;font-weight:bold;color:${diffColor};">
            ${it.varianceCostLyd.toFixed(2)} د.ل
          </td>` : ""}
          <td style="border:1px solid #ccc;padding:6px;text-align:right;font-size:11px;">${escapeHtml(it.notes || "-")}</td>
        </tr>
      `;
      })
      .join("");

    const html = `<!DOCTYPE html>
    <html dir="rtl" lang="ar">
    <head>
      <meta charset="UTF-8"/>
      <title>تقرير نتائج وفروقات الجرد - ${activeSession.sessionNumber}</title>
      <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin: 20px; font-size: 12px; color: #111; direction: rtl; }
        .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #1e40af; padding-bottom: 12px; margin-bottom: 15px; }
        .kpi-container { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 15px; }
        .kpi-card { border: 1px solid #ddd; padding: 10px; border-radius: 6px; text-align: center; background: #fafafa; }
        .kpi-title { font-size: 11px; color: #666; margin-bottom: 4px; }
        .kpi-val { font-size: 15px; font-weight: bold; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; }
        th { background: #1e40af; color: #fff; border: 1px solid #1e40af; padding: 7px; font-size: 11px; text-align: center; }
        .signatures { display: flex; justify-content: space-between; margin-top: 40px; page-break-inside: avoid; }
        .sig-box { width: 180px; text-align: center; border-top: 1px solid #333; padding-top: 6px; }
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          body { margin: 0; font-size: 11px; }
        }
      </style>
    </head>
    <body>
      <div class="header">
        <div>
          <h2 style="margin:0;font-size:18px;color:#1e40af;">${company}</h2>
          <p style="margin:2px 0 0;color:#555;font-size:11px;">هاتف: ${phone}</p>
        </div>
        <div style="text-align:center;">
          <h2 style="margin:0;font-size:16px;">تقرير نتائج وفروقات الجرد المخزني</h2>
          <p style="margin:2px 0 0;font-weight:bold;color:#4b5563;">${activeSession.title}</p>
        </div>
        <div style="text-align:left;font-size:11px;">
          <p style="margin:0;"><strong>رقم الجلسة:</strong> ${activeSession.sessionNumber}</p>
          <p style="margin:2px 0;"><strong>تاريخ البدء:</strong> ${dateStr}</p>
          <p style="margin:2px 0;"><strong>تاريخ الاعتماد:</strong> ${completedDateStr}</p>
        </div>
      </div>

      <div class="kpi-container">
        <div class="kpi-card">
          <div class="kpi-title">إجمالي الأصناف المجرودة</div>
          <div class="kpi-val">${activeSession.countedItemsCount} / ${activeSession.totalItemsCount}</div>
        </div>
        ${canSeeCosts ? `<div class="kpi-card" style="border-color:#fca5a5;background:#fef2f2;">
          <div class="kpi-title" style="color:#991b1b;">إجمالي قيمة العجز (نقص)</div>
          <div class="kpi-val" style="color:#dc2626;">${activeSession.totalShortageLyd.toFixed(2)} د.ل</div>
        </div>
        <div class="kpi-card" style="border-color:#fde047;background:#fefce8;">
          <div class="kpi-title" style="color:#854d0e;">إجمالي قيمة الفائض (زيادة)</div>
          <div class="kpi-val" style="color:#ca8a04;">+${activeSession.totalSurplusLyd.toFixed(2)} د.ل</div>
        </div>
        <div class="kpi-card" style="border-color:${activeSession.netVarianceLyd < 0 ? '#fca5a5' : '#86efac'};background:${activeSession.netVarianceLyd < 0 ? '#fef2f2' : '#f0fdf4'};">
          <div class="kpi-title">صافي فروقات الجرد</div>
          <div class="kpi-val" style="color:${activeSession.netVarianceLyd < 0 ? '#dc2626' : '#16a34a'};">
            ${activeSession.netVarianceLyd.toFixed(2)} د.ل (${fmtUsd(activeSession.netVarianceUsd)})
          </div>
        </div>` : ""}
      </div>

      <table>
        <thead>
          <tr>
            <th style="width:25px;">#</th>
            <th>اسم المنتج</th>
            <th style="width:100px;">الباركود</th>
            <th style="width:50px;">الوحدة</th>
            <th style="width:70px;">الرصيد الدفتري</th>
            <th style="width:70px;">الرصيد الفعلي</th>
            <th style="width:60px;">الفرق</th>
            ${canSeeCosts ? `<th style="width:80px;">سعر التكلفة</th>
            <th style="width:90px;">قيمة الفرق</th>` : ""}
            <th>ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="signatures">
        <div class="sig-box">
          <p style="margin:0 0 30px 0;"><strong>رئيس لجنة الجرد</strong></p>
          <span>الاسم والتوقيع: .....................</span>
        </div>
        <div class="sig-box">
          <p style="margin:0 0 30px 0;"><strong>أمين المخزن</strong></p>
          <span>الاسم والتوقيع: .....................</span>
        </div>
        <div class="sig-box">
          <p style="margin:0 0 30px 0;"><strong>مدير الحسابات والمالية</strong></p>
          <span>الاسم والتوقيع: .....................</span>
        </div>
        <div class="sig-box">
          <p style="margin:0 0 30px 0;"><strong>اعتماد الإدارة العامة</strong></p>
          <span>الاسم والتوقيع: .....................</span>
        </div>
      </div>
    </body>
    </html>`;

    triggerPrint(html);
    setIsPrintVarianceReportOpen(false);
  };

  // ==========================================
  // VIEW 1: SESSIONS LIST (HUB)
  // ==========================================
  if (!activeSessionId) {
    const totalSessions = sessions?.length || 0;
    const inProgressSessions = sessions?.filter((s) => s.status === "in_progress").length || 0;
    const completedSessions = sessions?.filter((s) => s.status === "completed").length || 0;

    return (
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
              <Boxes className="h-7 w-7 text-primary" />
              جرد المخزون (السنوي والشهري)
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              إدارة وتنفيذ جلسات الجرد الميداني، تتبع الفروقات الكمية والمالية، وترحيل الأرصدة الفعلية
            </p>
          </div>
          <EditOnly section="inventory">
            <Button
              onClick={() => setIsNewDialogOpen(true)}
              className="gap-2 bg-primary hover:bg-primary/90 shadow-sm"
            >
              <Plus className="h-4 w-4" />
              بدء جلسة جرد جديدة
            </Button>
          </EditOnly>
        </div>

        {/* Stats Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="border shadow-sm">
            <CardContent className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">إجمالي الجلسات</p>
                <p className="text-2xl font-bold mt-1">{totalSessions}</p>
              </div>
              <div className="p-3 bg-primary/10 text-primary rounded-xl">
                <Layers className="h-6 w-6" />
              </div>
            </CardContent>
          </Card>

          <Card className="border shadow-sm">
            <CardContent className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">جلسات قيد التنفيذ (مفتوحة)</p>
                <p className="text-2xl font-bold mt-1 text-amber-600 dark:text-amber-400">
                  {inProgressSessions}
                </p>
              </div>
              <div className="p-3 bg-amber-500/10 text-amber-600 rounded-xl">
                <Clock className="h-6 w-6" />
              </div>
            </CardContent>
          </Card>

          <Card className="border shadow-sm">
            <CardContent className="p-5 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground">جلسات معتمدة ومرحلة</p>
                <p className="text-2xl font-bold mt-1 text-emerald-600 dark:text-emerald-400">
                  {completedSessions}
                </p>
              </div>
              <div className="p-3 bg-emerald-500/10 text-emerald-600 rounded-xl">
                <CheckCircle2 className="h-6 w-6" />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Sessions Table */}
        <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
          <div className="p-4 border-b flex items-center justify-between flex-wrap gap-3">
            <h2 className="font-semibold text-base">سجل جلسات الجرد</h2>
            <div className="text-xs text-muted-foreground">
              اضغط على أي جلسة لمتابعة العد أو مراجعة تقرير الفروقات
            </div>
          </div>

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">رقم الجلسة</TableHead>
                  <TableHead className="text-right">عنوان الجرد</TableHead>
                  <TableHead className="text-right">النوع</TableHead>
                  <TableHead className="text-right">النطاق</TableHead>
                  <TableHead className="text-right">الحالة</TableHead>
                  <TableHead className="text-center">الأصناف المجرودة</TableHead>
                  {canSeeCosts && <TableHead className="text-right">صافي الفروقات (د.ل)</TableHead>}
                  <TableHead className="text-right">التاريخ</TableHead>
                  <TableHead className="text-center">الإجراءات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoadingSessions ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-12 text-muted-foreground">
                      <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
                      جاري تحميل جلسات الجرد...
                    </TableCell>
                  </TableRow>
                ) : !sessions || sessions.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-12 text-muted-foreground">
                      <Boxes className="h-10 w-10 mx-auto mb-2 text-muted-foreground/50" />
                      <p className="font-medium text-foreground">لا توجد جلسات جرد سابقة</p>
                      <p className="text-xs mt-1">ابدأ جلسة جرد سنوية أو شهرية جديدة الآن بالضغط على الزر أعلاه</p>
                    </TableCell>
                  </TableRow>
                ) : (
                  sessions.map((sess) => {
                    const isCompleted = sess.status === "completed";
                    const progress =
                      sess.totalItemsCount > 0
                        ? Math.round((sess.countedItemsCount / sess.totalItemsCount) * 100)
                        : 0;

                    return (
                      <TableRow
                        key={sess.id}
                        className="cursor-pointer hover:bg-muted/50 transition-colors"
                        onClick={() => setActiveSessionId(sess.id)}
                      >
                        <TableCell className="font-mono font-medium text-primary">
                          {sess.sessionNumber}
                        </TableCell>
                        <TableCell className="font-medium">
                          <div className="font-semibold text-foreground">{sess.title}</div>
                          {sess.notes && (
                            <div className="text-xs text-muted-foreground truncate max-w-xs">{sess.notes}</div>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">
                            {typeLabels[sess.type] || sess.type}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          <div className="flex flex-col items-start gap-1">
                            <WarehouseBadge
                              warehouse={{
                                id: sess.warehouseId || 1,
                                name: sess.warehouseName,
                                isDefault: (sess.warehouseId || 1) === 1 ? 1 : 0,
                              }}
                              compact
                            />
                            <span>{sess.category === "all" ? "كافة الأصناف" : sess.category}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          {isCompleted ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                              <Check className="h-3 w-3" />
                              معتمد ومُرحل
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
                              <Clock className="h-3 w-3 animate-pulse" />
                              قيد الجرد
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          <div className="flex flex-col items-center gap-1">
                            <span className="text-xs font-medium">
                              {sess.countedItemsCount} من {sess.totalItemsCount} ({progress}%)
                            </span>
                            <div className="w-24 h-1.5 bg-muted rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  progress === 100 ? "bg-emerald-500" : "bg-primary"
                                }`}
                                style={{ width: `${progress}%` }}
                              />
                            </div>
                          </div>
                        </TableCell>
                        {canSeeCosts && (
                          <TableCell className="text-right font-medium">
                            {sess.netVarianceLyd === 0 ? (
                              <span className="text-muted-foreground">0.00 د.ل</span>
                            ) : sess.netVarianceLyd < 0 ? (
                              <span className="text-red-600 dark:text-red-400 font-semibold">
                                {sess.netVarianceLyd.toFixed(2)} د.ل
                              </span>
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                +{sess.netVarianceLyd.toFixed(2)} د.ل
                              </span>
                            )}
                          </TableCell>
                        )}
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                          {new Date(sess.createdAt).toLocaleDateString("ar-LY")}
                        </TableCell>
                        <TableCell className="text-center" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-center gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 px-2 text-primary"
                              onClick={() => setActiveSessionId(sess.id)}
                            >
                              <Eye className="h-4 w-4 ml-1" />
                              {isCompleted ? "عرض" : "متابعة"}
                            </Button>
                            {isAdmin && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 px-2 text-destructive hover:bg-destructive/10"
                                onClick={() => setDeleteSessionTarget({ id: sess.id, title: sess.title })}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>

        {/* Dialog: Create New Session */}
        <Dialog open={isNewDialogOpen} onOpenChange={setIsNewDialogOpen}>
          <DialogContent className="sm:max-w-[480px]" dir="rtl">
            <DialogHeader className="text-right pr-8">
              <DialogTitle className="flex items-center gap-2 text-right">
                <Boxes className="h-5 w-5 text-primary" />
                بدء جلسة جرد مخزون جديدة
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">
                  عنوان الجلسة <span className="text-red-500">*</span>
                </label>
                <Input
                  placeholder="مثال: الجرد السنوي 2026، أو جرد شهر أغسطس..."
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-foreground">المخزن المستهدف للجرد</label>
                  <WarehouseBadge
                    warehouse={
                      activeWarehouses.find((w) => w.id === newWarehouseId) ?? {
                        id: newWarehouseId,
                        isDefault: newWarehouseId === 1 ? 1 : 0,
                      }
                    }
                    compact
                  />
                </div>
                <Select
                  value={String(newWarehouseId)}
                  onValueChange={(v) => setNewWarehouseId(Number(v))}
                >
                  <SelectTrigger className="h-10 text-sm">
                    <SelectValue />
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

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">نوع الجرد</label>
                  <Select value={newType} onValueChange={(v) => setNewType(v as any)}>
                    <SelectTrigger className="h-10 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="annual">جرد سنوي</SelectItem>
                      <SelectItem value="monthly">جرد شهري</SelectItem>
                      <SelectItem value="periodic">جرد دوري</SelectItem>
                      <SelectItem value="category">جرد حسب التصنيف</SelectItem>
                      <SelectItem value="custom">جرد مخصص</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">نطاق التصنيف</label>
                  <Select value={newCategory} onValueChange={setNewCategory}>
                    <SelectTrigger className="h-10 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">كافة التصنيفات (المخزن بالكامل)</SelectItem>
                      {categories?.map((c) => (
                        <SelectItem key={c.id} value={c.name}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">ملاحظات إضافية</label>
                <Input
                  placeholder="أي تعليمات أو ملاحظات خاصة بهذه الجلسة..."
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                />
              </div>

              <div className="p-3 bg-muted/60 border rounded-lg text-xs text-muted-foreground leading-relaxed">
                💡 سيقوم النظام بالتقاط أرصدة المخزون الدفترية الحالية في المخزن المحدد وأسعار التكلفة تلقائياً للبدء في المقارنة والعد الميداني.
              </div>
            </div>
            <DialogFooter className="flex gap-2 sm:space-x-0">
              <Button variant="outline" onClick={() => setIsNewDialogOpen(false)}>
                إلغاء
              </Button>
              <Button
                disabled={!newTitle.trim() || createMutation.isPending}
                onClick={() =>
                  createMutation.mutate({
                    title: newTitle.trim(),
                    type: newType,
                    category: newCategory,
                    warehouseId: newWarehouseId || 1,
                    notes: newNotes.trim(),
                  })
                }
              >
                {createMutation.isPending ? "جاري الإنشاء..." : "إنشاء وبدء الجرد"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ConfirmDialog
          open={deleteSessionTarget !== null}
          onOpenChange={(open) => !open && setDeleteSessionTarget(null)}
          title="تأكيد حذف جلسة الجرد"
          description={`هل أنت متأكد من حذف جلسة الجرد "${deleteSessionTarget?.title ?? ""}"؟ لا يمكن التراجع عن هذه العملية.`}
          confirmText="حذف الجلسة"
          variant="destructive"
          onConfirm={() => {
            if (deleteSessionTarget) {
              deleteMutation.mutate(deleteSessionTarget.id);
              setDeleteSessionTarget(null);
            }
          }}
        />
      </div>
    );
  }

  // ==========================================
  // VIEW 2: ACTIVE LIVE STOCKTAKING WORKSPACE
  // ==========================================
  if (isLoadingActiveSession || !activeSession) {
    return (
      <div className="py-24 text-center">
        <RefreshCw className="h-8 w-8 animate-spin mx-auto text-primary mb-3" />
        <p className="text-muted-foreground">جاري تحميل بيانات جلسة الجرد...</p>
      </div>
    );
  }

  const isCompleted = activeSession.status === "completed";
  const progressPercent =
    activeSession.totalItemsCount > 0
      ? Math.round((activeSession.countedItemsCount / activeSession.totalItemsCount) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Top Navigation Bar */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-4 rounded-xl border shadow-sm">
        <div className="flex items-center gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setActiveSessionId(null)}
            className="gap-2"
          >
            <ArrowLeft className="h-4 w-4" />
            العودة للقائمة
          </Button>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-foreground">{activeSession.title}</h1>
              <WarehouseBadge
                warehouse={{
                  id: activeSession.warehouseId || 1,
                  name: activeSession.warehouseName,
                  isDefault: (activeSession.warehouseId || 1) === 1 ? 1 : 0,
                }}
                compact
              />
              <Badge variant="outline" className="text-xs font-mono">
                {activeSession.sessionNumber}
              </Badge>
              <Badge variant="secondary" className="text-xs">
                {typeLabels[activeSession.type] || activeSession.type}
              </Badge>
              {isCompleted ? (
                <Badge className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20">
                  معتمد ومُرحل
                </Badge>
              ) : (
                <Badge className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20">
                  قيد الجرد الميداني
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              تاريخ البدء: {new Date(activeSession.createdAt).toLocaleDateString("ar-LY")} | المنشئ: {activeSession.createdBy}
              {activeSession.appliedBy && ` | الاعتماد بواسطة: ${activeSession.appliedBy}`}
            </p>
          </div>
        </div>

        {/* Top Actions */}
        <div className="flex items-center gap-2 flex-wrap w-full md:w-auto">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => setIsPrintCountSheetOpen(true)}
          >
            <Printer className="h-4 w-4 text-muted-foreground" />
            استمارة الجرد الورقية
          </Button>

          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => setIsPrintVarianceReportOpen(true)}
          >
            <FileText className="h-4 w-4 text-muted-foreground" />
            تقرير الفروقات
          </Button>

          <Button variant="outline" size="sm" className="gap-1.5" onClick={handleExportCSV}>
            <FileSpreadsheet className="h-4 w-4 text-muted-foreground" />
            تصدير Excel
          </Button>

          {!isCompleted && isAdmin && (
            <Button
              size="sm"
              className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={() => setIsApplyDialogOpen(true)}
            >
              <CheckCheck className="h-4 w-4" />
              اعتماد وترحيل الجرد
            </Button>
          )}
        </div>
      </div>

      {/* KPI Stats Summary Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <Card className="border shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">إجمالي الأصناف</p>
            <p className="text-xl font-bold mt-1">{activeSession.totalItemsCount}</p>
            <div className="text-[11px] text-muted-foreground mt-1">
              مجرود: <span className="font-semibold text-foreground">{activeSession.countedItemsCount}</span> ({progressPercent}%)
            </div>
          </CardContent>
        </Card>

        <Card className="border shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">أصناف مطابقة</p>
            <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
              {activeSession.matchedItemsCount}
            </p>
            <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1">الرصيد الفعلي = الدفتري</div>
          </CardContent>
        </Card>

        <Card className="border shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">أصناف بعجز (نقص)</p>
            <p className="text-xl font-bold text-red-600 dark:text-red-400 mt-1">
              {activeSession.shortageItemsCount}
            </p>
            {canSeeCosts && (
              <div className="text-[11px] text-red-600 dark:text-red-400 font-semibold mt-1">
                {fmtLyd(activeSession.totalShortageLyd)}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border shadow-sm">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground font-medium">أصناف بزيادة (فائض)</p>
            <p className="text-xl font-bold text-amber-600 dark:text-amber-400 mt-1">
              {activeSession.surplusItemsCount}
            </p>
            {canSeeCosts && (
              <div className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold mt-1">
                +{fmtLyd(activeSession.totalSurplusLyd)}
              </div>
            )}
          </CardContent>
        </Card>

        {canSeeCosts && (
          <Card className="border shadow-sm col-span-2 sm:col-span-1 lg:col-span-2 bg-muted/30">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground font-medium">صافي الفروقات الإجمالية</p>
              <p
                className={`text-xl font-bold mt-1 ${
                  activeSession.netVarianceLyd === 0
                    ? "text-foreground"
                    : activeSession.netVarianceLyd < 0
                    ? "text-red-600 dark:text-red-400"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {activeSession.netVarianceLyd.toFixed(2)} د.ل
              </p>
              <div className="text-[11px] text-muted-foreground mt-1">
                بالدولار: <span className="font-semibold">{fmtUsd(activeSession.netVarianceUsd)}</span>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Barcode Quick Scanning & Search Toolbar */}
      {!isCompleted && canCount && (
        <Card className="border-2 border-primary/20 bg-primary/5 shadow-sm">
          <CardContent className="p-4">
            <form onSubmit={handleBarcodeSubmit} className="flex flex-col sm:flex-row items-center gap-3">
              <div className="relative flex-1 w-full">
                <Barcode className="absolute right-3.5 top-1/2 -translate-y-1/2 h-5 w-5 text-primary animate-pulse" />
                <Input
                  ref={barcodeInputRef}
                  placeholder="امسح الباركود هنا بالماسح الضوئي لإضافة +1 تلقائياً للكمية الفعلية..."
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(normalizeNumerals(e.target.value))}
                  className="pr-11 h-12 text-base font-mono bg-background border-primary/30 focus-visible:ring-primary shadow-sm"
                  autoFocus
                />
              </div>
              <Button
                type="submit"
                disabled={!barcodeInput.trim() || scanMutation.isPending}
                className="h-12 px-6 gap-2 w-full sm:w-auto shrink-0 shadow-sm"
              >
                <Plus className="h-5 w-5" />
                {scanMutation.isPending ? "جاري المسح..." : "مسح الصنف (+1)"}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Filter Tabs & Search Controls */}
      <div className="space-y-3">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3">
          {/* Quick Filter Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: "all", label: "الكل", count: activeSession.totalItemsCount },
              { id: "counted", label: "تم جرده", count: activeSession.countedItemsCount },
              { id: "uncounted", label: "لم يُجرد بعد", count: activeSession.totalItemsCount - activeSession.countedItemsCount },
              { id: "shortage", label: "عجز (نقص)", count: activeSession.shortageItemsCount },
              { id: "surplus", label: "زيادة (فائض)", count: activeSession.surplusItemsCount },
              { id: "matched", label: "مطابق", count: activeSession.matchedItemsCount },
            ].map((tab) => {
              const isActive = statusFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setStatusFilter(tab.id as any)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all border ${
                    isActive
                      ? "bg-primary text-primary-foreground border-primary shadow-sm"
                      : "bg-card text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"
                  }`}
                >
                  {tab.label} <span className="opacity-75">({tab.count})</span>
                </button>
              );
            })}
          </div>

          {/* Bulk Operations Button */}
          {!isCompleted && isAdmin && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setIsBulkDialogOpen(true)}
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                إجراءات جماعية سريعة
              </Button>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="بحث باسم الصنف أو الباركود..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pr-9 h-9 text-sm"
            />
          </div>

          {categories && categories.length > 0 && (
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-9 px-3 rounded-md border bg-background text-xs font-medium min-w-[150px]"
            >
              <option value="all">كافة التصنيفات</option>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Items Table */}
      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead className="text-right w-12">#</TableHead>
                <TableHead className="text-right">اسم المنتج</TableHead>
                <TableHead className="text-right">الباركود</TableHead>
                <TableHead className="text-right">التصنيف</TableHead>
                <TableHead className="text-center">الوحدة</TableHead>
                <TableHead className="text-center font-bold">الرصيد الدفتري</TableHead>
                <TableHead className="text-center font-bold bg-primary/5 min-w-[170px]">
                  الكمية المجرودة الفعلية
                </TableHead>
                <TableHead className="text-center font-bold">الفرق</TableHead>
                {canSeeCosts && <TableHead className="text-right">التكلفة (د.ل)</TableHead>}
                {canSeeCosts && <TableHead className="text-right">قيمة الفرق (د.ل)</TableHead>}
                <TableHead className="text-center">الحالة</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredItems.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={11} className="text-center py-10 text-muted-foreground">
                    لا توجد أصناف مطابقة للبحث أو الفلتر المحدد
                  </TableCell>
                </TableRow>
              ) : (
                filteredItems.map((item, idx) => {
                  const isCounted = item.isCounted === 1 && item.countedStock !== null;
                  const diff = item.difference;
                  const isMatch = isCounted && Math.abs(diff) < 0.0001;
                  const isShortage = isCounted && diff < 0;
                  const isSurplus = isCounted && diff > 0;

                  return (
                    <TableRow
                      key={item.id}
                      className={
                        !isCounted
                          ? "opacity-80"
                          : isShortage
                          ? "bg-red-500/[0.03]"
                          : isSurplus
                          ? "bg-amber-500/[0.03]"
                          : ""
                      }
                    >
                      <TableCell className="text-xs text-muted-foreground font-mono">
                        {idx + 1}
                      </TableCell>
                      <TableCell className="font-semibold text-foreground">
                        {item.productName}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {item.barcode || "-"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {item.category || "-"}
                      </TableCell>
                      <TableCell className="text-center text-xs">
                        {item.unit}
                      </TableCell>
                      <TableCell className="text-center font-semibold bg-muted/30">
                        {item.systemStock}
                      </TableCell>

                      {/* Counted Quantity Editor */}
                      <TableCell className="text-center bg-primary/[0.02]">
                        {isCompleted || !canCount ? (
                          <span className="font-bold text-base">{item.countedStock ?? "-"}</span>
                        ) : (
                          <div className="flex items-center justify-center gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 w-8 p-0 shrink-0 text-muted-foreground hover:text-foreground"
                              onClick={() => {
                                const current = item.countedStock ?? 0;
                                updateItemMutation.mutate({
                                  sessionId: activeSession.id,
                                  itemId: item.id,
                                  countedStock: Math.max(0, current - 1),
                                });
                              }}
                            >
                              -
                            </Button>

                            <StocktakingCountInput
                              countedStock={item.countedStock}
                              onSave={(val) => {
                                updateItemMutation.mutate({
                                  sessionId: activeSession.id,
                                  itemId: item.id,
                                  countedStock: val,
                                });
                              }}
                            />

                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 w-8 p-0 shrink-0 text-muted-foreground hover:text-foreground"
                              onClick={() => {
                                const current = item.countedStock ?? 0;
                                updateItemMutation.mutate({
                                  sessionId: activeSession.id,
                                  itemId: item.id,
                                  countedStock: current + 1,
                                });
                              }}
                            >
                              +
                            </Button>

                            <Button
                              size="sm"
                              variant="ghost"
                              title="مطابقة رصيد النظام"
                              className="h-8 px-1.5 text-[10px] text-muted-foreground hover:text-primary"
                              onClick={() => {
                                updateItemMutation.mutate({
                                  sessionId: activeSession.id,
                                  itemId: item.id,
                                  countedStock: item.systemStock,
                                });
                              }}
                            >
                              =النظام
                            </Button>
                          </div>
                        )}
                      </TableCell>

                      {/* Difference */}
                      <TableCell className="text-center font-bold">
                        {!isCounted ? (
                          <span className="text-muted-foreground text-xs">-</span>
                        ) : isMatch ? (
                          <span className="text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
                            0 (مطابق)
                          </span>
                        ) : isShortage ? (
                          <Badge variant="destructive" className="font-mono text-xs">
                            {diff}
                          </Badge>
                        ) : (
                          <Badge className="bg-amber-500 hover:bg-amber-600 text-white font-mono text-xs">
                            +{diff}
                          </Badge>
                        )}
                      </TableCell>

                      {canSeeCosts && (
                        <>
                          <TableCell className="text-right text-xs">
                            {item.costLyd.toFixed(2)}
                          </TableCell>

                          <TableCell className="text-right font-medium">
                            {!isCounted ? (
                              <span className="text-muted-foreground text-xs">-</span>
                            ) : diff === 0 ? (
                              <span className="text-muted-foreground text-xs">0.00 د.ل</span>
                            ) : isShortage ? (
                              <span className="text-red-600 dark:text-red-400 font-semibold text-xs">
                                {item.varianceCostLyd.toFixed(2)} د.ل
                              </span>
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400 font-semibold text-xs">
                                +{item.varianceCostLyd.toFixed(2)} د.ل
                              </span>
                            )}
                          </TableCell>
                        </>
                      )}

                      {/* Status */}
                      <TableCell className="text-center">
                        {isCounted ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 text-xs font-medium">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            تم
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
                            <Clock className="h-3.5 w-3.5" />
                            بانتظار العد
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Dialog: Bulk Helper Actions */}
      <Dialog open={isBulkDialogOpen} onOpenChange={setIsBulkDialogOpen}>
        <DialogContent className="sm:max-w-[450px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-amber-500" />
              إجراءات جماعية سريعة
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-xs text-muted-foreground">
              اختر إجراءً لتطبيقه على جميع الأصناف في جلسة الجرد دفعة واحدة:
            </p>

            <div className="space-y-2">
              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  bulkActionType === "set_uncounted_zero" ? "border-primary bg-primary/5" : "hover:bg-muted/50"
                }`}
              >
                <input
                  type="radio"
                  name="bulkAction"
                  checked={bulkActionType === "set_uncounted_zero"}
                  onChange={() => setBulkActionType("set_uncounted_zero")}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-semibold">تعيين جميع الأصناف غير المجرودة كـ (صفر)</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    مفيد في نهاية الجرد لاعتبار أي صنف لم يتم العثور عليه منعدماً بالمخزن.
                  </div>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  bulkActionType === "set_uncounted_system" ? "border-primary bg-primary/5" : "hover:bg-muted/50"
                }`}
              >
                <input
                  type="radio"
                  name="bulkAction"
                  checked={bulkActionType === "set_uncounted_system"}
                  onChange={() => setBulkActionType("set_uncounted_system")}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-semibold">تعيين غير المجرود مطابقاً لرصيد النظام</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    تثبيت أرصدة النظام الحالية للأصناف التي لم يتم عدها دون أي تغيير.
                  </div>
                </div>
              </label>

              <label
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  bulkActionType === "reset_all" ? "border-destructive bg-destructive/5" : "hover:bg-muted/50"
                }`}
              >
                <input
                  type="radio"
                  name="bulkAction"
                  checked={bulkActionType === "reset_all"}
                  onChange={() => setBulkActionType("reset_all")}
                  className="mt-1"
                />
                <div>
                  <div className="text-sm font-semibold text-destructive">إعادة تعيين كافة البنود (غير مجرود)</div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    مسح كافة الكميات المدخلة وبدء عد الأصناف من الصفر.
                  </div>
                </div>
              </label>
            </div>
          </div>
          <DialogFooter className="flex gap-2">
            <Button variant="outline" onClick={() => setIsBulkDialogOpen(false)}>
              إلغاء
            </Button>
            <Button
              disabled={bulkUpdateMutation.isPending}
              onClick={() =>
                bulkUpdateMutation.mutate({
                  sessionId: activeSession.id,
                  action: bulkActionType,
                })
              }
            >
              {bulkUpdateMutation.isPending ? "جاري التطبيق..." : "تطبيق الإجراء"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Print Blank Count Sheet Options */}
      <Dialog open={isPrintCountSheetOpen} onOpenChange={setIsPrintCountSheetOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Printer className="h-5 w-5 text-primary" />
              طباعة استمارة الجرد الميداني (A4)
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2 text-sm">
            <p className="text-xs text-muted-foreground">
              طباعة استمارة كشف ورقية جاهزة للتسليم إلى عمال المخزن ولجنة الجرد لملء الكميات يدوياً.
            </p>

            <label className="flex items-center gap-2.5 p-3 rounded-lg border bg-muted/30 cursor-pointer">
              <input
                type="checkbox"
                checked={printHideSystemStock}
                onChange={(e) => setPrintHideSystemStock(e.target.checked)}
                className="rounded"
              />
              <div>
                <span className="font-semibold text-xs">إخفاء رصيد النظام (جرد أعمى - Blind Count)</span>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  يضمن أمان ودقة الجرد بمنع العمال من معرفة الأرصدة الدفترية مسبقاً.
                </p>
              </div>
            </label>
          </div>
          <DialogFooter className="flex gap-2">
            <Button variant="outline" onClick={() => setIsPrintCountSheetOpen(false)}>
              إلغاء
            </Button>
            <Button onClick={handlePrintCountSheet} className="gap-2">
              <Printer className="h-4 w-4" />
              طباعة الاستمارة الآن
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Print Variance Report */}
      <Dialog open={isPrintVarianceReportOpen} onOpenChange={setIsPrintVarianceReportOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              طباعة تقرير نتائج وفروقات الجرد (A4)
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2 text-sm">
            <p className="text-xs text-muted-foreground">
              تقرير رسمي معتمد يوضح المقارنات بين الكميات الدفترية والفعلية وقيم العجز والفائض لاعتماده وتوقيعه من الإدارة.
            </p>
            <div className="p-3 bg-muted/50 border rounded-lg space-y-1 text-xs">
              <div className="flex justify-between">
                <span>الأصناف المجرودة:</span>
                <span className="font-bold">{activeSession.countedItemsCount}</span>
              </div>
              <div className="flex justify-between text-red-600 dark:text-red-400">
                <span>إجمالي العجز:</span>
                <span className="font-bold">{fmtLyd(activeSession.totalShortageLyd)}</span>
              </div>
              <div className="flex justify-between text-amber-600 dark:text-amber-400">
                <span>إجمالي الفائض:</span>
                <span className="font-bold">+{fmtLyd(activeSession.totalSurplusLyd)}</span>
              </div>
              <div className="flex justify-between font-bold border-t pt-1">
                <span>صافي الفروقات:</span>
                <span>{fmtLyd(activeSession.netVarianceLyd)}</span>
              </div>
            </div>
          </div>
          <DialogFooter className="flex gap-2">
            <Button variant="outline" onClick={() => setIsPrintVarianceReportOpen(false)}>
              إلغاء
            </Button>
            <Button onClick={handlePrintVarianceReport} className="gap-2">
              <Printer className="h-4 w-4" />
              طباعة التقرير الآن
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Apply and Finalize Reconciliation */}
      <Dialog open={isApplyDialogOpen} onOpenChange={setIsApplyDialogOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
              <CheckCheck className="h-6 w-6" />
              اعتماد وترحيل فروقات الجرد
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2 text-sm">
            <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-start gap-2.5 text-amber-800 dark:text-amber-300">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed">
                <strong>تنبيه هام:</strong> سيقوم هذا الإجراء بتحديث أرصدة المنتجات في قاعدة البيانات فورياً لتطابق الكميات المجرودة، وسيتم إقفال الجلسة وتوثيق العملية في سجل التدقيق.
              </div>
            </div>

            <div className="p-3 bg-muted/60 border rounded-lg space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">عدد المنتجات التي سيتم ترحيلها:</span>
                <span className="font-bold text-foreground">{activeSession.countedItemsCount} صنف</span>
              </div>
              <div className="flex justify-between text-red-600 dark:text-red-400">
                <span>قيمة العجز المالي (خسائر المخزون):</span>
                <span className="font-bold">{fmtLyd(activeSession.totalShortageLyd)}</span>
              </div>
              <div className="flex justify-between text-amber-600 dark:text-amber-400">
                <span>قيمة الفائض المالي:</span>
                <span className="font-bold">+{fmtLyd(activeSession.totalSurplusLyd)}</span>
              </div>
              <div className="flex justify-between font-bold border-t pt-1 text-sm">
                <span>صافي التسوية المالية:</span>
                <span className={activeSession.netVarianceLyd < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"}>
                  {fmtLyd(activeSession.netVarianceLyd)}
                </span>
              </div>
            </div>
          </div>
          <DialogFooter className="flex gap-2">
            <Button variant="outline" onClick={() => setIsApplyDialogOpen(false)}>
              تراجع
            </Button>
            <Button
              disabled={applyMutation.isPending}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={() => applyMutation.mutate(activeSession.id)}
            >
              {applyMutation.isPending ? "جاري الترحيل..." : "تأكيد واعتماد الترحيل"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
