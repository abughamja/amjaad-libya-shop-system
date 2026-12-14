import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WarehouseBadge } from "@/components/warehouse-badge";

async function apiFetch<T = unknown>(path: string): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const data = await res.json();
  if (!res.ok) throw { data, status: res.status };
  return data as T;
}

const REASONS: Record<string, string> = {
  opening: "رصيد افتتاحي",
  sale: "بيع",
  sale_return: "مرتجع من عميل",
  quote_converted: "بيع (من عرض سعر)",
  invoice_deleted: "حذف فاتورة بيع",
  purchase: "شراء",
  purchase_deleted: "حذف فاتورة مشتريات",
  purchase_return: "إرجاع للمورد",
  stocktake: "تسوية جرد",
  manual_edit: "تعديل يدوي",
  unpack: "تجزئة علبة",
  transfer_out: "تحويل صادر من المخزن",
  transfer_in: "تحويل وارد إلى المخزن",
  scrap: "إتلاف / هالك مخزني",
};

const fmtQty = (n: number) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 3 });

function reference(m: any) {
  if (!m.refId) return "—";
  if (m.refType === "invoice") return `فاتورة #${m.refId}`;
  if (m.refType === "purchase") return `مشتريات #${m.refId}`;
  if (m.refType === "stocktake") return `جرد #${m.refId}`;
  if (m.refType === "product") return `منتج #${m.refId}`;
  if (m.refType === "unpack") return `تجزئة #${m.refId}`;
  if (m.refType === "transfer") return `تحويل #${m.refId}`;
  if (m.refType === "scrap") return `هالك #${m.refId}`;
  return `مرجع #${m.refId}`;
}

/** Every change to a product's stock, with who/when/why and the balance after it. */
export function StockMovementsDialog({ productId, onClose }: { productId: number | null; onClose: () => void }) {
  const { data, isLoading } = useQuery<any>({
    queryKey: ["stock-movements", productId],
    queryFn: () => apiFetch(`/api/products/${productId}/movements`),
    enabled: productId !== null,
  });
  const rows: any[] = data?.movements ? [...data.movements].reverse() : [];

  return (
    <Dialog open={productId !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[820px]" dir="rtl">
        <DialogHeader className="text-right pr-8">
          <DialogTitle className="text-right">
            حركة المخزون — {data?.name ?? ""}
            {data && (
              <span className="text-sm font-normal text-muted-foreground mr-2">
                (الرصيد الحالي: {fmtQty(data.currentStock)} {data.unit})
              </span>
            )}
          </DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <div className="py-10 flex justify-center">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-muted-foreground text-sm">لا توجد حركات مسجلة</div>
        ) : (
          <div className="max-h-[60vh] overflow-auto border rounded-lg" dir="rtl">
            <Table className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="text-right w-[22%]">التاريخ</TableHead>
                  <TableHead className="text-right w-[22%]">الحركة</TableHead>
                  <TableHead className="text-center w-[16%]">المرجع</TableHead>
                  <TableHead className="text-center w-[12%]">الكمية</TableHead>
                  <TableHead className="text-center w-[12%]">الرصيد بعدها</TableHead>
                  <TableHead className="text-center w-[16%]">المستخدم</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((m) => (
                  <TableRow key={m.id} className="text-sm">
                    <TableCell className="text-right text-xs">
                      {new Date(m.createdAt).toLocaleDateString("en-CA")}{" "}
                      <span className="text-muted-foreground">
                        {new Date(m.createdAt).toLocaleTimeString("ar-LY", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>{REASONS[m.reason] ?? m.reason}</span>
                        {m.warehouseId && (
                          <WarehouseBadge
                            warehouse={{
                              id: m.warehouseId,
                              name: m.warehouseName,
                              isDefault: m.warehouseId === 1 ? 1 : 0,
                            }}
                            compact
                          />
                        )}
                      </div>
                      {m.note && <div className="text-[10px] text-muted-foreground truncate" title={m.note}>{m.note}</div>}
                    </TableCell>
                    <TableCell className="text-center text-xs">{reference(m)}</TableCell>
                    <TableCell
                      className={`text-center font-mono font-bold ${m.change > 0 ? "text-emerald-600 dark:text-emerald-400" : m.change < 0 ? "text-rose-600 dark:text-rose-400" : ""}`}
                      dir="ltr"
                    >
                      {m.change > 0 ? "+" : ""}
                      {fmtQty(m.change)}
                    </TableCell>
                    <TableCell className="text-center font-mono">{fmtQty(m.stockAfter)}</TableCell>
                    <TableCell className="text-center text-xs">{m.createdBy || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
