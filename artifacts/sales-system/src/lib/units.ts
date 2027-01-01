import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/warehouses";

export interface Unit {
  id: number;
  name: string;
  /** May be sold in parts, like 2.5 metres */
  allowsFractions: boolean;
  /** The unit a connected scale reads */
  isKilogram: boolean;
  productCount: number;
}

export const UNITS_KEY = ["units"];

/** Stands in until the shop's own list has arrived */
const BEFORE_LOADING: Unit[] = ["قطعة", "متر", "كيلو جرام"].map((name, i) => ({
  id: -1 - i,
  name,
  allowsFractions: i > 0,
  isKilogram: i === 2,
  productCount: 0,
}));

/** The shop's units of measure and what may be done with each. The server applies the same list to every sale. */
export function useUnits() {
  const { data } = useQuery({ queryKey: UNITS_KEY, queryFn: () => apiFetch<Unit[]>("/api/units") });
  const units = data?.length ? data : BEFORE_LOADING;
  const find = (name: string | undefined) => units.find((u) => u.name === name?.trim());
  return {
    units,
    ready: !!data,
    /** A new product starts with the first unit of the list */
    defaultUnit: units[0].name,
    allowsFractions: (name: string | undefined) => !!find(name)?.allowsFractions,
    isKilogram: (name: string | undefined) => !!find(name)?.isKilogram,
    /** Short form beside a quantity, where there is no room for the name */
    shortUnit: (name: string | undefined) => (find(name)?.isKilogram ? "كغ" : name === "متر" ? "م" : ""),
  };
}

/** Names to choose from. A unit that is already chosen stays visible when the list lacks it. */
export function unitChoices(units: Unit[], chosen: string): string[] {
  const names = units.map((u) => u.name);
  return chosen && !names.includes(chosen) ? [...names, chosen] : names;
}
