import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogPortal,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RECEIPT_PAGE_CSS } from "@/lib/receipt-page";
import { Printer, Download, CheckCircle, Receipt, Building2, User, Coins } from "lucide-react";

export interface PayslipItem {
  id?: number;
  ruleName: string;
  categoryCode: "BASIC" | "ALW" | "DED";
  amountLyd: number;
}

export interface PayslipData {
  slipNumber: string;
  month: string;
  employeeName: string;
  employeeCode: string;
  department: string;
  basicSalary: number;
  allowances: { label: string; amount: number }[];
  bonuses: { label: string; amount: number }[];
  advancesDeducted: number;
  penaltiesDeducted: number;
  netPaid: number;
  vaultName: string;
  paidAt: string;
  companyName: string;
  lines?: PayslipItem[];
}

type PrintFormat = "A4" | "THERMAL";

/** The slip itself: shown in the dialog, and drawn once more outside it for the printer. */
function PayslipBody({ slip, printFormat }: { slip: PayslipData; printFormat: PrintFormat }) {
  const totalEarnings =
    Number(slip.basicSalary || 0) +
    (slip.allowances || []).reduce((a, b) => a + Number(b.amount || 0), 0) +
    (slip.bonuses || []).reduce((a, b) => a + Number(b.amount || 0), 0);

  const totalDeductions =
    Number(slip.advancesDeducted || 0) + Number(slip.penaltiesDeducted || 0);

  return (
    <>
      {/* Header */}
      <div className="border-b pb-3 text-center space-y-1">
        <h2 className="text-lg font-black tracking-wide text-gray-900">
          {slip.companyName || "شركة الأمجاد للتجارة والتسويق"}
        </h2>
        <div className="text-xs text-gray-600 font-medium">
          إدارة الشؤون المالية والموارد البشرية — قسيمة راتب شهر ({slip.month})
        </div>
        <div className="text-[10px] font-mono text-gray-500 flex items-center justify-center gap-3">
          <span>رقم القسيمة: #{slip.slipNumber}</span>
          <span>•</span>
          <span>تاريخ الصرف: {slip.paidAt?.slice(0, 10)}</span>
        </div>
      </div>

      {/* Employee Info Card */}
      <div className="grid grid-cols-2 gap-2.5 bg-gray-50 p-3 rounded-lg border border-gray-200 text-xs">
        <div>
          <span className="text-gray-500 block text-[10px]">اسم الموظف:</span>
          <strong className="text-gray-900 text-sm">{slip.employeeName}</strong>
        </div>
        <div>
          <span className="text-gray-500 block text-[10px]">الرقم الوظيفي:</span>
          <span className="font-mono font-bold text-gray-800">{slip.employeeCode}</span>
        </div>
        <div>
          <span className="text-gray-500 block text-[10px]">المسمى الوظيفي:</span>
          <span className="text-gray-800 font-medium">{slip.department || "موظف"}</span>
        </div>
        <div>
          <span className="text-gray-500 block text-[10px]">خزينة الصرف:</span>
          <span className="text-gray-800 font-medium">{slip.vaultName || "الخزينة الرئيسية"}</span>
        </div>
      </div>

      {/* Earnings & Deductions Tables */}
      <div className={`grid ${printFormat === "THERMAL" ? "grid-cols-1 gap-2" : "grid-cols-2 gap-3 print:max-sm:grid-cols-1"}`}>
        {/* Earnings Table */}
        <div className="border rounded-lg overflow-hidden">
          <div className="bg-emerald-50 px-3 py-1.5 font-bold text-emerald-900 border-b flex justify-between items-center text-xs">
            <span>جدول الاستحقاقات (Earnings)</span>
            <span className="text-[10px] text-emerald-700 font-mono">+ د.ل</span>
          </div>
          <div className="p-2.5 space-y-1.5 font-mono text-xs">
            <div className="flex justify-between items-center text-gray-800">
              <span className="font-sans font-medium">المرتب الأساسي:</span>
              <span className="font-bold">{Number(slip.basicSalary || 0).toFixed(2)} د.ل</span>
            </div>
            {(slip.allowances || []).map((alw, i) => (
              <div key={i} className="flex justify-between items-center text-gray-700 text-[11px]">
                <span className="font-sans">{alw.label}:</span>
                <span className="text-emerald-700">+{Number(alw.amount || 0).toFixed(2)} د.ل</span>
              </div>
            ))}
            {(slip.bonuses || []).map((b, i) => (
              <div key={i} className="flex justify-between items-center text-gray-700 text-[11px]">
                <span className="font-sans">{b.label}:</span>
                <span className="text-emerald-700">+{Number(b.amount || 0).toFixed(2)} د.ل</span>
              </div>
            ))}
            <div className="border-t pt-1.5 flex justify-between items-center font-bold text-emerald-800 text-xs">
              <span className="font-sans">إجمالي المستحق (Gross):</span>
              <span>{totalEarnings.toFixed(2)} د.ل</span>
            </div>
          </div>
        </div>

        {/* Deductions Table */}
        <div className="border rounded-lg overflow-hidden">
          <div className="bg-rose-50 px-3 py-1.5 font-bold text-rose-900 border-b flex justify-between items-center text-xs">
            <span>جدول الاستقطاعات (Deductions)</span>
            <span className="text-[10px] text-rose-700 font-mono">- د.ل</span>
          </div>
          <div className="p-2.5 space-y-1.5 font-mono text-xs">
            <div className="flex justify-between items-center text-gray-800 text-[11px]">
              <span className="font-sans">سلفيات مستردة:</span>
              <span className="text-rose-700 font-bold">-{Number(slip.advancesDeducted || 0).toFixed(2)} د.ل</span>
            </div>
            <div className="flex justify-between items-center text-gray-800 text-[11px]">
              <span className="font-sans">خصومات وجزاءات:</span>
              <span className="text-rose-700 font-bold">-{Number(slip.penaltiesDeducted || 0).toFixed(2)} د.ل</span>
            </div>
            <div className="border-t pt-1.5 flex justify-between items-center font-bold text-rose-800 text-xs">
              <span className="font-sans">إجمالي الاستقطاع:</span>
              <span>{totalDeductions.toFixed(2)} د.ل</span>
            </div>
          </div>
        </div>
      </div>

      {/* Net Amount Banner */}
      <div className="bg-gray-100 border border-gray-300 p-3 rounded-xl flex print:flex-wrap items-center justify-between">
        <div>
          <span className="text-gray-600 block text-[11px] font-medium">صافي الراتب المستحق للصرف:</span>
          <span className="text-[10px] text-gray-500 font-mono">نقداً عبر: {slip.vaultName}</span>
        </div>
        <div className="text-end print:ms-auto">
          <div className="font-mono font-black text-xl text-emerald-800 print:whitespace-nowrap">
            {Number(slip.netPaid || 0).toLocaleString("en-US", { minimumFractionDigits: 2 })} د.ل
          </div>
          <div className="text-[10px] text-gray-500">فقط لا غير بالدينار الليبي</div>
        </div>
      </div>

      {/* Signatures & Approval */}
      <div className="pt-6 border-t mt-4 grid grid-cols-2 gap-6 items-end text-center text-xs">
        <div className="space-y-8">
          <div className="text-gray-600 font-medium">توقيع المحاسب المسؤول / أمين الخزينة</div>
          <div className="border-b border-dashed border-gray-400 w-36 max-w-full mx-auto"></div>
        </div>
        <div className="space-y-8">
          <div className="text-gray-600 font-medium">إقرار الموظف بالاستلام نقداً بالكامل</div>
          <div className="border-b border-dashed border-gray-400 w-36 max-w-full mx-auto"></div>
        </div>
      </div>
    </>
  );
}

export function PrintablePayslipDialog({
  open,
  onOpenChange,
  slip,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slip: PayslipData | null;
}) {
  const [printFormat, setPrintFormat] = useState<PrintFormat>("A4");

  if (!slip) return null;

  const handlePrint = () => {
    window.print();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* What the printer gets. The dialog itself floats in the middle and scrolls, so on paper it would move and cut the slip. */}
      <DialogPortal>
        <div className="print-only">
          {printFormat === "THERMAL" && <style>{RECEIPT_PAGE_CSS}</style>}
          {/* Like the other 80 mm receipts: all black, because grey comes out as loose dots, and in the app's own
              font, because the desktop's fixed-width one is too wide for the paper */}
          <div
            className={`space-y-4 text-xs font-sans ${
              printFormat === "THERMAL"
                ? "max-w-[70mm] mx-auto px-[3mm] py-[1mm] **:font-sans **:text-black **:border-black"
                : "p-[5mm]"
            }`}
          >
            <PayslipBody slip={slip} printFormat={printFormat} />
          </div>
        </div>
      </DialogPortal>
      {/* The print rules in index.css hide it. With no-print as well, it would slide in again after every print. */}
      <DialogContent dir="rtl" className="max-w-2xl max-h-[92vh] overflow-y-auto font-sans">
        <DialogHeader className="border-b pb-2 flex flex-row items-center justify-between">
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
            <Receipt className="h-5 w-5 text-primary" />
            قسيمة راتب موظف معتمدة — {slip.employeeName}
          </DialogTitle>
          <div className="flex items-center gap-1.5 ms-auto">
            <Button
              size="sm"
              variant={printFormat === "A4" ? "default" : "outline"}
              onClick={() => setPrintFormat("A4")}
              className="h-7 text-xs px-2.5"
            >
              نموذج رسمي A4
            </Button>
            <Button
              size="sm"
              variant={printFormat === "THERMAL" ? "default" : "outline"}
              onClick={() => setPrintFormat("THERMAL")}
              className="h-7 text-xs px-2.5"
            >
              إيصال حراري (80mm)
            </Button>
          </div>
        </DialogHeader>

        {/* Preview */}
        <div
          className={`p-6 bg-white text-black border rounded-xl space-y-4 text-xs font-sans shadow-sm ${
            printFormat === "THERMAL" ? "max-w-sm mx-auto text-[11px]" : "w-full"
          }`}
        >
          <PayslipBody slip={slip} printFormat={printFormat} />
        </div>

        <DialogFooter className="pt-2 flex flex-row items-center justify-between">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            إغلاق
          </Button>
          <Button onClick={handlePrint} className="gap-2 bg-primary font-bold">
            <Printer className="h-4 w-4" />
            طباعة القسيمة الرسمية
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
