import React, { useState, useMemo } from "react";
import {
  useListUsers,
  useCreateUser,
  useDeleteUser,
  getListUsersQueryKey,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Input } from "@/components/ui/input";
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
  Edit,
  Shield,
  ShieldCheck,
  ShieldAlert,
  UserCheck,
  Key,
  Users as UsersIcon,
  Check,
  X,
  Search,
  Eye,
  ShoppingCart,
  Package,
  ShoppingBag,
  Users,
  Landmark,
  BadgeDollarSign,
  LockKeyhole,
  BarChart3,
  Settings,
  Sparkles,
  AlertTriangle,
  RotateCcw,
  CheckCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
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

// ─── Types ───────────────────────────────────────────────────────────────────
export interface PermissionItem {
  id: string;
  label: string;
  description: string;
  isSensitive?: boolean;
}

export interface PermissionGroup {
  id: string;
  category: string;
  icon: React.ElementType;
  color: string;
  badgeColor: string;
  borderColor: string;
  permissions: PermissionItem[];
}

// ─── 9 Organized Permission Groups ───────────────────────────────────────────
export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: "sales",
    category: "المبيعات ونقاط البيع",
    icon: ShoppingCart,
    color: "text-blue-600 dark:text-blue-400 bg-blue-500/10",
    badgeColor: "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200",
    borderColor: "border-blue-200 dark:border-blue-900/50",
    permissions: [
      {
        id: "sales",
        label: "نقطة البيع وإصدار الفواتير",
        description: "شاشة الكاشير والمبيعات وإصدار الفواتير النقدية والآجلة",
      },
      {
        id: "can_give_discount",
        label: "منح خصم في الفاتورة",
        description: "إمكانية إدخال خصم على مستوى الصنف أو إجمالي الفاتورة ضمن حد الخصم",
        isSensitive: true,
      },
      {
        id: "can_change_price",
        label: "تعديل سعر البيع يدوياً",
        description: "تغيير سعر بيع الصنف في الفاتورة عن السعر المعتمد في المخزون",
        isSensitive: true,
      },
      {
        id: "can_delete_invoice",
        label: "إرجاع أو إلغاء الفواتير",
        description: "إجراء مرتجع مبيعات للزبائن أو إلغاء وحذف الفواتير من السجل",
        isSensitive: true,
      },
      {
        id: "can_create_proforma",
        label: "عروض الأسعار والفواتير المبدئية",
        description: "إصدار عروض أسعار أولية للعملاء دون المساس بالمخزون",
      },
      {
        id: "can_view_sales_history",
        label: "سجل واستعراض الفواتير السابقة",
        description: "البحث في فواتير المبيعات السابقة واستعراض تفاصيلها وإعادة طباعتها",
      },
      {
        id: "can_open_cash_drawer",
        label: "فتح درج النقدية يدوياً [F10]",
        description: "إمكانية فتح درج الكاشير يدوياً بدون تسجيل حركة بيع",
      },
    ],
  },
  {
    id: "inventory",
    category: "المخزون والمنتجات والجرد",
    icon: Package,
    color: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
    badgeColor: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200",
    borderColor: "border-emerald-200 dark:border-emerald-900/50",
    permissions: [
      {
        id: "inventory",
        label: "عرض دليل المخزون والأصناف",
        description: "استعراض قائمة المنتجات والكميات المتوفرة وأسعار البيع",
      },
      {
        id: "can_create_product",
        label: "إضافة أصناف ومنتجات جديدة",
        description: "تسجيل منتجات جديدة وتوليد الباركود وتحديد وحدات القياس",
      },
      {
        id: "can_edit_product",
        label: "تعديل بيانات المنتجات والأسعار",
        description: "تعديل أسعار البيع والاسم والباركود والحد الأدنى للمخزون",
      },
      {
        id: "can_delete_product",
        label: "حذف الأصناف من المخزون",
        description: "حذف الأصناف غير المرتبطة بعمليات بيع سابقة من النظام نهائياً",
        isSensitive: true,
      },
      {
        id: "can_view_costs",
        label: "عرض أسعار التكلفة والأرباح",
        description: "إظهار سعر التكلفة بالدينار والدولار وهوامش الربح الحقيقية للمنتج",
      },
      {
        id: "can_unpack_package",
        label: "تجزئة وفتح العلب (Break bulk)",
        description: "فتح علب البضاعة وتجزئتها إلى قطع وأسياخ بالباركود الفردي التلقائي",
      },
      {
        id: "stocktaking",
        label: "جرد المخزون الفعلي وتسوية الكميات",
        description: "بدء جلسات الجرد الدوري، حصر الفائض والعجز، واعتماد التسوية",
      },
    ],
  },
  {
    id: "purchases",
    category: "المشتريات والموردون والنواقص",
    icon: ShoppingBag,
    color: "text-amber-600 dark:text-amber-400 bg-amber-500/10",
    badgeColor: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200",
    borderColor: "border-amber-200 dark:border-amber-900/50",
    permissions: [
      {
        id: "purchases",
        label: "عرض شاشة فواتير المشتريات",
        description: "استعراض سجل فواتير الشراء والتوريد السابقة",
      },
      {
        id: "can_create_purchase",
        label: "تسجيل فواتير شراء وتوريد جديدة",
        description: "إدخال كميات البضاعة المشتراة بالدينار أو الدولار واعتمادها في المخزون",
      },
      {
        id: "can_return_purchase",
        label: "مرتجع مشتريات للمورد",
        description: "إرجاع بضاعة تالفة أو زائدة للمورد واسترداد قيمتها أو قيدها كرصيد",
      },
      {
        id: "requisitions",
        label: "إدارة النواقص وطلبيات الشراء",
        description: "تسجيل ومتابعة قائمة نواقص المحل وطلبيات التوريد وإرسالها للموردين",
      },
      {
        id: "suppliers",
        label: "عرض دليل وسجل الموردين",
        description: "استعراض بيانات الموردين وأرصدة الديون المستحقة",
      },
      {
        id: "can_manage_suppliers",
        label: "إضافة وتعديل وحذف الموردين",
        description: "إدارة بطاقات الموردين وبيانات الاتصال والائتمان المالي",
      },
      {
        id: "can_pay_supplier",
        label: "سداد دفعات الموردين",
        description: "تسجيل دفعات نقدية ومصرفية للموردين وخصمها من ديونهم",
      },
    ],
  },
  {
    id: "customers",
    category: "العملاء والديون والتحصيل",
    icon: Users,
    color: "text-purple-600 dark:text-purple-400 bg-purple-500/10",
    badgeColor: "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border-purple-200",
    borderColor: "border-purple-200 dark:border-purple-900/50",
    permissions: [
      {
        id: "customers",
        label: "عرض دليل وسجل العملاء",
        description: "استعراض قائمة العملاء وأرصدة حساباتهم والديون المستحقة",
      },
      {
        id: "can_create_customer",
        label: "إضافة عملاء جدد",
        description: "تسجيل بطاقة عميل جديد وتحديد سقف الائتمان المالي",
      },
      {
        id: "can_edit_customer",
        label: "تعديل بيانات وسقف ديون العملاء",
        description: "تعديل أرقام الهواتف والبيانات وسقف الدين المسموح للعميل",
      },
      {
        id: "can_delete_customer",
        label: "حذف العملاء",
        description: "حذف بطاقات العملاء غير المدينين من النظام",
      },
      {
        id: "can_collect_debt",
        label: "تسجيل وقبض دفعات الديون",
        description: "استلام دفعات سداد من العملاء وإصدار إيصالات قبض وتسوية الفواتير",
      },
      {
        id: "can_view_customer_statement",
        label: "كشف حساب العميل والديون",
        description: "استعراض وطباعة وتصدير كشف حساب العميل التفصيلي ومشاركته واتساب",
      },
    ],
  },
  {
    id: "finance",
    category: "المالية والخزائن والمصروفات",
    icon: Landmark,
    color: "text-teal-600 dark:text-teal-400 bg-teal-500/10",
    badgeColor: "bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border-teal-200",
    borderColor: "border-teal-200 dark:border-teal-900/50",
    permissions: [
      {
        id: "finance",
        label: "الدخول لقسم المالية والخزينة",
        description: "استعراض الموقف المالي العام وأرصدة الخزائن والحسابات",
      },
      {
        id: "can_view_pnl",
        label: "قائمة الدخل والأرباح (P&L)",
        description: "استعراض الأرباح التشغيلية، الإيرادات، ومجمل وصافي الربح للمحل",
        isSensitive: true,
      },
      {
        id: "can_manage_vaults",
        label: "الخزائن والتحويلات النقدية",
        description: "إدارة الخزائن والتحويل بين الخزائن والحسابات البنكية",
        isSensitive: true,
      },
      {
        id: "can_manage_budget",
        label: "الميزانية التقديرية (Budget)",
        description: "وضع الميزانيات الشهرية ومقارنتها بالصرف الفعلي ونسب الاستهلاك",
      },
      {
        id: "can_add_expense",
        label: "تسجيل المصروفات التشغيلية",
        description: "تسجيل نثريات ومصروفات المحل اليومية والإيجار والكهرباء",
      },
      {
        id: "can_add_transaction",
        label: "حركات الخزينة اليدوية",
        description: "تسجيل حركات إيداع أو سحب نقدي يدوي في الخزائن",
      },
      {
        id: "can_view_cash_flow",
        label: "كشف التدفقات النقدية الشامل",
        description: "متابعة حركة السيولة الداخلة والخارجة وصافي التدفق النقدي للفترة",
      },
    ],
  },
  {
    id: "salaries",
    category: "الرواتب والموظفون والسلفيات",
    icon: BadgeDollarSign,
    color: "text-indigo-600 dark:text-indigo-400 bg-indigo-500/10",
    badgeColor: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-200",
    borderColor: "border-indigo-200 dark:border-indigo-900/50",
    permissions: [
      {
        id: "salaries",
        label: "الدخول لصفحة الرواتب والموظفين",
        description: "استعراض مسير الرواتب وموقف الاستحقاقات والسلفيات الشهرية",
      },
      {
        id: "can_manage_employees",
        label: "إدارة ملفات الموظفين",
        description: "إضافة وتعديل موظفي المحل وتحديد رواتبهم الأساسية ووظائفهم",
      },
      {
        id: "can_disburse_advance",
        label: "صرف السلف النقدية",
        description: "صرف سلفة نقدية للموظف وخصمها الفوري من خزينة المحل المختارة",
        isSensitive: true,
      },
      {
        id: "can_add_deduction_bonus",
        label: "تسجيل الخصومات والمكافآت",
        description: "إدراج جزاءات غياب أو مكافآت تميز وربطها بمسير الشهر",
      },
      {
        id: "can_pay_salary",
        label: "صرف مسير الرواتب الشهري",
        description: "اعتماد وصرف صافي الرواتب بعد استقطاع السلف آلياً وقفلها",
        isSensitive: true,
      },
      {
        id: "can_view_employee_statement",
        label: "كشف حساب الموظف وقسائم القبض",
        description: "طباعة وتصدير كشف حساب الموظف وقسيمة الراتب وإرسالها عبر واتساب",
      },
    ],
  },
  {
    id: "register",
    category: "تسوية الكاشير وقفل الورديات",
    icon: LockKeyhole,
    color: "text-orange-600 dark:text-orange-400 bg-orange-500/10",
    badgeColor: "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300 border-orange-200",
    borderColor: "border-orange-200 dark:border-orange-900/50",
    permissions: [
      {
        id: "register",
        label: "تسوية الكاشير والورديات",
        description: "استعراض بيانات الوردية الحالية ومتابعة رصيد الدرج",
      },
      {
        id: "can_close_shift",
        label: "قفل الوردية وجرد النقدية",
        description: "عد فئات النقدية الليبية، حساب الفارق والعجز/الفائض، وإغلاق الوردية",
      },
      {
        id: "can_view_shift_history",
        label: "سجل الورديات السابقة وإرسال التقرير",
        description: "استعراض الأقفال السابقة ومشاركة تقرير الإغلاق لواتساب الإدارة",
      },
    ],
  },
  {
    id: "reports",
    category: "التقارير والتحليلات والذكاء التجاري",
    icon: BarChart3,
    color: "text-violet-600 dark:text-violet-400 bg-violet-500/10",
    badgeColor: "bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border-violet-200",
    borderColor: "border-violet-200 dark:border-violet-900/50",
    permissions: [
      {
        id: "dashboard",
        label: "لوحة التحكم والمؤشرات الحية",
        description: "عرض مؤشرات اليوم والمبيعات السريعة وإحصائيات الواجهة الرئيسية",
      },
      {
        id: "reports",
        label: "الدخول لمركز التقارير التحليلية",
        description: "استعراض شاشة التقارير العامة للمحل",
      },
      {
        id: "can_view_profit_reports",
        label: "تقارير الربحية المتقدمة",
        description: "تحليل أرباح الأصناف والفئات والعملاء الأكثر ربحية",
        isSensitive: true,
      },
      {
        id: "can_view_tax_register",
        label: "سجل الضرائب والموقف المالي",
        description: "حساب ضريبة المبيعات والمشتريات وصافي الالتزام الضريبي",
      },
      {
        id: "can_view_inventory_valuation",
        label: "تقييم المخزون ورأس المال (FIFO/AVCO)",
        description: "حساب رأس المال المحبوس بالبضاعة ومقارنة التقييم المالي",
        isSensitive: true,
      },
      {
        id: "can_view_debt_ageing",
        label: "تقارير أعمار الديون (Ageing)",
        description: "تحليل فترات تأخر ديون العملاء والموردين 30، 60، 90+ يوماً",
      },
      {
        id: "can_export_excel",
        label: "تصدير البيانات إلى Excel",
        description: "تحميل تقارير وكشوفات المنظومة بصيغة إكسل UTF-8 BOM المعتمدة",
      },
    ],
  },
  {
    id: "settings",
    category: "الإدارة والنظام والأجهزة",
    icon: Settings,
    color: "text-rose-600 dark:text-rose-400 bg-rose-500/10",
    badgeColor: "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-200",
    borderColor: "border-rose-200 dark:border-rose-900/50",
    permissions: [
      {
        id: "users",
        label: "إدارة المستخدمين والصلاحيات",
        description: "إضافة وتعديل حسابات الموظفين وتخصيص صلاحياتهم وكلمات المرور",
        isSensitive: true,
      },
      {
        id: "settings",
        label: "إعدادات الشركة وبيانات الفاتورة",
        description: "تعديل اسم المحل، العنوان، الهاتف، والشعار على الفاتورة المطبوعة",
      },
      {
        id: "can_change_dollar_rate",
        label: "تعديل سعر صرف الدولار",
        description: "تغيير سعر الصرف وتحديث أسعار منتجات المحل آلياً",
        isSensitive: true,
      },
      {
        id: "can_manage_hardware",
        label: "إدارة الطابعات والأجهزة الطرفية",
        description: "إعداد واختبار طابعة الفواتير، ميزان الباركود، وقارئ الباركود والدرج",
      },
      {
        id: "can_manage_backups",
        label: "النسخ الاحتياطي واستعادة البيانات",
        description: "أخذ نسخ احتياطية يدوية وآلية واسترجاع قاعدة البيانات",
        isSensitive: true,
      },
    ],
  },
];

export const allPermissionIds = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.id));

// ─── Role Presets (قوالب الصلاحيات الجاهزة) ──────────────────────────────────
export const ROLE_PRESETS = [
  {
    id: "cashier_basic",
    name: "كاشير مبيعات أساسي",
    icon: "🛒",
    badge: "كاشير",
    color: "border-blue-300 hover:border-blue-500 bg-blue-50/50 dark:bg-blue-950/20 text-blue-900 dark:text-blue-200",
    description: "مبيعات نقدية وآجلة، إصدار فواتير وعروض أسعار، والاطلاع على العملاء ولوحة التحكم",
    permissions: [
      "sales",
      "can_create_proforma",
      "can_view_sales_history",
      "can_open_cash_drawer",
      "customers",
      "dashboard",
    ],
  },
  {
    id: "cashier_advanced",
    name: "مسؤول كاشير متقدم",
    icon: "💼",
    badge: "كاشير متقدم",
    color: "border-emerald-300 hover:border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200",
    description: "كافة صلاحيات الكاشير + منح الخصم وتعديل الأسعار وإلغاء الفواتير وقفل الوردية وتحصيل الديون",
    permissions: [
      "sales",
      "can_give_discount",
      "can_change_price",
      "can_delete_invoice",
      "can_create_proforma",
      "can_view_sales_history",
      "can_open_cash_drawer",
      "customers",
      "can_collect_debt",
      "can_view_customer_statement",
      "register",
      "can_close_shift",
      "can_view_shift_history",
      "dashboard",
    ],
  },
  {
    id: "storekeeper",
    name: "أمين مخزن وجرد",
    icon: "📦",
    badge: "مخازن",
    color: "border-amber-300 hover:border-amber-500 bg-amber-50/50 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200",
    description: "إدارة المنتجات، جرد المخزون، فتح وتجزئة العلب، متابعة النواقص والمطلوبات",
    permissions: [
      "inventory",
      "can_create_product",
      "can_edit_product",
      "can_unpack_package",
      "stocktaking",
      "requisitions",
      "dashboard",
    ],
  },
  {
    id: "accountant",
    name: "محاسب مالي ومشتريات",
    icon: "💰",
    badge: "محاسب",
    color: "border-teal-300 hover:border-teal-500 bg-teal-50/50 dark:bg-teal-950/20 text-teal-900 dark:text-teal-200",
    description: "فواتير المشتريات، الموردين، ديون العملاء، المصروفات، الرواتب، التقارير وتصدير إكسل",
    permissions: [
      "sales",
      "can_view_sales_history",
      "inventory",
      "can_view_costs",
      "purchases",
      "can_create_purchase",
      "can_return_purchase",
      "suppliers",
      "can_manage_suppliers",
      "can_pay_supplier",
      "requisitions",
      "customers",
      "can_collect_debt",
      "can_view_customer_statement",
      "finance",
      "can_view_pnl",
      "can_manage_vaults",
      "can_manage_budget",
      "can_add_expense",
      "can_add_transaction",
      "can_view_cash_flow",
      "salaries",
      "can_manage_employees",
      "can_disburse_advance",
      "can_add_deduction_bonus",
      "can_pay_salary",
      "can_view_employee_statement",
      "register",
      "can_view_shift_history",
      "reports",
      "can_view_profit_reports",
      "can_view_tax_register",
      "can_view_inventory_valuation",
      "can_view_debt_ageing",
      "can_export_excel",
      "dashboard",
    ],
  },
  {
    id: "admin",
    name: "مدير نظام (كامل الصلاحيات)",
    icon: "👑",
    badge: "مدير كامل",
    color: "border-purple-300 hover:border-purple-500 bg-purple-50/50 dark:bg-purple-950/20 text-purple-900 dark:text-purple-200",
    description: "صلاحيات مطلقة وشاملة لكافة أقسام المنظومة بما فيها الإعدادات والنسخ الاحتياطي والمستخدمين",
    permissions: allPermissionIds,
  },
];

const defaultCashierPermissions = ROLE_PRESETS[0].permissions as string[];

const userCreateSchema = z.object({
  username: z.string().min(3, "اسم المستخدم يجب أن يكون 3 أحرف على الأقل"),
  password: z.string().min(4, "كلمة المرور يجب أن تكون 4 أحرف على الأقل"),
  role: z.string().min(1, "الصلاحية مطلوبة"),
  maxDiscountPct: z.coerce.number().min(0).max(100).optional(),
});

const userEditSchema = z.object({
  username: z.string().min(3, "اسم المستخدم مطلوب"),
  password: z.string().optional(),
  role: z.string().min(1, "الصلاحية مطلوبة"),
  maxDiscountPct: z.coerce.number().min(0).max(100).optional(),
});

// ─── Component: Permissions Checklist Component ─────────────────────────────
function PermissionsChecklist({
  selectedPermissions,
  onToggle,
  onToggleGroup,
  onSelectAll,
  onClearAll,
  onApplyPreset,
}: {
  selectedPermissions: string[];
  onToggle: (id: string) => void;
  onToggleGroup: (perms: PermissionItem[]) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
  onApplyPreset: (presetIds: string[]) => void;
}) {
  const [searchTerm, setSearchTerm] = useState("");

  const filteredGroups = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return PERMISSION_GROUPS;

    return PERMISSION_GROUPS.map((group) => {
      const matchCat = group.category.toLowerCase().includes(term);
      const filtered = group.permissions.filter(
        (p) =>
          matchCat ||
          p.label.toLowerCase().includes(term) ||
          p.description.toLowerCase().includes(term) ||
          p.id.toLowerCase().includes(term),
      );
      return { ...group, permissions: filtered };
    }).filter((g) => g.permissions.length > 0);
  }, [searchTerm]);

  const totalEnabled = selectedPermissions.length;
  const totalAvailable = allPermissionIds.length;
  const enabledPct = Math.round((totalEnabled / totalAvailable) * 100);

  const sensitiveCount = useMemo(() => {
    const sensitiveSet = new Set(
      PERMISSION_GROUPS.flatMap((g) => g.permissions.filter((p) => p.isSensitive).map((p) => p.id)),
    );
    return selectedPermissions.filter((id) => sensitiveSet.has(id)).length;
  }, [selectedPermissions]);

  return (
    <div className="space-y-4 pt-1" dir="rtl">
      {/* ── Quick Role Presets Bar ── */}
      <div className="bg-muted/40 p-3 rounded-xl border space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
          <Sparkles className="h-4 w-4 text-amber-500" />
          <span>قوالب الصلاحيات الجاهزة (تطبيق سريع بنقرة واحدة):</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {ROLE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onApplyPreset(preset.permissions as string[])}
              className={`p-2 rounded-lg border text-right transition-all hover:scale-[1.02] active:scale-95 cursor-pointer shadow-xs ${preset.color}`}
              title={preset.description}
            >
              <div className="flex items-center justify-between">
                <span className="text-base">{preset.icon}</span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-background/80">
                  {preset.badge}
                </span>
              </div>
              <span className="text-xs font-bold block mt-1 truncate">{preset.name}</span>
              <span className="text-[10px] text-muted-foreground block line-clamp-1 mt-0.5">
                {preset.description}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Progress and Statistics Bar ── */}
      <div className="bg-card border p-3.5 rounded-xl space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            <span className="font-bold text-foreground">
              الصلاحيات المفعلة:{" "}
              <span className="font-mono text-primary font-black">
                {totalEnabled} من {totalAvailable}
              </span>{" "}
              ({enabledPct}%)
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {sensitiveCount > 0 && (
              <Badge variant="outline" className="text-amber-700 bg-amber-500/10 border-amber-300 gap-1 text-[11px] font-semibold">
                <AlertTriangle className="h-3 w-3 text-amber-600" />
                {sensitiveCount} صلاحية حساسة مفعلة
              </Badge>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onSelectAll}
              className="text-xs h-7 gap-1"
            >
              <CheckCheck className="h-3.5 w-3.5 text-emerald-600" />
              تحديد الكل
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClearAll}
              className="text-xs h-7 gap-1 text-destructive hover:bg-destructive/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              إلغاء الكل
            </Button>
          </div>
        </div>

        {/* Dynamic Progress Bar */}
        <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
          <div
            className={`h-2 rounded-full transition-all duration-300 ${
              enabledPct > 80 ? "bg-purple-600" : enabledPct > 40 ? "bg-primary" : "bg-blue-500"
            }`}
            style={{ width: `${enabledPct}%` }}
          />
        </div>
      </div>

      {/* ── Search Filter ── */}
      <div className="relative">
        <Search className="h-4 w-4 absolute right-3 top-3 text-muted-foreground" />
        <Input
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="ابحث عن صلاحية محددة (مثال: خصم، حذف، دولار، رواتب، جرد، ميزانية)..."
          className="pr-9 text-xs h-9 bg-card"
        />
        {searchTerm && (
          <button
            type="button"
            onClick={() => setSearchTerm("")}
            className="absolute left-3 top-2.5 text-xs text-muted-foreground hover:text-foreground"
          >
            مسح البحث
          </button>
        )}
      </div>

      {/* ── 9 Categorized Groups Grid ── */}
      {filteredGroups.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground text-xs bg-muted/20 rounded-xl border border-dashed">
          لا توجد صلاحيات مطابقة لكلمة البحث "{searchTerm}"
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredGroups.map((group) => {
            const GroupIcon = group.icon;
            const groupItemIds = group.permissions.map((p) => p.id);
            const activeInGroup = groupItemIds.filter((id) => selectedPermissions.includes(id)).length;
            const isAllGroupSelected = groupItemIds.length > 0 && activeInGroup === groupItemIds.length;

            return (
              <div
                key={group.id}
                className={`bg-card border rounded-xl overflow-hidden shadow-xs transition-all hover:border-primary/40 ${group.borderColor}`}
              >
                {/* Category Header */}
                <div className="p-3 bg-muted/40 border-b flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className={`p-1.5 rounded-lg ${group.color}`}>
                      <GroupIcon className="h-4 w-4" />
                    </div>
                    <div>
                      <span className="font-bold text-xs text-foreground block">
                        {group.category}
                      </span>
                      <span className="text-[10px] text-muted-foreground font-mono">
                        {activeInGroup} من {group.permissions.length} مفعلة
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className={`text-[10px] font-mono font-bold ${group.badgeColor}`}>
                      {activeInGroup}/{group.permissions.length}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => onToggleGroup(group.permissions)}
                      className="text-[11px] text-primary hover:underline font-semibold bg-background/80 hover:bg-background px-2 py-0.5 rounded border border-border"
                    >
                      {isAllGroupSelected ? "إلغاء القسم" : "تحديد القسم"}
                    </button>
                  </div>
                </div>

                {/* Permission Items */}
                <div className="p-2 space-y-1.5 max-h-72 overflow-y-auto">
                  {group.permissions.map((perm) => {
                    const isChecked = selectedPermissions.includes(perm.id);

                    return (
                      <label
                        key={perm.id}
                        className={`flex items-start gap-2.5 p-2 rounded-lg border text-xs cursor-pointer transition-all ${
                          isChecked
                            ? "bg-primary/5 border-primary/40 text-foreground font-medium shadow-xs"
                            : "bg-muted/10 border-transparent hover:border-border text-muted-foreground hover:bg-muted/30"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => onToggle(perm.id)}
                          className="mt-0.5 rounded border-muted-foreground/30 text-primary focus:ring-primary h-4 w-4 shrink-0 cursor-pointer"
                        />
                        <div className="flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-bold block ${isChecked ? "text-foreground" : "text-foreground/80"}`}>
                              {perm.label}
                            </span>
                            {perm.isSensitive && (
                              <Badge
                                variant="outline"
                                className="text-[9px] px-1 py-0 bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-800 shrink-0 font-bold"
                              >
                                عملية حساسة ⚠️
                              </Badge>
                            )}
                          </div>
                          <span className="text-[10px] text-muted-foreground leading-relaxed block mt-0.5">
                            {perm.description}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Component: Read-only Permissions Inspector Modal ────────────────────────
function InspectUserPermissionsModal({
  user,
  open,
  onClose,
}: {
  user: any | null;
  open: boolean;
  onClose: () => void;
}) {
  const [filterMode, setFilterMode] = useState<"all" | "granted">("granted");
  const [searchTerm, setSearchTerm] = useState("");

  if (!user) return null;

  const isAdmin = user.role === "admin";
  const userPerms: string[] = isAdmin
    ? allPermissionIds
    : Array.isArray(user.permissions)
    ? user.permissions
    : (typeof user.permissions === "string" ? JSON.parse(user.permissions || "[]") : []);

  const totalGranted = userPerms.length;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto" dir="rtl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 border-b pb-3">
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              <span>كشف تفصيلي لصلاحيات الموظف: {user.username}</span>
            </DialogTitle>
            <Badge
              variant={isAdmin ? "default" : "secondary"}
              className={`text-xs px-2.5 py-0.5 font-bold ${
                isAdmin ? "bg-primary text-white" : "bg-muted text-foreground"
              }`}
            >
              {isAdmin ? "مدير نظام (كامل الصلاحيات)" : "موظف مبيعات / كاشير"}
            </Badge>
          </div>
        </DialogHeader>

        {/* User Stats Card */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 py-2">
          <div className="p-3 bg-muted/40 rounded-xl border">
            <span className="text-[10px] text-muted-foreground block">اسم المستخدم</span>
            <span className="font-bold text-sm text-foreground">{user.username}</span>
          </div>
          <div className="p-3 bg-muted/40 rounded-xl border">
            <span className="text-[10px] text-muted-foreground block">الصلاحيات الممنوحة</span>
            <span className="font-bold text-sm font-mono text-primary">
              {isAdmin ? "كافة الصلاحيات (55)" : `${totalGranted} من ${allPermissionIds.length}`}
            </span>
          </div>
          <div className="p-3 bg-muted/40 rounded-xl border">
            <span className="text-[10px] text-muted-foreground block">أقصى خصم مسموح</span>
            <span className="font-bold text-sm font-mono text-foreground">
              {Number(user.maxDiscountPct || 0) > 0 ? `${user.maxDiscountPct}%` : "مفتوح (أو بدون حد)"}
            </span>
          </div>
          <div className="p-3 bg-muted/40 rounded-xl border">
            <span className="text-[10px] text-muted-foreground block">حالة الحساب</span>
            <span className="font-bold text-sm text-emerald-600 flex items-center gap-1">
              <Check className="h-3.5 w-3.5" /> نشط في النظام
            </span>
          </div>
        </div>

        {/* Toolbar: Search and Filter Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-3.5 w-3.5 absolute right-2.5 top-2.5 text-muted-foreground" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="ابحث داخل صلاحيات هذا الموظف..."
              className="pr-8 text-xs h-8"
            />
          </div>

          <div className="flex items-center gap-1 bg-muted p-1 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setFilterMode("granted")}
              className={`px-3 py-1 rounded-md font-semibold transition-all ${
                filterMode === "granted"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              الممنوحة فقط ({totalGranted})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode("all")}
              className={`px-3 py-1 rounded-md font-semibold transition-all ${
                filterMode === "all"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              عرض كافة الأقسام (55)
            </button>
          </div>
        </div>

        {/* Categorized Permissions Display */}
        <div className="space-y-3 pt-2">
          {PERMISSION_GROUPS.map((group) => {
            const GroupIcon = group.icon;
            const term = searchTerm.trim().toLowerCase();

            let perms = group.permissions;
            if (filterMode === "granted") {
              perms = perms.filter((p) => userPerms.includes(p.id));
            }
            if (term) {
              perms = perms.filter(
                (p) =>
                  p.label.toLowerCase().includes(term) ||
                  p.description.toLowerCase().includes(term) ||
                  group.category.toLowerCase().includes(term),
              );
            }

            if (perms.length === 0) return null;

            return (
              <div key={group.id} className="border rounded-xl p-3 bg-card space-y-2">
                <div className="flex items-center justify-between border-b pb-2">
                  <div className="flex items-center gap-2">
                    <div className={`p-1 rounded-md ${group.color}`}>
                      <GroupIcon className="h-3.5 w-3.5" />
                    </div>
                    <span className="font-bold text-xs text-foreground">{group.category}</span>
                  </div>
                  <Badge variant="outline" className={`text-[10px] font-mono ${group.badgeColor}`}>
                    {perms.filter((p) => userPerms.includes(p.id)).length} مفعلة
                  </Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {perms.map((p) => {
                    const has = userPerms.includes(p.id);

                    return (
                      <div
                        key={p.id}
                        className={`p-2 rounded-lg border text-xs flex items-start gap-2 ${
                          has
                            ? "bg-emerald-500/5 border-emerald-300 dark:border-emerald-800"
                            : "bg-muted/10 border-transparent opacity-50"
                        }`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {has ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600 font-black" />
                          ) : (
                            <X className="h-3.5 w-3.5 text-muted-foreground" />
                          )}
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className={`font-bold block ${has ? "text-foreground" : "text-muted-foreground"}`}>
                              {p.label}
                            </span>
                            {p.isSensitive && (
                              <Badge variant="outline" className="text-[9px] px-1 py-0 bg-amber-500/10 text-amber-700 border-amber-300">
                                حساسة ⚠️
                              </Badge>
                            )}
                          </div>
                          <span className="text-[10px] text-muted-foreground block mt-0.5">{p.description}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <DialogFooter className="pt-3 border-t">
          <Button variant="outline" onClick={onClose} className="w-full sm:w-auto text-xs font-semibold">
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Main Users Page Component ──────────────────────────────────────────────
export default function UsersPage() {
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [inspectUser, setInspectUser] = useState<any | null>(null);
  const [deleteUserId, setDeleteUserId] = useState<number | null>(null);

  // Selected permissions state for Add & Edit
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(defaultCashierPermissions);

  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: users, isLoading } = useListUsers({
    query: { queryKey: getListUsersQueryKey() },
  });
  const createMutation = useCreateUser();
  const deleteMutation = useDeleteUser();

  const addForm = useForm<z.infer<typeof userCreateSchema>>({
    resolver: zodResolver(userCreateSchema),
    defaultValues: { username: "", password: "", role: "sales", maxDiscountPct: 0 },
  });

  const editForm = useForm<z.infer<typeof userEditSchema>>({
    resolver: zodResolver(userEditSchema),
    defaultValues: { username: "", password: "", role: "sales", maxDiscountPct: 0 },
  });

  const handleRoleChange = (newRole: string) => {
    if (newRole === "admin") {
      setSelectedPermissions(allPermissionIds);
    } else if (newRole === "sales") {
      setSelectedPermissions(defaultCashierPermissions);
    }
  };

  const togglePermission = (permId: string) => {
    setSelectedPermissions((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId],
    );
  };

  const toggleGroup = (perms: PermissionItem[]) => {
    const ids = perms.map((p) => p.id);
    const allSelected = ids.every((id) => selectedPermissions.includes(id));
    if (allSelected) {
      setSelectedPermissions((prev) => prev.filter((p) => !ids.includes(p)));
    } else {
      setSelectedPermissions((prev) => Array.from(new Set([...prev, ...ids])));
    }
  };

  const selectAllPermissions = () => setSelectedPermissions(allPermissionIds);
  const clearAllPermissions = () => setSelectedPermissions([]);

  const applyPreset = (presetPerms: string[]) => {
    setSelectedPermissions(presetPerms);
    toast({
      title: "تم تطبيق قالب الصلاحيات",
      description: `تم تحديد ${presetPerms.length} صلاحية بنجاح`,
    });
  };

  const onAddSubmit = (data: z.infer<typeof userCreateSchema>) => {
    createMutation.mutate(
      {
        data: {
          username: data.username,
          password: data.password,
          role: data.role,
          permissions: data.role === "admin" ? allPermissionIds : selectedPermissions,
          maxDiscountPct: data.maxDiscountPct ?? 0,
        } as any,
      },
      {
        onSuccess: () => {
          toast({ title: "تم إضافة الموظف وتعيين صلاحياته بنجاح" });
          setIsAddOpen(false);
          addForm.reset();
          setSelectedPermissions(defaultCashierPermissions);
          queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "خطأ",
            description: err?.data?.error || err?.error || "حدث خطأ أثناء إضافة المستخدم",
          });
        },
      },
    );
  };

  const openEditModal = (user: any) => {
    setEditingUser(user);
    editForm.reset({
      username: user.username,
      password: "",
      role: user.role,
      maxDiscountPct: Number(user.maxDiscountPct ?? 0),
    });
    const perms = Array.isArray(user.permissions)
      ? user.permissions
      : (typeof user.permissions === "string" ? JSON.parse(user.permissions || "[]") : []);
    setSelectedPermissions(user.role === "admin" ? allPermissionIds : perms);
  };

  const onEditSubmit = async (data: z.infer<typeof userEditSchema>) => {
    if (!editingUser) return;
    try {
      await apiFetch(`/api/users/${editingUser.id}`, {
        method: "PUT",
        body: JSON.stringify({
          username: data.username,
          password: data.password || undefined,
          role: data.role,
          permissions: data.role === "admin" ? allPermissionIds : selectedPermissions,
          maxDiscountPct: data.maxDiscountPct ?? 0,
        }),
      });

      toast({ title: "تم حفظ وتحديث خصائص وصلاحيات الموظف بنجاح" });
      setEditingUser(null);
      queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ",
        description: err?.data?.error || err?.error || "تعذر حفظ التعديلات",
      });
    }
  };

  const handleDelete = (id: number) => {
    setDeleteUserId(id);
  };

  const confirmDeleteUser = () => {
    if (!deleteUserId) return;
    deleteMutation.mutate(
      { id: deleteUserId },
      {
        onSuccess: () => {
          toast({ title: "تم حذف المستخدم بنجاح" });
          queryClient.invalidateQueries({ queryKey: getListUsersQueryKey() });
          setDeleteUserId(null);
        },
        onError: (err: any) => {
          toast({
            variant: "destructive",
            title: "تعذر الحذف",
            description: err?.data?.error || "حدث خطأ أثناء الحذف",
          });
          setDeleteUserId(null);
        },
      },
    );
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-2 border-b">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <UsersIcon className="h-6 w-6 text-primary" />
            <span>إدارة الموظفين ونظام الصلاحيات الشامل</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            إضافة وتعديل حسابات الموظفين، تحديد الصلاحيات الدقيقة لكل قسم، وضبط حدود الخصم المالي
          </p>
        </div>

        <Button
          className="gap-2 font-bold shadow-sm"
          onClick={() => {
            addForm.reset({ username: "", password: "", role: "sales", maxDiscountPct: 0 });
            setSelectedPermissions(defaultCashierPermissions);
            setIsAddOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          إضافة موظف جديد
        </Button>
      </div>

      {/* ── Users List Table ── */}
      <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="text-right w-16">#</TableHead>
              <TableHead className="text-right">الموظف / اسم الدخول</TableHead>
              <TableHead className="text-right">الدور العام</TableHead>
              <TableHead className="text-center font-mono">سقف الخصم</TableHead>
              <TableHead className="text-right">الأقسام والصلاحيات الممنوحة</TableHead>
              <TableHead className="text-left w-32">الإجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-10 text-muted-foreground">
                  جاري تحميل قائمة الموظفين...
                </TableCell>
              </TableRow>
            ) : !users?.length ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-10 text-muted-foreground">
                  لا يوجد مستخدمون مسجلون
                </TableCell>
              </TableRow>
            ) : (
              users.map((user: any) => {
                const perms: string[] = Array.isArray(user.permissions)
                  ? user.permissions
                  : [];
                const isAdmin = user.role === "admin";
                const discountPct = Number(user.maxDiscountPct || 0);

                return (
                  <TableRow key={user.id} className="hover:bg-muted/50 transition-colors">
                    <TableCell className="font-mono text-xs text-muted-foreground">#{user.id}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <div className="h-8 w-8 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-xs">
                          {user.username.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <span className="font-bold text-foreground text-sm block">{user.username}</span>
                          <span className="text-[10px] text-muted-foreground font-mono">
                            {isAdmin ? "Admin Root" : "Staff User"}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={isAdmin ? "default" : "secondary"}
                        className={`gap-1 px-2.5 py-0.5 text-xs font-bold ${
                          isAdmin ? "bg-primary text-white" : "bg-muted text-foreground"
                        }`}
                      >
                        {isAdmin ? <ShieldCheck className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />}
                        {isAdmin ? "مدير نظام" : "موظف مبيعات / كاشير"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-center">
                      {discountPct > 0 ? (
                        <Badge variant="outline" className="font-mono text-xs font-bold text-amber-700 bg-amber-50 dark:bg-amber-950/40 border-amber-300">
                          {discountPct}% كحد أقصى
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">بدون حد (مفتوح)</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {isAdmin ? (
                        <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-800 flex items-center gap-1 w-fit">
                          <Check className="h-3 w-3" /> كامل الصلاحيات لكافة الأقسام (55)
                        </span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5 max-w-lg">
                          {PERMISSION_GROUPS.map((group) => {
                            const count = group.permissions.filter((p) => perms.includes(p.id)).length;
                            if (count === 0) return null;
                            return (
                              <Badge
                                key={group.id}
                                variant="outline"
                                onClick={() => setInspectUser(user)}
                                className={`text-[10px] py-0 px-2 cursor-pointer hover:opacity-80 transition-opacity ${group.badgeColor}`}
                                title={`انقر للاستعراض: ${group.category} (${count} صلاحيات)`}
                              >
                                {group.category.split(" ")[0]} ({count})
                              </Badge>
                            );
                          })}
                          {perms.length === 0 && (
                            <span className="text-xs text-muted-foreground">لا توجد صلاحيات محددة</span>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setInspectUser(user)}
                            className="h-5 px-1.5 text-[10px] text-primary hover:text-primary hover:bg-primary/10 gap-0.5"
                          >
                            <Eye className="h-3 w-3" />
                            عرض الكل ({perms.length})
                          </Button>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-left">
                      <div className="flex items-center gap-1 justify-end">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-primary hover:bg-primary/10"
                          onClick={() => setInspectUser(user)}
                          title="استعراض كافة الصلاحيات بالتفصيل"
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                          onClick={() => openEditModal(user)}
                          title="تعديل الموظف والصلاحيات"
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                          onClick={() => handleDelete(user.id)}
                          title="حذف المستخدم"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* ── ADD USER DIALOG ── */}
      <Dialog open={isAddOpen} onOpenChange={setIsAddOpen}>
        <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 border-b pb-3">
              <Plus className="h-5 w-5 text-primary" />
              <span>إضافة موظف جديد وتخصيص صلاحياته بالتفصيل</span>
            </DialogTitle>
          </DialogHeader>

          <Form {...addForm}>
            <form onSubmit={addForm.handleSubmit(onAddSubmit)} className="space-y-4 pt-1">
              {/* Account Credentials */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-muted/20 p-3.5 rounded-xl border">
                <FormField
                  control={addForm.control}
                  name="username"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-bold">اسم المستخدم (للدخول)</FormLabel>
                      <FormControl>
                        <Input placeholder="مثال: ahmed_pos" {...field} dir="ltr" className="text-right text-xs" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={addForm.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-bold">كلمة المرور</FormLabel>
                      <FormControl>
                        <Input type="password" placeholder="••••••" {...field} dir="ltr" className="text-right text-xs" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={addForm.control}
                  name="role"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-bold">الدور العام</FormLabel>
                      <Select
                        onValueChange={(val) => {
                          field.onChange(val);
                          handleRoleChange(val);
                        }}
                        defaultValue={field.value}
                      >
                        <FormControl>
                          <SelectTrigger className="text-xs font-bold">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="sales">موظف مبيعات / كاشير</SelectItem>
                          <SelectItem value="admin">مدير نظام (كامل الصلاحيات)</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={addForm.control}
                  name="maxDiscountPct"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-bold" title="0 = بدون حد لمن يملك صلاحية الخصم">
                        سقف الخصم % (0 = مفتوح)
                      </FormLabel>
                      <FormControl>
                        <Input type="number" min={0} max={100} step="any" {...field} value={field.value ?? 0} className="text-xs font-mono font-bold" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Organized Permissions Checklist */}
              <PermissionsChecklist
                selectedPermissions={selectedPermissions}
                onToggle={togglePermission}
                onToggleGroup={toggleGroup}
                onSelectAll={selectAllPermissions}
                onClearAll={clearAllPermissions}
                onApplyPreset={applyPreset}
              />

              <div className="flex justify-end gap-2 pt-3 border-t">
                <Button type="button" variant="outline" onClick={() => setIsAddOpen(false)}>
                  إلغاء
                </Button>
                <Button type="submit" disabled={createMutation.isPending} className="font-bold">
                  حفظ وإضافة الموظف
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* ── EDIT USER DIALOG ── */}
      <Dialog open={!!editingUser} onOpenChange={(open) => !open && setEditingUser(null)}>
        <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 border-b pb-3">
              <Edit className="h-5 w-5 text-primary" />
              <span>تعديل بيانات وصلاحيات الموظف: {editingUser?.username}</span>
            </DialogTitle>
          </DialogHeader>

          <Form {...editForm}>
            <form onSubmit={editForm.handleSubmit(onEditSubmit)} className="space-y-4 pt-1">
              {/* Account Credentials */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-muted/20 p-3.5 rounded-xl border">
                <FormField
                  control={editForm.control}
                  name="username"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-bold">اسم المستخدم</FormLabel>
                      <FormControl>
                        <Input {...field} dir="ltr" className="text-right text-xs" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={editForm.control}
                  name="password"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-bold">كلمة مرور جديدة (اتركه فارغاً للإبقاء)</FormLabel>
                      <FormControl>
                        <Input type="password" placeholder="••••••" {...field} dir="ltr" className="text-right text-xs" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={editForm.control}
                  name="role"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-bold">الدور العام</FormLabel>
                      <Select
                        onValueChange={(val) => {
                          field.onChange(val);
                          handleRoleChange(val);
                        }}
                        defaultValue={field.value}
                      >
                        <FormControl>
                          <SelectTrigger className="text-xs font-bold">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="sales">موظف مبيعات / كاشير</SelectItem>
                          <SelectItem value="admin">مدير نظام (كامل الصلاحيات)</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={editForm.control}
                  name="maxDiscountPct"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-xs font-bold" title="0 = بدون حد لمن يملك صلاحية الخصم">
                        سقف الخصم % (0 = مفتوح)
                      </FormLabel>
                      <FormControl>
                        <Input type="number" min={0} max={100} step="any" {...field} value={field.value ?? 0} className="text-xs font-mono font-bold" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Organized Permissions Checklist */}
              <PermissionsChecklist
                selectedPermissions={selectedPermissions}
                onToggle={togglePermission}
                onToggleGroup={toggleGroup}
                onSelectAll={selectAllPermissions}
                onClearAll={clearAllPermissions}
                onApplyPreset={applyPreset}
              />

              <div className="flex justify-end gap-2 pt-3 border-t">
                <Button type="button" variant="outline" onClick={() => setEditingUser(null)}>
                  إلغاء
                </Button>
                <Button type="submit" className="font-bold">
                  حفظ التعديلات والصلاحيات
                </Button>
              </div>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      {/* ── INSPECT USER PERMISSIONS MODAL ── */}
      <InspectUserPermissionsModal
        user={inspectUser}
        open={!!inspectUser}
        onClose={() => setInspectUser(null)}
      />

      <ConfirmDialog
        open={deleteUserId !== null}
        onOpenChange={(open) => !open && setDeleteUserId(null)}
        title="تأكيد حذف المستخدم"
        description="هل أنت متأكد من حذف هذا المستخدم؟ لا يمكن التراجع عن هذه العملية."
        confirmText="حذف المستخدم"
        variant="destructive"
        onConfirm={confirmDeleteUser}
      />
    </div>
  );
}
