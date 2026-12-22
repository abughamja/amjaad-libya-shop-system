import React, { useState, useRef, useEffect } from "react";
import { getDesktopIpc } from "@/lib/desktop";
import {
  useListProducts,
  useCreateProduct,
  useDeleteProduct,
  useUpdateProduct,
  useListCategories,
  useCreateCategory,
  useDeleteCategory,
  getListProductsQueryKey,
  getListCategoriesQueryKey,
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
import { useLocation } from "wouter";
import {
  Plus,
  Search,
  Trash2,
  Barcode,
  Printer,
  Tag,
  X,
  Pencil,
  Coins,
  RefreshCw,
  Boxes,
  Layers,
  History,
  PackageOpen,
  Cpu,
  Sliders,
  AlertTriangle,
  Warehouse,
} from "lucide-react";
import { PriceTiersDialog } from "@/components/price-tiers-dialog";
import { StockMovementsDialog } from "@/components/stock-movements-dialog";
import { UnpackDialog } from "@/components/unpack-dialog";
import { MultiPackagingDialog } from "@/components/multi-packaging-dialog";
import { StockScrapDialog } from "@/components/stock-scrap-dialog";
import { WarehouseBadge } from "@/components/warehouse-badge";
import {
  apiFetch,
  getProductStockSplit,
  getWarehouseDisplayName,
  invalidateAllStockQueries,
  isWarehouseActive,
  Warehouse as WarehouseType,
  WAREHOUSES_QUERY_KEY,
} from "@/lib/warehouses";

import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import ReactBarcode from "react-barcode";
import { bluetoothPrinter } from "@/lib/bluetooth-printer";
import { Bluetooth } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  generateBarcodeSvg,
  renderBarcodeLabelMono,
  buildBarcodeRawPayload,
  uint8ArrayToBase64,
} from "@/lib/barcode-svg";
import { EditOnly, useCanSeeCosts } from "@/lib/auth";

function escapeHtml(s: string) {
  return (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function resolveAutoProtocol(protocol: string, printerName: string): "cpcl" | "tspl" | "escpos" {
  const norm = (protocol || "").toLowerCase();
  if (norm === "tspl" || norm === "escpos" || norm === "cpcl") {
    return norm;
  }
  const p = (printerName || "").toLowerCase();
  if (/tsc|gprinter|argox|godex|xprinter|tspl/i.test(p)) return "tspl";
  if (/pos|80|receipt|xp-?80|epson|thermal/i.test(p)) return "escpos";
  return "cpcl";
}

const productSchema = z.object({
  name: z.string().min(1, "اسم المنتج مطلوب"),
  category: z.string().min(1, "التصنيف مطلوب"),
  unit: z.string().min(1, "وحدة القياس مطلوبة"),
  barcode: z.string().optional(),
  warehouseId: z.coerce.number<number>().optional(),
  costLyd: z.coerce.number<number>().min(0).optional(),
  costUsd: z.coerce.number<number>().min(0).optional(),
  sellPriceLyd: z.coerce.number<number>().min(0, "سعر البيع مطلوب"),
  sellPriceUsd: z.coerce.number<number>().min(0).optional(),
  minSellPriceLyd: z.coerce.number<number>().min(0).optional(),
  minSellPriceUsd: z.coerce.number<number>().min(0).optional(),
  stock: z.coerce.number<number>().min(0, "الكمية مطلوبة"),
  minStock: z.coerce.number<number>().min(0).optional(),
});

type BarcodeProduct = { id: number; name: string; barcode: string; sellPriceLyd?: number };

function CategoriesDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: categories, isLoading } = useListCategories();
  const createMutation = useCreateCategory();
  const deleteMutation = useDeleteCategory();

  const handleCreate = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    createMutation.mutate(
      { data: { name: trimmed } },
      {
        onSuccess: () => {
          toast({ title: "تم إضافة التصنيف" });
          setNewName("");
          queryClient.invalidateQueries({
            queryKey: getListCategoriesQueryKey(),
          });
        },
        onError: () =>
          toast({
            variant: "destructive",
            title: "خطأ",
            description: "تعذر إضافة التصنيف",
          }),
      },
    );
  };

  // Reset confirm state when dialog closes
  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setConfirmId(null);
      onClose();
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[400px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Tag className="h-5 w-5 text-primary" />
            إدارة التصنيفات
          </DialogTitle>
        </DialogHeader>

        <div className="flex gap-2">
          <Input
            placeholder="اسم التصنيف الجديد"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreate()}
          />
          <Button
            onClick={handleCreate}
            disabled={createMutation.isPending || !newName.trim()}
            className="gap-1 shrink-0"
          >
            <Plus className="h-4 w-4" />
            إضافة
          </Button>
        </div>

        <div className="border rounded-lg overflow-hidden max-h-72 overflow-y-auto">
          {isLoading ? (
            <div className="py-6 text-center text-muted-foreground text-sm">
              جاري التحميل...
            </div>
          ) : !categories?.length ? (
            <div className="py-6 text-center text-muted-foreground text-sm">
              لا توجد تصنيفات
            </div>
          ) : (
            <ul className="divide-y">
              {(Array.isArray(categories) ? categories : []).map((cat) => (
                <li
                  key={cat.id}
                  className="flex items-center justify-between px-4 py-2.5 hover:bg-muted/50"
                >
                  <span className="text-sm font-medium">{cat.name}</span>
                  {confirmId === cat.id ? (
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        className="h-7 text-xs px-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          deleteMutation.mutate(
                            { id: cat.id },
                            {
                              onSuccess: () => {
                                toast({ title: "تم الحذف بنجاح" });
                                setConfirmId(null);
                                queryClient.invalidateQueries({
                                  queryKey: getListCategoriesQueryKey(),
                                });
                              },
                              onError: (err) => {
                                console.error(err);
                                toast({
                                  variant: "destructive",
                                  title: "خطأ",
                                  description: "تعذر الحذف",
                                });
                              },
                            },
                          );
                        }}
                        disabled={deleteMutation.isPending}
                      >
                        تأكيد
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs px-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          setConfirmId(null);
                        }}
                      >
                        إلغاء
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive hover:bg-destructive/10"
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        setConfirmId(cat.id);
                      }}
                      disabled={deleteMutation.isPending}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function Inventory() {
  const canSeeCosts = useCanSeeCosts();
  const [, setLocation] = useLocation();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [isCatOpen, setIsCatOpen] = useState(false);
  const [barcodeProduct, setBarcodeProduct] = useState<BarcodeProduct | null>(
    null,
  );
  const [barcodeQuantity, setBarcodeQuantity] = useState(1);
  const [barcodeLabelSize, setBarcodeLabelSize] = useState<"40x30" | "38x25" | "50x25" | "50x30">("40x30");
  const [barcodeProtocol, setBarcodeProtocol] = useState<"cpcl" | "tspl" | "escpos" | "gdi" | "auto">(() => {
    return (localStorage.getItem("barcode_protocol") as any) || "cpcl";
  });
  const [barcodeSymbology, setBarcodeSymbology] = useState<"auto" | "ean13" | "code128c" | "code128">(() => {
    return (localStorage.getItem("barcode_symbology") as any) || "auto";
  });
  const [barcodeModuleWidth, setBarcodeModuleWidth] = useState<number>(() => {
    const saved = localStorage.getItem("barcode_module_width");
    return saved ? Number(saved) : 2;
  });
  const [barcodeBwr, setBarcodeBwr] = useState<boolean>(() => {
    return localStorage.getItem("barcode_bwr") !== "false";
  });
  const [barcodeThermalHeat, setBarcodeThermalHeat] = useState<"low" | "normal" | "high">(() => {
    return (localStorage.getItem("barcode_thermal_heat") as any) || "normal";
  });
  const [barcodePrintMode, setBarcodePrintMode] = useState<"firmware" | "graphics">(() => {
    return (localStorage.getItem("barcode_print_mode") as any) || "graphics";
  });
  const [barcodePaperAlignment, setBarcodePaperAlignment] = useState<"center" | "left" | "right">(() => {
    return (localStorage.getItem("barcode_paper_align") as any) || "center";
  });
  const [barcodeOffsetMm, setBarcodeOffsetMm] = useState<number>(() => {
    return Number(localStorage.getItem("barcode_offset_mm") || 0);
  });

  // Migrate stale localStorage barcode configuration to optimal v4 defaults
  useEffect(() => {
    if (typeof window !== "undefined") {
      if (localStorage.getItem("barcode_schema_ver") !== "v4") {
        localStorage.setItem("barcode_print_mode", "graphics");
        localStorage.setItem("barcode_module_width", "2");
        localStorage.setItem("barcode_bwr", "true");
        localStorage.setItem("barcode_symbology", "auto");
        localStorage.setItem("barcode_thermal_heat", "normal");
        localStorage.setItem("barcode_paper_align", "center");
        localStorage.setItem("barcode_offset_mm", "0");
        localStorage.setItem("barcode_schema_ver", "v4");

        setBarcodePrintMode("graphics");
        setBarcodeModuleWidth(2);
        setBarcodeBwr(true);
        setBarcodeSymbology("auto");
        setBarcodeThermalHeat("normal");
        setBarcodePaperAlignment("center");
        setBarcodeOffsetMm(0);
      }
    }
  }, []);
  const [includeBarcodePrice, setIncludeBarcodePrice] = useState(true);
  const [includeBarcodeStore, setIncludeBarcodeStore] = useState(true);
  const [isPrintingBarcode, setIsPrintingBarcode] = useState(false);
  const [selectedBarcodePrinter, setSelectedBarcodePrinter] = useState<string>("");
  const [availablePrinters, setAvailablePrinters] = useState<any[]>([]);
  const [isLoadingPrinters, setIsLoadingPrinters] = useState(false);
  const [confirmProductId, setConfirmProductId] = useState<number | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const barcodeRef = useRef<HTMLDivElement>(null);

  const { data: products, isLoading } = useListProducts(
    { search: search || undefined },
    {
      query: {
        queryKey: getListProductsQueryKey({ search: search || undefined }),
      },
    },
  );
  const { data: categories } = useListCategories();
  const createMutation = useCreateProduct();
  const deleteMutation = useDeleteProduct();
  const updateMutation = useUpdateProduct();
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
  });
  const { data: warehouses = [] } = useQuery<WarehouseType[]>({
    queryKey: WAREHOUSES_QUERY_KEY,
    queryFn: () => apiFetch<WarehouseType[]>("/api/warehouses"),
  });
  const activeWarehouses = warehouses.filter((w) => isWarehouseActive(w));
  const usdRate = Number(companySettings?.usd_exchange_rate || 7.0);
  const [tiersProduct, setTiersProduct] = useState<any | null>(null);
  const [movementsProductId, setMovementsProductId] = useState<number | null>(null);
  const [unpackProduct, setUnpackProduct] = useState<any | null>(null);
  const [packagingProduct, setPackagingProduct] = useState<any | null>(null);
  const [scrapProduct, setScrapProduct] = useState<any | null>(null);

  React.useEffect(() => {
    if (barcodeProduct) {
      const saved = localStorage.getItem("barcode_printer") || companySettings?.barcode_printer || "";
      setSelectedBarcodePrinter(saved);

      const fetchPrinters = async () => {
        setIsLoadingPrinters(true);
        let list: any[] = [];
        if (getDesktopIpc()) {
          try {
            const ipcRenderer = getDesktopIpc()!;
            const res = await ipcRenderer.invoke("get-printers");
            if (res && res.success && Array.isArray(res.printers)) {
              list = res.printers;
            }
          } catch (e) { }
        }
        if (list.length === 0) {
          try {
            const res = await apiFetch<{ printers: any[] }>("/api/hardware/printers");
            if (res && Array.isArray(res.printers)) {
              list = res.printers;
            }
          } catch (e) { }
        }
        setAvailablePrinters(list);

        if (!saved && list.length > 0) {
          const candidate =
            list.find((p) => /pt-?260/i.test(p.name)) ||
            list.find((p) => p.isBarcodeCandidate && p.connected) ||
            list.find((p) => p.isBarcodeCandidate) ||
            list.find((p) => /tsc|barcode|label/i.test(p.name)) ||
            list.find((p) => p.isReceiptCandidate && p.connected) ||
            list.find((p) => p.isReceiptCandidate) ||
            list[0];
          if (candidate) {
            setSelectedBarcodePrinter(candidate.name);
            localStorage.setItem("barcode_printer", candidate.name);
            if (/pt-?260/i.test(candidate.name)) {
              setBarcodeProtocol("cpcl");
              localStorage.setItem("barcode_protocol", "cpcl");
            }
          }
        } else if (saved && /pt-?260/i.test(saved)) {
          setBarcodeProtocol("cpcl");
          localStorage.setItem("barcode_protocol", "cpcl");
        }
        setIsLoadingPrinters(false);
      };
      fetchPrinters();
    }
  }, [barcodeProduct, companySettings?.barcode_printer]);

  const form = useForm<z.infer<typeof productSchema>>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      name: "",
      category: "",
      unit: "قطعة",
      barcode: "",
      warehouseId: 1,
      costLyd: 0,
      costUsd: 0,
      sellPriceLyd: 0,
      sellPriceUsd: 0,
      minSellPriceLyd: 0,
      minSellPriceUsd: 0,
      stock: 0,
      minStock: 5,
    },
  });

  const editForm = useForm<z.infer<typeof productSchema>>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      name: "",
      category: "",
      unit: "قطعة",
      barcode: "",
      costLyd: 0,
      costUsd: 0,
      sellPriceLyd: 0,
      sellPriceUsd: 0,
      minSellPriceLyd: 0,
      minSellPriceUsd: 0,
      stock: 0,
      minStock: 5,
    },
  });

  const handleEditOpen = (p: Product) => {
    setEditingProduct(p);
    editForm.reset({
      name: p.name,
      category: p.category,
      unit: (p as any).unit || "قطعة",
      barcode: p.barcode ?? "",
      costLyd: Number(p.costLyd || 0),
      costUsd: Number((p as any).costUsd || 0),
      sellPriceLyd: Number(p.sellPriceLyd),
      sellPriceUsd: Number((p as any).sellPriceUsd || 0),
      minSellPriceLyd: Number((p as any).minSellPriceLyd || 0),
      minSellPriceUsd: Number((p as any).minSellPriceUsd || 0),
      stock: Number(p.stock),
      minStock: (p as any).minStock ?? 5,
    });
  };

  const onEditSubmit = (data: z.infer<typeof productSchema>) => {
    if (!editingProduct) return;
    updateMutation.mutate(
      {
        id: editingProduct.id,
        data: {
          name: data.name,
          category: data.category,
          unit: data.unit,
          barcode: data.barcode,
          costLyd: data.costLyd ?? 0,
          costUsd: data.costUsd ?? 0,
          costCurrency: (data.costUsd ?? 0) > 0 ? "USD" : "LYD",
          sellPriceLyd: data.sellPriceLyd,
          minSellPriceLyd: data.minSellPriceLyd ?? 0,
          sellPriceUsd: data.sellPriceUsd ?? 0,
          minSellPriceUsd: data.minSellPriceUsd ?? 0,
          stock: data.stock,
          minStock: data.minStock ?? 5,
        } as any,
      },
      {
        onSuccess: () => {
          toast({ title: "تم تعديل المنتج بنجاح" });
          setEditingProduct(null);
          invalidateAllStockQueries(queryClient);
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error || "تعذر تعديل المنتج",
          });
        },
      },
    );
  };

  const onSubmit = (data: z.infer<typeof productSchema>) => {
    createMutation.mutate(
      {
        data: {
          name: data.name,
          category: data.category,
          unit: data.unit,
          barcode: data.barcode,
          costLyd: data.costLyd ?? 0,
          costUsd: data.costUsd ?? 0,
          costCurrency: (data.costUsd ?? 0) > 0 ? "USD" : "LYD",
          sellPriceLyd: data.sellPriceLyd,
          minSellPriceLyd: data.minSellPriceLyd ?? 0,
          sellPriceUsd: data.sellPriceUsd ?? 0,
          minSellPriceUsd: data.minSellPriceUsd ?? 0,
          stock: data.stock,
          minStock: data.minStock ?? 5,
          warehouseId: data.warehouseId ?? 1,
        } as any,
      },
      {
        onSuccess: () => {
          toast({ title: "تم إضافة المنتج بنجاح" });
          setIsAddOpen(false);
          form.reset();
          invalidateAllStockQueries(queryClient);
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error || "تعذر إضافة المنتج",
          });
        },
      },
    );
  };

  const handleDelete = (id: number) => {
    deleteMutation.mutate(
      { id },
      {
        onSuccess: () => {
          toast({ title: "تم حذف المنتج بنجاح" });
          setConfirmProductId(null);
          invalidateAllStockQueries(queryClient);
        },
        onError: (err: any) => {
          console.error("Delete product error:", err);
          toast({
            variant: "destructive",
            title: "فشل الحذف",
            description:
              err?.data?.error ||
              err?.message ||
              "تعذر حذف المنتج. قد يكون مرتبطاً ببيانات أخرى.",
          });
        },
      },
    );
  };

  const handleBluetoothPrint = async (printQty?: number) => {
    if (!barcodeProduct) return;
    const qty = printQty !== undefined ? printQty : Math.max(1, barcodeQuantity);
    try {
      if (!bluetoothPrinter.isConnected()) {
        await bluetoothPrinter.connect();
      }
      const storeName = companySettings?.name || "";
      const priceText = Number(barcodeProduct.sellPriceLyd || 0).toFixed(2);
      const dimsMap: Record<string, { width: number; height: number }> = {
        "40x30": { width: 40, height: 30 },
        "38x25": { width: 38, height: 25 },
        "50x25": { width: 50, height: 25 },
        "50x30": { width: 50, height: 30 },
      };
      const dims = dimsMap[barcodeLabelSize] || { width: 40, height: 30 };

      const monoResult = renderBarcodeLabelMono({
        widthMm: dims.width,
        heightMm: dims.height,
        storeName: includeBarcodeStore ? storeName : undefined,
        productName: barcodeProduct.name,
        barcode: barcodeProduct.barcode,
        priceText: includeBarcodePrice ? `السعر: ${priceText} د.ل` : undefined,
        symbology: barcodeSymbology,
        moduleWidth: barcodeModuleWidth,
        bwr: barcodeModuleWidth >= 2 && barcodeBwr ? 1 : 0,
      });

      const effProtocol = resolveAutoProtocol(barcodeProtocol, "bluetooth");
      const rawPayload = buildBarcodeRawPayload({
        protocol: effProtocol,
        labelWidthMm: dims.width,
        labelHeightMm: dims.height,
        copies: qty,
        thermalHeat: barcodeThermalHeat,
        printMode: barcodePrintMode,
        paperAlignment: barcodePaperAlignment,
        offsetMm: barcodeOffsetMm,
        monoBytes: monoResult.monoBytes,
        wDots: monoResult.wDots,
        hDots: monoResult.hDots,
        cleanBarcode: barcodeProduct.barcode,
        productName: barcodeProduct.name,
        priceText: includeBarcodePrice ? `السعر: ${priceText} د.ل` : undefined,
        storeName: includeBarcodeStore ? storeName : undefined,
        moduleWidth: barcodeModuleWidth,
      });

      await bluetoothPrinter.printRawBytes(rawPayload);
      toast({ title: `تم إرسال ${qty} ملصق للطابعة عبر البلوتوث بنجاح` });
      if (printQty === undefined) setBarcodeProduct(null);
    } catch (error: any) {
      toast({
        variant: "destructive",
        title: "خطأ في الطباعة",
        description: error.message || "تعذر الاتصال بالطابعة",
      });
    }
  };

  const handlePrintBarcode = async (mode: "label" | "a4" = "label", printQty?: number) => {
    if (!barcodeProduct) return;
    setIsPrintingBarcode(true);
    try {
      const barcodePrinter =
        selectedBarcodePrinter ||
        localStorage.getItem("barcode_printer") ||
        companySettings?.barcode_printer ||
        "";
      const qty = printQty !== undefined ? printQty : Math.max(1, barcodeQuantity);

      if (
        mode === "label" &&
        (barcodePrinter === "BLE_BLUETOOTH" ||
          barcodePrinter.includes("بلوتوث") ||
          barcodePrinter.includes("BLE"))
      ) {
        await handleBluetoothPrint(qty);
        return;
      }

      const storeName = companySettings?.name || "";
      const priceText = Number(barcodeProduct.sellPriceLyd || 0).toFixed(2);

      const dimsMap: Record<string, { width: number; height: number }> = {
        "40x30": { width: 40, height: 30 },
        "38x25": { width: 38, height: 25 },
        "50x25": { width: 50, height: 25 },
        "50x30": { width: 50, height: 30 },
      };
      const dims = dimsMap[barcodeLabelSize] || { width: 40, height: 30 };

      if (mode === "label") {
        // 1. Direct hardware raster/firmware payload (CPCL, TSPL, ESC/POS)
        if (barcodeProtocol !== "gdi") {
          const effProtocol = resolveAutoProtocol(barcodeProtocol, barcodePrinter);
          const monoResult = renderBarcodeLabelMono({
            widthMm: dims.width,
            heightMm: dims.height,
            storeName: includeBarcodeStore ? storeName : undefined,
            productName: barcodeProduct.name,
            barcode: barcodeProduct.barcode,
            priceText: includeBarcodePrice ? `السعر: ${priceText} د.ل` : undefined,
            symbology: barcodeSymbology,
            moduleWidth: barcodeModuleWidth,
            bwr: barcodeModuleWidth >= 2 && barcodeBwr ? 1 : 0,
          });

          const rawPayload = buildBarcodeRawPayload({
            protocol: effProtocol,
            labelWidthMm: dims.width,
            labelHeightMm: dims.height,
            copies: qty,
            thermalHeat: barcodeThermalHeat,
            printMode: barcodePrintMode,
            paperAlignment: barcodePaperAlignment,
            offsetMm: barcodeOffsetMm,
            monoBytes: monoResult.monoBytes,
            wDots: monoResult.wDots,
            hDots: monoResult.hDots,
            cleanBarcode: barcodeProduct.barcode,
            productName: barcodeProduct.name,
            priceText: includeBarcodePrice ? `السعر: ${priceText} د.ل` : undefined,
            storeName: includeBarcodeStore ? storeName : undefined,
            moduleWidth: barcodeModuleWidth,
          });

          const base64Data = uint8ArrayToBase64(rawPayload);

          // In Electron: send directly via hardened print-raw IPC
          if (getDesktopIpc()) {
            try {
              const ipcRenderer = getDesktopIpc()!;
              const res = await ipcRenderer.invoke("print-raw", {
                printerName: barcodePrinter,
                base64Data,
                docName: `Barcode Label - ${barcodeProduct.barcode}`,
                isBarcode: true,
              });
              if (res && res.success) {
                toast({
                  title: `تمت طباعة ${qty} ملصق باركود بنجاح (203 DPI)`,
                  description: `الطابعة: ${res.deviceName || barcodePrinter || "طابعة الملصقات"}`,
                });
                if (printQty === undefined) setBarcodeProduct(null);
                return;
              }
            } catch (e) {
              console.warn("Electron print-raw failed, falling back to backend print-raw...", e);
            }
          }

          // In Browser mode: send via backend hardware spooler (unconditional for auto PT-260 matching)
          try {
            const rawRes: any = await apiFetch("/api/hardware/print-raw", {
              method: "POST",
              body: JSON.stringify({
                printerName: barcodePrinter,
                base64Data,
                docName: `Barcode Label - ${barcodeProduct.barcode}`,
                isBarcode: true,
              }),
            });

            if (rawRes?.success) {
              const matchedDev = rawRes.printer || rawRes.deviceName || barcodePrinter || "طابعة الملصقات";
              toast({
                title: `تمت طباعة ${qty} ملصق عبر خادم الطباعة المباشر`,
                description: `الطابعة: ${matchedDev} (${effProtocol.toUpperCase()})`,
              });
              if (printQty === undefined) setBarcodeProduct(null);
              return;
            }
          } catch (e) {
            console.warn("Backend print-raw failed, falling back to popup window", e);
          }
        }

        // GDI / Offscreen HTML fallback
        const svgBarcode = generateBarcodeSvg(barcodeProduct.barcode, {
          symbology: barcodeSymbology,
          moduleWidth: barcodeModuleWidth,
          bwr: barcodeModuleWidth >= 2 && barcodeBwr ? 1 : 0,
          height: 42,
          showText: true,
          unit: "px",
        });

        const labelsHtml = Array.from({ length: qty })
          .map(
            () => `
          <div class="label-page">
            ${includeBarcodeStore && storeName ? `<div class="store-name">${escapeHtml(storeName)}</div>` : ""}
            <div class="product-name">${escapeHtml(barcodeProduct.name)}</div>
            <div class="barcode-svg">${svgBarcode}</div>
            ${includeBarcodePrice ? `<div class="price-tag">السعر: ${priceText} د.ل</div>` : ""}
          </div>
        `
          )
          .join("");

        const htmlContent = `<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"/><title>ملصق باركود</title>
          <style>
            @page { size: ${dims.width}mm ${dims.height}mm; margin: 0; }
            * { box-sizing: border-box; margin: 0; padding: 0; }
            html, body {
              width: 100%; height: 100%; margin: 0; padding: 0; background: #fff;
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Cairo", Arial, sans-serif;
              -webkit-print-color-adjust: exact; print-color-adjust: exact;
            }
            .label-page {
              width: 100%; height: 100%;
              display: flex; flex-direction: column; justify-content: space-evenly; align-items: center;
              text-align: center; padding: 1.5mm 2mm; overflow: hidden; background: #fff;
            }
            .store-name {
              font-size: 8px; font-weight: 700; color: #000; max-width: 96%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
            }
            .product-name {
              font-size: 10px; font-weight: 800; color: #000; max-width: 96%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.15;
            }
            .barcode-svg {
              width: 100%; display: flex; justify-content: center; align-items: center; margin: 0.5mm auto; overflow: hidden; background: #fff; padding: 0 1mm;
            }
            .barcode-svg svg {
              display: block !important;
              margin: 0 auto !important;
              width: auto !important;
              height: auto !important;
              max-width: 90% !important;
              max-height: 14mm !important;
              shape-rendering: crispEdges;
            }
            .price-tag {
              font-size: 11px; font-weight: 900; color: #000; direction: rtl;
            }
            @media print {
              body { margin: 0 !important; padding: 0 !important; }
              .label-page { page-break-after: always !important; page-break-inside: avoid !important; }
            }
          </style></head>
          <body>${labelsHtml}</body></html>`;

        if (getDesktopIpc()) {
          try {
            const ipcRenderer = getDesktopIpc()!;
            const res = await ipcRenderer.invoke("print-silent", {
              printerName: barcodePrinter,
              htmlContent,
              format: "barcode",
              protocol: barcodeProtocol,
              symbology: barcodeSymbology,
              barcodeType: barcodeSymbology,
              moduleWidth: barcodeModuleWidth,
              bwr: barcodeModuleWidth >= 2 && barcodeBwr ? 1 : 0,
              thermalHeat: barcodeThermalHeat,
              tone: barcodeThermalHeat === "low" ? -5 : barcodeThermalHeat === "high" ? 18 : 8,
              density: barcodeThermalHeat === "low" ? 6 : barcodeThermalHeat === "high" ? 12 : 9,
              speed: 2,
              paperAlignment: barcodePaperAlignment,
              offsetMm: barcodeOffsetMm,
              printMode: barcodePrintMode,
              mode: barcodePrintMode,
              barcode: barcodeProduct.barcode,
              productName: barcodeProduct.name,
              priceText: includeBarcodePrice ? `السعر: ${priceText} د.ل` : "",
              storeName: includeBarcodeStore ? storeName : "",
              labelWidth: dims.width,
              labelHeight: dims.height,
              copies: qty,
            });
            if (res && res.success) {
              const driverNote =
                res.native === "cpcl"
                  ? " (CPCL ملصقات)"
                  : res.native === "tspl"
                  ? " (TSPL مباشر)"
                  : res.native === "escpos"
                  ? " (80 مم حراري)"
                  : "";
              toast({
                title: `تمت طباعة ${qty} ملصق باركود بنجاح`,
                description: `الطابعة: ${res.deviceName || barcodePrinter || "طابعة الباركود"}${driverNote}`,
              });
              if (printQty === undefined) setBarcodeProduct(null);
              return;
            }
          } catch (e) {
            console.warn("Electron barcode print failed, falling back to window.print()", e);
          }
        }

        const printWindow = window.open("", "_blank", `width=${dims.width * 10},height=${dims.height * 10}`);
        if (!printWindow) return;
        printWindow.document.write(htmlContent + `<script>window.onload=()=>{window.print();window.close();}</script>`);
        printWindow.document.close();
        if (printQty === undefined) setBarcodeProduct(null);
      } else {
        // A4 Grid Mode
        const svgBarcode = generateBarcodeSvg(barcodeProduct.barcode, {
          symbology: barcodeSymbology,
          moduleWidth: 2,
          bwr: 0,
          height: 42,
          showText: true,
          unit: "mm",
        });
        const labelsHtml = Array.from({ length: qty })
          .map(
            () => `
          <div class="a4-label">
            ${includeBarcodeStore && storeName ? `<div class="store-name">${escapeHtml(storeName)}</div>` : ""}
            <div class="product-name">${escapeHtml(barcodeProduct.name)}</div>
            <div class="barcode-svg">${svgBarcode}</div>
            ${includeBarcodePrice ? `<div class="price-tag">${priceText} د.ل</div>` : ""}
          </div>
        `
          )
          .join("");

        const htmlContent = `<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"/><title>طباعة ورقة A4 ملصقات</title>
        <style>
          @page { size: A4 portrait; margin: 10mm; }
          * { box-sizing: border-box; }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Cairo", Arial, sans-serif; margin: 0; padding: 10px; background: #fff; }
          .grid { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-start; }
          .a4-label { width: 48mm; height: 32mm; border: 1px dashed #bbb; border-radius: 4px; padding: 3px; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; overflow: hidden; page-break-inside: avoid; }
          .store-name { font-size: 8px; color: #555; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 95%; }
          .product-name { font-size: 10px; font-weight: bold; color: #000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 95%; margin: 1px 0; }
          .barcode-svg { width: 92%; }
          .barcode-svg svg { width: 100% !important; max-height: 12mm !important; }
          .price-tag { font-size: 10px; font-weight: bold; color: #000; margin-top: 2px; }
        </style></head>
        <body><div class="grid">${labelsHtml}</div></body></html>`;

        const printWindow = window.open("", "_blank", "width=800,height=900");
        if (!printWindow) return;
        printWindow.document.write(htmlContent + `<script>window.onload=()=>{window.print();window.close();}</script>`);
        printWindow.document.close();
        if (printQty === undefined) setBarcodeProduct(null);
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في طباعة الباركود",
        description: err.message || "تعذر إرسال أمر الطباعة",
      });
    } finally {
      setIsPrintingBarcode(false);
    }
  };

    const filteredProducts =
      categoryFilter === "all"
        ? products
        : products?.filter((p) => p.category === categoryFilter);

    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-extrabold text-foreground tracking-tight">المخزون والمنتجات</h1>
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums bg-secondary text-secondary-foreground border border-border">
                {(Array.isArray(filteredProducts) ? filteredProducts : []).length.toLocaleString("en-US")} صنف
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              إدارة الأصناف، الأسعار المزدوجة، مستويات التعبئة وطباعة ملصقات الباركود.
            </p>
          </div>
          <div className="flex w-full sm:w-auto items-center gap-2 flex-wrap">
            <div className="relative flex-1 sm:w-64">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="بحث باسم المنتج أو الباركود..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pr-9 h-9 bg-card border-border rounded-xl"
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 shrink-0 h-9 rounded-xl border-border hover:border-primary/40 hover:bg-primary/5"
              onClick={() => setLocation("/warehouses")}
            >
              <Warehouse className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              المخازن والتحويلات
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 shrink-0 h-9 rounded-xl border-border hover:border-primary/40 hover:bg-primary/5"
              onClick={() => setLocation("/stocktaking")}
            >
              <Boxes className="h-4 w-4 text-primary" />
              جرد المخزون
            </Button>
            <EditOnly section="inventory">
              <Button
                variant="outline"
                size="sm"
                className="gap-2 shrink-0 h-9 rounded-xl"
                onClick={() => setIsCatOpen(true)}
              >
                <Tag className="h-4 w-4" />
                التصنيفات
              </Button>
            </EditOnly>
            <EditOnly section="inventory">
              <Button
                size="sm"
                className="gap-2 shrink-0 h-9 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs"
                onClick={() => setIsAddOpen(true)}
              >
                <Plus className="h-4 w-4" />
                منتج جديد
              </Button>
            </EditOnly>
          </div>
        </div>

        {/* Category filter pills */}
        {categories && categories.length > 0 && (
          <div className="flex flex-wrap gap-1.5 bg-card/60 p-1.5 rounded-xl border border-border w-fit max-w-full">
            <button
              onClick={() => setCategoryFilter("all")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                categoryFilter === "all"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              الكل
            </button>
            {Array.isArray(categories) &&
              categories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setCategoryFilter(cat.name)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    categoryFilter === cat.name
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {cat.name}
                </button>
              ))}
          </div>
        )}

        <div className="bg-card rounded-2xl border border-border shadow-xs overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40 border-b border-border">
                <TableHead className="text-right font-bold text-xs text-muted-foreground">الباركود</TableHead>
                <TableHead className="text-right font-bold text-xs text-muted-foreground">اسم المنتج</TableHead>
                <TableHead className="text-right font-bold text-xs text-muted-foreground">التصنيف</TableHead>
                <TableHead className="text-right font-bold text-xs text-muted-foreground">الوحدة</TableHead>
                {canSeeCosts && <TableHead className="text-right font-bold text-xs text-muted-foreground">التكلفة</TableHead>}
                <TableHead className="text-right font-bold text-xs text-muted-foreground">سعر البيع</TableHead>
                <TableHead className="text-right font-bold text-xs text-muted-foreground">الحد الأدنى</TableHead>
                <TableHead className="text-right font-bold text-xs text-muted-foreground">حالة المخزون</TableHead>
                <TableHead className="w-[100px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="text-center py-10 text-muted-foreground"
                  >
                    جاري التحميل...
                  </TableCell>
                </TableRow>
              ) : !filteredProducts?.length ? (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="text-center py-10 text-muted-foreground"
                  >
                    لا توجد منتجات
                  </TableCell>
                </TableRow>
              ) : (
                (Array.isArray(filteredProducts) ? filteredProducts : []).map(
                  (product) => {
                    const { shopStock, externalStock, totalStock, hasWarehouseData, entries } =
                      getProductStockSplit(product);
                    const curStk = totalStock;
                    const minStk = Math.max(0, Number((product as any).minStock || 0));
                    const isLowStock = curStk <= minStk;
                    const isWarningStock = !isLowStock && minStk > 0 && curStk <= minStk * 1.5;
                    const stockPct =
                      minStk > 0
                        ? Math.min(100, Math.round((curStk / (minStk * 2.5)) * 100))
                        : curStk > 0
                          ? 100
                          : 0;

                    return (
                    <TableRow key={product.id} className="hover:bg-muted/35 transition-colors border-b border-border/60">
                      <TableCell className="tabular-nums text-xs text-muted-foreground font-medium" dir="ltr">
                        {product.barcode || "—"}
                      </TableCell>
                      <TableCell className="font-bold text-foreground">
                        {product.name}
                      </TableCell>
                      <TableCell>
                        <span className="text-xs font-medium bg-secondary text-secondary-foreground px-2.5 py-0.5 rounded-full">
                          {product.category}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span
                          className={`text-xs font-medium px-2.5 py-0.5 rounded-full ${(product as any).unit === "كيلو جرام" ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : (product as any).unit === "متر" ? "bg-purple-500/10 text-purple-700 dark:text-purple-300" : (product as any).unit === "علبة" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-blue-500/10 text-blue-700 dark:text-blue-300"}`}
                        >
                          {(product as any).unit ?? "قطعة"}
                        </span>
                      </TableCell>
                      {canSeeCosts && (
                        <TableCell className="tabular-nums">
                          <div className="font-semibold text-foreground">
                            {Number(product.costLyd).toLocaleString("en-US")}{" "}
                            <span className="text-xs text-muted-foreground font-normal">د.ل</span>
                          </div>
                          {Number((product as any).costUsd || 0) > 0 && (
                            <div className="text-xs text-muted-foreground tabular-nums">
                              ${Number((product as any).costUsd).toFixed(2)}
                            </div>
                          )}
                        </TableCell>
                      )}
                      <TableCell className="tabular-nums">
                        <div className="font-bold text-foreground">
                          {Number(product.sellPriceLyd).toLocaleString("en-US")}{" "}
                          <span className="text-xs text-muted-foreground font-normal">د.ل</span>
                        </div>
                        {Number((product as any).sellPriceUsd || 0) > 0 && (
                          <div className="text-xs text-emerald-600 dark:text-emerald-400 tabular-nums font-bold">
                            ${Number((product as any).sellPriceUsd).toFixed(2)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {Number((product as any).minSellPriceLyd || 0) > 0 ? (
                          <div>
                            <span className="text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-500/10 px-2.5 py-0.5 rounded-full border border-amber-500/20">
                              {Number((product as any).minSellPriceLyd).toLocaleString("en-US")} د.ل
                            </span>
                            {Number((product as any).minSellPriceUsd || 0) > 0 && (
                              <div className="text-xs text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                                ${Number((product as any).minSellPriceUsd).toFixed(2)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1 min-w-[96px]">
                          <div className="flex items-center gap-1.5 tabular-nums">
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                                isLowStock
                                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                  : isWarningStock
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              }`}
                            >
                              {curStk.toLocaleString("en-US")}{" "}
                              {(product as any).unit === "كيلو جرام" ? "كغ" : (product as any).unit === "متر" ? "م" : ""}
                            </span>
                            {(product as any).minStock !== undefined && (
                              <span className="text-xs text-muted-foreground">
                                / {(product as any).minStock}
                              </span>
                            )}
                          </div>
                          <div className="w-20 h-1.5 rounded-full bg-muted overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                isLowStock
                                  ? "bg-rose-500"
                                  : isWarningStock
                                    ? "bg-amber-500"
                                    : "bg-emerald-500"
                              }`}
                              style={{ width: `${stockPct}%` }}
                            />
                          </div>
                          {(hasWarehouseData || warehouses.length > 1 || externalStock > 0) && (
                            <div className="flex items-center gap-1 flex-wrap mt-0.5">
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums border ${
                                  shopStock <= 0 && externalStock > 0
                                    ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30"
                                    : shopStock <= 0
                                      ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30"
                                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                                }`}
                                title="رصيد المحل الرئيسي"
                              >
                                المحل: {shopStock.toLocaleString("en-US")}
                              </span>
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums border ${
                                  externalStock > 0
                                    ? "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30"
                                    : "bg-muted text-muted-foreground border-border"
                                }`}
                                title={
                                  entries
                                    .filter((e) => e.warehouseId !== 1)
                                    .map((e) => `${e.warehouseName}: ${e.stock}`)
                                    .join(" • ") || "المخزن الخارجي"
                                }
                              >
                                خارجي: {externalStock.toLocaleString("en-US")}
                              </span>
                            </div>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          {confirmProductId === product.id ? (
                            <div className="flex items-center gap-1">
                              <Button
                                variant="destructive"
                                size="sm"
                                className="h-8 text-xs px-2"
                                onClick={() => handleDelete(product.id)}
                                disabled={deleteMutation.isPending}
                              >
                                تأكيد
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 text-xs px-2"
                                onClick={() => setConfirmProductId(null)}
                              >
                                إلغاء
                              </Button>
                            </div>
                          ) : (
                            <>
                              {product.barcode && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-muted-foreground hover:text-primary hover:bg-primary/10"
                                  title="عرض الباركود"
                                  onClick={() =>
                                    setBarcodeProduct({
                                      id: product.id,
                                      name: product.name,
                                      barcode: product.barcode!,
                                      sellPriceLyd: Number(product.sellPriceLyd || 0),
                                    })
                                  }
                                >
                                  <Barcode className="h-4 w-4" />
                                </Button>
                              )}
                              <EditOnly section="inventory">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-500/10"
                                  title="أسعار الكميات"
                                  onClick={() => setTiersProduct(product)}
                                >
                                  <Layers className="h-4 w-4" />
                                </Button>
                              </EditOnly>
                              <EditOnly section="inventory">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-amber-600 hover:text-amber-700 hover:bg-amber-500/10"
                                  title="فتح علبة / تجزئة المخزون"
                                  onClick={() => setUnpackProduct(product)}
                                >
                                  <PackageOpen className="h-4 w-4" />
                                </Button>
                              </EditOnly>
                              <EditOnly section="inventory">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-sky-600 hover:text-sky-700 hover:bg-sky-500/10"
                                  title="مستويات التعبئة والعبوات (Multi-Packaging)"
                                  onClick={() => setPackagingProduct(product)}
                                >
                                  <Boxes className="h-4 w-4" />
                                </Button>
                              </EditOnly>
                              <EditOnly section="inventory">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
                                  title="تسجيل إتلاف / هالك مخزني (Stock Scrap)"
                                  onClick={() => setScrapProduct(product)}
                                >
                                  <AlertTriangle className="h-4 w-4" />
                                </Button>
                              </EditOnly>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-violet-600 hover:text-violet-700 hover:bg-violet-500/10"
                                title="حركة المخزون"
                                onClick={() => setMovementsProductId(product.id)}
                              >
                                <History className="h-4 w-4" />
                              </Button>
                              <EditOnly section="inventory">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-blue-500 hover:text-blue-700 hover:bg-blue-500/10"
                                  title="تعديل"
                                  onClick={() => handleEditOpen(product)}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>
                              </EditOnly>
                              <EditOnly section="inventory">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-red-500 hover:text-red-700 hover:bg-red-500/10"
                                  title="حذف"
                                  onClick={() => setConfirmProductId(product.id)}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </EditOnly>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    );
                  },
                )
              )}
            </TableBody>
          </Table>
        </div>

        <PriceTiersDialog product={tiersProduct} usdRate={usdRate} onClose={() => setTiersProduct(null)} />
        <StockMovementsDialog productId={movementsProductId} onClose={() => setMovementsProductId(null)} />
        <UnpackDialog
          product={unpackProduct}
          onClose={() => setUnpackProduct(null)}
          onSuccess={() => {
            invalidateAllStockQueries(queryClient);
          }}
        />
        <MultiPackagingDialog
          open={packagingProduct !== null}
          onOpenChange={(open) => !open && setPackagingProduct(null)}
          product={packagingProduct}
          onPrintLabel={(payload) => {
            if (!packagingProduct) return;
            setPackagingProduct(null);
            setBarcodeProduct({
              id: packagingProduct.id,
              name: payload.name,
              barcode: payload.barcode,
              sellPriceLyd: payload.sellPriceLyd,
            });
          }}
        />
        <StockScrapDialog
          open={scrapProduct !== null}
          onOpenChange={(open) => !open && setScrapProduct(null)}
          product={scrapProduct}
          onScrapSuccess={() => {
            invalidateAllStockQueries(queryClient);
          }}
        />

        {/* ADD PRODUCT DIALOG */}
        <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
          <DialogContent className="sm:max-w-[480px] max-h-[90vh] overflow-y-auto" dir="rtl">
            <DialogHeader className="text-right pr-8">
              <DialogTitle className="text-right">إضافة منتج جديد</DialogTitle>
            </DialogHeader>
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>اسم المنتج</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="category"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>التصنيف</FormLabel>
                        <Select
                          onValueChange={field.onChange}
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="اختر التصنيف" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {categories?.map((c) => (
                              <SelectItem key={c.id} value={c.name}>
                                {c.name}
                              </SelectItem>
                            ))}
                            {(!categories || !categories.length) && (
                              <SelectItem value="عام">عام</SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="unit"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>وحدة القياس</FormLabel>
                        <Select
                          onValueChange={field.onChange}
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="اختر الوحدة" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="قطعة">قطعة</SelectItem>
                            <SelectItem value="متر">متر</SelectItem>
                            <SelectItem value="كيلو جرام">كيلو جرام</SelectItem>
                            <SelectItem value="علبة">علبة</SelectItem>
                            <SelectItem value="كرتون">كرتون</SelectItem>
                            <SelectItem value="لتر">لتر</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="barcode"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>
                          الباركود{" "}
                          <span className="text-xs text-muted-foreground">
                            (يُولَّد تلقائياً)
                          </span>
                        </FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            dir="ltr"
                            placeholder="اتركه فارغاً للتوليد التلقائي"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {activeWarehouses.length > 0 && (
                    <FormField
                      control={form.control}
                      name="warehouseId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>مخزن الرصيد الابتدائي</FormLabel>
                          <Select
                            onValueChange={(v) => field.onChange(Number(v))}
                            value={String(field.value ?? 1)}
                          >
                            <FormControl>
                              <SelectTrigger>
                                <SelectValue placeholder="اختر المخزن" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {activeWarehouses.map((w) => (
                                <SelectItem key={w.id} value={String(w.id)}>
                                  {getWarehouseDisplayName(w)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="stock"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>الكمية الحالية</FormLabel>
                        <FormControl>
                          <NumericInput
                            min={0}
                            value={field.value}
                            onChange={field.onChange}
                            placeholder="0"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="minStock"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>الحد الأدنى للتنبيه</FormLabel>
                        <FormControl>
                          <NumericInput
                            min={0}
                            value={field.value}
                            onChange={field.onChange}
                            placeholder="0"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                {/* Pricing Section with Real-Time USD / LYD Sync */}
                <div className="p-3 bg-amber-500/5 border border-amber-200 dark:border-amber-900/40 rounded-lg space-y-3">
                  <div className="text-xs font-bold text-amber-900 dark:text-amber-300 flex items-center justify-between">
                    <span>التسعير وتحديد العملة (1$ = {usdRate} د.ل)</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <FormField
                      control={form.control}
                      name="sellPriceUsd"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">سعر البيع ($ دولار)</FormLabel>
                          <FormControl>
                            <NumericInput
                              min={0}
                              placeholder="0.00 $"
                              value={field.value}
                              onChange={(usd) => {
                                field.onChange(usd);
                                if (usdRate > 0) {
                                  form.setValue("sellPriceLyd", Math.round(usd * usdRate * 100) / 100);
                                }
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="sellPriceLyd"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">سعر البيع (د.ل دينار)</FormLabel>
                          <FormControl>
                            <NumericInput
                              min={0}
                              placeholder="0.00 د.ل"
                              value={field.value}
                              onChange={(lyd) => {
                                field.onChange(lyd);
                                if (usdRate > 0) {
                                  form.setValue("sellPriceUsd", Math.round((lyd / usdRate) * 100) / 100);
                                }
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {canSeeCosts && (
                      <>
                        <FormField
                          control={form.control}
                          name="costUsd"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-xs">التكلفة ($ دولار)</FormLabel>
                              <FormControl>
                                <NumericInput
                                  min={0}
                                  placeholder="0.00 $"
                                  value={field.value}
                                  onChange={(usd) => {
                                    field.onChange(usd);
                                    if (usdRate > 0) {
                                      form.setValue("costLyd", Math.round(usd * usdRate * 100) / 100);
                                    }
                                  }}
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="costLyd"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-xs">التكلفة (د.ل دينار)</FormLabel>
                              <FormControl>
                                <NumericInput
                                  min={0}
                                  placeholder="0.00 د.ل"
                                  value={field.value}
                                  onChange={(lyd) => {
                                    field.onChange(lyd);
                                    if (usdRate > 0) {
                                      form.setValue("costUsd", Math.round((lyd / usdRate) * 100) / 100);
                                    }
                                  }}
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </>
                    )}

                    <FormField
                      control={form.control}
                      name="minSellPriceUsd"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">الحد الأدنى ($)</FormLabel>
                          <FormControl>
                            <NumericInput
                              min={0}
                              placeholder="أقل سعر $"
                              value={field.value}
                              onChange={(usd) => {
                                field.onChange(usd);
                                if (usdRate > 0) {
                                  form.setValue("minSellPriceLyd", Math.round(usd * usdRate * 100) / 100);
                                }
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="minSellPriceLyd"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">الحد الأدنى (د.ل)</FormLabel>
                          <FormControl>
                            <NumericInput
                              min={0}
                              placeholder="أقل سعر د.ل"
                              value={field.value}
                              onChange={(lyd) => {
                                field.onChange(lyd);
                                if (usdRate > 0) {
                                  form.setValue("minSellPriceUsd", Math.round((lyd / usdRate) * 100) / 100);
                                }
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsAddOpen(false)}
                  >
                    إلغاء
                  </Button>
                  <Button type="submit" disabled={createMutation.isPending}>
                    حفظ المنتج
                  </Button>
                </div>
              </form>
            </Form>
          </DialogContent>
        </Dialog>

        {/* EDIT PRODUCT DIALOG */}
        <Dialog
          open={!!editingProduct}
          onOpenChange={(open) => {
            if (!open) setEditingProduct(null);
          }}
        >
          <DialogContent className="sm:max-w-[480px] max-h-[90vh] overflow-y-auto" dir="rtl">
            <DialogHeader className="text-right pr-8">
              <DialogTitle className="text-right">تعديل المنتج</DialogTitle>
            </DialogHeader>
            <Form {...editForm}>
              <form
                onSubmit={editForm.handleSubmit(onEditSubmit)}
                className="space-y-4"
              >
                <FormField
                  control={editForm.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>اسم المنتج</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={editForm.control}
                    name="category"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>التصنيف</FormLabel>
                        <Select
                          onValueChange={field.onChange}
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="اختر التصنيف" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {categories?.map((c) => (
                              <SelectItem key={c.id} value={c.name}>
                                {c.name}
                              </SelectItem>
                            ))}
                            {(!categories || !categories.length) && (
                              <SelectItem value="عام">عام</SelectItem>
                            )}
                            {/* Keep showing a category that was deleted from the list
                                (products store the name as text), instead of a blank field. */}
                            {field.value &&
                              !(categories ?? []).some((c) => c.name === field.value) &&
                              !(!categories?.length && field.value === "عام") && (
                                <SelectItem value={field.value}>{field.value}</SelectItem>
                              )}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={editForm.control}
                    name="unit"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>وحدة القياس</FormLabel>
                        <Select
                          onValueChange={field.onChange}
                          value={field.value}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="اختر الوحدة" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="قطعة">قطعة</SelectItem>
                            <SelectItem value="متر">متر</SelectItem>
                            <SelectItem value="كيلو جرام">كيلو جرام</SelectItem>
                            <SelectItem value="علبة">علبة</SelectItem>
                            <SelectItem value="كرتون">كرتون</SelectItem>
                            <SelectItem value="لتر">لتر</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={editForm.control}
                    name="barcode"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>الباركود</FormLabel>
                        <FormControl>
                          <Input {...field} dir="ltr" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={editForm.control}
                    name="stock"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>الكمية الحالية</FormLabel>
                        <FormControl>
                          <NumericInput
                            min={0}
                            value={field.value}
                            onChange={field.onChange}
                            placeholder="0"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={editForm.control}
                    name="minStock"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>الحد الأدنى للتنبيه</FormLabel>
                        <FormControl>
                          <NumericInput
                            min={0}
                            value={field.value}
                            onChange={field.onChange}
                            placeholder="0"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                {(() => {
                  const split = getProductStockSplit(editingProduct);
                  if (!split.hasWarehouseData && warehouses.length <= 1) return null;
                  return (
                    <div className="rounded-xl border border-border bg-muted/30 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-foreground">توزيع الأرصدة الحالي:</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingProduct(null);
                            setLocation("/warehouses");
                          }}
                          className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                        >
                          نقل بين المخازن
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {split.entries.length > 0 ? (
                          split.entries.map((ws) => (
                            <WarehouseBadge
                              key={ws.warehouseId}
                              warehouse={ws}
                              label={`${ws.warehouseId === 1 || ws.isDefault ? "المحل" : ws.warehouseName}: ${Number(ws.stock || 0).toLocaleString("en-US")}`}
                              compact
                            />
                          ))
                        ) : (
                          <>
                            <WarehouseBadge warehouse={{ id: 1, isDefault: 1 }} label={`المحل: ${split.shopStock}`} compact />
                            <WarehouseBadge warehouse={{ id: 2, isDefault: 0 }} label={`خارجي: ${split.externalStock}`} compact />
                          </>
                        )}
                      </div>
                    </div>
                  );
                })()}
                {/* Pricing Section with Real-Time USD / LYD Sync */}
                <div className="p-3 bg-amber-500/5 border border-amber-200 dark:border-amber-900/40 rounded-lg space-y-3">
                  <div className="text-xs font-bold text-amber-900 dark:text-amber-300 flex items-center justify-between">
                    <span>التسعير وتحديد العملة (1$ = {usdRate} د.ل)</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <FormField
                      control={editForm.control}
                      name="sellPriceUsd"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">سعر البيع ($ دولار)</FormLabel>
                          <FormControl>
                            <NumericInput
                              min={0}
                              placeholder="0.00 $"
                              value={field.value}
                              onChange={(usd) => {
                                field.onChange(usd);
                                if (usdRate > 0) {
                                  editForm.setValue("sellPriceLyd", Math.round(usd * usdRate * 100) / 100);
                                }
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={editForm.control}
                      name="sellPriceLyd"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">سعر البيع (د.ل دينار)</FormLabel>
                          <FormControl>
                            <NumericInput
                              min={0}
                              placeholder="0.00 د.ل"
                              value={field.value}
                              onChange={(lyd) => {
                                field.onChange(lyd);
                                if (usdRate > 0) {
                                  editForm.setValue("sellPriceUsd", Math.round((lyd / usdRate) * 100) / 100);
                                }
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    {canSeeCosts && (
                      <>
                        <FormField
                          control={editForm.control}
                          name="costUsd"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-xs">التكلفة ($ دولار)</FormLabel>
                              <FormControl>
                                <NumericInput
                                  min={0}
                                  placeholder="0.00 $"
                                  value={field.value}
                                  onChange={(usd) => {
                                    field.onChange(usd);
                                    if (usdRate > 0) {
                                      editForm.setValue("costLyd", Math.round(usd * usdRate * 100) / 100);
                                    }
                                  }}
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={editForm.control}
                          name="costLyd"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel className="text-xs">التكلفة (د.ل دينار)</FormLabel>
                              <FormControl>
                                <NumericInput
                                  min={0}
                                  placeholder="0.00 د.ل"
                                  value={field.value}
                                  onChange={(lyd) => {
                                    field.onChange(lyd);
                                    if (usdRate > 0) {
                                      editForm.setValue("costUsd", Math.round((lyd / usdRate) * 100) / 100);
                                    }
                                  }}
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </>
                    )}

                    <FormField
                      control={editForm.control}
                      name="minSellPriceUsd"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">الحد الأدنى ($)</FormLabel>
                          <FormControl>
                            <NumericInput
                              min={0}
                              placeholder="أقل سعر $"
                              value={field.value}
                              onChange={(usd) => {
                                field.onChange(usd);
                                if (usdRate > 0) {
                                  editForm.setValue("minSellPriceLyd", Math.round(usd * usdRate * 100) / 100);
                                }
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={editForm.control}
                      name="minSellPriceLyd"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">الحد الأدنى (د.ل)</FormLabel>
                          <FormControl>
                            <NumericInput
                              min={0}
                              placeholder="أقل سعر د.ل"
                              value={field.value}
                              onChange={(lyd) => {
                                field.onChange(lyd);
                                if (usdRate > 0) {
                                  editForm.setValue("minSellPriceUsd", Math.round((lyd / usdRate) * 100) / 100);
                                }
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditingProduct(null)}
                  >
                    إلغاء
                  </Button>
                  <Button type="submit" disabled={updateMutation.isPending}>
                    حفظ التعديلات
                  </Button>
                </div>
              </form>
            </Form>
          </DialogContent>
        </Dialog>

        {/* CATEGORIES DIALOG */}
        <CategoriesDialog open={isCatOpen} onClose={() => setIsCatOpen(false)} />

        {/* BARCODE DIALOG */}
        <Dialog
          open={!!barcodeProduct}
          onOpenChange={(open) => {
            if (!open) setBarcodeProduct(null);
          }}
        >
          <DialogContent className="sm:max-w-[440px]">
            <DialogHeader>
              <div className="flex items-center justify-between">
                <DialogTitle className="flex items-center gap-2">
                  <Barcode className="h-5 w-5 text-primary" />
                  طباعة ملصقات الباركود
                </DialogTitle>
                {selectedBarcodePrinter && (
                  <Badge variant="outline" className="text-[11px] font-mono bg-blue-500/10 text-blue-600 border-blue-500/20">
                    {selectedBarcodePrinter}
                  </Badge>
                )}
              </div>
            </DialogHeader>
            {barcodeProduct && (
              <div className="space-y-3.5 pt-1">
                {/* Live Sticker Simulation Box */}
                <div
                  className="text-center border-2 border-dashed rounded-xl p-3 bg-muted/20 flex flex-col items-center justify-center min-h-[140px]"
                  ref={barcodeRef}
                >
                  {includeBarcodeStore && companySettings?.name && (
                    <p className="text-[10px] text-muted-foreground font-bold mb-0.5">
                      {companySettings.name}
                    </p>
                  )}
                  <p className="font-bold text-xs text-foreground mb-1 leading-snug max-w-[260px] truncate">
                    {barcodeProduct.name}
                  </p>
                  <div
                    className="flex justify-center my-0.5 max-w-[260px] overflow-hidden p-1 bg-white rounded border border-border/40"
                    dangerouslySetInnerHTML={{
                      __html: generateBarcodeSvg(barcodeProduct.barcode, {
                        symbology: barcodeSymbology,
                        moduleWidth: barcodeModuleWidth,
                        bwr: barcodeModuleWidth >= 2 && barcodeBwr ? 1 : 0,
                        height: 42,
                        showText: true,
                        unit: "px",
                      }),
                    }}
                  />
                  {includeBarcodePrice && (
                    <div className="mt-1 font-black text-xs text-primary bg-primary/10 px-2.5 py-0.5 rounded-md">
                      السعر: {Number(barcodeProduct.sellPriceLyd || 0).toFixed(2)} د.ل
                    </div>
                  )}
                </div>

                {/* Target Printer Selector */}
                <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Printer className="h-3.5 w-3.5 text-primary" />
                      طابعة الملصقات المحددة:
                    </Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground"
                      onClick={async () => {
                        if (getDesktopIpc()) {
                          try {
                            const ipcRenderer = getDesktopIpc()!;
                            const r = await ipcRenderer.invoke("get-printers");
                            if (r?.printers) {
                              setAvailablePrinters(r.printers);
                              return;
                            }
                          } catch (e) {
                            console.warn("Electron get-printers failed:", e);
                          }
                        }
                        try {
                          const r: any = await apiFetch("/api/hardware/printers");
                          if (r?.printers) setAvailablePrinters(r.printers);
                        } catch (e) {
                          console.warn("API hardware/printers failed:", e);
                        }
                      }}
                    >
                      <RefreshCw className="h-3 w-3 mr-1" />
                      تحديث
                    </Button>
                  </div>

                  <select
                    value={selectedBarcodePrinter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedBarcodePrinter(val);
                      localStorage.setItem("barcode_printer", val);
                      if (/pt-?260/i.test(val)) {
                        setBarcodeProtocol("cpcl");
                        localStorage.setItem("barcode_protocol", "cpcl");
                      }
                    }}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    {availablePrinters.length === 0 && (
                      <option value="">
                        {isLoadingPrinters ? "جاري البحث عن الطابعات..." : (selectedBarcodePrinter || "لا توجد طابعات متصلة")}
                      </option>
                    )}
                    {availablePrinters.map((p) => {
                      const isPt260 = /pt-?260/i.test(p.name);
                      const typeLabel = isPt260
                        ? " [طابعة PT-260 بلوتوث - CPCL/TSPL]"
                        : p.isBarcodeCandidate
                          ? " [ملصقات TSPL/CPCL]"
                          : p.isReceiptCandidate
                            ? " [إيصالات 80مم]"
                            : p.isVirtual
                              ? " [افتراضية A4]"
                              : "";
                      const offline = !p.connected ? " (غير متصل)" : "";
                      return (
                        <option key={p.name} value={p.name}>
                          {p.name}
                          {typeLabel}
                          {offline}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Protocol Selector */}
                <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
                  <Label className="text-xs font-bold flex items-center gap-1.5">
                    <Cpu className="h-3.5 w-3.5 text-primary" />
                    بروتوكول الطباعة:
                  </Label>
                  <select
                    value={barcodeProtocol}
                    onChange={(e) => {
                      const p = e.target.value as any;
                      setBarcodeProtocol(p);
                      localStorage.setItem("barcode_protocol", p);
                    }}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="cpcl">CPCL (طابعات الملصقات المحمولة / PT260 / Zebra - موصى به)</option>
                    <option value="tspl">TSPL (طابعات TSC و Xprinter)</option>
                    <option value="escpos">ESC/POS (طابعات الإيصالات 80مم)</option>
                    <option value="gdi">GDI (طباعة Windows العادية)</option>
                  </select>
                </div>

                {/* Advanced Barcode Optical Optimization Controls */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Barcode className="h-3.5 w-3.5 text-primary" />
                      ترميز الباركود:
                    </Label>
                    <select
                      value={barcodeSymbology}
                      onChange={(e) => {
                        const val = e.target.value as any;
                        setBarcodeSymbology(val);
                        localStorage.setItem("barcode_symbology", val);
                      }}
                      className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="auto">تلقائي (EAN-13 / Code128 - موصى به)</option>
                      <option value="ean13">EAN-13 (قياسي 13 خانة - قراءة فورية)</option>
                      <option value="code128c">Code 128C (مزدوج الأرقام - مضغوط)</option>
                      <option value="code128">Code 128 عام</option>
                    </select>
                  </div>

                  <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Sliders className="h-3.5 w-3.5 text-primary" />
                      سمك الخطوط (Module):
                    </Label>
                    <select
                      value={barcodeModuleWidth}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setBarcodeModuleWidth(val);
                        localStorage.setItem("barcode_module_width", String(val));
                        if (val === 1) {
                          setBarcodeBwr(false);
                          localStorage.setItem("barcode_bwr", "false");
                        }
                      }}
                      className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value={2}>2 نقطة (0.25 مم - قياسي متوازن - موصى به)</option>
                      <option value={3}>3 نقاط (0.375 مم - عريض وكبير جداً 35.6 مم)</option>
                      <option value={1}>1 نقطة (0.125 مم - نحيف جداً بدون BWR)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Layers className="h-3.5 w-3.5 text-primary" />
                      وضع التوليد (Print Mode):
                    </Label>
                    <select
                      value={barcodePrintMode}
                      onChange={(e) => {
                        const val = e.target.value as any;
                        setBarcodePrintMode(val);
                        localStorage.setItem("barcode_print_mode", val);
                      }}
                      className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="graphics">صورة نقطية 1-Bit (عالي الدقة 203 DPI مع منطقة أمان كاملة - موصى به)</option>
                      <option value="firmware">أمر الهاردوير المباشر (Firmware ASIC)</option>
                    </select>
                  </div>

                  <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Cpu className="h-3.5 w-3.5 text-primary" />
                      حرارة رأس الطباعة:
                    </Label>
                    <select
                      value={barcodeThermalHeat}
                      onChange={(e) => {
                        const val = e.target.value as any;
                        setBarcodeThermalHeat(val);
                        localStorage.setItem("barcode_thermal_heat", val);
                      }}
                      className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="normal">عادية قياسية (Tone +8 / Speed 2 - تباين داكن وقراءة ممتازة - موصى به)</option>
                      <option value="low">منخفضة (Tone -5)</option>
                      <option value="high">داكنة جداً (Tone +18)</option>
                    </select>
                  </div>
                </div>

                {/* Bar Width Reduction (BWR) Switch */}
                <div className="flex items-center justify-between p-2.5 rounded-xl border bg-muted/20 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-bold text-foreground">تعويض التمدد الحراري (BWR - Bar Width Reduction):</div>
                    <div className="text-[11px] text-muted-foreground">
                      {barcodeModuleWidth === 1
                        ? "غير متاح عند عرض 1 نقطة (يتطلب عرض نقطتين 2-dot للحفاظ على نسب الأعمدة)"
                        : "ينحف خطوط الباركود نقطة واحدة لمنع تلاصقها بفعل حرارة الرأس"}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={barcodeModuleWidth === 1}
                    checked={barcodeModuleWidth >= 2 && barcodeBwr}
                    onChange={(e) => {
                      setBarcodeBwr(e.target.checked);
                      localStorage.setItem("barcode_bwr", String(e.target.checked));
                    }}
                    className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                {/* Hardware Centering & Printhead Offset */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Sliders className="h-3.5 w-3.5 text-primary" />
                      محاذاة الورق في الطابعة:
                    </Label>
                    <select
                      value={barcodePaperAlignment}
                      onChange={(e) => {
                        const val = e.target.value as any;
                        setBarcodePaperAlignment(val);
                        localStorage.setItem("barcode_paper_align", val);
                      }}
                      className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="center">وسط رأس الطباعة (PT-260 / 58مم - تلقائي)</option>
                      <option value="left">يسار رأس الطباعة (0 مم)</option>
                      <option value="right">يمين رأس الطباعة (+8 مم)</option>
                    </select>
                  </div>

                  <div className="rounded-xl border bg-muted/30 p-2.5 space-y-1.5">
                    <Label className="text-xs font-bold flex items-center gap-1.5">
                      <Sliders className="h-3.5 w-3.5 text-primary" />
                      إزاحة أفقية دقيقة (مم):
                    </Label>
                    <NumericInput
                      value={barcodeOffsetMm}
                      onChange={(val) => {
                        setBarcodeOffsetMm(val);
                        localStorage.setItem("barcode_offset_mm", String(val));
                      }}
                      allowDecimals={true}
                      allowNegative={true}
                      emptyAsZero={false}
                      min={-10}
                      max={10}
                      step={0.5}
                      className="w-full text-center font-mono font-bold text-xs"
                    />
                  </div>
                </div>

                {/* Quantity and Size Controls */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">الكمية (عدد الملصقات):</Label>
                    <NumericInput
                      min={1}
                      allowDecimals={false}
                      emptyAsZero={false}
                      value={barcodeQuantity}
                      onChange={(val) => setBarcodeQuantity(val > 0 ? val : 1)}
                      className="w-full text-center font-mono font-bold"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs font-bold">مقاس الملصق:</Label>
                    <select
                      value={barcodeLabelSize}
                      onChange={(e) => setBarcodeLabelSize(e.target.value as any)}
                      className="w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="40x30">40 × 30 مم (قياسي)</option>
                      <option value="38x25">38 × 25 مم (صغير)</option>
                      <option value="50x25">50 × 25 مم</option>
                      <option value="50x30">50 × 30 مم</option>
                    </select>
                  </div>
                </div>

                {/* Options Checkboxes */}
                <div className="flex items-center justify-between gap-4 p-2.5 rounded-lg bg-muted/40 border text-xs">
                  <label className="flex items-center gap-2 cursor-pointer font-medium select-none">
                    <input
                      type="checkbox"
                      checked={includeBarcodePrice}
                      onChange={(e) => setIncludeBarcodePrice(e.target.checked)}
                      className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
                    />
                    <span>إظهار السعر</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer font-medium select-none">
                    <input
                      type="checkbox"
                      checked={includeBarcodeStore}
                      onChange={(e) => setIncludeBarcodeStore(e.target.checked)}
                      className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
                    />
                    <span>إظهار اسم المتجر</span>
                  </label>
                </div>

                {/* Print Action Buttons */}
                <div className="flex flex-col gap-2 pt-1">
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      className="gap-2 font-bold shadow-sm"
                      onClick={() => handlePrintBarcode("label")}
                      disabled={isPrintingBarcode}
                    >
                      <Tag className="h-4 w-4" />
                      {isPrintingBarcode ? "جاري الطباعة..." : `طباعة (${barcodeQuantity}) ملصق`}
                    </Button>

                    <Button
                      variant="secondary"
                      className="gap-1.5 font-bold shadow-sm"
                      onClick={() => handlePrintBarcode("label", 1)}
                      disabled={isPrintingBarcode}
                    >
                      <Barcode className="h-4 w-4" />
                      طباعة تجربة (1)
                    </Button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="outline"
                      className="gap-1.5 text-xs font-semibold"
                      onClick={() => handlePrintBarcode("a4")}
                      disabled={isPrintingBarcode}
                    >
                      <Printer className="h-3.5 w-3.5" />
                      ورقة A4 كاملة
                    </Button>

                    <Button
                      variant="outline"
                      className="gap-1.5 text-xs text-blue-600 hover:text-blue-700 font-semibold"
                      onClick={() => handleBluetoothPrint()}
                      disabled={isPrintingBarcode}
                    >
                      <Bluetooth className="h-3.5 w-3.5" />
                      طابعة بلوتوث
                    </Button>
                  </div>

                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full text-xs text-muted-foreground mt-1"
                    onClick={() => setBarcodeProduct(null)}
                  >
                    إغلاق
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    );
  }
