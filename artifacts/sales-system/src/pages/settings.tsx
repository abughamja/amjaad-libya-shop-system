import { useState, useEffect } from "react";
import { getDesktopIpc } from "@/lib/desktop";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Phone,
  Mail,
  MapPin,
  FileText,
  Image,
  Save,
  CheckCircle,
  Download,
  Loader2,
  Upload,
  AlertTriangle,
  Printer,
  Tag,
  FileSpreadsheet,
  RefreshCw,
  Check,
  Cpu,
  Usb,
  Info,
  Bluetooth,
  Play,
  Coins,
  Percent,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Sliders,
  Eye,
  Trash2,
  Maximize2,
} from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { RECEIPT_FIT_CSS } from "@/lib/receipt-page";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { bluetoothPrinter } from "@/lib/bluetooth-printer";
import { isBluetoothPrinter, labelSpeed, listPrinters, NEARBY_PRINTER, pickLabelPrinter, printerLabel, sendLabel } from "@/lib/label-printer";
import { Switch } from "@/components/ui/switch";
import {
  generateBarcodeSvg,
  renderBarcodeLabelMono,
  buildBarcodeRawPayload,
  uint8ArrayToBase64,
} from "@/lib/barcode-svg";
import { AppUpdateCard } from "@/components/app-update-card";
import { AutoBackupCard } from "@/components/auto-backup-card";
import { MobileCompanionCard } from "@/components/mobile-companion-card";

async function apiFetch<T = unknown>(
  path: string,
  opts?: RequestInit,
): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch(path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) throw data;
  return data as T;
}

function resolveAutoProtocol(protocol: string, printerName: string): "cpcl" | "tspl" | "escpos" {
  const norm = (protocol || "").toLowerCase();
  if (norm === "tspl" || norm === "escpos" || norm === "cpcl") {
    return norm;
  }
  const p = (printerName || "").toLowerCase();
  if (/tsc|gprinter|argox|godex|xprinter|tspl/i.test(p)) return "tspl";
  if (/pos|80|receipt|xp-?80|epson|thermal/i.test(p)) return "escpos";
  return "cpcl";
}

interface CompanySettings {
  id: number;
  name: string;
  address: string;
  phone: string;
  email: string;
  logo_url: string;
  logo_width?: number;
  logo_position?: "right" | "center" | "left";
  footer_note: string;
  receipt_printer?: string;
  barcode_printer?: string;
  barcode_protocol?: string;
  a4_printer?: string;
  usd_exchange_rate?: number;
  updated_at?: string;
}

export default function Settings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"company" | "peripherals">("company");
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [isSyncingPrices, setIsSyncingPrices] = useState(false);
  const [syncProductsOnSave, setSyncProductsOnSave] = useState(true);
  const [logoPreviewFormat, setLogoPreviewFormat] = useState<"a4" | "thermal">("a4");

  // Peripherals State
  const [printersList, setPrintersList] = useState<any[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [testPrinting, setTestPrinting] = useState<string | null>(null);

  const handleBackup = async () => {
    setIsBackingUp(true);
    try {
      const token = localStorage.getItem("token");
      const res = await fetch("/api/backup", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "فشل إنشاء النسخة الاحتياطية");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast({
        title: "تم التنزيل",
        description: "تم تنزيل النسخة الاحتياطية بنجاح",
      });
    } catch (err: any) {
      toast({
        title: "خطأ",
        description: err?.message || "فشل إنشاء النسخة الاحتياطية",
        variant: "destructive",
      });
    } finally {
      setIsBackingUp(false);
    }
  };

  const handleImport = async () => {
    if (!importFile) return;
    setIsImporting(true);
    try {
      const content = await importFile.text();
      const backupData = JSON.parse(content);

      const res = await apiFetch("/api/backup/import", {
        method: "POST",
        body: JSON.stringify(backupData),
      });

      toast({
        title: "تم الاستيراد",
        description: "تم استيراد النسخة الاحتياطية بنجاح",
      });
      setImportFile(null);
      window.location.reload();
    } catch (err: any) {
      toast({
        title: "فشل الاستيراد",
        description: err.error || "تأكد من أن ملف النسخة الاحتياطية صحيح",
        variant: "destructive",
      });
    } finally {
      setIsImporting(false);
    }
  };

  const { data, isLoading } = useQuery<CompanySettings>({
    queryKey: ["company-settings"],
    queryFn: () => apiFetch("/api/settings"),
  });

  const [form, setForm] = useState({
    name: "",
    address: "",
    phone: "",
    email: "",
    logo_url: "",
    logo_width: 120,
    logo_position: "center" as "right" | "center" | "left",
    footer_note: "",
    receipt_printer: localStorage.getItem("receipt_printer") || "",
    barcode_printer: localStorage.getItem("barcode_printer") || "",
    barcode_protocol: localStorage.getItem("barcode_protocol") || "cpcl",
    a4_printer: localStorage.getItem("a4_printer") || "Microsoft Print to PDF",
    usd_exchange_rate: 7.0,
    owner_phone: "",
    tax_number: "",
    tax_rate: 0,
  });

  useEffect(() => {
    if (data) {
      const savedReceipt = data.receipt_printer ?? localStorage.getItem("receipt_printer") ?? "";
      const savedBarcode = data.barcode_printer ?? localStorage.getItem("barcode_printer") ?? "";
      const savedProtocol = (data as any).barcode_protocol ?? localStorage.getItem("barcode_protocol") ?? "cpcl";
      const savedA4 = data.a4_printer ?? localStorage.getItem("a4_printer") ?? "Microsoft Print to PDF";

      setForm({
        name: data.name ?? "",
        address: data.address ?? "",
        phone: data.phone ?? "",
        email: data.email ?? "",
        logo_url: data.logo_url ?? "",
        logo_width: Number((data as any).logo_width ?? 120),
        logo_position: (((data as any).logo_position as "right" | "center" | "left") || "center"),
        footer_note: data.footer_note ?? "",
        receipt_printer: savedReceipt,
        barcode_printer: savedBarcode,
        barcode_protocol: savedProtocol,
        a4_printer: savedA4,
        usd_exchange_rate: Number((data as any).usd_exchange_rate || 7.0),
        owner_phone: (data as any).owner_phone ?? "",
        tax_number: (data as any).tax_number ?? "",
        tax_rate: Number((data as any).tax_rate || 0),
      });

      if (savedReceipt) localStorage.setItem("receipt_printer", savedReceipt);
      if (savedBarcode) localStorage.setItem("barcode_printer", savedBarcode);
      if (savedProtocol) localStorage.setItem("barcode_protocol", savedProtocol);
      if (savedA4) localStorage.setItem("a4_printer", savedA4);
    }
  }, [data]);

  // Migrate stale localStorage barcode configuration to optimal v4 defaults
  useEffect(() => {
    if (typeof window !== "undefined") {
      if (localStorage.getItem("barcode_schema_ver") !== "v4") {
        localStorage.setItem("barcode_print_mode", "graphics");
        localStorage.setItem("barcode_module_width", "2");
        localStorage.setItem("barcode_bwr", "true");
        localStorage.setItem("barcode_symbology", "auto");
        localStorage.setItem("barcode_thermal_heat", "normal");
        localStorage.setItem("barcode_paper_align", "center");
        localStorage.setItem("barcode_offset_mm", "0");
        localStorage.setItem("barcode_schema_ver", "v4");
      }
    }
  }, []);

  const scanHardwarePrinters = async (showToast = false) => {
    setIsScanning(true);
    try {
      const list: any[] = await listPrinters();
      setPrintersList(list);

      // Auto-assign smart defaults if not yet selected
      if (list.length > 0) {
        setForm((prev) => {
          let updatedReceipt = prev.receipt_printer;
          let updatedBarcode = prev.barcode_printer;
          let updatedProtocol = prev.barcode_protocol;
          let updatedA4 = prev.a4_printer;

          if (!updatedReceipt) {
            const recCand =
              list.find((p) => p.isReceiptCandidate && p.connected) ||
              list.find((p) => p.isReceiptCandidate) ||
              list.find((p) => p.isDefault && !p.isVirtual);
            if (recCand) {
              updatedReceipt = recCand.name;
              localStorage.setItem("receipt_printer", recCand.name);
            }
          }

          if (!updatedBarcode) {
            const barCand = pickLabelPrinter(list);
            if (barCand) {
              updatedBarcode = barCand.name;
              localStorage.setItem("barcode_printer", barCand.name);
            }
          }

          if (updatedBarcode && /pt-?260/i.test(updatedBarcode)) {
            updatedProtocol = "cpcl";
            localStorage.setItem("barcode_protocol", "cpcl");
          }

          if (!updatedA4) {
            const a4Cand =
              list.find((p) => p.isVirtual || /pdf/i.test(p.name)) ||
              list.find((p) => p.isDefault);
            if (a4Cand) {
              updatedA4 = a4Cand.name;
              localStorage.setItem("a4_printer", a4Cand.name);
            }
          }

          return {
            ...prev,
            receipt_printer: updatedReceipt,
            barcode_printer: updatedBarcode,
            barcode_protocol: updatedProtocol,
            a4_printer: updatedA4,
          };
        });
      }

      if (showToast) {
        toast({
          title: "تم تحديث الطابعات بنجاح",
          description: `تم العثور على ${list.length} طابعة معرفة في النظام.`,
        });
      }
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في البحث عن الطابعات",
        description: err.message || "فشل قراءة الطابعات من النظام",
      });
    } finally {
      setIsScanning(false);
    }
  };

  useEffect(() => {
    scanHardwarePrinters();
  }, []);

  const mutation = useMutation({
    mutationFn: (body: typeof form & { syncProducts?: boolean }) =>
      apiFetch("/api/settings", {
        method: "PUT",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      }),
    onSuccess: (_, variables) => {
      if (variables.receipt_printer) localStorage.setItem("receipt_printer", variables.receipt_printer);
      if (variables.barcode_printer) localStorage.setItem("barcode_printer", variables.barcode_printer);
      if (variables.barcode_protocol) localStorage.setItem("barcode_protocol", variables.barcode_protocol);
      if (variables.a4_printer) localStorage.setItem("a4_printer", variables.a4_printer);

      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      toast({ title: "تم الحفظ", description: "تم حفظ إعدادات الشركة بنجاح" });
    },
    onError: () => {
      toast({
        title: "خطأ",
        description: "فشل حفظ الإعدادات",
        variant: "destructive",
      });
    },
  });

  const handleSyncUsdPrices = async () => {
    setIsSyncingPrices(true);
    try {
      const res = await apiFetch<{ success: boolean; message: string }>("/api/settings/sync-usd-prices", {
        method: "POST",
      });
      toast({
        title: "تم تحديث أسعار المخزون",
        description: res.message,
      });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في التحديث",
        description: err?.error || "تعذر تحديث أسعار المخزون",
      });
    } finally {
      setIsSyncingPrices(false);
    }
  };

  const handleChange =
    (field: keyof typeof form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      setForm((prev) => ({ ...prev, [field]: e.target.value }));
    };

  const directCpcl = Boolean((data as any)?.barcode_direct_cpcl);
  const directCpclMutation = useMutation({
    // The other printers of this tab go along, because the reload after saving fills the form again
    mutationFn: (body: { barcode_direct_cpcl: number; barcode_printer: string; receipt_printer: string; a4_printer: string }) =>
      apiFetch("/api/settings", {
        method: "PUT",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      }),
    onSuccess: (_, body) => {
      localStorage.setItem("barcode_printer", body.barcode_printer);
      localStorage.setItem("barcode_protocol", "cpcl");
      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
      toast(
        body.barcode_direct_cpcl
          ? { title: "الطباعة المباشرة CPCL مفعّلة", description: body.barcode_printer ? printerLabel(body.barcode_printer, printersList) : isScanning ? "جاري البحث عن طابعة الملصقات..." : "اختر طابعة الملصقات من القائمة." }
          : { title: "تم إيقاف الطباعة المباشرة CPCL" },
      );
    },
    onError: (err: any) => toast({ variant: "destructive", title: "تعذر حفظ خيار الطباعة المباشرة", description: err?.error || err?.message }),
  });
  const otherPrinters = { receipt_printer: form.receipt_printer, a4_printer: form.a4_printer };
  /** Turning it on replaces a printer that is missing or prints to a file (OneNote, PDF) with the label printer. */
  const switchDirectCpcl = (on: boolean) => {
    const current = printersList.find((p) => p.name === form.barcode_printer);
    const found = !on || (current && !current.isVirtual) ? undefined : pickLabelPrinter(printersList)?.name;
    const nearby = printersList.length ? NEARBY_PRINTER : "";
    directCpclMutation.mutate({ barcode_direct_cpcl: on ? 1 : 0, barcode_printer: found ?? (on && (current?.isVirtual || !form.barcode_printer) ? nearby : form.barcode_printer), ...otherPrinters });
  };
  // Printing reads the saved printer, not the one shown here. The switch can be pressed before Windows has
  // listed its printers, so a label printer that is found later is saved as soon as it is found. Without one
  // in Windows, labels go to the Bluetooth printer nearby.
  const savedLabelPrinter = data?.barcode_printer;
  useEffect(() => {
    if (!directCpcl || savedLabelPrinter || !printersList.length) return;
    const found = pickLabelPrinter(printersList)?.name ?? NEARBY_PRINTER;
    directCpclMutation.mutate({
      barcode_direct_cpcl: 1,
      barcode_printer: found,
      receipt_printer: data?.receipt_printer || form.receipt_printer,
      a4_printer: data?.a4_printer || form.a4_printer,
    });
  }, [directCpcl, savedLabelPrinter, printersList]);
  const handleCustomPrinterChange = (field: keyof typeof form, value: string) => {
    // Direct printing reads the saved printer, so a choice made here must not wait for the save button
    if (field === "barcode_printer" && directCpcl) directCpclMutation.mutate({ barcode_direct_cpcl: 1, barcode_printer: value, ...otherPrinters });
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "barcode_printer" && /pt-?260/i.test(value)) {
        next.barcode_protocol = "cpcl";
        localStorage.setItem("barcode_protocol", "cpcl");
      }
      return next;
    });
    localStorage.setItem(field as string, value);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    mutation.mutate({
      ...form,
      usd_exchange_rate: Number(form.usd_exchange_rate || 7.0),
      syncProducts: syncProductsOnSave,
    });
  };

  const handleTestPrint = async (format: "receipt" | "barcode" | "a4") => {
    setTestPrinting(format);
    try {
      let printerName = "";
      if (format === "receipt") printerName = form.receipt_printer;
      else if (format === "barcode") printerName = form.barcode_printer;
      else if (format === "a4") printerName = form.a4_printer;

      const exactPrinter = format === "barcode" && (directCpcl || isBluetoothPrinter(printerName));
      if (format === "barcode" && !exactPrinter && (printerName === "BLE_BLUETOOTH" || printerName.includes("بلوتوث") || printerName.includes("BLE"))) {
        await bluetoothPrinter.printCPCL(
          "ملصق تجريبي للتأكد من الطابعة",
          "2004041585104",
          form.name || "نظام أمجاد للمبيعات",
          "السعر: 15.00 د.ل"
        );
        toast({ title: "تم الإرسال للطابعة عبر البلوتوث" });
        setTestPrinting(null);
        return;
      }

      // Direct 203-DPI hardware raster / firmware test print for CPCL, TSPL, ESC/POS
      if (format === "barcode") {
        const effProtocol = directCpcl ? "cpcl" : resolveAutoProtocol(form.barcode_protocol || localStorage.getItem("barcode_protocol") || "auto", printerName);
        if (exactPrinter || (form.barcode_protocol || localStorage.getItem("barcode_protocol") || "cpcl") !== "gdi") {
          const monoResult = renderBarcodeLabelMono({
            widthMm: 40,
            heightMm: 30,
            storeName: form.name || "نظام أمجاد للمبيعات",
            productName: "ملصق تجريبي للتأكد من الطابعة",
            barcode: "2004041585104",
            priceText: "السعر: 15.00 د.ل",
            symbology: "auto",
            moduleWidth: 2,
            bwr: 1,
          });

          const rawPayload = buildBarcodeRawPayload({
            protocol: effProtocol,
            labelWidthMm: 40,
            labelHeightMm: 30,
            copies: 1,
            thermalHeat: "normal",
            speed: labelSpeed(),
            printMode: "graphics",
            paperAlignment: "center",
            monoBytes: monoResult.monoBytes,
            wDots: monoResult.wDots,
            hDots: monoResult.hDots,
            cleanBarcode: "2004041585104",
            productName: "ملصق تجريبي للتأكد من الطابعة",
            priceText: "السعر: 15.00 د.ل",
            storeName: form.name || "نظام أمجاد للمبيعات",
            moduleWidth: 2,
          });

          const base64Data = uint8ArrayToBase64(rawPayload);

          if (exactPrinter) {
            try {
              const printer = await sendLabel(printerName, base64Data, "Test Barcode Label");
              toast({ title: "تم إرسال الملصق التجريبي مباشرة", description: `${printer} (${effProtocol.toUpperCase()})` });
            } catch (err: any) {
              toast({ variant: "destructive", title: "لم يُطبع الملصق التجريبي", description: err.message });
            }
            setTestPrinting(null);
            return;
          }

          // 1. Try Electron print-raw
          if (getDesktopIpc()) {
            try {
              const ipcRenderer = getDesktopIpc()!;
              const res = await ipcRenderer.invoke("print-raw", {
                printerName,
                base64Data,
                docName: "Test Barcode Label",
                isBarcode: true,
              });
              if (res && res.success) {
                toast({
                  title: "تم إرسال أمر الطباعة التجريبية بنجاح (203 DPI)",
                  description: `الطابعة: ${res.deviceName || printerName || "طابعة الملصقات"}`,
                });
                setTestPrinting(null);
                return;
              }
            } catch (e) {
              console.warn("Electron print-raw test failed, falling back to backend spooler", e);
            }
          }

          // 2. Try Browser backend hardware spooler (unconditional to allow PT-260 auto-detection)
          try {
            const rawRes: any = await apiFetch("/api/hardware/print-raw", {
              method: "POST",
              body: JSON.stringify({
                printerName,
                base64Data,
                docName: "Test Barcode Label",
                isBarcode: true,
              }),
            });

            if (rawRes?.success) {
              const matchedDev = rawRes.printer || rawRes.deviceName || printerName || "طابعة الملصقات";
              toast({
                title: "تم إرسال أمر الطباعة التجريبية بنجاح عبر خادم الطباعة المباشر",
                description: `الطابعة: ${matchedDev} (${effProtocol.toUpperCase()})`,
              });
              setTestPrinting(null);
              return;
            }
          } catch (e) {
            console.warn("Direct backend raw test print failed, falling back to window.print()", e);
          }
        }
      }

      if (getDesktopIpc()) {
        try {
          const ipcRenderer = getDesktopIpc()!;
          let htmlContent = "";
          if (format === "receipt") {
            htmlContent = `<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"/><title>تجربة 80مم</title><style>*{box-sizing:border-box;}body{font-family:Cairo,sans-serif;text-align:center;padding:1mm 3mm;overflow:hidden;}${RECEIPT_FIT_CSS}div{border:2px solid #000;padding:6px 4px;}h2{margin:0 0 5px;font-size:16px;}p{margin:3px 0;font-size:12px;}hr{border:none;border-top:1px dashed #000;margin:6px 0;}</style></head><body><div><h2>تجربة طابعة 80مم</h2><p>الطابعة: ${printerName}</p><hr/><p>يجب أن يظهر هذا الإطار كاملاً من اليمين واليسار.</p></div></body></html>`;
          } else if (format === "barcode") {
            const barcodeSvg = generateBarcodeSvg("2004041585104", { symbology: "auto", moduleWidth: 2, bwr: 1, height: 38, showText: true, unit: "px" });
            htmlContent = `<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"/><title>تجربة باركود</title>
              <style>
                @page { size: 40mm 30mm; margin: 0; }
                * { box-sizing: border-box; margin: 0; padding: 0; }
                html, body { width: 40mm; height: 30mm; margin: 0; padding: 0; background: #fff; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Cairo", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                .label-page { width: 40mm; height: 30mm; max-width: 40mm; max-height: 30mm; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; padding: 1.5mm; overflow: hidden; background: #fff; }
                .store-name { font-size: 8px; font-weight: 700; color: #444; max-width: 95%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 0.5mm; }
                .product-name { font-size: 10px; font-weight: 800; color: #000; max-width: 95%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.1; margin-bottom: 0.5mm; }
                .barcode-svg { width: 100%; display: flex; justify-content: center; align-items: center; margin: 0 auto; overflow: hidden; background: #fff; }
                .barcode-svg svg { display: block !important; margin: 0 auto !important; width: auto !important; height: auto !important; max-width: 90% !important; max-height: 12mm !important; shape-rendering: crispEdges; }
                .price-tag { font-size: 11px; font-weight: 900; color: #000; margin-top: 0.5mm; direction: rtl; }
                @media print {
                  body { margin: 0 !important; padding: 0 !important; }
                  .label-page { page-break-after: always !important; }
                }
              </style></head>
              <body>
                <div class="label-page">
                  <div class="store-name">${form.name || "نظام أمجاد للمبيعات"}</div>
                  <div class="product-name">ملصق تجريبي للتأكد من الطابعة</div>
                  <div class="barcode-svg">${barcodeSvg}</div>
                  <div class="price-tag">السعر: 15.00 د.ل</div>
                </div>
              </body></html>`;
          } else {
            htmlContent = `<!DOCTYPE html><html dir="rtl"><head><meta charset="UTF-8"/><title>تجربة A4</title><style>body{font-family:Cairo,sans-serif;padding:40px;text-align:center;}h1{color:#1e3a8a;}hr{margin:20px 0;}</style></head><body><h1>تجربة طباعة فاتورة وتقارير (A4)</h1><p>الطابعة المحددة: ${printerName}</p><hr/><p>شكراً لاستخدام نظام أمجاد للمبيعات</p></body></html>`;
          }

          const res = await ipcRenderer.invoke("print-silent", {
            printerName,
            htmlContent,
            format,
            protocol: format === "barcode" ? (localStorage.getItem("barcode_protocol") || "cpcl") : undefined,
            symbology: format === "barcode" ? "auto" : undefined,
            barcodeType: format === "barcode" ? "auto" : undefined,
            moduleWidth: format === "barcode" ? 2 : undefined,
            bwr: format === "barcode" ? 1 : undefined,
            thermalHeat: "normal",
            tone: 8,
            density: 9,
            speed: 2,
            paperAlignment: "center",
            printMode: format === "barcode" ? (localStorage.getItem("barcode_print_mode") || "graphics") : undefined,
            mode: format === "barcode" ? (localStorage.getItem("barcode_print_mode") || "graphics") : undefined,
            barcode: format === "barcode" ? "2004041585104" : undefined,
            productName: format === "barcode" ? "ملصق تجريبي للتأكد من الطابعة" : undefined,
            priceText: format === "barcode" ? "السعر: 15.00 د.ل" : undefined,
            storeName: format === "barcode" ? (form.name || "نظام أمجاد للمبيعات") : undefined,
            labelWidth: format === "barcode" ? 40 : undefined,
            labelHeight: format === "barcode" ? 30 : undefined,
          });

          if (res && !res.success && res.needsDriver) {
            toast({
              variant: "destructive",
              title: "تنبيه منفذ USB الطابعة",
              description: res.message,
            });
          } else if (res && res.success) {
            toast({
              title: "تم إرسال أمر الطباعة التجريبية بنجاح",
              description: `الطابعة: ${printerName}`,
            });
          } else {
            // Fallback open window if electron direct print gives issue
            const win = window.open("", "_blank", "width=600,height=600");
            if (win) {
              win.document.write(htmlContent + `<script>window.onload=()=>{window.print();window.close();}</script>`);
              win.document.close();
            }
          }
          setTestPrinting(null);
          return;
        } catch (e) {
          console.warn("Electron print failed, falling back to window.print()", e);
        }
      }


      // Browser fallback
      toast({
        title: "جاري الطباعة التجريبية في المتصفح",
        description: `تأكد من اختيار (${printerName}) من نافذة الطباعة.`,
      });
      setTimeout(() => {
        window.print();
      }, 300);
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في الطباعة",
        description: err.message || "تعذر إرسال أمر الطباعة",
      });
    } finally {
      setTestPrinting(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-48">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-xl bg-primary/10 text-primary shadow-inner">
            <Building2 className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-foreground">الإعدادات وتخصيص النظام</h1>
            <p className="text-sm text-muted-foreground">
              إدارة معلومات الشركة، النسخ الاحتياطي، وتخصيص طابعات الفواتير والباركود (الأجهزة الطرفية)
            </p>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex bg-muted/70 p-1.5 rounded-xl border gap-2 self-start md:self-auto shadow-sm">
          <button
            type="button"
            onClick={() => setActiveTab("company")}
            className={`py-2 px-5 rounded-lg font-bold text-sm flex items-center gap-2 transition-all ${
              activeTab === "company"
                ? "bg-background text-foreground shadow-sm ring-1 ring-border"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Building2 className="h-4 w-4 text-primary" />
            إعدادات الشركة
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("peripherals");
              if (printersList.length === 0) scanHardwarePrinters();
            }}
            className={`py-2 px-5 rounded-lg font-bold text-sm flex items-center gap-2 transition-all ${
              activeTab === "peripherals"
                ? "bg-background text-foreground shadow-sm ring-1 ring-border"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Printer className="h-4 w-4 text-primary" />
            إعدادات الطابعات
          </button>
        </div>
      </div>

      {/* TAB 1: Company Settings */}
      {activeTab === "company" && (
        <form onSubmit={handleSubmit} className="space-y-6 animate-in fade-in-50 duration-300">
          <AppUpdateCard />
          <Card className="shadow-sm border-border/60">
            <CardHeader className="pb-3 border-b border-border/40 bg-muted/20">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" />
                المعلومات الأساسية للشركة
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
              <div className="space-y-2">
                <Label htmlFor="name">اسم الشركة / المتجر</Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={handleChange("name")}
                  placeholder="مثال: شركة النور للتجارة والتسوق"
                  className="font-semibold"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="phone" className="flex items-center gap-1">
                  <Phone className="h-3.5 w-3.5" />
                  رقم الهاتف
                </Label>
                <Input
                  id="phone"
                  value={form.phone}
                  onChange={handleChange("phone")}
                  placeholder="مثال: 0911234567"
                  dir="ltr"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="email" className="flex items-center gap-1">
                  <Mail className="h-3.5 w-3.5" />
                  البريد الإلكتروني
                </Label>
                <Input
                  id="email"
                  type="email"
                  value={form.email}
                  onChange={handleChange("email")}
                  placeholder="info@company.com"
                  dir="ltr"
                />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="address" className="flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  العنوان بالتفصيل
                </Label>
                <Input
                  id="address"
                  value={form.address}
                  onChange={handleChange("address")}
                  placeholder="مثال: طرابلس، ليبيا — شارع عمر المختار"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="tax_number" className="flex items-center gap-1">
                  <FileText className="h-3.5 w-3.5" />
                  الرقم الضريبي (Tax ID)
                </Label>
                <Input
                  id="tax_number"
                  value={form.tax_number}
                  onChange={handleChange("tax_number")}
                  placeholder="مثال: 1002345678"
                  dir="ltr"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="tax_rate" className="flex items-center gap-1">
                  <Percent className="h-3.5 w-3.5" />
                  نسبة الضريبة الافتراضية (%)
                </Label>
                <Input
                  id="tax_rate"
                  type="number"
                  step="any"
                  min="0"
                  value={form.tax_rate}
                  onChange={handleChange("tax_rate")}
                  placeholder="مثال: 0 أو 5 أو 15"
                  dir="ltr"
                />
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm border-border/60">
            <CardHeader className="pb-3 border-b border-border/40 bg-muted/20">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <CardTitle className="text-base font-bold flex items-center gap-2">
                  <Image className="h-4 w-4 text-primary" />
                  شعار الشركة وتنسيق رأس الفاتورة
                </CardTitle>
                <Badge variant="outline" className="text-xs bg-primary/5 text-primary border-primary/20 self-start sm:self-auto">
                  تخصيص الحجم والموضع والمعاينة المباشرة
                </Badge>
              </div>
              <CardDescription className="text-xs text-muted-foreground mt-1">
                تحكم في حجم الشعار (العرض بالبكسل) وموضعه (يمين، وسط، يسار) على الفواتير والإيصالات الحرارية مع معاينة فورية
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6 pt-5">
              {/* File upload and current status */}
              <div className="space-y-3">
                <Label htmlFor="logo_file" className="text-sm font-semibold">اختر ملف الشعار من جهازك (PNG أو JPG)</Label>
                <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                  <Input
                    id="logo_file"
                    type="file"
                    accept=".png,.jpg,.jpeg,image/png,image/jpeg"
                    className="cursor-pointer file:cursor-pointer"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 2 * 1024 * 1024) {
                        toast({
                          title: "حجم الصورة كبير",
                          description: "يرجى اختيار صورة بحجم أقل من 2 ميغابايت",
                          variant: "destructive",
                        });
                        return;
                      }
                      const reader = new FileReader();
                      reader.onloadend = () => {
                        setForm((prev) => ({ ...prev, logo_url: reader.result as string }));
                      };
                      reader.readAsDataURL(file);
                    }}
                  />
                  {form.logo_url && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/20 shrink-0"
                      onClick={() => setForm((prev) => ({ ...prev, logo_url: "" }))}
                    >
                      <Trash2 className="h-4 w-4 ml-1.5" />
                      إزالة الشعار
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  صيغة PNG بخلفية شفافة تعطي أفضل مظهر وأعلى جودة للطباعة على الفواتير A4 والحرارية.
                </p>
              </div>

              {/* Position and Size Controls */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 p-4 rounded-xl border border-border/80 bg-muted/15">
                {/* 1. Alignment / Position Control */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-sm font-bold flex items-center gap-1.5">
                      <Sliders className="h-4 w-4 text-primary" />
                      موضع الشعار على الفاتورة
                    </Label>
                    <span className="text-xs text-muted-foreground font-medium">
                      {form.logo_position === "right" ? "محاذاة لليمين" : form.logo_position === "left" ? "محاذاة لليسار" : "في المنتصف"}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, logo_position: "right" }))}
                      className={`p-2.5 rounded-lg border text-sm font-semibold flex flex-col items-center justify-center gap-1.5 transition-all ${
                        form.logo_position === "right"
                          ? "bg-primary text-primary-foreground border-primary shadow-sm"
                          : "bg-background hover:bg-muted/60 text-muted-foreground hover:text-foreground border-input"
                      }`}
                    >
                      <AlignRight className="h-5 w-5" />
                      <span>يمين</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, logo_position: "center" }))}
                      className={`p-2.5 rounded-lg border text-sm font-semibold flex flex-col items-center justify-center gap-1.5 transition-all ${
                        form.logo_position === "center"
                          ? "bg-primary text-primary-foreground border-primary shadow-sm"
                          : "bg-background hover:bg-muted/60 text-muted-foreground hover:text-foreground border-input"
                      }`}
                    >
                      <AlignCenter className="h-5 w-5" />
                      <span>وسط</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, logo_position: "left" }))}
                      className={`p-2.5 rounded-lg border text-sm font-semibold flex flex-col items-center justify-center gap-1.5 transition-all ${
                        form.logo_position === "left"
                          ? "bg-primary text-primary-foreground border-primary shadow-sm"
                          : "bg-background hover:bg-muted/60 text-muted-foreground hover:text-foreground border-input"
                      }`}
                    >
                      <AlignLeft className="h-5 w-5" />
                      <span>يسار</span>
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    في فواتير A4: الشعار الوسط يظهر كترويسة رسمية مركزية، واليمين يظهر فوق اسم المحل.
                  </p>
                </div>

                {/* 2. Width / Size Control */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-sm font-bold flex items-center gap-1.5">
                      <Maximize2 className="h-4 w-4 text-primary" />
                      عرض وحجم الشعار
                    </Label>
                    <div className="flex items-center gap-1 text-sm font-bold text-primary bg-primary/10 px-2.5 py-0.5 rounded-md">
                      <span>{form.logo_width || 120}</span>
                      <span className="text-xs font-normal">px</span>
                    </div>
                  </div>

                  <div className="pt-2">
                    <Slider
                      min={40}
                      max={280}
                      step={5}
                      value={[form.logo_width || 120]}
                      onValueChange={([val]) => setForm((prev) => ({ ...prev, logo_width: val }))}
                      className="py-1"
                    />
                  </div>

                  {/* Preset Pills */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-xs text-muted-foreground ml-1">أحجام سريعة:</span>
                    {[
                      { label: "صغير", w: 70 },
                      { label: "متوسط", w: 100 },
                      { label: "قياسي", w: 130 },
                      { label: "كبير", w: 170 },
                      { label: "عريض", w: 220 },
                    ].map((preset) => (
                      <button
                        key={preset.w}
                        type="button"
                        onClick={() => setForm((prev) => ({ ...prev, logo_width: preset.w }))}
                        className={`text-xs px-2.5 py-1 rounded-md border transition-all ${
                          (form.logo_width || 120) === preset.w
                            ? "bg-primary/15 text-primary border-primary font-bold shadow-xs"
                            : "bg-background hover:bg-muted text-muted-foreground hover:text-foreground border-border"
                        }`}
                      >
                        {preset.label} ({preset.w}px)
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* LIVE REAL-TIME INVOICE HEADER PREVIEW */}
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <Eye className="h-4 w-4 text-primary" />
                    <span className="text-sm font-bold text-foreground">معاينة حية ومباشرة لرأس الفاتورة</span>
                    <Badge variant="outline" className="text-[10px] text-muted-foreground">
                      تتغير فورياً مع تغيير الحجم والموضع
                    </Badge>
                  </div>

                  {/* Toggle Preview Format */}
                  <div className="flex bg-muted p-1 rounded-lg border gap-1">
                    <button
                      type="button"
                      onClick={() => setLogoPreviewFormat("a4")}
                      className={`text-xs px-3 py-1 rounded-md font-semibold transition-all ${
                        logoPreviewFormat === "a4"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      فاتورة A4 عادية
                    </button>
                    <button
                      type="button"
                      onClick={() => setLogoPreviewFormat("thermal")}
                      className={`text-xs px-3 py-1 rounded-md font-semibold transition-all ${
                        logoPreviewFormat === "thermal"
                          ? "bg-background text-foreground shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      إيصال حراري 80mm
                    </button>
                  </div>
                </div>

                {/* Preview Box Container */}
                <div className="p-4 sm:p-6 rounded-xl border-2 border-dashed border-border bg-card/60 flex justify-center items-center overflow-x-auto min-h-[170px]">
                  {logoPreviewFormat === "a4" ? (
                    /* A4 Live Simulation */
                    <div
                      className="w-full max-w-[620px] bg-white text-black p-4 rounded-lg shadow-sm border border-neutral-300 font-sans"
                      dir="rtl"
                    >
                      <div className="flex items-center justify-between pb-3 border-b-2 border-black gap-3">
                        {/* Right: Company details */}
                        <div className="flex-1 text-right">
                          {form.logo_url && form.logo_position === "right" && (
                            <div className="flex justify-start mb-2">
                              <img
                                src={form.logo_url}
                                alt="logo"
                                style={{
                                  width: `${form.logo_width || 120}px`,
                                  maxWidth: "260px",
                                  maxHeight: "75px",
                                  objectFit: "contain",
                                }}
                              />
                            </div>
                          )}
                          <h3 className="font-bold text-base text-neutral-900 leading-tight">
                            {form.name || "اسم الشركة / المتجر"}
                          </h3>
                          <p className="text-xs text-neutral-600 mt-0.5">{form.address || "طرابلس — ليبيا"}</p>
                          <p className="text-xs text-neutral-600">{form.phone || "091-0000000"}</p>
                        </div>

                        {/* Center: Logo if center */}
                        {form.logo_url && (form.logo_position === "center" || !form.logo_position) && (
                          <div className="flex-1 flex justify-center items-center">
                            <img
                              src={form.logo_url}
                              alt="logo"
                              style={{
                                width: `${form.logo_width || 120}px`,
                                maxWidth: "260px",
                                maxHeight: "75px",
                                objectFit: "contain",
                              }}
                            />
                          </div>
                        )}

                        {/* Left: Invoice Info */}
                        <div className="flex-1 text-left">
                          {form.logo_url && form.logo_position === "left" && (
                            <div className="flex justify-end mb-2">
                              <img
                                src={form.logo_url}
                                alt="logo"
                                style={{
                                  width: `${form.logo_width || 120}px`,
                                  maxWidth: "260px",
                                  maxHeight: "75px",
                                  objectFit: "contain",
                                }}
                              />
                            </div>
                          )}
                          <h4 className="font-bold text-sm text-neutral-900">فاتورة مبيعات</h4>
                          <p className="text-xs text-neutral-600 font-mono mt-0.5">#INV-1024</p>
                          <p className="text-xs text-neutral-600">{new Date().toLocaleDateString("ar-LY")}</p>
                        </div>
                      </div>
                      <div className="mt-2 text-[10px] text-neutral-400 text-center">
                        هذه محاكاة حية لرأس الفاتورة الورقية A4 كما ستظهر عند الطباعة
                      </div>
                    </div>
                  ) : (
                    /* Thermal 80mm Live Simulation */
                    <div
                      className="w-[280px] bg-white text-black p-4 rounded-md shadow-sm border border-neutral-300 font-sans"
                      dir="rtl"
                    >
                      <div className="text-center pb-3 border-b border-dashed border-black">
                        {form.logo_url && (
                          <div
                            className={`flex mb-2 ${
                              form.logo_position === "right"
                                ? "justify-start"
                                : form.logo_position === "left"
                                ? "justify-end"
                                : "justify-center"
                            }`}
                          >
                            <img
                              src={form.logo_url}
                              alt="logo"
                              style={{
                                width: `${Math.min(form.logo_width || 120, 240)}px`,
                                maxWidth: "100%",
                                maxHeight: "70px",
                                objectFit: "contain",
                              }}
                            />
                          </div>
                        )}
                        <h3 className="font-bold text-sm text-neutral-900 leading-tight">
                          {form.name || "اسم الشركة / المتجر"}
                        </h3>
                        <p className="text-[11px] text-neutral-600 mt-0.5">{form.phone || "091-0000000"}</p>
                        <p className="text-[10px] text-neutral-500 font-mono mt-1">فاتورة مبيعات #1024</p>
                      </div>
                      <div className="mt-2 text-[9px] text-neutral-400 text-center">
                        محاكاة إيصال حراري 80mm
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm border-border/60">
            <CardHeader className="pb-3 border-b border-border/40 bg-muted/20">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <FileText className="h-4 w-4 text-primary" />
                رقم واتساب المالك (للملخص اليومي)
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="space-y-2">
                <Label htmlFor="owner_phone">يُرسل إليه ملخص اليوم من لوحة التحكم</Label>
                <Input
                  id="owner_phone"
                  dir="ltr"
                  value={form.owner_phone}
                  onChange={handleChange("owner_phone")}
                  placeholder="0912345678"
                />
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm border-border/60">
            <CardHeader className="pb-3 border-b border-border/40 bg-muted/20">
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <FileText className="h-4 w-4 text-primary" />
                ملاحظة أسفل الفاتورة
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="space-y-2">
                <Label htmlFor="footer_note">النص الذي يظهر أسفل الفاتورة</Label>
                <Textarea
                  id="footer_note"
                  value={form.footer_note}
                  onChange={handleChange("footer_note")}
                  placeholder="مثال: شكراً لتعاملكم معنا — البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام"
                  rows={3}
                  className="resize-none font-medium"
                />
              </div>
            </CardContent>
          </Card>

          <div className="flex justify-end">
            <Button
              type="submit"
              disabled={mutation.isPending}
              size="lg"
              className="gap-2 px-8 font-bold shadow-md"
            >
              <Save className="h-4 w-4" />
              {mutation.isPending ? "جاري الحفظ..." : "حفظ إعدادات الشركة"}
            </Button>
          </div>

          <AutoBackupCard />
          <MobileCompanionCard />

          {/* Backup Card */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t">
            <Card className="border-amber-200 bg-amber-50/50 dark:border-amber-900 dark:bg-amber-950/20">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2 text-amber-800 dark:text-amber-400">
                  <Download className="h-4 w-4" />
                  تصدير نسخة احتياطية
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground leading-relaxed">
                  تنزيل نسخة احتياطية كاملة من جميع البيانات — العملاء، الفواتير، المخزون، الموردين، المالية، الرواتب، وإعدادات الشركة.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full gap-2 border-amber-300 font-bold"
                  onClick={handleBackup}
                  disabled={isBackingUp}
                >
                  {isBackingUp ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  {isBackingUp ? "جاري التنزيل..." : "تنزيل نسخة احتياطية"}
                </Button>
              </CardContent>
            </Card>

            <Card className="border-red-200 bg-red-50/50 dark:border-red-900 dark:bg-red-950/20">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2 text-red-800 dark:text-red-400">
                  <Upload className="h-4 w-4" />
                  استيراد نسخة احتياطية
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground leading-relaxed">
                  استعادة النظام من ملف نسخة احتياطية سابق.{" "}
                  <span className="font-bold text-red-600">
                    سيتم مسح جميع البيانات الحالية واستبدالها ببيانات الملف.
                  </span>
                </p>
                <div className="space-y-2">
                  <Input
                    type="file"
                    accept=".json"
                    className="bg-background border-red-200"
                    onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                  />
                </div>

                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      variant="destructive"
                      className="w-full gap-2 font-bold"
                      disabled={!importFile || isImporting}
                    >
                      {isImporting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                      {isImporting ? "جاري الاستيراد..." : "استيراد البيانات الآن"}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle className="flex items-center gap-2 text-red-600">
                        <AlertTriangle className="h-5 w-5" />
                        تحذير: مسح واستعادة البيانات
                      </AlertDialogTitle>
                      <AlertDialogDescription className="text-right leading-relaxed">
                        هل أنت متأكد من رغبتك في استيراد هذه النسخة الاحتياطية؟
                        <br />
                        <strong className="text-red-600 block mt-2">
                          سيتم حذف كافة البيانات الحالية (منتجات، عملاء، مبيعات، إلخ) نهائياً واستبدالها ببيانات الملف المختار. لا يمكن التراجع عن هذه العملية.
                        </strong>
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="flex-row-reverse gap-2">
                      <AlertDialogAction
                        onClick={handleImport}
                        className="bg-red-600 hover:bg-red-700"
                      >
                        نعم، استورد البيانات وامسح الحالي
                      </AlertDialogAction>
                      <AlertDialogCancel>إلغاء</AlertDialogCancel>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </CardContent>
            </Card>
          </div>
        </form>
      )}

      {/* TAB 2: Printers Settings (إعدادات الطابعات) */}
      {activeTab === "peripherals" && (
        <div className="space-y-6 animate-in fade-in-50 duration-300">
          {/* Header & Scanner Bar */}
          <Card className="border-border/60 bg-gradient-to-r from-primary/5 via-card to-card shadow-sm">
            <CardContent className="p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="p-3.5 rounded-2xl bg-primary text-primary-foreground shadow-sm flex items-center justify-center">
                    <Printer className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-foreground">إعدادات الطابعات والطباعة</h2>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      تحديد الطابعات المعتمدة للفواتير، الملصقات، والتقارير ومتابعة حالة اتصالها في ويندوز.
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  onClick={() => scanHardwarePrinters(true)}
                  disabled={isScanning}
                  variant="outline"
                  className="gap-2 font-bold shrink-0 self-start sm:self-center"
                >
                  <RefreshCw className={`h-4 w-4 text-primary ${isScanning ? "animate-spin" : ""}`} />
                  {isScanning ? "جاري الفحص..." : "فحص الطابعات المتصلة"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Printers Setup Form: 3 Clean Cards */}
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* 1. Thermal Receipt Printer */}
              <Card className="border-border/60 shadow-sm flex flex-col justify-between">
                <CardHeader className="pb-3 bg-muted/20 border-b">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                        <Printer className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-base font-bold">طابعة الإيصالات (80مم)</CardTitle>
                        <CardDescription className="text-xs mt-0.5">فواتير الكاشير والبيع السريع</CardDescription>
                      </div>
                    </div>
                    {form.receipt_printer && (
                      <Badge variant="secondary" className="text-[11px] font-bold">محددة</Badge>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="pt-5 space-y-4 flex-1 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground">اختر طابعة الإيصالات:</Label>
                      <select
                        value={form.receipt_printer}
                        onChange={(e) => handleCustomPrinterChange("receipt_printer", e.target.value)}
                        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring font-medium"
                      >
                        <option value="">-- بدون طابعة محددة --</option>
                        {printersList.filter((p) => !p.isBluetooth).map((p, idx) => (
                          <option key={idx} value={p.name}>
                            {p.name} {p.isReceiptCandidate ? "🧾 [طابعة إيصالات]" : ""} {p.isDefault ? "(الافتراضية)" : ""} {p.connected ? "✓" : "(غير متصل)"}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Connection Status indicator for selected receipt printer */}
                    {form.receipt_printer ? (
                      (() => {
                        const selected = printersList.find((p) => p.name === form.receipt_printer);
                        if (!selected) {
                          return (
                            <div className="text-xs text-muted-foreground flex items-center gap-1.5 bg-muted/50 p-2.5 rounded-lg border">
                              <span className="h-2 w-2 rounded-full bg-muted-foreground inline-block" />
                              طابعة مخصصة: <span className="font-mono font-bold text-foreground">{form.receipt_printer}</span>
                            </div>
                          );
                        }
                        return (
                          <div className={`text-xs flex items-center gap-2 p-2.5 rounded-lg border ${
                            selected.connected 
                              ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-500/20" 
                              : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/20"
                          }`}>
                            <span className={`h-2.5 w-2.5 rounded-full inline-block shrink-0 ${
                              selected.connected ? "bg-emerald-500" : "bg-amber-500"
                            }`} />
                            <div className="space-y-0.5">
                              <div className="font-bold">
                                {selected.connected ? "متصلة وجاهزة للطباعة" : "غير متصلة حالياً"}
                              </div>
                              <div className="text-[11px] opacity-80">
                                {selected.status} {selected.port ? `• المنفذ: ${selected.port}` : ""}
                              </div>
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      <div className="text-xs text-muted-foreground flex items-center gap-1.5 bg-muted/40 p-2.5 rounded-lg border border-dashed">
                        <span className="h-2 w-2 rounded-full bg-muted-foreground/50 inline-block" />
                        لم يتم اختيار طابعة إيصالات بعد
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleTestPrint("receipt")}
                      disabled={!form.receipt_printer || testPrinting === "receipt"}
                      className="w-full gap-2 font-bold text-xs"
                    >
                      {testPrinting === "receipt" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      تجربة طباعة إيصال (80مم)
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* 2. Barcode Label Printer */}
              <Card className="border-border/60 shadow-sm flex flex-col justify-between">
                <CardHeader className="pb-3 bg-muted/20 border-b">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                        <Tag className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-base font-bold">طابعة ملصقات الباركود</CardTitle>
                        <CardDescription className="text-xs mt-0.5">استيكرات الأصناف والأسعار</CardDescription>
                      </div>
                    </div>
                    {form.barcode_printer && (
                      <Badge variant="secondary" className="text-[11px] font-bold">محددة</Badge>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="pt-5 space-y-4 flex-1 flex flex-col justify-between">
                  <div className="space-y-3">
                    <label htmlFor="direct-cpcl" className="flex items-start justify-between gap-3 rounded-lg border border-blue-500/30 bg-blue-500/5 p-3 cursor-pointer">
                      <span className="space-y-0.5">
                        <span className="block text-sm font-bold text-foreground">طباعة الباركود مباشرة عبر CPCL</span>
                        <span className="block text-[11px] text-muted-foreground leading-relaxed">
                          زر «طباعة الباركود» يرسل الملصق مباشرة لهذه الطابعة، دون طابعة Windows الافتراضية. يُحفظ فوراً.
                        </span>
                      </span>
                      <Switch
                        id="direct-cpcl"
                        checked={directCpcl}
                        disabled={!data || directCpclMutation.isPending}
                        onCheckedChange={switchDirectCpcl}
                      />
                    </label>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground">اختر طابعة الباركود:</Label>
                      <select
                        value={form.barcode_printer}
                        onChange={(e) => handleCustomPrinterChange("barcode_printer", e.target.value)}
                        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring font-medium"
                      >
                        <option value="">-- بدون طابعة محددة --</option>
                        <option value={NEARBY_PRINTER}>{printerLabel(NEARBY_PRINTER)} (دون إضافتها في Windows)</option>
                        {printersList.map((p, idx) => {
                          const isPt260 = /pt-?260/i.test(p.name);
                          const badge = isPt260
                            ? "🏷️ [طابعة PT-260 بلوتوث - CPCL/TSPL]"
                            : p.isBarcodeCandidate
                              ? "🏷️ [طابعة باركود]"
                              : "";
                          return (
                            <option key={idx} value={p.name}>
                              {p.label ?? p.name} {badge} {p.isDefault ? "(الافتراضية)" : ""} {p.connected ? "✓" : "(غير متصل)"}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div className={directCpcl ? "hidden" : "space-y-1.5"}>
                      <Label className="text-xs font-bold text-foreground flex items-center justify-between">
                        <span>بروتوكول طباعة الباركود:</span>
                        <span className="text-[11px] text-blue-600 dark:text-blue-400 font-mono">CPCL موصى به</span>
                      </Label>
                      <select
                        value={form.barcode_protocol || "cpcl"}
                        onChange={(e) => handleCustomPrinterChange("barcode_protocol", e.target.value)}
                        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring font-medium"
                      >
                        <option value="cpcl">CPCL (طابعات الملصقات المحمولة / PT260 / Zebra - موصى به)</option>
                        <option value="tspl">TSPL (طابعات TSC و Xprinter)</option>
                        <option value="escpos">ESC/POS (طابعات الإيصالات 80مم)</option>
                        <option value="gdi">GDI (طباعة Windows العادية)</option>
                        <option value="auto">تلقائي (حسب تعريف الطابعة)</option>
                      </select>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        اختر <strong>CPCL</strong> إذا كانت طابعتك طابعة ملصقات باركود حرارية محمولة (مثل PT260 أو Rongta أو Zebra).
                      </p>
                    </div>

                    {/* Connection Status indicator for selected barcode printer */}
                    {form.barcode_printer ? (
                      (() => {
                        const selected = printersList.find((p) => p.name === form.barcode_printer);
                        if (form.barcode_printer === NEARBY_PRINTER) {
                          return (
                            <div className="text-xs bg-blue-500/10 text-blue-800 dark:text-blue-300 border border-blue-500/20 p-2.5 rounded-lg">
                              يبحث البرنامج عن الطابعة عبر البلوتوث عند أول ملصق. اجعلها مشغّلة وقريبة وغير متصلة بهاتف.
                            </div>
                          );
                        }
                        if (!selected) {
                          return (
                            <div className="text-xs text-muted-foreground flex items-center gap-1.5 bg-muted/50 p-2.5 rounded-lg border">
                              <span className="h-2 w-2 rounded-full bg-muted-foreground inline-block" />
                              طابعة مخصصة: <span className="font-mono font-bold text-foreground">{form.barcode_printer}</span>
                            </div>
                          );
                        }
                        return (
                          <div className={`text-xs flex items-center gap-2 p-2.5 rounded-lg border ${
                            selected.connected 
                              ? "bg-blue-500/10 text-blue-800 dark:text-blue-300 border-blue-500/20" 
                              : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/20"
                          }`}>
                            <span className={`h-2.5 w-2.5 rounded-full inline-block shrink-0 ${
                              selected.connected ? "bg-blue-500" : "bg-amber-500"
                            }`} />
                            <div className="space-y-0.5">
                              <div className="font-bold">
                                {selected.connected ? "متصلة وجاهزة للطباعة" : "غير متصلة حالياً"}
                              </div>
                              <div className="text-[11px] opacity-80">
                                {selected.status} {selected.port ? `• المنفذ: ${selected.port}` : ""}
                              </div>
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      <div className="text-xs text-muted-foreground flex items-center gap-1.5 bg-muted/40 p-2.5 rounded-lg border border-dashed">
                        <span className="h-2 w-2 rounded-full bg-muted-foreground/50 inline-block" />
                        لم يتم اختيار طابعة باركود بعد
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleTestPrint("barcode")}
                      disabled={!form.barcode_printer || testPrinting === "barcode"}
                      className="w-full gap-2 font-bold text-xs"
                    >
                      {testPrinting === "barcode" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      تجربة طباعة باركود
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* 3. A4 Reports & Invoices Printer */}
              <Card className="border-border/60 shadow-sm flex flex-col justify-between">
                <CardHeader className="pb-3 bg-muted/20 border-b">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400">
                        <FileSpreadsheet className="h-5 w-5" />
                      </div>
                      <div>
                        <CardTitle className="text-base font-bold">طابعة التقارير والفواتير (A4)</CardTitle>
                        <CardDescription className="text-xs mt-0.5">الفواتير الكبيرة وتصدير PDF</CardDescription>
                      </div>
                    </div>
                    {form.a4_printer && (
                      <Badge variant="secondary" className="text-[11px] font-bold">محددة</Badge>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="pt-5 space-y-4 flex-1 flex flex-col justify-between">
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold text-foreground">اختر طابعة A4 أو PDF:</Label>
                      <select
                        value={form.a4_printer}
                        onChange={(e) => handleCustomPrinterChange("a4_printer", e.target.value)}
                        className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring font-medium"
                      >
                        <option value="">-- بدون طابعة محددة --</option>
                        {printersList.filter((p) => !p.isBluetooth).map((p, idx) => (
                          <option key={idx} value={p.name}>
                            {p.name} {p.isDefault ? "(الافتراضية)" : ""} {p.connected ? "✓" : "(غير متصل)"}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Connection Status indicator for selected A4 printer */}
                    {form.a4_printer ? (
                      (() => {
                        const selected = printersList.find((p) => p.name === form.a4_printer);
                        if (!selected) {
                          return (
                            <div className="text-xs text-muted-foreground flex items-center gap-1.5 bg-muted/50 p-2.5 rounded-lg border">
                              <span className="h-2 w-2 rounded-full bg-muted-foreground inline-block" />
                              طابعة مخصصة: <span className="font-mono font-bold text-foreground">{form.a4_printer}</span>
                            </div>
                          );
                        }
                        return (
                          <div className={`text-xs flex items-center gap-2 p-2.5 rounded-lg border ${
                            selected.connected 
                              ? "bg-purple-500/10 text-purple-800 dark:text-purple-300 border-purple-500/20" 
                              : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/20"
                          }`}>
                            <span className={`h-2.5 w-2.5 rounded-full inline-block shrink-0 ${
                              selected.connected ? "bg-purple-500" : "bg-amber-500"
                            }`} />
                            <div className="space-y-0.5">
                              <div className="font-bold">
                                {selected.connected ? "متصلة وجاهزة للطباعة" : "غير متصلة حالياً"}
                              </div>
                              <div className="text-[11px] opacity-80">
                                {selected.status} {selected.port ? `• المنفذ: ${selected.port}` : ""}
                              </div>
                            </div>
                          </div>
                        );
                      })()
                    ) : (
                      <div className="text-xs text-muted-foreground flex items-center gap-1.5 bg-muted/40 p-2.5 rounded-lg border border-dashed">
                        <span className="h-2 w-2 rounded-full bg-muted-foreground/50 inline-block" />
                        لم يتم اختيار طابعة تقارير بعد
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleTestPrint("a4")}
                      disabled={!form.a4_printer || testPrinting === "a4"}
                      className="w-full gap-2 font-bold text-xs"
                    >
                      {testPrinting === "a4" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      تجربة طباعة A4
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Save Bar */}
            <div className="bg-card border rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-full bg-primary/10 text-primary shrink-0">
                  <Check className="h-5 w-5" />
                </div>
                <div>
                  <h4 className="font-bold text-foreground text-sm">حفظ وتطبيق إعدادات الطابعات</h4>
                  <p className="text-xs text-muted-foreground">
                    تُحفظ الإعدادات في المنظومة لتعمل تلقائياً مع جميع شاشات البيع والكاشير وإصدار الباركود.
                  </p>
                </div>
              </div>

              <Button
                type="submit"
                disabled={mutation.isPending}
                size="lg"
                className="gap-2 px-8 font-bold shadow-sm shrink-0 w-full sm:w-auto"
              >
                <Save className="h-4 w-4" />
                {mutation.isPending ? "جاري الحفظ..." : "حفظ إعدادات الطابعات"}
              </Button>
            </div>
          </form>

          {/* Table: Real Installed Printers in Windows */}
          <Card className="shadow-sm overflow-hidden border-border/60">
            <CardHeader className="bg-muted/20 pb-3 border-b flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base font-bold flex items-center gap-2">
                  <Printer className="h-4 w-4 text-primary" />
                  الطابعات المعرفة في نظام التشغيل (Windows Printers)
                </CardTitle>
                <CardDescription className="text-xs mt-0.5">
                  الحالة الحقيقية المكتشفة للطابعات المثبتة في Spooler النظام
                </CardDescription>
              </div>
              <Badge variant="outline" className="font-bold">
                {printersList.length} طابعة
              </Badge>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="bg-muted/50 text-muted-foreground text-xs font-bold border-b">
                    <tr>
                      <th className="py-3 px-4">اسم الطابعة</th>
                      <th className="py-3 px-4">المنفذ والتعريف</th>
                      <th className="py-3 px-4">النوع</th>
                      <th className="py-3 px-4">حالة الاتصال الفعلية</th>
                      <th className="py-3 px-4 text-left">تعيين سريع</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {printersList.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-muted-foreground text-sm">
                          {isScanning ? "جاري فحص الطابعات..." : "لم يتم العثور على طابعات معرفة. اضغط على 'فحص الطابعات المتصلة'."}
                        </td>
                      </tr>
                    ) : (
                      printersList.map((printer, index) => (
                        <tr key={index} className="hover:bg-muted/30 transition-colors">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold font-mono text-foreground">{printer.label ?? printer.name}</span>
                              {printer.isDefault && (
                                <Badge variant="outline" className="text-[10px] bg-primary/5 text-primary border-primary/20">
                                  الافتراضية
                                </Badge>
                              )}
                              {/pt-?260/i.test(printer.name) ? (
                                <Badge variant="outline" className="text-[10px] bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20 font-bold">
                                  [طابعة PT-260 بلوتوث - CPCL/TSPL] 🏷️
                                </Badge>
                              ) : printer.isBarcodeCandidate ? (
                                <Badge variant="outline" className="text-[10px] bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20 font-bold">
                                  طابعة باركود 🏷️
                                </Badge>
                              ) : null}
                              {printer.isReceiptCandidate && (
                                <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20 font-bold">
                                  طابعة إيصالات 🧾
                                </Badge>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-muted-foreground">
                            {printer.driver || printer.description || "-"} {printer.port ? `(${printer.port})` : ""}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            {printer.isVirtual ? (
                              <span className="text-muted-foreground">افتراضية (PDF/Document)</span>
                            ) : printer.isBluetooth ? (
                              <span className="text-blue-700 dark:text-blue-300 font-medium">بلوتوث مباشر</span>
                            ) : printer.isUsb ? (
                              <span className="text-emerald-700 dark:text-emerald-400 font-medium">طابعة USB</span>
                            ) : (
                              <span className="text-foreground font-medium">طابعة نظام</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {printer.connected ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
                                <span className="h-2 w-2 rounded-full bg-emerald-500 inline-block" />
                                جاهز (متصل)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/20" title={printer.status}>
                                <span className="h-2 w-2 rounded-full bg-amber-500 inline-block" />
                                {printer.status || "غير متصل"}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-left">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                hidden={printer.isBluetooth}
                                onClick={() => {
                                  handleCustomPrinterChange("receipt_printer", printer.name);
                                  toast({ title: "تم التعيين كطابعة إيصالات", description: printer.name });
                                }}
                                className={`text-[11px] h-7 px-2 ${
                                  form.receipt_printer === printer.name
                                    ? "bg-emerald-500/20 text-emerald-700 font-bold"
                                    : "hover:bg-emerald-500/10 hover:text-emerald-600"
                                }`}
                              >
                                إيصالات (80مم)
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  handleCustomPrinterChange("barcode_printer", printer.name);
                                  toast({ title: "تم التعيين كطابعة باركود", description: printer.name });
                                }}
                                className={`text-[11px] h-7 px-2 ${
                                  form.barcode_printer === printer.name
                                    ? "bg-blue-500/20 text-blue-700 font-bold"
                                    : "hover:bg-blue-500/10 hover:text-blue-600"
                                }`}
                              >
                                باركود
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                hidden={printer.isBluetooth}
                                onClick={() => {
                                  handleCustomPrinterChange("a4_printer", printer.name);
                                  toast({ title: "تم التعيين كطابعة A4", description: printer.name });
                                }}
                                className={`text-[11px] h-7 px-2 ${
                                  form.a4_printer === printer.name
                                    ? "bg-purple-500/20 text-purple-700 font-bold"
                                    : "hover:bg-purple-500/10 hover:text-purple-600"
                                }`}
                              >
                                A4
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
