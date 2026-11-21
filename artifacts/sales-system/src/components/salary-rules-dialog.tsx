import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Plus, Trash2, Pencil, Check, X, SlidersHorizontal, Loader2 } from "lucide-react";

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

export interface SalaryRuleItem {
  id: number;
  categoryCode: "ALW" | "DED";
  name: string;
  defaultAmountLyd: number;
  isPercentage: boolean;
  percentageRate: number;
  isActive: boolean;
  createdAt?: string;
}

export function SalaryRulesDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [isAdding, setIsAdding] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [categoryCode, setCategoryCode] = useState<"ALW" | "DED">("ALW");
  const [defaultAmountLyd, setDefaultAmountLyd] = useState("");
  const [isPercentage, setIsPercentage] = useState(false);
  const [percentageRate, setPercentageRate] = useState("");

  const { data: rules, isLoading } = useQuery<SalaryRuleItem[]>({
    queryKey: ["salary-rules"],
    queryFn: () => apiFetch("/api/salaries/rules"),
    enabled: open,
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch("/api/salaries/rules", {
        method: "POST",
        body: JSON.stringify({
          name,
          categoryCode,
          defaultAmountLyd: Number(defaultAmountLyd || 0),
          isPercentage,
          percentageRate: Number(percentageRate || 0),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["salary-rules"] });
      toast({ title: "تم إضافة قاعدة الراتب بنجاح ✅" });
      resetForm();
    },
    onError: (e: any) => toast({ title: e?.error ?? "خطأ في الإضافة", variant: "destructive" }),
  });

  const updateMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/salaries/rules/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          name,
          categoryCode,
          defaultAmountLyd: Number(defaultAmountLyd || 0),
          isPercentage,
          percentageRate: Number(percentageRate || 0),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["salary-rules"] });
      toast({ title: "تم تحديث بند الراتب بنجاح ✅" });
      resetForm();
    },
    onError: (e: any) => toast({ title: e?.error ?? "خطأ في التحديث", variant: "destructive" }),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/api/salaries/rules/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["salary-rules"] });
      toast({ title: "تم حذف بند الراتب ✅" });
    },
    onError: (e: any) => toast({ title: e?.error ?? "خطأ في الحذف", variant: "destructive" }),
  });

  const resetForm = () => {
    setIsAdding(false);
    setEditingId(null);
    setName("");
    setCategoryCode("ALW");
    setDefaultAmountLyd("");
    setIsPercentage(false);
    setPercentageRate("");
  };

  const startEdit = (rule: SalaryRuleItem) => {
    setEditingId(rule.id);
    setIsAdding(true);
    setName(rule.name);
    setCategoryCode(rule.categoryCode);
    setDefaultAmountLyd(rule.defaultAmountLyd ? String(rule.defaultAmountLyd) : "");
    setIsPercentage(rule.isPercentage);
    setPercentageRate(rule.percentageRate ? String(rule.percentageRate) : "");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader className="border-b pb-2 flex flex-row items-center justify-between">
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
            <SlidersHorizontal className="h-5 w-5 text-primary" />
            إدارة قواعد البدلات والاستقطاعات الرسمية
          </DialogTitle>
          {!isAdding && (
            <Button
              size="sm"
              onClick={() => setIsAdding(true)}
              className="gap-1.5 h-8 text-xs font-bold ms-auto"
            >
              <Plus className="h-4 w-4" />
              إضافة بند جديد
            </Button>
          )}
        </DialogHeader>

        {isAdding && (
          <div className="p-3 bg-muted/40 rounded-xl border space-y-3 text-xs">
            <div className="font-bold text-sm text-foreground">
              {editingId ? "تعديل بند الراتب" : "إضافة بند جديد (بدل / استقطاع)"}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold block mb-1">اسم البند *</label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: بدل سكن، بدل مواصلات، خصم غياب..."
                  className="text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold block mb-1">نوع البند *</label>
                <Select
                  value={categoryCode}
                  onValueChange={(v: "ALW" | "DED") => setCategoryCode(v)}
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALW">بدل / مكافأة استحقاق (ALW +)</SelectItem>
                    <SelectItem value="DED">استقطاع / خصم (DED -)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold block mb-1">القيمة الافتراضية (د.ل)</label>
                <Input
                  type="number"
                  min="0"
                  step="any"
                  value={defaultAmountLyd}
                  onChange={(e) => setDefaultAmountLyd(e.target.value)}
                  placeholder="0.00"
                  className="font-mono text-xs"
                />
              </div>
              <div className="flex items-center gap-3 pt-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPercentage}
                    onChange={(e) => setIsPercentage(e.target.checked)}
                    className="rounded border-gray-300"
                  />
                  <span className="font-bold text-xs">نسبة مئوية من الراتب الأساسي</span>
                </label>
                {isPercentage && (
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    value={percentageRate}
                    onChange={(e) => setPercentageRate(e.target.value)}
                    placeholder="%"
                    className="w-20 font-mono text-xs"
                  />
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <Button size="sm" variant="outline" onClick={resetForm} className="h-8 text-xs">
                إلغاء
              </Button>
              <Button
                size="sm"
                onClick={() => (editingId ? updateMut.mutate(editingId) : createMut.mutate())}
                disabled={!name.trim() || createMut.isPending || updateMut.isPending}
                className="h-8 text-xs font-bold"
              >
                {createMut.isPending || updateMut.isPending ? "جارٍ الحفظ..." : "حفظ البند"}
              </Button>
            </div>
          </div>
        )}

        <div className="border rounded-xl overflow-hidden">
          <Table>
            <TableHeader className="bg-muted/40 text-xs">
              <TableRow>
                <TableHead className="text-right">اسم البند</TableHead>
                <TableHead className="text-center">التصنيف</TableHead>
                <TableHead className="text-left font-mono">القيمة الافتراضية</TableHead>
                <TableHead className="text-center w-24">إجراءات</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-8 text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto" />
                  </TableCell>
                </TableRow>
              ) : rules?.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={4} className="text-center py-8 text-muted-foreground text-xs">
                    لا توجد قواعد مسجلة حتى الآن.
                  </TableCell>
                </TableRow>
              ) : (
                rules?.map((rule) => (
                  <TableRow key={rule.id} className="text-xs hover:bg-muted/30">
                    <TableCell className="font-bold text-foreground">{rule.name}</TableCell>
                    <TableCell className="text-center">
                      {rule.categoryCode === "ALW" ? (
                        <Badge className="bg-emerald-500/10 text-emerald-700 border-emerald-300 font-bold">
                          استحقاق (+ بدل)
                        </Badge>
                      ) : (
                        <Badge className="bg-rose-500/10 text-rose-700 border-rose-300 font-bold">
                          استقطاع (- خصم)
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-left font-mono font-bold">
                      {rule.isPercentage
                        ? `${rule.percentageRate}% من الأساسي`
                        : `${Number(rule.defaultAmountLyd || 0).toFixed(2)} د.ل`}
                    </TableCell>
                    <TableCell className="text-center">
                      <div className="flex items-center justify-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => startEdit(rule)}
                          className="h-7 w-7 p-0 text-blue-600 hover:bg-blue-50"
                          title="تعديل"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => deleteMut.mutate(rule.id)}
                          className="h-7 w-7 p-0 text-rose-600 hover:bg-rose-50"
                          title="حذف"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <DialogFooter className="pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
