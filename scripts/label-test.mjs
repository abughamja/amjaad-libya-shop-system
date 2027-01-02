/**
 * Label printing without a printer: the data of a label (artifacts/sales-system/src/lib/barcode-svg.ts) and the
 * Bluetooth connection that stays open between labels (desktop-app/label-link.js with raw-printer.ps1 -Serve).
 * The helper is the real one; only its serial port is pretended, and it writes what it gets into a file.
 *
 *   node scripts/label-test.mjs      (a few seconds)
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBarcodeRawPayload, renderBarcodeLabelMono } from "../artifacts/sales-system/src/lib/barcode-svg.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createLabelLink, createPrinterChooser } = createRequire(import.meta.url)("../desktop-app/label-link.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amjaad_labels_"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (ok, name, detail = "") => {
  if (!ok) failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`);
};

// ───────────── what is sent ─────────────
/** What the printer would put on paper: every picture of the job at its place. */
function onPaper(job) {
  const dots = new Set();
  for (const [, w, h, x, y, hex] of job.matchAll(/EG (\d+) (\d+) (\d+) (\d+) ([0-9A-F]*)\r\n/g)) {
    if (hex.length !== w * h * 2) return `a picture of ${w}x${h} came with ${hex.length} characters`;
    Buffer.from(hex, "hex").forEach((v, i) => {
      for (let b = 0; b < 8; b++) if (v & (128 >> b)) dots.add(`${Number(x) + (i % w) * 8 + b},${Number(y) + Math.floor(i / w)}`);
    });
  }
  return dots;
}
const wanted = (mono, widthBytes, xOffset) => {
  const dots = new Set();
  mono.forEach((v, i) => {
    for (let b = 0; b < 8; b++) if (v & (128 >> b)) dots.add(`${xOffset + (i % widthBytes) * 8 + b},${Math.floor(i / widthBytes)}`);
  });
  return dots;
};
const same = (a, b) => typeof a !== "string" && a.size === b.size && [...a].every((d) => b.has(d));
/** A label as the shop prints it. Node has no canvas, so the lines of text are blocks of ink of the same size. */
function label(barcode, lines = [[5, 27, 6, 33], [34, 24, 1, 38], [182, 13, 6, 33], [208, 24, 9, 30]]) {
  const mono = renderBarcodeLabelMono({ widthMm: 40, heightMm: 30, storeName: "م", productName: "ص", barcode, priceText: "1" });
  for (const [y, h, from, to] of lines) for (let r = y; r < y + h; r++) for (let c = from; c <= to; c++) mono.monoBytes[r * mono.widthBytes + c] |= 0x5a;
  return mono;
}
const job = (mono, more) => Buffer.from(buildBarcodeRawPayload({ protocol: "cpcl", labelWidthMm: 40, labelHeightMm: 30, ...mono, ...more })).toString("latin1");

try {
  {
    const mono = label("2004041585104"), text = job(mono, { copies: 3 });
    check(same(onPaper(text), wanted(mono.monoBytes, mono.widthBytes, 32)), "every dot of the label comes out at its place", String(onPaper(text).size ?? onPaper(text)));
    check(text.length < 12000, "the white parts of a label are not sent", `${text.length} bytes`);
    check(text.startsWith("! 0 200 200 240 3\r\n") && text.match(/\r\nFORM\r\nPRINT\r\n$/) && text.match(/PRINT/g).length === 1, "three copies are one job", text.slice(0, 60));
  }
  {
    let wrong = "";
    for (let n = 0; n < 200 && !wrong; n++) {
      // Random ink, also in the first and last row and column
      const mono = { monoBytes: new Uint8Array(40 * 240), wDots: 320, hDots: 240 };
      for (let k = Math.floor(Math.random() * 30); k > 0; k--) mono.monoBytes[Math.floor(Math.random() * 9600)] = 1 + Math.floor(Math.random() * 255);
      if (n % 3 === 0) mono.monoBytes[0] = mono.monoBytes[9599] = 129;
      const got = onPaper(job(mono, { offsetMm: n % 4 }));
      if (!same(got, wanted(mono.monoBytes, 40, 32 + (n % 4) * 8))) wrong = `label ${n}: ${typeof got === "string" ? got : got.size + " dots"}`;
    }
    check(!wrong, "200 random pictures come out unchanged", wrong);
  }
  {
    const mono = label("2004041585104");
    check(job(mono).includes("\r\nSPEED 4\r\n") && job(mono, { speed: 2 }).includes("\r\nSPEED 2\r\n"), "labels are printed fast, or slowly when the shop chose that", job(mono).slice(0, 90));
  }

  // ───────────── the «بلوتوث» button ─────────────
  {
    const chosen = [];
    const event = { preventDefault() {} };
    const nearby = (...names) => names.map((deviceName, i) => ({ deviceName, deviceId: `${i}:${deviceName}` }));
    const choose = createPrinterChooser({ waitMs: 200 });
    const answer = (id) => chosen.push(id);
    choose.found(event, nearby("Galaxy S24"), answer);
    choose.found(event, nearby("Galaxy S24", "", "Buds FE"), answer);
    check(chosen.length === 0 && choose.nearby().map((d) => d.name).join() === "Galaxy S24,,Buds FE", "a phone or headphones are not taken for the printer, only listed", chosen.join());
    choose.found(event, nearby("Galaxy S24", "Buds FE", "PT-260_6422"), answer);
    check(chosen.join() === "2:PT-260_6422", "the printer is taken as soon as it is found", chosen.join());
    await sleep(300);
    choose.choose("0:Galaxy S24");
    check(chosen.length === 1, "and only once", chosen.join());
    choose.found(event, nearby("TV", "6422-LE"), answer);
    choose.choose("1:6422-LE");
    check(chosen[1] === "1:6422-LE", "a printer with an unknown name can be chosen by hand", chosen.join());
    choose.found(event, nearby("TV"), answer);
    await sleep(300);
    check(chosen.length === 3 && chosen[2] === "" && !choose.nearby().length, "without a printer nearby the search ends", chosen.join());
  }

  // ───────────── the connection ─────────────
  const log = path.join(tmp, "port.txt");
  const events = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split(/\r?\n/).filter(Boolean) : []);
  /** The real helper on a PC where PT-260 is on COM6 over Bluetooth; `mode` is how the printer behaves. */
  const pretend = (mode) => {
    const file = path.join(tmp, `${mode}.ps1`);
    fs.writeFileSync(
      file,
      `\ufeffparam([string]$PrinterName, [switch]$Serve)
function Test-Ports { [pscustomobject]@{ name = 'PT-260_6422'; port = 'COM6' } }
function Test-WindowsPort($n) { if ($n -eq 'PT-260') { 'COM6:' } elseif ($n -eq 'XP-80') { 'USB002' } }
function Test-Open($port) {
  Add-Content '${log}' "open $port"
  Start-Sleep -Milliseconds 700
  if ('${mode}' -eq 'off') { throw 'The semaphore timeout period has expired.' }
  $s = [pscustomobject]@{ BytesToWrite = 0; n = 0 }
  $s | Add-Member ScriptMethod Write { param($b, $o, $c) $this.n++; if ('${mode}' -eq 'restarted' -and $this.n -eq 2) { throw 'The I/O operation has been aborted.' }; if ('${mode}' -eq 'breaks') { throw 'gone' }; Add-Content '${log}' "wrote $c $([Text.Encoding]::ASCII.GetString($b, 0, 5))" }
  $s | Add-Member ScriptMethod Dispose { Add-Content '${log}' 'close' }
  $s
}
Set-Alias Get-BluetoothPort Test-Ports
Set-Alias Get-WindowsPort Test-WindowsPort
Set-Alias Open-LabelPort Test-Open
. '${path.join(ROOT, "desktop-app/raw-printer.ps1")}' -PrinterName $PrinterName -Serve:$Serve
`,
    );
    return file;
  };
  const data = Buffer.from(job(label("2004041585104"))).toString("base64");
  const story = async (mode, run, more) => {
    fs.rmSync(log, { force: true });
    const link = createLabelLink({ script: pretend(mode), idleMs: 1500, ...more });
    try {
      await run(link);
    } finally {
      await link.close();
    }
  };
  const bytes = Buffer.from(data, "base64").length;

  await story("on", async (link) => {
    await link.prepare("PT-260");
    const t = Date.now();
    const first = await link.send("PT-260", data);
    const took = Date.now() - t;
    const second = await link.send("PT-260", data);
    check(first.success && second.success && events().join() === `open COM6,wrote ${bytes} ! 0 2,wrote ${bytes} ! 0 2`, "two labels use one connection, whole and in order", events().join());
    check(took < 400, "a label goes out at once when its window had connected the printer", `${took} ms`);
    await sleep(3500);
    check(events().at(-1) === "close", "the printer is free for the phone again after a while", events().join());
    const later = await link.send("PT-260", data);
    check(later.success && events().filter((e) => e === "open COM6").length === 2, "and is connected again for the next label", events().join());
  });
  await story("on", async (link) => {
    const all = await Promise.all([1, 2, 3].map(() => link.send("BT:PT-260_6422", data)));
    check(all.every((r) => r.success) && events().filter((e) => e.startsWith("open")).length === 1 && events().filter((e) => e.startsWith("wrote")).length === 3, "three labels at the same moment wait for each other", events().join());
    const usb = await link.send("XP-80", data), gone = await link.send("BT:PT-999", data);
    check(usb.error === "NOT_BLUETOOTH" && !usb.sent && gone.error === "BT_NOT_PAIRED" && events().filter((e) => e.startsWith("open")).length === 1, "a USB printer is left to Windows, an unknown one is reported", JSON.stringify([usb, gone]));
  });
  await story("off", async (link) => {
    const res = await link.send("PT-260", data);
    check(!res.success && !res.sent && res.error === "BT_NO_ANSWER", "a printer that is off is reported, and nothing was sent", JSON.stringify(res));
  });
  await story("restarted", async (link) => {
    const res = [await link.send("PT-260", data), await link.send("PT-260", data)];
    check(res.every((r) => r.success) && events().filter((e) => e.startsWith("wrote")).length === 2, "a printer that was switched off and on is connected again", events().join());
  });
  await story("breaks", async (link) => {
    const res = await link.send("PT-260", data);
    check(!res.success && res.sent === true && events().filter((e) => e.startsWith("open")).length === 1, "a connection that breaks is reported and never printed a second time", JSON.stringify([res, events()]));
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `❌ LABEL TEST FAILED (${failed})` : "✅ LABEL TEST PASSED");
process.exit(failed ? 1 : 0);
