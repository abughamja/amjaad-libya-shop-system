import { Router } from "express";
import { execFile } from "child_process";
import { requireAuth } from "../middlewares/auth.js";
import path from "path";
import util from "util";
import fs from "fs";
import os from "os";

const execFileAsync = util.promisify(execFile);
const router = Router();

// Locate raw-printer.ps1 in the workspace or desktop-app directory
function getRawPrinterScriptPath(): string {
  const possiblePaths = [
    path.resolve(process.cwd(), "desktop-app/raw-printer.ps1"),
    path.resolve(process.cwd(), "raw-printer.ps1"),
    path.resolve(process.cwd(), "../raw-printer.ps1"),
    path.resolve(process.cwd(), "../desktop-app/raw-printer.ps1"),
    path.resolve(process.cwd(), "../../desktop-app/raw-printer.ps1"),
    path.resolve(process.cwd(), "desktop-app/bundled/raw-printer.ps1"),
    path.resolve(process.cwd(), "desktop-app/bundled/api-server/raw-printer.ps1"),
    path.resolve(process.cwd(), "bundled/raw-printer.ps1"),
    path.resolve(process.cwd(), "bundled/api-server/raw-printer.ps1"),
    path.resolve(process.cwd(), "resources/app/raw-printer.ps1"),
    path.resolve(process.cwd(), "resources/app/bundled/raw-printer.ps1"),
  ];
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) return p;
  }
  return possiblePaths[0];
}

const LABEL_PRINTER = /tsc|barcode|label|xprinter|zebra|gprinter|argox|godex|honeywell|pt-?260|pt260|cpcl|mpt|rongta|goojprt|hm-|comtec/i;

/** Paired Bluetooth devices with a serial port: [{ name, port }] (see desktop-app/raw-printer.ps1) */
async function listBluetoothPorts(): Promise<{ name: string; port: string }[]> {
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", getRawPrinterScriptPath(), "-ListBluetooth"],
      { timeout: 6000 },
    );
    return [].concat(JSON.parse(stdout.trim() || "[]"));
  } catch {
    return [];
  }
}

router.get("/hardware/printers", requireAuth, async (req, res) => {
  try {
    const bluetooth = listBluetoothPorts();
    const psScript = `Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Select-Object Name, PortName, DriverName, Default, WorkOffline | ConvertTo-Json -Depth 2`;

    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      { timeout: 5000 }
    );

    let rawList: any[] = [];
    if (stdout && stdout.trim()) {
      try {
        const parsed = JSON.parse(stdout.trim());
        rawList = Array.isArray(parsed) ? parsed : [parsed];
      } catch (e) {
        console.error("Failed to parse printers JSON from PowerShell:", e);
      }
    }

    // Same rules as withBluetoothPrinters() in desktop-app/main.js
    const ports = await bluetooth;
    const printers: Record<string, unknown>[] = rawList
      .filter((p) => p && p.Name)
      .map((p) => {
        const name = String(p.Name || "").trim();
        const port = String(p.PortName || "").trim();
        const driver = String(p.DriverName || "").trim();
        const isUsb = port.toUpperCase().startsWith("USB");
        const isVirtual =
          port.toUpperCase().includes("PORTPROMPT") ||
          port.toLowerCase().includes("nul:") ||
          /pdf|onenote|xps/i.test(driver);
        const isOffline = Boolean(p.WorkOffline);
        const nameAndDriver = `${name} ${driver}`.toLowerCase();

        const device = ports.find((b) => `${b.port}:`.toUpperCase() === port.toUpperCase());
        const isBarcodeCandidate = LABEL_PRINTER.test(`${nameAndDriver} ${device?.name ?? ""}`);
        const isReceiptCandidate = /pos|80|receipt|thermal|xp|xprinter|epson|bixolon/i.test(
          nameAndDriver
        );

        return {
          id: name,
          name,
          label: device && !name.includes(device.name) ? `${name} — ${device.name}` : name,
          port,
          driver,
          isDefault: Boolean(p.Default),
          isUsb,
          isVirtual,
          connected: !isOffline,
          status: isOffline ? "غير متصل (وضع عدم الاتصال Offline)" : "جاهز للطباعة",
          statusCode: isOffline ? "offline" : "ready",
          description: isVirtual
            ? `طابعة افتراضية (${driver})`
            : `طابعة Windows (${driver} • ${port || "نظام"})`,
          isBarcodeCandidate,
          isReceiptCandidate,
        };
      });

    for (const b of ports.filter((x) => !printers.some((p) => `${x.port}:`.toUpperCase() === String(p.port).toUpperCase()))) {
      printers.push({
        id: `BT:${b.name}`,
        name: `BT:${b.name}`,
        label: `${b.name} (بلوتوث ${b.port})`,
        port: b.port,
        driver: "Bluetooth",
        isDefault: false,
        isUsb: false,
        isVirtual: false,
        isBluetooth: true,
        connected: true,
        status: "مقترنة عبر البلوتوث",
        statusCode: "ready",
        description: `بلوتوث مباشر (${b.port})`,
        isBarcodeCandidate: LABEL_PRINTER.test(b.name),
        isReceiptCandidate: false,
      });
    }

    res.json({ printers });
  } catch (err: any) {
    req.log?.error(err);
    res.json({ printers: [] });
  }
});

async function resolvePrinterName(targetName?: string, isBarcode?: boolean): Promise<string> {
  const cleanTarget = (targetName || "").trim();
  if (cleanTarget.startsWith("BT:")) return cleanTarget;
  try {
    const psScript = `Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Select-Object Name, PortName, DriverName, Default, WorkOffline | ConvertTo-Json -Depth 2`;
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      { timeout: 5000 }
    );
    if (!stdout || !stdout.trim()) return cleanTarget;
    const parsed = JSON.parse(stdout.trim());
    const list: any[] = Array.isArray(parsed) ? parsed : [parsed];
    const allPrinters = list.filter((p) => p && p.Name);
    if (cleanTarget) {
      // 1. Exact match across all printers
      const exact = allPrinters.find((p) => String(p.Name).trim().toLowerCase() === cleanTarget.toLowerCase());
      if (exact) return String(exact.Name).trim();
      // 2. Substring match across all printers
      const sub = allPrinters.find((p) => String(p.Name).toLowerCase().includes(cleanTarget.toLowerCase()));
      if (sub) return String(sub.Name).trim();
    }
    // For auto-fallback: prefer connected (WorkOffline === false) first before falling back to all
    const connected = allPrinters.filter((p) => !p.WorkOffline);
    const pool = connected.length > 0 ? connected : allPrinters;

    if (isBarcode) {
      const barcodeCandidate = pool.find((p) =>
        /pt-?260|pt260|barcode|label|tsc|xprinter|zebra|gprinter|mpt|rongta|cpcl/i.test(
          `${p.Name} ${p.DriverName || ""}`
        )
      );
      // Never the Windows default printer: it is often OneNote or a PDF, which would report success
      // for a label nobody sees
      return barcodeCandidate ? String(barcodeCandidate.Name).trim() : "";
    }
    // Default printer
    const def = pool.find((p) => p.Default) || allPrinters.find((p) => p.Default);
    if (def) return String(def.Name).trim();
    if (pool.length > 0) return String(pool[0].Name).trim();
  } catch (e) {
    // ignore
  }
  return cleanTarget;
}

router.post("/hardware/print-raw", requireAuth, async (req, res) => {
  let tempFilePath: string | null = null;
  try {
    const rawPrinter = req.body.printerName ? String(req.body.printerName).trim() : "";
    const rawPayload = req.body.base64Data || req.body.data;
    let base64Data = rawPayload ? String(rawPayload).trim() : "";
    if (!base64Data && req.body.rawText) {
      base64Data = Buffer.from(String(req.body.rawText), "utf8").toString("base64");
    }
    const docName = req.body.docName || "Amjaad Raw Print";
    const isBarcode = Boolean(req.body.isBarcode || req.body.format === "barcode");

    if (!base64Data) {
      res.status(400).json({ error: "بيانات الطباعة مطلوبة" });
      return;
    }

    const printerName = await resolvePrinterName(rawPrinter, isBarcode);
    if (!printerName) {
      res.status(400).json({ error: "لم يتم العثور على طابعة مناسبة", code: "PRINTER_NOT_FOUND" });
      return;
    }

    const scriptPath = getRawPrinterScriptPath();
    if (!fs.existsSync(scriptPath)) {
      res.status(500).json({ error: "ملف الطباعة المباشرة غير موجود", path: scriptPath });
      return;
    }

    const psArgs = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      scriptPath,
      "-PrinterName",
      printerName,
      "-DocName",
      docName,
    ];

    if (String(base64Data).length > 4000) {
      tempFilePath = path.join(os.tmpdir(), `amjaad_raw_${Date.now()}_${Math.random().toString(36).slice(2)}.b64`);
      fs.writeFileSync(tempFilePath, base64Data, "utf8");
      psArgs.push("-Base64File", tempFilePath);
    } else {
      psArgs.push("-Base64Data", base64Data);
    }

    const { stdout, stderr } = await execFileAsync(
      "powershell.exe",
      psArgs,
      { timeout: printerName.startsWith("BT:") ? 40000 : 10000 }
    );

    if (stderr && stderr.trim()) {
      console.warn("Raw print stderr:", stderr);
    }

    let parsedResult: { success: boolean; error?: string } = { success: true };
    try {
      if (stdout && stdout.trim()) {
        parsedResult = JSON.parse(stdout.trim());
      }
    } catch (e) {
      // ignore
    }

    if (parsedResult.success === false) {
      res.status(502).json({ error: "لم تستقبل الطابعة أمر الطباعة", code: parsedResult.error || "PRINT_FAILED" });
      return;
    }
    res.json({ success: true, printer: printerName, result: parsedResult });
  } catch (err: any) {
    res.status(500).json({ error: "فشل إرسال أمر الطباعة المباشرة", details: err.message });
  } finally {
    if (tempFilePath && fs.existsSync(tempFilePath)) {
      try {
        fs.unlinkSync(tempFilePath);
      } catch {
        // ignore
      }
    }
  }
});

router.post("/hardware/print-test", requireAuth, async (req, res) => {
  let tempFilePath: string | null = null;
  try {
    const { printerName: rawPrinter, format, protocol } = req.body;
    console.log(`[TEST PRINT] Requested format: ${format} on printer: ${rawPrinter}`);
    const isBarcode = format === "barcode";
    const printerName = await resolvePrinterName(rawPrinter, isBarcode);

    if (!printerName) {
      res.status(400).json({ error: "لم يتم العثور على طابعة للاختبار" });
      return;
    }

    const scriptPath = getRawPrinterScriptPath();
    if (!fs.existsSync(scriptPath)) {
      res.status(500).json({ error: "ملف الطباعة المباشرة غير موجود", path: scriptPath });
      return;
    }

    let rawCmd = "";
    const proto = String(protocol || "").toLowerCase();
    const modWidth = Math.max(1, Math.min(2, Number(req.body.moduleWidth || 2)));
    const toneVal = req.body.tone !== undefined ? Number(req.body.tone) : -15;
    const densityVal = req.body.density !== undefined ? Number(req.body.density) : 4;

    const bX = Math.max(16, Math.floor((320 - 95 * modWidth) / 2));

    if (isBarcode) {
      if (proto === "tspl") {
        rawCmd =
          `SIZE 40 mm, 30 mm\r\n` +
          `GAP 2 mm, 0 mm\r\n` +
          `DENSITY ${densityVal}\r\n` +
          `DIRECTION 1\r\n` +
          `CLS\r\n` +
          `TEXT 72,20,"3",0,1,1,"AMJAAD TEST"\r\n` +
          `BARCODE ${bX},55,"EAN13",70,1,0,${modWidth},${modWidth},"200123456789"\r\n` +
          `PRINT 1,1\r\n`;
      } else {
        // Default CPCL - 12-digit EAN-13 base per CPCL spec, centered title with explicit width and LEFT reset
        rawCmd =
          `! 0 200 200 240 1\r\n` +
          `PAGE-WIDTH 320\r\n` +
          `PW 320\r\n` +
          `TONE ${toneVal}\r\n` +
          `CENTER 320\r\n` +
          `TEXT 7 0 0 15 AMJAAD TEST\r\n` +
          `LEFT\r\n` +
          `BARCODE-TEXT 7 0 5\r\n` +
          `BARCODE EAN13 ${modWidth} 1 70 ${bX} 50 200123456789\r\n` +
          `FORM\r\n` +
          `PRINT\r\n`;
      }
    } else {
      // ESC/POS receipt
      rawCmd = "\x1B@\x1Ba\x01\x1BE\x01AMJAAD TEST\x1BE\x00\nPrinter: " + printerName + "\n\n\n\x1Bd\x03\x1Bm";
    }

    const b64 = Buffer.from(rawCmd, "ascii").toString("base64");
    const psArgs = [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      scriptPath,
      "-PrinterName",
      printerName,
      "-DocName",
      "Amjaad Hardware Test",
    ];

    if (b64.length > 4000) {
      tempFilePath = path.join(os.tmpdir(), `amjaad_test_${Date.now()}_${Math.random().toString(36).slice(2)}.b64`);
      fs.writeFileSync(tempFilePath, b64, "utf8");
      psArgs.push("-Base64File", tempFilePath);
    } else {
      psArgs.push("-Base64Data", b64);
    }

    await execFileAsync("powershell.exe", psArgs, { timeout: 8000 });

    res.json({ success: true, message: `تم إرسال أمر التجربة بنجاح إلى ${printerName}` });
  } catch (err: any) {
    res.status(500).json({ error: "فشل إرسال الطباعة التجريبية", details: err.message });
  } finally {
    if (tempFilePath && fs.existsSync(tempFilePath)) {
      try {
        fs.unlinkSync(tempFilePath);
      } catch {
        // ignore
      }
    }
  }
});

// --- RS-232 Serial Scale Support ---
export function parseScaleWeight(rawText: string): { weightKg: number; isStable: boolean; raw: string } {
  const clean = rawText.trim();
  const isStable = !/US|UNSTABLE|M/i.test(clean);
  const match = clean.match(/([-+]?\s*\d+(?:\.\d+)?)\s*(kg|g|grm)?/i);
  if (!match) {
    return { weightKg: 0, isStable: false, raw: clean };
  }
  let val = parseFloat(match[1].replace(/\s+/g, ""));
  if (isNaN(val)) val = 0;
  const unit = (match[2] || "kg").toLowerCase();
  if (unit === "g" || unit === "grm") {
    val = val / 1000;
  }
  return { weightKg: Math.round(val * 1000) / 1000, isStable, raw: clean };
}

router.get("/hardware/scale/ports", requireAuth, async (req, res) => {
  try {
    const psScript = `[System.IO.Ports.SerialPort]::GetPortNames() | ConvertTo-Json`;
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      { timeout: 3000 }
    );
    let ports: string[] = [];
    if (stdout && stdout.trim()) {
      try {
        const parsed = JSON.parse(stdout.trim());
        ports = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        ports = stdout.trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      }
    }
    res.json({ success: true, ports });
  } catch (err: any) {
    res.json({ success: true, ports: [] });
  }
});

router.post("/hardware/scale/read", requireAuth, async (req, res) => {
  await handleScaleRead(req, res);
});

router.all("/hardware/scale-weight", requireAuth, async (req, res) => {
  await handleScaleRead(req, res);
});

async function handleScaleRead(req: any, res: any) {
  const portName = String(req.body?.portName || req.query?.portName || "").trim();
  const parsedBaud = Number(req.body?.baudRate || req.query?.baudRate) || 9600;
  const baudRate = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].includes(parsedBaud) ? parsedBaud : 9600;
  const timeoutMs = Math.min(5000, Math.max(500, Number(req.body?.timeoutMs || req.query?.timeoutMs) || 1500));

  const safePortRegex = /^(COM\d{1,3}|\/dev\/tty[A-Za-z0-9._-]+)$/i;
  if (portName && !safePortRegex.test(portName)) {
    res.status(400).json({ error: "اسم المنفذ التسلسلي غير صالح (مثل COM3)", weightKg: 0 });
    return;
  }

  try {
    let targetPort = portName;
    if (!targetPort) {
      const { stdout: portOut } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-Command", "[System.IO.Ports.SerialPort]::GetPortNames() | Select-Object -First 1"],
        { timeout: 2000 }
      );
      targetPort = (portOut || "").trim();
    }

    if (!targetPort) {
      res.status(404).json({ error: "لم يتم العثور على أي منفذ تسلسلي (COM Port) متصل بالميزان", weightKg: 0 });
      return;
    }

    if (!safePortRegex.test(targetPort)) {
      res.status(400).json({ error: "المنفذ التسلسلي المكتشف غير صالح", weightKg: 0 });
      return;
    }

    const psScript = `
      $portName = "${targetPort}"
      $baud = ${baudRate}
      $to = ${timeoutMs}
      $sp = New-Object System.IO.Ports.SerialPort $portName, $baud, [System.IO.Ports.Parity]::None, 8, [System.IO.Ports.StopBits]::One
      $sp.ReadTimeout = $to
      $sp.WriteTimeout = 1000
      try {
        $sp.Open()
        $sp.DiscardInBuffer()
        $sp.Write("W\`r\`n")
        Start-Sleep -Milliseconds 150
        $line = ""
        try {
          $line = $sp.ReadLine()
        } catch {
          $count = $sp.BytesToRead
          if ($count -gt 0) {
            $buf = New-Object byte[] $count
            [void]$sp.Read($buf, 0, $count)
            $line = [System.Text.Encoding]::ASCII.GetString($buf)
          }
        }
        $line.Trim()
      } finally {
        if ($sp.IsOpen) { $sp.Close() }
      }
    `;

    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      { timeout: timeoutMs + 2500 }
    );

    const raw = (stdout || "").trim();
    const parsed = parseScaleWeight(raw);

    res.json({
      success: true,
      port: targetPort,
      raw,
      weightKg: parsed.weightKg,
      isStable: parsed.isStable,
      unit: "kg",
    });
  } catch (err: any) {
    res.status(500).json({
      error: "فشل قراءة الوزن من الميزان التسلسلي",
      details: err.message,
      weightKg: 0,
    });
  }
}

export default router;
