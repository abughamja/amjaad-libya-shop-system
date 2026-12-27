const { app, BrowserWindow, ipcMain, net, shell } = require("electron");
const path = require("path");
const { spawn, execFile } = require("child_process");
const util = require("util");
const execFileAsync = util.promisify(execFile);
const http = require("http");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { createUpdater } = require("./updater.js");

let mainWindow;
let backendProcess;
let isQuitting = false;
const backendRestarts = [];

const isDev = process.env.NODE_ENV !== "production" && !app.isPackaged;

// Ensure only a single instance of the desktop application runs
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// Shop data (database, backups, logs) lives in the per-user data folder, not next to
// the exe, so it survives app updates/reinstalls and never needs admin write access.
// The folder name is fixed so it never depends on which packager produced the build.
function getDataDir() {
  // AMJAAD_DATA_DIR overrides it (portable installs, isolated testing)
  const dir = process.env.AMJAAD_DATA_DIR || path.join(app.getPath("appData"), "Amjaad Sales System");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Proves to the local server that a request comes from this app: the phone link brings strangers' requests
// from the same address. Kept in a file so that a server left over from the last start still knows it.
let desktopKey;
function getDesktopKey() {
  if (desktopKey) return desktopKey;
  const file = path.join(getDataDir(), "desktop.key");
  try {
    const saved = fs.readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{64}$/.test(saved)) return (desktopKey = saved);
  } catch (e) { }
  desktopKey = crypto.randomBytes(32).toString("hex");
  try {
    fs.writeFileSync(file, desktopKey);
  } catch (e) {
    logMainError("Desktop key not saved", e);
  }
  return desktopKey;
}

// One-time move of a database left next to the exe by older versions. The old files
// are copied, not deleted, so they stay as a fallback until the shop confirms the move.
function migrateLegacyDataDir(dataDir) {
  const legacyDir = path.dirname(app.getPath("exe"));
  const dbName = "local_database.sqlite";
  const legacyDb = path.join(legacyDir, dbName);
  const newDb = path.join(dataDir, dbName);
  if (legacyDir === dataDir || fs.existsSync(newDb)) return null;
  if (!fs.existsSync(legacyDb) || fs.statSync(legacyDb).size === 0) return null;

  for (const suffix of ["", "-wal", "-shm"]) {
    const src = legacyDb + suffix;
    if (fs.existsSync(src)) fs.copyFileSync(src, newDb + suffix);
  }
  const legacyBackups = path.join(legacyDir, "backups");
  if (fs.existsSync(legacyBackups)) {
    fs.cpSync(legacyBackups, path.join(dataDir, "backups"), { recursive: true, force: false });
  }
  return `Copied existing database from ${legacyDb} to ${newDb}\n`;
}

// The shop's log is capped: past 5 MB the file becomes backend-debug.old.log (replacing the
// previous one), so a PC left running for years never fills its disk.
const LOG_MAX_BYTES = 5 * 1024 * 1024;
function appendLog(file, text) {
  try {
    if (fs.statSync(file).size > LOG_MAX_BYTES) fs.renameSync(file, file.replace(/\.log$/, ".old.log"));
  } catch (e) { }
  fs.appendFileSync(file, text);
}

// Main-process errors go to the shop's log instead of killing the app mid-sale.
function logMainError(label, err) {
  try {
    const line = `[${new Date().toISOString()}] ${label}: ${err && err.stack ? err.stack : err}\n`;
    appendLog(path.join(getDataDir(), "backend-debug.log"), line);
  } catch (e) { }
  console.error(label, err);
}
process.on("uncaughtException", (err) => logMainError("Main uncaught exception", err));
process.on("unhandledRejection", (reason) => logMainError("Main unhandled rejection", reason));

// Helper to locate raw-printer.ps1 portably across dev and packaged distributions
function getRawPrinterScriptPath() {
  const candidates = [
    path.join(__dirname, "raw-printer.ps1"),
    path.join(__dirname, "bundled", "raw-printer.ps1"),
    path.join(app.getAppPath(), "raw-printer.ps1"),
    path.join(process.resourcesPath || "", "app", "raw-printer.ps1"),
    path.resolve(process.cwd(), "desktop-app/raw-printer.ps1"),
    path.resolve(process.cwd(), "resources/app/raw-printer.ps1"),
    path.join(path.dirname(app.getPath("exe")), "resources", "app", "raw-printer.ps1"),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return path.join(__dirname, "raw-printer.ps1");
}

async function sendRawPrint(printerName, base64Data, docName = "Amjaad Raw Print") {
  if (!printerName || !base64Data) return { success: false, error: "Printer name and data required" };
  const scriptPath = getRawPrinterScriptPath();
  let tempFilePath = null;
  try {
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

    // Connecting to a Bluetooth printer takes a few seconds
    const { stdout } = await execFileAsync("powershell.exe", psArgs, { timeout: printerName.startsWith("BT:") ? 40000 : 10000 });
    try {
      return JSON.parse(stdout.trim());
    } catch (e) {
      return { success: true };
    }
  } catch (err) {
    return { success: false, error: err.message };
  } finally {
    if (tempFilePath) {
      try { fs.unlinkSync(tempFilePath); } catch (e) { }
    }
  }
}

const LABEL_PRINTER = /tsc|barcode|label|xprinter|zebra|gprinter|argox|godex|honeywell|pt-?260|cpcl|mpt|rongta|goojprt|hm-/i;

/** Paired Bluetooth devices with a serial port: [{ name, port }] (see raw-printer.ps1) */
async function listBluetoothPorts() {
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", getRawPrinterScriptPath(), "-ListBluetooth"],
      { timeout: 6000 },
    );
    return [].concat(JSON.parse(stdout.trim() || "[]"));
  } catch (e) {
    console.warn("Bluetooth port list failed:", e.message);
    return [];
  }
}

/**
 * Adds Bluetooth printers to the Windows printers. A Windows printer on a Bluetooth port is recognised
 * by the device behind it, because Windows often calls it only "Generic / Text Only".
 */
function withBluetoothPrinters(printers, ports) {
  const onPort = (port) => ports.find((b) => `${b.port}:`.toUpperCase() === String(port).toUpperCase());
  const list = printers.map((p) => {
    const device = onPort(p.port);
    if (!device) return p;
    return {
      ...p,
      label: p.name.includes(device.name) ? p.name : `${p.name} — ${device.name}`,
      isBarcodeCandidate: p.isBarcodeCandidate || LABEL_PRINTER.test(device.name),
    };
  });
  for (const b of ports.filter((x) => !printers.some((p) => onPort(p.port) === x))) {
    list.push({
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
  return list;
}

// Convert BGRA buffer from capturePage to 1-bit packed monochrome buffer
// Handles Windows display scaling (DPI stride protection) and threshold tuning (anti-bleed)
function bgraToMono(bgra, width, height, threshold = 96) {
  const widthBytes = Math.ceil(width / 8);
  const mono = Buffer.alloc(widthBytes * height, 0);

  // Calculate actual row stride in bytes to prevent diagonal skew from Windows display scaling
  let actualStride = width * 4;
  if (bgra.length >= width * height * 4) {
    actualStride = Math.floor(bgra.length / height);
    actualStride = Math.floor(actualStride / 4) * 4;
  }

  for (let y = 0; y < height; y++) {
    const rowOffset = y * actualStride;
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x * 4;
      if (idx + 3 >= bgra.length) break;
      const b = bgra[idx], g = bgra[idx + 1], r = bgra[idx + 2], a = bgra[idx + 3];
      // Only pixels with high opacity and dark luminance count as black
      const lum = a < 128 ? 255 : (0.299 * r + 0.587 * g + 0.114 * b);
      if (lum < threshold) {
        const byteIdx = y * widthBytes + Math.floor(x / 8);
        mono[byteIdx] |= (1 << (7 - (x % 8)));
      }
    }
  }
  return mono;
}

// Setup IPC handlers for printer discovery and silent printing
ipcMain.handle("get-printers", async (event) => {
  try {
    const bluetooth = listBluetoothPorts();
    // 1. Get native Chromium printers first
    const sender = event?.sender || (mainWindow && mainWindow.webContents);
    let nativePrinters = [];
    if (sender && typeof sender.getPrintersAsync === "function") {
      try {
        nativePrinters = await sender.getPrintersAsync();
      } catch (e) {
        console.warn("sender.getPrintersAsync failed:", e);
      }
    }

    // 2. Query Windows CIM for detailed ports, drivers, and status
    let cimDetails = {};
    try {
      const psScript = `Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Select-Object Name, PortName, DriverName, Default, WorkOffline | ConvertTo-Json -Depth 2`;
      const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript], { timeout: 4000 });
      if (stdout && stdout.trim()) {
        const parsed = JSON.parse(stdout.trim());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of arr) {
          if (item && item.Name) {
            cimDetails[item.Name.toLowerCase()] = item;
          }
        }
      }
    } catch (e) {
      console.warn("CIM query optional error:", e.message);
    }

    // 3. Merge native printers with CIM details
    let combined = [];
    if (nativePrinters.length > 0) {
      combined = nativePrinters.map((p) => {
        const cim = cimDetails[p.name.toLowerCase()] || {};
        const port = cim.PortName || "";
        const driver = cim.DriverName || p.displayName || p.name;
        const isUsb = port.toUpperCase().startsWith("USB");
        const isVirtual = port.includes("PORTPROMPT") || port.includes("nul:") || /pdf|onenote|xps/i.test(driver);
        const isOffline = cim.WorkOffline === true;

        const nameAndDriver = `${p.name} ${driver}`.toLowerCase();
        const isBarcodeCandidate = /tsc|barcode|label|xprinter|zebra|gprinter|argox|godex|honeywell|pt-?260|cpcl|mpt|rongta|goojprt|hm-/i.test(nameAndDriver);
        const isReceiptCandidate = /pos|80|receipt|thermal|xp|xprinter|epson|bixolon/i.test(nameAndDriver);

        return {
          id: p.name,
          name: p.name,
          port,
          driver,
          isDefault: Boolean(p.isDefault || cim.Default),
          isUsb,
          isVirtual,
          connected: !isOffline,
          status: isOffline ? "غير متصل (وضع عدم الاتصال Offline)" : "جاهز للطباعة",
          statusCode: isOffline ? "offline" : "ready",
          description: isVirtual ? `طابعة افتراضية (${driver})` : `طابعة Windows (${driver} • ${port || "نظام"})`,
          isBarcodeCandidate,
          isReceiptCandidate,
        };
      });
    } else {
      // Fallback: If nativePrinters was empty, construct from CIM details directly
      combined = Object.values(cimDetails).map((item) => {
        const port = item.PortName || "";
        const driver = item.DriverName || item.Name;
        const isUsb = port.toUpperCase().startsWith("USB");
        const isVirtual = port.includes("PORTPROMPT") || port.includes("nul:") || /pdf|onenote|xps/i.test(driver);
        const isOffline = item.WorkOffline === true;
        const nameAndDriver = `${item.Name} ${driver}`.toLowerCase();
        const isBarcodeCandidate = /tsc|barcode|label|xprinter|zebra|gprinter|argox|godex|honeywell|pt-?260|cpcl|mpt|rongta|goojprt|hm-/i.test(nameAndDriver);
        const isReceiptCandidate = /pos|80|receipt|thermal|xp|xprinter|epson|bixolon/i.test(nameAndDriver);

        return {
          id: item.Name,
          name: item.Name,
          port,
          driver,
          isDefault: Boolean(item.Default),
          isUsb,
          isVirtual,
          connected: !isOffline,
          status: isOffline ? "غير متصل (وضع عدم الاتصال Offline)" : "جاهز للطباعة",
          statusCode: isOffline ? "offline" : "ready",
          description: isVirtual ? `طابعة افتراضية (${driver})` : `طابعة Windows (${driver} • ${port || "نظام"})`,
          isBarcodeCandidate,
          isReceiptCandidate,
        };
      });
    }

    return { success: true, printers: withBluetoothPrinters(combined, await bluetooth) };
  } catch (err) {
    console.error("get-printers handler error:", err);
    return { success: false, printers: [], error: err.message };
  }
});

ipcMain.handle("read-scale-weight", async (event, args = {}) => {
  return handleElectronScaleRead(args);
});

ipcMain.handle("scale-read-weight", async (event, args = {}) => {
  return handleElectronScaleRead(args);
});

ipcMain.handle("scale-get-ports", async () => {
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "[System.IO.Ports.SerialPort]::GetPortNames() | ConvertTo-Json"],
      { timeout: 3000 }
    );
    let ports = [];
    if (stdout && stdout.trim()) {
      try {
        const parsed = JSON.parse(stdout.trim());
        ports = Array.isArray(parsed) ? parsed : [parsed];
      } catch (e) {
        ports = stdout.trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      }
    }
    return { success: true, ports };
  } catch (err) {
    return { success: false, ports: [], error: err.message };
  }
});

async function handleElectronScaleRead(args) {
  const portName = String(args.portName || "").trim();
  const baudRate = Number(args.baudRate) || 9600;
  const timeoutMs = Math.min(5000, Math.max(500, Number(args.timeoutMs) || 1500));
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
    if (!targetPort) return { success: false, error: "No COM ports found", weightKg: 0 };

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
    const match = raw.match(/([-+]?\s*\d+(?:\.\d+)?)\s*(kg|g|grm)?/i);
    let val = match ? parseFloat(match[1].replace(/\s+/g, "")) : 0;
    if (isNaN(val)) val = 0;
    const unit = (match && match[2] ? match[2] : "kg").toLowerCase();
    if (unit === "g" || unit === "grm") val = val / 1000;
    const isStable = !/US|UNSTABLE/i.test(raw);

    return {
      success: true,
      port: targetPort,
      raw,
      weightKg: Math.round(val * 1000) / 1000,
      isStable,
      unit: "kg",
    };
  } catch (err) {
    return { success: false, error: err.message, weightKg: 0 };
  }
}

  async function executeSilentPrint(senderArg, args = {}) {
    const {
      printerName,
      htmlContent,
      format,
      labelWidth,
      labelHeight,
      copies,
      protocol,
      barcode,
      barcodeType,
      symbology,
      productName,
      priceText,
      storeName,
      mode,
      printMode,
      moduleWidth,
      tone,
      density,
      speed,
      thermalHeat,
      paperAlignment,
      offsetMm,
      bwr,
      autoCut,
    } = args || {};
    return new Promise(async (resolve) => {
      let win = null;
      const restoreMainFocus = () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          try {
            mainWindow.focus();
            if (mainWindow.webContents) {
              mainWindow.webContents.focus();
            }
          } catch (e) { }
        }
      };

      try {
        const numCopies = Math.max(1, Number(copies || 1));
        const lw = Number(labelWidth) || 40;
        const lh = Number(labelHeight) || 30;

        // 1. Resolve matching printer
        const sender = senderArg || (mainWindow && mainWindow.webContents);
        let sysPrinters = [];
        if (sender && typeof sender.getPrintersAsync === "function") {
          try {
            sysPrinters = await sender.getPrintersAsync();
          } catch (e) { }
        }

        let matched = null;
        if (printerName) {
          matched = sysPrinters.find(
            (p) =>
              p.name.toLowerCase() === printerName.toLowerCase() ||
              p.name.toLowerCase().includes(printerName.toLowerCase()) ||
              printerName.toLowerCase().includes(p.name.toLowerCase())
          );
        }

        // If no matching printer specified or found, auto-target candidate printer for this format
        if (!matched) {
          if (format === "barcode") {
            matched = sysPrinters.find((p) =>
              /tsc|barcode|label|xprinter|zebra|gprinter|argox|godex|honeywell|pt-?260|cpcl|mpt|rongta|goojprt|hm-/i.test(p.name)
            );
          } else if (format === "receipt") {
            matched =
              sysPrinters.find((p) => /xp-80|pos-80|receipt|thermal|80mm/i.test(p.name)) ||
              sysPrinters.find((p) => p.isDefault);
          }
        }

        const targetDevice = matched ? matched.name : (printerName || undefined);
        const targetDriverOrName = ((matched ? matched.name : "") + " " + (printerName || "")).toLowerCase();
        const isBarcodeDevice = /tsc|barcode|label|xprinter|zebra|gprinter|argox|godex|honeywell|pt-?260|cpcl|mpt|rongta|goojprt|hm-/i.test(targetDriverOrName);
        const isReceiptDevice = /pos|80|receipt|thermal|xp-80|pos-80/i.test(targetDriverOrName);

        // Protocol resolution: "cpcl" | "tspl" | "escpos" | "gdi" | "auto"
        const selectedProtocol = String(protocol || "auto").trim().toLowerCase();
        let effectiveProtocol = selectedProtocol;

        if (effectiveProtocol === "auto") {
          if (format === "barcode") {
            if (/pt-?260|cpcl|mpt|rongta|goojprt|hm-|zebra/i.test(targetDriverOrName)) {
              effectiveProtocol = "cpcl";
            } else if (/tsc|gprinter|argox|godex/i.test(targetDriverOrName)) {
              effectiveProtocol = "tspl";
            } else if (/pos|80|receipt|thermal|xp-80|pos-80/i.test(targetDriverOrName)) {
              effectiveProtocol = "escpos";
            } else {
              // Default to CPCL as requested for barcode label printers
              effectiveProtocol = "cpcl";
            }
          } else {
            effectiveProtocol = "gdi";
          }
        }

        const effectivePrintMode = String(printMode || mode || "auto").trim().toLowerCase();
        const isHardwareMode = effectivePrintMode === "hardware" || effectivePrintMode === "firmware";
        const cleanBarcode = String(barcode || "").trim();
        const effectiveSymbology = String(symbology || barcodeType || "auto").trim().toLowerCase();
        const isEan13 = effectiveSymbology === "ean13" || (effectiveSymbology === "auto" && cleanBarcode.length === 13 && /^\d+$/.test(cleanBarcode));
        const bWidth = Number(moduleWidth) === 1 ? 1 : (Number(moduleWidth) === 3 ? 3 : 2);
        const isBwr = Boolean(bwr);
        // Anti-bleed threshold: if 1-dot narrow or BWR enabled, reduce threshold to 75 to shave blurred borders
        const bThreshold = (bWidth === 1 || isBwr) ? 75 : 90;

        // Thermal feed speed: default 2 (slower feed = deep, rich jet-black thermal contrast)
        const effSpeed = (Number(speed) === 3) ? 3 : (Number(speed) === 1 ? 1 : 2);

        // Thermal head burn / darkness control (TONE for CPCL, DENSITY for TSPL)
        let effTone = 8;
        if (tone !== undefined && tone !== null && !isNaN(Number(tone))) {
          effTone = Number(tone);
        } else if (thermalHeat === "low") {
          effTone = -5;
        } else if (thermalHeat === "high") {
          effTone = 18;
        } else {
          // default "normal" in v4
          effTone = 8;
        }
        effTone = Math.max(-99, Math.min(99, effTone));

        let effDensity = 9;
        if (density !== undefined && density !== null && !isNaN(Number(density))) {
          effDensity = Number(density);
        } else if (thermalHeat === "low") {
          effDensity = 6;
        } else if (thermalHeat === "high") {
          effDensity = 12;
        } else {
          // default "normal" in v4
          effDensity = 9;
        }
        effDensity = Math.max(1, Math.min(15, effDensity));

        // 2. High-precision CPCL RAW printing (for PT260, Zebra, Rongta, and mobile/label printers)
        if (format === "barcode" && effectiveProtocol === "cpcl" && targetDevice) {
          const wDots = Math.round(lw * 8); // 203 DPI = 8 dots/mm
          const hDots = Math.round(lh * 8);

          // Paper alignment & horizontal offset for CPCL (PT-260 48mm/384-dot head vs 40mm/320-dot label)
          let cpclXOffset = 0;
          let cpclPageWidth = wDots;
          const effAlignment = String(paperAlignment || "center").trim().toLowerCase();
          const effOffsetMm = Number(offsetMm) || 0;
          const headDots = 384; // Standard 48mm / 2-inch thermal printhead (PT-260, Rongta, Zebra mobile)

          if (wDots < headDots && effAlignment === "center") {
            const baseCenter = Math.floor((headDots - wDots) / 2);
            cpclXOffset = Math.max(0, baseCenter + Math.round(effOffsetMm * 8));
            cpclPageWidth = Math.max(headDots, wDots + cpclXOffset);
          } else if (effAlignment === "right" && wDots < headDots) {
            const baseRight = headDots - wDots;
            cpclXOffset = Math.max(0, baseRight + Math.round(effOffsetMm * 8));
            cpclPageWidth = Math.max(headDots, wDots + cpclXOffset);
          } else if (effOffsetMm !== 0) {
            cpclXOffset = Math.max(0, Math.round(effOffsetMm * 8));
            cpclPageWidth = Math.max(wDots, wDots + cpclXOffset);
          }

          // Pure hardware barcode CPCL command if requested or if no HTML content provided
          if ((isHardwareMode || !htmlContent) && cleanBarcode) {
            const bHeight = Math.min(100, Math.max(50, hDots - 70));
            const symbolDots = isEan13 ? (95 * bWidth) : (cleanBarcode.length * 8 * bWidth);
            const bX = Math.max(16, Math.floor((wDots - symbolDots) / 2)) + cpclXOffset;
            const bY = 25;
            const bType = isEan13 ? "EAN13" : "128";
            // For CPCL hardware EAN-13, pass 12 data digits per CPCL spec so printer computes check digit without double-appending
            const cpclBarcodeData = (bType === "EAN13" && cleanBarcode.length === 13) ? cleanBarcode.slice(0, 12) : cleanBarcode;
            const cpclString =
              `! 0 200 200 ${hDots} ${numCopies}\r\n` +
              `PAGE-WIDTH ${cpclPageWidth}\r\n` +
              `PW ${cpclPageWidth}\r\n` +
              `SPEED ${effSpeed}\r\n` +
              `TONE ${effTone}\r\n` +
              `BARCODE-TEXT 7 0 5\r\n` +
              `BARCODE ${bType} ${bWidth} 1 ${bHeight} ${bX} ${bY} ${cpclBarcodeData}\r\n` +
              `FORM\r\n` +
              `PRINT\r\n`;

            const payload = Buffer.from(cpclString, "ascii");
            const res = await sendRawPrint(targetDevice, payload.toString("base64"), "Barcode CPCL HW");
            restoreMainFocus();
            return resolve({ success: res.success !== false, deviceName: targetDevice, native: "cpcl" });
          }

          if (htmlContent) {
            win = new BrowserWindow({
              show: false,
              width: wDots,
              height: hDots,
              backgroundColor: "#ffffff",
              useContentSize: true,
              webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                zoomFactor: 1.0,
              },
            });

            const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`;
            await win.loadURL(dataUrl);
            try {
              await win.webContents.insertCSS(`
                html, body { margin: 0 !important; padding: 0 !important; width: ${wDots}px !important; height: ${hDots}px !important; overflow: hidden !important; background: #fff !important; }
                .barcode-svg svg { width: auto !important; max-width: 90% !important; margin: 0 auto !important; shape-rendering: crispEdges !important; }
              `);
            } catch (e) { }
            await new Promise((r) => setTimeout(r, 120));

            // Force exact 1:1 scale factor and capture
            win.webContents.setZoomFactor(1.0);
            const rawImage = await win.webContents.capturePage({ x: 0, y: 0, width: wDots, height: hDots });
            const image = (rawImage.getSize().width === wDots && rawImage.getSize().height === hDots)
              ? rawImage
              : rawImage.resize({ width: wDots, height: hDots, quality: "best" });

            const bitmapBuf = image.toBitmap();
            const monoBytes = bgraToMono(bitmapBuf, wDots, hDots, bThreshold);
            const widthBytes = Math.ceil(wDots / 8);
            const hexData = monoBytes.toString("hex").toUpperCase();

            const cpclString =
              `! 0 200 200 ${hDots} ${numCopies}\r\n` +
              `PAGE-WIDTH ${cpclPageWidth}\r\n` +
              `PW ${cpclPageWidth}\r\n` +
              `SPEED ${effSpeed}\r\n` +
              `TONE ${effTone}\r\n` +
              `EG ${widthBytes} ${hDots} ${cpclXOffset} 0 ${hexData}\r\n` +
              `FORM\r\n` +
              `PRINT\r\n`;

            const payload = Buffer.from(cpclString, "ascii");
            const res = await sendRawPrint(targetDevice, payload.toString("base64"), "Barcode CPCL");

            try { if (win) win.close(); } catch (e) { }
            restoreMainFocus();
            return resolve({ success: res.success !== false, deviceName: targetDevice, native: "cpcl" });
          }
        }

        // 3. High-precision TSPL RAW printing for dedicated barcode label printers (TSC, Xprinter)
        if (format === "barcode" && effectiveProtocol === "tspl" && targetDevice) {
          const wDots = Math.round(lw * 8); // 203 DPI = 8 dots/mm
          const hDots = Math.round(lh * 8);

          // Pure hardware barcode TSPL command if requested or if no HTML content provided
          if ((isHardwareMode || !htmlContent) && cleanBarcode) {
            const bHeight = Math.min(100, Math.max(50, hDots - 70));
            const symbolDots = isEan13 ? (95 * bWidth) : (cleanBarcode.length * 8 * bWidth);
            const bX = Math.max(16, Math.floor((wDots - symbolDots) / 2));
            const bY = 25;
            const bType = isEan13 ? "EAN13" : "128";
            // For TSPL hardware EAN-13, pass 12 data digits per TSPL2 spec so printer computes check digit automatically
            const tsplBarcodeData = (bType === "EAN13" && cleanBarcode.length === 13) ? cleanBarcode.slice(0, 12) : cleanBarcode;
            const tsplCmd =
              `SIZE ${lw} mm, ${lh} mm\r\n` +
              `GAP 2 mm, 0 mm\r\n` +
              `SPEED ${effSpeed}\r\n` +
              `DENSITY ${effDensity}\r\n` +
              `DIRECTION 1\r\n` +
              `REFERENCE 0,0\r\n` +
              `CLS\r\n` +
              `BARCODE ${bX},${bY},"${bType}",${bHeight},1,0,${bWidth},${bWidth},"${tsplBarcodeData}"\r\n` +
              `PRINT ${numCopies},1\r\n`;

            const payload = Buffer.from(tsplCmd, "ascii");
            const res = await sendRawPrint(targetDevice, payload.toString("base64"), "Barcode TSPL HW");
            restoreMainFocus();
            return resolve({ success: res.success !== false, deviceName: targetDevice, native: "tspl" });
          }

          if (htmlContent) {
            win = new BrowserWindow({
              show: false,
              width: wDots,
              height: hDots,
              backgroundColor: "#ffffff",
              useContentSize: true,
              webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                zoomFactor: 1.0,
              },
            });

            const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`;
            await win.loadURL(dataUrl);
            try {
              await win.webContents.insertCSS(`
                html, body { margin: 0 !important; padding: 0 !important; width: ${wDots}px !important; height: ${hDots}px !important; overflow: hidden !important; background: #fff !important; }
                .barcode-svg svg { width: auto !important; max-width: 90% !important; margin: 0 auto !important; shape-rendering: crispEdges !important; }
              `);
            } catch (e) { }
            await new Promise((r) => setTimeout(r, 120));

            // Force exact 1:1 scale factor and capture
            win.webContents.setZoomFactor(1.0);
            const rawImage = await win.webContents.capturePage({ x: 0, y: 0, width: wDots, height: hDots });
            const image = (rawImage.getSize().width === wDots && rawImage.getSize().height === hDots)
              ? rawImage
              : rawImage.resize({ width: wDots, height: hDots, quality: "best" });

            const bitmapBuf = image.toBitmap();
            const monoBytes = bgraToMono(bitmapBuf, wDots, hDots, bThreshold);
            const widthBytes = Math.ceil(wDots / 8);

            // Invert bits for TSPL BITMAP (In TSPL2, 0 = black printed dot, 1 = white unprinted space)
            const tsplMonoBytes = Buffer.allocUnsafe(monoBytes.length);
            for (let i = 0; i < monoBytes.length; i++) {
              tsplMonoBytes[i] = ~monoBytes[i] & 0xFF;
            }

            const tsplHeader = Buffer.from(
              `SIZE ${lw} mm, ${lh} mm\r\n` +
              `GAP 2 mm, 0 mm\r\n` +
              `SPEED ${effSpeed}\r\n` +
              `DENSITY ${effDensity}\r\n` +
              `DIRECTION 1\r\n` +
              `REFERENCE 0,0\r\n` +
              `CLS\r\n` +
              `BITMAP 0,0,${widthBytes},${hDots},0,`,
              "ascii"
            );
            const tsplFooter = Buffer.from(`\r\nPRINT ${numCopies},1\r\n`, "ascii");
            const payload = Buffer.concat([tsplHeader, tsplMonoBytes, tsplFooter]);
            const res = await sendRawPrint(targetDevice, payload.toString("base64"), "Barcode TSPL");

            try { if (win) win.close(); } catch (e) { }
            restoreMainFocus();
            return resolve({ success: res.success !== false, deviceName: targetDevice, native: "tspl" });
          }
        }

        // 4. High-precision ESC/POS RAW printing for 80mm thermal receipt printers
        if (format === "barcode" && effectiveProtocol === "escpos" && targetDevice) {
          const wDots = 576; // 80mm standard width @ 203 DPI
          const hDots = Math.max(160, Math.round(lh * 8));

          win = new BrowserWindow({
            show: false,
            width: wDots,
            height: hDots,
            backgroundColor: "#ffffff",
            useContentSize: true,
            webPreferences: {
              nodeIntegration: false,
              contextIsolation: true,
              zoomFactor: 1.0,
            },
          });

          const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`;
          await win.loadURL(dataUrl);
          try {
            await win.webContents.insertCSS(`
              html, body { margin: 0 !important; padding: 0 !important; width: ${wDots}px !important; height: ${hDots}px !important; overflow: hidden !important; background: #fff !important; }
              .barcode-svg svg { width: auto !important; max-width: 90% !important; margin: 0 auto !important; shape-rendering: crispEdges !important; }
            `);
          } catch (e) { }
          await new Promise((r) => setTimeout(r, 120));

          // Force exact 1:1 scale factor and capture
          win.webContents.setZoomFactor(1.0);
          const rawImage = await win.webContents.capturePage({ x: 0, y: 0, width: wDots, height: hDots });
          const image = (rawImage.getSize().width === wDots && rawImage.getSize().height === hDots)
            ? rawImage
            : rawImage.resize({ width: wDots, height: hDots, quality: "best" });

          const bitmapBuf = image.toBitmap();
          const monoBytes = bgraToMono(bitmapBuf, wDots, hDots, bThreshold);
          const widthBytes = Math.ceil(wDots / 8);

          const xL = widthBytes & 0xFF;
          const xH = (widthBytes >> 8) & 0xFF;
          const yL = hDots & 0xFF;
          const yH = (hDots >> 8) & 0xFF;

          const escposHeader = Buffer.from([0x1B, 0x40, 0x1D, 0x76, 0x30, 0x00, xL, xH, yL, yH]);
          const escposFooter = Buffer.from([0x1B, 0x64, 0x03, 0x1D, 0x56, 0x42, 0x00]); // Feed 3 lines & cut
          const singleCopy = Buffer.concat([escposHeader, monoBytes, escposFooter]);

          let payload = singleCopy;
          if (numCopies > 1) {
            const parts = [];
            for (let i = 0; i < numCopies; i++) parts.push(singleCopy);
            payload = Buffer.concat(parts);
          }

          const res = await sendRawPrint(targetDevice, payload.toString("base64"), "Barcode 80mm ESCPOS");
          try { if (win) win.close(); } catch (e) { }
          restoreMainFocus();
          return resolve({ success: res.success !== false, deviceName: targetDevice, native: "escpos" });
        }

        // 5. Fallback for receipt or A4 / standard printers (Chromium GDI print)
        win = new BrowserWindow({
          show: false,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
          },
        });

        const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`;
        await win.loadURL(dataUrl);
        await new Promise((r) => setTimeout(r, 120));

        const options = {
          silent: true,
          printBackground: true,
          deviceName: targetDevice,
          copies: numCopies,
        };

        if (format === "receipt") {
          options.margins = { marginType: "none" };
          options.pageSize = { width: 80000, height: 297000 };
        } else if (format === "barcode") {
          options.margins = { marginType: "none" };
          options.pageSize = { width: lw * 1000, height: lh * 1000 };
        }

          win.webContents.print(options, async (success, errorType) => {
            const shouldCut = autoCut !== false && autoCut !== 0 && autoCut !== "0";
            if (format === "receipt" && success && options.deviceName && shouldCut) {
              try {
                await sendRawPrint(options.deviceName, Buffer.from([0x1B, 0x64, 0x04, 0x1D, 0x56, 0x42, 0x00]).toString("base64"), "Auto Cut");
              } catch (e) {
                console.error("Cut error:", e);
              }
            }
            try { if (win) win.close(); } catch (e) { }
            restoreMainFocus();
            resolve({ success, errorType: errorType || null, deviceName: options.deviceName });
          });
        } catch (err) {
          if (win) {
            try { win.close(); } catch (e) { }
          }
            restoreMainFocus();
            resolve({ success: false, error: err.message });
          }
        });
  }

  ipcMain.handle("print-silent", async (event, args = {}) => {
    return executeSilentPrint(event?.sender, args);
  });

  function escHtml(v) {
    return String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function buildMobileReceiptHtml(job) {
    const methodLabel = {
      CASH: "نقدي",
      CARD: "بطاقة / تداول",
      TRANSFER: "حوالة",
      CREDIT: "آجل (دين)",
      MULTI: "دفع متعدد",
    }[String(job.paymentMethod || "CASH").toUpperCase()] || String(job.paymentMethod || "نقدي");

    const rowsHtml = (job.items || [])
      .map((it) => {
        const lineTotal = (Number(it.quantity || 0) * Number(it.unitPriceLyd || 0)).toFixed(2);
        return `<tr>
          <td style="padding:4px 0;text-align:right;font-weight:600;">${escHtml(it.productName)}</td>
          <td style="padding:4px 4px;text-align:center;font-variant-numeric:tabular-nums;">${Number(it.quantity || 0)}</td>
          <td style="padding:4px 0;text-align:left;font-weight:700;font-variant-numeric:tabular-nums;">${lineTotal}</td>
        </tr>`;
      })
      .join("");

    return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8" />
      <style>
        body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; width: 72mm; margin: 0 auto; padding: 6px; color: #000; font-size: 12px; }
        .center { text-align: center; }
        .line { border-top: 1px dashed #333; margin: 6px 0; }
        table { width: 100%; border-collapse: collapse; }
      </style></head><body>
      <div class="center">
        <div style="font-size:15px;font-weight:800;">${escHtml(job.company?.name || "أمجاد للمبيعات")}</div>
        ${job.company?.phone ? `<div style="font-size:11px;">${escHtml(job.company.phone)}</div>` : ""}
        ${job.company?.address ? `<div style="font-size:11px;">${escHtml(job.company.address)}</div>` : ""}
      </div>
      <div class="line"></div>
      <div style="display:flex;justify-content:space-between;font-size:11px;">
        <span>فاتورة #${Number(job.invoiceId)}</span>
        <span>${escHtml(job.type === "Proforma" ? "عرض سعر" : methodLabel)}</span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:11px;margin-top:2px;">
        <span>العميل: ${escHtml(job.customerName)}</span>
        <span>${escHtml(job.cashier || "")}</span>
      </div>
      <div class="line"></div>
      <table>
        <thead><tr style="border-bottom:1px solid #000;font-size:11px;">
          <th style="text-align:right;padding-bottom:3px;">الصنف</th>
          <th style="text-align:center;padding-bottom:3px;">الكمية</th>
          <th style="text-align:left;padding-bottom:3px;">الإجمالي</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div class="line"></div>
      ${Number(job.discountLyd || 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>الخصم:</span><span>${Number(job.discountLyd).toFixed(2)} د.ل</span></div>` : ""}
      <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:800;">
        <span>الإجمالي:</span><span>${Number(job.totalLyd || 0).toFixed(2)} د.ل</span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:12px;">
        <span>المدفوع:</span><span>${Number(job.paidLyd || 0).toFixed(2)} د.ل</span>
      </div>
      ${job.company?.footerNote ? `<div class="line"></div><div class="center" style="font-size:11px;">${escHtml(job.company.footerNote)}</div>` : ""}
      </body></html>`;
  }

  let mobilePrintPolling = false;
  let printQueueRefused = false;
  function startMobilePrintPoller() {
    setInterval(async () => {
      if (mobilePrintPolling) return;
      mobilePrintPolling = true;
      try {
        const res = await fetch("http://127.0.0.1:38491/api/mobile/print-jobs/pending", {
          headers: { "X-Desktop-Key": getDesktopKey() },
        });
        if (!res.ok) {
          if (!printQueueRefused) logMainError("Phone receipts cannot be printed", `the server answered ${res.status}`);
          printQueueRefused = true;
          return;
        }
        printQueueRefused = false;
        const data = await res.json();
        const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
        for (const job of jobs) {
          const htmlContent = buildMobileReceiptHtml(job);
          const printRes = await executeSilentPrint(mainWindow?.webContents, {
            printerName: job.company?.receiptPrinter || "",
            htmlContent,
            format: "receipt",
            autoCut: job.company?.autoCut !== false,
          });
          await fetch(`http://127.0.0.1:38491/api/mobile/print-jobs/${job.jobId}/complete`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Desktop-Key": getDesktopKey() },
            body: JSON.stringify({
              success: Boolean(printRes?.success),
              error: printRes?.errorType || printRes?.error || "",
            }),
          }).catch(() => {});
        }
      } catch {
        // Server not ready or no jobs
      } finally {
        mobilePrintPolling = false;
      }
    }, 2500);
  }

  ipcMain.handle("print-raw", async (event, args = {}) => {
    try {
      const { printerName, base64Data, docName, isBarcode, format } = args || {};
      if (!base64Data || typeof base64Data !== "string") {
        return { success: false, error: "بيانات الطباعة مطلوبة" };
      }

      const sender = event?.sender || (mainWindow && mainWindow.webContents);
      let sysPrinters = [];
      if (sender && typeof sender.getPrintersAsync === "function") {
        try {
          sysPrinters = await sender.getPrintersAsync();
        } catch (e) { }
      }

      const bluetooth = typeof printerName === "string" && printerName.startsWith("BT:");
      let matched = bluetooth ? { name: printerName } : null;
      if (!matched && printerName && typeof printerName === "string") {
        matched = sysPrinters.find(
          (p) =>
            p.name.toLowerCase() === printerName.toLowerCase() ||
            p.name.toLowerCase().includes(printerName.toLowerCase()) ||
            printerName.toLowerCase().includes(p.name.toLowerCase())
        );
      }

      if (!matched) {
        const isReceiptJob = format === "receipt" || isBarcode === false;
        if (isReceiptJob) {
          matched =
            sysPrinters.find((p) => /xp-?80|pos-?80|receipt|thermal|80mm/i.test(`${p.name} ${p.displayName || ""} ${p.description || ""}`)) ||
            sysPrinters.find((p) => p.isDefault) ||
            sysPrinters[0];
        } else {
          // Never the Windows default printer: it is often OneNote or a PDF, which would report success
          // for a label nobody sees
          matched = sysPrinters.find((p) => LABEL_PRINTER.test(`${p.name} ${p.displayName || ""} ${p.description || ""}`));
        }
      }

      // The given name is tried as it is only for receipts, or when Windows returned no list at all
      const label = format !== "receipt" && isBarcode !== false;
      const targetDevice = matched ? matched.name : label && sysPrinters.length > 0 ? undefined : printerName || undefined;
      if (!targetDevice) {
        return { success: false, error: "PRINTER_NOT_FOUND" };
      }

      const safeDoc = typeof docName === "string" && docName.length < 100 ? docName.trim() : "Amjaad Raw Print";
      const res = await sendRawPrint(targetDevice, base64Data.trim(), safeDoc);
      if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.focus();
          if (mainWindow.webContents) mainWindow.webContents.focus();
        } catch (e) { }
      }
      return { success: res.success !== false, deviceName: targetDevice, ...res };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle("kick-cash-drawer", async (event, args = {}) => {
    try {
      const { printerName } = args || {};
      let target = typeof printerName === "string" ? printerName.trim() : "";
      if (mainWindow && mainWindow.webContents) {
        const sysPrinters = await mainWindow.webContents.getPrintersAsync();
        const matched = sysPrinters.find(
          (p) =>
            p.name.toLowerCase() === target.toLowerCase() ||
            (target && p.name.toLowerCase().includes(target.toLowerCase())) ||
            (target && target.toLowerCase().includes(p.name.toLowerCase()))
        );
        if (matched) {
          target = matched.name;
        } else if (!target) {
          const def = sysPrinters.find((p) => p.isDefault) || sysPrinters[0];
          if (def) target = def.name;
        }
      }

      if (!target) {
        return { success: false, error: "لم يتم العثور على طابعة صالحة لفتح الدرج" };
      }

      const kickBytes = Buffer.from([0x1B, 0x70, 0x00, 0x19, 0xFA]).toString("base64");
      const res = await sendRawPrint(target, kickBytes, "Open Drawer");
      return { success: res.success !== false, message: "تم إرسال إشارة فتح الدرج (ESC/POS RJ-11 Kick Pulse) بنجاح" };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // «تحديث البرنامج» in the settings. AMJAAD_UPDATE_TEST replaces GitHub with a server on this PC, for tests.
  let updater;
  function getUpdater() {
    const test = /^http:\/\/127\.0\.0\.1:\d+$/.exec(process.env.AMJAAD_UPDATE_TEST || "")?.[0];
    updater ??= createUpdater({
      current: app.getVersion(),
      dir: path.join(getDataDir(), "updates"),
      fetch: (url, init) => net.fetch(url, init),
      quit: () => app.quit(),
      log: (text) => appendLog(path.join(getDataDir(), "backend-debug.log"), text),
      ...(test ? { feed: `${test}/latest`, downloads: `${test}/download/` } : {}),
    });
    return updater;
  }
  ipcMain.handle("update-status", () => getUpdater().status());
  // An error keeps only its message on the way to the page, so the code is sent as an answer
  ipcMain.handle("update-check", () => getUpdater().check().catch((e) => {
    logMainError("Update check", e);
    return { error: e?.code || "NO_ACCESS" };
  }));
  // Not awaited: the page follows it through update-status
  ipcMain.handle("update-download", () => void getUpdater().download());
  ipcMain.handle("update-install", () => getUpdater().install());

  async function waitForServer(url, timeout = 30000) {
    const start = Date.now();
    return new Promise((resolve, reject) => {
      const check = () => {
        http
          .get(url, (res) => {
            resolve();
          })
          .on("error", () => {
            if (Date.now() - start > timeout) {
              reject(new Error("Server timeout"));
            } else {
              setTimeout(check, 500);
            }
          });
      };
      check();
    });
  }

  async function createWindow() {
    const icoPath = path.join(__dirname, "icon.ico");
    const pngPath = path.join(__dirname, "icon.png");
    const windowIcon = fs.existsSync(icoPath) ? icoPath : (fs.existsSync(pngPath) ? pngPath : undefined);

    mainWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      ...(windowIcon ? { icon: windowIcon } : {}),
      webPreferences: {
        // The UI never gets Node.js; hardware calls go through preload.js only.
        preload: path.join(__dirname, "preload.js"),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
      title: "Amjaad Sales System",
    });

    // External links (e.g. WhatsApp wa.me messages) open in the system browser / WhatsApp app
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url) && !/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(url)) {
        shell.openExternal(url);
        return { action: "deny" };
      }
      return { action: "allow" };
    });

    // Guard against remote in-window navigation / redirection
    mainWindow.webContents.on("will-navigate", (event, navigationUrl) => {
      try {
        const parsed = new URL(navigationUrl);
        if (parsed.protocol === "file:" || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
          return;
        }
      } catch (e) { }
      event.preventDefault();
      shell.openExternal(navigationUrl);
    });

    // A crashed or hung page must not leave the cashier with a blank window
    mainWindow.webContents.on("render-process-gone", (event, details) => {
      logMainError("Renderer process gone", details && details.reason);
      if (details && details.reason !== "clean-exit" && mainWindow && !mainWindow.isDestroyed()) {
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
        }, 1000);
      }
    });
    mainWindow.on("unresponsive", () => logMainError("Main window unresponsive", "no response from page"));
    mainWindow.webContents.on("did-fail-load", (event, errorCode, errorDescription, validatedURL) => {
      logMainError("Page failed to load", `${errorCode} ${errorDescription} ${validatedURL}`);
    });

    // Forward console messages to terminal
    mainWindow.webContents.on("console-message", (event, level, message, line, sourceId) => {
      console.log(`[Browser Console]: ${message} (line ${line} in ${sourceId})`);
    });

    // Enable Web Bluetooth
    mainWindow.webContents.session.setPermissionCheckHandler(
      (webContents, permission) => {
        return true;
      },
    );
    mainWindow.webContents.session.setDevicePermissionHandler((details) => {
      return true;
    });

    // Handle Bluetooth Device Selection
    let isBluetoothSelecting = false;
    mainWindow.webContents.on(
      "select-bluetooth-device",
      (event, deviceList, callback) => {
        event.preventDefault(); // Prevent default cancellation

        if (isBluetoothSelecting) return;

        if (deviceList && deviceList.length > 0) {
          isBluetoothSelecting = true;

          try {
            // Prioritize thermal label / receipt printers (PT-260, MPT, POS, Barcode, etc.)
            const prioritized =
              deviceList.find((d) =>
                /pt-?260|printer|mpt|pos|bluetooth|rpp|label|tsc/i.test(d.deviceName || "")
              ) || deviceList[0];

            console.log(`[Bluetooth] Auto-selected prioritized device: ${prioritized.deviceName} (${prioritized.deviceId})`);
            callback(prioritized.deviceId);
          } catch (err) {
            console.error("Bluetooth callback error:", err);
          }

          setTimeout(() => {
            isBluetoothSelecting = false;
          }, 4000);
        }
      },
    );

    if (isDev) {
      try {
        await waitForServer("http://localhost:18391");
        mainWindow.loadURL("http://localhost:18391");
        mainWindow.webContents.openDevTools();
      } catch (err) {
        console.error("Failed to wait for dev server", err);
      }
    } else {
      mainWindow.loadFile(
        path.join(__dirname, "bundled/sales-system/index.html"),
      );
    }

    mainWindow.on("closed", () => {
      mainWindow = null;
    });
  }

  function checkServerActive(url) {
    return new Promise((resolve) => {
      http.get(url, (res) => {
        resolve(res.statusCode < 500);
      }).on("error", () => {
        resolve(false);
      });
    });
  }

  async function startBackend() {
    if (isDev) {
      console.log("Running backend via pnpm dev...");
    } else {
      const active = await checkServerActive("http://127.0.0.1:38491/api/healthz");
      const dataDir = getDataDir();
      const logFile = path.join(dataDir, "backend-debug.log");
      if (active) {
        appendLog(logFile, "Backend already running and responding on port 38491. Using active server.\n");
        return;
      }

      // Parse bundled .env manually
      let envVars = {};
      try {
        const envContent = fs.readFileSync(
          path.join(__dirname, "bundled/.env"),
          "utf-8",
        );
        envContent.split("\n").forEach((line) => {
          const match = line.match(/^([^#=]+)=(.*)$/);
          if (match) {
            envVars[match[1].trim()] = match[2].trim();
          }
        });
      } catch (e) { }

      const backendPath = path.join(__dirname, "bundled/api-server/index.mjs");

      try {
        const moved = migrateLegacyDataDir(dataDir);
        if (moved) appendLog(logFile, moved);
      } catch (e) {
        appendLog(logFile, `Legacy database copy failed: ${e.message}\n`);
      }
      const databaseUrl =
        process.env.DATABASE_URL || `file:${path.join(dataDir, "local_database.sqlite")}`;

      appendLog(logFile, `Starting production backend: ${backendPath}\n`);

      global.backendLastError = "";

      try {
        backendProcess = spawn(process.execPath, [backendPath], {
          cwd: path.dirname(app.getPath("exe")),
          env: {
            ...process.env,
            ...envVars,
            ELECTRON_RUN_AS_NODE: "1",
            NODE_ENV: "production",
            PORT: "38491",
            DATABASE_URL: databaseUrl,
            AMJAAD_DESKTOP_KEY: getDesktopKey(),
            JWT_SECRET: envVars.JWT_SECRET || process.env.JWT_SECRET || "amjaad_sales_system_offline_jwt_secret_key_2026",
            SESSION_SECRET: envVars.SESSION_SECRET || process.env.SESSION_SECRET || "amjaad_sales_system_session_secret_2026",
          },
        });

        backendProcess.stdout.on("data", (data) =>
          appendLog(logFile, `Backend: ${data}`),
        );
        backendProcess.stderr.on("data", (data) => {
          const msg = data.toString();
          global.backendLastError = (global.backendLastError + msg).slice(-20000);
          appendLog(logFile, `Backend Err: ${msg}`);
        });
        backendProcess.on("error", (err) => {
          global.backendLastError += `Spawn Error: ${err.message}\n`;
          appendLog(logFile, `Backend Spawn Error: ${err.message}\n`);
        });
        backendProcess.on("exit", (code, signal) => {
          global.backendLastError += `\nBackend exited with code ${code} and signal ${signal}\n`;
          appendLog(
            logFile,
            `Backend exited with code ${code} and signal ${signal}\n`,
          );
          backendProcess = null;
          if (isQuitting) return;
          // Bring the backend back after a crash, but give up if it keeps dying
          // (e.g. a corrupt database) instead of looping forever.
          const now = Date.now();
          while (backendRestarts.length && now - backendRestarts[0] > 10 * 60 * 1000) backendRestarts.shift();
          if (backendRestarts.length >= 5) {
            appendLog(logFile, "Backend crashed 5 times in 10 minutes; not restarting.\n");
            return;
          }
          backendRestarts.push(now);
          appendLog(logFile, "Restarting backend in 2 seconds...\n");
          setTimeout(() => {
            if (!isQuitting) startBackend().catch((e) => logMainError("Backend restart failed", e));
          }, 2000);
        });

        // Wait for backend to be fully online and ready
        try {
          await waitForServer("http://127.0.0.1:38491/api/healthz", 15000);
          appendLog(logFile, "Backend server is online and accepting requests.\n");
        } catch (e) {
          appendLog(logFile, `Backend wait timeout: ${e.message}\n`);
        }
      } catch (err) {
        global.backendLastError += `Try Catch Error: ${err.message}\n`;
        appendLog(logFile, `Try Catch Error: ${err.message}\n`);
      }
    }
  }

  app.on("ready", async () => {
    await startBackend();
    createWindow();
    startMobilePrintPoller();
    setTimeout(() => getUpdater().cleanUp(), 60 * 1000);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("before-quit", () => {
    isQuitting = true;
  });

  app.on("quit", () => {
    if (backendProcess) {
      backendProcess.kill();
    }
  });
