import { useState } from "react";
import { Calculator, Check, ChevronDown, Crown, Package, ShieldCheck, ShoppingCart, SlidersHorizontal, X } from "lucide-react";
import { NumericInput } from "@/components/numeric-input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  JOBS,
  SECTIONS,
  SWITCHES,
  matchJob,
  sectionLevel,
  setSectionLevel,
  setSwitch,
  switchForcedBy,
  switchOn,
  type Level,
} from "@/lib/permissions";

const JOB_ICONS: Record<string, React.ElementType> = {
  cashier: ShoppingCart,
  senior_cashier: ShieldCheck,
  storekeeper: Package,
  accountant: Calculator,
  manager: Crown,
};

export interface Access {
  role: string;
  permissions: string[];
  maxDiscountPct: number;
}

/** Choose a job; customise per section only when no job fits. */
export function AccessEditor({
  value,
  onChange,
  canGrantManager,
}: {
  value: Access;
  onChange: (next: Access) => void;
  canGrantManager: boolean;
}) {
  const job = matchJob(value.role, value.permissions);
  const isManager = value.role === "admin";
  const [customOpen, setCustomOpen] = useState(!job);
  const setPermissions = (permissions: string[]) => onChange({ ...value, permissions });

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="text-sm font-bold mb-2">ما وظيفة هذا الموظف؟</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {JOBS.map((j) => {
            const Icon = JOB_ICONS[j.id];
            const selected = job?.id === j.id;
            return (
              <button
                key={j.id}
                type="button"
                aria-pressed={selected}
                disabled={j.role === "admin" && !canGrantManager}
                onClick={() => onChange({ ...value, role: j.role, permissions: j.permissions })}
                className={cn(
                  "flex flex-col rounded-xl border p-3.5 text-right transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 disabled:cursor-not-allowed",
                  selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card hover:bg-muted/50",
                )}
              >
                <span className="flex items-center gap-2 font-bold text-base">
                  <Icon className={cn("h-5 w-5 shrink-0", selected ? "text-primary" : "text-muted-foreground")} />
                  {j.name}
                  {selected && <Check className="h-4 w-4 text-primary mr-auto" />}
                </span>
                <span className="mt-2 flex gap-1.5 text-xs leading-5 text-foreground">
                  <Check className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  {j.can}
                </span>
                {j.cannot && (
                  <span className="mt-1 flex gap-1.5 text-xs leading-5 text-muted-foreground">
                    <X className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    {j.cannot}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </fieldset>

      {!isManager && (
        <div className="rounded-xl border">
          <button
            type="button"
            aria-expanded={customOpen}
            onClick={() => setCustomOpen((o) => !o)}
            className="flex w-full items-center gap-2 px-4 py-3 text-sm font-bold cursor-pointer rounded-xl hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <SlidersHorizontal className="h-4 w-4 text-muted-foreground" />
            تخصيص الصلاحيات
            <span className="text-xs font-normal text-muted-foreground">
              {job ? `كما في وظيفة «${job.name}»` : "إعداد خاص بهذا الموظف"}
            </span>
            <ChevronDown className={cn("h-4 w-4 mr-auto text-muted-foreground transition-transform", customOpen && "rotate-180")} />
          </button>

          {customOpen && (
            <div className="border-t">
              <div className="divide-y">
                {SECTIONS.map((section) => {
                  const level = sectionLevel(section, value.permissions);
                  const options: { level: Level; label: string }[] = [
                    { level: "none", label: "لا شيء" },
                    ...(section.view ? [{ level: "view" as Level, label: section.view.label ?? "عرض فقط" }] : []),
                    { level: "full", label: "كامل" },
                  ];
                  const hint = {
                    none: "لا تظهر له هذه الشاشات",
                    view: section.view?.hint,
                    full: section.full.hint,
                    partial: "صلاحيات جزئية من إعداد سابق، تبقى كما هي حتى تختار",
                  }[level];
                  return (
                    <div key={section.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                      <div className="min-w-0 flex-1 basis-60">
                        <div className="text-sm font-bold">{section.label}</div>
                        <div className="text-xs leading-5 text-muted-foreground">{hint}</div>
                      </div>
                      <div role="group" aria-label={section.label} className="flex rounded-lg border bg-muted/40 p-0.5">
                        {options.map((o) => (
                          <button
                            key={o.level}
                            type="button"
                            aria-pressed={level === o.level}
                            onClick={() => setPermissions(setSectionLevel(section, o.level, value.permissions))}
                            className={cn(
                              "min-w-24 rounded-md px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              level === o.level
                                ? "bg-primary text-primary-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="border-t bg-muted/30 rounded-b-xl px-4 py-3 space-y-3">
                <div className="text-sm font-bold">صلاحيات حساسة</div>
                {SWITCHES.map((s) => {
                  const forced = switchForcedBy(s.id, value.permissions);
                  const on = switchOn(s.id, value.permissions);
                  return (
                    <div key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <Switch
                        id={`access-${s.id}`}
                        dir="ltr"
                        checked={on}
                        disabled={!!forced}
                        onCheckedChange={(v) => setPermissions(setSwitch(s.id, v, value.permissions))}
                      />
                      <label htmlFor={`access-${s.id}`} className="min-w-0 flex-1 basis-52 cursor-pointer">
                        <span className="block text-sm font-bold">{s.label}</span>
                        <span className="block text-xs leading-5 text-muted-foreground">{forced ?? s.hint}</span>
                      </label>
                      {s.id === "discount" && on && (
                        <label className="flex items-center gap-2 text-xs font-bold">
                          أقصى خصم %
                          <NumericInput
                            min={0}
                            value={value.maxDiscountPct}
                            onChange={(maxDiscountPct) => onChange({ ...value, maxDiscountPct })}
                            className="h-9 w-20 text-center tabular-nums"
                          />
                          <span className="font-normal text-muted-foreground">0 = بدون حد</span>
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
