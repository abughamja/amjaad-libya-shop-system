import React, {
  useState,
  useMemo,
  useRef,
  useEffect,
  useCallback,
} from "react";
import {
  useListInvoices,
  useCreateInvoice,
  useGetInvoice,
  useDeleteInvoice,
  useListProducts,
  useListCustomers,
  useListCategories,
  getListInvoicesQueryKey,
  getListCustomersQueryKey,
  getListProductsQueryKey,
  getGetInvoiceQueryKey,
  Product,
} from "@workspace/api-client-react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { getDesktopIpc } from "@/lib/desktop";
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
  Plus,
  Eye,
  Trash2,
  RotateCcw,
  Search,
  ShoppingCart,
  Package,
  X,
  Minus,
  Printer,
  History,
  LayoutGrid,
  ScanLine,
  Coins,
  Info,
  Loader2,
  PauseCircle,
  PlayCircle,
  FileCheck2,
  Keyboard,
  Send,
  MessageSquare,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  UserCheck,
  CreditCard,
  Scale,
  Percent,
  Warehouse as WarehouseIcon,
} from "lucide-react";
import { openWhatsApp, posInvoiceMessage } from "@/lib/whatsapp";
import { EditOnly, useAuth, useCanChangeRate, useHasPermission, useIsAdmin } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { PaidVia, SettlementList } from "@/components/paid-via";
import { Badge } from "@/components/ui/badge";
import { WarehouseBadge } from "@/components/warehouse-badge";
import {
  apiFetch,
  getProductStockSplit,
  getProductWarehouseStock,
  getWarehouseDisplayName,
  invalidateAllStockQueries,
  isShopWarehouse,
  isWarehouseActive,
  Warehouse,
  WAREHOUSES_QUERY_KEY,
} from "@/lib/warehouses";
import {
  POSShiftOpenDialog,
  POSCashMoveDialog,
  POSShiftCloseDialog,
  POSSessionStatusBanner,
} from "@/components/pos-session-dialogs";
import {
  POSSplitPaymentDialog,
  PaymentLine,
} from "@/components/pos-split-payment-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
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
import { getGetInvoiceQueryKey as _k } from "@workspace/api-client-react";
import ReactBarcode from "react-barcode";
import { NumericInput, normalizeNumerals } from "@/components/numeric-input";
import { MultiPackagingDialog } from "@/components/multi-packaging-dialog";

const invoiceSchema = z.object({
  customerId: z.coerce.number<number>().min(1, "اختر العميل"),
  paymentMethod: z.string().min(1, "اختر طريقة الدفع"),
  paidLyd: z.coerce.number<number>().min(0),
  dueDate: z.string().optional(),
});

// manualPrice: the cashier typed a price, so quantity changes must not re-price the line
type CartItem = {
  product: Product;
  quantity: number;
  unitPriceLyd: number;
  manualPrice?: boolean;
  packagingId?: number;
  packageName?: string;
  containedUnits?: number;
};
type PriceTier = { id: number; productId: number; minQty: number; priceUsd: number; priceLyd: number };
type ParkedSale = {
  id: number;
  createdAt: string;
  createdBy: string;
  label: string;
  customerId: number | null;
  customerName: string | null;
  cart: ({ productId: number } & Pick<CartItem, "quantity" | "unitPriceLyd" | "packagingId" | "packageName" | "containedUnits">)[];
  totalLyd: number;
};

const paymentLabel = (m: string) =>
  ({
    CASH: "نقدي",
    BANK_TRANSFER: "حوالة مصرفية",
    BANK_CARD: "بطاقة مصرفية",
    CERTIFIED_CHECK: "صك مصدق",
  })[m] ?? m;
const statusLabel = (s: string) =>
  ({
    PAID: "مدفوعة",
    PARTIAL: "جزئي",
    UNPAID: "غير مدفوعة",
    Completed: "مدفوعة",
  })[s] ?? "مدفوعة";
const statusVariant = (
  s: string,
): "default" | "secondary" | "destructive" | "outline" =>
  s === "PAID" || s === "Completed"
    ? "default"
    : s === "PARTIAL"
      ? "secondary"
      : s === "UNPAID"
        ? "destructive"
        : "outline";

interface CompanySettings {
  name: string;
  address: string;
  phone: string;
  email: string;
  logo_url: string;
  logo_width?: number;
  logo_position?: "right" | "center" | "left";
  footer_note: string;
}

function CustomerCreditIndicator({
  customer,
  pendingDebt,
}: {
  customer?: any;
  pendingDebt: number;
}) {
  if (!customer) return null;

  if (customer.isGeneral) {
    return (
      <div className="bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 rounded-lg p-2 text-xs flex items-center justify-between text-blue-800 dark:text-blue-300">
        <span className="font-semibold flex items-center gap-1.5">
          <UserCheck className="h-3.5 w-3.5 text-blue-600" />
          زبون عام (Walk-in)
        </span>
        <span className="text-[11px] opacity-80">سداد كامل إلزامي نقداً/مصرفياً</span>
      </div>
    );
  }

  const currentDebt = Number(customer.totalDebt || 0);
  const limit = Number(customer.creditLimitLyd || 0);
  const projectedDebt = currentDebt + pendingDebt;

  if (limit > 0) {
    const pctUsed = Math.min(100, Math.round((projectedDebt / limit) * 100));
    const isExceeded = projectedDebt > limit + 0.005;
    const isWarning = pctUsed >= 75 && !isExceeded;

    const toneClass = isExceeded
      ? "border-red-300 dark:border-red-900/70 bg-red-50/90 dark:bg-red-950/40 text-red-800 dark:text-red-300"
      : isWarning
      ? "border-amber-300 dark:border-amber-900/70 bg-amber-50/90 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
      : "border-emerald-300 dark:border-emerald-900/70 bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300";

    const barColor = isExceeded
      ? "bg-red-600"
      : isWarning
      ? "bg-amber-500"
      : "bg-emerald-600";

    return (
      <div className={cn("border rounded-lg p-2.5 text-xs space-y-1.5 transition-all", toneClass)}>
        <div className="flex items-center justify-between font-medium">
          <span className="flex items-center gap-1">
            {isExceeded ? (
              <ShieldAlert className="h-3.5 w-3.5 text-red-600" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            )}
            سقف الائتمان: {limit.toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل
          </span>
          <span className="font-mono font-bold">
            {pctUsed}%
          </span>
        </div>

        {/* Custom Progress Bar */}
        <div className="h-2 w-full bg-black/10 dark:bg-white/10 rounded-full overflow-hidden">
          <div
            className={cn("h-full transition-all duration-300 rounded-full", barColor)}
            style={{ width: `${pctUsed}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-[11px] opacity-90">
          <span>
            المديونية الحالية: {currentDebt.toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل
          </span>
          {pendingDebt > 0.005 && (
            <span className="font-semibold">
              + الفاتورة: {pendingDebt.toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل
            </span>
          )}
        </div>

        {isExceeded && (
          <div className="pt-1 text-[11px] font-bold text-red-700 dark:text-red-400 flex items-center gap-1 border-t border-red-200 dark:border-red-900/50">
            <AlertTriangle className="h-3 w-3 shrink-0" />
            تجاوز السقف بـ {(projectedDebt - limit).toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل
          </div>
        )}
      </div>
    );
  }

  if (currentDebt > 0) {
    return (
      <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-lg p-2 text-xs flex items-center justify-between text-amber-800 dark:text-amber-300">
        <span className="flex items-center gap-1">
          <Coins className="h-3.5 w-3.5 text-amber-600" />
          ديون سابقة مستحقة على العميل:
        </span>
        <span className="font-mono font-bold">
          {currentDebt.toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل
        </span>
      </div>
    );
  }

  return null;
}

function CartQtyInput({
  item,
  onUpdateQty,
}: {
  item: CartItem;
  onUpdateQty: (id: number, qty: number, packagingId?: number) => void;
}) {
  const isDecimal =
    (item.product as any).unit === "كيلو جرام" || (item.product as any).unit === "متر";

  const [val, setVal] = useState<string>(() => String(item.quantity));

  useEffect(() => {
    setVal(String(item.quantity));
  }, [item.quantity]);

  return (
    <input
      type="text"
      inputMode="decimal"
      value={val}
      onChange={(e) => {
        const raw = normalizeNumerals(e.target.value);
        let sanitized = "";
        let hasDot = false;
        for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
          if (ch >= "0" && ch <= "9") sanitized += ch;
          else if (ch === "." && isDecimal && !hasDot) {
            sanitized += ".";
            hasDot = true;
          }
        }
        setVal(sanitized);
        const parsed = parseFloat(sanitized);
        if (!isNaN(parsed) && parsed > 0) {
          onUpdateQty(item.product.id, parsed, item.packagingId);
        }
      }}
      onBlur={() => {
        const parsed = parseFloat(normalizeNumerals(val));
        if (isNaN(parsed) || parsed <= 0) {
          const fallback = isDecimal ? 0.1 : 1;
          setVal(String(fallback));
          onUpdateQty(item.product.id, fallback, item.packagingId);
        } else {
          setVal(String(parsed));
          onUpdateQty(item.product.id, parsed, item.packagingId);
        }
      }}
      className="h-9 w-14 text-center text-xs border-x py-1 focus:outline-none focus:ring-1 focus:ring-primary pointer-events-auto font-mono font-bold bg-background"
    />
  );
}

function CartPriceInput({
  item,
  isProForma,
  canEditPrice,
  onUpdatePrice,
  toast,
}: {
  item: CartItem;
  isProForma: boolean;
  canEditPrice: boolean;
  onUpdatePrice: (id: number, price: number, packagingId?: number) => void;
  toast: any;
}) {
  const [val, setVal] = useState<string>(() => String(item.unitPriceLyd));

  useEffect(() => {
    setVal(String(item.unitPriceLyd));
  }, [item.unitPriceLyd]);

  if (!canEditPrice && !isProForma) {
    return (
      <span
        title="تعديل السعر يتطلب صلاحية الخصم"
        className="w-16 text-center text-xs border border-transparent rounded py-0.5 font-mono font-bold text-foreground bg-muted/40 select-none"
      >
        {Number(item.unitPriceLyd).toLocaleString("en-US", { maximumFractionDigits: 2 })}
      </span>
    );
  }

  return (
    <input
      type="text"
      inputMode="decimal"
      value={val}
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
        const parsed = parseFloat(sanitized);
        if (!isNaN(parsed) && parsed >= 0) {
          onUpdatePrice(item.product.id, parsed, item.packagingId);
        }
      }}
      onBlur={() => {
        const parsed = parseFloat(normalizeNumerals(val));
        const factor = item.containedUnits && item.containedUnits > 0 ? item.containedUnits : 1;
        const baseMin = Number((item.product as any).minSellPriceLyd || 0);
        const minSell = baseMin > 0 ? Math.round(baseMin * (item.packagingId ? factor : 1) * 100) / 100 : 0;
        if (isNaN(parsed) || parsed < 0) {
          const defaultPrice = item.packagingId
            ? item.unitPriceLyd
            : Number(item.product.sellPriceLyd) || 0;
          setVal(String(defaultPrice));
          onUpdatePrice(item.product.id, defaultPrice, item.packagingId);
        } else if (!isProForma && minSell > 0 && parsed < minSell) {
          toast({
            variant: "destructive",
            title: "تجاوز الحد الأدنى للبيع",
            description: `سعر بيع "${item.product.name}" لا يمكن أن يقل عن الحد الأدنى المحدد (${minSell.toLocaleString("en-US")} د.ل)`,
          });
          setVal(String(minSell));
          onUpdatePrice(item.product.id, minSell, item.packagingId);
        } else {
          setVal(String(parsed));
          onUpdatePrice(item.product.id, parsed, item.packagingId);
        }
      }}
      className="w-16 text-center text-xs border rounded py-0.5 focus:outline-none focus:ring-1 focus:ring-primary font-mono font-bold pointer-events-auto"
    />
  );
}

export default function Sales() {
  const [tab, setTab] = useState<"pos" | "history">("pos");

  const { data: companySettings } = useQuery<CompanySettings>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 1000 * 60 * 10,
  });
  const usdRate = Number((companySettings as any)?.usd_exchange_rate || 7.0);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [lastInvoiceId, setLastInvoiceId] = useState<number | null>(null);
  const [isProForma, setIsProForma] = useState(false);
  const [packagingProduct, setPackagingProduct] = useState<any | null>(null);

  const [isReturnOpen, setIsReturnOpen] = useState(false);
  const [isPrintOpen, setIsPrintOpen] = useState(false);
  const [isViewOpen, setIsViewOpen] = useState(false);
  const [viewInvoiceId, setViewInvoiceId] = useState<number | null>(null);
  const [printFormat, setPrintFormat] = useState<"a4" | "receipt">("receipt");
  const [returnInvoiceId, setReturnInvoiceId] = useState("");
  const [returnInvoiceInfo, setReturnInvoiceInfo] = useState<{
    customerName: string;
    createdAt: string;
  } | null>(null);
  const [returnItems, setReturnItems] = useState<
    {
      itemId: number;
      returnQty: number;
      max: number;
      name: string;
      price: number;
      unit: string;
    }[]
  >([]);

  // USD exchange rate management in Sales page
  const [isUsdRateOpen, setIsUsdRateOpen] = useState(false);
  const [newUsdRate, setNewUsdRate] = useState(String((companySettings as any)?.usd_exchange_rate || 7.0));
  const [syncProductsOnRateChange, setSyncProductsOnRateChange] = useState(true);
  const [isSavingRate, setIsSavingRate] = useState(false);

  // Non-blocking confirmation states
  const [deleteInvoiceId, setDeleteInvoiceId] = useState<number | null>(null);
  const [deleteParkedId, setDeleteParkedId] = useState<number | null>(null);
  const [pendingRecall, setPendingRecall] = useState<ParkedSale | null>(null);
  const [creditOverrideDialog, setCreditOverrideDialog] = useState<{
    isOpen: boolean;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  useEffect(() => {
    if (companySettings && (companySettings as any).usd_exchange_rate) {
      setNewUsdRate(String((companySettings as any).usd_exchange_rate));
    }
  }, [companySettings]);

  const activeSaleRate = usdRate || 7.0;

  const handleSaveUsdRate = async () => {
    const rateVal = parseFloat(newUsdRate);
    if (isNaN(rateVal) || rateVal <= 0) {
      toast({
        variant: "destructive",
        title: "سعر غير صالح",
        description: "يرجى إدخال سعر صرف صحيح أكبر من 0",
      });
      return;
    }

    setIsSavingRate(true);
    try {
      const res = await apiFetch<{ success: boolean; message: string; updatedCount: number }>("/api/settings/exchange-rate", {
        method: "POST",
        body: JSON.stringify({
          rate: rateVal,
          syncProducts: syncProductsOnRateChange,
        }),
      });

      toast({
        title: "تم تحديث سعر صرف الدولار",
        description: res.message || `تم ضبط سعر الدولار على ${rateVal} د.ل بنجاح`,
      });

      setIsUsdRateOpen(false);

      // Instant optimistic/direct cache update for immediate UI reactivity
      queryClient.setQueryData(["company-settings"], (old: any) => ({
        ...old,
        usd_exchange_rate: rateVal,
      }));

      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: getListProductsQueryKey() });
      queryClient.invalidateQueries({ queryKey: ["finance-summary"] });
      queryClient.invalidateQueries({ queryKey: ["daily-report"] });
      queryClient.invalidateQueries({ queryKey: ["reports-summary"] });
      queryClient.invalidateQueries({ queryKey: ["reports-daily"] });
      queryClient.invalidateQueries({ queryKey: ["reports-profit"] });
      queryClient.invalidateQueries({ queryKey: ["reports-monthly"] });
      queryClient.invalidateQueries({ queryKey: ["reports-yearly"] });
      queryClient.invalidateQueries({ queryKey: ["reports-customer-debts"] });
      queryClient.invalidateQueries({ queryKey: ["reports-inventory-analysis"] });
      queryClient.invalidateQueries({ queryKey: ["inventory-valuation"] });
      queryClient.invalidateQueries({ queryKey: ["register-preview"] });
      queryClient.invalidateQueries({ queryKey: ["register-closures"] });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في التحديث",
        description: err?.error || err?.data?.error || "فشل حفظ سعر صرف الدولار",
      });
    } finally {
      setIsSavingRate(false);
    }
  };

  const searchRef = useRef<HTMLInputElement>(null);
  const [scanFlash, setScanFlash] = useState<string | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const invalidateDebtQueries = (customerId?: number) => {
    queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListCustomersQueryKey() });
    if (customerId && customerId !== 0) {
      queryClient.invalidateQueries({ queryKey: ["customer", customerId] });
      queryClient.invalidateQueries({ queryKey: ["customer-invoices", customerId] });
      queryClient.invalidateQueries({ queryKey: ["customer-payments", customerId] });
    }
  };

  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  const { data: invoices, isLoading: invoicesLoading } = useListInvoices(
    {},
    { query: { queryKey: getListInvoicesQueryKey({}) } },
  );
  const { data: customers } = useListCustomers();
  const { data: products } = useListProducts();
  const { data: categories } = useListCategories();
  const { data: warehouses = [] } = useQuery<Warehouse[]>({
    queryKey: WAREHOUSES_QUERY_KEY,
    queryFn: () => apiFetch<Warehouse[]>("/api/warehouses"),
  });
  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => isWarehouseActive(w)),
    [warehouses],
  );
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number>(1);
  const selectedWarehouse = useMemo(
    () =>
      activeWarehouses.find((w) => w.id === selectedWarehouseId) ??
      warehouses.find((w) => w.id === selectedWarehouseId) ?? {
        id: selectedWarehouseId,
        name: "المستودع الرئيسي",
        isDefault: selectedWarehouseId === 1 ? 1 : 0,
      },
    [activeWarehouses, warehouses, selectedWarehouseId],
  );
  const isExternalFulfillment = !isShopWarehouse(selectedWarehouse);
  const getAvailableStock = useCallback(
    (product: any) => {
      if (Array.isArray(product?.warehouseStocks) && product.warehouseStocks.length > 0) {
        return getProductWarehouseStock(product, selectedWarehouseId);
      }
      return selectedWarehouseId === 1 ? Number(product?.stock || 0) : 0;
    },
    [selectedWarehouseId],
  );
  const { data: viewInvoice } = useGetInvoice(viewInvoiceId!, {
    query: {
      enabled: viewInvoiceId !== null,
      queryKey: getGetInvoiceQueryKey(viewInvoiceId!),
    },
  });
  const { data: printInvoice } = useGetInvoice(lastInvoiceId!, {
    query: {
      enabled: lastInvoiceId !== null,
      queryKey: getGetInvoiceQueryKey(lastInvoiceId!),
    },
  });
  const createMutation = useCreateInvoice();
  // Set while this cart is being issued or parked. A ref, because a second F9 can arrive before React
  // re-renders with isPending and would sell the same cart twice.
  const cartBusyRef = useRef(false);
  const deleteMutation = useDeleteInvoice();
  const isAdmin = useIsAdmin();
  const { user } = useAuth();
  const canChangeRate = useCanChangeRate();
  const canGiveDiscount = useHasPermission(["can_give_discount", "can_change_price"]);
  const { data: meProfile } = useQuery<{ maxDiscountPct?: number }>({
    queryKey: ["auth-me-discount"],
    queryFn: () => apiFetch("/api/auth/me"),
    staleTime: 1000 * 60,
  });
  const cashierMaxDiscountPct = isAdmin
    ? 0
    : Number(meProfile?.maxDiscountPct ?? user?.maxDiscountPct ?? 0);

  const [discountMode, setDiscountMode] = useState<"lyd" | "pct">("lyd");
  const [discountInput, setDiscountInput] = useState<string>("");

  const { data: priceTiers } = useQuery<PriceTier[]>({
    queryKey: ["price-tiers"],
    queryFn: () => apiFetch("/api/price-tiers"),
    staleTime: 1000 * 60,
  });
  const tiersByProduct = useMemo(() => {
    const map = new Map<number, PriceTier[]>();
    for (const t of priceTiers ?? []) {
      const list = map.get(t.productId) ?? [];
      list.push(t);
      map.set(t.productId, list);
    }
    return map;
  }, [priceTiers]);
  // Shop's price for a quantity: the product price, or a cheaper quantity tier once reached
  const listPriceFor = useCallback(
    (product: Product, qty: number) => {
      let price = Number(product.sellPriceLyd) || 0;
      for (const t of tiersByProduct.get(product.id) ?? []) {
        if (qty >= t.minQty && t.priceLyd > 0 && t.priceLyd < price) price = t.priceLyd;
      }
      return price;
    },
    [tiersByProduct],
  );

  const { data: parkedSales } = useQuery<ParkedSale[]>({
    queryKey: ["parked-sales"],
    queryFn: () => apiFetch("/api/parked-sales"),
  });
  const [isParkedOpen, setIsParkedOpen] = useState(false);
  const [convertQuote, setConvertQuote] = useState<{ id: number; totalLyd: number; warehouseId?: number } | null>(null);
  const [convertWarehouseId, setConvertWarehouseId] = useState<number>(1);
  const [convertPaid, setConvertPaid] = useState(0);
  const [convertMethod, setConvertMethod] = useState("CASH");
  const [convertPricing, setConvertPricing] = useState<"quoted" | "current">("quoted");
  const [isConverting, setIsConverting] = useState(false);

  // POS Shift Session & Cash Control
  const [isShiftOpenOpen, setIsShiftOpenOpen] = useState(false);
  const [isCashMoveOpen, setIsCashMoveOpen] = useState(false);
  const [isShiftCloseOpen, setIsShiftCloseOpen] = useState(false);
  const [isSplitPaymentOpen, setIsSplitPaymentOpen] = useState(false);
  const [splitPaymentLines, setSplitPaymentLines] = useState<PaymentLine[] | null>(null);

  const { data: activeSessionData, refetch: refetchActiveSession } = useQuery<{
    session: any;
    liveMetrics: any;
  }>({
    queryKey: ["/api/register/active-session"],
    queryFn: () => apiFetch("/api/register/active-session"),
    refetchInterval: 15000,
  });
  const activeSession = activeSessionData?.session ?? null;
  const liveMetrics = activeSessionData?.liveMetrics ?? null;

  const form = useForm<z.infer<typeof invoiceSchema>>({
    resolver: zodResolver(invoiceSchema),
    defaultValues: { customerId: 0, paymentMethod: "CASH", paidLyd: 0 },
  });

  useEffect(() => {
    if (tab === "pos") setTimeout(() => searchRef.current?.focus(), 100);
  }, [tab]);

  const filteredProducts = useMemo(() => {
    if (!products) return [];
    let result = products;
    if (categoryFilter !== "all")
      result = result.filter((p) => p.category === categoryFilter);
    const q = productSearch.trim().toLowerCase();
    if (q)
      result = result.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)),
      );
    return result;
  }, [products, productSearch, categoryFilter]);

  const filteredInvoices = useMemo(() => {
    if (!invoices) return [];
    const q = invoiceSearch.trim().toLowerCase();
    if (!q) return invoices;
    const cleanQ = q.replace(/^inv0*/i, "");
    return invoices.filter((inv) => {
      const idStr = String(inv.id);
      const barcodeStr = `inv${idStr.padStart(8, "0")}`;
      return (
        idStr.includes(q) ||
        barcodeStr.includes(q) ||
        (cleanQ && idStr === cleanQ) ||
        (inv.customerName ?? "").toLowerCase().includes(q)
      );
    });
  }, [invoices, invoiceSearch]);

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const subtotalLyd = round2(cart.reduce((s, i) => s + i.quantity * i.unitPriceLyd, 0));
  const rawDiscountNum = parseFloat(normalizeNumerals(discountInput || "0"));
  const safeDiscountNum = Number.isFinite(rawDiscountNum) && rawDiscountNum > 0 ? rawDiscountNum : 0;
  const invoiceExtraDiscountLyd = !canGiveDiscount && !isProForma
    ? 0
    : discountMode === "pct"
      ? round2(subtotalLyd * (Math.min(100, safeDiscountNum) / 100))
      : round2(Math.min(subtotalLyd, safeDiscountNum));
  const totalLyd = Math.max(0, round2(subtotalLyd - invoiceExtraDiscountLyd));

  // Total discount across both per-item price drops & whole-invoice discount
  const itemLevelDiscountLyd = round2(
    cart.reduce((s, i) => {
      if (i.packagingId) return s;
      const list = listPriceFor(i.product, i.quantity);
      return s + Math.max(0, list - i.unitPriceLyd) * i.quantity;
    }, 0),
  );
  const combinedDiscountLyd = round2(itemLevelDiscountLyd + invoiceExtraDiscountLyd);

  // A split belongs to one customer, total and amount received.
  const saleCustomer = form.watch("customerId");
  const received = form.watch("paidLyd");
  const splitFor = useRef({ totalLyd, saleCustomer });
  useEffect(() => {
    if (!splitPaymentLines) return;
    const splitPaid = round2(splitPaymentLines.reduce((sum, line) => sum + line.amountLyd, 0));
    if (!cart.length || splitFor.current.totalLyd !== totalLyd ||
        splitFor.current.saleCustomer !== saleCustomer || splitPaid !== round2(Number(received))) {
      setSplitPaymentLines(null);
      form.setValue("paymentMethod", "CASH");
      if (!cart.length || splitFor.current.saleCustomer !== saleCustomer || splitFor.current.totalLyd !== totalLyd) {
        form.setValue("paidLyd", customers?.find(c => c.id === Number(saleCustomer))?.isGeneral ? totalLyd : 0);
      }
    }
  }, [cart.length, totalLyd, saleCustomer, received, form, splitPaymentLines, customers]);

  // Auto-select walk-in customer and keep paidLyd synced with totalLyd for walk-ins
  useEffect(() => {
    if (customers && customers.length > 0) {
      const currentCustId = Number(form.getValues("customerId"));
      if (!currentCustId) {
        const general = customers.find((c) => c.isGeneral) || customers[0];
        if (general) {
          form.setValue("customerId", general.id);
          if (general.isGeneral) {
            form.setValue("paidLyd", Number(totalLyd.toFixed(2)));
          }
        }
      } else {
        const isWalkIn = customers.find((c) => c.id === currentCustId)?.isGeneral;
        if (isWalkIn) {
          form.setValue("paidLyd", Number(totalLyd.toFixed(2)));
        }
      }
    }
  }, [customers, totalLyd, form]);

  const addToCart = useCallback(
      (product: Product, customQty?: number) => {
        const addAmount = customQty !== undefined ? customQty : 1;
        const available = getAvailableStock(product);
        const split = getProductStockSplit(product);
        if (available <= 0) {
          toast({
            variant: "destructive",
            title: isExternalFulfillment ? "نفد الرصيد في المخزن المحدد" : "نفد المخزون في المحل",
            description:
              !isExternalFulfillment && split.externalStock > 0
                ? `"${product.name}" غير متوفر بالمحل — يتوفر ${split.externalStock} في المخزن الخارجي (حوّل للمحل أو بدّل مخزن التسليم)`
                : `"${product.name}" غير متوفر في ${getWarehouseDisplayName(selectedWarehouse)}`,
          });
          return;
        }
        setCart((prev) => {
          const ex = prev.find((i) => i.product.id === product.id && !i.packagingId);
          if (ex) {
              if (ex.quantity + addAmount > available) {
                toast({
                  variant: "destructive",
                  title: "لا يوجد مخزون كافٍ",
                  description: `المتوفر في ${getWarehouseDisplayName(selectedWarehouse)}: ${available}`,
                });
                return prev;
              }
              return prev.map((i) =>
                i.product.id === product.id && !i.packagingId
                  ? {
                    ...i,
                    quantity: Number((i.quantity + addAmount).toFixed(3)),
                    unitPriceLyd: i.manualPrice ? i.unitPriceLyd : listPriceFor(product, i.quantity + addAmount),
                  }
                  : i,
              );
            }
            return [
              ...prev,
              { product, quantity: addAmount, unitPriceLyd: listPriceFor(product, addAmount) },
            ];
          });
      },
        [toast, listPriceFor, getAvailableStock, isExternalFulfillment, selectedWarehouse],
  );

  const addPackagingToCart = useCallback(
    (product: Product, pkg: any, customQty?: number) => {
      const addAmount = customQty !== undefined ? customQty : 1;
      const contained = Number(pkg.containedUnits || 1);
      const neededUnits = addAmount * contained;
      const available = getAvailableStock(product);
      if (neededUnits > available) {
        toast({
          variant: "destructive",
          title: "لا يوجد مخزون كافٍ",
          description: `الرصيد المتاح في ${getWarehouseDisplayName(selectedWarehouse)} (${available}) لا يكفي لصرف ${neededUnits} قطعة`,
        });
        return;
      }

      setCart((prev) => {
        const ex = prev.find((i) => i.packagingId === pkg.id);
        if (ex) {
          const totalUnitsIfAdded = (ex.quantity + addAmount) * contained;
          if (totalUnitsIfAdded > available) {
            toast({ variant: "destructive", title: "لا يوجد مخزون كافٍ" });
            return prev;
          }
          return prev.map((i) =>
            i.packagingId === pkg.id
              ? {
                  ...i,
                  quantity: Number((i.quantity + addAmount).toFixed(3)),
                }
              : i,
          );
        }
        return [
          ...prev,
          {
            product,
            quantity: addAmount,
            unitPriceLyd: Number(pkg.salePriceLyd || 0),
            packagingId: pkg.id,
            packageName: pkg.packageName,
            containedUnits: contained,
          },
        ];
      });
    },
    [toast, getAvailableStock, selectedWarehouse],
  );

  const handleDirectBarcodeScan = useCallback(
    async (rawCode: string) => {
      if (!products || !rawCode.trim()) return;
      const q = normalizeNumerals(rawCode).trim().toLowerCase();

      // 1. Check if the scanned barcode is an invoice barcode (e.g., INV00000001)
      if (q.startsWith("inv") && invoices) {
        const cleanId = q.replace(/^inv0*/i, "");
        const foundInv = invoices.find(
          (inv) =>
            String(inv.id) === cleanId ||
            `inv${String(inv.id).padStart(8, "0")}` === q,
        );
        if (foundInv) {
          setViewInvoiceId(foundInv.id);
          setIsViewOpen(true);
          setProductSearch("");
          toast({
            title: "تم فتح الفاتورة",
            description: `فاتورة رقم #${foundInv.id} — الإجمالي: ${Number(foundInv.totalLyd).toLocaleString("en-US")} د.ل`,
          });
          return;
        }
      }

      // 2. Check if weight scale barcode (e.g. 9900012015004 -> prefix 99, item 12, weight 1.500kg)
      const scalePrefix = (localStorage.getItem("scale_barcode_prefix") || "99").toLowerCase();
      if (q.startsWith(scalePrefix) && q.length >= 12 && /^\d+$/.test(q)) {
        const itemCode = q.substring(scalePrefix.length, scalePrefix.length + 5).replace(/^0+/, "") || "0";
        const weightRaw = q.substring(scalePrefix.length + 5, scalePrefix.length + 10);
        const weightKg = Number(weightRaw) / 1000;
        const scaleMatch = products.find(
          (p) =>
            (p.barcode && p.barcode.toLowerCase() === itemCode.toLowerCase()) ||
            ((p as any).sku && String((p as any).sku).toLowerCase() === itemCode.toLowerCase()) ||
            String(p.id) === itemCode,
        );
        if (scaleMatch && weightKg > 0) {
          addToCart(scaleMatch, weightKg);
          setProductSearch("");
          setTimeout(() => searchRef.current?.focus(), 0);
          setScanFlash(`${scaleMatch.name} (${weightKg} كجم)`);
          setTimeout(() => setScanFlash(null), 1500);
          toast({
            title: `تمت قراءة وزن الميزان: ${scaleMatch.name}`,
            description: `الوزن المقروء: ${weightKg} كجم — الإجمالي: ${(Number(scaleMatch.sellPriceLyd || 0) * weightKg).toFixed(2)} د.ل`,
          });
          return;
        }
      }

      // 3. Exact product barcode check
      const exactBarcode = products.find(
        (p) => p.barcode && p.barcode.toLowerCase() === q,
      );
      if (exactBarcode) {
        addToCart(exactBarcode);
        setProductSearch("");
        setTimeout(() => searchRef.current?.focus(), 0);
        setScanFlash(exactBarcode.name);
        setTimeout(() => setScanFlash(null), 1200);
        return;
      }

      // 4. Multi-packaging barcode check (PRIORITIZED BEFORE SUBSTRING MATCH!)
      try {
        const res: any = await apiFetch(`/api/packagings/by-barcode/${encodeURIComponent(q)}`).catch(() => null);
        if (res?.packaging && res?.product) {
          const enrichedProduct =
            products.find((p) => p.id === res.product.id) ?? res.product;
          addPackagingToCart(enrichedProduct, res.packaging);
          setProductSearch("");
          setTimeout(() => searchRef.current?.focus(), 0);
          setScanFlash(`${res.product.name} [${res.packaging.packageName}]`);
          setTimeout(() => setScanFlash(null), 1200);
          toast({
            title: "تم مسح العبوة بنجاح",
            description: `${res.product.name} — ${res.packaging.packageName} (${res.packaging.salePriceLyd} د.ل)`,
          });
          return;
        }
      } catch {
        // Fall through to substring match
      }

      // 5. Fallback: single matching filtered product
      if (filteredProducts.length === 1) {
        const match = filteredProducts[0];
        addToCart(match);
        setProductSearch("");
        setTimeout(() => searchRef.current?.focus(), 0);
        setScanFlash(match.name);
        setTimeout(() => setScanFlash(null), 1200);
        return;
      }

      toast({
        variant: "destructive",
        title: "لم يُعثر على المنتج أو الفاتورة",
        description: `لا توجد نتيجة مطابقة للرمز: ${rawCode.trim()}`,
      });
    },
    [products, invoices, filteredProducts, addToCart, addPackagingToCart, toast],
  );

  const handleSearchKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== "Enter" || !productSearch.trim()) return;
      void handleDirectBarcodeScan(productSearch.trim());
    },
    [handleDirectBarcodeScan, productSearch],
  );

  // Global rapid keypress listener for hardware barcode scanners (<45ms interval)
  useEffect(() => {
    if (tab !== "pos") return;
    let scannerBuffer = "";
    let lastKeyTimestamp = 0;

    const onGlobalScannerKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      const isSearchFocused = activeEl === searchRef.current;
      const isOtherInput =
        activeEl &&
        !isSearchFocused &&
        (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.isContentEditable);

      const now = Date.now();
      const interval = now - lastKeyTimestamp;
      lastKeyTimestamp = now;

      // Hardware scanners type at extremely high speeds (<45ms per keystroke)
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (interval < 45) {
          scannerBuffer += e.key;
        } else {
          scannerBuffer = e.key;
        }
      }

      if (e.key === "Enter" && scannerBuffer.length >= 3) {
        if (!isOtherInput && !isSearchFocused) {
          e.preventDefault();
          const scannedCode = scannerBuffer;
          scannerBuffer = "";
          void handleDirectBarcodeScan(scannedCode);
        } else {
          scannerBuffer = "";
        }
      }
    };

    window.addEventListener("keydown", onGlobalScannerKeyDown);
    return () => window.removeEventListener("keydown", onGlobalScannerKeyDown);
  }, [tab, handleDirectBarcodeScan]);

  const [isReadingScale, setIsReadingScale] = useState(false);
  const handleReadSerialScale = async (targetItem?: CartItem) => {
    setIsReadingScale(true);
    try {
      let weightKg = 0;
      // 1. Try Electron IPC
      if (getDesktopIpc()) {
        try {
          const ipcRenderer = getDesktopIpc()!;
          const res = await ipcRenderer.invoke("read-scale-weight");
          if (res && res.success && Number(res.weightKg) > 0) {
            weightKg = Number(res.weightKg);
          }
        } catch (e) {
          console.warn("Electron scale IPC error, fallback to HTTP:", e);
        }
      }

      // 2. Fallback to API route
      if (weightKg <= 0) {
        const res: any = await apiFetch("/api/hardware/scale-weight").catch(() => null);
        if (res && Number(res.weightKg) > 0) {
          weightKg = Number(res.weightKg);
        }
      }

      if (weightKg > 0) {
        const candidateItem =
          targetItem ||
          [...cart].reverse().find((i) => (i.product as any).unit === "كيلو جرام");

        if (candidateItem) {
          updateQty(candidateItem.product.id, weightKg, candidateItem.packagingId);
          toast({
            title: "تمت قراءة الوزن من الميزان ⚖️",
            description: `${candidateItem.product.name}: ${weightKg.toFixed(3)} كجم`,
          });
        } else {
          toast({
            title: "تمت قراءة الوزن من الميزان ⚖️",
            description: `الوزن المقروء: ${weightKg.toFixed(3)} كجم (اختر صنفاً يباع بالكيلو جرام لتطبيق الوزن)`,
          });
        }
      } else {
        toast({
          title: "الميزان الإلكتروني",
          description: "تعذر قراءة الوزن تلقائياً (تأكد من توصيل الميزان عبر منفذ RS-232 / USB وثبات الوزن على الصينية)",
        });
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في قراءة الميزان",
        description: err?.message || "تأكد من إعدادات المنفذ التسلسلي للميزان",
      });
    } finally {
      setIsReadingScale(false);
      setTimeout(() => searchRef.current?.focus(), 50);
    }
  };

  const updateQty = (id: number, qty: number, packagingId?: number) => {
    if (isNaN(qty) || qty <= 0) return;
    setCart((p) =>
      p.map((i) =>
        i.product.id === id && i.packagingId === packagingId
          ? {
              ...i,
              quantity: qty,
              unitPriceLyd: i.packagingId
                ? i.unitPriceLyd
                : (i.manualPrice ? i.unitPriceLyd : listPriceFor(i.product, qty)),
            }
          : i,
      ),
    );
  };
  const updatePrice = (id: number, price: number, packagingId?: number) => {
    if (isNaN(price) || price < 0) return;
    setCart((p) =>
      p.map((i) =>
        i.product.id === id && i.packagingId === packagingId
          ? { ...i, unitPriceLyd: price, manualPrice: true }
          : i,
      ),
    );
  };
  const removeFromCart = (id: number, packagingId?: number) =>
    setCart((p) => p.filter((i) => !(i.product.id === id && i.packagingId === packagingId)));

  const onSubmit = (data: z.infer<typeof invoiceSchema>, isProformaSubmit: boolean = false) => {
    if (cart.length === 0) {
      toast({ variant: "destructive", title: "يجب إضافة منتج واحد على الأقل" });
      return;
    }

    if (!isProformaSubmit) {
      if (!activeSession) {
        toast({
          variant: "destructive",
          title: "لا يمكن إتمام البيع بدون وردية مفتوحة",
          description: "يرجى افتتاح وردية نقطة البيع وتسجيل العهدة النقدية للدرج أولاً",
        });
        setIsShiftOpenOpen(true);
        return;
      }
      const walkIn = customers?.find((c) => c.id === Number(data.customerId))?.isGeneral;
      if (walkIn && totalLyd - Number(data.paidLyd || 0) > 0.005) {
        toast({
          variant: "destructive",
          title: "الزبون العام لم يدفع كامل المبلغ",
          description: `المطلوب ${totalLyd.toLocaleString("en-US")} د.ل — المدفوع ${Number(data.paidLyd || 0).toLocaleString("en-US")} د.ل. اضغط F8 للتسديد الكامل، أو اختر عميلاً مسجلاً للبيع بالآجل.`,
        });
        return;
      }
      const scaleFactor = subtotalLyd > 0 && invoiceExtraDiscountLyd > 0 ? totalLyd / subtotalLyd : 1;
      for (const item of cart) {
        const factor = item.containedUnits && item.containedUnits > 0 ? item.containedUnits : 1;
        const baseMin = Number((item.product as any).minSellPriceLyd || 0);
        const minSell = baseMin > 0 ? Math.round(baseMin * (item.packagingId ? factor : 1) * 100) / 100 : 0;
        const effectiveUnit = item.unitPriceLyd * scaleFactor;
        if (minSell > 0 && effectiveUnit < minSell - 0.01) {
          toast({
            variant: "destructive",
            title: "تجاوز الحد الأدنى للبيع",
            description: `سعر بيع "${item.product.name}" بعد الخصم (${effectiveUnit.toFixed(2)} د.ل) أقل من الحد الأدنى (${minSell.toLocaleString("en-US")} د.ل)`,
          });
          return;
        }
      }
    }

    setIsProForma(isProformaSubmit);
    submitInvoice(data, isProformaSubmit, false);
  };

  const submitInvoice = (
    data: z.infer<typeof invoiceSchema>,
    isProformaSubmit: boolean,
    overrideCreditLimit: boolean,
  ) => {
    if (cartBusyRef.current) return;
    cartBusyRef.current = true;
    createMutation.mutate(
      {
        data: {
          ...data,
          exchangeRate: activeSaleRate,
          type: isProformaSubmit ? "Proforma" : "Standard",
          overrideCreditLimit,
          discountMode,
          discountPct: discountMode === "pct" ? Math.min(100, safeDiscountNum) : 0,
          invoiceDiscountLyd: invoiceExtraDiscountLyd,
          sessionId: activeSession?.id,
          vaultId: activeSession?.vaultId,
          warehouseId: selectedWarehouseId || 1,
          payments:
            splitPaymentLines && splitPaymentLines.length > 0
              ? splitPaymentLines
              : undefined,
          items: cart.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
            unitPriceLyd: i.unitPriceLyd,
            packagingId: i.packagingId,
            containedUnits: i.containedUnits,
          })),
        } as any,
      },
      {
        onSettled: () => {
          cartBusyRef.current = false;
        },
        onSuccess: (inv: any) => {
          toast({
            title: isProformaSubmit ? "تم إصدار عرض السعر" : "تم إصدار الفاتورة بنجاح",
            description: `الفاتورة رقم #${inv.id}${Number(inv.discountLyd) > 0 ? ` — خصم ${Number(inv.discountLyd).toLocaleString("en-US")} د.ل` : ""}`,
          });
          setLastInvoiceId(inv.id);
          setCart([]);
          setDiscountInput("");
          setDiscountMode("lyd");
          setProductSearch("");
          setSplitPaymentLines(null);
          form.reset();
          invalidateDebtQueries(inv?.customerId ?? Number(form.getValues("customerId")));
          invalidateAllStockQueries(queryClient);
          void refetchActiveSession();
          setIsPrintOpen(true);
        },
        onError: (err: any) => {
          const code = err?.data?.code;
          if (code === "CREDIT_LIMIT" && isAdmin) {
            setCreditOverrideDialog({
              isOpen: true,
              message: `${err.data.error}\n\nهل تريد تجاوز حد الائتمان وإتمام البيع؟`,
              onConfirm: () => {
                setCreditOverrideDialog(null);
                submitInvoice(data, isProformaSubmit, true);
              },
            });
            return;
          }
          if (code === "DISCOUNT_NOT_ALLOWED" || code === "INSUFFICIENT_STOCK") {
            // Prices/stock may have changed (e.g. a new dollar rate): refresh them
            queryClient.invalidateQueries({ queryKey: getListProductsQueryKey() });
            queryClient.invalidateQueries({ queryKey: ["price-tiers"] });
          }
          toast({
            variant: "destructive",
            title: code === "CREDIT_LIMIT" ? "تجاوز حد الائتمان" : "خطأ",
            description: err?.data?.error || "تعذر إنشاء الفاتورة",
          });
        },
      },
    );
  };

  /* ── Park / recall ── */
  const parkSale = async () => {
    if (cart.length === 0) {
      toast({ variant: "destructive", title: "السلة فارغة" });
      return;
    }
    if (cartBusyRef.current) return;
    cartBusyRef.current = true;
    const customerId = Number(form.getValues("customerId")) || null;
    const customerName = customers?.find((c) => c.id === customerId)?.name;
    try {
      await apiFetch("/api/parked-sales", {
        method: "POST",
        body: JSON.stringify({
          label: customerName ?? `بيع معلق ${new Date().toLocaleTimeString("ar-LY", { hour: "2-digit", minute: "2-digit" })}`,
          customerId,
          cart: cart.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
            unitPriceLyd: i.unitPriceLyd,
            packagingId: i.packagingId,
            packageName: i.packageName,
            containedUnits: i.containedUnits,
          })),
        }),
      });
      setCart([]);
      setSplitPaymentLines(null);
      setDiscountInput("");
      setDiscountMode("lyd");
      form.reset();
      queryClient.invalidateQueries({ queryKey: ["parked-sales"] });
      toast({ title: "تم تعليق البيع", description: "يمكنك استرجاعه لاحقاً (F6)" });
      setTimeout(() => searchRef.current?.focus(), 50);
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err?.data?.error ?? "تعذر تعليق البيع" });
    } finally {
      cartBusyRef.current = false;
    }
  };

  const doRecallSale = async (parked: ParkedSale) => {
    const restored: CartItem[] = [];
    let missing = 0;
    for (const line of parked.cart) {
      const product = products?.find((p) => p.id === line.productId);
      if (!product) {
        missing++;
        continue;
      }
      const list = listPriceFor(product, line.quantity);
      restored.push({
        product,
        quantity: line.quantity,
        unitPriceLyd: line.unitPriceLyd,
        // A package keeps its own price; the piece price list does not apply to it
        ...(line.packagingId
          ? { packagingId: line.packagingId, packageName: line.packageName, containedUnits: line.containedUnits }
          : { manualPrice: Math.abs(line.unitPriceLyd - list) > 0.005 }),
      });
    }
    setSplitPaymentLines(null);
    setCart(restored);
    setDiscountInput("");
    setDiscountMode("lyd");
    form.reset({ customerId: parked.customerId ?? 0, paymentMethod: "CASH", paidLyd: 0 });
    try {
      await apiFetch(`/api/parked-sales/${parked.id}`, { method: "DELETE" });
    } catch {
      // Already recalled elsewhere: the cart is restored anyway
    }
    queryClient.invalidateQueries({ queryKey: ["parked-sales"] });
    setIsParkedOpen(false);
    setTab("pos");
    if (missing) {
      toast({ variant: "destructive", title: "بعض الأصناف لم تعد موجودة", description: `تم تجاهل ${missing} صنف` });
    }
    setTimeout(() => searchRef.current?.focus(), 50);
  };

  const recallSale = async (parked: ParkedSale) => {
    if (cart.length > 0) {
      setPendingRecall(parked);
      return;
    }
    await doRecallSale(parked);
  };

  const deleteParked = async (id: number) => {
    setDeleteParkedId(id);
  };

  const confirmDeleteParked = async () => {
    if (!deleteParkedId) return;
    await apiFetch(`/api/parked-sales/${deleteParkedId}`, { method: "DELETE" }).catch(() => { });
    queryClient.invalidateQueries({ queryKey: ["parked-sales"] });
    setDeleteParkedId(null);
  };

  /* ── Quote → sale ── */
  const submitConvert = async (override = false): Promise<void> => {
    if (!convertQuote) return;
    setIsConverting(true);
    try {
      const res: any = await apiFetch(`/api/invoices/${convertQuote.id}/convert`, {
        method: "POST",
        body: JSON.stringify({
          paidLyd: convertPaid,
          paymentMethod: convertMethod,
          pricing: convertPricing,
          warehouseId: convertWarehouseId || 1,
          overrideCreditLimit: override,
        }),
      });
      toast({ title: "تم تحويل عرض السعر إلى فاتورة بيع", description: `الفاتورة #${res.id} — ${Number(res.totalLyd).toLocaleString("en-US")} د.ل` });
      setConvertQuote(null);
      setIsViewOpen(false);
      invalidateDebtQueries();
      queryClient.invalidateQueries({ queryKey: getGetInvoiceQueryKey(res.id) });
      invalidateAllStockQueries(queryClient);
      setLastInvoiceId(res.id);
      setIsPrintOpen(true);
    } catch (err: any) {
      if (err?.data?.code === "CREDIT_LIMIT" && isAdmin && !override) {
        setCreditOverrideDialog({
          isOpen: true,
          message: `${err.data.error}\n\nهل تريد تجاوز حد الائتمان؟`,
          onConfirm: () => {
            setCreditOverrideDialog(null);
            void submitConvert(true);
          },
        });
      } else {
        toast({ variant: "destructive", title: "تعذر التحويل", description: err?.data?.error });
      }
    } finally {
      setIsConverting(false);
    }
  };
  const openConvert = (inv: { id: number; totalLyd: number; warehouseId?: number }) => {
    setConvertQuote({ id: inv.id, totalLyd: Number(inv.totalLyd), warehouseId: inv.warehouseId });
    setConvertWarehouseId(Number(inv.warehouseId || selectedWarehouseId || 1));
    setConvertPaid(Number(inv.totalLyd));
    setConvertMethod("CASH");
    setConvertPricing("quoted");
  };

  const handleManualKickDrawer = async () => {
    const printerName = localStorage.getItem("receipt_printer") || "";
    const ipcRenderer = getDesktopIpc();
    if (!ipcRenderer) {
      toast({
        variant: "destructive",
        title: "تعذر فتح الدرج",
        description: "فتح درج النقدية متاح فقط في تطبيق سطح المكتب المتصل بطابعة الإيصالات.",
      });
      return;
    }
    try {
      const res = await ipcRenderer.invoke("kick-cash-drawer", { printerName });
      if (res && res.success) {
        toast({ title: "تم فتح درج النقدية ⚡" });
        return;
      }
      toast({
        variant: "destructive",
        title: "تعذر فتح الدرج",
        description: res?.error || "تأكد من توصيل طابعة الإيصالات واختيارها في الإعدادات.",
      });
    } catch (err: any) {
      toast({ variant: "destructive", title: "تعذر فتح الدرج", description: err?.message || "خطأ غير معروف" });
    }
  };

  /* ── Keyboard shortcuts (POS) ── */
  const shortcutsRef = useRef<{ [k: string]: () => void }>({});
  shortcutsRef.current = {
    F2: () => searchRef.current?.focus(),
    F4: () => void parkSale(),
    F6: () => setIsParkedOpen(true),
    F7: () => setIsCashMoveOpen(true),
    F8: () => form.setValue("paidLyd", totalLyd),
    F9: () => void form.handleSubmit((data) => onSubmit(data, false))(),
    F10: () => void handleManualKickDrawer(),
    F12: () => setIsShiftCloseOpen(true),
  };
  useEffect(() => {
    if (tab !== "pos") return;
    const onKey = (e: KeyboardEvent) => {
      const fn = shortcutsRef.current[e.key];
      if (fn) {
        e.preventDefault();
        // With a dialog open the cashier is not looking at the cart: never sell, park or pay it from behind
        if (["F4", "F8", "F9"].includes(e.key) && document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
        fn();
      } else if (e.key === "Escape" && document.activeElement === searchRef.current) {
        setProductSearch("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab]);

  const handleDelete = (id: number) => {
    setDeleteInvoiceId(id);
  };

  const confirmDeleteInvoice = () => {
    if (!deleteInvoiceId) return;
    const targetInv = invoices?.find((x: any) => x.id === deleteInvoiceId);
    deleteMutation.mutate(
      { id: deleteInvoiceId },
      {
        onSuccess: () => {
          toast({ title: "تم حذف الفاتورة" });
          invalidateDebtQueries(targetInv?.customerId);
          invalidateAllStockQueries(queryClient);
          setDeleteInvoiceId(null);
        },
        onError: () => {
          setDeleteInvoiceId(null);
        },
      },
    );
  };

  const loadReturnItems = async () => {
    const idNum = parseInt(returnInvoiceId);
    if (isNaN(idNum)) return;
    try {
      const inv: any = await apiFetch(`/api/invoices/${idNum}`);
      const items = (inv.items || [])
        .map((item: any) => ({
          itemId: item.id,
          returnQty: 0,
          max:
            Math.round((item.quantity - item.returnedQuantity) * 1000) / 1000,
          name: item.productName,
          price: item.unitPriceLyd,
          unit: item.productUnit ?? "قطعة",
        }))
        .filter((i: any) => i.max > 0);
      if (!items.length) {
        toast({
          variant: "destructive",
          title: "لا توجد منتجات قابلة للإرجاع",
        });
        return;
      }
      setReturnInvoiceInfo({
        customerName: inv.customerName,
        createdAt: inv.createdAt,
      });
      setReturnItems(items);
    } catch {
      toast({ variant: "destructive", title: "فاتورة غير موجودة" });
    }
  };

  const submitReturn = async () => {
    const toReturn = returnItems.filter((i) => i.returnQty > 0);
    if (!toReturn.length) {
      toast({ variant: "destructive", title: "لم تحدد أي كمية للإرجاع" });
      return;
    }
    try {
      const res: any = await apiFetch(
        `/api/invoices/${returnInvoiceId}/returns`,
        {
          method: "POST",
          body: JSON.stringify({
            items: toReturn.map((i) => ({
              itemId: i.itemId,
              returnQty: i.returnQty,
            })),
          }),
        },
      );
      toast({
        title: "تم تسجيل المرتجعات",
        description: `قيمة المرتجع ${Number(res.returnedValueLyd ?? res.refundedLyd).toLocaleString("en-US")} د.ل — المبلغ المسترد نقداً ${Number(res.refundedLyd).toLocaleString("en-US")} د.ل`,
      });
      setIsReturnOpen(false);
      setReturnInvoiceId("");
      setReturnItems([]);
      setReturnInvoiceInfo(null);
      invalidateDebtQueries();
      invalidateAllStockQueries(queryClient);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err?.data?.error,
      });
    }
  };

  const handlePrintInvoice = (format: "a4" | "receipt") => {
    setPrintFormat(format);
    setTimeout(async () => {
      const printerName =
        format === "receipt"
          ? (localStorage.getItem("receipt_printer") || (companySettings as any)?.receipt_printer || "")
          : (localStorage.getItem("a4_printer") || (companySettings as any)?.a4_printer || "Microsoft Print to PDF");

      if (getDesktopIpc()) {
        try {
          const ipcRenderer = getDesktopIpc()!;
          const printEl = document.getElementById("print-invoice");
          if (printEl) {
            const htmlContent = `<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"/><title>طباعة فاتورة</title><style>*{box-sizing:border-box;}body{font-family:Cairo,sans-serif;margin:0 auto;padding:0;${format === "receipt" ? "width:70mm;max-width:70mm;text-align:center;overflow:hidden;" : ""}}hr{border:none;border-top:1px dashed #000;margin:6px 0;}table{width:100%;border-collapse:collapse;table-layout:fixed;}th,td{padding:3px 2px;text-align:right;font-size:11px;word-wrap:break-word;overflow-wrap:break-word;}</style></head><body>${printEl.innerHTML}</body></html>`;
            const copies = Math.max(1, Number(localStorage.getItem("print_copies") || (companySettings as any)?.print_copies || 1));
            const autoCut = localStorage.getItem("auto_cut_paper") !== "0" && (companySettings as any)?.auto_cut_paper !== 0;

            const lastRes = await ipcRenderer.invoke("print-silent", {
              printerName,
              htmlContent,
              format,
              copies,
              autoCut,
            });

            const isProformaInv = printInvoiceData?.type === "Proforma" || isProForma;
            const autoDrawerEnabled = localStorage.getItem("auto_cash_drawer") !== "0" && (companySettings as any)?.auto_cash_drawer !== 0;
            if (format === "receipt" && !isProformaInv && autoDrawerEnabled) {
              try {
                await ipcRenderer.invoke("kick-cash-drawer", { printerName });
              } catch (kickErr) {
                console.warn("Auto kick-cash-drawer failed:", kickErr);
              }
            }

              if (lastRes && lastRes.success) {
                toast({
                  title: format === "receipt" ? "تمت طباعة الفاتورة 80مم تلقائياً" : "تمت طباعة فاتورة A4 بنجاح",
                  description: `عبر الطابعة المحددة في الأجهزة الطرفية: ${printerName}${copies > 1 ? ` (${copies} نسخ)` : ""}`,
                });
                return;
              } else if (lastRes && !lastRes.success && lastRes.needsDriver) {
                toast({
                  variant: "destructive",
                  title: "تنبيه طابعة POS-80 عبر USB",
                  description: lastRes.message,
                });
              }
            }
          } catch (e) {
            console.warn("Electron print failed, falling back to browser print", e);
          }
        }

      window.print();
      }, 180);
  };

  const printInvoiceData = printInvoice as any;
  const viewInvoiceData = viewInvoice as any;

  return (
    <div className="flex flex-col flex-1 min-h-0 rounded-xl border bg-card shadow-xs overflow-hidden">
      {/* Print-only invoice — hidden on screen */}
      {printInvoiceData && (
        <div className={`print-only ${printFormat === "receipt" ? "print-receipt-mode" : "print-a4-mode"}`} id="print-invoice">
          {printFormat === "receipt" ? (
            /* 80mm RECEIPT LAYOUT */
            <div
              style={{
                fontFamily: "Cairo, sans-serif",
                direction: "rtl",
                padding: "1mm 3mm",
                maxWidth: "70mm",
                width: "70mm",
                margin: "0 auto",
                color: "#000",
                boxSizing: "border-box",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  textAlign: "center",
                  borderBottom: "1px dashed #000",
                  paddingBottom: "8px",
                  marginBottom: "8px",
                }}
              >
                {companySettings?.logo_url && (
                  <div
                    style={{
                      display: "flex",
                      justifyContent:
                        companySettings.logo_position === "right"
                          ? "flex-start"
                          : companySettings.logo_position === "left"
                          ? "flex-end"
                          : "center",
                      marginBottom: "6px",
                      width: "100%",
                    }}
                  >
                    <img
                      src={companySettings.logo_url}
                      alt="logo"
                      style={{
                        width: companySettings.logo_width ? `${Math.min(companySettings.logo_width, 240)}px` : "100px",
                        maxWidth: "100%",
                        maxHeight: "80px",
                        objectFit: "contain",
                      }}
                    />
                  </div>
                )}
                {companySettings?.name && (
                  <h2
                    style={{
                      margin: "0 0 2px 0",
                      fontSize: "16px",
                      fontWeight: "bold",
                    }}
                  >
                    {companySettings.name}
                  </h2>
                )}
                {companySettings?.address && (
                  <p style={{ margin: "2px 0", fontSize: "11px" }}>
                    {companySettings.address}
                  </p>
                )}
                {companySettings?.phone && (
                  <p style={{ margin: "2px 0", fontSize: "11px" }}>
                    {companySettings.phone}
                  </p>
                )}
                <div
                  style={{
                    borderTop: "1px dashed #000",
                    marginTop: "6px",
                    paddingTop: "6px",
                  }}
                >
                  <p
                    style={{
                      margin: "2px 0",
                      fontSize: "14px",
                      fontWeight: "bold",
                    }}
                  >
                    {printInvoiceData?.type === "Proforma" ? "فاتورة مبدئية" : "فاتورة مبيعات"}
                  </p>
                  <p style={{ margin: "2px 0", fontSize: "11px" }}>
                    رقم الفاتورة: #{printInvoiceData.id}
                  </p>
                  <p style={{ margin: "2px 0", fontSize: "11px" }}>
                    {new Date(printInvoiceData.createdAt).toLocaleString(
                      "ar-LY",
                    )}
                  </p>
                </div>
              </div>
              <div style={{ fontSize: "12px", marginBottom: "8px" }}>
                <p style={{ margin: "2px 0" }}>
                  <strong>العميل:</strong> {printInvoiceData.customerName}
                </p>
                <p style={{ margin: "2px 0" }}>
                  <strong>الدفع:</strong>{" "}
                  {paymentLabel(printInvoiceData.paymentMethod)}
                </p>
              </div>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "12px",
                  marginBottom: "8px",
                }}
              >
                <thead>
                  <tr style={{ borderBottom: "1px solid #000" }}>
                    <th
                      style={{
                        textAlign: "right",
                        padding: "2px 0",
                        width: "45%",
                      }}
                    >
                      المنتج
                    </th>
                    <th
                      style={{
                        textAlign: "center",
                        padding: "2px 0",
                        width: "15%",
                      }}
                    >
                      كمية
                    </th>
                    <th
                      style={{
                        textAlign: "left",
                        padding: "2px 0",
                        width: "40%",
                      }}
                    >
                      السعر
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(printInvoiceData.items || []).map((item: any) => (
                    <tr key={item.id}>
                      <td style={{ padding: "4px 0", verticalAlign: "top" }}>
                        {item.productName}
                      </td>
                      <td
                        style={{
                          textAlign: "center",
                          padding: "4px 0",
                          verticalAlign: "top",
                        }}
                      >
                        {item.quantity}
                      </td>
                      <td
                        style={{
                          textAlign: "left",
                          padding: "4px 0",
                          verticalAlign: "top",
                        }}
                      >
                        {(item.quantity * item.unitPriceLyd).toLocaleString(
                          "ar-LY",
                          { maximumFractionDigits: 2 },
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div
                style={{
                  borderTop: "1px dashed #000",
                  paddingTop: "6px",
                  fontSize: "14px",
                }}
              >
                {Number(printInvoiceData.discountLyd || 0) > 0.005 && (
                  <>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: "12px",
                        marginBottom: "2px",
                      }}
                    >
                      <span>المجموع قبل الخصم:</span>
                      <span>
                        {(
                          Number(printInvoiceData.totalLyd || 0) +
                          Number(printInvoiceData.discountLyd || 0)
                        ).toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
                        د.ل
                      </span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: "12px",
                        fontWeight: "bold",
                        marginBottom: "3px",
                      }}
                    >
                      <span>الخصم:</span>
                      <span>
                        -{Number(printInvoiceData.discountLyd).toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
                        د.ل
                      </span>
                    </div>
                  </>
                )}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontWeight: "bold",
                    marginBottom: "2px",
                  }}
                >
                  <span>الإجمالي:</span>
                  <span>
                    {Number(printInvoiceData.totalLyd).toLocaleString("en-US")}{" "}
                    د.ل
                  </span>
                </div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "12px",
                  }}
                >
                  <span>المدفوع:</span>
                  <span>
                    {Number(printInvoiceData.paidLyd).toLocaleString("en-US")}{" "}
                    د.ل
                  </span>
                </div>
                {Number(printInvoiceData.totalLyd) -
                  Number(printInvoiceData.paidLyd) >
                  0 && (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontWeight: "bold",
                        marginTop: "2px",
                      }}
                    >
                      <span>المتبقي:</span>
                      <span>
                        {(
                          Number(printInvoiceData.totalLyd) -
                          Number(printInvoiceData.paidLyd)
                        ).toLocaleString("en-US")}{" "}
                        د.ل
                      </span>
                    </div>
                  )}
              </div>
              <div
                style={{
                  textAlign: "center",
                  marginTop: "12px",
                  paddingTop: "8px",
                  borderTop: "1px dashed #000",
                }}
              >
                <ReactBarcode
                  value={`INV${String(printInvoiceData.id).padStart(8, "0")}`}
                  width={1.4}
                  height={32}
                  fontSize={10}
                  margin={0}
                  displayValue={true}
                />
                <div style={{ fontSize: "12px", marginTop: "6px" }}>
                  {companySettings?.footer_note || "شكراً لتعاملكم معنا"}
                </div>
              </div>
            </div>
          ) : (
            /* A4 INVOICE LAYOUT */
            <div
              style={{
                fontFamily: "Cairo, sans-serif",
                direction: "rtl",
                padding: "0",
                width: "100%",
                margin: "0 auto",
                color: "#000",
                boxSizing: "border-box",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "2px solid #000",
                  paddingBottom: "10px",
                  marginBottom: "10px",
                  gap: "12px",
                }}
              >
                <div style={{ flex: "1", textAlign: "right" }}>
                  {companySettings?.logo_url && companySettings.logo_position === "right" && (
                    <div style={{ display: "flex", justifyContent: "flex-start", marginBottom: "6px" }}>
                      <img
                        src={companySettings.logo_url}
                        alt="logo"
                        style={{
                          width: companySettings.logo_width ? `${companySettings.logo_width}px` : "120px",
                          maxWidth: "280px",
                          maxHeight: "90px",
                          objectFit: "contain",
                        }}
                      />
                    </div>
                  )}
                  {companySettings?.name && (
                    <h2
                      style={{
                        margin: "0 0 2px 0",
                        fontSize: "16px",
                        fontWeight: "bold",
                      }}
                    >
                      {companySettings.name}
                    </h2>
                  )}
                  {companySettings?.address && (
                    <p
                      style={{
                        margin: "1px 0",
                        fontSize: "14px",
                        color: "#555",
                      }}
                    >
                      {companySettings.address}
                    </p>
                  )}
                  {companySettings?.phone && (
                    <p
                      style={{
                        margin: "1px 0",
                        fontSize: "14px",
                        color: "#555",
                      }}
                    >
                      {companySettings.phone}
                    </p>
                  )}
                  {companySettings?.email && (
                    <p
                      style={{
                        margin: "1px 0",
                        fontSize: "14px",
                        color: "#555",
                      }}
                    >
                      {companySettings.email}
                    </p>
                  )}
                </div>

                {companySettings?.logo_url && (companySettings.logo_position === "center" || !companySettings.logo_position) && (
                  <div style={{ flex: "1", display: "flex", justifyContent: "center", alignItems: "center" }}>
                    <img
                      src={companySettings.logo_url}
                      alt="logo"
                      style={{
                        width: companySettings.logo_width ? `${companySettings.logo_width}px` : "120px",
                        maxWidth: "280px",
                        maxHeight: "90px",
                        objectFit: "contain",
                      }}
                    />
                  </div>
                )}

                <div style={{ textAlign: "left", flex: "1" }}>
                  {companySettings?.logo_url && companySettings.logo_position === "left" && (
                    <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "6px" }}>
                      <img
                        src={companySettings.logo_url}
                        alt="logo"
                        style={{
                          width: companySettings.logo_width ? `${companySettings.logo_width}px` : "120px",
                          maxWidth: "280px",
                          maxHeight: "90px",
                          objectFit: "contain",
                        }}
                      />
                    </div>
                  )}
                  <h1
                    style={{
                      margin: "0 0 4px 0",
                      fontSize: "16px",
                      fontWeight: "bold",
                      color: "#111",
                    }}
                  >
                    {printInvoiceData?.type === "Proforma" ? "فاتورة مبدئية" : "فاتورة مبيعات"}
                  </h1>
                  <p style={{ margin: "1px 0", fontSize: "14px" }}>
                    <strong>رقم الفاتورة:</strong> #{printInvoiceData.id}
                  </p>
                  <p style={{ margin: "1px 0", fontSize: "14px" }}>
                    <strong>التاريخ:</strong>{" "}
                    {new Date(printInvoiceData.createdAt).toLocaleDateString(
                      "ar-LY",
                    )}
                  </p>
                  <p style={{ margin: "1px 0", fontSize: "14px" }}>
                    <strong>الوقت:</strong>{" "}
                    {new Date(printInvoiceData.createdAt).toLocaleTimeString(
                      "ar-LY",
                    )}
                  </p>
                </div>
              </div>

              <div
                style={{ display: "flex", gap: "10px", marginBottom: "10px" }}
              >
                <div
                  style={{
                    flex: 1,
                    backgroundColor: "#f9f9f9",
                    padding: "6px",
                    borderRadius: "4px",
                    border: "1px solid #ddd",
                  }}
                >
                  <h3
                    style={{
                      margin: "0 0 4px 0",
                      fontSize: "14px",
                      fontWeight: "bold",
                      borderBottom: "1px solid #ccc",
                      paddingBottom: "2px",
                    }}
                  >
                    بيانات العميل
                  </h3>
                  <p style={{ margin: "2px 0", fontSize: "14px" }}>
                    <strong>الاسم:</strong> {printInvoiceData.customerName}
                  </p>
                </div>
                <div
                  style={{
                    flex: 1,
                    backgroundColor: "#f9f9f9",
                    padding: "6px",
                    borderRadius: "4px",
                    border: "1px solid #ddd",
                  }}
                >
                  <h3
                    style={{
                      margin: "0 0 4px 0",
                      fontSize: "14px",
                      fontWeight: "bold",
                      borderBottom: "1px solid #ccc",
                      paddingBottom: "2px",
                    }}
                  >
                    تفاصيل الدفع
                  </h3>
                  <p style={{ margin: "2px 0", fontSize: "14px" }}>
                    <strong>طريقة الدفع:</strong>{" "}
                    {paymentLabel(printInvoiceData.paymentMethod)}
                  </p>
                  <p style={{ margin: "2px 0", fontSize: "14px" }}>
                    <strong>حالة الفاتورة:</strong>{" "}
                    {statusLabel(printInvoiceData.status ?? "")}
                  </p>
                </div>
              </div>

              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "14px",
                  marginBottom: "10px",
                }}
              >
                <thead>
                  <tr
                    style={{
                      backgroundColor: "#f0f0f0",
                      borderBottom: "2px solid #000",
                    }}
                  >
                    <th
                      style={{
                        textAlign: "right",
                        padding: "4px",
                        border: "1px solid #ddd",
                      }}
                    >
                      المنتج
                    </th>
                    <th
                      style={{
                        textAlign: "center",
                        padding: "4px",
                        border: "1px solid #ddd",
                        width: "80px",
                      }}
                    >
                      الكمية
                    </th>
                    <th
                      style={{
                        textAlign: "left",
                        padding: "4px",
                        border: "1px solid #ddd",
                        width: "100px",
                      }}
                    >
                      سعر الوحدة
                    </th>
                    <th
                      style={{
                        textAlign: "left",
                        padding: "4px",
                        border: "1px solid #ddd",
                        width: "110px",
                      }}
                    >
                      الإجمالي
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(printInvoiceData.items || []).map((item: any) => (
                    <tr key={item.id}>
                      <td style={{ padding: "4px", border: "1px solid #ddd" }}>
                        {item.productName}
                      </td>
                      <td
                        style={{
                          textAlign: "center",
                          padding: "4px",
                          border: "1px solid #ddd",
                        }}
                      >
                        {item.quantity}
                      </td>
                      <td
                        style={{
                          textAlign: "left",
                          padding: "4px",
                          border: "1px solid #ddd",
                        }}
                      >
                        {Number(item.unitPriceLyd).toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل
                      </td>
                      <td
                        style={{
                          textAlign: "left",
                          padding: "4px",
                          border: "1px solid #ddd",
                        }}
                      >
                        {(item.quantity * item.unitPriceLyd).toLocaleString(
                          "ar-LY",
                          { maximumFractionDigits: 2 },
                        )}{" "}
                        د.ل
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <div style={{ width: "260px" }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      padding: "4px 6px",
                      fontSize: "14px",
                      borderBottom: "1px solid #eee",
                    }}
                  >
                    <span>
                      {Number(printInvoiceData.discountLyd || 0) > 0.005
                        ? "المجموع قبل الخصم:"
                        : "المجموع الفرعي:"}
                    </span>
                    <span>
                      {(
                        Number(printInvoiceData.totalLyd || 0) +
                        Number(printInvoiceData.discountLyd || 0)
                      ).toLocaleString("ar-LY", { maximumFractionDigits: 2 })}{" "}
                      د.ل
                    </span>
                  </div>
                  {Number(printInvoiceData.discountLyd || 0) > 0.005 && (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        padding: "4px 6px",
                        fontSize: "14px",
                        color: "#b91c1c",
                        fontWeight: "bold",
                        borderBottom: "1px solid #eee",
                      }}
                    >
                      <span>الخصم:</span>
                      <span>
                        -{Number(printInvoiceData.discountLyd).toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
                        د.ل
                      </span>
                    </div>
                  )}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      padding: "6px",
                      fontSize: "16px",
                      fontWeight: "bold",
                      backgroundColor: "#f9f9f9",
                      border: "1px solid #ddd",
                      marginTop: "2px",
                    }}
                  >
                    <span>الإجمالي:</span>
                    <span>
                      {Number(printInvoiceData.totalLyd).toLocaleString(
                        "ar-LY",
                      )}{" "}
                      د.ل
                    </span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      padding: "4px 6px",
                      fontSize: "14px",
                      color: "#555",
                    }}
                  >
                    <span>المدفوع:</span>
                    <span>
                      {Number(printInvoiceData.paidLyd).toLocaleString("en-US")}{" "}
                      د.ل
                    </span>
                  </div>
                  {Number(printInvoiceData.totalLyd) -
                    Number(printInvoiceData.paidLyd) >
                    0 && (
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          padding: "4px 6px",
                          fontSize: "14px",
                          color: "#c00",
                          fontWeight: "bold",
                        }}
                      >
                        <span>المتبقي:</span>
                        <span>
                          {(
                            Number(printInvoiceData.totalLyd) -
                            Number(printInvoiceData.paidLyd)
                          ).toLocaleString("en-US")}{" "}
                          د.ل
                        </span>
                      </div>
                    )}
                </div>
              </div>

              <div
                style={{
                  marginTop: "15px",
                  paddingTop: "10px",
                  borderTop: "2px solid #000",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-end",
                }}
              >
                <div>
                  <div style={{ fontSize: "14px", color: "#444" }}>
                    {companySettings?.footer_note || "شكراً لتعاملكم معنا"}
                  </div>
                </div>
                <div style={{ textAlign: "left" }}>
                  <ReactBarcode
                    value={`INV${String(printInvoiceData.id).padStart(8, "0")}`}
                    width={2}
                    height={30}
                    fontSize={12}
                    margin={0}
                    displayValue={true}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab Bar */}
      <div className="flex items-center gap-3 px-4 py-2.5 border-b bg-card no-print shrink-0 flex-wrap">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-extrabold text-foreground tracking-tight">المبيعات</h1>
          <div className="inline-flex items-center p-1 rounded-lg bg-muted border border-border/70">
            <button
              type="button"
              onClick={() => setTab("pos")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                tab === "pos"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              نقطة البيع
            </button>
            <button
              type="button"
              onClick={() => setTab("history")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                tab === "history"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <History className="h-3.5 w-3.5" />
              سجل الفواتير
              {invoices && invoices.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[11px] bg-background/20 tabular-nums">
                  {invoices.length}
                </span>
              )}
            </button>
          </div>
        </div>
        <div className="mr-auto flex items-center gap-2 flex-wrap">
          {/* USD Exchange Rate Quick Button */}
          <button
            type="button"
            onClick={() => {
              setNewUsdRate(String((companySettings as any)?.usd_exchange_rate || usdRate || 7.0));
              setIsUsdRateOpen(true);
            }}
            disabled={!canChangeRate}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-300/80 dark:border-amber-700/70 bg-amber-500/10 enabled:hover:bg-amber-500/20 text-amber-900 dark:text-amber-200 transition-colors font-semibold text-xs enabled:cursor-pointer group"
            title={canChangeRate ? "انقر لتعديل سعر صرف الدولار وتحديث أسعار المنتجات" : "سعر صرف الدولار الحالي"}
          >
            <Coins className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="hidden lg:inline">سعر الصرف:</span>
            <span className="font-bold text-amber-800 dark:text-amber-300 tabular-nums" dir="ltr">
              1$ = {usdRate} د.ل
            </span>
          </button>

          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 h-8 text-xs"
            onClick={() => void parkSale()}
            disabled={cart.length === 0}
            title="تعليق البيع الحالي (F4)"
          >
            <PauseCircle className="h-3.5 w-3.5" />
            تعليق
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 h-8 text-xs"
            onClick={() => setIsParkedOpen(true)}
            title="المبيعات المعلقة (F6)"
          >
            <PlayCircle className="h-3.5 w-3.5" />
            المعلقة
            {(parkedSales?.length ?? 0) > 0 && (
              <Badge variant="secondary" className="text-xs py-0 px-1.5 tabular-nums">{parkedSales!.length}</Badge>
            )}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 h-8 text-xs"
            onClick={() => {
              setIsReturnOpen(true);
              setReturnItems([]);
              setReturnInvoiceId("");
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            إرجاع
          </Button>
          {lastInvoiceId && (
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 h-8 text-xs"
              onClick={() => setIsPrintOpen(true)}
            >
              <Printer className="h-3.5 w-3.5" />
              آخر فاتورة
            </Button>
          )}
        </div>
      </div>

      {/* POS TAB */}
      {tab === "pos" && (
        <div className="flex flex-col md:flex-row flex-1 overflow-hidden no-print min-h-0">
          {/* TOP/RIGHT: Product Grid */}
          <div className="flex flex-col flex-1 overflow-hidden bg-background/60 md:border-l min-h-0">
            <div className="px-3.5 py-2 border-b bg-card/80 shrink-0">
              <POSSessionStatusBanner
                session={activeSession}
                liveMetrics={liveMetrics}
                onOpenShift={() => setIsShiftOpenOpen(true)}
                onCashMove={() => setIsCashMoveOpen(true)}
                onCloseShift={() => setIsShiftCloseOpen(true)}
              />
            </div>
            <div className="p-3 bg-card border-b shrink-0 space-y-2.5">
              {scanFlash && (
                <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold px-3 py-1.5 rounded-lg">
                  <ScanLine className="h-4 w-4 shrink-0" />
                  <span>تمت الإضافة: {scanFlash}</span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <ScanLine className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    ref={searchRef}
                    placeholder="مسح باركود أو بحث باسم الصنف ثم Enter (F2)..."
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    className="pr-9 h-10 bg-background border-input focus-visible:ring-emerald-500"
                    dir="auto"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleReadSerialScale()}
                  disabled={isReadingScale}
                  className="h-10 px-3.5 rounded-lg inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0 transition-colors cursor-pointer disabled:opacity-60"
                  title="قراءة الوزن مباشرة من ميزان الكاشير الإلكتروني (RS-232 / USB)"
                >
                  <Scale className="h-4 w-4" />
                  <span>{isReadingScale ? "جاري الوزن..." : "قراءة الميزان"}</span>
                </button>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <Keyboard className="h-3.5 w-3.5" />
                  <span><kbd className="font-mono px-1 py-0.5 rounded bg-muted border text-[11px]">F2</kbd> بحث</span>
                </span>
                <span><kbd className="font-mono px-1 py-0.5 rounded bg-muted border text-[11px]">F4</kbd> تعليق</span>
                <span><kbd className="font-mono px-1 py-0.5 rounded bg-muted border text-[11px]">F8</kbd> كامل</span>
                <span><kbd className="font-mono px-1 py-0.5 rounded bg-muted border text-[11px]">F9</kbd> إصدار</span>
                <button
                  type="button"
                  onClick={handleManualKickDrawer}
                  className="inline-flex items-center gap-1 hover:text-foreground cursor-pointer transition-colors"
                >
                  <kbd className="font-mono px-1 py-0.5 rounded bg-muted border text-[11px]">F10</kbd> فتح الدرج
                </button>
              </div>
              {categories && categories.length > 0 && (
                <div className="flex gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter("all")}
                    className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors border cursor-pointer ${categoryFilter === "all" ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"}`}
                  >
                    الكل
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        setCategoryFilter((prev) =>
                          prev === cat.name ? "all" : cat.name,
                        )
                      }
                      className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors border cursor-pointer ${categoryFilter === cat.name ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:border-primary/50 hover:text-foreground"}`}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              {!products ? (
                <div className="text-center py-12 text-muted-foreground">
                  جاري التحميل...
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground flex flex-col items-center gap-2">
                  <Package className="h-10 w-10 opacity-30" />
                  <span>لا توجد منتجات مطابقة</span>
                </div>
              ) : (
                <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                  {filteredProducts.map((product) => {
                    const available = getAvailableStock(product);
                    const split = getProductStockSplit(product);
                    return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => addToCart(product)}
                      disabled={available <= 0}
                      className={`text-right p-3.5 rounded-xl border transition-colors transition-transform duration-150 select-none flex flex-col justify-between gap-2.5
                        ${available <= 0
                          ? "opacity-55 cursor-not-allowed bg-muted/60 border-border"
                          : "bg-card hover:border-emerald-500/60 hover:bg-emerald-500/[0.03] cursor-pointer border-border active:scale-[.98]"
                        }`}
                    >
                      <div className="flex items-start justify-between gap-2 w-full">
                        <span className="font-bold text-foreground text-sm leading-snug line-clamp-2">
                          {product.name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full shrink-0 tabular-nums ${
                            available <= 0
                              ? "bg-rose-500/12 text-rose-700 dark:text-rose-400"
                              : available <= 5
                                ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                                : isExternalFulfillment
                                  ? "bg-sky-500/12 text-sky-700 dark:text-sky-300"
                                  : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400"
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              available <= 0
                                ? "bg-rose-500"
                                : available <= 5
                                  ? "bg-amber-500"
                                  : isExternalFulfillment
                                    ? "bg-sky-500"
                                    : "bg-emerald-500"
                            }`}
                          />
                          {Number(available).toLocaleString("en-US")}
                          {(product as any).unit === "كيلو جرام" ? " كغ" : (product as any).unit === "متر" ? " م" : ""}
                        </span>
                      </div>

                      <div className="flex items-end justify-between gap-2 w-full pt-1 border-t border-border/50">
                        <div className="flex flex-col items-start min-w-0 gap-0.5">
                          <span className="text-xs text-muted-foreground truncate max-w-full">
                            {product.category}
                          </span>
                          {(product as any).unit && (product as any).unit !== "قطعة" && (
                            <span className="text-xs font-medium text-sky-700 dark:text-sky-400">
                              {(product as any).unit}
                            </span>
                          )}
                          {!isExternalFulfillment && split.externalStock > 0 && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 tabular-nums">
                              خارجي: {Number(split.externalStock).toLocaleString("en-US")}
                            </span>
                          )}
                          {isExternalFulfillment && split.shopStock > 0 && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 tabular-nums">
                              المحل: {Number(split.shopStock).toLocaleString("en-US")}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-col items-end shrink-0">
                          <span className="text-base font-extrabold text-primary dark:text-emerald-400 tabular-nums leading-none">
                            {product.sellPriceLyd.toLocaleString("en-US")}{" "}
                            <span className="text-xs font-semibold">د.ل</span>
                          </span>
                          {Number((product as any).sellPriceUsd || 0) > 0 ? (
                            <span className="text-xs text-muted-foreground tabular-nums mt-1" dir="ltr">
                              ${Number((product as any).sellPriceUsd).toFixed(2)}
                            </span>
                          ) : usdRate > 0 && product.sellPriceLyd > 0 ? (
                            <span className="text-xs text-muted-foreground tabular-nums mt-1" dir="ltr">
                              ≈ ${(product.sellPriceLyd / usdRate).toFixed(2)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* BOTTOM/LEFT: Cart + Form */}
          <div className="md:w-[360px] xl:w-[410px] flex flex-col bg-card overflow-hidden shrink-0 border-t md:border-t-0 max-h-[48vh] md:max-h-none">
            {/* Cart Items */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              <div className="flex items-center gap-2 mb-2">
                <ShoppingCart className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-semibold text-foreground">
                  الفاتورة
                </span>
                {cart.length > 0 && (
                  <Badge variant="secondary" className="text-xs">
                    {cart.length}
                  </Badge>
                )}
                {usdRate > 0 && (
                  <span className="text-[11px] font-mono text-amber-800 dark:text-amber-300 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-300/40 font-semibold">
                    1 $ = {usdRate.toFixed(2)} د.ل
                  </span>
                )}
                {cart.length > 0 && (
                  <button
                    onClick={() => {
                      setCart([]);
                      setSplitPaymentLines(null);
                      setDiscountInput("");
                      form.reset();
                    }}
                    className="text-xs text-rose-500 hover:text-rose-600 mr-auto cursor-pointer"
                  >
                    مسح الكل
                  </button>
                )}
              </div>

              {/* Compact Fulfillment Warehouse Selector */}
              {activeWarehouses.length > 0 && (
                <div className="space-y-1.5 mb-2">
                  <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-2.5 py-1.5">
                    <span className="text-[11px] font-bold text-muted-foreground shrink-0 flex items-center gap-1">
                      <WarehouseIcon className="h-3.5 w-3.5 text-primary" />
                      مخزن الصرف:
                    </span>
                    <Select
                      value={String(selectedWarehouseId)}
                      onValueChange={(val) => setSelectedWarehouseId(Number(val))}
                    >
                      <SelectTrigger className="h-7 text-xs font-bold bg-card border-border flex-1 min-w-0">
                        <SelectValue />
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
                  {isExternalFulfillment && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-sky-500/35 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-bold text-sky-800 dark:text-sky-200">
                      <span className="flex items-center gap-1.5 min-w-0 truncate">
                        <WarehouseIcon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">التسليم من: {selectedWarehouse.name}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedWarehouseId(1)}
                        className="underline hover:opacity-80 shrink-0 cursor-pointer"
                      >
                        رجوع للمحل
                      </button>
                    </div>
                  )}
                </div>
              )}

              {cart.length === 0 ? (
                <div className="text-center py-10 text-muted-foreground text-sm flex flex-col items-center gap-2">
                  <ShoppingCart className="h-10 w-10 opacity-20" />
                  <span>اضغط على منتج لإضافته</span>
                </div>
              ) : (
                cart.map((item) => (
                  <div
                    key={item.packagingId ? `pkg_${item.packagingId}` : item.product.id}
                    className="border rounded-lg p-2.5 space-y-2 bg-muted/50"
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex-1 ml-1">
                        <span className="text-sm font-medium text-foreground leading-tight">
                          {item.product.name}
                        </span>
                        {item.packageName && (
                          <span className="block text-xs font-bold text-sky-600 mt-0.5">
                            [{item.packageName}] — خصم {(item.containedUnits || 1) * item.quantity} قطعة أساسية
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => removeFromCart(item.product.id, item.packagingId)}
                        className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/10 hover:text-red-700 shrink-0 transition-colors active:scale-95"
                        title="حذف من السلة"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                      <div className="flex items-center border rounded-lg overflow-hidden bg-background shadow-xs">
                        <button
                          type="button"
                          className="h-9 w-9 flex items-center justify-center bg-muted/60 hover:bg-muted active:scale-95 text-foreground transition-all cursor-pointer"
                          onClick={() => {
                            const step =
                              (item.product as any).unit === "كيلو جرام" || (item.product as any).unit === "متر"
                                ? 0.1
                                : 1;
                            const newQty = Math.round((item.quantity - step) * 1000) / 1000;
                            if (newQty <= 0) {
                              removeFromCart(item.product.id, item.packagingId);
                            } else {
                              updateQty(item.product.id, newQty, item.packagingId);
                            }
                          }}
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <CartQtyInput item={item} onUpdateQty={updateQty} />
                        <button
                          type="button"
                          className="h-9 w-9 flex items-center justify-center bg-muted/60 hover:bg-muted active:scale-95 text-foreground transition-all cursor-pointer"
                          onClick={() => {
                            const step =
                              (item.product as any).unit === "كيلو جرام" || (item.product as any).unit === "متر"
                                ? 0.1
                                : 1;
                            updateQty(
                              item.product.id,
                              Math.round((item.quantity + step) * 1000) / 1000,
                              item.packagingId,
                            );
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {(item.product as any).unit === "كيلو جرام" && (
                        <button
                          type="button"
                          onClick={() => void handleReadSerialScale(item)}
                          disabled={isReadingScale}
                          className="h-9 px-2 text-[11px] font-bold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 border border-emerald-300/40 rounded-lg flex items-center gap-1 transition-all active:scale-95 cursor-pointer shrink-0"
                          title="قراءة الوزن من ميزان الكاشير لهذا الصنف"
                        >
                          <Scale className="h-3.5 w-3.5" />
                          <span>وزن ⚖️</span>
                        </button>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {(item.product as any).unit === "كيلو جرام"
                          ? "كغ ×"
                          : (item.product as any).unit === "متر"
                          ? "م ×"
                          : "×"}
                      </span>
                      <CartPriceInput
                        item={item}
                        isProForma={isProForma}
                        canEditPrice={canGiveDiscount}
                        onUpdatePrice={updatePrice}
                        toast={toast}
                      />
                      <div className="flex flex-col items-end flex-1">
                        <span className="text-xs font-bold text-primary font-mono">
                          {(item.quantity * item.unitPriceLyd).toLocaleString("en-US")} د.ل
                        </span>
                        {usdRate > 0 && (
                          <span className="text-[10px] text-muted-foreground font-mono font-semibold">
                            ≈ ${((item.quantity * item.unitPriceLyd) / usdRate).toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                    {(() => {
                      const list = listPriceFor(item.product, item.quantity);
                      const base = Number(item.product.sellPriceLyd) || 0;
                      const next = (tiersByProduct.get(item.product.id) ?? []).find((t) => t.minQty > item.quantity);
                      return (
                        <>
                          {list < base - 0.005 && (
                            <div className="text-[10px] text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded">
                              سعر الكمية مطبق: {list.toLocaleString("en-US")} د.ل بدلاً من {base.toLocaleString("en-US")}
                            </div>
                          )}
                          {next && (
                            <div className="text-[10px] text-sky-700 dark:text-sky-400 bg-sky-500/10 px-2 py-0.5 rounded">
                              اشترِ {next.minQty} بسعر {next.priceLyd.toLocaleString("en-US")} د.ل للقطعة
                            </div>
                          )}
                          {item.manualPrice && list > 0 && item.unitPriceLyd < list - 0.005 && (
                            <div className="text-[10px] text-rose-700 dark:text-rose-400 bg-rose-500/10 px-2 py-0.5 rounded">
                              خصم {(((list - item.unitPriceLyd) / list) * 100).toFixed(1)}% عن السعر المعتمد
                            </div>
                          )}
                        </>
                      );
                    })()}
                    {Number((item.product as any).minSellPriceLyd || 0) > 0 && (
                      <div className="flex justify-between items-center text-[10px] text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-200/40">
                        <span>الحد الأدنى للبيع:</span>
                        <span className="font-semibold">{Number((item.product as any).minSellPriceLyd).toLocaleString("en-US")} د.ل</span>
                      </div>
                    )}
                    {(() => {
                      if (isProForma) return null;
                      const avail = getAvailableStock(item.product);
                      const needed = item.quantity * (item.containedUnits && item.containedUnits > 0 ? item.containedUnits : 1);
                      if (needed > avail) {
                        return (
                          <div className="text-[10px] font-bold text-rose-700 dark:text-rose-300 bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 rounded flex items-center justify-between">
                            <span>المطلوب ({needed}) أكبر من المتوفر في {getWarehouseDisplayName(selectedWarehouse)}</span>
                            <span className="font-mono tabular-nums">{avail}</span>
                          </div>
                        );
                      }
                      return null;
                    })()}
                  </div>
                ))
              )}
            </div>

            {/* Whole-Invoice Discount & Total */}
            {cart.length > 0 && (
              <div className="px-3 py-2.5 bg-primary/5 border-t border-b space-y-2">
                {canGiveDiscount ? (
                  <div className="rounded-lg border border-border/80 bg-card/80 p-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-bold text-foreground flex items-center gap-1">
                        <Percent className="h-3 w-3 text-emerald-600" />
                        خصم على إجمالي الفاتورة
                      </span>
                      {cashierMaxDiscountPct > 0 && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono">
                          حد {cashierMaxDiscountPct}%
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex rounded-md border bg-muted/50 p-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setDiscountMode("lyd");
                            setDiscountInput("");
                          }}
                          className={cn(
                            "px-2 py-0.5 text-[11px] font-bold rounded transition-colors cursor-pointer",
                            discountMode === "lyd"
                              ? "bg-background text-foreground shadow-2xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          د.ل
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDiscountMode("pct");
                            setDiscountInput("");
                          }}
                          className={cn(
                            "px-2 py-0.5 text-[11px] font-bold rounded transition-colors cursor-pointer",
                            discountMode === "pct"
                              ? "bg-background text-foreground shadow-2xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          %
                        </button>
                      </div>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={discountInput}
                        onChange={(e) => {
                          const raw = normalizeNumerals(e.target.value);
                          let clean = "";
                          let hasDot = false;
                          for (let i = 0; i < raw.length; i++) {
                            const ch = raw[i];
                            if (ch >= "0" && ch <= "9") clean += ch;
                            else if (ch === "." && !hasDot) {
                              clean += ".";
                              hasDot = true;
                            }
                          }
                          setDiscountInput(clean);
                        }}
                        placeholder={discountMode === "pct" ? "0%" : "0.00 د.ل"}
                        className="h-7 text-xs font-mono font-bold text-center flex-1"
                        dir="ltr"
                      />
                      {invoiceExtraDiscountLyd > 0 && (
                        <button
                          type="button"
                          onClick={() => setDiscountInput("")}
                          title="تصفير الخصم"
                          className="h-7 px-2 rounded-md border text-[11px] text-rose-600 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        {[5, 10, 15].map((pct) => {
                          const active = discountMode === "pct" && Number(discountInput) === pct;
                          return (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => {
                                if (active) {
                                  setDiscountInput("");
                                } else {
                                  setDiscountMode("pct");
                                  setDiscountInput(String(pct));
                                }
                              }}
                              className={cn(
                                "px-2 py-0.5 rounded border text-[10px] font-mono font-bold transition-colors cursor-pointer",
                                active
                                  ? "bg-emerald-600 text-white border-emerald-600"
                                  : "bg-background hover:bg-muted text-muted-foreground",
                              )}
                            >
                              {pct}%
                            </button>
                          );
                        })}
                      </div>
                      {invoiceExtraDiscountLyd > 0 && (
                        <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 font-mono">
                          -{invoiceExtraDiscountLyd.toLocaleString("en-US")} د.ل
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground bg-muted/40 rounded px-2 py-1">
                    <span>الخصم متاح لصاحب الصلاحية فقط</span>
                  </div>
                )}

                {combinedDiscountLyd > 0.005 && (
                  <div className="space-y-0.5 text-xs border-b border-border/60 pb-1.5">
                    <div className="flex justify-between text-muted-foreground">
                      <span>المجموع قبل الخصم</span>
                      <span className="font-mono">
                        {round2(totalLyd + combinedDiscountLyd).toLocaleString("en-US")} د.ل
                      </span>
                    </div>
                    <div className="flex justify-between text-rose-600 dark:text-rose-400 font-bold">
                      <span>إجمالي الخصم</span>
                      <span className="font-mono">
                        -{combinedDiscountLyd.toLocaleString("en-US")} د.ل
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex justify-between items-center">
                  <div className="flex flex-col">
                    <span className="text-sm font-semibold text-foreground">
                      الإجمالي النهائي
                    </span>
                    {usdRate > 0 && (
                      <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        المعادل: ${(totalLyd / usdRate).toFixed(2)} USD
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col items-end">
                    <span className="text-lg font-black text-primary font-mono">
                      {totalLyd.toLocaleString("en-US")}{" "}
                      <span className="text-xs font-normal">د.ل</span>
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Invoice Form */}
            <div className="p-3 border-t shrink-0">
              <Form {...form}>
                {/* Without this, Enter in the paid box submits the form natively: the page reloads and the cart is lost */}
                <form
                  className="space-y-2"
                  onSubmit={(e) => e.preventDefault()}
                >

                  <div className="grid grid-cols-2 gap-2">
                    <FormField
                      control={form.control}
                      name="customerId"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs">العميل</FormLabel>
                          <Select
                            // Remount once a real customer is chosen: when the POS is reopened with
                            // customers already cached, the walk-in id arrives in the effect right
                            // after mount and the trigger otherwise stays blank.
                            key={field.value ? "customer-set" : "customer-unset"}
                            onValueChange={(val) => {
                              field.onChange(Number(val));
                              const cust = customers?.find((c) => c.id === Number(val));
                              if (cust?.isGeneral) {
                                form.setValue("paidLyd", Number(totalLyd.toFixed(2)));
                              }
                            }}
                            value={field.value.toString()}
                          >
                            <FormControl>
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="اختر" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {customers?.map((c) => (
                                <SelectItem key={c.id} value={c.id.toString()}>
                                  {c.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="paymentMethod"
                      render={({ field }) => (
                        <FormItem>
                          <div className="flex items-center justify-between">
                            <FormLabel className="text-xs">طريقة الدفع</FormLabel>
                            <button
                              type="button"
                              onClick={() => setIsSplitPaymentOpen(true)}
                              className="text-[11px] text-primary hover:underline font-semibold flex items-center gap-1"
                            >
                              <CreditCard className="h-3 w-3" />
                              {splitPaymentLines && splitPaymentLines.length > 0 ? "تعديل التجزئة" : "دفع مجزأ"}
                            </button>
                          </div>
                          {splitPaymentLines && splitPaymentLines.length > 0 ? (
                            <div className="p-2 bg-muted/60 rounded-md border text-[11px] space-y-1">
                              <div className="flex flex-wrap gap-1">
                                {splitPaymentLines.map((sp, idx) => (
                                  <Badge key={idx} variant="outline" className="font-mono text-[10px] bg-card">
                                    {sp.paymentMethod === "CASH"
                                      ? "نقدي"
                                      : sp.paymentMethod === "BANK_CARD"
                                      ? "بطاقة"
                                      : sp.paymentMethod === "BANK_TRANSFER"
                                      ? "حوالة"
                                      : "صك"}
                                    : {sp.amountLyd} د.ل
                                  </Badge>
                                ))}
                              </div>
                              <div className="flex justify-between items-center text-muted-foreground pt-0.5">
                                <span>
                                  مجموع الدفع:{" "}
                                  {splitPaymentLines.reduce((s, l) => s + l.amountLyd, 0)}{" "}
                                  د.ل
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSplitPaymentLines(null);
                                    form.setValue("paymentMethod", "CASH");
                                  }}
                                  className="text-[10px] text-rose-500 hover:underline"
                                >
                                  إلغاء التجزئة
                                </button>
                              </div>
                            </div>
                          ) : (
                            <Select
                              onValueChange={field.onChange}
                              value={field.value}
                            >
                              <FormControl>
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue placeholder="اختر" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                <SelectItem value="CASH">نقدي</SelectItem>
                                <SelectItem value="BANK_TRANSFER">
                                  حوالة مصرفية
                                </SelectItem>
                                <SelectItem value="BANK_CARD">
                                  بطاقة مصرفية
                                </SelectItem>
                                <SelectItem value="CERTIFIED_CHECK">
                                  صك مصدق
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  <CustomerCreditIndicator
                    customer={customers?.find((c) => c.id === Number(form.watch("customerId")))}
                    pendingDebt={Math.max(0, totalLyd - Number(form.watch("paidLyd") || 0))}
                  />

                  <FormField
                    control={form.control}
                    name="paidLyd"
                    render={({ field }) => (
                      <FormItem>
                        <div className="flex items-center justify-between">
                          <FormLabel className="text-xs">
                            المدفوع (د.ل)
                          </FormLabel>
                          <div className="flex items-center gap-2">
                            {usdRate > 0 && Number(field.value) > 0 && (
                              <span className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300">
                                ≈ ${(Number(field.value) / usdRate).toFixed(2)} USD
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => form.setValue("paidLyd", totalLyd)}
                              className="text-xs text-primary hover:underline font-medium"
                            >
                              تسديد كامل
                            </button>
                          </div>
                        </div>
                        <FormControl>
                          <NumericInput
                            className="h-8 text-xs font-mono font-bold"
                            value={field.value}
                            onChange={field.onChange}
                            placeholder="0.00"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  {totalLyd - Number(form.watch("paidLyd") || 0) > 0.005 && (
                    <FormField
                      control={form.control}
                      name="dueDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="text-xs text-amber-700 dark:text-amber-400 font-semibold">
                            تاريخ استحقاق الآجل (اختياري)
                          </FormLabel>
                          <FormControl>
                            <Input
                              type="date"
                              className="h-8 text-xs font-mono"
                              value={field.value || ""}
                              onChange={field.onChange}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  <div className="flex gap-2 pt-1.5">
                    <Button
                      type="button"
                      onClick={form.handleSubmit((data) => onSubmit(data, false))}
                      className="flex-1 gap-2 h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs cursor-pointer"
                      disabled={createMutation.isPending || cart.length === 0}
                    >
                      <Printer className="h-4 w-4" />
                      {createMutation.isPending
                        ? "جاري الإصدار..."
                        : `إصدار وطباعة (F9)${cart.length > 0 ? ` (${cart.length})` : ""}`}
                    </Button>
                    <Button
                      type="button"
                      onClick={form.handleSubmit((data) => onSubmit(data, true))}
                      variant="outline"
                      className="gap-1.5 h-10 text-amber-700 dark:text-amber-300 border-amber-300/70 dark:border-amber-700/60 hover:bg-amber-500/10 cursor-pointer"
                      disabled={createMutation.isPending || cart.length === 0}
                    >
                      <Printer className="h-4 w-4" />
                      عرض سعر
                    </Button>
                  </div>
                </form>
              </Form>
            </div>
          </div>
        </div>
      )}

      {/* HISTORY TAB */}
      {tab === "history" && (
        <div className="flex-1 overflow-auto p-4 md:p-6 no-print">
          <div className="flex items-center justify-between mb-4">
            <div className="relative w-full max-w-xs">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="بحث برقم الفاتورة أو العميل..."
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                className="pr-9"
              />
            </div>
          </div>
          <div className="bg-card rounded-lg border shadow-sm overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right">رقم الفاتورة</TableHead>
                  <TableHead className="text-right">التاريخ</TableHead>
                  <TableHead className="text-right">العميل</TableHead>
                  <TableHead className="text-right">الإجمالي</TableHead>
                  <TableHead className="text-right">المدفوع</TableHead>
                  <TableHead className="text-right">طريقة الدفع</TableHead>
                  <TableHead className="text-right">الحالة</TableHead>
                  <TableHead className="w-[90px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoicesLoading ? (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className="text-center py-10 text-muted-foreground"
                    >
                      جاري التحميل...
                    </TableCell>
                  </TableRow>
                ) : filteredInvoices.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className="text-center py-10 text-muted-foreground"
                    >
                      لا توجد فواتير
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredInvoices.map((inv: any) => {
                    const invTotalLyd = Number(inv.totalLyd || 0);
                    const invPaidLyd = Number(inv.paidLyd || 0);
                    const invRate = Number(inv.exchangeRate && Number(inv.exchangeRate) > 0 ? inv.exchangeRate : 7.0);
                    const invTotalUsd = Number(inv.totalUsd != null && Number(inv.totalUsd) > 0 ? inv.totalUsd : (invRate > 0 ? invTotalLyd / invRate : 0));
                    const invPaidUsd = Number(inv.paidUsd != null && Number(inv.paidUsd) > 0 ? inv.paidUsd : (invRate > 0 ? invPaidLyd / invRate : 0));

                    return (
                      <TableRow key={inv.id} className="hover:bg-muted/50">
                        <TableCell className="font-bold text-primary">
                          #{inv.id}
                        </TableCell>
                        <TableCell className="text-xs">
                          {new Date(inv.createdAt).toLocaleDateString("ar-LY")}
                        </TableCell>
                        <TableCell className="font-medium">
                          <div>{inv.customerName}</div>
                          {inv.warehouseId && inv.warehouseId !== 1 && (
                            <div className="mt-1">
                              <WarehouseBadge
                                warehouse={{
                                  id: inv.warehouseId,
                                  name: inv.warehouseName,
                                  isDefault: 0,
                                }}
                                compact
                              />
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="font-semibold text-foreground font-mono">{invTotalLyd.toLocaleString("en-US")} د.ل</div>
                          <div className="text-[10px] text-muted-foreground font-mono">
                            {invTotalUsd.toFixed(2)} $
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="text-emerald-600 font-medium font-mono">{invPaidLyd.toLocaleString("en-US")} د.ل</div>
                          <div className="text-[10px] text-muted-foreground font-mono">
                            {invPaidUsd.toFixed(2)} $
                          </div>
                        </TableCell>
                        <TableCell>
                          <PaidVia
                            paidMethods={(inv as any).paidMethods}
                            settlements={(inv as any).settlements}
                            fallbackMethod={inv.paymentMethod}
                            type={inv.type}
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1 items-start">
                            <Badge variant={statusVariant(inv.status ?? "")}>
                              {statusLabel(inv.status ?? "")}
                            </Badge>
                            {inv.type === "Proforma" && (
                              <Badge variant="outline" className="text-xs bg-orange-50 text-orange-600 border-orange-200 hover:bg-orange-100">
                                مبدئية
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-1 justify-end">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              title="عرض"
                              onClick={() => {
                                setViewInvoiceId(inv.id);
                                setIsViewOpen(true);
                              }}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              title="طباعة"
                              onClick={() => {
                                setLastInvoiceId(inv.id);
                                setIsPrintOpen(true);
                              }}
                            >
                              <Printer className="h-3.5 w-3.5" />
                            </Button>
                            {inv.type === "Proforma" && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-500/10"
                                title="تحويل إلى فاتورة بيع"
                                onClick={() => openConvert(inv)}
                              >
                                <FileCheck2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            <EditOnly section="can_delete_invoice">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-red-500 hover:text-red-700 hover:bg-red-500/10"
                                title="حذف"
                                onClick={() => handleDelete(inv.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </EditOnly>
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
      )}

      {/* PRINT PREVIEW DIALOG */}
      <Dialog open={isPrintOpen} onOpenChange={setIsPrintOpen}>
        <DialogContent className="sm:max-w-[420px] no-print">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Printer className="h-5 w-5 text-primary" />
              معاينة الفاتورة #{printInvoiceData?.id}
            </DialogTitle>
          </DialogHeader>
          {printInvoiceData ? (
            <div className="space-y-4">
              <div className="bg-amber-50 border border-amber-200 rounded-md p-2 mb-2 text-center text-xs text-amber-800">
                هذه مجرد معاينة للبيانات. شكل الفاتورة النهائي سيعتمد على خيار
                الطباعة الذي تحدده أدناه (إيصال أو A4).
              </div>
              <div
                className="border rounded-lg p-4 bg-muted/50 font-sans"
                style={{ direction: "rtl" }}
              >
                <div className="text-center border-b pb-3 mb-3">
                  <h3 className="font-bold text-base">ملخص الفاتورة</h3>
                  <p className="text-xs text-muted-foreground">
                    رقم: #{printInvoiceData.id} —{" "}
                    {new Date(printInvoiceData.createdAt).toLocaleString(
                      "ar-LY",
                    )}
                  </p>
                </div>
                <div className="text-sm space-y-1 mb-3">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">العميل:</span>
                    <span className="font-medium">
                      {printInvoiceData.customerName}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">طريقة الدفع:</span>
                    <span>{paymentLabel(printInvoiceData.paymentMethod)}</span>
                  </div>
                </div>
                <table className="w-full text-xs mb-3">
                  <thead>
                    <tr className="border-b">
                      <th className="text-right py-1">المنتج</th>
                      <th className="text-center py-1">الكمية</th>
                      <th className="text-left py-1">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(printInvoiceData.items || []).map((item: any) => (
                      <tr key={item.id} className="border-b border-dashed">
                        <td className="py-1">{item.productName}</td>
                        <td className="text-center py-1">{item.quantity}</td>
                        <td className="text-left py-1 font-medium">
                          {(item.quantity * item.unitPriceLyd).toLocaleString(
                            "ar-LY",
                          )}{" "}
                          د.ل
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="border-t pt-2 space-y-1 text-sm">
                  {Number(printInvoiceData.discountLyd || 0) > 0.005 && (
                    <>
                      <div className="flex justify-between text-muted-foreground text-xs">
                        <span>المجموع قبل الخصم:</span>
                        <span>
                          {(
                            Number(printInvoiceData.totalLyd || 0) +
                            Number(printInvoiceData.discountLyd || 0)
                          ).toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
                          د.ل
                        </span>
                      </div>
                      <div className="flex justify-between text-rose-600 dark:text-rose-400 font-bold text-xs">
                        <span>الخصم:</span>
                        <span>
                          -{Number(printInvoiceData.discountLyd).toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
                          د.ل
                        </span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between font-bold text-base">
                    <span>الإجمالي:</span>
                    <span className="text-primary">
                      {Number(printInvoiceData.totalLyd).toLocaleString(
                        "ar-LY",
                      )}{" "}
                      د.ل
                    </span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>المدفوع:</span>
                    <span>
                      {Number(printInvoiceData.paidLyd).toLocaleString("en-US")}{" "}
                      د.ل
                    </span>
                  </div>
                  {Number(printInvoiceData.totalLyd) -
                    Number(printInvoiceData.paidLyd) >
                    0 && (
                      <div className="flex justify-between text-red-600 font-semibold">
                        <span>المتبقي:</span>
                        <span>
                          {(
                            Number(printInvoiceData.totalLyd) -
                            Number(printInvoiceData.paidLyd)
                          ).toLocaleString("en-US")}{" "}
                          د.ل
                        </span>
                      </div>
                    )}
                </div>
              </div>
              <div className="flex items-center gap-2 mt-4 justify-center">
                <input
                  type="checkbox"
                  id="proforma-new"
                  checked={isProForma}
                  onChange={(e) => setIsProForma(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
                <label htmlFor="proforma-new" className="text-sm font-medium">
                  طباعة كفاتورة مبدئية
                </label>
              </div>
              <div className="flex flex-col gap-2 mt-3">
                <Button
                  className="w-full gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                  onClick={() => {
                    const cust = customers?.find((c) => c.id === printInvoiceData.customerId);
                    const phone = cust?.phone || "";
                    if (!phone) {
                      toast({ title: "تنبيه", description: "لا يوجد رقم هاتف مسجل للعميل، سيتم فتح واتساب لاختيار جهة الاتصال يدوياً" });
                    }
                    const msg = posInvoiceMessage({
                      shopName: companySettings?.name || "متجرنا",
                      invoiceId: printInvoiceData.id,
                      date: printInvoiceData.createdAt,
                      customerName: printInvoiceData.customerName,
                      items: (printInvoiceData.items || []).map((it: any) => ({
                        name: it.productName,
                        quantity: it.quantity,
                        unitPriceLyd: it.unitPriceLyd,
                        totalLyd: it.quantity * it.unitPriceLyd,
                      })),
                      totalLyd: Number(printInvoiceData.totalLyd),
                      discountLyd: Number(printInvoiceData.discountLyd || 0),
                      taxLyd: Number(printInvoiceData.taxLyd || 0),
                      paidLyd: Number(printInvoiceData.paidLyd),
                      debtLyd: Math.max(0, Number(printInvoiceData.totalLyd) - Number(printInvoiceData.paidLyd)),
                      paymentMethod: paymentLabel(printInvoiceData.paymentMethod),
                      shopPhone: companySettings?.phone,
                      taxNumber: (companySettings as any)?.tax_number,
                      dueDate: printInvoiceData.dueDate,
                    });
                    openWhatsApp(phone || "", msg);
                  }}
                >
                  <Send className="h-4 w-4" />
                  مشاركة الفاتورة عبر واتساب
                </Button>
                <Button
                  className="w-full gap-2 bg-slate-800 hover:bg-slate-900 text-white"
                  onClick={() => handlePrintInvoice("receipt")}
                >
                  <Printer className="h-4 w-4" />
                  طباعة كإيصال حراري (80mm)
                </Button>
                <Button
                  className="w-full gap-2"
                  variant="outline"
                  onClick={() => handlePrintInvoice("a4")}
                >
                  <Printer className="h-4 w-4" />
                  طباعة ورقة كاملة (A4)
                </Button>
                <Button variant="ghost" onClick={() => setIsPrintOpen(false)}>
                  إغلاق
                </Button>
              </div>
            </div>
          ) : (
            <div className="py-8 text-center text-muted-foreground">
              جاري التحميل...
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* PARKED SALES DIALOG */}
      <Dialog open={isParkedOpen} onOpenChange={setIsParkedOpen}>
        <DialogContent className="sm:max-w-[560px] no-print">
          <DialogHeader>
            <DialogTitle>المبيعات المعلقة</DialogTitle>
          </DialogHeader>
          {!parkedSales || parkedSales.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground text-sm">لا توجد مبيعات معلقة</div>
          ) : (
            <div className="space-y-2 max-h-[60vh] overflow-auto">
              {parkedSales.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 border rounded-lg p-3">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{p.label || p.customerName || `#${p.id}`}</div>
                    <div className="text-xs text-muted-foreground">
                      {p.cart.length} صنف — {new Date(p.createdAt).toLocaleTimeString("ar-LY", { hour: "2-digit", minute: "2-digit" })}
                      {p.createdBy ? ` — ${p.createdBy}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-bold text-primary">{p.totalLyd.toLocaleString("en-US")} د.ل</span>
                    <Button size="sm" onClick={() => void recallSale(p)}>استرجاع</Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-red-500" onClick={() => void deleteParked(p.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* CONVERT QUOTE DIALOG */}
      <Dialog open={convertQuote !== null} onOpenChange={(o) => !o && setConvertQuote(null)}>
        <DialogContent className="sm:max-w-[440px] no-print" dir="rtl">
          <DialogHeader className="text-right pr-8">
            <DialogTitle className="text-right">تحويل عرض السعر #{convertQuote?.id} إلى فاتورة بيع</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            {activeWarehouses.length > 0 && (
              <div className="space-y-1">
                <div className="font-medium">مخزن الصرف</div>
                <Select value={String(convertWarehouseId)} onValueChange={(v) => setConvertWarehouseId(Number(v))}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {activeWarehouses.map((w) => (
                      <SelectItem key={w.id} value={String(w.id)}>
                        {getWarehouseDisplayName(w)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <div className="font-medium">التسعير</div>
              <Select value={convertPricing} onValueChange={(v) => setConvertPricing(v as "quoted" | "current")}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="quoted">بالأسعار المعروضة في العرض ({convertQuote?.totalLyd.toLocaleString("en-US")} د.ل)</SelectItem>
                  <SelectItem value="current">إعادة التسعير بسعر الدولار الحالي ({usdRate} د.ل)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <div className="font-medium">طريقة الدفع</div>
                <Select value={convertMethod} onValueChange={setConvertMethod}>
                  <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CASH">نقدي</SelectItem>
                    <SelectItem value="BANK_TRANSFER">حوالة مصرفية</SelectItem>
                    <SelectItem value="BANK_CARD">بطاقة مصرفية</SelectItem>
                    <SelectItem value="CERTIFIED_CHECK">صك مصدق</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <div className="font-medium">المدفوع (د.ل)</div>
                <NumericInput className="h-9 font-mono" value={convertPaid} onChange={setConvertPaid} placeholder="0.00" />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              ستُخصم الكميات من المخزون وتُسجل الفاتورة بتاريخ اليوم وبسعر الصرف الحالي، مع حفظ تاريخ عرض السعر الأصلي.
            </p>
            <Button className="w-full gap-2" disabled={isConverting} onClick={() => void submitConvert(false)}>
              {isConverting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck2 className="h-4 w-4" />}
              تأكيد التحويل
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* VIEW DIALOG */}
      <Dialog open={isViewOpen} onOpenChange={setIsViewOpen}>
        <DialogContent className="sm:max-w-[560px] no-print">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              تفاصيل الفاتورة #{viewInvoiceId}
              {viewInvoiceData?.type === "Proforma" && (
                <>
                  <Badge variant="outline" className="text-xs bg-orange-50 text-orange-600 border-orange-200">
                    مبدئية
                  </Badge>
                  <Button
                    size="sm"
                    className="h-7 gap-1 mr-auto"
                    onClick={() => openConvert({ id: viewInvoiceData.id, totalLyd: viewInvoiceData.totalLyd, warehouseId: viewInvoiceData.warehouseId })}
                  >
                    <FileCheck2 className="h-3.5 w-3.5" />
                    تحويل إلى فاتورة بيع
                  </Button>
                </>
              )}
            </DialogTitle>
          </DialogHeader>
          {viewInvoiceData ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 text-sm bg-muted/50 rounded-lg p-3">
                <div>
                  <span className="text-muted-foreground">العميل: </span>
                  <span className="font-medium">
                    {viewInvoiceData.customerName}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">التاريخ: </span>
                  <span className="font-medium">
                    {new Date(viewInvoiceData.createdAt).toLocaleDateString(
                      "ar-LY",
                    )}
                  </span>
                </div>
                {viewInvoiceData.warehouseId && (
                  <div className="col-span-2 flex items-center gap-2">
                    <span className="text-muted-foreground">مخزن الصرف:</span>
                    <WarehouseBadge
                      warehouse={{
                        id: viewInvoiceData.warehouseId,
                        name: viewInvoiceData.warehouseName,
                        isDefault: viewInvoiceData.warehouseId === 1 ? 1 : 0,
                      }}
                      compact
                    />
                  </div>
                )}
                <div>
                  <span className="text-muted-foreground">طريقة الدفع: </span>
                  <span className="font-medium">
                    <PaidVia
                      paidMethods={(viewInvoiceData as any).paidMethods}
                      settlements={(viewInvoiceData as any).settlements}
                      fallbackMethod={viewInvoiceData.paymentMethod}
                      type={viewInvoiceData.type}
                    />
                  </span>
                </div>
                {((viewInvoiceData as any).settlements?.length ?? 0) > 0 && (
                  <div className="col-span-2 border-t pt-2">
                    <div className="text-muted-foreground text-xs mb-1">تفاصيل السداد:</div>
                    <SettlementList settlements={(viewInvoiceData as any).settlements} />
                  </div>
                )}
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-right">المنتج</TableHead>
                    <TableHead className="text-right">الكمية</TableHead>
                    <TableHead className="text-right">المرتجع</TableHead>
                    <TableHead className="text-right">السعر (د.ل / $)</TableHead>
                    <TableHead className="text-right">الإجمالي</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(viewInvoiceData.items || []).map((item: any) => {
                    const lineLyd = (item.quantity - item.returnedQuantity) * item.unitPriceLyd;
                    return (
                      <TableRow key={item.id}>
                        <TableCell className="text-sm">
                          {item.productName}
                        </TableCell>
                        <TableCell>{item.quantity}</TableCell>
                        <TableCell
                          className={
                            item.returnedQuantity > 0
                              ? "text-orange-600 font-medium"
                              : "text-muted-foreground"
                          }
                        >
                          {item.returnedQuantity || "—"}
                        </TableCell>
                        <TableCell>
                          <div className="font-mono">{item.unitPriceLyd} د.ل</div>
                          {Number(item.unitPriceUsd) > 0 && (
                            <div className="text-[10px] text-muted-foreground font-mono">
                              (${Number(item.unitPriceUsd).toFixed(2)})
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="font-bold">{lineLyd.toLocaleString("en-US")} د.ل</div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <div className="flex justify-between items-center border-t pt-3">
                <div className="flex flex-col">
                  <span className="text-xs text-muted-foreground">المدفوع</span>
                  <span className="font-bold text-emerald-600">
                    {Number(viewInvoiceData.paidLyd).toLocaleString("en-US")} د.ل
                  </span>
                </div>
                <div className="flex flex-col items-end">
                  {Number(viewInvoiceData.discountLyd || 0) > 0.005 && (
                    <span className="text-xs font-bold text-rose-600 dark:text-rose-400 font-mono">
                      الخصم: -{Number(viewInvoiceData.discountLyd).toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل
                    </span>
                  )}
                  <span className="text-xs text-muted-foreground">الإجمالي الكلي</span>
                  <span className="font-black text-primary text-base font-mono">
                    {Number(viewInvoiceData.totalLyd).toLocaleString("en-US")} د.ل
                  </span>
                  <span className="text-xs font-mono font-bold text-amber-700 dark:text-amber-300">
                    {(() => {
                      const viewInvRate = Number(viewInvoiceData.exchangeRate && Number(viewInvoiceData.exchangeRate) > 0 ? viewInvoiceData.exchangeRate : 7.0);
                      const viewInvTotalUsd = Number(viewInvoiceData.totalUsd != null && Number(viewInvoiceData.totalUsd) > 0 ? viewInvoiceData.totalUsd : (viewInvRate > 0 ? Number(viewInvoiceData.totalLyd) / viewInvRate : 0));
                      return `≈ $${viewInvTotalUsd.toFixed(2)} USD`;
                    })()}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 mt-4 pt-2 border-t">
                <input
                  type="checkbox"
                  id="proforma-view"
                  checked={isProForma}
                  onChange={(e) => setIsProForma(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
                <label htmlFor="proforma-view" className="text-sm font-medium">
                  طباعة كفاتورة مبدئية
                </label>
              </div>
              <div className="flex flex-col gap-2 pt-2 mt-2">
                <Button
                  className="w-full gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                  onClick={() => {
                    const cust = customers?.find((c) => c.id === viewInvoiceData.customerId);
                    const phone = cust?.phone || "";
                    if (!phone) {
                      toast({ title: "تنبيه", description: "لا يوجد رقم هاتف مسجل للعميل، سيتم فتح واتساب لاختيار جهة الاتصال يدوياً" });
                    }
                    const msg = posInvoiceMessage({
                      shopName: companySettings?.name || "متجرنا",
                      invoiceId: viewInvoiceData.id,
                      date: viewInvoiceData.createdAt,
                      customerName: viewInvoiceData.customerName,
                      items: (viewInvoiceData.items || []).map((it: any) => ({
                        name: it.productName,
                        quantity: it.quantity,
                        unitPriceLyd: it.unitPriceLyd,
                        totalLyd: it.quantity * it.unitPriceLyd,
                      })),
                      totalLyd: Number(viewInvoiceData.totalLyd),
                      discountLyd: Number(viewInvoiceData.discountLyd || 0),
                      taxLyd: Number(viewInvoiceData.taxLyd || 0),
                      paidLyd: Number(viewInvoiceData.paidLyd),
                      debtLyd: Math.max(0, Number(viewInvoiceData.totalLyd) - Number(viewInvoiceData.paidLyd)),
                      paymentMethod: paymentLabel(viewInvoiceData.paymentMethod),
                      shopPhone: companySettings?.phone,
                      taxNumber: (companySettings as any)?.tax_number,
                      dueDate: viewInvoiceData.dueDate,
                    });
                    openWhatsApp(phone || "", msg);
                  }}
                >
                  <Send className="h-3.5 w-3.5" />
                  مشاركة الفاتورة عبر واتساب
                </Button>
                <div className="flex gap-2">
                  <Button
                    className="flex-1 gap-1 bg-slate-800 hover:bg-slate-900 text-white text-xs"
                    onClick={() => {
                      setLastInvoiceId(viewInvoiceData.id);
                      setIsViewOpen(false);
                      handlePrintInvoice("receipt");
                    }}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة إيصال (80mm)
                  </Button>
                  <Button
                    className="flex-1 gap-1 text-xs"
                    variant="outline"
                    onClick={() => {
                      setLastInvoiceId(viewInvoiceData.id);
                      setIsViewOpen(false);
                      handlePrintInvoice("a4");
                    }}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    طباعة A4
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-8 text-center text-muted-foreground">
              جاري التحميل...
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* RETURN DIALOG */}
      <Dialog
        open={isReturnOpen}
        onOpenChange={(v) => {
          setIsReturnOpen(v);
          if (!v) {
            setReturnInvoiceId("");
            setReturnItems([]);
            setReturnInvoiceInfo(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-[540px] no-print">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RotateCcw className="h-5 w-5 text-orange-500" />
              إرجاع مبيعات
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium">
                  #
                </span>
                <Input
                  placeholder="رقم الفاتورة..."
                  value={returnInvoiceId}
                  onChange={(e) => {
                    setReturnInvoiceId(normalizeNumerals(e.target.value).replace(/\D/g, ""));
                    setReturnItems([]);
                    setReturnInvoiceInfo(null);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && loadReturnItems()}
                  dir="ltr"
                  className="pr-7"
                />
              </div>
              <Button
                variant="outline"
                onClick={loadReturnItems}
                disabled={!returnInvoiceId}
              >
                بحث
              </Button>
            </div>

            {returnInvoiceInfo && (
              <div className="flex items-center gap-3 bg-orange-50 border border-orange-200 rounded-lg px-3 py-2 text-sm">
                <RotateCcw className="h-4 w-4 text-orange-500 shrink-0" />
                <div>
                  <span className="font-semibold text-orange-700">
                    فاتورة #{returnInvoiceId}
                  </span>
                  <span className="text-muted-foreground mx-2">—</span>
                  <span className="text-foreground">
                    {returnInvoiceInfo.customerName}
                  </span>
                  <span className="text-muted-foreground text-xs mr-2">
                    {new Date(returnInvoiceInfo.createdAt).toLocaleDateString(
                      "ar-LY",
                    )}
                  </span>
                </div>
              </div>
            )}

            {returnItems.length > 0 && (
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead className="text-right">المنتج</TableHead>
                      <TableHead className="text-right">السعر</TableHead>
                      <TableHead className="text-right">الحد الأقصى</TableHead>
                      <TableHead className="text-right">كمية الإرجاع</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {returnItems.map((item, idx) => (
                      <TableRow key={item.itemId}>
                        <TableCell className="text-sm font-medium">
                          {item.name}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {Number(item.price).toLocaleString("en-US")} د.ل
                        </TableCell>
                        <TableCell className="text-orange-600 font-medium text-sm">
                          {item.max} {item.unit === "كيلو جرام" ? "كغ" : item.unit === "متر" ? "متر" : ""}
                        </TableCell>
                        <TableCell>
                          <NumericInput
                            value={item.returnQty}
                            max={item.max}
                            onChange={(val) =>
                              setReturnItems((p) =>
                                p.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        returnQty: Math.min(val, r.max),
                                      }
                                    : r,
                                ),
                              )
                            }
                            className="h-7 w-20 text-center font-mono"
                            placeholder="0"
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="flex items-center justify-between p-3 bg-orange-50 border-t">
                  <span className="text-sm font-bold text-orange-600">
                    المسترد:{" "}
                    {returnItems
                      .reduce((s, i) => s + i.returnQty * i.price, 0)
                      .toLocaleString("en-US")}{" "}
                    د.ل
                  </span>
                  <Button
                    size="sm"
                    className="bg-orange-500 hover:bg-orange-600 gap-1.5"
                    onClick={submitReturn}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    تأكيد الإرجاع
                  </Button>
                </div>
              </div>
            )}

            {!returnItems.length && (
              <div className="text-center py-6 text-muted-foreground text-sm flex flex-col items-center gap-2">
                <RotateCcw className="h-8 w-8 opacity-20" />
                <span>
                  {returnInvoiceId
                    ? "لا توجد منتجات قابلة للإرجاع في هذه الفاتورة"
                    : "أدخل رقم الفاتورة ثم اضغط بحث أو Enter"}
                </span>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Dollar Exchange Rate Dialog */}
      <Dialog open={isUsdRateOpen} onOpenChange={setIsUsdRateOpen}>
        <DialogContent className="max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-900 dark:text-amber-300 font-bold text-base">
              <Coins className="h-5 w-5 text-amber-600" />
              <span>تعديل سعر صرف الدولار ($)</span>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 pt-2">
            <div className="bg-amber-500/10 border border-amber-200 dark:border-amber-900/50 rounded-lg p-3 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <Info className="h-4 w-4 text-amber-600 shrink-0" />
                <span>تغيير سعر الدولار وتأثيره على نقطة البيع والمخزون:</span>
              </p>
              <p className="text-muted-foreground">
                تعديل سعر الصرف هنا يقوم بتحديث سعر بيع وتكلفة كافة المنتجات المسعرة بالدولار في نقطة البيع والمخزون فوراً.
              </p>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-foreground block">
                سعر صرف الدولار مقابل الدينار الليبي (د.ل):
              </label>
              <div className="relative">
                <Input
                  type="number"
                  step="0.01"
                  min="0.1"
                  value={newUsdRate}
                  onChange={(e) => setNewUsdRate(normalizeNumerals(e.target.value))}
                  placeholder="7.00"
                  className="font-bold text-lg text-primary pl-14 text-center font-mono"
                  dir="ltr"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveUsdRate();
                    }
                  }}
                />
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-muted-foreground">
                  د.ل / $
                </span>
              </div>
            </div>

            {/* Live calculation preview */}
            {parseFloat(newUsdRate) > 0 && (
              <div className="bg-muted/50 rounded-lg p-2.5 border text-xs space-y-1 text-muted-foreground font-mono">
                <div className="flex justify-between">
                  <span>منتج بقيمة 10 $ سيباع بـ:</span>
                  <span className="font-bold text-foreground">{(10 * parseFloat(newUsdRate)).toFixed(2)} د.ل</span>
                </div>
                <div className="flex justify-between">
                  <span>منتج بقيمة 100 $ سيباع بـ:</span>
                  <span className="font-bold text-foreground">{(100 * parseFloat(newUsdRate)).toFixed(2)} د.ل</span>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 bg-muted/40 p-2.5 rounded-lg border text-xs">
              <input
                type="checkbox"
                id="sync-products-checkbox"
                checked={syncProductsOnRateChange}
                onChange={(e) => setSyncProductsOnRateChange(e.target.checked)}
                className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
              />
              <label htmlFor="sync-products-checkbox" className="cursor-pointer select-none font-medium text-foreground">
                تحديث أسعار بيع وتكلفة المنتجات المرتبطة بالدولار في المخزون فوراً
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <Button
                variant="outline"
                onClick={() => setIsUsdRateOpen(false)}
                disabled={isSavingRate}
              >
                إلغاء
              </Button>
              <Button
                onClick={handleSaveUsdRate}
                disabled={isSavingRate}
                className="gap-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold"
              >
                {isSavingRate ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
                حفظ وتحديث الأسعار
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Invoice Confirmation */}
      <ConfirmDialog
        open={deleteInvoiceId !== null}
        onOpenChange={(open) => !open && setDeleteInvoiceId(null)}
        title="تأكيد حذف الفاتورة"
        description="هل أنت متأكد من حذف هذه الفاتورة؟ سيتم إلغاء حركاتها المالية والمخزنية."
        confirmText="حذف الفاتورة"
        variant="destructive"
        onConfirm={confirmDeleteInvoice}
      />

      {/* Delete Parked Sale Confirmation */}
      <ConfirmDialog
        open={deleteParkedId !== null}
        onOpenChange={(open) => !open && setDeleteParkedId(null)}
        title="حذف البيع المعلق"
        description="هل تريد حذف هذا البيع المعلق؟ لا يمكن التراجع عن هذه العملية."
        confirmText="حذف البيع المعلق"
        variant="destructive"
        onConfirm={confirmDeleteParked}
      />

      {/* Recall Sale Overwrite Cart Confirmation */}
      <ConfirmDialog
        open={pendingRecall !== null}
        onOpenChange={(open) => !open && setPendingRecall(null)}
        title="استبدال السلة الحالية"
        description="السلة الحالية ليست فارغة وسيتم استبدال محتوياتها بالبيع المعلق المسترجع. هل تريد المتابعة؟"
        confirmText="استبدال السلة واسترجاع البيع"
        onConfirm={() => {
          if (pendingRecall) {
            const p = pendingRecall;
            setPendingRecall(null);
            void doRecallSale(p);
          }
        }}
      />

      {/* Credit Limit Override Confirmation */}
      <ConfirmDialog
        open={creditOverrideDialog?.isOpen ?? false}
        onOpenChange={(open) => !open && setCreditOverrideDialog(null)}
        title="تجاوز حد الائتمان"
        description={creditOverrideDialog?.message ?? ""}
        confirmText="موافق، تجاوز الحد وإتمام البيع"
        onConfirm={() => creditOverrideDialog?.onConfirm()}
      />

      {/* POS Session & Cash Control Dialogs */}
      <POSShiftOpenDialog
        open={isShiftOpenOpen}
        onOpenChange={setIsShiftOpenOpen}
        onSuccess={() => void refetchActiveSession()}
      />

      <POSCashMoveDialog
        open={isCashMoveOpen}
        onOpenChange={setIsCashMoveOpen}
        session={activeSession}
        onSuccess={() => void refetchActiveSession()}
      />

      <POSShiftCloseDialog
        open={isShiftCloseOpen}
        onOpenChange={setIsShiftCloseOpen}
        session={activeSession}
        liveMetrics={liveMetrics}
        onSuccess={() => void refetchActiveSession()}
      />

      <POSSplitPaymentDialog
        open={isSplitPaymentOpen}
        onOpenChange={setIsSplitPaymentOpen}
        totalLyd={totalLyd}
        initialLines={splitPaymentLines}
        currentPaidLyd={Number(form.watch("paidLyd") || 0)}
        onConfirm={(lines) => {
          splitFor.current = { totalLyd, saleCustomer };
          setSplitPaymentLines(lines);
          const totalPaidFromLines = lines.reduce((s, l) => s + l.amountLyd, 0);
          form.setValue("paidLyd", totalPaidFromLines);
          if (lines.length > 1) {
            form.setValue("paymentMethod", "MULTI");
          } else if (lines.length === 1) {
            form.setValue("paymentMethod", lines[0].paymentMethod);
          }
        }}
      />

      <MultiPackagingDialog
        open={packagingProduct !== null}
        onOpenChange={(open) => !open && setPackagingProduct(null)}
        product={packagingProduct}
        onSelectPackaging={(pkg, count) => {
          if (packagingProduct) {
            addPackagingToCart(packagingProduct, pkg, count);
          }
        }}
      />
    </div>
  );
}
