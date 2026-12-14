import React from "react";
import { Store, Warehouse as WarehouseIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { isShopWarehouse } from "@/lib/warehouses";

interface WarehouseBadgeProps {
  warehouse?: {
    id?: number;
    warehouseId?: number;
    name?: string;
    warehouseName?: string;
    isDefault?: number | boolean;
  } | null;
  label?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Distinct visual badge differentiating Main Shop (المحل - Emerald + Store)
 * from External Storage (المخزن الخارجي - Sky + Warehouse).
 */
export function WarehouseBadge({
  warehouse,
  label,
  compact = false,
  className,
}: WarehouseBadgeProps) {
  const isShop = isShopWarehouse(warehouse);
  const text =
    label ??
    (isShop
      ? "المحل"
      : (warehouse?.name ?? warehouse?.warehouseName ?? "مخزن خارجي"));

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full font-bold border shrink-0",
        compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs",
        isShop
          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
          : "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
        className,
      )}
    >
      {isShop ? (
        <Store className={cn(compact ? "h-3 w-3" : "h-3.5 w-3.5", "shrink-0")} />
      ) : (
        <WarehouseIcon className={cn(compact ? "h-3 w-3" : "h-3.5 w-3.5", "shrink-0")} />
      )}
      <span className="truncate">{text}</span>
    </span>
  );
}
