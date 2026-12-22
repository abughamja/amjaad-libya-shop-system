// How the users screen turns a few plain choices (a job, a level per section, four switches) into
// the permission ids the server checks. `<section>_view` ids open a section read-only: the server
// accepts them for GET requests only (see canView in middlewares/auth.ts).

export type Level = "none" | "view" | "full";

export interface Section {
  id: string;
  label: string;
  view?: { ids: string[]; label?: string; hint: string };
  full: { ids: string[]; hint: string };
  /** Narrow grants from the old checkbox screen; replaced as soon as a level is chosen. */
  legacy: string[];
}

export const SECTIONS: Section[] = [
  {
    id: "sales",
    label: "البيع",
    full: { ids: ["sales"], hint: "يبيع، ويصدر الفواتير وعروض الأسعار، ويسجل المرتجعات، ويفتح ورديته ويغلقها" },
    legacy: ["can_create_proforma"],
  },
  {
    id: "inventory",
    label: "المخزون والجرد والنواقص",
    view: { ids: ["inventory_view", "requisitions_view"], hint: "يرى الأصناف والكميات وأسعار البيع والمخازن" },
    full: { ids: ["inventory", "requisitions"], hint: "يضيف الأصناف ويعدلها ويحذفها، ويجرد، وينقل بين المخازن، ويسجل النواقص" },
    legacy: ["stocktaking", "can_create_product", "can_edit_product", "can_delete_product", "can_unpack_package"],
  },
  {
    id: "purchases",
    label: "المشتريات والموردون",
    view: { ids: ["purchases_view", "suppliers_view"], hint: "يرى فواتير الشراء وحسابات الموردين" },
    full: { ids: ["purchases", "suppliers"], hint: "يسجل فواتير الشراء والمرتجعات، ويدفع للموردين" },
    legacy: ["can_create_purchase", "can_return_purchase", "can_manage_suppliers", "can_pay_supplier"],
  },
  {
    id: "customers",
    label: "العملاء والديون",
    view: { ids: ["customers_view"], hint: "يرى العملاء وديونهم وكشوف حساباتهم" },
    full: { ids: ["customers"], hint: "يضيف العملاء، ويحدد سقف الدين، ويقبض الدفعات" },
    legacy: ["can_create_customer", "can_edit_customer", "can_delete_customer", "can_collect_debt"],
  },
  {
    id: "finance",
    label: "المالية والخزائن",
    view: { ids: ["finance_view"], hint: "يرى الخزائن والمصروفات والميزانية" },
    full: { ids: ["finance"], hint: "يسجل المصروفات وحركات الخزينة، ويحول بين الخزائن" },
    legacy: ["can_manage_vaults", "can_manage_budget", "can_add_expense", "can_add_transaction", "can_view_cash_flow"],
  },
  {
    id: "salaries",
    label: "الرواتب والسلف",
    view: { ids: ["salaries_view"], hint: "يرى الموظفين ورواتبهم وسلفهم" },
    full: { ids: ["salaries"], hint: "يضيف الموظفين، ويصرف السلف والرواتب" },
    legacy: ["can_manage_employees", "can_disburse_advance", "can_add_deduction_bonus", "can_pay_salary", "can_view_employee_statement"],
  },
  {
    id: "register",
    label: "قفل الكاشير",
    view: { ids: ["register_view"], hint: "يرى حساب اليوم والأقفال السابقة" },
    full: { ids: ["register"], hint: "يعد النقدية ويقفل الكاشير" },
    legacy: ["can_close_shift", "can_view_shift_history"],
  },
  {
    id: "reports",
    label: "التقارير",
    view: { ids: ["dashboard"], label: "ملخص اليوم", hint: "يرى لوحة اليوم فقط" },
    full: { ids: ["dashboard", "reports"], hint: "يرى كل التقارير وسجل المراجعة" },
    legacy: [],
  },
  {
    id: "settings",
    label: "الإعدادات وحسابات الموظفين",
    full: { ids: ["settings", "users"], hint: "يغير إعدادات المحل والطابعات وسعر الدولار، ويدير حسابات الموظفين" },
    legacy: ["can_manage_backups"],
  },
];

export type SwitchId = "costs" | "discount" | "cancel" | "rate";

export const SWITCHES: { id: SwitchId; label: string; hint: string }[] = [
  { id: "costs", label: "يرى التكلفة والأرباح", hint: "بدونها تختفي أسعار الشراء والأرباح من كل الشاشات والتقارير" },
  { id: "discount", label: "يمنح خصماً أو يخفض السعر", hint: "على الصنف أو على الفاتورة كاملة" },
  { id: "cancel", label: "يلغي الفواتير", hint: "حذف فاتورة بيع نهائياً وإرجاع بضاعتها للمخزون" },
  { id: "rate", label: "يغير سعر الدولار", hint: "يعيد تسعير كل الأصناف المسعرة بالدولار" },
];

/** Current level of a section, or "partial" for a mix left over from the old checkbox screen. */
export function sectionLevel(section: Section, perms: string[]): Level | "partial" {
  if (section.full.ids.every((id) => perms.includes(id))) return "full";
  const viewIds = section.view?.ids ?? [];
  const held = [...new Set([...section.full.ids, ...viewIds, ...section.legacy])].filter((id) => perms.includes(id));
  if (held.length === 0) return "none";
  return held.length === viewIds.length && held.every((id) => viewIds.includes(id)) ? "view" : "partial";
}

export function setSectionLevel(section: Section, level: Level, perms: string[]): string[] {
  const own = new Set([...section.full.ids, ...(section.view?.ids ?? []), ...section.legacy]);
  const ids = level === "none" ? [] : level === "view" ? (section.view?.ids ?? []) : section.full.ids;
  return [...perms.filter((p) => !own.has(p)), ...ids];
}

/** Set when a section already includes the switch, so turning it off would change nothing. */
export function switchForcedBy(id: SwitchId, perms: string[]): string | null {
  if (id === "costs" && (perms.includes("purchases") || perms.includes("purchases_view"))) {
    return "مشمولة: من يفتح المشتريات يرى أسعار الشراء";
  }
  if (id === "rate" && perms.includes("settings")) return "مشمولة مع الإعدادات";
  return null;
}

export function switchOn(id: SwitchId, perms: string[]): boolean {
  if (switchForcedBy(id, perms)) return true;
  if (id === "costs") return perms.includes("can_view_costs");
  if (id === "cancel") return perms.includes("can_delete_invoice");
  // can_change_price is the old checkbox that allowed both discounts and changing the dollar rate
  return perms.includes("can_change_price") || perms.includes(id === "discount" ? "can_give_discount" : "can_change_dollar_rate");
}

const SWITCH_PERMISSION: Record<SwitchId, string> = {
  costs: "can_view_costs",
  discount: "can_give_discount",
  cancel: "can_delete_invoice",
  rate: "can_change_dollar_rate",
};

export function setSwitch(id: SwitchId, on: boolean, perms: string[]): string[] {
  let next = perms;
  if ((id === "discount" || id === "rate") && next.includes("can_change_price")) {
    // Split the old combined permission so each switch can be turned off on its own
    next = [...next.filter((p) => p !== "can_change_price"), SWITCH_PERMISSION.discount, SWITCH_PERMISSION.rate];
  }
  next = [...new Set(next)].filter((p) => p !== SWITCH_PERMISSION[id]);
  return on ? [...next, SWITCH_PERMISSION[id]] : next;
}

export interface Job {
  id: string;
  name: string;
  can: string;
  cannot?: string;
  role: "sales" | "admin";
  permissions: string[];
}

function build(levels: Record<string, Level>, switches: SwitchId[] = []): string[] {
  let perms: string[] = [];
  for (const s of SECTIONS) perms = setSectionLevel(s, levels[s.id] ?? "none", perms);
  for (const id of switches) perms = setSwitch(id, true, perms);
  return perms;
}

export const JOBS: Job[] = [
  {
    id: "cashier",
    name: "كاشير",
    can: "يبيع ويسجل المرتجعات، ويرى العملاء وملخص اليوم",
    cannot: "لا يخصم، ولا يلغي فاتورة، ولا يرى التكلفة",
    role: "sales",
    permissions: build({ sales: "full", customers: "view", reports: "view" }),
  },
  {
    id: "senior_cashier",
    name: "كاشير مسؤول",
    can: "يبيع ويخصم ويلغي الفواتير، ويقبض الديون، ويقفل الكاشير",
    cannot: "لا يعدل المخزون، ولا يرى التكلفة",
    role: "sales",
    permissions: build({ sales: "full", customers: "full", register: "full", reports: "view" }, ["discount", "cancel"]),
  },
  {
    id: "storekeeper",
    name: "أمين مخزن",
    can: "يدير الأصناف والجرد والنقل بين المخازن والنواقص",
    cannot: "لا يبيع، ولا يرى التكلفة",
    role: "sales",
    permissions: build({ inventory: "full", reports: "view" }),
  },
  {
    id: "accountant",
    name: "محاسب",
    can: "المشتريات والعملاء والمالية والرواتب والتقارير، ويرى الأرباح",
    cannot: "لا يعدل المخزون، ولا يغير الإعدادات",
    role: "sales",
    permissions: build(
      {
        sales: "full",
        inventory: "view",
        purchases: "full",
        customers: "full",
        finance: "full",
        salaries: "full",
        register: "view",
        reports: "full",
      },
      ["costs"],
    ),
  },
  {
    id: "manager",
    name: "مدير",
    can: "كل شيء، ومنه الإعدادات وحسابات الموظفين",
    role: "admin",
    permissions: build(
      Object.fromEntries(SECTIONS.map((s) => [s.id, "full" as Level])),
      ["costs", "discount", "cancel", "rate"],
    ),
  },
];

/** The job whose choices are exactly these, or undefined when the account was customised. */
export function matchJob(role: string, perms: string[]): Job | undefined {
  if (role === "admin") return JOBS.find((j) => j.role === "admin");
  return JOBS.find(
    (j) =>
      j.role !== "admin" &&
      SECTIONS.every((s) => sectionLevel(s, perms) === sectionLevel(s, j.permissions)) &&
      SWITCHES.every((s) => switchOn(s.id, perms) === switchOn(s.id, j.permissions)),
  );
}
