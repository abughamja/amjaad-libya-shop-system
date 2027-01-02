/**
 * Dates for tables. The Arabic format puts invisible direction marks between the numbers, and in a cell that runs
 * left to right they scramble the date (31/12/2026 showed as 312026/12/). This one reads the same everywhere.
 */
export const shopDate = (value: string | number | Date) => new Date(value).toLocaleDateString("en-GB");

export const shopDateTime = (value: string | number | Date) =>
  new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");
