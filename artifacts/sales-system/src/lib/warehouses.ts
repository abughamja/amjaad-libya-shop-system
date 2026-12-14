import { QueryClient } from "@tanstack/react-query";
import { getListProductsQueryKey } from "@workspace/api-client-react";

export async function apiFetch<T = unknown>(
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
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || "تعذر قراءة استجابة الخادم" };
  }
  if (!res.ok) {
    throw {
      ...(typeof data === "object" && data !== null ? data : {}),
      data,
      status: res.status,
      message: data?.error || data?.message || "حدث خطأ غير متوقع",
    };
  }
  return data as T;
}

export interface Warehouse {
  id: number;
  name: string;
  code: string;
  address?: string | null;
  phone?: string | null;
  isDefault: number | boolean;
  isActive: number | boolean;
  productCount?: number;
  totalUnits?: number;
  createdAt?: string;
}

export interface ProductWarehouseStock {
  warehouseId: number;
  warehouseName: string;
  code?: string;
  isDefault: number | boolean;
  stock: number;
  minStock: number;
  locationRack?: string;
}

export interface StockMatrixWarehouseCell {
  stock: number;
  minStock: number;
  locationRack: string;
}

export interface StockMatrixItem {
  productId: number;
  name: string;
  barcode?: string | null;
  category: string;
  unit: string;
  totalStock: number;
  minStock: number;
  shopStock: number;
  externalStock: number;
  byWarehouse: Record<string, StockMatrixWarehouseCell>;
}

export interface StockMatrixResponse {
  warehouses: Warehouse[];
  items: StockMatrixItem[];
}

export interface StockTransferItem {
  id?: number;
  productId: number;
  productName: string;
  barcode?: string | null;
  unit?: string;
  quantity: number;
  unitCostLyd?: number;
  notes?: string;
}

export interface StockTransfer {
  id: number;
  transferNumber: string;
  fromWarehouseId: number;
  fromWarehouseName?: string;
  toWarehouseId: number;
  toWarehouseName?: string;
  status: string;
  notes?: string;
  dispatchedBy?: string | null;
  dispatchedAt?: string | null;
  receivedBy?: string | null;
  receivedAt?: string | null;
  createdAt: string;
  items: StockTransferItem[];
}

export const WAREHOUSES_QUERY_KEY = ["warehouses"] as const;
export const STOCK_MATRIX_QUERY_KEY = ["warehouses", "stock-matrix"] as const;
export const TRANSFERS_QUERY_KEY = ["warehouses", "transfers"] as const;
export const QUICK_TRANSFER_STORAGE_KEY = "amjaad_quick_transfer";

export interface LowStockAlertClassification {
  shopStock: number;
  externalStock: number;
  totalStock: number;
  minStock: number;
  needsShopTransfer: boolean;
  needsSupplierReorder: boolean;
  alertKind: "shop_transfer_needed" | "supplier_reorder" | "ok";
  label: string;
}

export function classifyLowStockAlert(item: any): LowStockAlertClassification {
  const totalStock = Number(item?.totalStock ?? item?.stock ?? 0);
  const shopStock = Number(
    item?.shopStock ??
      (Array.isArray(item?.warehouseStocks)
        ? getProductWarehouseStock(item, 1)
        : totalStock),
  );
  const externalStock = Number(
    item?.externalStock ?? Math.max(0, totalStock - shopStock),
  );
  const minStock = Number(item?.minStock ?? 0);

  const rawAlerts = Array.isArray(item?.warehouseAlerts)
    ? item.warehouseAlerts.join(",")
    : String(item?.warehouseAlerts ?? item?.alertType ?? item?.status ?? "");

  const needsShopTransfer =
    Boolean(item?.shopTransferNeeded) ||
    rawAlerts.includes("shop_transfer_needed") ||
    (shopStock <= minStock && externalStock > 0);
  const needsSupplierReorder =
    Boolean(item?.supplierReorderNeeded) ||
    rawAlerts.includes("supplier_reorder") ||
    totalStock <= minStock;

  if (needsShopTransfer) {
    return {
      shopStock,
      externalStock,
      totalStock,
      minStock,
      needsShopTransfer: true,
      needsSupplierReorder,
      alertKind: "shop_transfer_needed",
      label: "نقص في المحل — يحتاج تحويل من المخزن الخارجي",
    };
  }
  if (needsSupplierReorder) {
    return {
      shopStock,
      externalStock,
      totalStock,
      minStock,
      needsShopTransfer: false,
      needsSupplierReorder: true,
      alertKind: "supplier_reorder",
      label: "نقص إجمالي — يحتاج شراء من المورد",
    };
  }
  return {
    shopStock,
    externalStock,
    totalStock,
    minStock,
    needsShopTransfer: false,
    needsSupplierReorder: false,
    alertKind: "ok",
    label: "متوفر",
  };
}

export function triggerQuickTransferNavigation(
  setLocation: (to: string) => void,
  payload: { productId: number; quantity?: number; notes?: string },
) {
  sessionStorage.setItem(QUICK_TRANSFER_STORAGE_KEY, JSON.stringify(payload));
  setLocation("/warehouses");
}

export function isShopWarehouse(
  warehouse?: { id?: number; warehouseId?: number; isDefault?: number | boolean } | null,
): boolean {
  if (!warehouse) return false;
  if (Boolean(warehouse.isDefault)) return true;
  const id = warehouse.id ?? warehouse.warehouseId;
  return id === 1;
}

export function isWarehouseActive(warehouse?: Partial<Warehouse> | null): boolean {
  if (!warehouse) return false;
  if (isShopWarehouse(warehouse)) return true;
  return warehouse.isActive === undefined ? true : Boolean(warehouse.isActive);
}

export function getWarehouseDisplayName(
  warehouse?: { id?: number; warehouseId?: number; name?: string; warehouseName?: string; isDefault?: number | boolean } | null,
): string {
  if (!warehouse) return "المحل";
  const rawName = (warehouse.name ?? warehouse.warehouseName ?? "").trim();
  if (isShopWarehouse(warehouse)) {
    if (!rawName) return "المحل (المستودع الرئيسي)";
    if (rawName.includes("المحل")) return rawName;
    return `المحل — ${rawName}`;
  }
  return rawName || `مخزن #${warehouse.id ?? warehouse.warehouseId ?? ""}`;
}

export function getWarehouseShortName(
  warehouse?: { id?: number; warehouseId?: number; name?: string; warehouseName?: string; isDefault?: number | boolean } | null,
): string {
  if (!warehouse) return "المحل";
  if (isShopWarehouse(warehouse)) return "المحل";
  return (warehouse.name ?? warehouse.warehouseName ?? "").trim() || "مخزن خارجي";
}

export function getProductWarehouseStock(product: any, warehouseId: number): number {
  const list: ProductWarehouseStock[] | undefined = product?.warehouseStocks;
  if (Array.isArray(list) && list.length > 0) {
    const match = list.find((w) => Number(w.warehouseId) === Number(warehouseId));
    return Number(match?.stock ?? 0);
  }
  return Number(warehouseId) === 1 ? Number(product?.stock ?? 0) : 0;
}

export function getProductWarehouseRack(product: any, warehouseId: number): string {
  const list: ProductWarehouseStock[] | undefined = product?.warehouseStocks;
  if (Array.isArray(list) && list.length > 0) {
    const match = list.find((w) => Number(w.warehouseId) === Number(warehouseId));
    return (match?.locationRack ?? "").trim();
  }
  return "";
}

export function getProductStockSplit(product: any): {
  shopStock: number;
  externalStock: number;
  totalStock: number;
  hasWarehouseData: boolean;
  entries: ProductWarehouseStock[];
} {
  const list: ProductWarehouseStock[] | undefined = product?.warehouseStocks;
  if (Array.isArray(list) && list.length > 0) {
    let shopStock = 0;
    let externalStock = 0;
    for (const entry of list) {
      const qty = Number(entry.stock || 0);
      if (isShopWarehouse(entry)) {
        shopStock += qty;
      } else {
        externalStock += qty;
      }
    }
    const totalStock = Number(product?.stock ?? shopStock + externalStock);
    return {
      shopStock,
      externalStock,
      totalStock,
      hasWarehouseData: true,
      entries: list,
    };
  }
  const total = Number(product?.stock ?? 0);
  return {
    shopStock: total,
    externalStock: 0,
    totalStock: total,
    hasWarehouseData: false,
    entries: [],
  };
}

export function invalidateAllStockQueries(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: WAREHOUSES_QUERY_KEY });
  void queryClient.invalidateQueries({ queryKey: STOCK_MATRIX_QUERY_KEY });
  void queryClient.invalidateQueries({ queryKey: TRANSFERS_QUERY_KEY });
  void queryClient.invalidateQueries({ queryKey: ["products"] });
  void queryClient.invalidateQueries({ queryKey: getListProductsQueryKey() });
  void queryClient.invalidateQueries({ queryKey: ["dashboard-low-stock"] });
  void queryClient.invalidateQueries({ queryKey: ["reports-reorder"] });
  void queryClient.invalidateQueries({ queryKey: ["/stocktaking"] });
}
