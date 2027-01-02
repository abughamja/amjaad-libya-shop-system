import { useState, type ReactNode } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";
import * as z from "zod";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/numeric-input";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UnitsDialog } from "@/components/units-editor";
import { useUnits } from "@/lib/units";

export const productSchema = z.object({
  name: z.string().min(1, "اسم المنتج مطلوب"),
  category: z.string().min(1, "التصنيف مطلوب"),
  unit: z.string().min(1, "وحدة القياس مطلوبة"),
  barcode: z.string().optional(),
  warehouseId: z.coerce.number<number>().optional(),
  costLyd: z.coerce.number<number>().min(0).optional(),
  costUsd: z.coerce.number<number>().min(0).optional(),
  sellPriceLyd: z.coerce.number<number>().min(0, "سعر البيع مطلوب"),
  sellPriceUsd: z.coerce.number<number>().min(0).optional(),
  minSellPriceLyd: z.coerce.number<number>().min(0).optional(),
  minSellPriceUsd: z.coerce.number<number>().min(0).optional(),
  stock: z.coerce.number<number>().min(0, "الكمية مطلوبة"),
  minStock: z.coerce.number<number>().min(0).optional(),
});

export type ProductFormValues = z.infer<typeof productSchema>;

/** The last line of the units list opens the window that changes the list */
const EDIT_UNITS = "__edit_units__";

interface ProductFormFieldsProps {
  form: UseFormReturn<ProductFormValues>;
  categories?: { id: number; name: string }[];
  usdRate: number;
  canSeeCosts: boolean;
  barcodePlaceholder?: string;
  /** Shown between the quantities and the prices: the stock's warehouse(s) */
  children?: ReactNode;
}

/** The add and edit windows share these fields. They must fit the app's 1200x800 window without scrolling. */
export function ProductFormFields({ form, categories, usdRate, canSeeCosts, barcodePlaceholder, children }: ProductFormFieldsProps) {
  const { units } = useUnits();
  const [unitsOpen, setUnitsOpen] = useState(false);
  const chosenUnit = useWatch({ control: form.control, name: "unit" });

  const textField = (name: "name" | "barcode", label: string, props?: { dir: "ltr"; placeholder?: string }) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className="space-y-1">
          <FormLabel className="text-xs">{label}</FormLabel>
          <FormControl>
            <Input {...field} {...props} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  const selectField = (name: "category" | "unit", label: string, options: string[]) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className="space-y-1 min-w-0">
          <FormLabel className="text-xs">{label}</FormLabel>
          <Select
            value={field.value}
            onValueChange={(value) => {
              if (value === EDIT_UNITS) setUnitsOpen(true);
              // "" is never chosen: the hidden native select reports it when a new unit's option comes a moment late
              else if (value) field.onChange(value);
            }}
          >
            <FormControl>
              <SelectTrigger>
                <SelectValue placeholder="اختر" />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {/* A value that is no longer in the list (a deleted category) stays visible instead of a blank field */}
              {(field.value && !options.includes(field.value) ? [...options, field.value] : options).map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
              {name === "unit" && (
                <>
                  <SelectSeparator />
                  <SelectItem value={EDIT_UNITS} className="font-medium text-primary">
                    إضافة أو تعديل الوحدات…
                  </SelectItem>
                </>
              )}
            </SelectContent>
          </Select>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  const quantityField = (name: "stock" | "minStock", label: string) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className="space-y-1">
          <FormLabel className="text-xs">{label}</FormLabel>
          <FormControl>
            <NumericInput min={0} value={field.value} onChange={field.onChange} placeholder="0" />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  // Dinars have two decimals. The dollar price of a dinar price needs more: 0.25 LYD is $0.0357, and as $0.04 it
  // would come back as 0.28 LYD at the next dollar change.
  const lydDecimals = (n: number) => Math.round(n * 100) / 100;
  const usdDecimals = (n: number) => Math.round(n * 1e4) / 1e4;

  /** One price in both currencies: typing in either box fills in the other at today's rate */
  const priceRow = (
    label: string,
    lydName: "sellPriceLyd" | "costLyd" | "minSellPriceLyd",
    usdName: "sellPriceUsd" | "costUsd" | "minSellPriceUsd",
  ) => {
    const cell = (name: typeof lydName | typeof usdName, other: typeof lydName | typeof usdName, currency: string, convert: (n: number) => number) => (
      <FormField
        control={form.control}
        name={name}
        render={({ field }) => (
          <FormItem className="space-y-1">
            <FormControl>
              <NumericInput
                min={0}
                placeholder="0.00"
                aria-label={`${label} (${currency})`}
                value={field.value}
                onChange={(value) => {
                  field.onChange(value);
                  if (usdRate > 0) form.setValue(other, convert(value));
                }}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    );
    return (
      <>
        <span className="pt-2 text-xs font-bold">{label}</span>
        {cell(lydName, usdName, "دينار", (lyd) => usdDecimals(lyd / usdRate))}
        {cell(usdName, lydName, "دولار", (usd) => lydDecimals(usd * usdRate))}
      </>
    );
  };

  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-[1.3fr_1fr] gap-3">
        {textField("name", "اسم المنتج")}
        {textField("barcode", "الباركود", { dir: "ltr", placeholder: barcodePlaceholder })}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {selectField("category", "التصنيف", categories?.length ? categories.map((c) => c.name) : ["عام"])}
        {selectField("unit", "وحدة القياس", units.map((u) => u.name))}
        {quantityField("stock", "الكمية الحالية")}
        {quantityField("minStock", "تنبيه عند")}
      </div>

      {children}

      <div className="grid grid-cols-[auto_1fr_1fr] gap-x-3 gap-y-2 rounded-lg border border-amber-200 dark:border-amber-900/40 bg-amber-500/5 p-3">
        <span className="text-[11px] text-muted-foreground tabular-nums">1$ = {usdRate} د.ل</span>
        <span className="text-xs font-bold text-amber-900 dark:text-amber-300">دينار (د.ل)</span>
        <span className="text-xs font-bold text-amber-900 dark:text-amber-300">دولار ($)</span>
        {priceRow("سعر البيع", "sellPriceLyd", "sellPriceUsd")}
        {canSeeCosts && priceRow("التكلفة", "costLyd", "costUsd")}
        {priceRow("أقل سعر بيع", "minSellPriceLyd", "minSellPriceUsd")}
      </div>

      <UnitsDialog
        open={unitsOpen}
        onOpenChange={setUnitsOpen}
        selected={chosenUnit}
        onSelect={(unit) => form.setValue("unit", unit, { shouldValidate: true })}
      />
    </>
  );
}
