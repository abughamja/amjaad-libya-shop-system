"use strict";

/**
 * Print options for every receipt. The page must be the printer's own: an "80 mm" driver (XPrinter XP-80)
 * offers 72.1 mm, the width of its print head, whatever size is asked for. Asking for 80 mm laid the receipt
 * out on a wider page than the printer has, which moved it 4 mm to the right and cut its edge.
 */
const RECEIPT_PAGE = { margins: { marginType: "none" }, usePrinterDefaultPageSize: true };

function escHtml(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildMobileReceiptHtml(job) {
  const methodLabel = {
    CASH: "نقدي",
    CARD: "بطاقة / تداول",
    TRANSFER: "حوالة",
    CREDIT: "آجل (دين)",
    MULTI: "دفع متعدد",
  }[String(job.paymentMethod || "CASH").toUpperCase()] || String(job.paymentMethod || "نقدي");

  const rowsHtml = (job.items || [])
    .map((it) => {
      const lineTotal = (Number(it.quantity || 0) * Number(it.unitPriceLyd || 0)).toFixed(2);
      return `<tr>
        <td style="padding:4px 0;text-align:right;font-weight:600;">${escHtml(it.productName)}</td>
        <td style="padding:4px 4px;text-align:center;font-variant-numeric:tabular-nums;">${Number(it.quantity || 0)}</td>
        <td style="padding:4px 0;text-align:left;font-weight:700;font-variant-numeric:tabular-nums;">${lineTotal}</td>
      </tr>`;
    })
    .join("");

  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
    <style>
      /* Same fit as RECEIPT_FIT_CSS in the app's src/lib/receipt-page.ts */
      * { box-sizing: border-box; }
      body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; margin: 0 auto; width: 100%; max-width: 70mm; padding: 1mm 3mm; color: #000; font-size: 12px; }
      @media (min-width: 110mm) { body { margin: 0 auto 0 4mm; } }
      .center { text-align: center; }
      .line { border-top: 1px dashed #333; margin: 6px 0; }
      table { width: 100%; border-collapse: collapse; }
    </style></head><body>
    <div class="center">
      <div style="font-size:15px;font-weight:800;">${escHtml(job.company?.name || "أمجاد للمبيعات")}</div>
      ${job.company?.phone ? `<div style="font-size:11px;">${escHtml(job.company.phone)}</div>` : ""}
      ${job.company?.address ? `<div style="font-size:11px;">${escHtml(job.company.address)}</div>` : ""}
    </div>
    <div class="line"></div>
    <div style="display:flex;justify-content:space-between;font-size:11px;">
      <span>فاتورة #${Number(job.invoiceId)}</span>
      <span>${escHtml(job.type === "Proforma" ? "عرض سعر" : methodLabel)}</span>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:11px;margin-top:2px;">
      <span>العميل: ${escHtml(job.customerName)}</span>
      <span>${escHtml(job.cashier || "")}</span>
    </div>
    <div class="line"></div>
    <table>
      <thead><tr style="border-bottom:1px solid #000;font-size:11px;">
        <th style="text-align:right;padding-bottom:3px;">الصنف</th>
        <th style="text-align:center;padding-bottom:3px;">الكمية</th>
        <th style="text-align:left;padding-bottom:3px;">الإجمالي</th>
      </tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div class="line"></div>
    ${Number(job.discountLyd || 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>الخصم:</span><span>${Number(job.discountLyd).toFixed(2)} د.ل</span></div>` : ""}
    <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:800;">
      <span>الإجمالي:</span><span>${Number(job.totalLyd || 0).toFixed(2)} د.ل</span>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:12px;">
      <span>المدفوع:</span><span>${Number(job.paidLyd || 0).toFixed(2)} د.ل</span>
    </div>
    ${job.company?.footerNote ? `<div class="line"></div><div class="center" style="font-size:11px;">${escHtml(job.company.footerNote)}</div>` : ""}
    </body></html>`;
}

module.exports = { RECEIPT_PAGE, buildMobileReceiptHtml };
