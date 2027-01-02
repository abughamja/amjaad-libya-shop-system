import React, { useState } from "react";
import { getDesktopIpc } from "@/lib/desktop";
import {
  openWhatsApp,
  customerStatementMessage,
  paymentReceiptMessage,
  type ReceiptInvoice,
} from "@/lib/whatsapp";
import {
  useListCustomers,
  useCreateCustomer,
  useDeleteCustomer,
  getListCustomersQueryKey,
  getListInvoicesQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/numeric-input";
import { ConfirmDialog } from "@/components/confirm-dialog";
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
  ArrowRight,
  Wallet,
  FileText,
  CreditCard,
  AlertCircle,
  Printer,
  Search,
  MessageCircle,
  Receipt,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { RECEIPT_FIT_CSS, RECEIPT_PAGE_CSS } from "@/lib/receipt-page";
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

const customerSchema = z.object({
  name: z.string().min(1, "اسم العميل مطلوب"),
  phone: z.string().optional(),
  address: z.string().optional(),
  creditLimitLyd: z.coerce.number<number>().min(0).optional(),
});

const paymentSchema = z.object({
  amountLyd: z.coerce.number<number>().min(0.01, "أدخل مبلغ الاستلام"),
  paymentMethod: z.string().min(1, "اختر طريقة الدفع"),
  description: z.string().optional(),
});

/** A debt payment and what it settled, from the payment or receipt endpoints. */
interface PaymentReceipt {
  id: number;
  createdAt: string;
  amountLyd: number;
  paymentMethod: string;
  description: string | null;
  customerName: string;
  customerPhone: string | null;
  cleared: (ReceiptInvoice & { invoiceDate: string })[];
  balanceAfterLyd: number;
  creditAfterLyd: number;
}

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

const statusLabel = (s: string) =>
  ({
    PAID: "مدفوعة",
    PARTIAL: "جزئي",
    UNPAID: "غير مدفوعة",
    Completed: "مدفوعة",
  })[s] ?? s;
const statusVariant = (
  s: string,
): "default" | "secondary" | "outline" | "destructive" =>
  s === "PAID" || s === "Completed"
    ? "default"
    : s === "PARTIAL"
      ? "secondary"
      : s === "UNPAID"
        ? "destructive"
        : "outline";
const paymentMethodLabel = (m: string) =>
  ({
    CASH: "نقدي",
    BANK_TRANSFER: "حوالة مصرفية",
    BANK_CARD: "بطاقة مصرفية",
    CERTIFIED_CHECK: "صك مصدق",
    BANK: "تحويل",
    CHECK: "شيك",
    Cash: "نقدي",
  })[m] ?? m;

function CustomerDetail({
  customerId,
  onBack,
}: {
  customerId: number;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<"invoices" | "payments">("invoices");
  const [isPayOpen, setIsPayOpen] = useState(false);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [isCreditLimitOpen, setIsCreditLimitOpen] = useState(false);
  const [creditLimitInput, setCreditLimitInput] = useState<number>(0);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const {
    data: customer,
    isLoading: customerLoading,
    refetch: refetchCustomer,
  } = useQuery<any>({
    queryKey: ["customer", customerId],
    queryFn: () => apiFetch(`/api/customers/${customerId}`),
  });
  const { data: invoices, isLoading: invoicesLoading } = useQuery<any[]>({
    queryKey: ["customer-invoices", customerId],
    queryFn: () => apiFetch(`/api/customers/${customerId}/invoices`),
  });
  const {
    data: payments,
    isLoading: paymentsLoading,
    refetch: refetchPayments,
  } = useQuery<any[]>({
    queryKey: ["customer-payments", customerId],
    queryFn: () => apiFetch(`/api/customers/${customerId}/payments`),
  });
  const { data: companySettings } = useQuery<any>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
    staleTime: 1000 * 60 * 10,
  });

  const handlePrintStatement = () => window.print();

  const payForm = useForm<z.infer<typeof paymentSchema>>({
    resolver: zodResolver(paymentSchema),
    defaultValues: { amountLyd: 0, paymentMethod: "CASH", description: "" },
  });

  const onPaySubmit = async (data: z.infer<typeof paymentSchema>) => {
    try {
      const created = await apiFetch<PaymentReceipt>(`/api/customers/${customerId}/payments`, {
        method: "POST",
        body: JSON.stringify(data),
      });
      toast({ title: "تم تسجيل الدفعة بنجاح" });
      setIsPayOpen(false);
      setReceipt(created);
      payForm.reset();
      refetchCustomer();
      refetchPayments();
      queryClient.invalidateQueries({ queryKey: ["customer-invoices", customerId] });
      queryClient.invalidateQueries({ queryKey: getListCustomersQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err?.data?.error,
      });
    }
  };

  if (customerLoading)
    return (
      <div className="py-20 text-center text-muted-foreground">
        جاري التحميل...
      </div>
    );

  const hasDebt = customer && Number(customer.totalDebt) > 0.01;
  const fmt = (n: number) => `${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })} د.ل`;

  const handleWhatsAppStatement = () => {
    if (!customer) return;
    if (!customer.phone) {
      toast({ title: "تنبيه", description: "لا يوجد رقم هاتف مسجل لهذا العميل، سيتم فتح واتساب لاختيار جهة الاتصال يدوياً" });
    }
    openWhatsApp(
      customer.phone || "",
      customerStatementMessage({
        shopName: companySettings?.name || "المحل",
        shopPhone: companySettings?.phone,
        customerName: customer.name,
        debtLyd: Number(customer.totalDebt) || 0,
        invoices: invoices ?? [],
      }),
    );
  };

  const openReceipt = async (paymentId: number) => {
    try {
      setReceipt(
        await apiFetch<PaymentReceipt>(`/api/customers/${customerId}/payments/${paymentId}/receipt`),
      );
    } catch (err: any) {
      toast({ variant: "destructive", title: "تعذر تحميل الإيصال", description: err?.data?.error });
    }
  };

  // Like sales receipts: straight to the receipt printer in the desktop app, else the print dialog
  const handlePrintReceipt = async () => {
    const printEl = document.getElementById("print-payment-receipt");
    if (printEl && getDesktopIpc()) {
      try {
        const ipcRenderer = getDesktopIpc()!;
        const printerName = localStorage.getItem("receipt_printer") || "";
        const res = await ipcRenderer.invoke("print-silent", {
          printerName,
          htmlContent: `<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"/><title>إيصال استلام دفعة</title><style>*{box-sizing:border-box;}body{font-family:Cairo,sans-serif;padding:0;overflow:hidden;}${RECEIPT_FIT_CSS}table{width:100%;border-collapse:collapse;table-layout:fixed;}th,td{padding:3px 2px;font-size:11px;word-wrap:break-word;overflow-wrap:break-word;}</style></head><body>${printEl.innerHTML}</body></html>`,
          format: "receipt",
        });
        if (res?.success) {
          toast({ title: "تمت طباعة الإيصال", description: `عبر الطابعة: ${printerName}` });
          return;
        }
        if (res?.needsDriver) {
          toast({ variant: "destructive", title: "تنبيه طابعة POS-80 عبر USB", description: res.message });
        }
      } catch (e) {
        console.warn("Electron print failed, falling back to browser print", e);
      }
    }
    window.print();
  };

  const handleWhatsAppReceipt = () => {
    if (!receipt) return;
    if (!receipt.customerPhone) {
      toast({ title: "تنبيه", description: "لا يوجد رقم هاتف مسجل لهذا العميل، سيتم فتح واتساب لاختيار جهة الاتصال يدوياً" });
    }
    openWhatsApp(
      receipt.customerPhone || "",
      paymentReceiptMessage({
        shopName: companySettings?.name || "المحل",
        shopPhone: companySettings?.phone,
        customerName: receipt.customerName,
        receiptId: receipt.id,
        amountLyd: receipt.amountLyd,
        method: paymentMethodLabel(receipt.paymentMethod),
        date: receipt.createdAt,
        cleared: receipt.cleared,
        balanceAfterLyd: receipt.balanceAfterLyd,
        creditAfterLyd: receipt.creditAfterLyd,
      }),
    );
  };

  const handleEditCreditLimit = () => {
    if (!customer) return;
    setCreditLimitInput(Number(customer.creditLimitLyd ?? 0));
    setIsCreditLimitOpen(true);
  };

  const submitCreditLimit = async () => {
    if (!customer) return;
    const value = Number(creditLimitInput);
    if (!Number.isFinite(value) || value < 0) {
      toast({ variant: "destructive", title: "قيمة غير صالحة" });
      return;
    }
    try {
      await apiFetch(`/api/customers/${customerId}`, {
        method: "PUT",
        body: JSON.stringify({
          name: customer.name,
          phone: customer.phone ?? undefined,
          address: customer.address ?? undefined,
          creditLimitLyd: value,
        }),
      });
      toast({ title: "تم تحديث حد الائتمان" });
      setIsCreditLimitOpen(false);
      refetchCustomer();
      queryClient.invalidateQueries({ queryKey: getListCustomersQueryKey() });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err?.data?.error });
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
              {customer?.name}
            </h1>
            {hasDebt ? (
              <Badge variant="destructive">عليه دين</Badge>
            ) : (
              <Badge
                variant="secondary"
                className="bg-green-100 text-green-700"
              >
                مسدّد
              </Badge>
            )}
          </div>
          <div className="flex gap-4 mt-0.5 text-sm text-muted-foreground flex-wrap">
            {customer?.phone && <span>📞 {customer.phone}</span>}
            {customer?.address && <span>📍 {customer.address}</span>}
            {!customer?.isGeneral && (
              <EditOnly section="customers">
                <button
                  type="button"
                  className="hover:text-primary underline-offset-2 hover:underline"
                  onClick={handleEditCreditLimit}
                  title="تعديل حد الائتمان"
                >
                  💳 حد الائتمان:{" "}
                  {Number(customer?.creditLimitLyd) > 0 ? fmt(customer.creditLimitLyd) : "بدون حد"}
                  {Number(customer?.creditLimitLyd) > 0 &&
                    Number(customer?.totalDebt) > Number(customer?.creditLimitLyd) && (
                      <span className="text-red-600 font-bold"> (متجاوز)</span>
                    )}
                </button>
              </EditOnly>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            className="gap-2"
            onClick={handlePrintStatement}
          >
            <Printer className="h-4 w-4" />
            كشف حساب
          </Button>
          <Button
            variant="outline"
            className="gap-2 text-emerald-700 border-emerald-300 hover:bg-emerald-50"
            onClick={handleWhatsAppStatement}
            title={customer?.phone ? "إرسال كشف الحساب عبر واتساب" : "لا يوجد رقم هاتف للعميل"}
          >
            <MessageCircle className="h-4 w-4" />
            واتساب
          </Button>
          {hasDebt && (
            <EditOnly section="customers">
              <Button
                className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                onClick={() => setIsPayOpen(true)}
              >
                <Wallet className="h-4 w-4" />
                استلام دفعة
              </Button>
            </EditOnly>
          )}
        </div>
      </div>

      {/* ── Print-only customer statement (the payment receipt prints instead while open) ── */}
      <div
        className={receipt ? "hidden" : "print-only"}
        style={{ fontFamily: "Cairo, sans-serif", direction: "rtl" }}
      >
        {/* Company header */}
        <div
          style={{
            textAlign: "center",
            borderBottom: "3px double #000",
            paddingBottom: 10,
            marginBottom: 16,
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
                marginBottom: 6,
              }}
            >
              <img
                src={companySettings.logo_url}
                alt="logo"
                style={{
                  width: companySettings.logo_width ? `${companySettings.logo_width}px` : "120px",
                  maxWidth: "280px",
                  maxHeight: "80px",
                  objectFit: "contain",
                }}
              />
            </div>
          )}
          {companySettings?.name && (
            <p style={{ margin: "0 0 2px", fontSize: 16, fontWeight: "bold" }}>
              {companySettings.name}
            </p>
          )}
          {companySettings?.address && (
            <p style={{ margin: "1px 0", fontSize: 11, color: "#555" }}>
              {companySettings.address}
            </p>
          )}
          {companySettings?.phone && (
            <p style={{ margin: "1px 0", fontSize: 11, color: "#555" }}>
              {companySettings.phone}
            </p>
          )}
          <div
            style={{
              borderTop: "1px dashed #ccc",
              marginTop: 8,
              paddingTop: 8,
            }}
          >
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: "bold" }}>
              كشف حساب عميل
            </h1>
            <p style={{ margin: "4px 0 0", fontSize: 13 }}>{customer?.name}</p>
            {customer?.phone && (
              <p style={{ margin: "2px 0 0", fontSize: 11, color: "#555" }}>
                📞 {customer.phone}
              </p>
            )}
            <p style={{ margin: "4px 0 0", fontSize: 11, color: "#555" }}>
              تاريخ الطباعة:{" "}
              {new Date().toLocaleDateString("ar-LY", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </p>
          </div>
        </div>

        {/* Summary */}
        <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
          {[
            {
              label: "إجمالي الفواتير",
              value: fmt(customer?.totalInvoiced ?? 0),
              color: "#1e3a5f",
            },
            {
              label: "إجمالي المدفوع",
              value: fmt(customer?.totalPaid ?? 0),
              color: "#16a34a",
            },
            {
              label: "الرصيد المتبقي",
              value: fmt(customer?.totalDebt ?? 0),
              color: Number(customer?.totalDebt) > 0.01 ? "#dc2626" : "#6b7280",
            },
          ].map((s) => (
            <div
              key={s.label}
              style={{
                flex: 1,
                border: "1px solid #ddd",
                borderRadius: 6,
                padding: "8px 12px",
                textAlign: "center",
              }}
            >
              <p style={{ margin: 0, fontSize: 11, color: "#555" }}>
                {s.label}
              </p>
              <p
                style={{
                  margin: "4px 0 0",
                  fontSize: 15,
                  fontWeight: "bold",
                  color: s.color,
                }}
              >
                {s.value}
              </p>
            </div>
          ))}
        </div>

        {/* Invoices table */}
        <h3
          style={{
            fontSize: 13,
            fontWeight: "bold",
            borderBottom: "1px solid #ccc",
            paddingBottom: 4,
            marginBottom: 8,
          }}
        >
          الفواتير
        </h3>
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: 12,
            marginBottom: 16,
          }}
        >
          <thead>
            <tr style={{ backgroundColor: "#f3f4f6" }}>
              <th
                style={{
                  textAlign: "right",
                  padding: "5px 8px",
                  border: "1px solid #ddd",
                }}
              >
                رقم
              </th>
              <th
                style={{
                  textAlign: "right",
                  padding: "5px 8px",
                  border: "1px solid #ddd",
                }}
              >
                التاريخ
              </th>
              <th
                style={{
                  textAlign: "right",
                  padding: "5px 8px",
                  border: "1px solid #ddd",
                }}
              >
                سعر الصرف
              </th>
              <th
                style={{
                  textAlign: "right",
                  padding: "5px 8px",
                  border: "1px solid #ddd",
                }}
              >
                الإجمالي
              </th>
              <th
                style={{
                  textAlign: "right",
                  padding: "5px 8px",
                  border: "1px solid #ddd",
                }}
              >
                المدفوع
              </th>
              <th
                style={{
                  textAlign: "right",
                  padding: "5px 8px",
                  border: "1px solid #ddd",
                }}
              >
                المتبقي
              </th>
              <th
                style={{
                  textAlign: "right",
                  padding: "5px 8px",
                  border: "1px solid #ddd",
                }}
              >
                الحالة
              </th>
            </tr>
          </thead>
          <tbody>
            {(Array.isArray(invoices) ? invoices : []).map((inv) => {
              const isPaid =
                inv.status === "PAID" || inv.status === "Completed";
              const remaining = isPaid
                ? 0
                : Math.max(0, Number(inv.totalLyd) - Number(inv.paidLyd));
              const invRate = Number(inv.exchangeRate || 7.0);
              return (
                <tr key={inv.id}>
                  <td
                    style={{
                      padding: "4px 8px",
                      border: "1px solid #ddd",
                      fontWeight: "bold",
                    }}
                  >
                    #{inv.id}
                  </td>
                  <td style={{ padding: "4px 8px", border: "1px solid #ddd" }}>
                    {new Date(inv.createdAt).toLocaleDateString("ar-LY")}
                  </td>
                  <td style={{ padding: "4px 8px", border: "1px solid #ddd", fontFamily: "monospace", fontSize: 11 }}>
                    1 $ = {invRate} د.ل
                  </td>
                  <td style={{ padding: "4px 8px", border: "1px solid #ddd" }}>
                    {fmt(inv.totalLyd)}
                  </td>
                  <td
                    style={{
                      padding: "4px 8px",
                      border: "1px solid #ddd",
                      color: "#16a34a",
                    }}
                  >
                    {fmt(Number(inv.paidLyd))}
                  </td>
                  <td
                    style={{
                      padding: "4px 8px",
                      border: "1px solid #ddd",
                      color: remaining > 0.01 ? "#dc2626" : "#6b7280",
                      fontWeight: remaining > 0.01 ? "bold" : "normal",
                    }}
                  >
                    {remaining > 0.01 ? fmt(remaining) : "مسدّد"}
                  </td>
                  <td style={{ padding: "4px 8px", border: "1px solid #ddd" }}>
                    {statusLabel(inv.status)}
                  </td>
                </tr>
              );
            })}
            {!invoices?.length && (
              <tr>
                <td
                  colSpan={7}
                  style={{ textAlign: "center", padding: 12, color: "#999" }}
                >
                  لا توجد فواتير
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Payments table */}
        {(payments ?? []).length > 0 && (
          <>
            <h3
              style={{
                fontSize: 13,
                fontWeight: "bold",
                borderBottom: "1px solid #ccc",
                paddingBottom: 4,
                marginBottom: 8,
              }}
            >
              سجل المدفوعات
            </h3>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 12,
                marginBottom: 16,
              }}
            >
              <thead>
                <tr style={{ backgroundColor: "#f3f4f6" }}>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "5px 8px",
                      border: "1px solid #ddd",
                    }}
                  >
                    التاريخ
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "5px 8px",
                      border: "1px solid #ddd",
                    }}
                  >
                    المبلغ
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "5px 8px",
                      border: "1px solid #ddd",
                    }}
                  >
                    طريقة الدفع
                  </th>
                  <th
                    style={{
                      textAlign: "right",
                      padding: "5px 8px",
                      border: "1px solid #ddd",
                    }}
                  >
                    ملاحظة
                  </th>
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(payments) ? payments : []).map((pay) => (
                  <tr key={pay.id}>
                    <td
                      style={{ padding: "4px 8px", border: "1px solid #ddd" }}
                    >
                      {new Date(pay.createdAt).toLocaleDateString("ar-LY")}
                    </td>
                    <td
                      style={{
                        padding: "4px 8px",
                        border: "1px solid #ddd",
                        color: "#16a34a",
                        fontWeight: "bold",
                      }}
                    >
                      {fmt(pay.amountLyd)}
                    </td>
                    <td
                      style={{ padding: "4px 8px", border: "1px solid #ddd" }}
                    >
                      {paymentMethodLabel(pay.paymentMethod)}
                    </td>
                    <td
                      style={{
                        padding: "4px 8px",
                        border: "1px solid #ddd",
                        color: "#555",
                      }}
                    >
                      {pay.description || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {/* Footer note */}
        {companySettings?.footer_note && (
          <p
            style={{
              textAlign: "center",
              fontSize: 11,
              color: "#555",
              borderTop: "1px solid #ddd",
              paddingTop: 8,
              marginTop: 8,
            }}
          >
            {companySettings.footer_note}
          </p>
        )}
      </div>

      {/* ── Print-only payment receipt (80mm) ── */}
      {receipt && <style>{RECEIPT_PAGE_CSS}</style>}
      {receipt && (
        <div className="print-only" id="print-payment-receipt">
          <div
            style={{
              fontFamily: "Cairo, sans-serif",
              direction: "rtl",
              padding: "1mm 3mm",
              maxWidth: "70mm",
              width: "100%",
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
                    marginBottom: "4px",
                  }}
                >
                  <img
                    src={companySettings.logo_url}
                    alt="logo"
                    style={{
                      width: companySettings.logo_width ? `${Math.min(companySettings.logo_width, 240)}px` : "100px",
                      maxWidth: "100%",
                      maxHeight: "75px",
                      objectFit: "contain",
                    }}
                  />
                </div>
              )}
              {companySettings?.name && (
                <h2 style={{ margin: "0 0 2px 0", fontSize: "16px", fontWeight: "bold" }}>
                  {companySettings.name}
                </h2>
              )}
              {companySettings?.address && (
                <p style={{ margin: "2px 0", fontSize: "11px" }}>{companySettings.address}</p>
              )}
              {companySettings?.phone && (
                <p style={{ margin: "2px 0", fontSize: "11px" }}>{companySettings.phone}</p>
              )}
              <div style={{ borderTop: "1px dashed #000", marginTop: "6px", paddingTop: "6px" }}>
                <p style={{ margin: "2px 0", fontSize: "14px", fontWeight: "bold" }}>
                  إيصال استلام دفعة
                </p>
                <p style={{ margin: "2px 0", fontSize: "11px" }}>رقم الإيصال: #{receipt.id}</p>
                <p style={{ margin: "2px 0", fontSize: "11px" }}>
                  {new Date(receipt.createdAt).toLocaleString("ar-LY")}
                </p>
              </div>
            </div>
            <div style={{ fontSize: "12px", marginBottom: "8px" }}>
              <p style={{ margin: "2px 0" }}>
                <strong>العميل:</strong> {receipt.customerName}
              </p>
              {receipt.customerPhone && (
                <p style={{ margin: "2px 0" }}>
                  <strong>الهاتف:</strong> {receipt.customerPhone}
                </p>
              )}
              <p style={{ margin: "2px 0" }}>
                <strong>طريقة الدفع:</strong> {paymentMethodLabel(receipt.paymentMethod)}
              </p>
              {receipt.description && (
                <p style={{ margin: "2px 0" }}>
                  <strong>ملاحظة:</strong> {receipt.description}
                </p>
              )}
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                borderTop: "1px dashed #000",
                borderBottom: "1px dashed #000",
                padding: "6px 0",
                marginBottom: "8px",
                fontSize: "14px",
                fontWeight: "bold",
              }}
            >
              <span>المبلغ المستلم:</span>
              <span>{fmt(receipt.amountLyd)}</span>
            </div>
            {receipt.cleared.length > 0 && (
              <>
                <p style={{ margin: "0 0 4px 0", fontSize: "12px", fontWeight: "bold" }}>
                  الفواتير المسددة بهذه الدفعة:
                </p>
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
                      <th style={{ textAlign: "right", padding: "2px 0", width: "34%" }}>الفاتورة</th>
                      <th style={{ textAlign: "center", padding: "2px 0", width: "36%" }}>المبلغ</th>
                      <th style={{ textAlign: "left", padding: "2px 0", width: "30%" }}>الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receipt.cleared.map((c) => (
                      <tr key={c.invoiceId}>
                        <td style={{ padding: "3px 0", verticalAlign: "top" }}>
                          #{c.invoiceId}
                          <div style={{ fontSize: "10px" }}>
                            {new Date(c.invoiceDate).toLocaleDateString("ar-LY")}
                          </div>
                        </td>
                        <td style={{ textAlign: "center", padding: "3px 0", verticalAlign: "top" }}>
                          {Number(c.amountLyd).toLocaleString("en-US")}
                        </td>
                        <td style={{ textAlign: "left", padding: "3px 0", verticalAlign: "top" }}>
                          {c.fullyPaid ? "مسددة" : "جزئي"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <div style={{ borderTop: "1px dashed #000", paddingTop: "6px", fontSize: "13px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: "bold" }}>
                <span>الرصيد المتبقي:</span>
                <span>{fmt(receipt.balanceAfterLyd)}</span>
              </div>
              {receipt.creditAfterLyd > 0.01 && (
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: "2px" }}>
                  <span>رصيد دائن للعميل:</span>
                  <span>{fmt(receipt.creditAfterLyd)}</span>
                </div>
              )}
            </div>
            <div
              style={{
                textAlign: "center",
                marginTop: "12px",
                paddingTop: "8px",
                borderTop: "1px dashed #000",
                fontSize: "12px",
              }}
            >
              {companySettings?.footer_note || "شكراً لتعاملكم معنا"}
            </div>
          </div>
        </div>
      )}

      {/* Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatCard
          label="إجمالي الفواتير"
          value={customer ? fmt(customer.totalInvoiced) : "—"}
          sub={`${customer?.invoiceCount ?? 0} فاتورة`}
        />
        <StatCard
          label="إجمالي المدفوع"
          value={customer ? fmt(customer.totalPaid) : "—"}
          color="text-emerald-600"
        />
        <StatCard
          label="الدين المتبقي"
          value={customer ? fmt(customer.totalDebt) : "—"}
          color={hasDebt ? "text-red-600" : "text-muted-foreground"}
        />
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b">
        <button
          onClick={() => setTab("invoices")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors -mb-px ${tab === "invoices" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
        >
          <span className="flex items-center gap-1.5">
            <FileText className="h-4 w-4" />
            الفواتير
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

      {/* INVOICES TAB */}
      {tab === "invoices" && (
        <div className="bg-card rounded-lg border shadow-sm overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">رقم الفاتورة</TableHead>
                <TableHead className="text-right">التاريخ</TableHead>
                <TableHead className="text-right">المنتجات</TableHead>
                <TableHead className="text-right">الإجمالي</TableHead>
                <TableHead className="text-right">المدفوع</TableHead>
                <TableHead className="text-right">المتبقي</TableHead>
                <TableHead className="text-right">الحالة</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invoicesLoading ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="text-center py-10 text-muted-foreground"
                  >
                    جاري التحميل...
                  </TableCell>
                </TableRow>
              ) : !invoices?.length ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10">
                    <div className="flex flex-col items-center gap-2 text-muted-foreground">
                      <FileText className="h-8 w-8 opacity-30" />
                      <span>لا توجد فواتير لهذا العميل</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                (Array.isArray(invoices) ? invoices : []).map((inv) => {
                  const isPaid =
                    inv.status === "PAID" || inv.status === "Completed";
                  const remaining = isPaid
                    ? 0
                    : Math.max(0, Number(inv.totalLyd) - Number(inv.paidLyd));
                  return (
                    <TableRow key={inv.id} className="hover:bg-muted/50">
                      <TableCell className="font-bold text-primary">
                        #{inv.id}
                      </TableCell>
                      <TableCell>
                        {new Date(inv.createdAt).toLocaleDateString("ar-LY")}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {(Array.isArray(inv.items) ? inv.items : [])
                            .slice(0, 3)
                            .map((item: any) => (
                              <span
                                key={item.id}
                                className="text-xs bg-muted px-2 py-0.5 rounded-full"
                              >
                                {item.productName} ×{" "}
                                {item.quantity - item.returnedQuantity}
                              </span>
                            ))}
                          {Array.isArray(inv.items) && inv.items.length > 3 && (
                            <span className="text-xs text-muted-foreground">
                              +{inv.items.length - 3}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="font-medium">
                        {fmt(inv.totalLyd)}
                      </TableCell>
                      <TableCell className="text-emerald-600">
                        {fmt(Number(inv.paidLyd))}
                      </TableCell>
                      <TableCell
                        className={
                          remaining > 0.01
                            ? "text-red-600 font-semibold"
                            : "text-muted-foreground"
                        }
                      >
                        {remaining > 0.01 ? fmt(remaining) : "مسدّد"}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1 items-start">
                          <Badge variant={statusVariant(inv.status)}>
                            {statusLabel(inv.status)}
                          </Badge>
                          {inv.type === "Proforma" && (
                            <Badge variant="outline" className="text-xs bg-orange-50 text-orange-600 border-orange-200">
                              مبدئية
                            </Badge>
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
      )}

      {/* PAYMENTS TAB */}
      {tab === "payments" && (
        <div className="bg-card rounded-lg border shadow-sm overflow-x-auto">
          {hasDebt && (
            <div className="flex items-center justify-between p-4 border-b bg-amber-500/10 rounded-t-lg">
              <div className="flex items-center gap-2 text-amber-700">
                <AlertCircle className="h-5 w-5" />
                <span className="text-sm font-medium">
                  يوجد دين متبقي على هذا العميل
                </span>
              </div>
              <EditOnly section="customers">
                <Button
                  size="sm"
                  className="gap-1.5 bg-emerald-600 hover:bg-emerald-700"
                  onClick={() => setIsPayOpen(true)}
                >
                  <Wallet className="h-4 w-4" />
                  استلام دفعة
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
                <TableHead className="w-[60px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paymentsLoading ? (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="text-center py-10 text-muted-foreground"
                  >
                    جاري التحميل...
                  </TableCell>
                </TableRow>
              ) : !payments?.length ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-10">
                    <div className="flex flex-col items-center gap-2 text-muted-foreground">
                      <CreditCard className="h-8 w-8 opacity-30" />
                      <span>لا توجد مدفوعات مسجلة لهذا العميل</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                (Array.isArray(payments) ? payments : []).map((pay) => (
                  <TableRow key={pay.id} className="hover:bg-muted/50">
                    <TableCell>
                      {new Date(pay.createdAt).toLocaleDateString("ar-LY")}
                    </TableCell>
                    <TableCell className="font-semibold text-emerald-600">
                      {Number(pay.amountLyd).toLocaleString("en-US")} د.ل
                    </TableCell>
                    <TableCell>
                      {paymentMethodLabel(pay.paymentMethod)}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {pay.description || "—"}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title="إعادة طباعة الإيصال"
                        onClick={() => openReceipt(pay.id)}
                      >
                        <Printer className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {/* RECEIVE PAYMENT DIALOG */}
      <Dialog open={isPayOpen} onOpenChange={setIsPayOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5 text-emerald-600" />
              استلام دفعة — {customer?.name}
            </DialogTitle>
          </DialogHeader>
          {hasDebt && (
            <div className="bg-red-500/10 border border-red-200 rounded-lg p-3 text-sm text-red-700">
              <span className="font-semibold">الدين الحالي: </span>
              {fmt(customer.totalDebt)}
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
                    <FormLabel>المبلغ المستلم (د.ل)</FormLabel>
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
                        <SelectItem value="BANK_TRANSFER">
                          حوالة مصرفية
                        </SelectItem>
                        <SelectItem value="BANK_CARD">بطاقة مصرفية</SelectItem>
                        <SelectItem value="CERTIFIED_CHECK">صك مصدق</SelectItem>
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
                        placeholder="مثال: دفعة مقابل فاتورة #5"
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
                >
                  تسجيل الاستلام
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* PAYMENT RECEIPT DIALOG */}
      <Dialog open={!!receipt} onOpenChange={(open) => !open && setReceipt(null)}>
        <DialogContent className="sm:max-w-[440px] no-print">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Receipt className="h-5 w-5 text-emerald-600" />
              إيصال استلام دفعة #{receipt?.id}
            </DialogTitle>
          </DialogHeader>
          {receipt && (
            <div className="space-y-4">
              <div className="bg-emerald-500/10 border border-emerald-200 rounded-lg p-4 text-center">
                <div className="text-xs text-muted-foreground">المبلغ المستلم</div>
                <div className="text-2xl font-bold text-emerald-600">{fmt(receipt.amountLyd)}</div>
                <div className="text-xs text-muted-foreground mt-1">
                  {paymentMethodLabel(receipt.paymentMethod)} —{" "}
                  {new Date(receipt.createdAt).toLocaleString("ar-LY")}
                </div>
                {receipt.description && (
                  <div className="text-xs text-muted-foreground mt-1">{receipt.description}</div>
                )}
              </div>
              <div>
                <div className="text-sm font-semibold mb-2">الفواتير المسددة بهذه الدفعة</div>
                {receipt.cleared.length ? (
                  <div className="rounded-lg border divide-y text-sm">
                    {receipt.cleared.map((c) => (
                      <div key={c.invoiceId} className="flex items-center justify-between gap-2 px-3 py-2">
                        <span>
                          <span className="font-bold text-primary">#{c.invoiceId}</span>{" "}
                          <span className="text-xs text-muted-foreground">
                            {new Date(c.invoiceDate).toLocaleDateString("ar-LY")}
                          </span>
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="font-medium">{fmt(c.amountLyd)}</span>
                          <Badge variant={c.fullyPaid ? "default" : "secondary"}>
                            {c.fullyPaid ? "سُددت بالكامل" : "سداد جزئي"}
                          </Badge>
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">لم تُسدَّد بها أي فاتورة</p>
                )}
              </div>
              <div className="rounded-lg border p-3 text-sm space-y-1">
                <div className="flex justify-between font-semibold">
                  <span>الرصيد المتبقي بعد الدفعة</span>
                  <span className={receipt.balanceAfterLyd > 0.01 ? "text-red-600" : "text-emerald-600"}>
                    {fmt(receipt.balanceAfterLyd)}
                  </span>
                </div>
                {receipt.creditAfterLyd > 0.01 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>رصيد دائن للعميل</span>
                    <span>{fmt(receipt.creditAfterLyd)}</span>
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setReceipt(null)}>
                  إغلاق
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="gap-2 text-emerald-700 border-emerald-300 hover:bg-emerald-50"
                  onClick={handleWhatsAppReceipt}
                  title={receipt.customerPhone ? "إرسال الإيصال عبر واتساب" : "لا يوجد رقم هاتف للعميل"}
                >
                  <MessageCircle className="h-4 w-4" />
                  واتساب
                </Button>
                <Button type="button" className="gap-2" onClick={handlePrintReceipt}>
                  <Printer className="h-4 w-4" />
                  طباعة
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={isCreditLimitOpen} onOpenChange={setIsCreditLimitOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>تعديل سقف الدين (حد الائتمان)</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <label className="text-xs font-semibold text-muted-foreground">حد الائتمان بالدينار (0 = بدون حد أقصى):</label>
              <NumericInput
                min={0}
                value={creditLimitInput}
                onChange={setCreditLimitInput}
                className="font-mono font-bold text-lg"
                placeholder="0.00"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setIsCreditLimitOpen(false)}>إلغاء</Button>
              <Button onClick={submitCreditLimit} className="font-bold">حفظ التعديل</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function Customers() {
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [searchQuery, setSearchQuery] = useState("");

  const { data: customers, isLoading } = useListCustomers({
    query: { queryKey: getListCustomersQueryKey() },
  });

  const filteredCustomers = React.useMemo(() => {
    if (!customers) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        (c.name ?? "").toLowerCase().includes(q) ||
        (c.phone ?? "").toLowerCase().includes(q) ||
        (c.address ?? "").toLowerCase().includes(q)
    );
  }, [customers, searchQuery]);
  const createMutation = useCreateCustomer();
  const deleteMutation = useDeleteCustomer();
  const [deleteCustomerId, setDeleteCustomerId] = useState<number | null>(null);

  const form = useForm<z.infer<typeof customerSchema>>({
    resolver: zodResolver(customerSchema),
    defaultValues: { name: "", phone: "", address: "", creditLimitLyd: 0 },
  });

  const onSubmit = (data: z.infer<typeof customerSchema>) => {
    createMutation.mutate(
      // creditLimitLyd is not in the generated body type but the API accepts it
      { data: data as any },
      {
        onSuccess: () => {
          toast({ title: "تم إضافة العميل بنجاح" });
          setIsAddOpen(false);
          form.reset();
          queryClient.invalidateQueries({
            queryKey: getListCustomersQueryKey(),
          });
        },
        onError: (err: any) =>
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error ?? "تعذر إضافة العميل",
          }),
      },
    );
  };

  const handleDelete = (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    setDeleteCustomerId(id);
  };

  const confirmDelete = () => {
    if (!deleteCustomerId) return;
    deleteMutation.mutate(
      { id: deleteCustomerId },
      {
        onSuccess: () => {
          toast({ title: "تم الحذف" });
          queryClient.invalidateQueries({
            queryKey: getListCustomersQueryKey(),
          });
          setDeleteCustomerId(null);
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error ?? "تعذر حذف العميل",
          });
          setDeleteCustomerId(null);
        },
      },
    );
  };

  if (selectedId !== null) {
    return (
      <CustomerDetail
        customerId={selectedId}
        onBack={() => setSelectedId(null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h1 className="text-2xl font-bold text-foreground">العملاء</h1>
        <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
          <EditOnly section="customers">
            <Button className="gap-2" onClick={() => setIsAddOpen(true)}>
              <Plus className="h-4 w-4" />
              عميل جديد
            </Button>
          </EditOnly>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>إضافة عميل جديد</DialogTitle>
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
                <div className="grid grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>رقم الهاتف</FormLabel>
                        <FormControl>
                          <Input {...field} dir="ltr" className="text-right" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="address"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>العنوان</FormLabel>
                        <FormControl>
                          <Input {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="creditLimitLyd"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>حد الائتمان (د.ل) — 0 = بدون حد</FormLabel>
                        <FormControl>
                          <NumericInput min={0} value={field.value} onChange={field.onChange} placeholder="0 = بدون حد" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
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
                    حفظ
                  </Button>
                </div>
              </form>
            </Form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="flex items-center justify-between gap-4 bg-card p-4 rounded-lg border shadow-sm">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="ابحث عن العميل بالاسم أو الهاتف أو العنوان..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pr-9"
          />
        </div>
        {searchQuery && (
          <span className="text-xs text-muted-foreground font-medium">
            العدد المطابق: {filteredCustomers.length}
          </span>
        )}
      </div>

      <div className="bg-card rounded-lg border shadow-sm overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">اسم العميل</TableHead>
              <TableHead className="text-right">رقم الهاتف</TableHead>
              <TableHead className="text-right">العنوان</TableHead>
              <TableHead className="text-right">الدين المتبقي</TableHead>
              <TableHead className="text-right">الحالة</TableHead>
              <TableHead className="w-[60px]"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="text-center py-10 text-muted-foreground"
                >
                  جاري التحميل...
                </TableCell>
              </TableRow>
            ) : !filteredCustomers?.length ? (
              <TableRow>
                <TableCell
                  colSpan={6}
                  className="text-center py-10 text-muted-foreground"
                >
                  {searchQuery ? `لا يوجد عميل مطابق للبحث: "${searchQuery}"` : "لا يوجد عملاء مسجلون"}
                </TableCell>
              </TableRow>
            ) : (
              filteredCustomers.map((customer) => (
                <TableRow
                  key={customer.id}
                  className="hover:bg-primary/5 cursor-pointer transition-colors"
                  onClick={() => setSelectedId(customer.id)}
                >
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {customer.name}
                      </span>
                      {customer.isGeneral && (
                        <span className="text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">
                          عام
                        </span>
                      )}
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {customer.phone || "—"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {customer.address || "—"}
                  </TableCell>
                  <TableCell
                    className={`font-bold ${customer.totalDebt > 0.01 ? "text-red-600" : "text-muted-foreground"}`}
                  >
                    {customer.totalDebt > 0.01
                      ? `${Number(customer.totalDebt).toLocaleString("en-US")} د.ل`
                      : "لا يوجد دين"}
                  </TableCell>
                  <TableCell>
                    {customer.totalDebt > 0.01 ? (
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
                    {!customer.isGeneral && (
                      <EditOnly section="customers">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-red-500 hover:text-red-700 hover:bg-red-500/10"
                          onClick={(e) => handleDelete(e, customer.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </EditOnly>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <ConfirmDialog
        open={deleteCustomerId !== null}
        onOpenChange={(open) => !open && setDeleteCustomerId(null)}
        title="تأكيد حذف العميل"
        description="هل أنت متأكد من حذف هذا العميل؟ لا يمكن التراجع عن هذه العملية."
        confirmText="حذف العميل"
        variant="destructive"
        onConfirm={confirmDelete}
      />
    </div>
  );
}
