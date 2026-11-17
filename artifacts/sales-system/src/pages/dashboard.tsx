import React from "react";
import {
  useGetDashboardStats,
  useGetRecentInvoices,
  useGetTopProducts,
  getGetDashboardStatsQueryKey,
  getGetRecentInvoicesQueryKey,
  getGetTopProductsQueryKey,
} from "@workspace/api-client-react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Package,
  ShoppingCart,
  Users,
  Wallet,
  TrendingUp,
  AlertTriangle,
} from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { useIsAdmin } from "@/lib/auth";
import { DailySummaryCard } from "@/components/daily-summary-card";

async function apiFetch<T = unknown>(path: string): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  return res.json() as Promise<T>;
}

export default function Dashboard() {
  const isAdmin = useIsAdmin();

  const { data: stats, isLoading: statsLoading } = useGetDashboardStats({
    query: { queryKey: getGetDashboardStatsQueryKey() },
  });
  const { data: recentInvoices, isLoading: invoicesLoading } =
    useGetRecentInvoices({
      query: { queryKey: getGetRecentInvoicesQueryKey() },
    });
  const { data: topProducts, isLoading: productsLoading } = useGetTopProducts({
    query: { queryKey: getGetTopProductsQueryKey() },
  });
  const { data: lowStockItems } = useQuery<any[]>({
    queryKey: ["dashboard-low-stock"],
    queryFn: () => apiFetch("/api/dashboard/low-stock"),
    staleTime: 1000 * 60 * 2,
  });

  const fmt = (amount: number) => `${amount.toLocaleString("en-US")} د.ل`;

  if (statsLoading || invoicesLoading || productsLoading) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        جاري التحميل...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-foreground mb-6">لوحة التحكم</h1>

      <DailySummaryCard />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {/* Shown to admin only */}
        {isAdmin && (
          <>
            <Card className="border-r-4 border-r-primary">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  إجمالي المبيعات
                </CardTitle>
                <ShoppingCart className="h-4 w-4 text-primary" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-foreground">
                  {fmt(stats?.totalSalesLyd || 0)}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-destructive">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  إجمالي المشتريات
                </CardTitle>
                <TrendingUp className="h-4 w-4 text-destructive" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-foreground">
                  {fmt((stats as any)?.totalPurchasesLyd || 0)}
                </div>
              </CardContent>
            </Card>

            <Card className="border-r-4 border-r-blue-500">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  إجمالي المصروفات
                </CardTitle>
                <Wallet className="h-4 w-4 text-blue-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-foreground">
                  {fmt(stats?.totalExpensesLyd || 0)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  الصافي (نقدي)
                </CardTitle>
                <Wallet className="h-4 w-4 text-green-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold text-green-600">
                  {fmt(stats?.netCashLyd || 0)}
                </div>
              </CardContent>
            </Card>
          </>
        )}

        {/* Shown to everyone */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              العملاء
            </CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">
              {stats?.totalCustomers || 0}
            </div>
          </CardContent>
        </Card>

        <Card
          className={
            stats?.lowStockCount ? "border-r-4 border-r-amber-500" : ""
          }
        >
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              نواقص المخزون
            </CardTitle>
            <AlertTriangle
              className={
                stats?.lowStockCount
                  ? "h-4 w-4 text-amber-500"
                  : "h-4 w-4 text-muted-foreground"
              }
            />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">
              {stats?.lowStockCount || 0}
            </div>
          </CardContent>
        </Card>

        {isAdmin && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                المنتجات
              </CardTitle>
              <Package className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-foreground">
                {stats?.productsCount || 0}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Low Stock Alert */}
      {lowStockItems && lowStockItems.length > 0 && (
        <Card className="border-amber-300 bg-amber-50/60 dark:bg-amber-950/20 dark:border-amber-800">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2 text-amber-800 dark:text-amber-400">
              <AlertTriangle className="h-5 w-5" />
              تنبيه — منتجات تحتاج إعادة تخزين ({lowStockItems.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-amber-200 dark:border-amber-800">
                    <TableHead className="text-right text-amber-700 dark:text-amber-400">
                      المنتج
                    </TableHead>
                    <TableHead className="text-right text-amber-700 dark:text-amber-400">
                      التصنيف
                    </TableHead>
                    <TableHead className="text-center text-amber-700 dark:text-amber-400">
                      المخزون الحالي
                    </TableHead>
                    <TableHead className="text-center text-amber-700 dark:text-amber-400">
                      الحد الأدنى
                    </TableHead>
                    <TableHead className="text-center text-amber-700 dark:text-amber-400">
                      الحالة
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lowStockItems.map((item) => (
                    <TableRow
                      key={item.id}
                      className="border-amber-200/60 dark:border-amber-800/40 hover:bg-amber-100/40 dark:hover:bg-amber-900/20"
                    >
                      <TableCell className="font-medium">{item.name}</TableCell>
                      <TableCell>
                        <span className="text-xs bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-full">
                          {item.category}
                        </span>
                      </TableCell>
                      <TableCell className="text-center">
                        <span
                          className={`font-bold text-lg ${item.stock === 0 ? "text-red-600" : "text-amber-600"}`}
                        >
                          {item.stock}
                        </span>
                      </TableCell>
                      <TableCell className="text-center text-muted-foreground">
                        {item.minStock}
                      </TableCell>
                      <TableCell className="text-center">
                        {item.stock === 0 ? (
                          <Badge variant="destructive">نفد المخزون</Badge>
                        ) : (
                          <Badge className="bg-amber-500 hover:bg-amber-600">
                            مخزون منخفض
                          </Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Invoices — everyone */}
        <Card>
          <CardHeader>
            <CardTitle>أحدث الفواتير</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>رقم</TableHead>
                  <TableHead>العميل</TableHead>
                  {isAdmin && <TableHead>القيمة</TableHead>}
                  <TableHead>الحالة</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentInvoices?.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell>#{invoice.id}</TableCell>
                    <TableCell>{invoice.customerName}</TableCell>
                    {isAdmin && (
                      <TableCell className="font-medium">
                        {fmt(invoice.totalLyd)}
                      </TableCell>
                    )}
                    <TableCell>
                      <Badge
                        variant={
                          invoice.status === "PAID" ? "default" : "secondary"
                        }
                      >
                        {invoice.status === "PAID"
                          ? "خالصة"
                          : invoice.status === "PARTIAL"
                            ? "جزئي"
                            : "آجلة"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
                {!recentInvoices?.length && (
                  <TableRow>
                    <TableCell
                      colSpan={isAdmin ? 4 : 3}
                      className="text-center text-muted-foreground"
                    >
                      لا توجد فواتير حديثة
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        {/* Top Products — admin: with revenue | sales: quantities only */}
        <Card>
          <CardHeader>
            <CardTitle>المنتجات الأكثر مبيعاً</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>المنتج</TableHead>
                  <TableHead>الكمية المباعة</TableHead>
                  {isAdmin && <TableHead>الإيرادات</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {topProducts?.map((product) => (
                  <TableRow key={product.id}>
                    <TableCell>{product.name}</TableCell>
                    <TableCell>{product.totalSold}</TableCell>
                    {isAdmin && (
                      <TableCell className="font-medium">
                        {fmt(product.revenue)}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {!topProducts?.length && (
                  <TableRow>
                    <TableCell
                      colSpan={isAdmin ? 3 : 2}
                      className="text-center text-muted-foreground"
                    >
                      لا توجد بيانات
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
