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
export const isBluetoothPrinter = (name: string) => name.startsWith("BT:");

export const printerLabel = (name: string, printers: PrinterInfo[] = []) =>
  printers.find((p) => p.name === name)?.label ?? (isBluetoothPrinter(name) ? `${name.slice(3)} (بلوتوث)` : name);

/** The printer that is most likely the label printer. Never OneNote, a PDF or a receipt printer. */
export const pickLabelPrinter = (printers: PrinterInfo[]) => {
  const real = printers.filter((p) => !p.isVirtual);
  return (
    real.find((p) => /pt-?260/i.test(`${p.name} ${p.label ?? ""}`)) ||
    real.find((p) => p.isBarcodeCandidate && !p.isReceiptCandidate && p.connected) ||
    real.find((p) => p.isBarcodeCandidate && !p.isReceiptCandidate)
  );
};

const PROBLEMS: Record<string, string> = {
  BT_NOT_PAIRED: "الطابعة غير مقترنة بهذا الكمبيوتر. أضفها من إعدادات البلوتوث في Windows، ثم اختر الطابعة من جديد في إعدادات الطابعات.",
  BT_NO_ANSWER: "الطابعة لا تستجيب عبر البلوتوث. تأكد أنها مشغّلة وقريبة وغير متصلة بهاتف، ثم أعد المحاولة.",
  PRINTER_NOT_FOUND: "لم يتم العثور على طابعة الملصقات. اخترها من إعدادات الطابعات.",
};

/**
 * Sends a finished label to exactly this printer. Unlike the normal path it never falls back to Windows
 * printing: it returns the printer's name, or throws a sentence for the user.
 */
export async function sendLabel(printerName: string, base64Data: string, docName: string): Promise<string> {
  if (!printerName) throw new Error(PROBLEMS.PRINTER_NOT_FOUND);
  const job = { printerName, base64Data, docName, isBarcode: true };
  const failed = (code?: string) => new Error(PROBLEMS[code ?? ""] ?? "لم تستقبل الطابعة الملصق. تأكد أنها مشغّلة ومتصلة، ثم أعد المحاولة.");
  const desktop = getDesktopIpc();
  if (desktop) {
    const res = await desktop.invoke("print-raw", job);
    if (!res?.success) throw failed(res?.error);
    return printerLabel(res.deviceName || printerName);
  }
  const res = await apiFetch<{ printer?: string }>("/api/hardware/print-raw", { method: "POST", body: JSON.stringify(job) }).catch((err) => {
    throw failed(err?.code);
  });
  return printerLabel(res?.printer || printerName);
}
