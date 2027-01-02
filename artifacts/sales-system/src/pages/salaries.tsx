import React, { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  BadgeDollarSign,
  Wallet,
  Landmark,
  Coins,
  Users,
  Calendar,
  Plus,
  Pencil,
  Trash2,
  Printer,
  Send,
  FileSpreadsheet,
  FileText,
  AlertCircle,
  CheckCircle2,
  Clock,
  ArrowDownLeft,
  ArrowUpRight,
  TrendingDown,
  TrendingUp,
  Receipt,
  RotateCcw,
  Search,
  Filter,
  Eye,
  Check,
  X,
  Loader2,
  DollarSign,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { exportToExcel } from "@/lib/export";
import { openWhatsApp } from "@/lib/whatsapp";
import { PrintablePayslipDialog, type PayslipData } from "@/components/printable-payslip-dialog";
import { SalaryRulesDialog } from "@/components/salary-rules-dialog";
import { SlidersHorizontal } from "lucide-react";
import { EditOnly } from "@/lib/auth";

async function apiFetch<T = unknown>(path: string, opts?: RequestInit): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw data;
  return data as T;
}

const fmt = (n?: number) =>
  Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " د.ل";

const MONTHS = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];
const fmtMonth = (ym: string) => {
  if (!ym || !ym.includes("-")) return ym;
  const [y, m] = ym.split("-");
  return `${MONTHS[parseInt(m, 10) - 1]} ${y}`;
};

/* ─────────────────────────────────────────────────────────────
   1. Employee Dialog (Create / Edit)
───────────────────────────────────────────────────────────── */
function EmployeeDialog({
  emp,
  open,
  onClose,
}: {
  emp: any | null;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const isEdit = !!emp;

  const [form, setForm] = useState({
    name: emp?.name ?? "",
    position: emp?.position ?? "موظف",
    phone: emp?.phone ?? "",
    monthlySalaryLyd: emp?.monthlySalaryLyd?.toString() ?? emp?.basicSalary?.toString() ?? "",
    hireDate: emp?.hireDate?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
    isActive: emp?.isActive !== false,
    notes: emp?.notes ?? "",
  });

  React.useEffect(() => {
    if (emp) {
      setForm({
        name: emp.name ?? "",
        position: emp.position ?? "موظف",
        phone: emp.phone ?? "",
        monthlySalaryLyd: (emp.monthlySalaryLyd ?? emp.basicSalary ?? "").toString(),
        hireDate: emp.hireDate?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
        isActive: emp.isActive !== false,
        notes: emp.notes ?? "",
      });
    } else {
      setForm({
        name: "",
        position: "موظف",
        phone: "",
        monthlySalaryLyd: "",
        hireDate: new Date().toISOString().slice(0, 10),
        isActive: true,
        notes: "",
      });
    }
  }, [emp, open]);

  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const mut = useMutation({
    mutationFn: () => {
      const url = isEdit ? `/api/salaries/employees/${emp.id}` : "/api/salaries/employees";
      const method = isEdit ? "PUT" : "POST";
      return apiFetch(url, { method, body: JSON.stringify(form) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employees"] });
      qc.invalidateQueries({ queryKey: ["payroll-sheet"] });
      qc.invalidateQueries({ queryKey: ["salary-summary"] });
      toast({ title: isEdit ? "تم تحديث بيانات الموظف" : "تمت إضافة الموظف بنجاح ✅" });
      onClose();
    },
    onError: (e: any) => toast({ title: e?.error ?? "خطأ", variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md dir-rtl text-right" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" />
            {isEdit ? "تعديل بيانات الموظف" : "إضافة موظف جديد"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5 py-2">
          <div>
            <label className="text-xs font-semibold text-foreground block mb-1">اسم الموظف *</label>
            <Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="الاسم الثلاثي" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">المسمى الوظيفي</label>
              <Input value={form.position} onChange={(e) => set("position", e.target.value)} placeholder="كاشير، بائع، فني..." />
            </div>
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">رقم الهاتف</label>
              <Input value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="09xxxxxxxx" dir="ltr" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">الراتب الأساسي الشهري (د.ل) *</label>
              <Input
                type="number"
                min="0"
                step="any"
                value={form.monthlySalaryLyd}
                onChange={(e) => set("monthlySalaryLyd", e.target.value)}
                placeholder="2000"
                className="font-bold"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">تاريخ التعيين</label>
              <Input type="date" value={form.hireDate} onChange={(e) => set("hireDate", e.target.value)} />
            </div>
          </div>
          <div>
            <label className="text-xs font-semibold text-foreground block mb-1">ملاحظات إضافية</label>
            <Input value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="ملاحظات أو بدلات متفق عليها" />
          </div>
          {isEdit && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="isActiveEmp"
                checked={form.isActive}
                onChange={(e) => set("isActive", e.target.checked)}
                className="w-4 h-4 accent-primary"
              />
              <label htmlFor="isActiveEmp" className="text-xs font-medium cursor-pointer">
                الموظف على رأس العمل (نشط)
              </label>
            </div>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>
            إلغاء
          </Button>
          <Button onClick={() => mut.mutate()} disabled={mut.isPending || !form.name.trim() || !form.monthlySalaryLyd}>
            {mut.isPending ? "جارٍ الحفظ..." : isEdit ? "حفظ التعديلات" : "إضافة الموظف"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─────────────────────────────────────────────────────────────
   2. Advance Dialog (Issue Advance from Vault)
───────────────────────────────────────────────────────────── */
function AdvanceDialog({
  open,
  defaultEmployeeId,
  employees,
  vaults,
  currentMonth,
  onClose,
}: {
  open: boolean;
  defaultEmployeeId?: number | null;
  employees: any[];
  vaults: any[];
  currentMonth: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [employeeId, setEmployeeId] = useState<string>(defaultEmployeeId ? String(defaultEmployeeId) : "");
  const [amountLyd, setAmountLyd] = useState<string>("");
  const [payrollMonth, setPayrollMonth] = useState<string>(currentMonth);
  const [date, setDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [vaultId, setVaultId] = useState<string>(vaults?.[0]?.id ? String(vaults[0].id) : "1");
  const [notes, setNotes] = useState<string>("");

  React.useEffect(() => {
    if (defaultEmployeeId) setEmployeeId(String(defaultEmployeeId));
    if (vaults?.length && !vaultId) setVaultId(String(vaults[0].id));
  }, [defaultEmployeeId, vaults]);

  const selectedEmp = employees.find((e) => String(e.id || e.employeeId) === employeeId);
  const selectedVault = vaults.find((v) => String(v.id) === vaultId);

  const mut = useMutation({
    mutationFn: () =>
      apiFetch("/api/salaries/advances", {
        method: "POST",
        body: JSON.stringify({
          employeeId: Number(employeeId),
          type: "advance",
          amountLyd: Number(amountLyd),
          date,
          payrollMonth,
          vaultId: Number(vaultId),
          notes,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["advances"] });
      qc.invalidateQueries({ queryKey: ["payroll-sheet"] });
      qc.invalidateQueries({ queryKey: ["salary-summary"] });
      qc.invalidateQueries({ queryKey: ["vaults"] });
      toast({
        title: "تم صرف السلفة النقدية بنجاح 💸",
        description: `تم صرف ${fmt(Number(amountLyd))} للموظف ${selectedEmp?.name} من خزينة [${selectedVault?.name || "الخزينة"}].`,
      });
      onClose();
    },
    onError: (e: any) => toast({ title: e?.error ?? "خطأ في صرف السلفة", variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md dir-rtl text-right" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-amber-600">
            <Coins className="h-5 w-5" />
            صرف سلفة نقدية لموظف
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-3.5 py-2">
          <div>
            <label className="text-xs font-semibold text-foreground block mb-1">الموظف *</label>
            <Select value={employeeId} onValueChange={setEmployeeId}>
              <SelectTrigger>
                <SelectValue placeholder="اختر الموظف" />
              </SelectTrigger>
              <SelectContent>
                {employees.map((e) => (
                  <SelectItem key={e.id || e.employeeId} value={String(e.id || e.employeeId)}>
                    {e.name} — (الراتب: {fmt(e.monthlySalaryLyd || e.basicSalary)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">مبلغ السلفة (د.ل) *</label>
              <Input
                type="number"
                min="1"
                step="any"
                value={amountLyd}
                onChange={(e) => setAmountLyd(e.target.value)}
                placeholder="مثال: 250"
                className="font-bold text-amber-600 text-base"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">الخزينة المصروف منها *</label>
              <Select value={vaultId} onValueChange={setVaultId}>
                <SelectTrigger>
                  <SelectValue placeholder="اختر الخزينة" />
                </SelectTrigger>
                <SelectContent>
                  {vaults.map((v) => (
                    <SelectItem key={v.id} value={String(v.id)}>
                      {v.name} ({fmt(v.balance)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">تاريخ صرف السلفة</label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">تُستقطع من راتب شهر</label>
              <Input type="month" value={payrollMonth} onChange={(e) => setPayrollMonth(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-foreground block mb-1">سبب السلفة / ملاحظات</label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="سلفة مصاريف شخصية، علاج..." />
          </div>

          <div className="rounded-lg bg-amber-500/10 border border-amber-500/20 p-2.5 text-xs text-amber-800 dark:text-amber-300">
            💡 سيتم خصم هذا المبلغ فوراً من رصيد الخزينة المحددة، وسيتم استقطاعه تلقائياً عند اعتماد مسير راتب شهر ({fmtMonth(payrollMonth)}).
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>
            إلغاء
          </Button>
          <Button
            onClick={() => mut.mutate()}
            disabled={mut.isPending || !employeeId || !amountLyd || Number(amountLyd) <= 0}
            className="bg-amber-600 hover:bg-amber-700 font-bold"
          >
            {mut.isPending ? "جارٍ الصرف..." : "تأكيد صرف السلفة 💸"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─────────────────────────────────────────────────────────────
   3. Deduction / Bonus Dialog (No immediate vault cash)
───────────────────────────────────────────────────────────── */
function DeductionBonusDialog({
  open,
  employees,
  currentMonth,
  onClose,
}: {
  open: boolean;
  employees: any[];
  currentMonth: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [type, setType] = useState<"deduction" | "bonus">("deduction");
  const [employeeId, setEmployeeId] = useState<string>("");
  const [amountLyd, setAmountLyd] = useState<string>("");
  const [payrollMonth, setPayrollMonth] = useState<string>(currentMonth);
  const [date, setDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState<string>("");

  const mut = useMutation({
    mutationFn: () =>
      apiFetch("/api/salaries/advances", {
        method: "POST",
        body: JSON.stringify({
          employeeId: Number(employeeId),
          type,
          amountLyd: Number(amountLyd),
          date,
          payrollMonth,
          notes,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["advances"] });
      qc.invalidateQueries({ queryKey: ["payroll-sheet"] });
      qc.invalidateQueries({ queryKey: ["salary-summary"] });
      toast({
        title: type === "deduction" ? "تم تسجيل الخصم بنجاح" : "تم تسجيل المكافأة بنجاح ✅",
      });
      onClose();
    },
    onError: (e: any) => toast({ title: e?.error ?? "خطأ", variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md dir-rtl text-right" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {type === "deduction" ? (
              <ArrowDownLeft className="h-5 w-5 text-red-500" />
            ) : (
              <ArrowUpRight className="h-5 w-5 text-emerald-500" />
            )}
            تسجيل {type === "deduction" ? "خصم / جزاء" : "مكافأة / حافز إضافي"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3.5 py-2">
          <div className="grid grid-cols-2 gap-2 p-1 bg-muted rounded-lg">
            <button
              type="button"
              onClick={() => setType("deduction")}
              className={`py-1.5 text-xs font-bold rounded-md transition-all ${type === "deduction" ? "bg-red-500 text-white shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
            >
              خصم / غياب / جزاء 🔻
            </button>
            <button
              type="button"
              onClick={() => setType("bonus")}
              className={`py-1.5 text-xs font-bold rounded-md transition-all ${type === "bonus" ? "bg-emerald-600 text-white shadow-xs" : "text-muted-foreground hover:text-foreground"
                }`}
            >
              مكافأة / بدل / عمل إضافي 🔺
            </button>
          </div>

          <div>
            <label className="text-xs font-semibold text-foreground block mb-1">الموظف *</label>
            <Select value={employeeId} onValueChange={setEmployeeId}>
              <SelectTrigger>
                <SelectValue placeholder="اختر الموظف" />
              </SelectTrigger>
              <SelectContent>
                {employees.map((e) => (
                  <SelectItem key={e.id || e.employeeId} value={String(e.id || e.employeeId)}>
                    {e.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">المبلغ (د.ل) *</label>
              <Input
                type="number"
                min="1"
                step="any"
                value={amountLyd}
                onChange={(e) => setAmountLyd(e.target.value)}
                placeholder="مثال: 100"
                className="font-bold"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">يُطبق على مسير شهر</label>
              <Input type="month" value={payrollMonth} onChange={(e) => setPayrollMonth(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-foreground block mb-1">السبب / بيان الحركة *</label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={type === "deduction" ? "غياب يومين، إتلاف عهدة..." : "مكافأة تميز في المبيعات، حافز عيد..."}
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>
            إلغاء
          </Button>
          <Button
            onClick={() => mut.mutate()}
            disabled={mut.isPending || !employeeId || !amountLyd || Number(amountLyd) <= 0}
            className={type === "deduction" ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"}
          >
            {mut.isPending ? "جارٍ الحفظ..." : "حفظ القيد"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─────────────────────────────────────────────────────────────
   4. Pay Net Salary Dialog (Disburse Remainder from Vault)
───────────────────────────────────────────────────────────── */
function PaySalaryDialog({
  item,
  vaults,
  month,
  open,
  onClose,
}: {
  item: any | null;
  vaults: any[];
  month: string;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [vaultId, setVaultId] = useState<string>(vaults?.[0]?.id ? String(vaults[0].id) : "1");
  const [paymentDate, setPaymentDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState<string>("");
  const [selectedRuleIds, setSelectedRuleIds] = useState<{ [id: number]: boolean }>({});
  const [customBonus, setCustomBonus] = useState<string>("");
  const [customDeduction, setCustomDeduction] = useState<string>("");

  const { data: salaryRules } = useQuery<any[]>({
    queryKey: ["salary-rules"],
    queryFn: () => apiFetch("/api/salaries/rules"),
    enabled: open,
  });

  React.useEffect(() => {
    if (vaults?.length && !vaultId) setVaultId(String(vaults[0].id));
  }, [vaults]);

  const basicSalary = Number(item?.basicSalary || 0);
  const advances = Number(item?.advances || 0);
  const deductions = Number(item?.deductions || 0);
  const bonuses = Number(item?.bonuses || 0);

  const activeRulesList = (salaryRules || []).filter((r) => r.isActive);
  const extraAllowances =
    activeRulesList
      .filter((r) => r.categoryCode === "ALW" && selectedRuleIds[r.id])
      .reduce(
        (sum, r) =>
          sum + (r.isPercentage ? (basicSalary * r.percentageRate) / 100 : Number(r.defaultAmountLyd || 0)),
        0,
      ) + Number(customBonus || 0);

  const extraDeductions =
    activeRulesList
      .filter((r) => r.categoryCode === "DED" && selectedRuleIds[r.id])
      .reduce(
        (sum, r) =>
          sum + (r.isPercentage ? (basicSalary * r.percentageRate) / 100 : Number(r.defaultAmountLyd || 0)),
        0,
      ) + Number(customDeduction || 0);

  const totalBonuses = bonuses + extraAllowances;
  const totalDeductions = deductions + extraDeductions;
  const netPayable = Math.max(0, basicSalary + totalBonuses - advances - totalDeductions);

  const mut = useMutation({
    mutationFn: () => {
      const appliedRules = activeRulesList
        .filter((r) => selectedRuleIds[r.id])
        .map((r) => ({
          ruleId: r.id,
          ruleName: r.name,
          categoryCode: r.categoryCode,
          amountLyd: r.isPercentage ? (basicSalary * r.percentageRate) / 100 : Number(r.defaultAmountLyd || 0),
        }));

      return apiFetch("/api/salaries/pay", {
        method: "POST",
        body: JSON.stringify({
          employeeId: item?.employeeId,
          paymentMonth: month,
          paymentDate,
          vaultId: Number(vaultId),
          customBonus: Number(customBonus || 0),
          customDeduction: Number(customDeduction || 0),
          rules: appliedRules,
          notes,
        }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payroll-sheet"] });
      qc.invalidateQueries({ queryKey: ["salary-summary"] });
      qc.invalidateQueries({ queryKey: ["vaults"] });
      qc.invalidateQueries({ queryKey: ["advances"] });
      toast({
        title: "تم صرف صافي الراتب بنجاح ✅",
        description: `تم صرف ${fmt(netPayable)} للموظف ${item?.name} لشهر ${fmtMonth(month)} مع تسوية السلف.`,
      });
      onClose();
    },
    onError: (e: any) => toast({ title: e?.error ?? "خطأ في صرف الراتب", variant: "destructive" }),
  });

  // Keep every hook above this line: an early return before useMutation changed the hook count
  // between renders (item null -> set) and crashed the screen when «صرف الصافي» was pressed.
  if (!item) return null;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg dir-rtl text-right max-h-[90vh] overflow-y-auto" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-600">
            <Wallet className="h-5 w-5" />
            صرف صافي الراتب — {item.name}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3.5 py-2">
          {/* Detailed Net Pay Calculation Card */}
          <div className="rounded-xl border bg-muted/40 p-3.5 space-y-2 text-sm">
            <div className="flex justify-between items-center text-xs text-muted-foreground pb-1.5 border-b">
              <span>شهر الاستحقاق:</span>
              <span className="font-bold text-foreground">{fmtMonth(month)}</span>
            </div>

            <div className="flex justify-between items-center text-xs">
              <span>الراتب الأساسي التعاقدي:</span>
              <span className="font-bold">{fmt(basicSalary)}</span>
            </div>

            {advances > 0 && (
              <div className="flex justify-between items-center text-xs text-amber-600 font-semibold">
                <span>🔻 سلف مسحوبة خلال الشهر (تُخصم):</span>
                <span>-{fmt(advances)}</span>
              </div>
            )}

            {totalDeductions > 0 && (
              <div className="flex justify-between items-center text-xs text-red-600 font-semibold">
                <span>🔻 خصومات وجزاءات (تُخصم):</span>
                <span>-{fmt(totalDeductions)}</span>
              </div>
            )}

            {totalBonuses > 0 && (
              <div className="flex justify-between items-center text-xs text-emerald-600 font-semibold">
                <span>🔺 مكافآت وبدلات (تُضاف):</span>
                <span>+{fmt(totalBonuses)}</span>
              </div>
            )}

            <div className="flex justify-between items-center pt-2 border-t text-base font-black text-primary">
              <span>صافي المبلغ المستلم نقداً:</span>
              <span className="text-emerald-600 text-lg">{fmt(netPayable)}</span>
            </div>
          </div>

          {/* Optional Structured Rules Selection */}
          {activeRulesList.length > 0 && (
            <div className="border rounded-xl p-3 bg-card space-y-2 text-xs">
              <span className="font-bold block text-foreground">تطبيق قواعد وبدلات إضافية:</span>
              <div className="grid grid-cols-2 gap-2">
                {activeRulesList.map((r) => {
                  const ruleAmt = r.isPercentage ? (basicSalary * r.percentageRate) / 100 : Number(r.defaultAmountLyd || 0);
                  return (
                    <label
                      key={r.id}
                      className={`flex items-center justify-between p-2 rounded-lg border cursor-pointer text-[11px] transition-colors ${
                        selectedRuleIds[r.id]
                          ? r.categoryCode === "ALW"
                            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300 font-bold"
                            : "bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-300 font-bold"
                          : "bg-muted/30 border-muted hover:bg-muted/50 text-muted-foreground"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={!!selectedRuleIds[r.id]}
                          onChange={(e) =>
                            setSelectedRuleIds({ ...selectedRuleIds, [r.id]: e.target.checked })
                          }
                          className="rounded border-gray-300"
                        />
                        <span>{r.name}</span>
                      </div>
                      <span className="font-mono">
                        {r.categoryCode === "ALW" ? "+" : "-"}
                        {ruleAmt.toFixed(2)} د.ل
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">الخزينة المسحوب منها *</label>
              <Select value={vaultId} onValueChange={setVaultId}>
                <SelectTrigger>
                  <SelectValue placeholder="اختر الخزينة" />
                </SelectTrigger>
                <SelectContent>
                  {vaults.map((v) => (
                    <SelectItem key={v.id} value={String(v.id)}>
                      {v.name} ({fmt(v.balance)})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1">تاريخ الصرف</label>
              <Input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-foreground block mb-1">ملاحظات على الصرف</label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="ملاحظات قسيمة الصرف..." />
          </div>

          <p className="text-xs text-muted-foreground bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-2.5">
            ✅ عند التأكيد: سيتم خصم صافي الراتب فقط ({fmt(netPayable)}) من الخزينة، وستُقفل كافة سلفيات هذا الشهر وتعتبر مستقطعة بالكامل.
          </p>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={mut.isPending}>
            إلغاء
          </Button>
          <Button
            onClick={() => mut.mutate()}
            disabled={mut.isPending}
            className="bg-emerald-600 hover:bg-emerald-700 font-bold"
          >
            {mut.isPending ? "جارٍ الصرف والترحيل..." : "تأكيد صرف الصافي 💳"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─────────────────────────────────────────────────────────────
   5. Employee Statement Dialog (Full Ledger + Excel Export)
───────────────────────────────────────────────────────────── */
function EmployeeStatementDialog({
  employeeId,
  open,
  onClose,
}: {
  employeeId: number | null;
  open: boolean;
  onClose: () => void;
}) {
  const { data, isLoading } = useQuery<any>({
    queryKey: ["employee-statement", employeeId],
    queryFn: () => apiFetch(`/api/salaries/statement/${employeeId}`),
    enabled: !!employeeId && open,
  });

  if (!employeeId) return null;

  const emp = data?.employee;
  const summary = data?.summary;
  const advances = data?.advances || [];
  const payments = data?.payments || [];

  const handleExport = () => {
    if (!data) return;
    const rows = [
      ...advances.map((a: any) => ({
        "النوع": a.type === "advance" ? "سلفة نقدية" : a.type === "deduction" ? "خصم" : "مكافأة",
        "التاريخ": a.date?.slice(0, 10),
        "الشهر": a.payrollMonth,
        "المبلغ (د.ل)": a.amountLyd,
        "الخزينة": a.vaultName || "—",
        "الحالة": a.status === "settled" ? "مستقطعة من الراتب" : a.status === "cancelled" ? "ملغاة" : "قيد الانتظار",
        "ملاحظات": a.notes || "",
      })),
      ...payments.map((p: any) => ({
        "النوع": "صرف صافي راتب",
        "التاريخ": p.paymentDate?.slice(0, 10),
        "الشهر": p.paymentMonth,
        "المبلغ (د.ل)": p.netPaidLyd,
        "الخزينة": p.vaultName || "—",
        "الحالة": "مسدد",
        "ملاحظات": `الأساسي: ${p.basicSalaryLyd} | خصم سلف: ${p.advancesDeductedLyd}`,
      })),
    ];
    exportToExcel(rows, `كشف_حساب_الموظف_${emp?.name}_${new Date().toISOString().slice(0, 10)}`);
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-2xl dir-rtl text-right max-h-[85vh] flex flex-col" dir="rtl">
        <DialogHeader>
          <div className="flex items-center justify-between">
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              كشف حساب الموظف — {emp?.name || "..."}
            </DialogTitle>
            <Button size="sm" variant="outline" onClick={handleExport} className="gap-1.5 text-xs">
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
              تصدير إكسل
            </Button>
          </div>
        </DialogHeader>

        {isLoading ? (
          <div className="py-12 flex justify-center items-center text-muted-foreground gap-2">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            <span>جارٍ تحميل كشف الحساب...</span>
          </div>
        ) : (
          <div className="space-y-4 overflow-y-auto pr-1">
            {/* Summary Cards */}
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="bg-muted/40 p-2.5 rounded-xl border">
                <p className="text-[11px] text-muted-foreground">الراتب الشهري التعاقدي</p>
                <p className="font-bold text-base text-foreground">{fmt(emp?.monthlySalaryLyd)}</p>
              </div>
              <div className="bg-amber-500/10 p-2.5 rounded-xl border border-amber-500/20">
                <p className="text-[11px] text-amber-700 dark:text-amber-300">سلفيات قيد الانتظار حالياً</p>
                <p className="font-bold text-base text-amber-600">{fmt(summary?.pendingAdvancesNow)}</p>
              </div>
              <div className="bg-emerald-500/10 p-2.5 rounded-xl border border-emerald-500/20">
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">إجمالي الرواتب الصافية المصروفة</p>
                <p className="font-bold text-base text-emerald-600">{fmt(summary?.totalNetPaidAllTime)}</p>
              </div>
            </div>

            {/* Combined Chronological History Table */}
            <div className="rounded-xl border overflow-hidden">
              <Table>
                <TableHeader className="bg-muted/60">
                  <TableRow>
                    <TableHead className="text-right">التاريخ</TableHead>
                    <TableHead className="text-right">نوع الحركة</TableHead>
                    <TableHead className="text-center">الشهر المستهدف</TableHead>
                    <TableHead className="text-left">المبلغ</TableHead>
                    <TableHead className="text-center">الحالة</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {advances.length === 0 && payments.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-6 text-muted-foreground text-xs">
                        لا توجد حركات مسجلة لهذا الموظف حتى الآن
                      </TableCell>
                    </TableRow>
                  ) : (
                    <>
                      {advances.map((a: any) => (
                        <TableRow key={`adv-${a.id}`} className="hover:bg-muted/30 text-xs">
                          <TableCell className="font-mono">{a.date?.slice(0, 10)}</TableCell>
                          <TableCell>
                            {a.type === "advance" ? (
                              <Badge className="bg-amber-500/10 text-amber-600 border-amber-200">سلفة نقدية</Badge>
                            ) : a.type === "deduction" ? (
                              <Badge className="bg-red-500/10 text-red-600 border-red-200">خصم جزاء</Badge>
                            ) : (
                              <Badge className="bg-emerald-500/10 text-emerald-600 border-emerald-200">مكافأة</Badge>
                            )}
                            {a.notes && <span className="text-[11px] text-muted-foreground mr-1.5">({a.notes})</span>}
                          </TableCell>
                          <TableCell className="text-center font-mono">{a.payrollMonth}</TableCell>
                          <TableCell className="text-left font-bold font-mono">
                            {a.type === "deduction" || a.type === "advance" ? `-${fmt(a.amountLyd)}` : `+${fmt(a.amountLyd)}`}
                          </TableCell>
                          <TableCell className="text-center">
                            {a.status === "settled" ? (
                              <span className="text-[11px] text-emerald-600 font-medium">مستقطعة</span>
                            ) : a.status === "cancelled" ? (
                              <span className="text-[11px] text-muted-foreground line-through">ملغاة</span>
                            ) : (
                              <span className="text-[11px] text-amber-600 font-bold">بانتظار المسير</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}

                      {payments.map((p: any) => (
                        <TableRow key={`pay-${p.id}`} className="bg-emerald-500/5 hover:bg-emerald-500/10 text-xs">
                          <TableCell className="font-mono">{p.paymentDate?.slice(0, 10)}</TableCell>
                          <TableCell>
                            <Badge className="bg-emerald-600 text-white">صرف راتب شهري</Badge>
                            <span className="text-[11px] text-muted-foreground mr-1.5">
                              (الأساسي: {p.basicSalaryLyd} | سلف مستقطعة: {p.advancesDeductedLyd})
                            </span>
                          </TableCell>
                          <TableCell className="text-center font-mono font-bold">{p.paymentMonth}</TableCell>
                          <TableCell className="text-left font-bold font-mono text-emerald-600">
                            {fmt(p.netPaidLyd)}
                          </TableCell>
                          <TableCell className="text-center">
                            <span className="text-[11px] text-emerald-700 font-bold">مسدد بالكامل</span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </>
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        <DialogFooter className="pt-2">
          <Button variant="outline" onClick={onClose}>
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─────────────────────────────────────────────────────────────
   6. Main Page: Modern Payroll, Advances, and Staff Manager
───────────────────────────────────────────────────────────── */
export default function Salaries() {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [currentMonth, setCurrentMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [activeTab, setActiveTab] = useState<string>("payroll");

  // Dialog states
  const [empModal, setEmpModal] = useState<{ open: boolean; emp: any | null }>({ open: false, emp: null });
  const [advModal, setAdvModal] = useState<{ open: boolean; employeeId?: number | null }>({ open: false });
  const [dedModal, setDedModal] = useState<boolean>(false);
  const [payModal, setPayModal] = useState<{ open: boolean; item: any | null }>({ open: false, item: null });
  const [stmtEmpId, setStmtEmpId] = useState<number | null>(null);
  const [cancelAdvId, setCancelAdvId] = useState<number | null>(null);
  const [deleteEmpTarget, setDeleteEmpTarget] = useState<{ id: number; name: string } | null>(null);
  const [rulesModal, setRulesModal] = useState<boolean>(false);
  const [payslipModal, setPayslipModal] = useState<{ open: boolean; slip: PayslipData | null }>({
    open: false,
    slip: null,
  });

  // Queries
  const { data: summary, isLoading: sumLoading } = useQuery<any>({
    queryKey: ["salary-summary"],
    queryFn: () => apiFetch("/api/salaries/summary"),
  });

  const { data: sheetData, isLoading: sheetLoading } = useQuery<any>({
    queryKey: ["payroll-sheet", currentMonth],
    queryFn: () => apiFetch(`/api/salaries/payroll-sheet?month=${currentMonth}`),
  });

  const { data: advances, isLoading: advLoading } = useQuery<any[]>({
    queryKey: ["advances", currentMonth],
    queryFn: () => apiFetch(`/api/salaries/advances?month=${currentMonth}`),
  });

  const { data: employeesData, isLoading: empLoading } = useQuery<any[]>({
    queryKey: ["employees"],
    queryFn: () => apiFetch<any[]>("/api/salaries/employees"),
  });
  const employees: any[] = employeesData || [];

  const { data: vaultsData } = useQuery<any[]>({
    queryKey: ["vaults"],
    queryFn: () => apiFetch<any[]>("/api/vaults").catch(() => []),
  });
  const vaults: any[] = (vaultsData as any[]) || [];

  // Delete employee mutation
  const deleteEmpMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/salaries/employees/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["employees"] });
      qc.invalidateQueries({ queryKey: ["payroll-sheet"] });
      qc.invalidateQueries({ queryKey: ["salary-summary"] });
      toast({ title: "تم حذف الموظف بنجاح" });
    },
    onError: (e: any) => toast({ title: e?.error ?? "فشل الحذف", variant: "destructive" }),
  });

  // Cancel advance mutation
  const cancelAdvMut = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/salaries/advances/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["advances"] });
      qc.invalidateQueries({ queryKey: ["payroll-sheet"] });
      qc.invalidateQueries({ queryKey: ["salary-summary"] });
      qc.invalidateQueries({ queryKey: ["vaults"] });
      toast({ title: "تم إلغاء السلفة واسترجاع رصيد الخزينة بنجاح" });
    },
    onError: (e: any) => toast({ title: e?.error ?? "فشل إلغاء السلفة", variant: "destructive" }),
  });

  const sheetRows = sheetData?.rows || [];
  const sheetSummary = sheetData?.summary;

  const handleShareWhatsAppSlip = (row: any) => {
    if (!row.phone) {
      toast({ title: "تنبيه", description: "لا يوجد رقم هاتف مسجل لهذا الموظف", variant: "destructive" });
      return;
    }
    const msg = `*قسيمة راتب شهر ${fmtMonth(currentMonth)}*
الموظف: ${row.name}
المسمى: ${row.position || "موظف"}
الراتب الأساسي: ${fmt(row.basicSalary)}
${row.advances > 0 ? `السلفيات المستقطعة: -${fmt(row.advances)}\n` : ""}${row.deductions > 0 ? `الخصومات: -${fmt(row.deductions)}\n` : ""}${row.bonuses > 0 ? `المكافآت والبدلات: +${fmt(row.bonuses)}\n` : ""}*صافي الراتب المستلم: ${fmt(row.isPaid ? row.netPaid : row.netPayable)}*
حالة الصرف: ${row.isPaid ? "✅ تم الصرف" : "⏳ بانتظار الاعتماد"}
${row.paymentDate ? `تاريخ الصرف: ${row.paymentDate.slice(0, 10)}\n` : ""}
شكراً لجهودكم المتميزة معنا.`;

    openWhatsApp(row.phone, msg);
  };

  return (
    <div className="space-y-6 dir-rtl text-right p-4 md:p-6" dir="rtl">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 bg-primary/10 text-primary rounded-xl">
              <BadgeDollarSign className="h-7 w-7" />
            </div>
            <div>
              <h1 className="text-2xl font-black text-foreground">الرواتب ومسيرات الموظفين والسلفيات</h1>
              <p className="text-xs text-muted-foreground mt-0.5">
                مسير الرواتب الشهري، صرف السلف النقدية، والاستقطاعات التلقائية المتصلة بالخزائن
              </p>
            </div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 bg-card border rounded-lg px-2.5 py-1 text-xs">
            <Calendar className="h-4 w-4 text-muted-foreground" />
            <span className="font-semibold text-muted-foreground">شهر المسير:</span>
            <Input
              type="month"
              value={currentMonth}
              onChange={(e) => setCurrentMonth(e.target.value)}
              className="h-7 text-xs border-0 bg-transparent p-0 font-bold focus-visible:ring-0 w-32 cursor-pointer"
            />
          </div>

          <EditOnly section="salaries">
            <Button
              onClick={() => setAdvModal({ open: true })}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold gap-1.5 h-9"
            >
              <Coins className="h-4 w-4" />
              صرف سلفة نقدية 💸
            </Button>
          </EditOnly>

          <EditOnly section="salaries">
            <Button
              onClick={() => setDedModal(true)}
              variant="outline"
              className="border-red-200 text-red-600 hover:bg-red-500/10 font-bold gap-1.5 h-9"
            >
              <TrendingDown className="h-4 w-4" />
              خصم / مكافأة
            </Button>
          </EditOnly>

          <EditOnly section="salaries">
            <Button
              onClick={() => setRulesModal(true)}
              variant="outline"
              className="border-primary/40 text-primary hover:bg-primary/10 font-bold gap-1.5 h-9"
            >
              <SlidersHorizontal className="h-4 w-4" />
              قواعد البدلات والاستقطاعات
            </Button>
          </EditOnly>

          <EditOnly section="salaries">
            <Button
              onClick={() => setEmpModal({ open: true, emp: null })}
              variant="outline"
              className="gap-1.5 h-9 font-bold"
            >
              <Plus className="h-4 w-4" />
              إضافة موظف
            </Button>
          </EditOnly>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Gross Payroll */}
        <Card className="border bg-card shadow-xs">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">إجمالي الرواتب التعاقدية</span>
            <Users className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-foreground">
              {fmt(sheetSummary?.totalGrossPayroll || summary?.monthlyPayroll)}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              عدد الموظفين: <b>{sheetRows.length || summary?.activeEmployees || 0}</b> موظف نشط
            </p>
          </CardContent>
        </Card>

        {/* Card 2: Advances Taken */}
        <Card className="border border-amber-500/30 bg-amber-500/5 shadow-xs">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">سلفيات الشهر المستقطعة</span>
            <Coins className="h-4 w-4 text-amber-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-amber-600">
              {fmt(sheetSummary?.totalAdvances || summary?.pendingAdvances)}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              تم صرفها نقداً وتُخصم تلقائياً من المسير
            </p>
          </CardContent>
        </Card>

        {/* Card 3: Net Paid */}
        <Card className="border border-emerald-500/30 bg-emerald-500/5 shadow-xs">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">الصافي المصروف فعلياً</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-emerald-600">
              {fmt(sheetSummary?.totalNetPaid || summary?.paidThisMonth)}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              تم سداد: <b>{sheetSummary?.paidCount || 0}</b> من <b>{sheetRows.length}</b> رواتب
            </p>
          </CardContent>
        </Card>

        {/* Card 4: Net Remaining */}
        <Card className="border border-blue-500/30 bg-blue-500/5 shadow-xs">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <span className="text-xs font-semibold text-blue-700 dark:text-blue-400">الصافي المتبقي للصرف</span>
            <Clock className="h-4 w-4 text-blue-600" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-black text-blue-600">
              {fmt(sheetSummary?.totalNetRemaining ?? summary?.remainingThisMonth)}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1">
              متبقي: <b>{sheetSummary?.pendingCount || 0}</b> موظف بانتظار الصرف
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Tabs Section */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="bg-muted p-1 rounded-xl">
          <TabsTrigger value="payroll" className="gap-2 px-5 py-2">
            <Receipt className="h-4 w-4" />
            <span>مسير الرواتب الشهري ({fmtMonth(currentMonth)})</span>
          </TabsTrigger>
          <TabsTrigger value="advances" className="gap-2 px-5 py-2">
            <Coins className="h-4 w-4" />
            <span>سجل السلفيات والاستقطاعات</span>
          </TabsTrigger>
          <TabsTrigger value="employees" className="gap-2 px-5 py-2">
            <Users className="h-4 w-4" />
            <span>سجل الموظفين وكشوف الحسابات</span>
          </TabsTrigger>
        </TabsList>

        {/* ── TAB 1: Monthly Payroll Sheet ── */}
        <TabsContent value="payroll" className="space-y-4">
          <div className="rounded-xl border bg-card overflow-hidden shadow-xs">
            <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div>
                <h3 className="font-bold text-base text-foreground">جدول مسير رواتب شهر {fmtMonth(currentMonth)}</h3>
                <p className="text-xs text-muted-foreground">
                  المبالغ الصافية المحسوبة تلقائياً بعد استقطاع السلفيات والخصومات وإضافة المكافآت
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const headers = ["الموظف", "المسمى", "الراتب الأساسي", "السلف المستقطعة", "الخصومات", "المكافآت", "صافي الراتب المستحق", "الحالة", "تاريخ الصرف", "الخزينة"];
                    const rows = sheetRows.map((r: any) => [
                      r.name,
                      r.position,
                      r.basicSalary,
                      r.advances,
                      r.deductions,
                      r.bonuses,
                      r.netPayable,
                      r.isPaid ? "تم الصرف" : "بانتظار الصرف",
                      r.paymentDate?.slice(0, 10) || "—",
                      r.paymentVaultName || "—",
                    ]);
                    exportToExcel(`مسير_رواتب_${currentMonth}`, headers, rows);
                  }}
                  className="gap-1.5 text-xs"
                >
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                  تصدير المسير إكسل
                </Button>
              </div>
            </div>

            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="text-right">الموظف والوظيفة</TableHead>
                  <TableHead className="text-left font-mono">الراتب الأساسي</TableHead>
                  <TableHead className="text-center">السلف المأخوذة</TableHead>
                  <TableHead className="text-center">الخصومات</TableHead>
                  <TableHead className="text-center">المكافآت</TableHead>
                  <TableHead className="text-left font-mono font-bold text-primary">صافي الراتب المستحق</TableHead>
                  <TableHead className="text-center">حالة الصرف</TableHead>
                  <TableHead className="text-center w-48">الإجراءات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sheetLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-12 text-muted-foreground">
                      <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
                      جارٍ جلب مسير الرواتب وحساب الاستقطاعات...
                    </TableCell>
                  </TableRow>
                ) : sheetRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-12 text-muted-foreground">
                      لا يوجد موظفون نشطون مسجلون في النظام. اضغط على "إضافة موظف" للبدء.
                    </TableCell>
                  </TableRow>
                ) : (
                  sheetRows.map((row: any) => (
                    <TableRow key={row.employeeId} className="hover:bg-muted/30">
                      <TableCell>
                        <div className="font-bold text-foreground">{row.name}</div>
                        <div className="text-xs text-muted-foreground">{row.position || "موظف"}</div>
                      </TableCell>
                      <TableCell className="text-left font-bold font-mono">
                        {fmt(row.basicSalary)}
                      </TableCell>
                      <TableCell className="text-center">
                        {row.advances > 0 ? (
                          <Badge variant="outline" className="bg-amber-500/10 text-amber-700 border-amber-300 font-bold">
                            -{fmt(row.advances)}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        {row.deductions > 0 ? (
                          <Badge variant="outline" className="bg-red-500/10 text-red-700 border-red-300 font-bold">
                            -{fmt(row.deductions)}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        {row.bonuses > 0 ? (
                          <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 border-emerald-300 font-bold">
                            +{fmt(row.bonuses)}
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-left font-black font-mono text-base text-primary">
                        {fmt(row.isPaid ? row.netPaid : row.netPayable)}
                      </TableCell>
                      <TableCell className="text-center">
                        {row.isPaid ? (
                          <div className="inline-flex flex-col items-center">
                            <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400">
                              ✅ تم الصرف
                            </span>
                            <span className="text-[10px] text-muted-foreground mt-0.5 font-mono">
                              {row.paymentDate?.slice(0, 10)}
                            </span>
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400">
                            ⏳ بانتظار الصرف
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {!row.isPaid ? (
                            <EditOnly section="salaries">
                              <Button
                                size="sm"
                                onClick={() => setPayModal({ open: true, item: row })}
                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold h-7 text-xs gap-1 px-3 shadow-xs"
                              >
                                <Wallet className="h-3.5 w-3.5" />
                                صرف الصافي
                              </Button>
                            </EditOnly>
                          ) : (
                            <>
                              {row.paymentId && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={async () => {
                                    try {
                                      const data = await apiFetch<PayslipData>(
                                        `/api/salaries/payments/${row.paymentId}/payslip`,
                                      );
                                      setPayslipModal({ open: true, slip: data });
                                    } catch {
                                      toast({ title: "تعذر تحميل قسيمة الراتب", variant: "destructive" });
                                    }
                                  }}
                                  className="h-7 text-xs gap-1 border-primary/40 text-primary hover:bg-primary/10"
                                  title="طباعة قسيمة الراتب الرسمية"
                                >
                                  <Printer className="h-3 w-3" />
                                  قسيمة
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleShareWhatsAppSlip(row)}
                                className="h-7 text-xs gap-1 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                                title="إرسال قسيمة الراتب عبر واتساب"
                              >
                                <Send className="h-3 w-3" />
                                واتساب
                              </Button>
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setStmtEmpId(row.employeeId)}
                            className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                            title="كشف حساب الموظف"
                          >
                            <FileText className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        {/* ── TAB 2: Advances & Deductions Register ── */}
        <TabsContent value="advances" className="space-y-4">
          <div className="rounded-xl border bg-card overflow-hidden shadow-xs">
            <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3 bg-muted/20">
              <div>
                <h3 className="font-bold text-base text-foreground">سجل السلفيات والاستقطاعات لشهر {fmtMonth(currentMonth)}</h3>
                <p className="text-xs text-muted-foreground">
                  توثيق خروج النقدية للسلف، والخصومات التأديبية، والمكافآت الإضافية
                </p>
              </div>
              <div className="flex items-center gap-2">
                <EditOnly section="salaries">
                  <Button
                    size="sm"
                    onClick={() => setAdvModal({ open: true })}
                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs gap-1.5 h-8"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    صرف سلفة نقدية
                  </Button>
                </EditOnly>
                <EditOnly section="salaries">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDedModal(true)}
                    className="text-xs font-bold gap-1.5 h-8"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    تسجيل خصم / مكافأة
                  </Button>
                </EditOnly>
              </div>
            </div>

            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead className="text-right">التاريخ</TableHead>
                  <TableHead className="text-right">الموظف</TableHead>
                  <TableHead className="text-center">النوع</TableHead>
                  <TableHead className="text-left font-mono">المبلغ (د.ل)</TableHead>
                  <TableHead className="text-right">الخزينة المنصرف منها</TableHead>
                  <TableHead className="text-center">حالة الاستقطاع</TableHead>
                  <TableHead className="text-right">البيان / الملاحظات</TableHead>
                  <TableHead className="text-center w-24">إجراءات</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {advLoading ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-10 text-muted-foreground">
                      <Loader2 className="h-6 w-6 animate-spin mx-auto text-primary" />
                    </TableCell>
                  </TableRow>
                ) : advances?.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-10 text-muted-foreground text-xs">
                      لا توجد سلفيات أو استقطاعات مسجلة لشهر {fmtMonth(currentMonth)}.
                    </TableCell>
                  </TableRow>
                ) : (
                  advances?.map((adv: any) => (
                    <TableRow key={adv.id} className="hover:bg-muted/30 text-xs">
                      <TableCell className="font-mono font-medium">{adv.date?.slice(0, 10)}</TableCell>
                      <TableCell className="font-bold text-foreground">{adv.employeeName}</TableCell>
                      <TableCell className="text-center">
                        {adv.type === "advance" ? (
                          <Badge className="bg-amber-500/10 text-amber-700 border-amber-300">سلفة نقدية</Badge>
                        ) : adv.type === "deduction" ? (
                          <Badge className="bg-red-500/10 text-red-700 border-red-300">خصم / جزاء</Badge>
                        ) : (
                          <Badge className="bg-emerald-500/10 text-emerald-700 border-emerald-300">مكافأة</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-left font-black font-mono text-sm">
                        {adv.type === "deduction" ? `-${fmt(adv.amountLyd)}` : adv.type === "bonus" ? `+${fmt(adv.amountLyd)}` : fmt(adv.amountLyd)}
                      </TableCell>
                      <TableCell>{adv.vaultName || (adv.type === "advance" ? "الخزينة الرئيسية" : "—")}</TableCell>
                      <TableCell className="text-center">
                        {adv.status === "settled" ? (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-400">
                            مستقطعة من الراتب ✅
                          </span>
                        ) : adv.status === "cancelled" ? (
                          <span className="text-muted-foreground line-through">ملغاة</span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-400">
                            قيد الانتظار ⏳
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground max-w-xs truncate">{adv.notes || "—"}</TableCell>
                      <TableCell className="text-center">
                        {adv.status === "pending" && (
                          <EditOnly section="salaries">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setCancelAdvId(adv.id)}
                              className="h-7 w-7 p-0 text-red-500 hover:bg-red-50"
                              title="إلغاء السلفة واسترجاع الرصيد"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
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
        </TabsContent>

        {/* ── TAB 3: Employees Directory ── */}
        <TabsContent value="employees" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {empLoading ? (
              <div className="col-span-3 py-12 text-center text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin mx-auto text-primary" />
              </div>
            ) : employees?.length === 0 ? (
              <div className="col-span-3 py-12 text-center text-muted-foreground">
                لا يوجد موظفون مضافون حتى الآن.
              </div>
            ) : (
              employees?.map((emp: any) => (
                <Card key={emp.id} className="border bg-card shadow-xs hover:border-primary/40 transition-all">
                  <CardHeader className="pb-3 flex flex-row items-start justify-between">
                    <div>
                      <CardTitle className="text-base font-bold text-foreground">{emp.name}</CardTitle>
                      <CardDescription className="text-xs">{emp.position || "موظف"}</CardDescription>
                    </div>
                    <Badge variant={emp.isActive ? "default" : "secondary"} className="text-[10px]">
                      {emp.isActive ? "نشط" : "غير نشط"}
                    </Badge>
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex justify-between items-center bg-muted/40 p-2.5 rounded-lg">
                      <span className="text-muted-foreground">الراتب الأساسي:</span>
                      <span className="font-bold text-foreground font-mono">{fmt(emp.monthlySalaryLyd)}</span>
                    </div>

                    <div className="space-y-1 text-muted-foreground">
                      {emp.phone && <p>📞 {emp.phone}</p>}
                      <p>📅 تاريخ التعيين: {emp.hireDate?.slice(0, 10)}</p>
                      {emp.notes && <p className="truncate">📝 {emp.notes}</p>}
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setStmtEmpId(emp.id)}
                        className="flex-1 h-8 text-xs gap-1 font-bold"
                      >
                        <FileText className="h-3.5 w-3.5 text-primary" />
                        كشف الحساب
                      </Button>
                      <EditOnly section="salaries">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEmpModal({ open: true, emp })}
                          className="h-8 w-8 p-0 text-blue-600 hover:bg-blue-50"
                          title="تعديل"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      </EditOnly>
                      <EditOnly section="salaries">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDeleteEmpTarget({ id: emp.id, name: emp.name })}
                          className="h-8 w-8 p-0 text-red-600 hover:bg-red-50"
                          title="حذف"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </EditOnly>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </TabsContent>
      </Tabs>

      {/* Dialogs */}
      <EmployeeDialog
        emp={empModal.emp}
        open={empModal.open}
        onClose={() => setEmpModal({ open: false, emp: null })}
      />

      <AdvanceDialog
        open={advModal.open}
        defaultEmployeeId={advModal.employeeId}
        employees={employees || []}
        vaults={vaults}
        currentMonth={currentMonth}
        onClose={() => setAdvModal({ open: false })}
      />

      <DeductionBonusDialog
        open={dedModal}
        employees={employees || []}
        currentMonth={currentMonth}
        onClose={() => setDedModal(false)}
      />

      <PaySalaryDialog
        item={payModal.item}
        vaults={vaults}
        month={currentMonth}
        open={payModal.open}
        onClose={() => setPayModal({ open: false, item: null })}
      />

      <EmployeeStatementDialog
        employeeId={stmtEmpId}
        open={!!stmtEmpId}
        onClose={() => setStmtEmpId(null)}
      />

      <ConfirmDialog
        open={cancelAdvId !== null}
        onOpenChange={(open) => !open && setCancelAdvId(null)}
        title="تأكيد إلغاء السلفة"
        description="هل أنت متأكد من إلغاء هذه السلفة واسترجاع رصيدها للخزينة؟"
        confirmText="إلغاء السلفة واسترجاع الرصيد"
        variant="destructive"
        onConfirm={() => {
          if (cancelAdvId) {
            cancelAdvMut.mutate(cancelAdvId);
            setCancelAdvId(null);
          }
        }}
      />

      <ConfirmDialog
        open={deleteEmpTarget !== null}
        onOpenChange={(open) => !open && setDeleteEmpTarget(null)}
        title="تأكيد حذف الموظف"
        description={`هل أنت متأكد من حذف الموظف "${deleteEmpTarget?.name ?? ""}"؟`}
        confirmText="حذف الموظف"
        variant="destructive"
        onConfirm={() => {
          if (deleteEmpTarget) {
            deleteEmpMut.mutate(deleteEmpTarget.id);
            setDeleteEmpTarget(null);
          }
        }}
      />

      <SalaryRulesDialog
        open={rulesModal}
        onOpenChange={setRulesModal}
      />

      <PrintablePayslipDialog
        open={payslipModal.open}
        onOpenChange={(v) => setPayslipModal({ open: v, slip: v ? payslipModal.slip : null })}
        slip={payslipModal.slip}
      />
    </div>
  );
}
