/**
 * UI smoke test for the Amjaad Sales System frontend (real browser, no npm dependencies).
 *
 * Why it exists: TypeScript and the 21-step backend test (`pnpm run test:system`) both passed
 * while pressing «صرف الصافي» crashed the whole salaries screen («حدث خطأ غير متوقع في هذه
 * الشاشة») — PaySalaryDialog called useMutation after `if (!item) return null` (fixed in
 * 4b944f5). Nothing had ever opened that dialog in a real browser. This test does, for every
 * screen.
 *
 * What it does:
 *   1. Picks free ports, creates its own temp folder and boots the prebuilt API
 *      (artifacts/api-server/dist/index.mjs) on a brand-new SQLite file inside it. It refuses to
 *      continue unless the API reports exactly that database path.
 *   2. Seeds realistic Arabic demo data through the API (products, customers with debt,
 *      suppliers, purchases, sales, a return, a parked sale, payroll with paid and unpaid
 *      employees, advances, scrap, requisitions, a stocktake, an external warehouse, ...).
 *   3. Starts the Vite dev server for artifacts/sales-system on 127.0.0.1 (proxy -> test API).
 *   4. Launches headless Chrome (falls back to Edge) over the DevTools Protocol, logs in through
 *      the real login form, and proves its failure sensors work (a canary console.error,
 *      uncaught exception, alert() and HTTP 503 must all be caught) before trusting silence.
 *   5. Visits every route declared in src/App.tsx, clicks every tab and every visible button,
 *      row action (first and last row), clickable row, select and menu trigger (deduplicated
 *      per screen state), and closes whatever opened with Escape. Inside an open dialog it only
 *      switches tabs and opens selects/menus: it never presses a button inside a dialog, so
 *      nothing is ever confirmed or submitted.
 *   6. Logs in again as the seeded cashier, then as a view-only account without cost access:
 *      permitted routes must open, the others must bounce back, and their screens are crawled the
 *      same way. For the view-only account a single 403 is a failure.
 *   7. Replays bugs that crawling cannot see (REGRESSIONS): saving an empty form must say what is
 *      missing, a refused save must show the server's reason, Enter in the paid box must not
 *      reload the till, F9 twice must issue one invoice, a carton barcode must reach the cart, ...
 *      These do press buttons inside dialogs, on the throwaway database.
 *   8. Exits 1 on: the error-boundary screen, an uncaught exception, console.error (minus the
 *      short allowlist below), any /api response >= 500, a native alert/confirm/prompt, an
 *      unexpected logout, wrong role routing, any request aimed at the real shop server port,
 *      the LAN/tunnel being switched on, or a must-exercise control (e.g. «صرف الصافي») that
 *      was never opened.
 *   9. Stops every process it started (by PID) and deletes its temp folder, even on failure.
 *
 * Safety: the shop's real data is never touched. src/main.tsx hard-codes
 * http://127.0.0.1:38491 (the installed desktop app's API port). Before any page script runs,
 * the test rewrites those calls to its own API, and it also blocks ports 38491/38492 at the
 * network layer. Printing, scale, LAN/tunnel and backup-import endpoints get a stub answer,
 * DELETE requests are neutralised, downloads are denied and external pop-ups (WhatsApp) are
 * blocked.
 *
 * Usage:   node scripts/ui-smoke-test.mjs [options]          (about 5 minutes)
 *   --routes=sales,salaries   only crawl these routes            (env UI_SMOKE_ROUTES)
 *   --artifacts=<dir>         keep failure screenshots, report.json and server logs in <dir>
 *   --screenshots             with --artifacts: also save a picture of every dialog opened
 *   --regressions-only        skip the crawl, only replay the REGRESSIONS (about 1 minute)
 *   --only=<text>             of the REGRESSIONS, only those with this text in their name
 *   --no-cashier              skip the cashier and view-only passes
 *   --headed                  show the browser window
 *   --browser=<exe>           Chrome / Edge executable to use      (env UI_SMOKE_BROWSER)
 *   --frontend=<dir>          frontend folder to serve (default artifacts/sales-system)
 *   --max-minutes=<n>         overall time budget (default 30)
 *   --verbose                 log every click
 */

import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const { buildMobileReceiptHtml } = createRequire(import.meta.url)("../desktop-app/receipts.js");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API_ENTRY = path.join(ROOT, "artifacts/api-server/dist/index.mjs");

// ───────────────────────────── options ─────────────────────────────
const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(`--${name}`);
const optValue = (name, envName) => {
  const a = argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : process.env[envName] || "";
};
const OPTS = {
  routes: optValue("routes", "UI_SMOKE_ROUTES")
    .split(",")
    .map((s) => s.trim().replace(/^#?\/?/, ""))
    .filter(Boolean),
  artifacts: optValue("artifacts", "UI_SMOKE_ARTIFACTS") ? path.resolve(optValue("artifacts", "UI_SMOKE_ARTIFACTS")) : "",
  headed: hasFlag("headed") || process.env.UI_SMOKE_HEADED === "1",
  browser: optValue("browser", "UI_SMOKE_BROWSER"),
  frontend: path.resolve(optValue("frontend", "UI_SMOKE_FRONTEND") || path.join(ROOT, "artifacts/sales-system")),
  verbose: hasFlag("verbose") || process.env.UI_SMOKE_VERBOSE === "1",
  screenshots: hasFlag("screenshots") || process.env.UI_SMOKE_SCREENSHOTS === "1",
  cashier: !hasFlag("no-cashier") && process.env.UI_SMOKE_NO_CASHIER !== "1",
  regressionsOnly: hasFlag("regressions-only"),
  only: optValue("only", "UI_SMOKE_ONLY"),
  maxMinutes: Number(optValue("max-minutes", "UI_SMOKE_MAX_MINUTES") || 30),
};

// ───────────────────────────── test policy ─────────────────────────────
/** Ports of the installed desktop app (real shop data). Nothing may ever reach them. */
const REAL_SHOP_PORTS = [38491, 38492];
/** Throwaway accounts for the temp database only. */
const ADMIN_PASSWORD = "UiSmoke#Test2026";
const CASHIER = { role: "cashier", username: "cashier1", password: "Cashier#Test2026", landing: "sales", permissions: ["sales", "inventory", "customers"] };
/** Opens almost everything read-only and sees no costs: any request the server refuses means a screen
 *  still offers an action or a report this account may not use. */
const VIEWER = {
  role: "viewer",
  username: "viewer1",
  password: "Viewer#Test2026",
  landing: "dashboard",
  permissions: ["inventory_view", "requisitions_view", "customers_view", "finance_view", "salaries_view", "register_view", "reports", "dashboard"],
  strict: true,
};
const LIMITED_USERS = [CASHIER, VIEWER];
const VIEW_W = 1600;
const VIEW_H = 1000;
const ROUTE_MAX_CLICKS = 260;
const ROUTE_MAX_MS = 5 * 60_000;
const MAX_STATE_DEPTH = 3;
const MAX_STATES_PER_ROUTE = 40;

/**
 * Controls the crawler never clicks (matched on visible text + aria-label + title). Everything
 * else is fair game: the database is a throwaway file, and opening a dialog then pressing
 * Escape never confirms anything because buttons inside dialogs are never pressed.
 */
const DENYLIST = [
  [/تسجيل الخروج|^خروج$|log ?out|sign ?out/i, "ends the session (logout)"],
  [/^(تأكيد|اعتماد|إصدار|حفظ|ترحيل|تنفيذ|نعم)/, "commits data (confirm / approve / issue / save) instead of opening something"],
  [/إرسال|واتساب|whatsapp|تذكير|مراسلة/i, "sends a message on the owner's behalf (WhatsApp)"],
  [/استيراد|استعادة|restore|import/i, "restores / imports a backup over the data"],
  [/إعادة تعيين|تصفير|ضبط المصنع|مسح (كافة|جميع|كل)|reset/i, "resets data"],
  [/^إلغاء\s+\S/, "voids / cancels a record (a bare «إلغاء» is still allowed)"],
  [/تعطيل|إيقاف/, "disables an account or a service"],
  [/wi-?fi|الاتصال الخارجي|tunnel|cloudflare/i, "exposes the shop server on the LAN / internet"],
  [/فتح الدرج|cash ?drawer|kick/i, "kicks the physical cash drawer"],
];

/** API calls with effects outside the throwaway DB: answered with a stub, never sent. */
const STUBBED_ENDPOINTS = [
  [/^\/api\/hardware\/(print-raw|print-test|scale\/read|scale-weight)/, "would print / open a serial port on this PC"],
  [/^\/api\/mobile\/(network-config|tunnel\/)/, "would open the server to the LAN / start a Cloudflare tunnel"],
  [/^\/api\/backup\/import/, "would overwrite the database from a backup"],
];

/**
 * console.error messages that do not fail the run. Keep this short and justify every entry:
 * a hook-order bug shows up as "Rendered more/fewer hooks" or "change in the order of Hooks",
 * which must never be allowlisted.
 */
const CONSOLE_ERROR_ALLOWLIST = [];

/** Controls that must have been opened by the end of the run (guards against silent coverage loss). */
const MUST_EXERCISE = [
  { route: "salaries", label: /صرف الصافي/, why: "regression for 4b944f5 (PaySalaryDialog hook-order crash)" },
  { route: "salaries", label: /صرف سلفة/, why: "advance dialog" },
  { route: "sales", label: /دفع مجزأ/, why: "split-payment dialog" },
  { route: "sales", label: /إغلاق الوردية/, why: "close-shift dialog (opened, never confirmed)" },
  { route: "inventory", label: /منتج جديد/, why: "new-product dialog" },
  { route: "customers", label: /عميل جديد/, why: "new-customer dialog" },
  { route: "purchases", label: /فاتورة مشتريات جديدة/, why: "new-purchase dialog" },
  { route: "users", label: /إضافة موظف جديد/, why: "new-user dialog" },
  { route: "sales", role: "cashier", label: /افتتاح الوردية/, why: "open-shift dialog (only offered while no shift is open)" },
];

// ───────────────────────────── small utilities ─────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const elapsed = () => `${((Date.now() - T0) / 1000).toFixed(1)}s`;
const log = (...a) => console.log(...a);
const vlog = (...a) => OPTS.verbose && console.log(...a);

async function getFreePort(avoid = []) {
  for (let i = 0; i < 20; i++) {
    const port = await new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.unref();
      srv.on("error", reject);
      srv.listen(0, "127.0.0.1", () => {
        const a = srv.address();
        srv.close(() => resolve(typeof a === "object" && a ? a.port : 0));
      });
    });
    if (port && !REAL_SHOP_PORTS.includes(port) && !avoid.includes(port)) return port;
  }
  throw new Error("could not find a free port");
}

/** An error that stops waitFor() immediately instead of being retried until the timeout. */
const fatal = (message) => Object.assign(new Error(message), { fatal: true });

async function waitFor(fn, timeoutMs, what) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      if (e.fatal) throw e;
      last = e;
    }
    await sleep(150);
  }
  throw new Error(`timed out after ${Math.round(timeoutMs / 1000)}s waiting for ${what}${last instanceof Error ? ` (${last.message})` : ""}`);
}

function denyReason(label) {
  const hit = DENYLIST.find(([re]) => re.test(label));
  return hit ? hit[1] : null;
}

function samePath(a, b) {
  const n = (p) => path.resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b);
}
function isInside(child, parent) {
  const c = path.resolve(child);
  const p = path.resolve(parent) + path.sep;
  return process.platform === "win32" ? c.toLowerCase().startsWith(p.toLowerCase()) : c.startsWith(p);
}

// ───────────────────────────── process management ─────────────────────────────
let TMP = "";
let apiChild = null;
let viteChild = null;
let browserChild = null;
let cdp = null;
let cleaned = false;
let stopping = false; // true once cleanup starts: exits after that are expected
let serverDown = ""; // set when the API or Vite dies mid-run; every loop stops on it

/** A server that dies mid-run makes every later screen look "quiet": fail loudly instead. */
function watchServer(child, name) {
  child.on("exit", (code, signal) => {
    if (stopping) return;
    // The log goes away with the temp folder, so its last lines go into the report
    let last = "";
    try {
      last = fs.readFileSync(path.join(TMP, `${name}.log`), "utf8").trim().slice(-600);
    } catch {}
    serverDown = `${name} exited unexpectedly (code ${code}${signal ? `, signal ${signal}` : ""}); end of ${name}.log:\n${last}`;
    fail("server-died", serverDown);
  });
}

function startProcess(name, cmd, args, options, logFile) {
  const child = spawn(cmd, args, { ...options, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const out = fs.createWriteStream(logFile);
  child.stdout.on("data", (d) => out.write(d));
  child.stderr.on("data", (d) => out.write(d));
  child.on("exit", (code, signal) => {
    out.write(`\n[ui-smoke] ${name} exited code=${code} signal=${signal}\n`);
    out.end();
  });
  child.on("error", (e) => out.write(`\n[ui-smoke] ${name} spawn error: ${e.message}\n`));
  return child;
}

/** Stop a child we spawned (and its own children), by PID only. */
async function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((r) => child.once("exit", r));
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try {
      child.kill("SIGTERM");
    } catch {}
  }
  await Promise.race([exited, sleep(5000)]);
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill("SIGKILL");
    } catch {}
    await Promise.race([exited, sleep(2000)]);
  }
}

async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  stopping = true;
  try {
    if (cdp && !cdp.closed) await cdp.send("Browser.close", {}, undefined, 3000).catch(() => {});
  } catch {}
  try {
    cdp?.close();
  } catch {}
  await stopProcess(browserChild);
  await stopProcess(viteChild);
  await stopProcess(apiChild);
  if (TMP && fs.existsSync(TMP)) {
    if (OPTS.artifacts) {
      for (const f of ["api.log", "vite.log", "browser.log"]) {
        try {
          fs.copyFileSync(path.join(TMP, f), path.join(OPTS.artifacts, f));
        } catch {}
      }
    }
    for (let i = 0; i < 20 && fs.existsSync(TMP); i++) {
      try {
        fs.rmSync(TMP, { recursive: true, force: true });
      } catch {
        await sleep(300);
      }
    }
    if (fs.existsSync(TMP)) log(`⚠ could not delete temp folder ${TMP}`);
  }
}

function lastResortCleanupSync() {
  for (const c of [browserChild, viteChild, apiChild]) {
    if (c && c.exitCode === null && c.signalCode === null) {
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      else {
        try {
          c.kill("SIGKILL");
        } catch {}
      }
    }
  }
  if (TMP) {
    try {
      fs.rmSync(TMP, { recursive: true, force: true });
    } catch {}
  }
}

for (const sig of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) {
  process.on(sig, () => {
    log(`\n${sig} received — stopping processes and deleting temp files...`);
    cleanup().finally(() => process.exit(130));
  });
}
process.on("exit", () => {
  if (!cleaned) lastResortCleanupSync();
});

// ───────────────────────────── DevTools Protocol client ─────────────────────────────
class Cdp {
  constructor(url) {
    this.url = url;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.closed = false;
  }
  async open() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error(`cannot connect to ${this.url}`));
    });
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(typeof m.data === "string" ? m.data : Buffer.from(m.data).toString());
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
          else p.resolve(msg.result);
        }
        return;
      }
      for (const fn of this.handlers.get(msg.method) || []) {
        try {
          fn(msg.params || {}, msg.sessionId);
        } catch (e) {
          log(`[ui-smoke] handler for ${msg.method} failed: ${e.message}`);
        }
      }
    };
    this.ws.onclose = () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error("DevTools connection closed"));
      this.pending.clear();
    };
  }
  send(method, params = {}, sessionId, timeoutMs = 30000) {
    if (this.closed) return Promise.reject(new Error("DevTools connection closed"));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`DevTools timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

// ───────────────────────────── code injected into every document ─────────────────────────────
// Runs before the app's own scripts (Page.addScriptToEvaluateOnNewDocument). Must not reference
// anything from this file's scope.
function pageInit() {
  if (window.__smokeLib) return;
  const report = (o) => {
    try {
      if (typeof window.__uiSmokeReport === "function") window.__uiSmokeReport(JSON.stringify(o));
    } catch (e) {}
  };

  // 1) src/main.tsx sends every API call to http://127.0.0.1:38491 (the installed app with the
  //    shop's real data). Rewrite to same-origin so the Vite proxy forwards to the test API.
  const PROD = /^(?:https?:)?\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(?:38491|38492)(?=[/?#]|$)/i;
  const rewrite = (u) => (typeof u === "string" && PROD.test(u) ? u.replace(PROD, "") || "/" : u);
  const nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      if (typeof input === "string") input = rewrite(input);
      else if (input instanceof URL) input = rewrite(input.href);
      else if (input && typeof input.url === "string" && PROD.test(input.url)) input = new Request(rewrite(input.url), input);
    } catch (e) {}
    return nativeFetch(input, init);
  };
  const nativeXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    return nativeXhrOpen.call(this, method, rewrite(String(url)), ...rest);
  };
  if (window.EventSource) {
    const NativeES = window.EventSource;
    const ES = function (url, cfg) {
      return new NativeES(rewrite(String(url)), cfg);
    };
    ES.prototype = NativeES.prototype;
    window.EventSource = ES;
  }

  // 2) Native dialogs are forbidden in this codebase (they steal focus in Electron).
  for (const k of ["alert", "confirm", "prompt"]) {
    window[k] = function (msg) {
      report({ type: "native-dialog", kind: k, message: String(msg ?? "") });
      return k === "confirm" ? false : k === "prompt" ? null : undefined;
    };
  }

  // 3) Never reach a printer or an external site (WhatsApp links, etc.).
  window.print = function () {
    report({ type: "print" });
  };
  const nativeOpen = window.open.bind(window);
  window.open = function (url, target, features) {
    const u = url == null ? "" : String(url);
    const local = !u || u === "about:blank" || (u.startsWith("/") && !u.startsWith("//")) || u.startsWith("#") || u.startsWith("blob:") || u.startsWith(location.origin + "/");
    if (!local) {
      report({ type: "external-open", url: u.slice(0, 200) });
      return null;
    }
    report({ type: "popup", url: u.slice(0, 120) });
    const w = nativeOpen(u, target, features);
    try {
      if (w) w.print = () => report({ type: "print" });
    } catch (e) {}
    return w;
  };

  // 4) DOM activity clock, so the runner can wait for the screen to settle.
  window.__smokeLastMutation = performance.now();
  new MutationObserver(() => {
    window.__smokeLastMutation = performance.now();
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });

  // 4b) A number that could not be computed is a fault although nothing crashes: the profit page once showed
  //     NaN and 0.00 for months because it read names the server never sent. Each text is reported once.
  const nonsense = new Set();
  setInterval(() => {
    const hit = (document.body?.innerText ?? "").match(/.{0,40}(\bNaN\b|\bundefined\b|\[object |Invalid Date|\bInfinity\b).{0,20}/);
    const text = hit && `${location.hash} shows ${hit[1]}: ${hit[0].replace(/\s+/g, " ")}`;
    if (!text || nonsense.has(text)) return;
    nonsense.add(text);
    console.error(`[ui-smoke] ${text}`);
  }, 250);

  // 5) Helpers the runner calls through Runtime.evaluate.
  const CAND = 'button, [role=button], [role=tab], [role=combobox], [aria-haspopup]:not([aria-haspopup=false])';
  const lib = {
    norm(s) {
      return String(s || "")
        .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
        .replace(/[0-9\u0660-\u0669\u06f0-\u06f9]+(?:[.,٫][0-9\u0660-\u0669\u06f0-\u06f9]+)*/g, "#")
        .replace(/\s+/g, " ")
        .trim();
    },
    vis(e) {
      if (!e || !e.isConnected) return false;
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const s = getComputedStyle(e);
      return s.visibility !== "hidden" && s.display !== "none";
    },
    disabled(e) {
      return e.disabled === true || e.getAttribute("aria-disabled") === "true" || !!e.closest("fieldset[disabled]");
    },
    label(e) {
      const parts = [e.innerText, e.getAttribute("aria-label"), e.getAttribute("title")].filter(Boolean).map((x) => lib.norm(x));
      return [...new Set(parts)].join(" ").slice(0, 90);
    },
    icon(e) {
      const svg = e.querySelector('svg[class*="lucide-"]');
      if (!svg) return "";
      return [...svg.classList].find((c) => c.startsWith("lucide-") && c !== "lucide") || "";
    },
    context(e, groupable = true) {
      const row = e.closest("tbody tr, [role=row]");
      if (row && !row.closest("thead")) {
        const table = row.closest("table, [role=table], [role=grid]");
        const ths = table ? [...table.querySelectorAll("th, [role=columnheader]")].slice(0, 3).map((t) => lib.norm(t.innerText).slice(0, 20)).join("/") : "";
        return { ctx: "row:" + ths, row: true };
      }
      const p = e.parentElement;
      // Many identical siblings (product tiles, date presets) count as one control. Tabs, selects
      // and menus are never collapsed: every tab of a 16-tab list must be opened.
      if (p && groupable) {
        const same = [...p.children].filter((s) => s.tagName === e.tagName && s.className === e.className);
        if (same.length >= 6) return { ctx: "grid:" + String(p.className || p.tagName).slice(0, 60), grid: true };
      }
      return { ctx: "" };
    },
    topDialog() {
      const ds = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter((d) => lib.vis(d) && d.getAttribute("data-state") !== "closed");
      return ds.length ? ds[ds.length - 1] : null;
    },
    layers() {
      const out = [];
      for (const d of document.querySelectorAll("[role=dialog], [role=alertdialog]")) {
        if (!lib.vis(d) || d.getAttribute("data-state") === "closed") continue;
        const t = d.querySelector("h2, h3, [role=heading]");
        const inPopper = !!d.closest("[data-radix-popper-content-wrapper]");
        out.push({ kind: inPopper ? "popover" : d.getAttribute("role"), title: lib.norm(t ? t.innerText : d.getAttribute("aria-label") || "").slice(0, 80) });
      }
      for (const w of document.querySelectorAll("[data-radix-popper-content-wrapper]")) {
        if (!lib.vis(w) || w.querySelector("[role=tooltip]") || w.querySelector("[role=dialog]")) continue;
        const kind = w.querySelector("[role=listbox]") ? "listbox" : w.querySelector("[role=menu]") ? "menu" : "popover";
        out.push({ kind, title: lib.norm(w.innerText).slice(0, 60) });
      }
      for (const d of document.querySelectorAll("[data-vaul-drawer]")) if (lib.vis(d)) out.push({ kind: "drawer", title: lib.norm(d.innerText).slice(0, 60) });
      return out;
    },
    crash() {
      const t = document.body ? document.body.innerText : "";
      if (!t.includes("حدث خطأ غير متوقع في هذه الشاشة")) return null;
      const p = document.querySelector("p[dir=ltr]");
      return ((p && p.innerText) || "error boundary shown").slice(0, 400);
    },
    /** Vite's dev error overlay (raised by @replit/vite-plugin-runtime-error-modal on any uncaught
     *  error) covers the page; the error itself is already recorded, so remove the overlay. */
    dismissOverlays() {
      const o = [...document.querySelectorAll("vite-error-overlay")];
      o.forEach((e) => e.remove());
      return o.length;
    },
    ready() {
      if (lib.crash()) return "crash";
      if (location.hash.startsWith("#/login")) return document.querySelector("input[type=password]") ? "login" : "";
      return document.querySelector("main") ? "main" : "";
    },
    stateKey() {
      const main = document.querySelector("main");
      if (!main) return location.hash + " | (no main)";
      const tabs = [...main.querySelectorAll("[role=tab][aria-selected=true]")].filter(lib.vis).map((t) => lib.norm(t.innerText).slice(0, 30));
      const heads = [...main.querySelectorAll("h1, h2, h3")].filter(lib.vis).map((h) => lib.norm(h.innerText).slice(0, 30)).slice(0, 6);
      const ths = [...main.querySelectorAll("table")].filter(lib.vis).map((t) => {
        const th = t.querySelector("th");
        return th ? lib.norm(th.innerText).slice(0, 20) : "";
      }).slice(0, 4);
      return [location.hash, tabs.join(","), heads.join(","), ths.join(",")].join(" | ");
    },
    /** mode "page": controls inside <main>; mode "dialog": only tabs / selects / menu triggers of the top dialog. */
    scan(mode) {
      const scope = mode === "dialog" ? lib.topDialog() : document.querySelector("main");
      const els = [];
      const out = [];
      if (!scope) {
        window.__smokeCands = els;
        return out;
      }
      const seen = new Set();
      const add = (e, item) => {
        if (seen.has(e)) return;
        seen.add(e);
        els.push(e);
        out.push({ i: els.length - 1, ...item });
      };
      for (const e of scope.querySelectorAll(CAND)) {
        if (!lib.vis(e) || lib.disabled(e) || e.matches("a[href]")) continue;
        const role = e.getAttribute("role");
        const pop = e.getAttribute("aria-haspopup");
        const kind = role === "tab" ? "tab" : role === "combobox" || pop === "listbox" ? "select" : pop ? "menu" : "button";
        if (mode === "dialog") {
          if (kind === "button") continue;
          if (e.closest("[role=dialog], [role=alertdialog]") !== scope) continue;
        }
        const c = lib.context(e, kind === "button");
        const lab = lib.label(e);
        const ic = lib.icon(e);
        const list = kind === "tab" ? e.closest("[role=tablist]") : null;
        const firstTab = list ? list.querySelector("[role=tab]") : null;
        add(e, {
          kind,
          label: lab || ic || "(unlabelled " + e.tagName.toLowerCase() + ")",
          sig: kind + "|" + c.ctx + "|" + (c.grid ? "" : lab + (ic ? "#" + ic : "")),
          selected: e.getAttribute("aria-selected") === "true" || e.getAttribute("data-state") === "active",
          // Controls inside a tab panel depend on the screen state; the rest (page header,
          // toolbars) are the same in every tab and only need opening once per route.
          inPanel: !!e.closest("[role=tabpanel]"),
          tablist: firstTab ? lib.norm(firstTab.innerText).slice(0, 30) : "",
          group: !!(c.row || c.grid),
        });
      }
      if (mode !== "dialog") {
        // Clickable table rows (e.g. a customer row opens its statement).
        for (const e of scope.querySelectorAll("tbody tr, [role=row]")) {
          if (seen.has(e) || !lib.vis(e) || e.closest("thead") || getComputedStyle(e).cursor !== "pointer") continue;
          const c = lib.context(e.firstElementChild || e);
          add(e, { kind: "row", label: "row: " + lib.norm(e.innerText).slice(0, 50), sig: "row|" + c.ctx, inPanel: !!e.closest("[role=tabpanel]"), group: true });
        }
        // Clickable cards / tiles without a button role.
        for (const e of scope.querySelectorAll('[class*="cursor-pointer"]')) {
          if (seen.has(e) || !lib.vis(e) || e.matches("label, a, input, select, textarea, tr")) continue;
          if (e.parentElement && e.parentElement.closest('[class*="cursor-pointer"]')) continue;
          if (e.closest(CAND + ", a, label, tr, [role=row]")) continue;
          if (e.querySelector(CAND + ", a, input, select, textarea, label")) continue;
          const c = lib.context(e);
          const lab = lib.label(e).slice(0, 60);
          add(e, { kind: "card", label: lab || "(clickable " + e.tagName.toLowerCase() + ")", sig: "card|" + c.ctx + "|" + (c.grid ? "" : lab.slice(0, 40)), inPanel: !!e.closest("[role=tabpanel]"), group: !!(c.row || c.grid) });
        }
      }
      // Repeated row actions / tiles: open the first and the last instance (different data,
      // e.g. the walk-in customer vs a customer with debt), skip the ones in between.
      const bySig = new Map();
      out.forEach((it, idx) => {
        if (!it.group) return;
        if (!bySig.has(it.sig)) bySig.set(it.sig, []);
        bySig.get(it.sig).push(idx);
      });
      const drop = new Set();
      for (const [sig, idxs] of bySig) {
        idxs.forEach((idx, j) => {
          if (j === 0) out[idx].sig = sig + "@first";
          else if (j === idxs.length - 1) out[idx].sig = sig + "@last";
          else drop.add(idx);
        });
      }
      window.__smokeCands = els;
      return out.filter((_, idx) => !drop.has(idx));
    },
    point(i) {
      const e = (window.__smokeCands || [])[i];
      if (!e || !e.isConnected || !lib.vis(e)) return { error: "gone" };
      e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      let pts;
      if (e.matches("tr, [role=row]")) {
        pts = [...e.children]
          .filter((c) => lib.vis(c) && !c.querySelector("button, a, input, select, textarea, [role=button], [role=combobox], [role=checkbox], [role=switch]"))
          .map((c) => {
            const b = c.getBoundingClientRect();
            return [b.left + b.width / 2, b.top + b.height / 2];
          });
      } else {
        const r = e.getBoundingClientRect();
        pts = [
          [r.left + r.width / 2, r.top + r.height / 2],
          [r.left + Math.min(8, r.width / 3), r.top + r.height / 2],
          [r.right - Math.min(8, r.width / 3), r.top + r.height / 2],
        ];
      }
      for (const [x, y] of pts) {
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        const hit = document.elementFromPoint(x, y);
        if (hit && (hit === e || e.contains(hit))) return { x, y };
      }
      return { error: "covered" };
    },
    closePoint() {
      const ds = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].filter((d) => lib.vis(d) && d.getAttribute("data-state") !== "closed");
      const top = ds[ds.length - 1];
      if (!top) return { error: "none" };
      const btns = [...top.querySelectorAll("button")].filter(lib.vis);
      const pick =
        btns.find((b) => /^(close|إغلاق|إلغاء|رجوع|تراجع|×|✕)$/i.test(lib.norm(b.innerText || b.getAttribute("aria-label") || ""))) ||
        btns.find((b) => !lib.norm(b.innerText) && b.querySelector(".lucide-x"));
      if (!pick) return { error: "no close button" };
      const r = pick.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
  };
  window.__smokeLib = lib;
}

// ───────────────────────────── shared run state ─────────────────────────────
const failures = [];
const warnings = [];
const routeStats = [];
let currentRoute = "(start-up)";
let currentAction = "start-up";
let R = null; // stats of the route being crawled
let UI = "";
let API_BASE = "";
let ADMIN_TOKEN = "";
let pageSession = null;
let pageTargetId = null;
let shotCount = 0;
const inflight = new Map();
let lastMainNavigation = 0;

/** Set by a regression check: (method, path) => { delayMs } | { refuse: "message" } | null */
let interceptApi = null;
let selfCheck = false; // true while the sensors are being proven at start-up
function fail(type, message, extra = {}) {
  const f = { type, message: String(message).slice(0, 1500), route: currentRoute, action: currentAction, at: elapsed(), ...extra };
  failures.push(f);
  R?.failures.push(f);
  if (!selfCheck) log(`  ✗ ${type}: ${f.message.split("\n")[0].slice(0, 220)}\n      while: ${currentAction}`);
  return f;
}
function warn(type, message) {
  warnings.push({ type, message: String(message).slice(0, 400), route: currentRoute, action: currentAction });
  vlog(`  ! ${type}: ${String(message).slice(0, 200)}`);
}
function setAction(a) {
  currentAction = a;
  vlog(`  · ${a}`);
}

const page = {
  send: (method, params = {}, timeoutMs) => cdp.send(method, params, pageSession, timeoutMs),
  async eval(expression, timeoutMs = 15000) {
    const r = await page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  },
  async lib(fn, ...args) {
    return page.eval(`window.__smokeLib ? window.__smokeLib.${fn}(${args.map((a) => JSON.stringify(a)).join(",")}) : null`);
  },
};

async function snap(tag) {
  if (!OPTS.artifacts) return null;
  try {
    const r = await page.send("Page.captureScreenshot", { format: "png" }, 15000);
    const file = path.join(OPTS.artifacts, "shots", `${String(++shotCount).padStart(3, "0")}-${tag.replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 60)}.png`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    return file;
  } catch {
    return null;
  }
}

function apiPathOf(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}
function isRealShopUrl(url) {
  try {
    const u = new URL(url);
    return /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname) && REAL_SHOP_PORTS.includes(Number(u.port));
  } catch {
    return false;
  }
}

function formatConsoleArgs(args = []) {
  const vals = args.map((a) => (a.type === "string" ? a.value : a.description ?? (a.value !== undefined ? JSON.stringify(a.value) : a.unserializableValue ?? a.type)));
  if (typeof vals[0] === "string" && /%[sdoOif]/.test(vals[0])) {
    let i = 1;
    const head = vals[0].replace(/%[sdoOif]/g, () => (i < vals.length ? String(vals[i++]) : ""));
    return [head, ...vals.slice(i)].join(" ");
  }
  return vals.join(" ");
}

// ───────────────────────────── browser wiring ─────────────────────────────
function findBrowser() {
  const local = process.env.LOCALAPPDATA || "";
  const candidates = [
    OPTS.browser,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    local && path.join(local, "Google/Chrome/Application/chrome.exe"),
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

async function launchBrowser() {
  const exe = findBrowser();
  if (!exe) throw new Error("No Chrome or Edge found (pass --browser=<path to chrome.exe>)");
  const profile = path.join(TMP, "browser-profile");
  fs.mkdirSync(profile, { recursive: true });
  const args = [
    ...(OPTS.headed ? [] : ["--headless=new"]),
    "--remote-debugging-port=0", // the browser picks a free port and writes it to DevToolsActivePort
    `--user-data-dir=${profile}`,
    `--window-size=${VIEW_W},${VIEW_H}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-default-apps",
    "--disable-breakpad",
    "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication",
    "--metrics-recording-only",
    "--no-pings",
    "--mute-audio",
    "--password-store=basic",
    "--lang=ar",
    "about:blank",
  ];
  browserChild = startProcess("browser", exe, args, {}, path.join(TMP, "browser.log"));
  const portFile = path.join(profile, "DevToolsActivePort");
  const wsUrl = await waitFor(
    () => {
      if (browserChild.exitCode !== null) throw fatal(`the browser exited with code ${browserChild.exitCode} (see browser.log)`);
      if (!fs.existsSync(portFile)) return null;
      const [port, p] = fs.readFileSync(portFile, "utf8").split(/\r?\n/);
      return port && p ? `ws://127.0.0.1:${port}${p}` : null;
    },
    30000,
    "the browser's DevTools endpoint",
  );
  cdp = new Cdp(wsUrl);
  await cdp.open();
  log(`  browser: ${path.basename(exe)} (pid ${browserChild.pid})${OPTS.headed ? " [headed]" : ""}`);

  await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => {});
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  cdp.on("Target.targetCreated", ({ targetInfo }) => {
    // Pop-up windows (print previews, statements) are closed a few seconds after they open.
    if (targetInfo.type === "page" && targetInfo.openerId && pageTargetId && targetInfo.targetId !== pageTargetId) {
      setTimeout(() => cdp.send("Target.closeTarget", { targetId: targetInfo.targetId }).catch(() => {}), 4000);
    }
  });

  const { targetInfos } = await cdp.send("Target.getTargets");
  let target = targetInfos.find((t) => t.type === "page");
  if (!target) target = { targetId: (await cdp.send("Target.createTarget", { url: "about:blank" })).targetId };
  pageTargetId = target.targetId;
  pageSession = (await cdp.send("Target.attachToTarget", { targetId: pageTargetId, flatten: true })).sessionId;

  wirePageEvents();
  await page.send("Runtime.addBinding", { name: "__uiSmokeReport" });
  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${pageInit.toString()})();` });
  await page.send("Runtime.enable");
  await page.send("Network.enable");
  await page.send("Log.enable");
  await page.send("Page.setInterceptFileChooserDialog", { enabled: true }).catch(() => {});
  await page.send("Emulation.setDeviceMetricsOverride", { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  const uiPort = new URL(UI).port;
  await page.send("Fetch.enable", {
    patterns: [
      ...REAL_SHOP_PORTS.flatMap((p) => [`*://127.0.0.1:${p}/*`, `*://localhost:${p}/*`, `*://[::1]:${p}/*`]),
      { urlPattern: "https://*" },
      { urlPattern: "wss://*" },
      { urlPattern: `http://127.0.0.1:${uiPort}/api/*` },
    ].map((p) => (typeof p === "string" ? { urlPattern: p } : p)),
  });
}

function wirePageEvents() {
  const mine = (sid) => sid === pageSession;

  cdp.on("Fetch.requestPaused", async ({ requestId, request }, sid) => {
    if (!mine(sid)) return;
    const url = request.url;
    const method = request.method;
    try {
      if (isRealShopUrl(url)) {
        fail("real-shop-request", `${method} ${url} was aimed at the installed app's port (blocked before leaving the browser)`);
        await cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sid);
        return;
      }
      if (/^(https|wss):/i.test(url)) {
        warn("external-request-blocked", `${method} ${url}`);
        await cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sid);
        return;
      }
      const p = apiPathOf(url);
      if (p === "/api/__ui_smoke_canary__") {
        await cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 503, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from('{"error":"canary"}').toString("base64") }, sid);
        return;
      }
      const forced = interceptApi?.(method, p);
      if (forced?.refuse) {
        await cdp.send("Fetch.fulfillRequest", { requestId, responseCode: 400, responseHeaders: [{ name: "Content-Type", value: "application/json" }], body: Buffer.from(JSON.stringify({ error: forced.refuse })).toString("base64") }, sid);
        return;
      }
      if (forced?.delayMs) await sleep(forced.delayMs);
      const stub = forced?.allow ? null : STUBBED_ENDPOINTS.find(([re]) => re.test(p));
      if (stub || method === "DELETE") {
        warn(stub ? "side-effect-stubbed" : "delete-neutralised", `${method} ${p}${stub ? ` (${stub[1]})` : ""}`);
        await cdp.send(
          "Fetch.fulfillRequest",
          {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: "Content-Type", value: "application/json" }],
            body: Buffer.from(JSON.stringify({ success: true, ok: true, stubbedByUiSmokeTest: true })).toString("base64"),
          },
          sid,
        );
        return;
      }
      await cdp.send("Fetch.continueRequest", { requestId }, sid);
    } catch {
      // the request was cancelled meanwhile
    }
  });

  cdp.on("Network.requestWillBeSent", ({ requestId, request }, sid) => {
    if (!mine(sid)) return;
    const p = apiPathOf(request.url);
    if (p.startsWith("/api/") && !p.startsWith("/api/mobile/stream")) inflight.set(requestId, { url: request.url, method: request.method, t: Date.now() });
  });
  const serverErrors = new Map();
  cdp.on("Network.responseReceived", ({ requestId, response }, sid) => {
    if (!mine(sid)) return;
    const p = apiPathOf(response.url);
    if (!p.startsWith("/api/")) return;
    const method = inflight.get(requestId)?.method || "";
    if (response.status >= 500) serverErrors.set(requestId, fail("api-5xx", `${method} ${p} -> HTTP ${response.status}`));
    else if (response.status === 403 && currentUser.strict) fail("refused-request", `${method} ${p} -> HTTP 403: the screen offers something ${currentUser.username} may not do`);
    else if (response.status >= 400) warn(`api-${response.status}`, `${method} ${p}`);
  });
  cdp.on("Network.loadingFinished", ({ requestId }, sid) => {
    if (!mine(sid)) return;
    inflight.delete(requestId);
    const f = serverErrors.get(requestId);
    if (f) {
      serverErrors.delete(requestId);
      page
        .send("Network.getResponseBody", { requestId }, 5000)
        .then((b) => (f.message += ` — ${(b.base64Encoded ? Buffer.from(b.body, "base64").toString() : b.body).slice(0, 300)}`))
        .catch(() => {});
    }
  });
  let unreachable = 0;
  cdp.on("Network.loadingFailed", ({ requestId, errorText, canceled, blockedReason }, sid) => {
    if (!mine(sid)) return;
    const info = inflight.get(requestId);
    inflight.delete(requestId);
    if (!info || canceled || blockedReason || /ERR_ABORTED/.test(errorText || "")) return;
    const msg = `${info.method} ${apiPathOf(info.url)}: ${errorText}`;
    // A healthy run never has refused / reset API connections: the API or Vite is gone.
    if (/ERR_CONNECTION_(REFUSED|RESET|CLOSED)|ERR_EMPTY_RESPONSE/.test(errorText || "") && unreachable++ < 3) fail("api-unreachable", msg);
    else warn("api-network-failure", msg);
  });

  cdp.on("Runtime.consoleAPICalled", ({ type, args }, sid) => {
    if (!mine(sid) || (type !== "error" && type !== "assert")) return;
    const text = formatConsoleArgs(args);
    const allowed = CONSOLE_ERROR_ALLOWLIST.find(([re]) => re.test(text));
    if (allowed) warn("console.error (allowlisted)", text);
    else fail("console.error", text);
  });
  cdp.on("Runtime.exceptionThrown", ({ exceptionDetails: d }, sid) => {
    if (!mine(sid)) return;
    fail("uncaught-exception", `${d.exception?.description || d.text}${d.url ? `\n    at ${d.url}:${d.lineNumber + 1}` : ""}`);
  });
  cdp.on("Log.entryAdded", ({ entry }, sid) => {
    if (!mine(sid) || entry.level !== "error" || entry.source === "network") return;
    warn(`browser-log-${entry.source}`, entry.text);
  });
  cdp.on("Runtime.bindingCalled", ({ name, payload }, sid) => {
    if (!mine(sid) || name !== "__uiSmokeReport") return;
    let o;
    try {
      o = JSON.parse(payload);
    } catch {
      return;
    }
    if (o.type === "native-dialog") fail("native-dialog", `window.${o.kind}(${JSON.stringify(o.message).slice(0, 160)}) — forbidden in this codebase; use <ConfirmDialog>/<Dialog>`);
    else if (o.type === "external-open") warn("external-window-blocked", o.url);
    else if (o.type === "print") warn("print-called", "window.print() (stubbed, nothing printed)");
    else if (o.type === "popup") warn("popup-opened", o.url || "about:blank");
  });
  cdp.on("Page.javascriptDialogOpening", ({ type, message }, sid) => {
    if (!mine(sid)) return;
    fail("native-dialog", `${type}("${message}") — forbidden in this codebase`);
    cdp.send("Page.handleJavaScriptDialog", { accept: false }, sid).catch(() => {});
  });
  cdp.on("Page.fileChooserOpened", (_p, sid) => mine(sid) && warn("file-chooser", "file picker opened (ignored)"));
  cdp.on("Page.frameNavigated", ({ frame }, sid) => {
    if (!mine(sid) || frame.parentId) return;
    lastMainNavigation = Date.now();
    inflight.clear();
  });
  cdp.on("Target.targetCrashed", ({ targetId }) => targetId === pageTargetId && fail("renderer-crash", "the page's renderer process crashed"));
}

// ───────────────────────────── input & waiting ─────────────────────────────
async function mouseClick(x, y) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}
async function pressEscape() {
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  }
}
/** Wait until no /api request is in flight and the DOM has been quiet for `quiet` ms. */
async function settle({ min = 120, quiet = 220, max = 4000 } = {}) {
  const start = Date.now();
  await sleep(min);
  while (Date.now() - start < max) {
    let idle = 0;
    try {
      idle = await page.eval("performance.now() - (window.__smokeLastMutation || 0)", 5000);
    } catch {
      idle = 0;
    }
    const busy = [...inflight.values()].some((r) => Date.now() - r.t < 10000);
    if (!busy && idle >= quiet) return;
    await sleep(60);
  }
}
async function waitReady(timeoutMs = 60000) {
  return waitFor(() => page.lib("ready"), timeoutMs, "the app to render");
}
async function clickSelector(selector) {
  const pt = await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!pt) throw new Error(`element not found: ${selector}`);
  await mouseClick(pt.x, pt.y);
}

// ───────────────────────────── API + seed ─────────────────────────────
async function startApi(apiPort, dbPath) {
  apiChild = startProcess(
    "api",
    process.execPath,
    [API_ENTRY],
    {
      cwd: ROOT,
      env: { ...process.env, PORT: String(apiPort), DATABASE_URL: `file:${dbPath}`, JWT_SECRET: "", ADMIN_INITIAL_PASSWORD: "" },
    },
    path.join(TMP, "api.log"),
  );
  watchServer(apiChild, "api");
  let stdout = "";
  apiChild.stdout.on("data", (d) => (stdout += d.toString()));
  // Safety gate: the API must report exactly our temp DB before we send it anything.
  const reported = await waitFor(
    () => {
      if (apiChild.exitCode !== null) throw fatal(`API exited early with code ${apiChild.exitCode} (see api.log)`);
      const m = stdout.match(/USING DB PATH:\s*(.+)/);
      return m ? m[1].trim() : null;
    },
    30000,
    "the API to report its database path",
  );
  if (!samePath(reported, dbPath)) {
    await stopProcess(apiChild);
    throw new Error(`SAFETY STOP: the API opened ${reported} instead of the temp database ${dbPath}`);
  }
  await waitFor(
    async () => {
      if (apiChild.exitCode !== null) throw fatal(`API exited early with code ${apiChild.exitCode} (see api.log)`);
      const r = await fetch(`http://127.0.0.1:${apiPort}/api/healthz`).catch(() => null);
      return r?.ok;
    },
    30000,
    "GET /api/healthz",
  );
}

async function seed(base) {
  let token = "";
  const notes = [];
  const api = async (p, { method = "GET", body, auth = true, required = false } = {}) => {
    const res = await fetch(`${base}/api${p}`, {
      method,
      headers: { "Content-Type": "application/json", ...(auth && token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const msg = `${method} ${p} -> ${res.status} ${typeof data === "string" ? data.slice(0, 120) : JSON.stringify(data).slice(0, 160)}`;
      if (required) throw new Error(`seed step failed: ${msg}`);
      notes.push(msg);
    }
    return { ok: res.ok, status: res.status, data };
  };

  token = (await api("/auth/login", { method: "POST", auth: false, required: true, body: { username: "admin", password: "admin123" } })).data.token;
  token = (await api("/auth/change-password", { method: "POST", required: true, body: { currentPassword: "admin123", newPassword: ADMIN_PASSWORD } })).data.token;
  if (!token) throw new Error("seed: change-password returned no token");

  await api("/settings", { method: "PUT", body: { name: "محل الأمل للمواد الغذائية", address: "طرابلس - شارع الجمهورية", phone: "0910000000", footerNote: "شكراً لزيارتكم" } });

  const catalog = [
    ["سكر 1 كيلو", "مواد غذائية", "قطعة", 4.5, 6.5, 60],
    ["زيت ذرة 1.8 لتر", "مواد غذائية", "قطعة", 11, 14, 36],
    ["أرز 5 كيلو", "مواد غذائية", "قطعة", 19, 26, 25],
    ["معكرونة 500 غرام", "مواد غذائية", "قطعة", 2.1, 3, 90],
    ["شاي 100 غرام", "مشروبات", "قطعة", 3.2, 4.5, 4],
    ["عصير برتقال 1 لتر", "مشروبات", "قطعة", 3.8, 5.5, 48],
    ["مياه معدنية 1.5 لتر", "مشروبات", "قطعة", 0.9, 1.5, 120],
    ["صابون غسيل 3 كيلو", "منظفات", "قطعة", 14, 19, 18],
    ["شامبو 400 مل", "عناية شخصية", "قطعة", 7, 10.5, 3],
    ["قماش قطني", "أقمشة", "متر", 8, 12, 80],
    ["جبنة مثلثات", "ألبان", "قطعة", 5, 7.5, 40],
    ["تمر مجدول", "مواد غذائية", "كيلو جرام", 20, 28, 15],
  ];
  const pid = [];
  for (const [name, category, unit, cost, price, stock] of catalog) {
    const bc = await api("/products/generate-barcode", { required: true });
    const r = await api("/products", {
      method: "POST",
      required: true,
      body: {
        name, category, unit, barcode: bc.data.barcode,
        costLyd: cost, costUsd: +(cost / 7).toFixed(2), costCurrency: "LYD",
        sellPriceLyd: price, sellPriceUsd: +(price / 7).toFixed(2),
        minSellPriceLyd: +(price * 0.9).toFixed(2), minStock: 5, stock,
      },
    });
    pid.push(r.data?.id);
  }

  const cid = [];
  for (const [name, phone, address, creditLimitLyd] of [
    ["محل النور للمواد الغذائية", "0911111111", "طرابلس - جنزور", 3000],
    ["مقهى الواحة", "0922222222", "طرابلس - سوق الجمعة", 1500],
    ["ورشة السلام", "0944444444", "طرابلس - تاجوراء", 800],
  ]) {
    cid.push((await api("/customers", { method: "POST", required: true, body: { name, phone, address, creditLimitLyd } })).data?.id);
  }
  const sid = [];
  for (const [name, contact] of [["شركة الأمان للتوزيع", "0921112233"], ["مخازن الفرسان", "0933334455"]]) {
    sid.push((await api("/suppliers", { method: "POST", required: true, body: { name, contact } })).data?.id);
  }

  await api("/purchases", { method: "POST", body: { supplierId: sid[0], paidLyd: 500, paidUsd: 0, items: [
    { productId: pid[0], quantity: 40, unitCost: 4.5, costCurrency: "LYD" },
    { productId: pid[1], quantity: 24, unitCost: 11, costCurrency: "LYD" },
  ] } });
  await api("/purchases", { method: "POST", body: { supplierId: sid[1], paidLyd: 0, paidUsd: 0, items: [{ productId: pid[2], quantity: 20, unitCost: 19, costCurrency: "LYD" }] } });
  await api(`/suppliers/${sid[0]}/payments`, { method: "POST", body: { amountLyd: 150, amountUsd: 150 / 7, paymentMethod: "Cash", description: "دفعة على الحساب" } });

  const sess = await api("/register/sessions/open", { method: "POST", body: { openingFloatLyd: 300 } });
  const sessionId = sess.data?.session?.id;
  if (sessionId) {
    await api(`/register/sessions/${sessionId}/cash-move`, { method: "POST", body: { type: "IN", amountLyd: 100, reason: "تغذية فكة إضافية" } });
    await api(`/register/sessions/${sessionId}/cash-move`, { method: "POST", body: { type: "OUT", amountLyd: 25, reason: "ضيافة ونثريات" } });
  }

  const sale = (customerId, paidLyd, method, items, extra = {}) =>
    api("/invoices", { method: "POST", body: { customerId, paidLyd, exchangeRate: 7, paymentMethod: method, type: "Standard", items, ...extra } });
  const walkIn = 1;
  await sale(walkIn, 29, "CASH", [{ productId: pid[0], quantity: 2, unitPriceLyd: 6.5 }, { productId: pid[3], quantity: 4, unitPriceLyd: 3 }, { productId: pid[6], quantity: 2, unitPriceLyd: 1.5 }]);
  await sale(walkIn, 47, "CASH", [{ productId: pid[2], quantity: 1, unitPriceLyd: 26 }, { productId: pid[1], quantity: 1, unitPriceLyd: 14 }, { productId: pid[5], quantity: 1, unitPriceLyd: 5.5 }]);
  await sale(walkIn, 10.5, "BANK_CARD", [{ productId: pid[8], quantity: 1, unitPriceLyd: 10.5 }]);
  const credit1 = await sale(cid[0], 100, "CASH", [{ productId: pid[2], quantity: 6, unitPriceLyd: 26 }, { productId: pid[1], quantity: 4, unitPriceLyd: 14 }, { productId: pid[0], quantity: 10, unitPriceLyd: 6.5 }]);
  await sale(cid[1], 0, "CASH", [{ productId: pid[5], quantity: 12, unitPriceLyd: 5.5 }, { productId: pid[10], quantity: 8, unitPriceLyd: 7.5 }]);
  await sale(cid[2], 20, "CASH", [{ productId: pid[7], quantity: 3, unitPriceLyd: 19 }]);
  await sale(walkIn, 0, "CASH", [{ productId: pid[9], quantity: 2.5, unitPriceLyd: 12 }], { type: "Proforma" });
  await sale(walkIn, 56, "CASH", [{ productId: pid[11], quantity: 2, unitPriceLyd: 28 }]);

  const detail = await api(`/invoices/${credit1.data?.id}`);
  if (detail.data?.items?.length) {
    await api(`/invoices/${credit1.data.id}/returns`, { method: "POST", body: { items: [{ itemId: detail.data.items[0].id, returnQty: 1 }] } });
  }
  await api(`/customers/${cid[0]}/payments`, { method: "POST", body: { amountLyd: 150, paymentMethod: "CASH", description: "دفعة من الحساب" } });
  await api("/parked-sales", { method: "POST", body: { label: "طلب معلق للتجربة", customerId: cid[1], cart: [{ productId: pid[3], quantity: 3, unitPriceLyd: 3 }, { productId: pid[6], quantity: 6, unitPriceLyd: 1.5 }] } });

  for (const [description, amountLyd, category] of [["إيجار المحل", 1200, "إيجار"], ["فاتورة الكهرباء", 180, "مرافق"], ["مواصلات ونقل بضاعة", 95, "نقل"]]) {
    await api("/finance/expenses", { method: "POST", body: { description, amountLyd, category } });
  }
  await api("/finance/vaults/transfer", { method: "POST", body: { fromVaultId: 1, toVaultId: 2, amount: 100, currency: "LYD", notes: "تغذية درج الكاشير" } });

  // Payroll: one unpaid employee with an advance + bonus (shows «صرف الصافي»), one already paid
  // (payslip / payment history), one unpaid with nothing extra.
  const month = new Date().toISOString().slice(0, 7);
  const emp1 = await api("/salaries/employees", { method: "POST", required: true, body: { name: "علي المهدي", position: "أمين مخزن", monthlySalaryLyd: 1800 } });
  await api("/salaries/advances", { method: "POST", body: { employeeId: emp1.data?.id, type: "advance", amountLyd: 200, payrollMonth: month, vaultId: 1, notes: "سلفة منتصف الشهر" } });
  await api("/salaries/advances", { method: "POST", body: { employeeId: emp1.data?.id, type: "bonus", amountLyd: 100, payrollMonth: month, notes: "مكافأة جرد" } });
  const emp2 = await api("/salaries/employees", { method: "POST", required: true, body: { name: "سالم الورفلي", position: "كاشير", monthlySalaryLyd: 1500 } });
  await api("/salaries/pay", { method: "POST", body: { employeeId: emp2.data?.id, paymentMonth: month, vaultId: 1, notes: "راتب الشهر" } });
  await api("/salaries/employees", { method: "POST", required: true, body: { name: "خالد بن علي", position: "بائع", monthlySalaryLyd: 1300 } });

  await api("/scraps", { method: "POST", body: { productId: pid[5], quantity: 2, reason: "BREAKAGE", notes: "كسر أثناء التفريغ" } });
  await api("/requisitions/auto-replenish", { method: "POST" });
  await api("/stocktaking", { method: "POST", body: { title: "جرد نهاية الأسبوع", warehouseId: 1, type: "periodic", category: "all", notes: "" } });
  const wh = await api("/warehouses", { method: "POST", body: { name: "مخزن المنزل", type: "external", notes: "تخزين خارج المحل" } });
  const whId = wh.data?.id ?? wh.data?.warehouse?.id;
  if (whId) await api("/warehouses/transfers", { method: "POST", body: { fromWarehouseId: 1, toWarehouseId: whId, items: [{ productId: pid[3], quantity: 10 }], notes: "نقل فائض" } });
  for (const u of LIMITED_USERS) {
    await api("/users", { method: "POST", required: OPTS.cashier, body: { username: u.username, password: u.password, role: "sales", permissions: u.permissions, maxDiscountPct: 5 } });
  }

  // The payroll sheet must offer «صرف الصافي» — otherwise the regression check below is meaningless.
  const sheet = await api(`/salaries/payroll-sheet?month=${month}`, { required: true });
  const rows = sheet.data?.rows || [];
  if (!rows.some((r) => !r.isPaid && r.basicSalary > 0)) throw new Error("seed: the payroll sheet has no unpaid employee with a salary, so «صرف الصافي» would not be offered");
  if (!rows.some((r) => r.isPaid)) notes.push("payroll sheet has no paid employee (payslip paths not covered)");
  return { notes, token };
}

// ───────────────────────────── navigation & state ─────────────────────────────
async function recover(reason) {
  vlog(`    ↻ reload (${reason})`);
  await page.send("Page.reload", {}).catch(() => {});
  await sleep(300);
  const st = await waitReady(60000).catch(() => "");
  if (st === "login") await login({ checkLanding: false });
}

async function gotoRoute(route) {
  let state = await page.lib("ready").catch(() => "");
  if (state === "crash") await recover("error boundary still showing");
  const target = `#/${route}`;
  if ((await page.eval("location.hash")) === target) {
    await page.eval(`location.hash = '#/__ui_smoke_reset__'`);
    await sleep(120);
  }
  await page.eval(`location.hash = ${JSON.stringify(target)}`);
  state = await waitReady(30000);
  if (state === "login") {
    fail("logged-out", `opening ${target} showed the login screen`);
    await login({ checkLanding: false });
    await page.eval(`location.hash = ${JSON.stringify(target)}`);
    await waitReady(30000);
  }
  await settle({ min: 250, quiet: 350, max: 8000 });
  await page.lib("dismissOverlays");
  return page.lib("stateKey");
}

async function reachState(route, steps) {
  let key = await gotoRoute(route);
  for (const step of steps) {
    const cands = (await page.lib("scan", "page")) || [];
    const c = cands.find((x) => x.sig === step.sig);
    if (!c) return null;
    const pt = await page.lib("point", c.i);
    if (!pt || pt.error) return null;
    await mouseClick(pt.x, pt.y);
    await settle();
    if (await page.lib("crash")) return null;
    if ((await page.lib("layers")).length) await closeLayers(0);
    key = await page.lib("stateKey");
  }
  return key;
}

async function closeLayers(base = 0) {
  for (let i = 0; i < 6; i++) {
    if (((await page.lib("layers")) || []).length <= base) return true;
    await pressEscape();
    await settle({ min: 120, quiet: 150, max: 1500 });
  }
  for (let i = 0; i < 3; i++) {
    if (((await page.lib("layers")) || []).length <= base) break;
    const pt = await page.lib("closePoint");
    if (!pt || pt.error) break;
    warn("escape-ignored", `${currentAction}: Escape did not close the dialog; used its close button`);
    await mouseClick(pt.x, pt.y);
    await settle({ min: 150, quiet: 150, max: 1500 });
  }
  return ((await page.lib("layers")) || []).length <= base;
}

// ───────────────────────────── login ─────────────────────────────
let currentUser = { username: "admin", password: ADMIN_PASSWORD };

async function login({ navigate = false, checkLanding = true } = {}) {
  const previous = currentAction;
  setAction(`login as ${currentUser.username} through the real form`);
  if (navigate) await page.send("Page.navigate", { url: `${UI}/#/login` });
  else if (!(await page.eval("location.hash")).startsWith("#/login")) await page.eval("location.hash = '#/login'");
  // Vite may reload the page once after optimising dependencies on first visit: wait until the
  // form exists and no navigation happened for 2 s.
  await waitFor(
    async () => {
      if (viteChild && viteChild.exitCode !== null) throw fatal(`the Vite dev server exited with code ${viteChild.exitCode} (see vite.log)`);
      // A compile error in the frontend shows Vite's overlay instead of the app: report it now.
      const overlay = await page
        .eval("(() => { const o = document.querySelector('vite-error-overlay'); return o ? ((o.shadowRoot && o.shadowRoot.textContent) || o.textContent || 'Vite error overlay').replace(/\\s+/g, ' ').slice(0, 500) : ''; })()")
        .catch(() => "");
      if (overlay) throw fatal(`the frontend failed to build in Vite: ${overlay}`);
      return (await page.eval("!!document.querySelector('form input[type=password]') && !!document.querySelector('form button[type=submit]')").catch(() => false)) && Date.now() - lastMainNavigation > 2000;
    },
    180000,
    "the login form",
  );
  for (const [selector, text] of [["form input:not([type=password])", currentUser.username], ["form input[type=password]", currentUser.password]]) {
    await clickSelector(selector);
    await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.select && e.select(); })()`);
    await page.send("Input.insertText", { text });
  }
  await clickSelector("form button[type=submit]");
  await waitFor(() => page.eval("!!localStorage.getItem('token') && !!document.querySelector('main')"), 30000, "the app to open after login");
  await sleep(300);
  const landed = await page.eval("location.hash");
  const expected = `#/${currentUser.landing ?? "sales"}`;
  if (checkLanding && landed !== expected) fail("login", `${currentUser.username} landed on ${landed} after login, expected ${expected} (getFirstPermittedRoute)`);
  if (await page.eval("!!document.querySelector('[role=dialog]')")) {
    const t = await page.eval("document.querySelector('[role=dialog]').innerText.slice(0,120)");
    fail("login", `a dialog is open right after login: ${t}`);
  }
  setAction(previous);
}

/**
 * Prove the failure sensors work before trusting a quiet run: trigger one console.error, one
 * uncaught exception, one native alert and one HTTP 503 from inside the page, check that each
 * was caught, then discard them.
 */
async function sensorSelfCheck() {
  const before = failures.length;
  selfCheck = true;
  try {
    await page.eval(`(() => {
      console.error('[ui-smoke canary] console.error');
      setTimeout(() => { throw new Error('[ui-smoke canary] uncaught'); }, 0);
      window.alert('[ui-smoke canary] alert');
      fetch('/api/__ui_smoke_canary__').catch(() => {});
      return true;
    })()`);
    await waitFor(() => failures.length - before >= 4, 5000, "the sensor self-check events").catch(() => {});
    await sleep(800); // let Vite's error overlay for the canary exception arrive, then remove it
    await page.lib("dismissOverlays");
  } finally {
    selfCheck = false;
  }
  const got = failures.splice(before);
  const seen = (type) => got.some((f) => f.type === type);
  const missing = ["console.error", "uncaught-exception", "native-dialog", "api-5xx"].filter((t) => !seen(t));
  if (missing.length) throw new Error(`sensor self-check failed — not detected: ${missing.join(", ")}. The run would report false passes.`);
  log("  sensors proven: console.error, uncaught exception, native alert and HTTP 5xx are all detected");
}

// ───────────────────────────── the crawler ─────────────────────────────
async function exploreInsideLayer(trigger) {
  const done = new Set();
  for (let n = 0; n < 30; n++) {
    const items = (await page.lib("scan", "dialog")) || [];
    for (const it of items) if (it.kind === "tab" && it.selected) done.add(it.sig);
    const it = items.find((x) => !done.has(x.sig) && !denyReason(x.label));
    if (!it) return;
    done.add(it.sig);
    setAction(`${trigger} › «${it.label}»`);
    const before = ((await page.lib("layers")) || []).length;
    const pt = await page.lib("point", it.i);
    if (!pt || pt.error) continue;
    await mouseClick(pt.x, pt.y);
    await settle();
    R.innerClicks++;
    if (it.kind === "tab") R.dialogTabs++;
    const crash = await page.lib("crash");
    if (crash) {
      fail("error-boundary", `«حدث خطأ غير متوقع في هذه الشاشة» — ${crash}`, { screenshot: await snap(`crash-${R.route}`) });
      return "crash";
    }
    const after = (await page.lib("layers")) || [];
    if (after.length > before) {
      const inner = { trigger: `${trigger} › ${it.label}`, kind: after[after.length - 1].kind };
      if (OPTS.screenshots) inner.screenshot = await snap(`${R.route}-${inner.kind}-${it.label.slice(0, 30)}`);
      R.popovers.push(inner);
      await pressEscape();
      await settle({ min: 120, quiet: 150, max: 1500 });
    }
    if (((await page.lib("layers")) || []).length < before) return; // the dialog itself closed
  }
}

async function clickAndObserve(st, c) {
  const beforeHash = await page.eval("location.hash");
  const base = ((await page.lib("layers")) || []).length;
  const trigger = `#/${R.route}${st.label !== "initial" ? ` [${st.label}]` : ""} → «${c.label}»`;
  setAction(trigger);
  const failCount = failures.length;
  const pt = await page.lib("point", c.i);
  if (!pt || pt.error) {
    if (pt?.error === "covered") R.covered.push(c.label);
    return { kind: pt?.error || "gone" };
  }
  R.clicks++;
  await mouseClick(pt.x, pt.y);
  await settle();
  if (await page.lib("dismissOverlays")) warn("vite-error-overlay", `${trigger}: Vite showed its runtime-error overlay (the error is listed under failures)`);
  if (c.kind === "tab") R.tabs.add(c.label);
  R.attempted.push(c.label);

  const crash = await page.lib("crash");
  if (crash) {
    fail("error-boundary", `«حدث خطأ غير متوقع في هذه الشاشة» — ${crash}`, { screenshot: await snap(`crash-${R.route}`) });
    await recover("error boundary");
    return { kind: "crash" };
  }
  const hash = await page.eval("location.hash");
  if (hash.startsWith("#/login")) {
    fail("logged-out", `«${c.label}» ended the session`);
    await login({ checkLanding: false });
    return { kind: "navigate" };
  }
  if (hash !== beforeHash) {
    R.navigations.push(`«${c.label}» → ${hash}`);
    return { kind: "navigate" };
  }
  const layers = (await page.lib("layers")) || [];
  if (layers.length > base) {
    const top = layers[layers.length - 1];
    const rec = { trigger: c.label, state: st.label, kind: top.kind, title: top.title };
    if (top.kind === "dialog" || top.kind === "alertdialog" || top.kind === "drawer") R.dialogs.push(rec);
    else R.popovers.push(rec);
    vlog(`    ↳ ${top.kind}: ${top.title}`);
    if (OPTS.screenshots) rec.screenshot = await snap(`${R.role ? R.role + "-" : ""}${R.route}-${top.kind}-${(top.title || c.label).slice(0, 40)}`);
    if (top.kind !== "listbox" && top.kind !== "menu") {
      const r = await exploreInsideLayer(trigger);
      if (r === "crash") {
        await recover("error boundary inside dialog");
        return { kind: "crash" };
      }
    }
    setAction(`${trigger} (closing)`);
    if (!(await closeLayers(base))) {
      warn("dialog-stuck", `${trigger}: ${top.kind} «${top.title}» could not be closed with Escape or its close button`);
      await recover("stuck dialog");
    }
    const crash2 = await page.lib("crash");
    if (crash2) {
      fail("error-boundary", `after closing: «حدث خطأ غير متوقع في هذه الشاشة» — ${crash2}`, { screenshot: await snap(`crash-${R.route}`) });
      await recover("error boundary");
      return { kind: "crash" };
    }
    if (failures.length > failCount) failures[failures.length - 1].screenshot ??= await snap(`fail-${R.route}`);
    return { kind: top.kind };
  }
  if (failures.length > failCount) failures[failures.length - 1].screenshot ??= await snap(`fail-${R.route}`);
  const key = await page.lib("stateKey");
  if (key !== st.key) return { kind: "state", key };
  R.noEffect.push(c.label);
  return { kind: "none" };
}

async function crawlRoute(route, deadline, role = "") {
  R = {
    route, role, states: [], tabs: new Set(), dialogs: [], popovers: [], navigations: [], noEffect: [], skipped: [],
    covered: [], attempted: [], failures: [], clicks: 0, innerClicks: 0, dialogTabs: 0, ms: 0, budgetHit: false,
  };
  routeStats.push(R);
  currentRoute = `#/${route}${role ? ` (${role})` : ""}`;
  const t0 = Date.now();
  setAction(`open #/${route}`);
  const explored = new Set();
  const seenKeys = new Set();
  const stack = [{ steps: [], label: "initial", key: null }];
  await gotoRoute(route);
  if (await page.lib("crash")) {
    fail("error-boundary", `opening #/${route} crashed: ${await page.lib("crash")}`, { screenshot: await snap(`crash-${route}`) });
    await recover("error boundary on open");
    R.ms = Date.now() - t0;
    return;
  }

  while (stack.length) {
    if (serverDown) break;
    if (R.clicks >= ROUTE_MAX_CLICKS || Date.now() - t0 > ROUTE_MAX_MS || Date.now() > deadline) {
      R.budgetHit = true;
      warn("budget", `#/${route}: stopped after ${R.clicks} clicks / ${Math.round((Date.now() - t0) / 1000)}s`);
      break;
    }
    const st = stack[stack.length - 1];
    let key = await page.lib("stateKey");
    if (st.key === null) {
      st.key = key;
      if (seenKeys.has(key) || seenKeys.size >= MAX_STATES_PER_ROUTE) {
        stack.pop();
        continue;
      }
      seenKeys.add(key);
      R.states.push(st.label);
    } else if (key !== st.key) {
      setAction(`#/${route}: returning to [${st.label}]`);
      key = await reachState(route, st.steps);
      if (key !== st.key && st.steps.length === 0 && key) {
        // A page-level action changed the screen's data (e.g. generated new lists): the root
        // state now looks different. Keep exploring it under its new key.
        st.key = key;
        seenKeys.add(key);
      } else if (key !== st.key) {
        warn("state-unreachable", `#/${route}: could not return to [${st.label}]`);
        stack.pop();
        continue;
      }
    }
    const cands = (await page.lib("scan", "page")) || [];
    let next = null;
    for (const c of cands) {
      const k = c.inPanel ? `${st.key}::${c.sig}` : `route::${c.sig}`;
      if (explored.has(k)) continue;
      explored.add(k);
      if (c.kind === "tab" && c.selected) {
        R.tabs.add(c.label);
        continue;
      }
      const deny = denyReason(c.label);
      if (deny) {
        if (!R.skipped.some((s) => s.label === c.label)) R.skipped.push({ label: c.label, reason: deny });
        continue;
      }
      next = c;
      break;
    }
    if (!next) {
      stack.pop();
      continue;
    }
    const out = await clickAndObserve(st, next);
    if (out.kind === "state" && !seenKeys.has(out.key)) {
      // Switching to a sibling tab replaces the previous tab of the same tab list in the path.
      const base = next.kind === "tab" ? st.steps.filter((s) => !(s.tablist && s.tablist === next.tablist)) : st.steps;
      const steps = [...base, { sig: next.sig, label: next.label, tablist: next.kind === "tab" ? next.tablist : "" }];
      if (steps.length <= MAX_STATE_DEPTH) stack.push({ steps, label: steps.map((s) => s.label).join(" › "), key: null });
    }
  }
  // Leave the route clean.
  await closeLayers(0).catch(() => {});
  R.ms = Date.now() - t0;
  log(
    `  ${(`#/${route}` + (role ? ` (${role})` : "")).padEnd(24)} states ${String(R.states.length).padStart(2)}  tabs ${String(R.tabs.size).padStart(2)}  dialogs ${String(R.dialogs.length).padStart(3)}  popovers ${String(R.popovers.length).padStart(3)}  clicks ${String(R.clicks + R.innerClicks).padStart(3)}  failures ${R.failures.length}  (${(R.ms / 1000).toFixed(1)}s)`,
  );
}

// ───────────────────────────── regression checks ─────────────────────────────
const FN_KEY = (n) => ({ key: `F${n}`, code: `F${n}`, windowsVirtualKeyCode: 111 + n });
const ENTER_KEY = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
async function pressKey({ text, ...k }) {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...k, ...(text ? { text } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
}
/** Click the element a page expression returns; false when it is missing or disabled. */
async function clickFound(expression) {
  const pt = await page.eval(`(() => { const e = ${expression}; if (!e || e.disabled) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!pt) return false;
  await mouseClick(pt.x, pt.y);
  await settle({ min: 300, quiet: 250, max: 5000 });
  return true;
}
/** The last button (in the open dialog, if any) whose text matches. */
const button = (re) => `[...(window.__smokeLib.topDialog() || document.querySelector('main')).querySelectorAll('button')].reverse().find((b) => ${re}.test(b.innerText.trim()) && window.__smokeLib.vis(b))`;
const rowWith = (re) => `[...document.querySelectorAll('main tbody tr')].find((r) => ${re}.test(r.innerText))?.children[0]`;
const PAID_BOX = "[...document.querySelectorAll('main form input')].find((e) => e.inputMode === 'decimal')";
const shows = (text) => page.eval(`document.body.innerText.includes(${JSON.stringify(text)})`);
const cartSize = () => page.eval("Number(([...document.querySelectorAll('main button')].map((b) => b.innerText).find((t) => t.includes('إصدار وطباعة')) || '').match(/\\((\\d+)\\)\\s*$/)?.[1] || 0)");
async function testApi(p, body, method = body ? "POST" : "GET") {
  const r = await fetch(`${API_BASE}/api${p}`, { method, headers: { Authorization: `Bearer ${ADMIN_TOKEN}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${p} -> HTTP ${r.status}`);
  return r.json();
}
/** Change company settings of the throwaway shop. */
async function saveSettings(body) {
  const r = await fetch(`${API_BASE}/api/settings`, { method: "PUT", headers: { Authorization: `Bearer ${ADMIN_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`saving ${Object.keys(body)} -> HTTP ${r.status}`);
}
/** Lays a receipt out on paper of this width (mm): where its text and pictures start and end, and any text that is cut. */
const onPaper = (html, width) => page.eval(`(async () => {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;left:0;top:0;border:0;height:4000px;width:${width}mm";
  f.srcdoc = ${JSON.stringify(html)};
  const loaded = new Promise((done) => { f.onload = done; });
  document.body.append(f);
  await loaded;
  const d = f.contentDocument, texts = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT), boxes = [...d.querySelectorAll("img, svg")].map((e) => e.getBoundingClientRect());
  for (let n = texts.nextNode(); n; n = texts.nextNode()) { if (!n.data.trim()) continue; const r = d.createRange(); r.selectNodeContents(n); boxes.push(...r.getClientRects()); }
  const mm = (px) => Math.round((px * 254) / 96) / 10, drawn = boxes.filter((b) => b.width > 0);
  const cut = [...d.querySelectorAll("body, body *")].find((e) => getComputedStyle(e).overflowX === "hidden" && e.scrollWidth > e.clientWidth + 1);
  const out = { left: mm(Math.min(...drawn.map((b) => b.left))), right: mm(Math.max(...drawn.map((b) => b.right))), cut: cut ? cut.innerText.slice(0, 20) : "" };
  f.remove();
  return out;
})()`);
/** The label printing choices of a new shop. The crawl clicks the CPCL switch and the printer buttons, which save at once. */
async function resetLabelPrinting() {
  await saveSettings({ barcode_direct_cpcl: 0, barcode_printer: "" });
  await page.eval("['barcode_printer', 'barcode_protocol'].forEach((k) => localStorage.removeItem(k))");
}
/** Starts the app again on this page, with the desktop side that `source` pretends there from the first moment; null takes it away. */
let pretended = "";
async function restartOn(source, route) {
  if (pretended) await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: pretended });
  pretended = source ? (await page.send("Page.addScriptToEvaluateOnNewDocument", { source })).identifier : "";
  await page.eval(`(location.hash = '#/${route}', setTimeout(() => location.reload(), 50), 0)`);
  await sleep(600);
  await waitReady(20000);
}
/** Put one sugar in the cart and fill in the full payment. */
async function startSale() {
  if (!(await clickFound("[...document.querySelectorAll('main [class*=cursor-pointer]')].find((e) => /سكر/.test(e.innerText) && e.innerText.length < 200)"))) throw new Error("the sugar tile is missing");
  await pressKey(FN_KEY(8));
  await settle();
  if ((await cartSize()) !== 1) throw new Error("the sale did not start");
}

/** Plays the desktop app's side of the update card (desktop-app/main.js), which a browser does not have. */
async function pretendDesktop(status, check) {
  await page.eval(`window.__update = { calls: [], status: { current: "1.2.0", latest: null, percent: 0, error: null, phase: "idle", ...${JSON.stringify(status)} }, check: ${JSON.stringify(check)} };
    window.amjaadDesktop = { invoke: async (channel) => {
      const u = window.__update; u.calls.push(channel);
      if (channel === "update-status") return { ...u.status };
      if (channel === "update-check") return u.check;
      if (channel === "update-download") { u.status = { ...u.status, phase: "downloading", percent: 40, latest: u.check.latest, error: null }; return; }
      if (channel === "update-install") { u.status = { ...u.status, phase: "installing" }; return; }
      throw new Error("not in this test");
    } }; 0`);
  await gotoRoute("dashboard");
  await gotoRoute("settings");
}
const updateCard = () => page.eval("document.querySelector('[data-testid=app-update]')?.innerText.replace(/\\s+/g, ' ') ?? ''");
const updateCalls = (channel) => page.eval(`window.__update.calls.filter((c) => c === "${channel}").length`);
const setUpdate = (status) => page.eval(`Object.assign(window.__update.status, ${JSON.stringify(status)}); 0`);
const NEW_VERSION = { current: "1.2.0", latest: "1.2.1", available: true, size: 110_000_000, page: "https://github.com/" };

/** The total under the cart, with the discount. */
const totalBox = () => page.eval("document.querySelector('[data-testid=pos-invoice-total]')?.innerText.replace(/\\s+/g, ' ') ?? ''");
/** Open the discount window with F3 and type a number in its box, which must already have the focus. */
async function typeDiscount(text, tab) {
  await pressKey(FN_KEY(3));
  await settle();
  if (tab && !(await clickFound(button(tab)))) throw new Error("the discount window did not open, or has no " + tab);
  await page.send("Input.insertText", { text });
  await settle();
}

/** The inside of the desktop app's window as it opens (desktop-app/main.js: 1200x800). */
const inAppWindow = async (run) => {
  const size = (width, height) => page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await size(1184, 741);
  try {
    return await run();
  } finally {
    await size(VIEW_W, VIEW_H);
  }
};
/** Null when the open window fits the screen and the button is in view without scrolling. */
const fitsWithButton = (re) => page.eval(`(() => {
  const d = window.__smokeLib.topDialog(); if (!d) return 'no window opened';
  const w = d.getBoundingClientRect(), b = [...d.querySelectorAll('button')].find((x) => ${re}.test(x.innerText.trim()))?.getBoundingClientRect();
  if (w.top < 0 || w.bottom > innerHeight) return 'the window (' + Math.round(w.height) + ' px) is cut off by the screen (' + innerHeight + ' px)';
  if (!b || b.bottom > Math.min(w.bottom, innerHeight) || b.top < w.top) return 'the button is not in view';
  return d.scrollHeight > d.clientHeight + 2 ? 'the window has to be scrolled' : null;
})()`);
/**
 * What the print window puts on paper of this width with these page margins (mm), without a printer: the number of
 * sheets, the text, its edges (px), and the first thing that is cut off, covered or outside the page.
 */
const printedOn = async (paper, margin) => {
  const px = (mm) => Math.floor((mm * 96) / 25.4), height = 297;
  const show = async (media, w, h) => {
    await page.send("Emulation.setEmulatedMedia", { media });
    await page.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(400); // hidden things fade out and an open dialog can slide in again: until then, measuring and clicking miss
  };
  const pdf = await page.send("Page.printToPDF", { paperWidth: paper / 25.4, paperHeight: height / 25.4 }, 60000);
  const sheets = Buffer.from(pdf.data, "base64").toString("latin1").match(/\/Type\s*\/Page\b/g)?.length ?? 0;
  await show("print", px(paper - 2 * margin), px(height - margin));
  try {
    const seen = await page.eval(`(() => {
      const shown = (e) => getComputedStyle(e).visibility === "visible", texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), boxes = [];
      let text = "", cut = "";
      for (let n = texts.nextNode(); n; n = texts.nextNode()) {
        const e = n.parentElement, r = document.createRange(); r.selectNodeContents(n);
        const own = [...r.getClientRects()].filter((b) => b.width > 0);
        if (!n.data.trim() || !own.length || !shown(e)) continue;
        // Both ends of a text must be there: another element in that place means it is cut off or covered
        if (!own.every((b) => [b.left + 1, b.right - 1].every((x) => e.contains(document.elementFromPoint(x, (b.top + b.bottom) / 2))))) cut ||= n.data.trim();
        text += n.data.replace(/\\s+/g, "");
        boxes.push(...own);
      }
      const wide = [...document.body.querySelectorAll("*")].filter(shown).find((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.left < -1 || b.right > innerWidth + 1); });
      const edge = (side, pick) => Math.round(Math[pick](...boxes.map((b) => b[side])));
      return { text, cut: cut || (wide ? wide.outerHTML.slice(0, 80) : ""), left: edge("left", "min"), right: edge("right", "max"), top: edge("top", "min"), width: innerWidth };
    })()`);
    return { sheets, ...seen };
  } finally {
    await show("", VIEW_W, VIEW_H);
  }
};
const productRow = (re, icon) => `[...document.querySelectorAll('main tbody tr')].find((r) => ${re}.test(r.innerText))?.querySelector('${icon}')?.closest('button')`;
const PEN = ".lucide-pencil", LABEL = ".lucide-barcode";

/** Save with a required value missing: the form must say so instead of doing nothing. */
const saysWhatIsMissing = (route, name, open, save, message) => ({
  route,
  name: `${name}: an empty save explains itself`,
  run: async () => {
    for (const step of open) if (!(await clickFound(step))) return `could not click ${step}`;
    if (!(await clickFound(button(save)))) return `no enabled button matches ${save}`;
    return (await shows(message)) ? null : `«${message}» was not shown`;
  },
});
/** The server refuses the save: its reason must reach the user. */
const showsRefusal = (route, name, open, fields, save) => ({
  route,
  name: `${name}: a refused save shows the server's reason`,
  run: async () => {
    const reason = "رفض تجريبي من الخادم";
    for (const step of open) if (!(await clickFound(step))) return `could not click ${step}`;
    for (const [i, value] of fields.entries()) {
      await page.eval(`window.__smokeLib.topDialog().querySelectorAll('input')[${i}].focus()`);
      await page.send("Input.insertText", { text: value });
    }
    interceptApi = (method) => (method === "POST" ? { refuse: reason } : null);
    if (!(await clickFound(button(save)))) return `no enabled button matches ${save}`;
    return (await shows(reason)) ? null : "nothing was shown";
  },
});

/**
 * Things a crawl cannot see, because nothing crashes: the control just does nothing, or does too
 * much (most were found on 2026-12-23). Each check returns null, or what went wrong.
 */
const REGRESSIONS = [
  {
    route: "finance",
    name: "the profit page shows the dates that were chosen, with its costs and expenses",
    run: async () => {
      const day = new Date().toLocaleDateString("en-CA"), money = (n) => Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const text = () => page.eval("document.querySelector('main').innerText");
      if (!(await clickFound("[...document.querySelectorAll('[role=tab]')].find((t) => /قائمة الدخل/.test(t.innerText))")) || !(await clickFound(button("/^اليوم$/")))) return "no profit page, or no button for today";
      const { current } = await testApi(`/reports/pnl?from=${day}&to=${day}`), today = await text();
      if (!(current.netCogsLyd > 0) || !(current.totalExpensesLyd > 0)) return "the demo shop has no cost or expenses today, so this check proves nothing";
      const missing = [current.netRevenueLyd, current.netCogsLyd, current.totalExpensesLyd, current.netProfitLyd].filter((n) => !today.includes(money(Math.abs(n))));
      if (missing.length) return `not on the page: ${missing.join(", ")}`;
      if (!current.expensesByCategory.every((e) => today.includes(`مصروفات: ${e.category}`))) return "an expense is shown without its name";
      if (!(await clickFound(button("/^أمس$/")))) return "no button for yesterday";
      return (await text()).includes(money(current.netRevenueLyd)) ? "yesterday shows today's sales: the dates do not reach the server" : null;
    },
  },
  {
    route: "finance",
    name: "cash typed by hand goes into the safe that was chosen",
    run: async () => {
      const safe = async () => (await testApi("/finance/vaults")).find((v) => v.id === 2).balance;
      if (!(await clickFound("[...document.querySelectorAll('[role=tab]')].find((t) => /حركة الخزينة/.test(t.innerText))")) || !(await clickFound(button("/حركة جديدة/")))) return "the window did not open";
      const before = await safe();
      await page.eval("window.__smokeLib.topDialog().querySelector('input').focus()");
      await page.send("Input.insertText", { text: "25" });
      if (!(await clickFound("window.__smokeLib.topDialog().querySelector('[aria-label=\"الخزينة\"]')")) || !(await clickFound("[...document.querySelectorAll('[role=option]')].find((o) => /درج نقطة البيع/.test(o.innerText))"))) return "no safe to choose";
      if (!(await clickFound(button("/حفظ الحركة/")))) return "no save button";
      const moved = (await safe()) - before;
      return Math.abs(moved - 25) < 0.005 ? null : `the drawer moved by ${moved}`;
    },
  },
  {
    route: "sales",
    name: "Enter in the paid box keeps the sale",
    run: async () => {
      await startSale();
      const since = Date.now();
      await page.eval(`${PAID_BOX}.focus()`);
      await pressKey(ENTER_KEY);
      await sleep(1200);
      await waitReady(20000);
      return lastMainNavigation > since ? "the page reloaded and the cart was lost" : (await cartSize()) === 1 ? null : "the cart changed";
    },
  },
  {
    route: "sales",
    name: "F9 twice issues one invoice",
    run: async () => {
      await startSale();
      const before = (await testApi("/invoices")).length;
      interceptApi = (method, p) => (method === "POST" && p === "/api/invoices" ? { delayMs: 500 } : null);
      await pressKey(FN_KEY(9));
      await sleep(200);
      await pressKey(FN_KEY(9));
      await sleep(1500);
      await settle();
      const made = (await testApi("/invoices")).length - before;
      return made === 1 ? null : `${made} invoices were issued`;
    },
  },
  {
    route: "sales",
    name: "F9 does not sell behind an open dialog",
    run: async () => {
      await startSale();
      const before = (await testApi("/invoices")).length;
      await pressKey(FN_KEY(6));
      await settle();
      await pressKey(FN_KEY(9));
      await sleep(800);
      await settle();
      return (await testApi("/invoices")).length === before ? null : "an invoice was issued while the parked-sales dialog was open";
    },
  },
  {
    route: "sales",
    name: "a scanned carton sells as a carton, also after parking the sale",
    run: async () => {
      const barcode = "6291234567895";
      const sugar = (await testApi("/products")).find((p) => /سكر/.test(p.name));
      const carton = await testApi(`/products/${sugar.id}/packagings`, { packageName: "كرتون تجربة", containedUnits: 12, barcode, salePriceLyd: 72 });
      await pressKey(FN_KEY(2));
      await page.send("Input.insertText", { text: barcode });
      await settle();
      await pressKey(ENTER_KEY);
      await settle({ min: 500, quiet: 300, max: 5000 });
      if ((await cartSize()) !== 1 || !(await shows("كرتون تجربة"))) return "scanning the carton did not add it to the cart";
      await pressKey(FN_KEY(4));
      await settle({ min: 500, quiet: 300, max: 5000 });
      const line = (await testApi("/parked-sales"))[0]?.cart[0];
      if (line?.packagingId !== (carton.packaging ?? carton).id || line?.containedUnits !== 12) return `the parked sale lost the carton: ${JSON.stringify(line)}`;
      await pressKey(FN_KEY(6));
      await settle();
      // the newest parked sale is the first one listed
      if (!(await clickFound("[...window.__smokeLib.topDialog().querySelectorAll('button')].find((b) => /استرجاع/.test(b.innerText))"))) return "could not recall the parked sale";
      if ((await cartSize()) !== 1 || !(await page.eval("document.querySelector('main').innerText.includes('كرتون تجربة')"))) return "the recalled sale lost the carton";
      const stock = async () => (await testApi("/products")).find((p) => p.id === sugar.id).stock;
      const before = await stock();
      await pressKey(FN_KEY(8));
      await settle();
      await pressKey(FN_KEY(9));
      await settle({ min: 800, quiet: 300, max: 5000 });
      const sold = before - (await stock());
      return sold === 12 ? null : `selling the recalled carton of 12 took ${sold} from the stock`;
    },
  },
  {
    route: "sales",
    name: "parking a split sale leaves the next customer paying in cash",
    run: async () => {
      await startSale();
      for (const action of [/دفع مجزأ/, /مناصفة/, /اعتماد طرق الدفع/]) {
        if (!(await clickFound(button(action)))) return "missing split control " + action;
      }
      if (!(await shows("تعديل التجزئة"))) return "split missing";
      await pressKey(FN_KEY(4));
      await settle({ min: 700, quiet: 300, max: 5000 });
      if ((await cartSize()) !== 0) return "park failed";
      await startSale();
      const before = (await testApi("/invoices")).length;
      await pressKey(FN_KEY(9));
      await settle({ min: 1100, quiet: 300, max: 5000 });
      const invoices = await testApi("/invoices");
      if (invoices.length !== before + 1) return "invoice not created";
      const inv = await testApi("/invoices/" + Math.max(...invoices.map(x => x.id)));
      return inv.payments?.length === 1 && inv.paymentMethod === "CASH" ? null : "stale split";
    },
  },
  {
    route: "sales",
    name: "every receipt fits the printer's paper: sale, payment, phone and test print",
    run: async () => {
      const receipts = {
        phone: buildMobileReceiptHtml({
          invoiceId: 10, customerName: "زبون عام", cashier: "admin", paymentMethod: "CASH", totalLyd: 32.5, paidLyd: 32.5,
          company: { name: "محل الأمل للمواد الغذائية", phone: "0910000000", address: "طرابلس - شارع الجمهورية" },
          items: [{ productName: "سكر 1 كيلو", quantity: 1, unitPriceLyd: 6.5 }, { productName: "مفتاح عزم كهربائي 18 فولت مع بطاريتين وشاحن سريع", quantity: 2, unitPriceLyd: 13 }],
        }),
      };
      const sent = async (what, press) => {
        await page.eval("window.__printed = []; 0");
        if (!(await clickFound(press))) throw new Error(`no print button for the ${what}`);
        await settle({ min: 500 });
        receipts[what] = await page.eval("window.__printed.at(-1) ?? ''");
        if (!receipts[what]) throw new Error(`the ${what} receipt never reached the printer`);
      };
      let printWindow;
      await saveSettings({ receipt_printer: "XP-80" });
      await page.eval(`window.amjaadDesktop = { invoke: async (channel, args) => { if (channel === "print-silent") window.__printed.push(args.htmlContent); return { success: true, printers: [] }; } }; 0`);
      try {
        await startSale();
        await pressKey(FN_KEY(9));
        await settle({ min: 1200 });
        await sent("sale", button("/إيصال حراري/"));
        await page.send("Emulation.setEmulatedMedia", { media: "print" });
        await page.send("Emulation.setDeviceMetricsOverride", { width: 272, height: 1100, deviceScaleFactor: 1, mobile: false });
        printWindow = await page.eval(`(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('#print-invoice table')); const b = r.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right) }; })()`);
        await page.send("Emulation.setEmulatedMedia", { media: "" });
        await page.send("Emulation.setDeviceMetricsOverride", { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
        const payer = (await testApi("/customers")).find((c) => c.name === "محل النور للمواد الغذائية");
        await gotoRoute("customers");
        if (!payer || !(await clickFound(rowWith(`/${payer?.name}/`)))) return "the customer with a payment is missing";
        await clickFound(button("/^سجل المدفوعات/"));
        if (!(await clickFound("document.querySelector('[title=\"إعادة طباعة الإيصال\"]')"))) return "the payment has no receipt button";
        await sent("payment", button("/^طباعة$/"));
        await gotoRoute("settings");
        await clickFound(button("/إعدادات الطابعات/"));
        await sent("test print", button("/تجربة طباعة إيصال/"));
      } finally {
        await page.eval("delete window.amjaadDesktop; localStorage.removeItem('receipt_printer'); 0");
        await saveSettings({ receipt_printer: "" });
      }
      // An "80 mm" driver offers the 72.1 mm of its print head, others a full 80 mm page; 48 mm is 58 mm paper
      const wrong = printWindow.left < 4 || Math.abs(printWindow.left - (272 - printWindow.right)) > 4 ? [`the print window on 72 mm (272 px): ${printWindow.left} to ${printWindow.right} px`] : [];
      for (const [what, html] of Object.entries(receipts)) {
        for (const paper of [72.1, 80, 48, 210]) {
          const r = await onPaper(html, paper);
          const inside = r.left >= 1 && r.right <= paper - 1, centred = Math.abs(r.left - (paper - r.right)) <= 1.5;
          // A driver left on A4 still prints with a 72 mm head, which starts at the left
          const ok = paper > 100 ? r.left >= 1 && r.right <= 72 : inside && centred;
          if (!ok || r.cut) wrong.push(`${what} on ${paper} mm: ${r.left} to ${r.right}${r.cut ? `, «${r.cut}» is cut` : ""}`);
        }
      }
      return wrong.length ? wrong.join("; ") : null;
    },
  },
  {
    route: "sales",
    name: "an agreed final price becomes the discount, and F9 works right after Enter",
    run: async () => {
      await startSale();
      const before = (await testApi("/invoices")).length;
      await typeDiscount("6", "/السعر النهائي/");
      await pressKey(ENTER_KEY);
      await sleep(60);
      await pressKey(FN_KEY(9));
      await settle({ min: 900, quiet: 300, max: 5000 });
      const invoices = await testApi("/invoices");
      if (invoices.length !== before + 1) return "no invoice was issued";
      const inv = await testApi("/invoices/" + Math.max(...invoices.map((x) => x.id)));
      return inv.totalLyd === 6 && inv.discountLyd === 0.5 ? null : `sold for ${inv.totalLyd} with a discount of ${inv.discountLyd}, not 6 and 0.5`;
    },
  },
  {
    route: "sales",
    name: "a discount below the lowest price is refused while typing",
    run: async () => {
      await startSale();
      await typeDiscount("15");
      const warning = await page.eval("window.__smokeLib.topDialog()?.querySelector('[role=alert]')?.innerText ?? ''");
      if (!/الحد الأدنى/.test(warning) || !/5\.85/.test(warning)) return `no warning with the lowest total: «${warning}»`;
      await pressKey(ENTER_KEY);
      await settle();
      if (/خصم 15%/.test(await totalBox())) return "Enter applied the refused discount";
      // Changing the tab keeps the number, and the amount 15 is more than the whole invoice
      if (!(await clickFound(button("/^مبلغ$/")))) return "the window closed";
      if (!/أكبر من إجمالي/.test(await page.eval("window.__smokeLib.topDialog()?.querySelector('[role=alert]')?.innerText ?? ''"))) return "the typed number was lost when the tab changed";
      if (!(await clickFound(button("/نسبة/"))) || !(await clickFound(button("/^10%$/"))) || !(await clickFound(button("/^تطبيق/")))) return "could not apply 10%";
      return /خصم 10%.*5\.85/.test(await totalBox()) ? null : `10% was not applied: «${await totalBox()}»`;
    },
  },
  {
    route: "sales",
    name: "a held sale keeps its discount, and an emptied cart drops it",
    run: async () => {
      await startSale();
      await typeDiscount("10");
      await pressKey(ENTER_KEY);
      await settle();
      await pressKey(FN_KEY(4));
      await settle({ min: 700, quiet: 300, max: 5000 });
      if ((await cartSize()) !== 0) return "the sale was not held";
      await startSale();
      if (/خصم 10%/.test(await totalBox())) return "the next customer got the held sale's discount";
      if (!(await clickFound(button("/مسح الكل/")))) return "could not empty the cart";
      await pressKey(FN_KEY(6));
      await settle();
      if (!(await clickFound("[...window.__smokeLib.topDialog().querySelectorAll('button')].find((b) => /استرجاع/.test(b.innerText))"))) return "could not recall the sale";
      if (!/خصم 10%.*5\.85/.test(await totalBox())) return `the discount did not come back: «${await totalBox()}»`;
      if (!(await clickFound("document.querySelector('main button[title=\"حذف من السلة\"]')"))) return "could not remove the item";
      await startSale();
      return /خصم 10%/.test(await totalBox()) ? "the discount stayed after its cart was emptied" : null;
    },
  },
  {
    route: "sales",
    name: "in the app's window the cart keeps its room, and the discount window fits",
    run: () => inAppWindow(async () => {
      await startSale();
      const room = await page.eval("document.querySelector('[data-testid=pos-invoice-total]').previousElementSibling.clientHeight");
      if (room < 320) return `the cart has only ${room} px (it had 234 when the discount box was always open)`;
      await typeDiscount("15");
      return fitsWithButton("/^تطبيق/");
    }),
  },
  {
    route: "settings",
    name: "the update button finds a version, downloads it and installs it by itself",
    run: async () => {
      await pretendDesktop({}, NEW_VERSION);
      if (!/1\.2\.0/.test(await updateCard())) return `the installed version is not shown: «${await updateCard()}»`;
      if (!(await clickFound(button("/البحث عن تحديث/")))) return "no button to look for an update";
      if (!/إصدار جديد: 1\.2\.1/.test(await updateCard())) return `the new version was not shown: «${await updateCard()}»`;
      if (await updateCalls("update-download")) return "it downloaded before «تحديث الآن» was pressed";
      if (!(await clickFound(button("/تحديث الآن/")))) return "no button to update";
      if (!/40%/.test(await updateCard())) return `no progress: «${await updateCard()}»`;
      await setUpdate({ phase: "ready", percent: 100 });
      await sleep(1500);
      return (await updateCalls("update-install")) === 1 ? null : `${await updateCalls("update-install")} installs were started`;
    },
  },
  {
    route: "settings",
    name: "a download that ends while someone is selling does not close the app",
    run: async () => {
      await pretendDesktop({}, NEW_VERSION);
      if (!(await clickFound(button("/البحث عن تحديث/"))) || !(await clickFound(button("/تحديث الآن/")))) return "could not start the update";
      await gotoRoute("sales");
      await setUpdate({ phase: "ready", percent: 100 });
      await sleep(1500);
      await gotoRoute("settings");
      if (await updateCalls("update-install")) return "the app was closed from another screen";
      return (await clickFound(button("/تثبيت الآن/"))) && (await updateCalls("update-install")) === 1 ? null : `it cannot be installed after coming back: «${await updateCard()}»`;
    },
  },
  {
    route: "settings",
    name: "the update card says when there is nothing new, and why an update failed",
    run: async () => {
      await pretendDesktop({}, { ...NEW_VERSION, latest: "1.2.0", available: false });
      await clickFound(button("/البحث عن تحديث/"));
      if (!/لديك آخر إصدار/.test(await updateCard())) return `«لديك آخر إصدار» was not shown: «${await updateCard()}»`;
      await pretendDesktop({}, { error: "OFFLINE" });
      await clickFound(button("/البحث عن تحديث/"));
      if (!/الاتصال بالإنترنت/.test(await updateCard())) return `no reason when offline: «${await updateCard()}»`;
      await pretendDesktop({ phase: "failed", error: "DAMAGED", latest: "1.2.1" }, NEW_VERSION);
      if (!/تالف/.test(await updateCard())) return `no reason for a damaged file: «${await updateCard()}»`;
      return (await clickFound(button("/إعادة المحاولة/"))) && (await updateCalls("update-download")) === 1 ? null : "trying again does nothing";
    },
  },
  {
    route: "stocktaking",
    name: "the bin on a stocktake asks before deleting",
    run: async () => {
      if (!(await clickFound("document.querySelector('main tbody tr [class*=lucide-trash]')?.closest('button')"))) return "no delete button in the list";
      return (await shows("تأكيد حذف جلسة الجرد")) ? null : "nothing opened";
    },
  },
  {
    route: "finance",
    name: "«تحديث التقرير» reloads the report",
    run: async () => {
      if (!(await clickFound("[...document.querySelectorAll('main [role=tab]')].find((t) => /قفل الخزينة/.test(t.innerText))"))) return "the closure tab is missing";
      let asked = false;
      interceptApi = (_method, p) => ((asked ||= p === "/api/finance/daily-report"), null);
      return (await clickFound(button("/تحديث التقرير/"))) && asked ? null : "no request was sent";
    },
  },
  {
    route: "reports",
    name: "«تطبيق» in the audit log reloads it",
    run: async () => {
      if (!(await clickFound("[...document.querySelectorAll('main [role=tab]')].find((t) => /سجل المراجعة/.test(t.innerText))"))) return "the audit tab is missing";
      let asked = false;
      interceptApi = (_method, p) => ((asked ||= p === "/api/audit-logs"), null);
      return (await clickFound(button("/^تطبيق$/"))) && asked ? null : "no request was sent";
    },
  },
  saysWhatIsMissing("customers", "new customer", [button("/عميل جديد/")], "/^حفظ/", "اسم العميل مطلوب"),
  saysWhatIsMissing("customers", "customer payment", [rowWith("/ورشة السلام/"), button("/استلام دفعة/")], "/^(حفظ|تأكيد|تسجيل|استلام)/", "أدخل مبلغ الاستلام"),
  saysWhatIsMissing("suppliers", "new supplier", [button("/مورد جديد/")], "/^حفظ/", "اسم المورد مطلوب"),
  saysWhatIsMissing("suppliers", "supplier payment", [rowWith("/مخازن الفرسان/"), button("/سداد/")], "/^(حفظ|تأكيد|تسجيل|سداد)/", "أدخل مبلغ السداد"),
  saysWhatIsMissing("inventory", "new product", [button("/منتج جديد/")], "/^حفظ/", "اسم المنتج مطلوب"),
  saysWhatIsMissing("finance", "new expense", ["[...document.querySelectorAll('main [role=tab]')].find((t) => /المصروفات/.test(t.innerText))", button("/مصروف جديد/")], "/^حفظ/", "البيان مطلوب"),
  saysWhatIsMissing("finance", "new cash movement", ["[...document.querySelectorAll('main [role=tab]')].find((t) => /حركة الخزينة/.test(t.innerText))", button("/حركة جديدة/")], "/^حفظ/", "القيمة مطلوبة"),
  {
    route: "purchases",
    name: "a purchase without a supplier explains itself",
    run: async () => {
      if (!(await clickFound(button("/فاتورة مشتريات جديدة/")))) return "could not open the purchase dialog";
      await page.eval("[...window.__smokeLib.topDialog().querySelectorAll('input')].find((i) => i.placeholder.includes('ابحث')).focus()");
      await page.send("Input.insertText", { text: "أرز" });
      await settle();
      await clickFound("[...window.__smokeLib.topDialog().querySelectorAll('li')].find((l) => /أرز/.test(l.innerText))");
      await clickFound("[...window.__smokeLib.topDialog().querySelectorAll('button')].find((b) => b.querySelector('.lucide-plus'))");
      if (!(await clickFound(button("/^حفظ فاتورة/")))) return "the product was not added, so the save button stayed disabled";
      return (await page.eval("window.__smokeLib.topDialog()?.querySelector('[role=alert]')?.innerText || ''")).includes("اختر المورد") ? null : "«اختر المورد» was not shown";
    },
  },
  showsRefusal("customers", "new customer", [button("/عميل جديد/")], ["زبون مرفوض"], "/^حفظ/"),
  showsRefusal("suppliers", "new supplier", [button("/مورد جديد/")], ["مورد مرفوض"], "/^حفظ/"),
  showsRefusal("finance", "new expense", ["[...document.querySelectorAll('main [role=tab]')].find((t) => /المصروفات/.test(t.innerText))", button("/مصروف جديد/")], ["مصروف مرفوض", "5"], "/^حفظ/"),
  showsRefusal("finance", "new cash movement", ["[...document.querySelectorAll('main [role=tab]')].find((t) => /حركة الخزينة/.test(t.innerText))", button("/حركة جديدة/")], ["5"], "/^حفظ/"),
  {
    route: "inventory",
    name: "the label window fits the app's window, and every printer option can be reached",
    run: () => inAppWindow(async () => {
      if (!(await clickFound(productRow("/سكر/", LABEL)))) return "could not open the label window";
      const bad = await fitsWithButton("/^طباعة \\(\\d+\\) ملصق/");
      if (bad) return bad;
      // On a right-to-left page the digit groups under the bars must still read left to right
      if (!(await page.eval("(() => { const t = window.__smokeLib.topDialog().querySelector('svg text'); return t.getExtentOfChar(0).x < t.getExtentOfChar(t.getNumberOfChars() - 1).x; })()"))) return "the number under the bars is in the wrong order";
      if (!(await clickFound(button("/خيارات الطابعة/")))) return "the printer options did not open";
      return page.eval(`(async () => {
        const d = window.__smokeLib.topDialog(); const w = d.getBoundingClientRect();
        if (w.top < 0 || w.bottom > innerHeight) return 'with the options open the window is cut off';
        const controls = [...d.querySelectorAll('select, input, button')]; if (d.querySelectorAll('select').length !== 9) return d.querySelectorAll('select').length + ' lists instead of 9';
        for (const c of controls) { c.scrollIntoView({ block: 'nearest' }); const r = c.getBoundingClientRect(); if (r.top < w.top - 1 || r.bottom > w.bottom + 1) return 'cannot reach ' + (c.innerText || c.value); }
        return ['طباعة تجربة', 'ورقة A4', 'بلوتوث', 'تحديث'].find((t) => !controls.some((c) => c.innerText?.trim() === t)) ?? null;
      })()`);
    }),
  },
  {
    route: "inventory",
    name: "the edit and new product windows fit the app's window",
    run: () => inAppWindow(async () => {
      if (!(await clickFound(productRow("/سكر/", PEN)))) return "could not open the edit window";
      const edit = await fitsWithButton("/^حفظ التعديلات$/");
      if (edit) return `edit: ${edit}`;
      await clickFound(button("/^إلغاء$/"));
      if (!(await clickFound(button("/منتج جديد/")))) return "could not open the new product window";
      const add = await fitsWithButton("/^حفظ المنتج$/");
      return add && `new product: ${add}`;
    }),
  },
  {
    route: "inventory",
    name: "«حفظ وطباعة الباركود» saves, then opens a working label window with the new price",
    run: async () => {
      const setBox = async (label, text) => {
        await page.eval(`(() => { const i = window.__smokeLib.topDialog().querySelector('input[aria-label="${label}"]'); i.focus(); i.select(); })()`);
        await page.send("Input.insertText", { text });
      };
      const sugar = (await testApi("/products")).find((p) => /سكر/.test(p.name));
      if (!(await clickFound(productRow("/سكر/", PEN)))) return "could not open the edit window";
      await setBox("سعر البيع (دينار)", "9.8");
      if ((await page.eval("window.__smokeLib.topDialog().querySelector('input[aria-label=\"سعر البيع (دولار)\"]').value")) !== "1.4") return "the dollar price did not follow";
      if (!(await clickFound(button("/^حفظ وطباعة الباركود$/")))) return "the button is missing";
      await settle();
      const saved = (await testApi("/products")).find((p) => p.id === sugar.id);
      const same = ["name", "barcode", "category", "unit", "stock", "minStock", "costLyd", "costUsd", "minSellPriceLyd"].filter((k) => String(saved[k]) !== String(sugar[k]));
      if (Number(saved.sellPriceLyd) !== 9.8) return `the price was saved as ${saved.sellPriceLyd}`;
      if (same.length) return `saving also changed ${same.join(", ")}`;
      if (!(await shows("السعر: 9.80 د.ل"))) return "the label window did not open with the new price";
      const more = "window.__smokeLib.topDialog().querySelector('[aria-label=\"ملصق أكثر\"]')", less = more.replace("أكثر", "أقل");
      await clickFound(more); await clickFound(more); await clickFound(less);
      return (await shows("طباعة (2) ملصق")) ? null : "the + and − buttons do not count";
    },
  },
  {
    route: "inventory",
    name: "a new unit is added from the add window, chosen by itself, and its item is sold in parts",
    run: async () => {
      const unitBox = "window.__smokeLib.topDialog().querySelectorAll('[role=combobox]')[1]", option = (re) => `[...document.querySelectorAll('[role=option]')].find((o) => ${re}.test(o.innerText))`;
      const write = async (find, text) => { await page.eval(`${find}.focus()`); await page.send("Input.insertText", { text }); };
      if (!(await clickFound(button("/منتج جديد/")))) return "could not open the new product window";
      await write("window.__smokeLib.topDialog().querySelector('input[name=name]')", "سجاد مفروشات");
      const openUnits = async () => (await clickFound(unitBox)) && (await clickFound(option("/تعديل الوحدات/")));
      const form = () => page.eval(`(() => { const d = window.__smokeLib.topDialog(); return d.querySelector('input[name=name]')?.value + ' | ' + d.querySelectorAll('[role=combobox]')[1]?.innerText.trim(); })()`);
      if (!(await openUnits())) return "the units list has no line to change it";
      await write("window.__smokeLib.topDialog().querySelector('input[aria-label=\"اسم الوحدة الجديدة\"]')", "متر مربع");
      if (!(await clickFound(button("/^إضافة$/")))) return "the unit could not be added";
      if (!(await clickFound(button("/^تم$/")))) return "the units window does not close";
      if ((await form()) !== "سجاد مفروشات | متر مربع") return `after adding a unit, the add window shows «${await form()}»`;
      if (!(await openUnits()) || !(await clickFound("window.__smokeLib.topDialog().querySelector('[role=switch][aria-label*=\"متر مربع\"]')"))) return "the new unit has no switch for parts";
      if (!(await clickFound(button("/^تم$/"))) || (await form()) !== "سجاد مفروشات | متر مربع") return `after the switch, the add window shows «${await form()}»`;
      if (!(await clickFound("window.__smokeLib.topDialog().querySelector('[role=combobox]')")) || !(await clickFound("document.querySelector('[role=option]')"))) return "could not choose a category";
      const stock = "window.__smokeLib.topDialog().querySelectorAll('input[inputmode=decimal]')[0]";
      await page.eval(`(() => { const i = ${stock}; i.focus(); i.select(); })()`);
      await page.send("Input.insertText", { text: "20" });
      await write("window.__smokeLib.topDialog().querySelector('input[aria-label=\"سعر البيع (دينار)\"]')", "12");
      if (!(await clickFound(button("/^حفظ المنتج$/")))) return "the product could not be saved";
      await settle();
      const made = (await testApi("/products")).find((p) => p.name === "سجاد مفروشات"), unit = (await testApi("/units")).find((u) => u.name === "متر مربع");
      if (made?.unit !== "متر مربع" || unit?.allowsFractions !== true) return `saved with the unit ${made?.unit}, parts: ${unit?.allowsFractions}`;
      await gotoRoute("sales");
      if (!(await clickFound("[...document.querySelectorAll('main [class*=cursor-pointer]')].find((e) => /سجاد مفروشات/.test(e.innerText) && e.innerText.length < 200)"))) return "the product is not on the sell screen";
      const qty = "[...document.querySelectorAll('main input[inputmode=decimal]')].find((i) => i.className.includes('w-14'))";
      await page.eval(`(() => { const i = ${qty}; i.focus(); i.select(); })()`);
      await page.send("Input.insertText", { text: "1.5" });
      await settle();
      const box = await page.eval(`${qty}.value`);
      return box === "1.5" ? null : `typing 1.5 on the sell screen gave ${box}`;
    },
  },
  {
    route: "inventory",
    name: "a unit is renamed on its items, and a unit in use says why it cannot be deleted",
    run: async () => {
      const open = async () => (await clickFound(button("/^التصنيفات$/"))) && (await clickFound("[...window.__smokeLib.topDialog().querySelectorAll('[role=tab]')].find((b) => /وحدات القياس/.test(b.innerText))"));
      const icon = (label) => `window.__smokeLib.topDialog().querySelector('button[aria-label="${label}"]')`;
      const metre = (await testApi("/products")).find((p) => p.unit === "متر");
      if (!(await open())) return "could not open the units list";
      if (!(await clickFound(icon("حذف متر")))) return "the unit has no bin";
      if (!(await shows("«متر» مستخدمة"))) return "the bin of a unit in use says nothing";
      if (!(await clickFound(icon("تغيير اسم متر")))) return "the unit has no pen";
      await page.eval("window.__smokeLib.topDialog().querySelector('input[aria-label^=\"الاسم الجديد\"]').select()");
      await page.send("Input.insertText", { text: "متر طولي" });
      if (!(await clickFound(button("/^حفظ الاسم$/")))) return "the new name could not be saved";
      await settle();
      const now = (await testApi("/products")).find((p) => p.id === metre.id).unit;
      if (now !== "متر طولي") return `the item still says ${now}`;
      await pressEscape();
      await settle();
      return (await page.eval("document.querySelector('main tbody').innerText")).includes("متر طولي") ? null : "the stock list still shows the old name";
    },
  },
  {
    route: "inventory",
    name: "a new product can be saved and its label printed straight away",
    run: async () => {
      if (!(await clickFound(button("/منتج جديد/")))) return "could not open the new product window";
      await page.eval("window.__smokeLib.topDialog().querySelector('input[name=name]').focus()");
      await page.send("Input.insertText", { text: "صنف للطباعة" });
      if (!(await clickFound("window.__smokeLib.topDialog().querySelector('[role=combobox]')")) || !(await clickFound("document.querySelector('[role=option]')"))) return "could not choose a category";
      if (!(await clickFound(button("/^حفظ وطباعة الباركود$/")))) return "the button is missing";
      await settle();
      const made = (await testApi("/products")).filter((p) => p.name === "صنف للطباعة");
      if (made.length !== 1 || !made[0].barcode) return `${made.length} products were made, barcode ${made[0]?.barcode}`;
      return (await page.eval("window.__smokeLib.topDialog()?.innerText || ''")).includes("صنف للطباعة") ? null : "the label window did not open";
    },
  },
  {
    route: "settings",
    name: "direct CPCL: labels go to the paired printer, never to the Windows default, and a silent printer is reported",
    run: async () => {
      // A shop PC whose Windows default is OneNote and whose label printer is only paired over Bluetooth
      await page.eval(`(() => {
        window.__jobs = []; window.__printerOff = false;
        const printer = (name, more) => ({ name, connected: true, isVirtual: false, isBarcodeCandidate: false, isReceiptCandidate: false, isDefault: false, ...more });
        window.amjaadDesktop = { invoke: async (channel, args) => {
          if (channel === "get-printers") return { success: true, printers: [printer("OneNote (Desktop)", { isVirtual: true, isDefault: true }), printer("XP-80", { isReceiptCandidate: true }), printer("BT:PT-260_6422", { label: "PT-260_6422 (بلوتوث COM6)", isBluetooth: true, isBarcodeCandidate: true })] };
          if (channel === "prepare-label-printer") return void (window.__prepared = args.printerName);
          window.__jobs.push({ channel, printer: args.printerName, start: atob(args.base64Data || "").slice(0, 5) });
          return window.__printerOff ? { success: false, error: "BT_NO_ANSWER" } : { success: true, deviceName: args.printerName };
        } };
        localStorage.setItem("barcode_printer", "OneNote (Desktop)"); localStorage.setItem("barcode_protocol", "gdi");
      })()`);
      const saved = async () => { const s = await testApi("/settings"); return `${s.barcode_direct_cpcl} ${s.barcode_printer}`; };
      const jobs = () => page.eval("JSON.stringify(window.__jobs.splice(0))");
      const direct = '[{"channel":"print-raw","printer":"BT:PT-260_6422","start":"! 0 2"}]';
      try {
        if (!(await clickFound(button("/^إعدادات الطابعات/")))) return "the printers tab is missing";
        await clickFound(button("/^فحص الطابعات المتصلة/"));
        await settle();
        if (!(await clickFound("document.querySelector('#direct-cpcl')"))) return "the switch is missing";
        await settle();
        if ((await saved()) !== "1 BT:PT-260_6422") return `switching it on saved «${await saved()}»`;
        if (await page.eval("[...document.querySelectorAll('main select')].some((s) => s.innerText.includes('بلوتوث') && !s.innerText.includes('بدون طابعة محددة'))")) return "a Bluetooth label printer is offered for receipts or A4";
        await clickFound(button("/^تجربة طباعة باركود$/"));
        const test = await jobs();
        if (test !== direct) return `the test label went to ${test}`;
        await page.eval("location.hash = '#/inventory'");
        await waitReady(20000);
        await settle();
        if (!(await clickFound(productRow("/سكر/", LABEL)))) return "could not open the label window";
        if (!(await shows("CPCL مباشر"))) return "the label window does not say that it prints directly";
        if ((await page.eval("window.__prepared")) !== "BT:PT-260_6422") return "the printer was not connected ahead, so the first label waits for it";
        await clickFound(button("/^طباعة \\(\\d+\\) ملصق/"));
        const label = await jobs();
        if (label !== direct) return `the label went to ${label}`;
        await page.eval("window.__printerOff = true");
        await clickFound(productRow("/سكر/", LABEL));
        await clickFound(button("/^طباعة \\(\\d+\\) ملصق/"));
        if (!(await shows("الطابعة لا تستجيب عبر البلوتوث"))) return "a printer that is off was not reported";
        const failed = await jobs();
        return failed === direct ? null : `after the failure it also tried ${failed}`;
      } finally {
        await page.eval("delete window.amjaadDesktop");
        await resetLabelPrinting();
      }
    },
  },
  {
    route: "settings",
    name: "direct CPCL switched on before the printers are listed: the printer is found, saved and printed on",
    run: async () => {
      // Windows needs a moment for its printers, longer than an owner needs to press the switch
      const pc = (names, route) => restartOn(shop(names), route);
      const shop = (names) => `(() => {
        window.__jobs = []; window.__problem = false;
        Object.defineProperty(navigator, "bluetooth", { value: undefined });
        // The message leaves after a few seconds
        setInterval(() => { window.__problem ||= (document.body?.innerText || "").includes("البلوتوث غير متاح على هذا الكمبيوتر"); }, 200);
        const printer = (name, more) => ({ name, connected: true, isVirtual: false, isBarcodeCandidate: false, isReceiptCandidate: false, isDefault: false, ...more });
        const all = [printer("OneNote (Desktop)", { isVirtual: true, isDefault: true }), printer("XP-80", { isReceiptCandidate: true }), printer("PT-260", { isBarcodeCandidate: true }), printer("BT:PT-260_6422", { label: "PT-260_6422 (بلوتوث COM6)", isBluetooth: true, isBarcodeCandidate: true })].filter((p) => ${JSON.stringify(names)}.includes(p.name));
        window.amjaadDesktop = { invoke: async (channel, args) => {
          if (channel === "get-printers") { await new Promise((r) => setTimeout(r, 4000)); return { success: true, printers: all }; }
          if (channel === "prepare-label-printer") return;
          window.__jobs.push(args.printerName);
          return all.some((p) => p.name === args.printerName) ? { success: true, deviceName: args.printerName } : { success: false, error: "PRINTER_NOT_FOUND" };
        } };
      })()`;
      const saved = async () => { const s = await testApi("/settings"); return `${s.barcode_direct_cpcl} ${s.barcode_printer}`; };
      const printLabel = async () => {
        await settle();
        if (!(await clickFound(productRow("/سكر/", LABEL)))) throw new Error("could not open the label window");
        await clickFound(button("/^طباعة \\(\\d+\\) ملصق/"));
        // A printer that is not there is looked for, which takes another listing
        await sleep(5500);
        return page.eval("window.__jobs.splice(0).join(' then ')");
      };
      const everyday = ["OneNote (Desktop)", "XP-80", "PT-260"];
      try {
        await pc(everyday, "settings");
        await clickFound(button("/^إعدادات الطابعات/"));
        if (!(await clickFound("document.querySelector('#direct-cpcl')"))) return "the switch is missing";
        if (await shows("لم يتم العثور على طابعة ملصقات")) return "it says that there is no printer while it is still looking";
        await sleep(5000);
        if ((await saved()) !== "1 PT-260") return `after the printers were listed the shop has «${await saved()}»`;
        if (await page.eval("document.querySelector('main').innerText.includes('لم يتم العثور على طابعة ملصقات')")) return "the printer is there and the page says it is not";
        // A shop that an older version left switched on without a printer
        await saveSettings({ barcode_direct_cpcl: 1, barcode_printer: "" });
        await pc(everyday, "inventory");
        const first = await printLabel();
        if (first !== "PT-260") return `without a saved printer the label went to «${first}»`;
        // The Windows printer was removed, the same printer is still paired
        await saveSettings({ barcode_direct_cpcl: 1, barcode_printer: "PT-260" });
        await pc(["OneNote (Desktop)", "XP-80", "BT:PT-260_6422"], "inventory");
        const second = await printLabel();
        // The saved name is tried only while the list is still on its way
        if (second.replace(/^PT-260 then /, "") !== "BT:PT-260_6422") return `with the Windows printer gone the label went to «${second}»`;
        // No label printer in Windows and no Bluetooth either: nothing may come out of the receipt printer or OneNote
        await pc(["OneNote (Desktop)", "XP-80"], "inventory");
        const none = await printLabel();
        if (none && none !== "PT-260") return `without a label printer it tried «${none}»`;
        return (await page.eval("window.__problem")) ? null : "a missing printer was not reported";
      } finally {
        await resetLabelPrinting();
        await restartOn(null, "settings");
      }
    },
  },
  {
    route: "settings",
    name: "direct CPCL on a PC that does not know the printer: labels go to the Bluetooth printer nearby",
    run: async () => {
      // The printers of a real shop PC. Its label printer was never added to Windows; `names` are the Bluetooth devices nearby
      const pc = (names, route) => restartOn(`(() => {
        const printer = (name, more) => ({ name, connected: true, isVirtual: false, isBarcodeCandidate: false, isReceiptCandidate: false, isDefault: false, ...more });
        const all = [printer("XP-80C", { isReceiptCandidate: true, isDefault: true, connected: false }), printer("XP-80", { isReceiptCandidate: true, connected: false }), printer("OneNote (Desktop)", { isVirtual: true }), printer("Microsoft Print to PDF", { isVirtual: true })];
        const t = window.__ble = { searches: 0, connects: 0, got: "", windows: [], failures: 2, connected: false };
        let take = null;
        window.amjaadDesktop = { invoke: async (channel, args) => {
          if (channel === "get-printers") return { success: true, printers: all };
          if (channel === "bluetooth-nearby") return ${JSON.stringify(names)}.map((name) => ({ id: name, name }));
          if (channel === "bluetooth-choose") return void take?.(args.id);
          if (channel === "print-raw") t.windows.push(args.printerName);
          return { success: false, error: "PRINTER_NOT_FOUND" };
        } };
        const writable = { properties: { write: true }, writeValue: async (chunk) => { if (!t.connected) throw new DOMException("", "NetworkError"); t.got += String.fromCharCode(...chunk); } };
        const device = (name) => {
          const d = new EventTarget();
          d.name = name;
          d.gatt = {
            connect: async () => {
              t.connects++;
              if (t.failures-- > 0) throw new DOMException("Connection Error: Connection attempt failed.", "NetworkError");
              t.connected = true;
              return { getPrimaryServices: async () => [{ uuid: "0000ff00-0000-1000-8000-00805f9b34fb", getCharacteristics: async () => [writable] }] };
            },
            disconnect: () => { if (t.connected) { t.connected = false; d.dispatchEvent(new Event("gattserverdisconnected")); } },
          };
          t.off = () => d.gatt.disconnect();
          return d;
        };
        Object.defineProperty(navigator, "bluetooth", { value: { requestDevice: () => new Promise((resolve, reject) => {
          t.searches++;
          take = (id) => (id ? resolve(device(id)) : reject(new DOMException("", "NotFoundError")));
          const known = ${JSON.stringify(names)}.find((n) => n.startsWith("PT-260"));
          if (known) take(known);
        }) } });
      })()`, route);
      const saved = async () => { const s = await testApi("/settings"); return `${s.barcode_direct_cpcl} ${s.barcode_printer}`; };
      const state = () => page.eval("JSON.stringify((({ searches, connects, windows }) => ({ searches, connects, windows }))(window.__ble))");
      const whole = async (copies) => { const got = await page.eval("window.__ble.got"); return got.startsWith(`! 0 200 200 240 ${copies}\r\n`) && got.endsWith("PRINT\r\n") && got.split("PRINT\r\n").length === 2; };
      const print = async () => {
        await page.eval("window.__ble.got = ''");
        if (!(await page.eval("!!window.__smokeLib.topDialog()")) && !(await clickFound(productRow("/سكر/", LABEL)))) throw new Error("could not open the label window");
        await clickFound(button("/^طباعة \\(\\d+\\) ملصق/"));
      };
      const until = async (js) => { for (let i = 0; i < 40; i++, await sleep(200)) if (await page.eval(js)) return true; return false; };
      try {
        await pc(["Galaxy S24", "PT-260_6422"], "settings");
        await clickFound(button("/^إعدادات الطابعات/"));
        await clickFound("document.querySelector('#direct-cpcl')");
        await settle();
        if ((await saved()) !== "1 BLE:") return `the switch saved «${await saved()}»`;
        if (await shows("لم يتم العثور على طابعة ملصقات")) return "the settings still ask for a printer in Windows";
        await page.eval("location.hash = '#/inventory'");
        await waitReady(20000);
        await settle();
        await print();
        if (!(await until("window.__ble.got.endsWith('PRINT\\r\\n')")) || !(await whole(1))) return `the label did not arrive whole: ${await state()} ${(await page.eval("window.__ble.got")).slice(0, 40)}`;
        if ((await state()) !== '{"searches":1,"connects":3,"windows":[]}') return `two failed attempts, then a connection were expected: ${await state()}`;
        if (!(await shows("PT-260_6422"))) return "the message does not name the printer";
        // The printer went to sleep: the next label connects it again without a new search
        await page.eval("window.__ble.off()");
        await sleep(300);
        await print();
        if (!(await until("window.__ble.got.endsWith('PRINT\\r\\n')")) || !(await whole(1)) || (await state()) !== '{"searches":1,"connects":4,"windows":[]}') return `the second label: ${await state()}`;
        // Nothing nearby is called a printer: the user is asked, and can also stop
        await pc(["Galaxy S24", "6422-LE"], "inventory");
        await settle();
        await print();
        if (!(await until("/اختر طابعة الملصقات/.test(window.__smokeLib.topDialog()?.innerText)")) || !(await until("/Galaxy S24/.test(window.__smokeLib.topDialog()?.innerText)"))) return "the devices nearby are not shown";
        await snap("bluetooth-picker");
        await clickFound(button("/^6422-LE$/"));
        if (!(await until("window.__ble.got.endsWith('PRINT\\r\\n')")) || !(await whole(1))) return `the chosen printer got nothing: ${await state()}`;
        await pc(["Galaxy S24"], "inventory");
        await settle();
        await print();
        if (!(await until("/اختر طابعة الملصقات/.test(window.__smokeLib.topDialog()?.innerText)"))) return "the second search shows nothing";
        await clickFound(button("/^إلغاء$/"));
        if (!(await until("document.body.innerText.includes('لم يتم العثور على الطابعة عبر البلوتوث')"))) return "a stopped search is not reported";
        return (await page.eval("window.__ble.got")) ? "something was sent after all" : null;
      } finally {
        await resetLabelPrinting();
        await restartOn(null, "settings");
      }
    },
  },
  {
    route: "inventory",
    name: "the label size and what is printed on it are remembered",
    run: async () => {
      const read = () => page.eval("(() => { const d = window.__smokeLib.topDialog(); return [d.querySelector('#barcode-size').value, ...[...d.querySelectorAll('input[type=checkbox]')].slice(0, 2).map((c) => c.checked)].join(); })()");
      const open = () => clickFound(productRow("/سكر/", LABEL));
      await open();
      await page.eval("(() => { const e = document.querySelector('#barcode-size'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, '50x30'); e.dispatchEvent(new Event('change', { bubbles: true })); })()");
      await clickFound("window.__smokeLib.topDialog().querySelectorAll('input[type=checkbox]')[1]");
      const chosen = await read();
      await gotoRoute("dashboard");
      await gotoRoute("inventory");
      await open();
      const after = await read();
      await page.eval("['barcode_label_size', 'barcode_show_price', 'barcode_show_store'].forEach((k) => localStorage.removeItem(k))");
      return chosen === "50x30,true,false" && after === chosen ? null : `chose ${chosen}, came back as ${after}`;
    },
  },
  {
    route: "settings",
    name: "the phone's fixed address: wrong address, save, file and test all answer",
    run: async () => {
      const box = "document.querySelector('#signpost-url')";
      if (!(await page.eval(`!!${box}`)) && !(await clickFound("[...document.querySelectorAll('main button, main [role=tab]')].find((b) => /الهاتف|الجوال|الأندرويد/.test(b.innerText))"))) return "the phone section is missing";
      const type = async (text) => {
        await page.eval(`(${box}.focus(), ${box}.select())`);
        await page.send("Input.insertText", { text });
        return clickFound(button("/^حفظ العنوان$/"));
      };
      // Real saves, because only the hosting address is sent: the LAN and the tunnel stay off
      interceptApi = (_method, p) => (p === "/api/mobile/network-config" ? { allow: true } : null);
      if (!(await type("http://pos.example.ly"))) return "the save button stayed disabled";
      if (!(await shows("عنوان الاستضافة غير صحيح"))) return "a wrong address was not explained";
      // A local address, so that nothing leaves this computer
      if (!(await type("http://127.0.0.1:9/link"))) return "a good address could not be saved";
      if ((await testApi("/mobile/network-status")).signpostUrl !== "http://127.0.0.1:9/link/") return "the address was not saved";
      if (!(await clickFound(button("/^اختبار العنوان$/")))) return "the test button stayed disabled";
      if (!(await shows("شغّل الاتصال الخارجي أولاً"))) return "the test did not say what is missing";
      let asked = false;
      interceptApi = (_method, p) => ((asked ||= p === "/api/mobile/signpost/file"), null);
      if (!(await clickFound(button("/تنزيل ملف الاستضافة/"))) || !asked) return "the file was not requested";
      return (await shows("تم تنزيل ملف الاستضافة")) ? null : "the download was not confirmed";
    },
  },
  {
    route: "settings",
    name: "a phone is linked with the QR code and signed in with an account: the code is there, and the list says who",
    run: async () => {
      // An address that answers nobody; the code only has to hold it
      await testApi("/mobile/network-config", { mobile_remote_url: "http://127.0.0.1:10" }, "PUT");
      await testApi("/mobile/pair/redeem", { username: CASHIER.username, password: CASHIER.password, deviceName: "هاتف الاختبار" });
      await page.eval("location.hash = '#/dashboard'");
      await sleep(400);
      await page.eval("location.hash = '#/settings'");
      let code = false;
      for (let i = 0; i < 40 && !code; i++, await sleep(250)) code = await page.eval("document.querySelector('img[alt=\"رمز ربط الهاتف بالمحل\"]')?.naturalWidth > 100");
      const text = await page.eval("document.querySelector('main').innerText");
      await testApi("/mobile/network-config", { mobile_remote_url: "" }, "PUT");
      if (!code) return "the settings show no QR code although there is an address";
      if (!/cashier1/.test(text) || !/هاتف الاختبار/.test(text)) return "the list does not say who signed in on which phone";
      return /مدير كامل|بائع فقط/.test(text) ? "the old choice of a phone's role is still there" : null;
    },
  },
  {
    route: "salaries",
    name: "a payslip prints whole, alone and in the middle of the page, on A4 and on 80 mm paper",
    run: async () => {
      if (!(await clickFound(button("/^قسيمة$/")))) return "the paid employee has no payslip button";
      const preview = (what) => page.eval(`[...window.__smokeLib.topDialog().children].find((c) => c.innerText.includes("رقم القسيمة")).${what}`);
      const a4Width = await preview("offsetWidth"), wrong = [];
      // An "80 mm" printer offers the 72.1 mm of its print head (272 px), and the A4 form can be sent to it by mistake
      for (const [what, paper, margin] of [["A4", 210, 6], ["A4 form on 80 mm paper", 72.1, 6], ["80 mm", 72.1, 0]]) {
        if (what === "80 mm" && !((await clickFound(button("/إيصال حراري/"))) && (await preview("offsetWidth")) < a4Width)) return "the 80 mm button does nothing";
        const slip = (await preview("innerText")).replace(/\s+/g, ""), p = await printedOn(paper, margin);
        if (!p.text) wrong.push(`${what}: the page is empty`);
        else if (p.text !== slip) wrong.push(`${what}: ${p.text.includes(slip) ? "something else prints with it" : "a part is missing"}`);
        else if (p.cut) wrong.push(`${what}: «${p.cut}» is cut off`);
        else if (Math.abs(p.left - (p.width - p.right)) > 4 || p.left > 50 || p.top > 50) wrong.push(`${what}: it stands at ${p.left} to ${p.right} of ${p.width} px, ${p.top} px down`);
        else if (p.sheets !== 1) wrong.push(`${what}: ${p.sheets} sheets`);
      }
      return wrong.length ? wrong.join("; ") : null;
    },
  },
  // Last, because it re-prices the demo shop
  {
    route: "sales",
    name: "a sale that is open when the dollar changes goes out at the new price",
    run: async () => {
      const rate = Number((await testApi("/settings")).usd_exchange_rate), paid = () => page.eval(`Number(${PAID_BOX}.value)`);
      const sugar = async () => (await testApi("/products")).find((p) => /سكر/.test(p.name)).sellPriceLyd;
      await startSale();
      const old = { price: await sugar(), paid: await paid() };
      try {
        for (const next of [rate + 1, rate + 2.5, rate + 0.4]) {
          await testApi("/settings/exchange-rate", { rate: next, syncProducts: true });
          const price = await sugar();
          await waitFor(async () => Math.abs((await paid()) - price) < 0.005, 8000, `the open sale to follow the dollar at ${next}`).catch(() => null);
          if (price === old.price) return "the sugar has no dollar price, so this check proves nothing";
          if (Math.abs((await paid()) - price) > 0.005) return `at ${next} the sugar costs ${price}, the open sale still asks for ${await paid()}`;
        }
        await pressKey(FN_KEY(9));
        await settle({ min: 1200 });
        const last = (await testApi("/invoices"))[0], line = (await testApi(`/invoices/${last.id}`)).items[0];
        return line.exchangeRate === rate + 0.4 && Math.abs(line.unitPriceLyd - (await sugar())) < 0.005 ? null : `saved ${line.unitPriceLyd} at ${line.exchangeRate}`;
      } finally {
        await testApi("/settings/exchange-rate", { rate, syncProducts: true });
      }
    },
  },
];

async function runRegressions(routes) {
  R = null;
  await resetLabelPrinting();
  await recover("the screens keep the settings they loaded");
  for (const c of REGRESSIONS.filter((x) => routes.includes(x.route) && x.name.includes(OPTS.only))) {
    if (serverDown) return;
    currentRoute = `#/${c.route}`;
    setAction(`regression check: ${c.name}`);
    let problem;
    try {
      await gotoRoute(c.route);
      problem = await c.run();
    } catch (e) {
      problem = e.message;
    }
    interceptApi = null;
    if (problem) fail("regression", `${c.name} — ${problem}`, { screenshot: await snap(`regression-${c.route}`) });
    else log(`  ✓ ${c.name}`);
    await page.lib("dismissOverlays");
    await closeLayers(0).catch(() => {});
  }
}

/** Permission(s) each route requires, read from the <ProtectedRoute permission=...> props in App.tsx. */
function routePermissionsFromApp() {
  const src = fs.readFileSync(path.join(OPTS.frontend, "src/App.tsx"), "utf8");
  const map = {};
  for (const chunk of src.split("<Route").slice(1)) {
    const p = chunk.match(/^\s+path="\/([\w-]+)"/);
    if (!p) continue;
    const perm = chunk.match(/permission=(?:"([\w-]+)"|\{\[([^\]]*)\]\})/);
    map[p[1]] = perm ? (perm[1] ? [perm[1]] : perm[2].split(",").map((s) => s.trim().replace(/["']/g, ""))) : [];
  }
  return map;
}

/** Log in as a limited account: permitted screens must open, the rest must bounce back. */
async function limitedUserPass(user, all, selected, deadline) {
  const perms = routePermissionsFromApp();
  const allowed = (r) => (perms[r] || []).some((p) => user.permissions.includes(p) || user.permissions.includes(`${p}_view`));
  log(`\n  ${user.role} pass — ${user.username} (${user.permissions.join(", ")})`);
  R = null;
  currentRoute = `(${user.role})`;
  // The admin pass covered the open shift (cash move / close-shift dialogs). Close that shift
  // through the API (throwaway DB, never via the UI) so the cashier gets «افتتاح الوردية».
  const auth = { Authorization: `Bearer ${ADMIN_TOKEN}`, "Content-Type": "application/json" };
  const active = await fetch(`${API_BASE}/api/register/active-session`, { headers: auth }).then((r) => r.json()).catch(() => null);
  if (active?.session?.id) {
    const r = await fetch(`${API_BASE}/api/register/sessions/${active.session.id}/close`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ countedCashLyd: Number(active.liveMetrics?.expectedCashLyd ?? 0), notes: "ui-smoke: closed through the API before the cashier pass" }),
    }).catch(() => null);
    if (!r?.ok) warn("setup", `could not close the seeded shift through the API (HTTP ${r?.status})`);
  }
  currentUser = user;
  // Switch user without pressing «تسجيل الخروج»: drop the token and reload on the login screen.
  await page.eval("localStorage.removeItem('token'); location.hash = '#/login'");
  await page.send("Page.reload", {});
  await login();
  let checked = 0;
  for (const route of all) {
    if (serverDown) return;
    currentRoute = `#/${route} (${user.role})`;
    setAction(`${user.role} opens #/${route}`);
    await page.eval(`location.hash = ${JSON.stringify(`#/${route}`)}`);
    await waitReady(20000).catch(() => "");
    await settle({ min: 400, quiet: 300, max: 6000 });
    const crash = await page.lib("crash");
    if (crash) {
      fail("error-boundary", `${user.role} opening #/${route}: ${crash}`, { screenshot: await snap(`crash-${user.role}-${route}`) });
      await recover("error boundary");
      continue;
    }
    const hash = await page.eval("location.hash");
    if (hash.startsWith("#/login")) {
      fail("logged-out", `${user.role} was logged out when opening #/${route}`);
      await login({ checkLanding: false });
    } else if (allowed(route) && hash !== `#/${route}`) fail("role-routing", `${user.role} was sent from permitted #/${route} to ${hash}`);
    else if (!allowed(route) && hash === `#/${route}`) fail("role-routing", `${user.role} can open #/${route} without the ${JSON.stringify(perms[route])} permission`);
    checked++;
  }
  log(`  role-aware routing checked on ${checked} routes (${all.filter(allowed).length} permitted for the ${user.role})`);
  for (const route of selected.filter(allowed)) {
    if (Date.now() > deadline || serverDown) break;
    try {
      await crawlRoute(route, deadline, user.role);
    } catch (e) {
      fail("crawler", `crawling #/${route} as ${user.role} aborted: ${e.message}`);
      await recover("crawler error").catch(() => {});
    }
  }
}

function routesFromApp() {
  const appFile = path.join(OPTS.frontend, "src/App.tsx");
  const src = fs.readFileSync(appFile, "utf8");
  const found = [...src.matchAll(/<Route\s+path="\/([\w-]+)"/g)].map((m) => m[1]).filter((r) => r !== "login");
  // Put the POS first (admin lands there) and keep App.tsx order for the rest.
  return [...new Set(found)].sort((a, b) => (a === "sales" ? -1 : b === "sales" ? 1 : 0));
}

// ───────────────────────────── report ─────────────────────────────
function printSummary() {
  log("\n════════════════════════ UI smoke test summary ════════════════════════");
  log("route                        states  tabs  dialogs  popovers  clicks  skipped  failures   time");
  let tot = { states: 0, tabs: 0, dialogs: 0, popovers: 0, clicks: 0, skipped: 0, failures: 0 };
  for (const r of routeStats) {
    const row = { states: r.states.length, tabs: r.tabs.size, dialogs: r.dialogs.length, popovers: r.popovers.length, clicks: r.clicks + r.innerClicks, skipped: r.skipped.length, failures: r.failures.length };
    for (const k of Object.keys(tot)) tot[k] += row[k];
    log(
      `${(`#/${r.route}` + (r.role ? ` (${r.role})` : "")).padEnd(28)} ${String(row.states).padStart(6)} ${String(row.tabs).padStart(5)} ${String(row.dialogs).padStart(8)} ${String(row.popovers).padStart(9)} ${String(row.clicks).padStart(7)} ${String(row.skipped).padStart(8)} ${String(row.failures).padStart(9)} ${(r.ms / 1000).toFixed(1).padStart(6)}s${r.budgetHit ? "  (budget hit)" : ""}`,
    );
  }
  log(`${"TOTAL".padEnd(28)} ${String(tot.states).padStart(6)} ${String(tot.tabs).padStart(5)} ${String(tot.dialogs).padStart(8)} ${String(tot.popovers).padStart(9)} ${String(tot.clicks).padStart(7)} ${String(tot.skipped).padStart(8)} ${String(tot.failures).padStart(9)}`);

  if (OPTS.verbose) {
    for (const r of routeStats) {
      log(`\n#/${r.route}${r.role ? ` (${r.role})` : ""}  tabs: ${[...r.tabs].join(" | ") || "-"}`);
      for (const d of r.dialogs) log(`   dialog  «${d.trigger}» → ${d.title || "(untitled)"}${d.state !== "initial" ? `   [${d.state}]` : ""}`);
      for (const p of r.popovers) log(`   ${p.kind.padEnd(7)} «${p.trigger}»`);
      if (r.skipped.length) log(`   skipped: ${r.skipped.map((s) => `«${s.label}»`).join(", ")}`);
      if (r.navigations.length) log(`   navigations: ${r.navigations.join(", ")}`);
    }
  }

  const byType = {};
  for (const w of warnings) byType[w.type] = (byType[w.type] || 0) + 1;
  if (warnings.length) {
    log("\nWarnings (do not fail the run):");
    for (const [t, n] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
      const ex = warnings.find((w) => w.type === t);
      log(`  ${t} ×${n}   e.g. ${ex.message.slice(0, 120)}  [${ex.action.slice(0, 90)}]`);
    }
  }

  if (failures.length) {
    log(`\nFAILURES (${failures.length}):`);
    failures.forEach((f, i) => {
      log(`  ${i + 1}. [${f.type}] ${f.route}`);
      log(`     while: ${f.action}`);
      log(`     ${f.message.replace(/\n/g, "\n     ").slice(0, 900)}`);
      if (f.screenshot) log(`     screenshot: ${f.screenshot}`);
    });
  }
}

// ───────────────────────────── main ─────────────────────────────
async function main() {
  log("=================================================");
  log(" Amjaad Sales System — UI smoke test (real browser)");
  log("=================================================");
  if (!fs.existsSync(API_ENTRY)) throw new Error(`${API_ENTRY} is missing — build the API first (pnpm --filter @workspace/api-server run build)`);
  const viteBin = path.join(OPTS.frontend, "node_modules/vite/bin/vite.js");
  if (!fs.existsSync(viteBin)) throw new Error(`${viteBin} is missing — run pnpm install`);
  if (OPTS.artifacts) fs.mkdirSync(OPTS.artifacts, { recursive: true });

  TMP = fs.mkdtempSync(path.join(os.tmpdir(), "amjaad-ui-smoke-"));
  const dbPath = path.join(TMP, "db", "ui-smoke.sqlite");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  // Belt and braces: the database must live in our own temp folder, never the shop's.
  const forbidden = [path.join(ROOT, "local_database.sqlite"), process.env.APPDATA ? path.join(process.env.APPDATA, "Amjaad Sales System") : ""].filter(Boolean);
  if (!isInside(dbPath, TMP) || forbidden.some((f) => samePath(f, dbPath) || isInside(dbPath, f))) throw new Error(`SAFETY STOP: refusing database path ${dbPath}`);

  const apiPort = await getFreePort();
  const uiPort = await getFreePort([apiPort]);
  UI = `http://127.0.0.1:${uiPort}`;
  log(`temp folder: ${TMP}`);
  log(`ports: api ${apiPort}, ui ${uiPort}, browser debugging port chosen by the browser`);

  // Vite boots while the API starts and the data is seeded.
  viteChild = startProcess(
    "vite",
    process.execPath,
    [viteBin, "--config", "vite.config.ts", "--host", "127.0.0.1", "--port", String(uiPort), "--strictPort"],
    { cwd: OPTS.frontend, env: { ...process.env, PORT: String(uiPort), BACKEND_PORT: String(apiPort), BASE_PATH: "/" } },
    path.join(TMP, "vite.log"),
  );
  watchServer(viteChild, "vite");
  log("\n[1/4] starting the API on a fresh temp database...");
  await startApi(apiPort, dbPath);
  log(`  api pid ${apiChild.pid}, database ${dbPath}`);
  log("[2/4] seeding demo data through the API...");
  API_BASE = `http://127.0.0.1:${apiPort}`;
  const { notes: seedNotes, token: adminToken } = await seed(API_BASE);
  ADMIN_TOKEN = adminToken;
  if (seedNotes.length) log(`  ${seedNotes.length} optional seed call(s) failed:\n    ${seedNotes.join("\n    ")}`);
  log("[3/4] waiting for the Vite dev server...");
  await waitFor(
    async () => {
      if (viteChild.exitCode !== null) throw fatal(`Vite exited with code ${viteChild.exitCode} (see vite.log)`);
      const r = await fetch(`${UI}/`).catch(() => null);
      return r?.ok;
    },
    120000,
    `Vite on ${UI}`,
  );
  log(`  vite pid ${viteChild.pid}, ${UI}`);

  log("[4/4] crawling the UI in the browser...");
  await launchBrowser();
  await login({ navigate: true });
  log(`  logged in as admin (${elapsed()})`);
  await sensorSelfCheck();

  const all = routesFromApp();
  const routes = OPTS.routes.length ? OPTS.routes : all;
  const unknown = routes.filter((r) => !all.includes(r));
  if (unknown.length) throw new Error(`unknown route(s): ${unknown.join(", ")} (known: ${all.join(", ")})`);
  log(`  routes (${routes.length}): ${routes.join(", ")}\n`);
  const deadline = Date.now() + OPTS.maxMinutes * 60_000;
  for (const route of OPTS.regressionsOnly ? [] : routes) {
    if (serverDown) break; // already reported as server-died

    if (Date.now() > deadline) {
      fail("time-budget", `stopped before #/${route}: the run exceeded ${OPTS.maxMinutes} minutes`);
      break;
    }
    try {
      await crawlRoute(route, deadline);
    } catch (e) {
      fail("crawler", `crawling #/${route} aborted: ${e.message}`);
      await recover("crawler error").catch(() => {});
    }
  }
  log("\n  regression checks");
  await runRegressions(routes);
  for (const user of OPTS.cashier && !OPTS.regressionsOnly ? LIMITED_USERS : []) {
    if (Date.now() >= deadline || serverDown) break;
    try {
      await limitedUserPass(user, all, routes, deadline);
    } catch (e) {
      fail("crawler", `${user.role} pass aborted: ${e.message}`);
    }
  }
  currentRoute = "(end)";
  currentAction = "final checks";
  R = null;

  for (const m of serverDown ? [] : MUST_EXERCISE) {
    const r = routeStats.find((x) => x.route === m.route && (x.role || "") === (m.role || ""));
    if (!r) continue;
    const opened = r.dialogs.some((d) => m.label.test(d.trigger)) || r.popovers.some((d) => m.label.test(d.trigger));
    const crashed = r.failures.some((f) => m.label.test(f.action));
    if (!opened && !crashed) fail("must-exercise", `#/${m.route}${m.role ? ` (${m.role})` : ""}: no control matching ${m.label} was opened (${m.why}). Seed data or crawler coverage regressed.`);
  }
  // Nothing may have opened the test server to the network (asked directly, as admin).
  const netStatus = await fetch(`http://127.0.0.1:${apiPort}/api/mobile/network-status`, { headers: { Authorization: `Bearer ${adminToken}` } })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!netStatus) {
    if (!serverDown) fail("network-check", "could not read /api/mobile/network-status at the end of the run");
  }
  else if (netStatus.lanEnabled || netStatus.lanActive || netStatus.tunnelEnabled || (netStatus.tunnelStatus && netStatus.tunnelStatus !== "stopped")) {
    fail("network-exposure", `LAN listener or tunnel was switched on during the run: ${JSON.stringify(netStatus).slice(0, 200)}`);
  }

  printSummary();
  if (OPTS.artifacts) {
    const report = {
      when: new Date().toISOString(),
      durationSec: Math.round((Date.now() - T0) / 1000),
      result: failures.length ? "FAIL" : "PASS",
      failures,
      warnings,
      routes: routeStats.map((r) => ({ ...r, tabs: [...r.tabs] })),
      allowlist: CONSOLE_ERROR_ALLOWLIST.map(([re, why]) => ({ pattern: String(re), why })),
      denylist: DENYLIST.map(([re, why]) => ({ pattern: String(re), why })),
    };
    fs.writeFileSync(path.join(OPTS.artifacts, "report.json"), JSON.stringify(report, null, 2));
    log(`\nreport: ${path.join(OPTS.artifacts, "report.json")}`);
  }
}

let exitCode = 0;
try {
  await main();
  exitCode = failures.length ? 1 : 0;
} catch (e) {
  log(`\n❌ UI smoke test could not complete: ${e.stack || e.message}`);
  if (TMP && fs.existsSync(path.join(TMP, "api.log"))) {
    const tail = fs.readFileSync(path.join(TMP, "api.log"), "utf8").split("\n").slice(-25).join("\n");
    log(`--- last lines of api.log ---\n${tail}`);
  }
  if (failures.length) printSummary();
  exitCode = 1;
} finally {
  await cleanup();
}
log(`\n${exitCode === 0 ? "✅ UI SMOKE TEST PASSED" : "❌ UI SMOKE TEST FAILED"} (${elapsed()})`);
process.exit(exitCode);
