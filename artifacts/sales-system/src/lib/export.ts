/**
 * Export tabular data to CSV with UTF-8 BOM so Microsoft Excel
 * on Windows opens it with correct Arabic text rendering.
 */
export function exportToExcel(
  filename: string,
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][],
): void;
export function exportToExcel(
  rows: Record<string, any>[],
  filename: string,
): void;
export function exportToExcel(
  arg1: string | Record<string, any>[],
  arg2?: string[] | string,
  arg3?: (string | number | boolean | null | undefined)[][],
): void {
  let filename: string;
  let headers: string[];
  let rows: (string | number | boolean | null | undefined)[][];

  if (Array.isArray(arg1)) {
    // Called as: exportToExcel(rowsOfObjects, filename)
    filename = (arg2 as string) || "export";
    const objectList = arg1;
    if (objectList.length === 0) {
      headers = [];
      rows = [];
    } else {
      headers = Object.keys(objectList[0]);
      rows = objectList.map((obj) => headers.map((h) => obj[h]));
    }
  } else {
    // Called as: exportToExcel(filename, headers, rows)
    filename = arg1;
    headers = (arg2 as string[]) || [];
    rows = arg3 || [];
  }

  const escapeCell = (val: string | number | boolean | null | undefined) => {
    const s = String(val ?? "").replace(/"/g, '""');
    return `"${s}"`;
  };

  const csvContent =
    "\uFEFF" +
    [
      headers.map(escapeCell).join(","),
      ...rows.map((row) => row.map(escapeCell).join(",")),
    ].join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute(
    "download",
    `${filename}-${new Date().toISOString().slice(0, 10)}.csv`,
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
