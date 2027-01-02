import { bluetoothPrinter } from "@/lib/bluetooth-printer";
import { getDesktopIpc } from "@/lib/desktop";
import { apiFetch } from "@/lib/warehouses";

/** One entry of the printer list made by desktop-app/main.js and routes/hardware.ts */
export interface PrinterInfo {
  name: string;
  /** Friendlier name when `name` alone says little: a Bluetooth device, or "Generic / Text Only" on its port */
  label?: string;
  port?: string;
  connected?: boolean;
  isVirtual?: boolean;
  isBluetooth?: boolean;
  isBarcodeCandidate?: boolean;
  isReceiptCandidate?: boolean;
}

/** "BT:<device>" prints straight to a paired Bluetooth device, without a Windows printer (raw-printer.ps1). */
export const isBluetoothPrinter = (name: string) => name.startsWith("BT:") || name === NEARBY_PRINTER;

/** A Bluetooth printer that Windows does not know: the window itself looks for it nearby and connects to it. */
export const NEARBY_PRINTER = "BLE:";

export const printerLabel = (name: string, printers: PrinterInfo[] = []) =>
  name === NEARBY_PRINTER ? "طابعة بلوتوث قريبة" : printers.find((p) => p.name === name)?.label ?? (isBluetoothPrinter(name) ? `${name.slice(3)} (بلوتوث)` : name);

/** The printer that is most likely the label printer. Never OneNote, a PDF or a receipt printer. */
export const pickLabelPrinter = (printers: PrinterInfo[]) => {
  const real = printers.filter((p) => !p.isVirtual);
  return (
    real.find((p) => /pt-?260/i.test(`${p.name} ${p.label ?? ""}`)) ||
    real.find((p) => p.isBarcodeCandidate && !p.isReceiptCandidate && p.connected) ||
    real.find((p) => p.isBarcodeCandidate && !p.isReceiptCandidate)
  );
};

/** With the CPCL switch on: the saved printer while this PC has it, else its label printer, else the one nearby. */
export const directPrinter = (saved: string, printers: PrinterInfo[]) => {
  if (!printers.length || isBluetoothPrinter(saved) || printers.some((p) => p.name === saved)) return saved;
  return pickLabelPrinter(printers)?.name ?? NEARBY_PRINTER;
};

/** The printers of this PC: from the desktop app, or from the server when the shop works in a browser. */
export async function listPrinters(): Promise<PrinterInfo[]> {
  const res = await getDesktopIpc()?.invoke("get-printers").catch(() => null);
  if (res?.success && res.printers?.length) return res.printers;
  return apiFetch<{ printers?: PrinterInfo[] }>("/api/hardware/printers").then((r) => r?.printers ?? [], () => []);
}

/** How fast the paper moves, chosen in the label window: CPCL speeds from 0 to 5. */
export const labelSpeed = () => (localStorage.getItem("barcode_speed") === "slow" ? 2 : 4);

const PROBLEMS: Record<string, string> = {
  BT_NOT_PAIRED: "الطابعة غير مقترنة بهذا الكمبيوتر. أضفها من إعدادات البلوتوث في Windows، ثم اختر الطابعة من جديد في إعدادات الطابعات.",
  BT_NO_ANSWER: "الطابعة لا تستجيب عبر البلوتوث. تأكد أنها مشغّلة وقريبة وغير متصلة بهاتف، ثم أعد المحاولة.",
  PRINTER_NOT_FOUND: "لم يتم العثور على طابعة الملصقات. اخترها من إعدادات الطابعات.",
};

/** The label window is open: connect a Bluetooth printer now, so that the label comes out at once. */
export function prepareLabelPrinter(printerName: string) {
  if (printerName === NEARBY_PRINTER) bluetoothPrinter.prepare();
  else if (printerName) getDesktopIpc()?.invoke("prepare-label-printer", { printerName }).catch(() => {});
}

/** One attempt: the name of the printer that took the label, or the code of the problem. */
async function trySend(job: { printerName: string; base64Data: string; docName: string; isBarcode: boolean }): Promise<{ printer?: string; problem?: string }> {
  if (!job.printerName) return { problem: "PRINTER_NOT_FOUND" };
  if (job.printerName === NEARBY_PRINTER) {
    await bluetoothPrinter.print(Uint8Array.from(atob(job.base64Data), (c) => c.charCodeAt(0)));
    return { printer: bluetoothPrinter.name };
  }
  const desktop = getDesktopIpc();
  if (desktop) {
    const res = await desktop.invoke("print-raw", job);
    return res?.success ? { printer: res.deviceName || job.printerName } : { problem: res?.error || "PRINT_FAILED" };
  }
  return apiFetch<{ printer?: string }>("/api/hardware/print-raw", { method: "POST", body: JSON.stringify(job) }).then(
    (res) => ({ printer: res?.printer || job.printerName }),
    (err) => ({ problem: err?.code || "PRINT_FAILED" }),
  );
}

/**
 * Sends a finished label to exactly this printer. Unlike the normal path it never falls back to Windows
 * printing: it returns the printer's name, or throws a sentence for the user. Only when no printer is saved,
 * or this PC no longer has it, the label printer it has now is used, or the one nearby: nothing was sent
 * before that. Looking nearby is allowed only for a few seconds after a click.
 */
export async function sendLabel(printerName: string, base64Data: string, docName: string): Promise<string> {
  const job = { printerName, base64Data, docName, isBarcode: true };
  let sent = await trySend(job);
  if (sent.problem === "PRINTER_NOT_FOUND" || sent.problem === "BT_NOT_PAIRED") {
    const found = pickLabelPrinter(await listPrinters())?.name ?? NEARBY_PRINTER;
    if (found !== printerName) sent = await trySend({ ...job, printerName: found });
  }
  if (sent.printer) return printerLabel(sent.printer);
  throw new Error(PROBLEMS[sent.problem ?? ""] ?? "لم تستقبل الطابعة الملصق. تأكد أنها مشغّلة ومتصلة، ثم أعد المحاولة.");
}
