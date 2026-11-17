// SQL fragments for the shop's local calendar. Timestamps are stored as UTC ISO text
// (older rows may be unix epoch numbers); reports group by the local day and hour.

/** Local datetime of a timestamp column. `col` must be a trusted column name. */
export const localTs = (col: string) =>
  `(CASE WHEN typeof(${col}) = 'integer' THEN datetime(CASE WHEN ${col} > 100000000000 THEN ${col} / 1000 ELSE ${col} END, 'unixepoch', 'localtime') ELSE datetime(${col}, 'localtime') END)`;

/** Local calendar date (YYYY-MM-DD) of a timestamp column. */
export const localDate = (col: string) => `date(${localTs(col)})`;

/** Local hour of day (0-23) of a timestamp column. */
export const localHour = (col: string) => `CAST(strftime('%H', ${localTs(col)}) AS INTEGER)`;

/** Today's local date as YYYY-MM-DD. */
export const today = () => new Date().toLocaleDateString("en-CA");

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validated YYYY-MM-DD from a query value, or the fallback. */
export function dateParam(value: unknown, fallback: string): string {
  return typeof value === "string" && DATE_RE.test(value) ? value : fallback;
}

export const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toLocaleDateString("en-CA");
