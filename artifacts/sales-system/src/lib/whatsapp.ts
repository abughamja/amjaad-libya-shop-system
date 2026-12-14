// WhatsApp click-to-chat links. Nothing is sent automatically: the link opens
// WhatsApp (desktop app or web) with the message ready, and the user presses send.

/**
 * Normalize a phone number to international digits for wa.me.
 * Libyan local numbers (091xxxxxxx / 91xxxxxxx) get the 218 country code.
 */
export function toWhatsAppNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^0\d{9}$/.test(digits)) digits = "218" + digits.slice(1);
  else if (/^9\d{8}$/.test(digits)) digits = "218" + digits;
  return digits.length >= 8 ? digits : null;
}

export function whatsAppUrl(phone: string | null | undefined, message: string): string {
  const number = toWhatsAppNumber(phone);
  const text = encodeURIComponent(message);
  return number ? `https://wa.me/${number}?text=${text}` : `https://wa.me/?text=${text}`;
}

export function openWhatsApp(phone: string | null | undefined, message: string) {
  window.open(whatsAppUrl(phone, message), "_blank", "noopener");
}

const fmt = (n: number) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

export interface StatementInvoice {
  id: number;
  createdAt: string;
  totalLyd: number;
  paidLyd: number;
  status?: string;
  type?: string;
}

/** Customer account statement text: balance plus the most recent unpaid invoices. */
export function customerStatementMessage(opts: {
  shopName: string;
  customerName: string;
  debtLyd: number;
  invoices: StatementInvoice[];
  shopPhone?: string;
}): string {
  const unpaid = opts.invoices
    .filter((i) => i.type !== "Proforma" && Number(i.totalLyd) - Number(i.paidLyd) > 0.005)
    .slice(0, 10);
  const lines = [
    `السلام عليكم ${opts.customerName}،`,
    `كشف حساب من ${opts.shopName}:`,
    "",
    ...unpaid.map(
      (i) =>
        `• فاتورة #${i.id} بتاريخ ${new Date(i.createdAt).toLocaleDateString("en-CA")}: المتبقي ${fmt(Number(i.totalLyd) - Number(i.paidLyd))} د.ل`,
    ),
    unpaid.length ? "" : null,
    `إجمالي المستحق: ${fmt(opts.debtLyd)} د.ل`,
    "",
    "نرجو التكرم بالسداد في أقرب وقت. شكراً لتعاملكم معنا.",
    opts.shopPhone ? `للتواصل: ${opts.shopPhone}` : null,
  ];
  return lines.filter((l) => l !== null).join("\n");
}

export interface ReceiptInvoice {
  invoiceId: number;
  amountLyd: number;
  fullyPaid: boolean;
  invoiceDate?: string;
}

/** Receipt for a debt payment: the amount, the invoices it settled and what is still owed. */
export function paymentReceiptMessage(opts: {
  shopName: string;
  customerName: string;
  amountLyd: number;
  /** As shown to the customer, e.g. "نقدي" */
  method: string;
  date: string;
  cleared: ReceiptInvoice[];
  balanceAfterLyd: number;
  creditAfterLyd?: number;
  receiptId?: number;
  shopPhone?: string;
}): string {
  const day = (d: string) => new Date(d).toLocaleDateString("en-CA");
  const lines = [
    `السلام عليكم ${opts.customerName}،`,
    `إيصال استلام دفعة من ${opts.shopName}${opts.receiptId ? ` (رقم ${opts.receiptId})` : ""}:`,
    "",
    `المبلغ المستلم: ${fmt(opts.amountLyd)} د.ل (${opts.method})`,
    `التاريخ: ${day(opts.date)}`,
    "",
    opts.cleared.length ? "الفواتير المسددة بهذه الدفعة:" : null,
    ...opts.cleared.map(
      (c) =>
        `• فاتورة #${c.invoiceId}${c.invoiceDate ? ` بتاريخ ${day(c.invoiceDate)}` : ""}: ${fmt(c.amountLyd)} د.ل (${c.fullyPaid ? "سُددت بالكامل" : "سداد جزئي"})`,
    ),
    opts.cleared.length ? "" : null,
    opts.balanceAfterLyd > 0.005
      ? `الرصيد المتبقي: ${fmt(opts.balanceAfterLyd)} د.ل`
      : "تم سداد كامل الرصيد المستحق.",
    (opts.creditAfterLyd ?? 0) > 0.005 ? `رصيد دائن لكم: ${fmt(opts.creditAfterLyd ?? 0)} د.ل` : null,
    "",
    "شكراً لتعاملكم معنا.",
    opts.shopPhone ? `للتواصل: ${opts.shopPhone}` : null,
  ];
  return lines.filter((l) => l !== null).join("\n");
}

/** Short payment reminder used from the debt ageing report. */
export function debtReminderMessage(opts: {
  shopName: string;
  customerName: string;
  debtLyd: number;
  oldestDate?: string | null;
  shopPhone?: string;
}): string {
  return [
    `السلام عليكم ${opts.customerName}،`,
    `نود تذكيركم بأن الرصيد المستحق لدى ${opts.shopName} هو ${fmt(opts.debtLyd)} د.ل${opts.oldestDate ? ` (أقدم فاتورة غير مسددة بتاريخ ${opts.oldestDate})` : ""}.`,
    "نرجو التكرم بالسداد في أقرب وقت. شكراً لكم.",
    opts.shopPhone ? `للتواصل: ${opts.shopPhone}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

export interface InvoiceItemSummary {
  name: string;
  quantity: number;
  unitPriceLyd: number;
  totalLyd: number;
}

/** Full POS invoice electronic receipt to share with customer via WhatsApp */
export function posInvoiceMessage(opts: {
  shopName: string;
  invoiceId: number;
  date: string;
  customerName?: string;
  items: InvoiceItemSummary[];
  totalLyd: number;
  discountLyd?: number;
  taxLyd?: number;
  paidLyd: number;
  debtLyd?: number;
  paymentMethod?: string;
  shopPhone?: string;
  taxNumber?: string;
  dueDate?: string | null;
}): string {
  const day = opts.date ? new Date(opts.date).toLocaleDateString("en-CA") : new Date().toLocaleDateString("en-CA");
  const hasDiscount = Number(opts.discountLyd || 0) > 0.005;
  const subtotalBeforeDiscount = opts.totalLyd + Number(opts.discountLyd || 0);
  const lines = [
    `*فاتورة مبيعات إلكترونية*`,
    `*${opts.shopName}*`,
    opts.taxNumber ? `الرقم الضريبي: ${opts.taxNumber}` : null,
    `رقم الفاتورة: #${opts.invoiceId}`,
    `التاريخ: ${day}`,
    opts.customerName ? `العميل: ${opts.customerName}` : null,
    "--------------------------------",
    "الأصناف:",
    ...opts.items.map(
      (it) => `• ${it.name} × ${it.quantity} = ${fmt(it.totalLyd)} د.ل (${fmt(it.unitPriceLyd)} د.ل/قطعة)`
    ),
    "--------------------------------",
    hasDiscount ? `المجموع قبل الخصم: ${fmt(subtotalBeforeDiscount)} د.ل` : null,
    hasDiscount ? `الخصم: -${fmt(Number(opts.discountLyd))} د.ل` : null,
    `${hasDiscount ? "الإجمالي النهائي" : "الإجمالي"}: ${fmt(opts.totalLyd)} د.ل`,
    opts.taxLyd && opts.taxLyd > 0 ? `الضريبة المضافة: ${fmt(opts.taxLyd)} د.ل` : null,
    `المدفوع (${opts.paymentMethod || "نقدي"}): ${fmt(opts.paidLyd)} د.ل`,
    (opts.debtLyd ?? 0) > 0.005 ? `المتبقي (آجل): ${fmt(opts.debtLyd!)} د.ل` : "تم الدفع بالكامل",
    opts.dueDate ? `تاريخ الاستحقاق: ${opts.dueDate}` : null,
    "--------------------------------",
    "شكراً لتسوقكم معنا!",
    opts.shopPhone ? `للاستفسار: ${opts.shopPhone}` : null,
  ];
  return lines.filter((l) => l !== null).join("\n");
}

/** Shift closure report for shop manager/owner */
export function shiftClosureSummaryMessage(opts: {
  shopName: string;
  shiftName: string;
  cashierName: string;
  date: string;
  totalSalesLyd: number;
  totalExpensesLyd: number;
  netCashLyd: number;
  actualCashLyd: number;
  differenceLyd: number;
  cardTotalLyd?: number;
  transferTotalLyd?: number;
  checkTotalLyd?: number;
  notes?: string;
}): string {
  const statusStr =
    Math.abs(opts.differenceLyd) < 0.01
      ? "✅ متطابق تماماً"
      : opts.differenceLyd > 0
      ? `🔺 زيادة: +${fmt(opts.differenceLyd)} د.ل`
      : `🔻 عجز: ${fmt(opts.differenceLyd)} د.ل`;

  const lines = [
    `*تقرير إغلاق الوردية / الخزينة*`,
    `*${opts.shopName}*`,
    `التاريخ: ${opts.date}`,
    `الوردية: ${opts.shiftName}`,
    `الكاشير المسؤول: ${opts.cashierName}`,
    "--------------------------------",
    `إجمالي المبيعات: ${fmt(opts.totalSalesLyd)} د.ل`,
    `إجمالي المصروفات: ${fmt(opts.totalExpensesLyd)} د.ل`,
    (opts.cardTotalLyd ?? 0) > 0 ? `مبيعات البطاقات (POS): ${fmt(opts.cardTotalLyd!)} د.ل` : null,
    (opts.transferTotalLyd ?? 0) > 0 ? `مبيعات الحوالات: ${fmt(opts.transferTotalLyd!)} د.ل` : null,
    (opts.checkTotalLyd ?? 0) > 0 ? `مبيعات الصكوك: ${fmt(opts.checkTotalLyd!)} د.ل` : null,
    "--------------------------------",
    `صافي النقد المفترض بالدرج: ${fmt(opts.netCashLyd)} د.ل`,
    `النقد الفعلي المعدود: ${fmt(opts.actualCashLyd)} د.ل`,
    `حالة المطابقة: ${statusStr}`,
    opts.notes ? `ملاحظات: ${opts.notes}` : null,
    "--------------------------------",
    `تم إنشاء هذا التقرير تلقائياً من منظومة المبيعات`,
  ];
  return lines.filter((l) => l !== null).join("\n");
}
