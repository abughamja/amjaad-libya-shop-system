import React, { useState } from "react";
import {
  useListSuppliers,
  useCreateSupplier,
  useDeleteSupplier,
  useUpdateSupplier,
  useAddSupplierPayment,
  getListSuppliersQueryKey,
  getListPurchasesQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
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
import {
  Plus,
  Trash2,
  ChevronRight,
  Wallet,
  ShoppingBag,
  BadgeDollarSign,
  AlertCircle,
  CreditCard,
  ArrowRight,
  Pencil,
  MessageCircle,
  FileText as StatementIcon,
} from "lucide-react";
import { openWhatsApp } from "@/lib/whatsapp";
import { supplierStatementMessage, printSupplierStatement } from "@/lib/supplier-statement";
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
import { Badge } from "@/components/ui/badge";
import { EditOnly } from "@/lib/auth";

async function apiFetch<T = unknown>(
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
  const data = await res.json();
  if (!res.ok) throw { data, status: res.status };
  return data as T;
}

const supplierSchema = z.object({
  name: z.string().min(1, "اسم المورد مطلوب"),
  contact: z.string().optional(),
});

const paymentSchema = z.object({
  amountLyd: z.coerce.number<number>().min(0.01, "أدخل مبلغ السداد"),
  paymentMethod: z.string().min(1, "اختر طريقة الدفع"),
  description: z.string().optional(),
});

function StatCard({
  label,
  value,
  sub,
  color,
}: {
  label: string;
  value: string;
  sub?: string;
  color?: string;
}) {
  return (
    <div className="bg-card border rounded-xl p-4 flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={`text-xl font-bold ${color ?? "text-foreground"}`}>
        {value}
      </span>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </div>
  );
}

function SupplierDetail({
  supplierId,
  onBack,
}: {
  supplierId: number;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<"purchases" | "payments">("purchases");
  const [isPayOpen, setIsPayOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const payMutation = useAddSupplierPayment();

  const {
    data: supplier,
    isLoading: supplierLoading,
    refetch: refetchSupplier,
  } = useQuery<any>({
    queryKey: ["supplier", supplierId],
    queryFn: () => apiFetch(`/api/suppliers/${supplierId}`),
  });
  const { data: purchases, isLoading: purchasesLoading } = useQuery<any[]>({
    queryKey: ["supplier-purchases", supplierId],
    queryFn: () => apiFetch(`/api/suppliers/${supplierId}/purchases`),
    enabled: tab === "purchases",
  });
  const {
    data: payments,
    isLoading: paymentsLoading,
    refetch: refetchPayments,
  } = useQuery<any[]>({
    queryKey: ["supplier-payments", supplierId],
    queryFn: () => apiFetch(`/api/suppliers/${supplierId}/payments`),
    enabled: tab === "payments",
  });

  const payForm = useForm<z.infer<typeof paymentSchema>>({
    resolver: zodResolver(paymentSchema),
    defaultValues: { amountLyd: 0, paymentMethod: "CASH", description: "" },
  });

  const onPaySubmit = (data: z.infer<typeof paymentSchema>) => {
    payMutation.mutate(
      { id: supplierId, data: { ...data, amountUsd: 0 } },
      {
        onSuccess: () => {
          toast({ title: "تم تسجيل الدفعة بنجاح" });
          setIsPayOpen(false);
          payForm.reset();
          refetchSupplier();
          refetchPayments();
          queryClient.invalidateQueries({
            queryKey: getListSuppliersQueryKey(),
          });
          queryClient.invalidateQueries({
            queryKey: getListPurchasesQueryKey(),
          });
        },
        onError: (err: any) =>
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error,
          }),
      },
    );
  };

  if (supplierLoading)
    return (
      <div className="py-20 text-center text-muted-foreground">
        جاري التحميل...
      </div>
    );

  const hasDebt = supplier && Number(supplier.debtLyd) > 0.01;
  const creditLyd = Number(supplier?.creditLyd || 0);

  const loadStatement = async () => {
    const [list, settings] = await Promise.all([
      apiFetch<any[]>(`/api/suppliers/${supplierId}/purchases`),
      apiFetch<any>("/api/settings"),
    ]);
    return {
      shopName: settings?.name || "المحل",
      supplierName: supplier?.name ?? "",
      debtLyd: Math.max(0, Number(supplier?.debtLyd || 0)),
      creditLyd,
      purchases: list.map((p) => ({ id: p.id, createdAt: p.createdAt, totalLyd: p.totalLyd, paidLyd: p.paidLyd, returnedLyd: p.returnedLyd })),
    };
  };
  const handlePrintStatement = async () => {
    try {
      printSupplierStatement(await loadStatement());
    } catch {
      toast({ variant: "destructive", title: "تعذر تحميل كشف الحساب" });
    }
  };
  const handleWhatsAppStatement = async () => {
    if (!supplier?.contact) {
      toast({ title: "تنبيه", description: "لا يوجد رقم تواصل لهذا المورد، سيتم فتح واتساب لاختيار جهة الاتصال يدوياً" });
    }
    try {
      openWhatsApp(supplier?.contact || "", supplierStatementMessage(await loadStatement()));
    } catch {
      toast({ variant: "destructive", title: "تعذر تحميل كشف الحساب" });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button
          variant="ghost"
          size="icon"
          onClick={onBack}
          className="h-8 w-8"
        >
          <ArrowRight className="h-4 w-4" />
        </Button>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-foreground">
              {supplier?.name}
            </h1>
            {hasDebt && <Badge variant="destructive">عليه دين</Badge>}
            {!hasDebt && (
              <Badge
                variant="secondary"
                className="bg-green-100 text-green-700"
              >
                مسدّد
              </Badge>
            )}
          </div>
          {supplier?.contact && (
            <p className="text-sm text-muted-foreground mt-0.5">
              {supplier.contact}
            </p>
          )}
        </div>
        <Button variant="outline" className="gap-2" onClick={() => void handlePrintStatement()}>
          <StatementIcon className="h-4 w-4" />
          كشف حساب
        </Button>
        <Button
          variant="outline"
          className="gap-2 text-emerald-700 border-emerald-300 hover:bg-emerald-50"
          onClick={() => void handleWhatsAppStatement()}
        >
          <MessageCircle className="h-4 w-4" />
          واتساب
        </Button>
        {hasDebt && (
          <EditOnly section="suppliers">
            <Button
              className="gap-2 bg-emerald-600 hover:bg-emerald-700"
              onClick={() => setIsPayOpen(true)}
            >
              <Wallet className="h-4 w-4" />
              سداد دين
            </Button>
          </EditOnly>
        )}
      </div>

      {/* Summary Cards */}
      <div className={`grid grid-cols-1 gap-3 ${creditLyd > 0.005 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
        <StatCard
          label="إجمالي المشتريات"
          value={
            supplier
              ? `${Number(supplier.totalPurchasedLyd).toLocaleString("en-US")} د.ل`
              : "—"
          }
          sub={`${supplier?.purchaseCount ?? 0} فاتورة شراء`}
        />
        <StatCard
          label="إجمالي المدفوع"
          value={
            supplier
              ? `${Number(supplier.totalPaidLyd).toLocaleString("en-US")} د.ل`
              : "—"
          }
          color="text-emerald-600"
        />
        <StatCard
          label="الدين المتبقي"
          value={
            supplier
              ? `${Number(supplier.debtLyd).toLocaleString("en-US")} د.ل`
              : "—"
          }
          color={hasDebt ? "text-red-600" : "text-muted-foreground"}
        />
        {creditLyd > 0.005 && (
          <StatCard
            label="رصيدنا الدائن لدى المورد"
            value={`${creditLyd.toLocaleString("en-US")} د.ل`}
            sub="يُخصم تلقائياً من المشتريات القادمة"
            color="text-emerald-600"
          />
        )}
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b pb-0">
        <button
          onClick={() => setTab("purchases")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${tab === "purchases" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
        >
          <span className="flex items-center gap-1.5">
            <ShoppingBag className="h-4 w-4" />
            المشتريات
          </span>
        </button>
        <button
          onClick={() => setTab("payments")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${tab === "payments" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
        >
          <span className="flex items-center gap-1.5">
            <CreditCard className="h-4 w-4" />
            سجل المدفوعات
          </span>
        </button>
      </div>

      {/* PURCHASES TAB */}
      {tab === "purchases" && (
        <div className="bg-card rounded-lg border shadow-sm overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">رقم الأمر</TableHead>
                <TableHead className="text-right">التاريخ</TableHead>
                <TableHead className="text-right">سعر الدولار وقت العملية</TableHead>
                <TableHead className="text-right">المنتجات</TableHead>
                <TableHead className="text-right">الإجمالي</TableHead>
                <TableHead className="text-right">المدفوع</TableHead>
                <TableHead className="text-right">المتبقي</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {purchasesLoading ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="text-center py-10 text-muted-foreground"
                  >
                    جاري التحميل...
                  </TableCell>
                </TableRow>
              ) : !purchases?.length ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10">
                    <div className="flex flex-col items-center gap-2 text-muted-foreground">
                      <ShoppingBag className="h-8 w-8 opacity-30" />
                      <span>لا توجد مشتريات من هذا المورد</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                purchases.map((p) => {
                  const debtUsd = Number(p.totalUsd) - Number(p.paidUsd);
                  const debtLyd = Number(p.totalLyd) - Number(p.paidLyd);
                  const pRate = Number(p.exchangeRate || 7.0);
                  return (
                    <React.Fragment key={p.id}>
                      <TableRow className="hover:bg-muted/50">
                        <TableCell className="font-bold text-primary">
                          #{p.id}
                        </TableCell>
                        <TableCell>
                          {new Date(p.createdAt).toLocaleDateString("ar-LY")}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950 border-amber-300">
                            1 $ = {pRate} د.ل
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {p.items.map((item: any) => (
                              <span
                                key={item.id}
                                className="text-xs bg-muted px-2 py-0.5 rounded-full"
                              >
                                {item.productName} × {item.quantity}
                              </span>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="font-medium">
                          {Number(p.totalUsd) > 0 && (
                            <div>
                              {Number(p.totalUsd).toLocaleString("en-US")} $
                            </div>
                          )}
                          {Number(p.totalLyd) > 0 && (
                            <div>
                              {Number(p.totalLyd).toLocaleString("en-US")} د.ل
                            </div>
                          )}
                          {!Number(p.totalUsd) && !Number(p.totalLyd) && "—"}
                        </TableCell>
                        <TableCell className="text-emerald-600">
                          {Number(p.paidUsd) > 0 && (
                            <div>
                              {Number(p.paidUsd).toLocaleString("en-US")} $
                            </div>
                          )}
                          {Number(p.paidLyd) > 0 && (
                            <div>
                              {Number(p.paidLyd).toLocaleString("en-US")} د.ل
                            </div>
                          )}
                          {!Number(p.paidUsd) && !Number(p.paidLyd) && (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {debtUsd > 0.01 || debtLyd > 0.01 ? (
                            <div className="text-red-600 font-semibold">
                              {debtUsd > 0.01 && (
                                <div>{debtUsd.toLocaleString("en-US")} $</div>
                              )}
                              {debtLyd > 0.01 && (
                                <div>{debtLyd.toLocaleString("en-US")} د.ل</div>
                              )}
                            </div>
                          ) : (
                            <Badge
                              variant="secondary"
                              className="bg-green-100 text-green-700 text-xs"
                            >
                              مسدّد
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    </React.Fragment>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* PAYMENTS TAB */}
      {tab === "payments" && (
        <div className="bg-card rounded-lg border shadow-sm">
          {hasDebt && (
            <div className="flex items-center justify-between p-4 border-b bg-amber-500/10 rounded-t-lg">
              <div className="flex items-center gap-2 text-amber-700">
                <AlertCircle className="h-5 w-5" />
                <span className="text-sm font-medium">
                  يوجد دين متبقي على هذا المورد
                </span>
              </div>
              <EditOnly section="suppliers">
                <Button
                  size="sm"
                  className="gap-1.5 bg-emerald-600 hover:bg-emerald-700"
                  onClick={() => setIsPayOpen(true)}
                >
                  <Wallet className="h-4 w-4" />
                  سداد
                </Button>
              </EditOnly>
            </div>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">التاريخ</TableHead>
                <TableHead className="text-right">المبلغ (د.ل)</TableHead>
                <TableHead className="text-right">طريقة الدفع</TableHead>
                <TableHead className="text-right">الملاحظة</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paymentsLoading ? (
                <TableRow>
                  <TableCell
                    colSpan={4}
                    className="text-center py-10 text-muted-foreground"
                  >
                    جاري التحميل...
                  </TableCell>
                </TableRow>
              ) : !payments?.length ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-10">
                    <div className="flex flex-col items-center gap-2 text-muted-foreground">
                      <CreditCard className="h-8 w-8 opacity-30" />
                      <span>لا توجد مدفوعات مسجلة لهذا المورد</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                payments.map((pay) => (
                  <TableRow key={pay.id} className="hover:bg-muted/50">
                    <TableCell>
                      {new Date(pay.createdAt).toLocaleDateString("ar-LY")}
                    </TableCell>
                    <TableCell className="font-semibold text-emerald-600">
                      {Number(pay.amountLyd).toLocaleString("en-US")} د.ل
                    </TableCell>
                    <TableCell>
                      {pay.paymentMethod === "CASH"
                        ? "نقدي"
                        : pay.paymentMethod === "BANK"
                          ? "تحويل"
                          : pay.paymentMethod}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {pay.description || "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* PAY DIALOG */}
      <Dialog open={isPayOpen} onOpenChange={setIsPayOpen}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5 text-emerald-600" />
              سداد دين — {supplier?.name}
            </DialogTitle>
          </DialogHeader>
          {hasDebt && (
            <div className="bg-red-500/10 border border-red-200 rounded-lg p-3 text-sm text-red-700">
              <span className="font-semibold">الدين الحالي: </span>
              {Number(supplier.debtLyd).toLocaleString("en-US")} د.ل
            </div>
          )}
          <Form {...payForm}>
            <form
              onSubmit={payForm.handleSubmit(onPaySubmit)}
              className="space-y-4"
            >
              <FormField
                control={payForm.control}
                name="amountLyd"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>المبلغ (د.ل)</FormLabel>
                    <FormControl>
                      <NumericInput
                        min={0}
                        value={field.value}
                        onChange={field.onChange}
                        placeholder="0.00"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={payForm.control}
                name="paymentMethod"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>طريقة الدفع</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="اختر" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="CASH">نقدي</SelectItem>
                        <SelectItem value="BANK">تحويل بنكي</SelectItem>
                        <SelectItem value="CHECK">شيك</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={payForm.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>ملاحظة (اختياري)</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder="مثال: دفعة جزئية لفاتورة #12"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsPayOpen(false)}
                >
                  إلغاء
                </Button>
                <Button
                  type="submit"
                  className="bg-emerald-600 hover:bg-emerald-700"
                  disabled={payMutation.isPending}
                >
                  {payMutation.isPending ? "جاري التسجيل..." : "تسجيل الدفعة"}
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function Suppliers() {
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: suppliers, isLoading } = useListSuppliers({
    query: { queryKey: getListSuppliersQueryKey() },
  });
  const createMutation = useCreateSupplier();
  const deleteMutation = useDeleteSupplier();
  const updateMutation = useUpdateSupplier();
  const [deleteSupplierId, setDeleteSupplierId] = useState<number | null>(null);
  const [editingSupplier, setEditingSupplier] = useState<{
    id: number;
    name: string;
    contact?: string | null;
  } | null>(null);

  const form = useForm<z.infer<typeof supplierSchema>>({
    resolver: zodResolver(supplierSchema),
    defaultValues: { name: "", contact: "" },
  });

  const editForm = useForm<z.infer<typeof supplierSchema>>({
    resolver: zodResolver(supplierSchema),
    defaultValues: { name: "", contact: "" },
  });

  const onSubmit = (data: z.infer<typeof supplierSchema>) => {
    createMutation.mutate(
      { data },
      {
        onSuccess: () => {
          toast({ title: "تم إضافة المورد بنجاح" });
          setIsAddOpen(false);
          form.reset();
          queryClient.invalidateQueries({
            queryKey: getListSuppliersQueryKey(),
          });
        },
        onError: (err: any) =>
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error ?? "تعذر إضافة المورد",
          }),
      },
    );
  };

  const handleEditOpen = (
    e: React.MouseEvent,
    s: { id: number; name: string; contact?: string | null },
  ) => {
    e.stopPropagation();
    setEditingSupplier(s);
    editForm.reset({ name: s.name, contact: s.contact ?? "" });
  };

  const onEditSubmit = (data: z.infer<typeof supplierSchema>) => {
    if (!editingSupplier) return;
    updateMutation.mutate(
      { id: editingSupplier.id, data },
      {
        onSuccess: () => {
          toast({ title: "تم تعديل المورد بنجاح" });
          setEditingSupplier(null);
          queryClient.invalidateQueries({
            queryKey: getListSuppliersQueryKey(),
          });
        },
        onError: () =>
          toast({
            variant: "destructive",
            title: "خطأ",
            description: "تعذر تعديل المورد",
          }),
      },
    );
  };

  const handleDelete = (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    setDeleteSupplierId(id);
  };

  const confirmDeleteSupplier = () => {
    if (!deleteSupplierId) return;
    deleteMutation.mutate(
      { id: deleteSupplierId },
      {
        onSuccess: () => {
          toast({ title: "تم الحذف" });
          queryClient.invalidateQueries({
            queryKey: getListSuppliersQueryKey(),
          });
          setDeleteSupplierId(null);
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error ?? "تعذر حذف المورد",
          });
          setDeleteSupplierId(null);
        },
      },
    );
  };

  if (selectedId !== null) {
    return (
      <SupplierDetail
        supplierId={selectedId}
        onBack={() => setSelectedId(null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-foreground">الموردون</h1>
        <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
          <EditOnly section="suppliers">
            <Button className="gap-2" onClick={() => setIsAddOpen(true)}>
              <Plus className="h-4 w-4" />
              مورد جديد
            </Button>
          </EditOnly>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>إضافة مورد جديد</DialogTitle>
            </DialogHeader>
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit(onSubmit)}
                className="space-y-4"
              >
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>الاسم</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="contact"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>معلومات التواصل</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className="flex justify-end gap-2 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsAddOpen(false)}
                  >
                    إلغاء
                  </Button>
                  <Button type="submit" disabled={createMutation.isPending}>
                    حفظ
                  </Button>
                </div>
              </form>
            </Form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="bg-card rounded-lg border shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">اسم المورد</TableHead>
              <TableHead className="text-right">معلومات التواصل</TableHead>
              <TableHead className="text-right">الدين الكلي</TableHead>
              <TableHead className="text-right">الحالة</TableHead>
              <TableHead className="w-[80px]"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="text-center py-10 text-muted-foreground"
                >
                  جاري التحميل...
                </TableCell>
              </TableRow>
            ) : !suppliers?.length ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="text-center py-10 text-muted-foreground"
                >
                  لا يوجد موردون مسجلون
                </TableCell>
              </TableRow>
            ) : (
              suppliers.map((supplier) => (
                <TableRow
                  key={supplier.id}
                  className="hover:bg-primary/5 cursor-pointer transition-colors"
                  onClick={() => setSelectedId(supplier.id)}
                >
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {supplier.name}
                      </span>
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {supplier.contact || "—"}
                  </TableCell>
                  <TableCell
                    className={`font-bold ${supplier.totalDebt > 0.01 ? "text-red-600" : "text-muted-foreground"}`}
                  >
                    {supplier.totalDebt > 0.01
                      ? `${Number(supplier.totalDebt).toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل`
                      : "لا يوجد دين"}
                    {Number((supplier as any).creditLyd) > 0.005 && (
                      <div className="text-xs font-normal text-emerald-600">
                        رصيد دائن لدينا: {Number((supplier as any).creditLyd).toLocaleString("en-US")} د.ل
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    {supplier.totalDebt > 0.01 ? (
                      <Badge variant="destructive">عليه دين</Badge>
                    ) : (
                      <Badge
                        variant="secondary"
                        className="bg-green-100 text-green-700"
                      >
                        مسدّد
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1 justify-end">
                      <EditOnly section="suppliers">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-blue-500 hover:text-blue-700 hover:bg-blue-500/10"
                          onClick={(e) => handleEditOpen(e, supplier)}
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </EditOnly>
                      <EditOnly section="suppliers">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-red-500 hover:text-red-700 hover:bg-red-500/10"
                          onClick={(e) => handleDelete(e, supplier.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </EditOnly>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* EDIT SUPPLIER DIALOG */}
      <Dialog
        open={!!editingSupplier}
        onOpenChange={(open) => {
          if (!open) setEditingSupplier(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>تعديل المورد</DialogTitle>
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
                    <FormLabel>الاسم</FormLabel>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={editForm.control}
                name="contact"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>معلومات التواصل</FormLabel>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex justify-end gap-2 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingSupplier(null)}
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

      <ConfirmDialog
        open={deleteSupplierId !== null}
        onOpenChange={(open) => !open && setDeleteSupplierId(null)}
        title="تأكيد حذف المورد"
        description="هل أنت متأكد من حذف هذا المورد؟ لا يمكن التراجع عن هذه العملية."
        confirmText="حذف المورد"
        variant="destructive"
        onConfirm={confirmDeleteSupplier}
      />
    </div>
  );
}
