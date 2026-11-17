// Supplier account statement: WhatsApp text and a printable page.

const fmt = (n: number) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

export interface StatementPurchase {
  id: number;
  createdAt: string;
  totalLyd: number;
  paidLyd: number;
  returnedLyd?: number;
}

export interface SupplierStatementData {
  shopName: string;
  supplierName: string;
  debtLyd: number;
  creditLyd: number;
  purchases: StatementPurchase[];
}

const remaining = (p: StatementPurchase) => Number(p.totalLyd) - Number(p.paidLyd);

export function supplierStatementMessage(d: SupplierStatementData): string {
  const open = d.purchases.filter((p) => remaining(p) > 0.005).slice(0, 15);
  return [
    `السلام عليكم ${d.supplierName}،`,
    `كشف حساب من ${d.shopName}:`,
    "",
    ...open.map(
      (p) => `• فاتورة مشتريات #${p.id} بتاريخ ${new Date(p.createdAt).toLocaleDateString("en-CA")}: المتبقي ${fmt(remaining(p))} د.ل`,
    ),
    open.length ? "" : null,
    `إجمالي المستحق لكم: ${fmt(d.debtLyd)} د.ل`,
    d.creditLyd > 0.005 ? `رصيدنا الدائن لديكم: ${fmt(d.creditLyd)} د.ل` : null,
  ]
    .filter((l) => l !== null)
    .join("\n");
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Opens a print window with the supplier statement (all purchases, paid and remaining). */
export function printSupplierStatement(d: SupplierStatementData) {
  const rows = [...d.purchases]
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .map(
      (p) => `<tr>
        <td>#${p.id}</td>
        <td>${new Date(p.createdAt).toLocaleDateString("en-CA")}</td>
        <td>${fmt(p.totalLyd)}${Number(p.returnedLyd) > 0 ? ` <small>(مرتجع ${fmt(Number(p.returnedLyd))})</small>` : ""}</td>
        <td>${fmt(p.paidLyd)}</td>
        <td><b>${fmt(remaining(p))}</b></td>
      </tr>`,
    )
    .join("");
  const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>كشف حساب مورد</title>
    <style>
      body{font-family:Cairo,Tahoma,sans-serif;padding:24px;color:#111}
      h1{font-size:20px;margin:0 0 4px} p{margin:2px 0;color:#444}
      table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}
      th,td{border:1px solid #ccc;padding:6px 8px;text-align:center} th{background:#f3f4f6}
      .sum{margin-top:16px;font-size:15px} .sum b{font-size:17px}
    </style></head><body>
    <h1>كشف حساب مورد — ${esc(d.supplierName)}</h1>
    <p>${esc(d.shopName)} — ${new Date().toLocaleDateString("en-CA")}</p>
    <table><thead><tr><th>الفاتورة</th><th>التاريخ</th><th>الإجمالي (د.ل)</th><th>المدفوع</th><th>المتبقي</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="5">لا توجد مشتريات</td></tr>'}</tbody></table>
    <div class="sum">إجمالي المستحق للمورد: <b>${fmt(d.debtLyd)} د.ل</b></div>
    ${d.creditLyd > 0.005 ? `<div class="sum">رصيدنا الدائن لدى المورد: <b>${fmt(d.creditLyd)} د.ل</b></div>` : ""}
    <script>window.onload=()=>{window.print();}</script>
    </body></html>`;
  const w = window.open("", "_blank", "width=900,height=700");
  if (!w) return;
  w.document.open();
  w.document.write(html);
  w.document.close();
}
