import React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
} from "@/components/ui/empty";
import { LucideIcon, Inbox } from "lucide-react";
import { cn } from "@/lib/utils";

/* ─────────────── Skeleton Loaders ─────────────── */

export interface TableSkeletonProps {
  rows?: number;
  columns?: number;
  className?: string;
  showHeader?: boolean;
}

export function TableSkeleton({
  rows = 5,
  columns = 5,
  className,
  showHeader = true,
}: TableSkeletonProps) {
  return (
    <div className={cn("w-full border rounded-xl overflow-hidden bg-card/60", className)}>
      {showHeader && (
        <div className="bg-muted/40 p-3.5 border-b flex items-center justify-between gap-4">
          {Array.from({ length: columns }).map((_, i) => (
            <Skeleton key={`th-${i}`} className="h-4 flex-1 max-w-[120px]" />
          ))}
        </div>
      )}
      <div className="divide-y divide-border/60">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={`row-${r}`} className="p-3.5 flex items-center justify-between gap-4 animate-pulse">
            {Array.from({ length: columns }).map((_, c) => (
              <Skeleton
                key={`cell-${r}-${c}`}
                className={cn(
                  "h-4 flex-1",
                  c === 0 ? "max-w-[160px]" : c === columns - 1 ? "max-w-[80px]" : "max-w-[100px]"
                )}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface KpiGridSkeletonProps {
  count?: number;
  columns?: number;
  className?: string;
}

export function KpiGridSkeleton({ count = 4, columns = 4, className }: KpiGridSkeletonProps) {
  const colClass =
    columns === 2
      ? "grid-cols-2"
      : columns === 3
      ? "grid-cols-2 md:grid-cols-3"
      : columns === 6
      ? "grid-cols-2 md:grid-cols-3 lg:grid-cols-6"
      : "grid-cols-2 lg:grid-cols-4";

  return (
    <div className={cn("grid gap-3.5", colClass, className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="bg-card border rounded-xl p-4 space-y-2.5">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-3 w-16" />
        </div>
      ))}
    </div>
  );
}

export function ChartSkeleton({ height = 280, className }: { height?: number; className?: string }) {
  return (
    <div className={cn("border rounded-xl p-5 bg-card space-y-4", className)}>
      <div className="flex justify-between items-center">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-20" />
      </div>
      <div
        style={{ height }}
        className="w-full flex items-end justify-between gap-2 pt-6 pb-2 px-4 bg-muted/20 rounded-lg"
      >
        {Array.from({ length: 12 }).map((_, i) => {
          const heights = [35, 60, 45, 80, 55, 90, 70, 40, 65, 85, 50, 75];
          const h = heights[i % heights.length];
          return (
            <div key={i} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
              <Skeleton style={{ height: `${h}%` }} className="w-full rounded-t-sm" />
              <Skeleton className="h-2.5 w-6 rounded-xs" />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─────────────── Rich Empty State ─────────────── */

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <Empty className={cn("py-12 border rounded-xl bg-card/40 my-3", className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon" className="bg-primary/10 text-primary border border-primary/20 size-12 rounded-2xl mb-1">
          <Icon className="size-6" />
        </EmptyMedia>
        <EmptyTitle className="text-base font-bold text-foreground mt-1">{title}</EmptyTitle>
        {description && (
          <EmptyDescription className="text-xs text-muted-foreground max-w-sm mt-0.5">
            {description}
          </EmptyDescription>
        )}
      </EmptyHeader>
      {action && <EmptyContent className="mt-2">{action}</EmptyContent>}
    </Empty>
  );
}
