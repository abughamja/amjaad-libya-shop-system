import { asc } from "drizzle-orm";
import { db, unitsTable } from "@workspace/db";

/** A usable unit name without stray spaces, or null */
export function cleanUnitName(value: unknown): string | null {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return name && name.length <= 30 ? name : null;
}

export const sameUnitName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const KILOGRAM_NAMES = new Set([
  "كيلو", "كيلوجرام", "كيلوغرام", "كيلوقرام", "كغ", "كغم", "كجم", "كج", "kg", "kilo", "kilogram",
]);

/** The unit a connected scale reads, whatever the shop calls it */
export const isKilogramName = (name: string) => KILOGRAM_NAMES.has(name.toLowerCase().replace(/[\s.]/g, ""));

/** What a new unit starts with; the shop can switch it in the units list */
export const startsFractional = (name: string) => name === "متر" || isKilogramName(name);

/** Names of the units that may be sold and returned in parts (rule 13) */
export async function fractionalUnits(): Promise<Set<string>> {
  const units = await db.select().from(unitsTable);
  return new Set(units.filter((u) => u.allowsFractions).map((u) => u.name));
}

/**
 * A product's unit as the shop's list spells it. Nothing given means the first unit of the list, and a
 * name the list lacks is added, so every unit in use can be managed. Null when it is not a usable name.
 */
export async function resolveUnit(value: unknown): Promise<string | null> {
  const units = await db.select().from(unitsTable).orderBy(asc(unitsTable.id));
  if (value === undefined || value === null || value === "") return units[0]?.name ?? "قطعة";
  const name = cleanUnitName(value);
  if (!name) return null;
  const known = units.find((u) => sameUnitName(u.name, name));
  if (known) return known.name;
  await db.insert(unitsTable).values({ name, allowsFractions: startsFractional(name) }).onConflictDoNothing();
  return name;
}
