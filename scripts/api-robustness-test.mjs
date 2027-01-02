/**
 * API Robustness & Money-Invariant Test for Amjaad Sales System
 *
 * Boots the real built API server (`artifacts/api-server/dist/index.mjs`) twice, each time on an
 * ephemeral free localhost port against a brand-new SQLite file inside its own folder in
 * `os.tmpdir()` (never `local_database.sqlite`), and deletes every process and file it started.
 *
 *  Part A — "sweep" server
 *    1. Parses every `router.<verb>("/path", ...guards, handler)` in artifacts/api-server/src/routes
 *       (new routes are covered automatically) and checks, for every route:
 *         - no token / garbage token / token forged with a published or empty secret -> 401
 *         - the default-password (admin123) token -> 403 PASSWORD_CHANGE_REQUIRED      (rule 22)
 *         - a cashier holding only "sales" and a paired salesman phone -> 403 wherever the
 *           route's declared guard excludes them
 *         - malformed input (missing fields, strings for numbers, null/negative/zero/huge/Infinity
 *           numbers, non-existent ids, empty arrays, invalid JSON, duplicated query keys)
 *           -> a 4xx, never a 5xx or a hang
 *    2. Strict validation probes: money inputs that must be rejected (VAL-xx)
 *    3. Security probes (SEC-xx): localhost-trusted routes, secrets readable by any user,
 *       unguarded cash routes, tokens that survive the forced password change, empty backup import
 *    4. Corruption scan: the stock/invoice/debt invariants must still hold after the sweep
 *
 *  Part B — "ledger" server
 *    5. Targeted money scenarios (SCN-xx) for paths the 21-step test does not reach
 *    6. A seeded, reproducible random sequence of real operations (sales cash/credit/card/split/
 *       discounted/walk-in/packaging/metre, quotes + conversion, partial/full returns, deletes,
 *       purchases, supplier payments/overpayment/credit, purchase returns/deletes, customer
 *       payments, transfers, scraps, unpack, stocktaking, advances, payroll + delete, vault
 *       transfers, expenses, POS cash moves, landed costs, dollar-rate changes). Every operation
 *       is checked for its expected vault and stock deltas, and the AGENTS.md invariants are
 *       checked in SQL during and after the run.
 *    7. Concurrency bursts: last units, payments, returns, conversions, deletes, payroll, apply.
 *
 *  Part C — "link" server
 *    8. The phone's fixed address on the shop's hosting (LNK-xx), with a pretend hosting folder and
 *       a pretend cloudflared: dropped link, no internet, dead address, wrong file, hosting down
 *
 * Usage:   node scripts/api-robustness-test.mjs [--seed=N] [--ops=N] [--part=all|sweep|ledger|link]
 *                                               [--verbose] [--report=out.json] [--keep]
 * Exit code 1 when any check fails (warnings do not fail the run).
 */

import fs from "fs";
import os from "os";
import net from "net";
import http from "http";
import path from "path";
import crypto from "crypto";
import readline from "readline";
import { spawn } from "child_process";
import { pathToFileURL } from "url";

const WORKSPACE_ROOT = process.cwd();
const API_ENTRY = path.resolve(WORKSPACE_ROOT, "artifacts/api-server/dist/index.mjs");
const ROUTES_DIR = path.resolve(WORKSPACE_ROOT, "artifacts/api-server/src/routes");

// ───────────────────────────── CLI ─────────────────────────────
const argv = {};
for (const a of process.argv.slice(2)) {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  if (m) argv[m[1]] = m[2] ?? "true";
}
const SEED = (Number(argv.seed ?? process.env.ROBUSTNESS_SEED ?? 20261218) >>> 0) || 1;
const OPS = Math.max(20, Math.floor(Number(argv.ops ?? process.env.ROBUSTNESS_OPS ?? 300)) || 300);
const PART = String(argv.part ?? "all");
const VERBOSE = argv.verbose === "true";
const KEEP = argv.keep === "true";
const REPORT_PATH = argv.report && argv.report !== "true" ? path.resolve(argv.report) : null;
const REQUEST_TIMEOUT_MS = Math.max(2000, Number(argv.timeout ?? 20000) || 20000);
const ADMIN_PASSWORD = "Robust#Admin2026";
/** What desktop-app/main.js gives the server it starts, and sends with its own requests. */
const DESKTOP_KEY = crypto.randomBytes(32).toString("hex");
const USER_PASSWORD = "Robust#User2026";

// ───────────────────────────── results ─────────────────────────────
const results = [];
const counters = { requests: 0 };
const truncate = (s, n = 500) => {
  const str = String(s ?? "");
  return str.length > n ? `${str.slice(0, n)}…` : str;
};

function rec(status, group, name, detail = "") {
  results.push({ status, group, name, detail: String(detail ?? "") });
  if (status === "fail") console.log(`  ✗ [${group}] ${name}${detail ? ` — ${truncate(detail, 700)}` : ""}`);
  else if (status === "warn") console.log(`  ! [${group}] ${name}${detail ? ` — ${truncate(detail, 500)}` : ""}`);
  else if (VERBOSE) console.log(`  ✓ [${group}] ${name}`);
}
function check(cond, group, name, detail = "") {
  rec(cond ? "pass" : "fail", group, name, cond ? "" : detail);
  return Boolean(cond);
}

/** Collects many similar checks and reports one line per key with the first failing examples. */
class Agg {
  constructor(group) {
    this.group = group;
    this.map = new Map();
  }
  add(key, ok, detail) {
    let e = this.map.get(key);
    if (!e) this.map.set(key, (e = { n: 0, bad: 0, examples: [] }));
    e.n++;
    if (!ok) {
      e.bad++;
      if (e.examples.length < 4) e.examples.push(detail);
    }
    return ok;
  }
  flush(failStatus = "fail") {
    for (const [key, e] of this.map) {
      if (e.bad > 0) rec(failStatus, this.group, `${key} (${e.bad} of ${e.n})`, e.examples.join("  ||  "));
      else rec("pass", this.group, `${key} (${e.n})`);
    }
    this.map.clear();
  }
}

// ───────────────────────────── utils ─────────────────────────────
const round2 = (n) => Math.round(Number(n) * 100) / 100;
const approx = (a, b, eps = 0.011) => Math.abs(Number(a) - Number(b)) <= eps;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const INF = "__INF__";
/** JSON text where every "__INF__" string becomes the literal 1e309 (JSON.parse turns it into Infinity). */
const rawJson = (obj) => JSON.stringify(obj).replaceAll(`"${INF}"`, "1e309");

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function signJwt(payload, secret, alg = "HS256") {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = enc({ alg, typ: "JWT" });
  const body = enc({ ...payload, iat: now, exp: now + 3600 });
  if (alg === "none") return `${head}.${body}.`;
  const sig = crypto.createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}

// ───────────────────────────── processes & cleanup ─────────────────────────────
const children = new Set();
const tempDirs = new Set();

function waitExit(child, ms) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return resolve();
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      resolve();
    }, ms);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function stopChild(child) {
  if (!child) return;
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill("SIGTERM");
    } catch {}
    await waitExit(child, 4000);
  }
  children.delete(child);
}

async function cleanupAll() {
  for (const child of [...children]) await stopChild(child);
  if (KEEP) {
    for (const d of tempDirs) console.log(`  (kept temp dir ${d})`);
    return;
  }
  for (const dir of tempDirs) {
    for (let attempt = 0; attempt < 15 && fs.existsSync(dir); attempt++) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        await sleep(200);
      }
    }
    if (fs.existsSync(dir)) console.log(`  ⚠ could not delete temp dir ${dir}`);
  }
  tempDirs.clear();
}

process.on("exit", () => {
  // Last resort if something escaped the async cleanup: only processes this run spawned
  for (const child of children) {
    try {
      child.kill("SIGKILL");
    } catch {}
  }
});
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    console.log(`\nReceived ${sig}, cleaning up...`);
    await cleanupAll();
    process.exit(130);
  });
}

// ───────────────────────────── SQL worker (read-only inspection) ─────────────────────────────
// One long-lived child process holds a libsql connection to the scratch DB and answers queries
// line by line; it is closed before the files are deleted so Windows releases the handle.
const SQL_WORKER_SOURCE = `
import { createRequire } from "module";
import path from "path";
import readline from "readline";
const req = createRequire(path.join(process.cwd(), "scripts/package.json"));
const { createClient } = req("@libsql/client");
const client = createClient({ url: "file:" + process.env.ROBUST_DB_PATH });
const rl = readline.createInterface({ input: process.stdin });
let chain = Promise.resolve();
rl.on("line", (line) => {
  chain = chain.then(async () => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.cmd === "exit") { client.close(); process.exit(0); }
    try {
      const r = await client.execute({ sql: msg.sql, args: msg.args || [] });
      process.stdout.write(JSON.stringify({ id: msg.id, rows: r.rows }) + "\\n");
    } catch (e) {
      process.stdout.write(JSON.stringify({ id: msg.id, error: String((e && e.message) || e) }) + "\\n");
    }
  });
});
rl.on("close", () => { try { client.close(); } catch {} process.exit(0); });
`;

function startSqlWorker(dbPath) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", SQL_WORKER_SOURCE], {
    cwd: WORKSPACE_ROOT,
    env: { ...process.env, ROBUST_DB_PATH: dbPath },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  children.add(child);
  const pending = new Map();
  let seq = 0;
  let stderr = "";
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(`SQL error: ${msg.error}`));
    else p.resolve(msg.rows);
  });
  child.stderr.on("data", (d) => (stderr += d));
  child.on("exit", () => {
    for (const p of pending.values()) p.reject(new Error(`SQL worker exited: ${stderr.slice(-400)}`));
    pending.clear();
  });
  return {
    query(sql, args = []) {
      return new Promise((resolve, reject) => {
        if (child.exitCode !== null) return reject(new Error(`SQL worker is not running: ${stderr.slice(-400)}`));
        const id = ++seq;
        pending.set(id, { resolve, reject });
        child.stdin.write(`${JSON.stringify({ id, sql, args })}\n`);
      });
    },
    async close() {
      try {
        child.stdin.write(`${JSON.stringify({ cmd: "exit" })}\n`);
        child.stdin.end();
      } catch {}
      await waitExit(child, 4000);
      children.delete(child);
    },
  };
}

// ───────────────────────────── API server harness ─────────────────────────────
class ApiServer {
  constructor(label) {
    this.label = label;
  }

  async start({ cwd = WORKSPACE_ROOT, env = {} } = {}) {
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), `amjaad_robust_${this.label}_`));
    tempDirs.add(this.dir);
    this.dbPath = path.join(this.dir, "robust.sqlite");
    this.logPath = path.join(this.dir, "server.log");
    this.port = await getFreePort();
    this.baseUrl = `http://127.0.0.1:${this.port}`;
    const fd = fs.openSync(this.logPath, "a");
    this.child = spawn(process.execPath, [API_ENTRY], {
      cwd,
      env: {
        ...process.env,
        ...env,
        PORT: String(this.port),
        DATABASE_URL: `file:${this.dbPath}`,
        JWT_SECRET: "",
        ADMIN_INITIAL_PASSWORD: "",
        LOG_LEVEL: "warn",
        AMJAAD_DESKTOP_KEY: DESKTOP_KEY,
      },
      stdio: ["ignore", fd, fd],
      windowsHide: true,
    });
    fs.closeSync(fd);
    children.add(this.child);
    const deadline = Date.now() + 30000;
    for (;;) {
      if (this.child.exitCode !== null) {
        throw new Error(`API server (${this.label}) exited with code ${this.child.exitCode}\n${this.logTail()}`);
      }
      try {
        const r = await fetch(`${this.baseUrl}/api/healthz`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) break;
      } catch {}
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${this.baseUrl}/api/healthz\n${this.logTail()}`);
      await sleep(150);
    }
    this.sql = startSqlWorker(this.dbPath);
    await this.sql.query("SELECT 1 AS ok");
    return this;
  }

  alive() {
    return Boolean(this.child) && this.child.exitCode === null;
  }

  logTail(lines = 40) {
    try {
      return fs.readFileSync(this.logPath, "utf8").split(/\r?\n/).slice(-lines).join("\n");
    } catch {
      return "";
    }
  }

  async stop() {
    if (this.sql) await this.sql.close();
    this.sql = null;
    await stopChild(this.child);
  }

  q(sql, args) {
    return this.sql.query(sql, args);
  }

  async req(method, urlPath, opts = {}) {
    const { token, authHeader, body, raw, timeoutMs = REQUEST_TIMEOUT_MS, stream = false } = opts;
    const headers = { ...opts.headers };
    if (authHeader !== undefined) headers.Authorization = authHeader;
    else if (token) headers.Authorization = `Bearer ${token}`;
    let payload;
    if (raw !== undefined) {
      payload = raw;
      headers["Content-Type"] = "application/json";
    } else if (body !== undefined && method !== "GET" && method !== "HEAD") {
      payload = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const t0 = Date.now();
    counters.requests++;
    try {
      const res = await fetch(`${this.baseUrl}${urlPath}`, { method, headers, body: payload, signal: ctrl.signal });
      if (stream) {
        ctrl.abort();
        return { status: res.status, ok: res.ok, json: null, text: "", ms: Date.now() - t0 };
      }
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {}
      return { status: res.status, ok: res.ok, json, text, ms: Date.now() - t0 };
    } catch (err) {
      return { status: 0, ok: false, json: null, text: String(err?.message ?? err), ms: Date.now() - t0, hang: ctrl.signal.aborted };
    } finally {
      clearTimeout(timer);
    }
  }
}

const brief = (r) =>
  r.status === 0 ? (r.hang ? `HANG >${REQUEST_TIMEOUT_MS}ms` : `NO RESPONSE (${truncate(r.text, 120)})`) : `${r.status} ${truncate(r.text, 220)}`;
const is4xx = (r) => r.status >= 400 && r.status < 500;
const isCrash = (r) => r.status === 0 || r.status >= 500;

// ───────────────────────────── route discovery ─────────────────────────────
function parseRoutes() {
  const routes = [];
  for (const file of fs.readdirSync(ROUTES_DIR).filter((f) => f.endsWith(".ts") && f !== "index.ts").sort()) {
    const src = fs.readFileSync(path.join(ROUTES_DIR, file), "utf8");
    const re = /router\.(get|post|put|patch|delete|all)\(\s*(["'`])([^"'`]+)\2\s*,([\s\S]*?)(?=async\s*\(|async\s+function|\(\s*_?req\b|function\s*\()/g;
    let m;
    while ((m = re.exec(src))) {
      const guards = m[4];
      const perms = [];
      const permRe = /requirePermission\(([^)]*)\)/g;
      let pm;
      while ((pm = permRe.exec(guards))) {
        for (const p of pm[1].split(",")) {
          const s = p.trim().replace(/^["'`]|["'`]$/g, "");
          if (s) perms.push(s);
        }
      }
      routes.push({
        file,
        line: src.slice(0, m.index).split("\n").length,
        method: m[1].toUpperCase(),
        path: m[3],
        auth: /\brequireAuth\b/.test(guards),
        admin: /\brequireAdmin\b/.test(guards),
        perms,
      });
    }
  }
  return routes;
}
const routeKey = (r) => `${r.method} ${r.path}`;
const methodsFor = (r) => (r.method === "ALL" ? ["GET", "POST"] : [r.method]);
const materialize = (p, valueFor) => p.replace(/:([A-Za-z_]+)/g, (_, name) => encodeURIComponent(String(valueFor(name))));

// Routes that may be reached without a token on purpose
const PUBLIC_BY_DESIGN = new Set(["GET /healthz", "POST /auth/login", "POST /mobile/pair/redeem"]);
// Routes for the desktop app itself, which sends its own key instead of a token (checked by SEC-01/02)
const DESKTOP_KEY_ROUTES = new Set(["GET /mobile/print-jobs/pending", "POST /mobile/print-jobs/:id/complete"]);
// Never executed with an accepted token: they reach the internet, real printers or wipe the DB
const NEVER_EXECUTE = new Set([
  "POST /mobile/tunnel/install", // downloads cloudflared from GitHub
  "POST /mobile/tunnel/start", // opens a public tunnel
  "POST /hardware/print-test", // prints on the machine's printers without validating anything first
  "POST /backup/import", // destructive; probed separately as SEC-07 at the very end
]);
const STREAM_ROUTES = new Set(["GET /mobile/stream"]);
// Only probed with port names that are rejected before any COM port is opened
const SCALE_ROUTES = new Set(["POST /hardware/scale/read", "ALL /hardware/scale-weight"]);
// Read-only but slow (PowerShell); executed once
const SLOW_READ_ROUTES = new Set(["GET /hardware/printers", "GET /hardware/scale/ports"]);

// ───────────────────────────── shared API helpers ─────────────────────────────
async function bootstrapAdmin(srv) {
  const login = await srv.req("POST", "/api/auth/login", { body: { username: "admin", password: "admin123" } });
  if (login.status !== 200 || !login.json?.token) throw new Error(`admin login failed: ${brief(login)}`);
  const defaultToken = login.json.token;
  return {
    defaultToken,
    async changePassword() {
      const ch = await srv.req("POST", "/api/auth/change-password", {
        token: defaultToken,
        body: { currentPassword: "admin123", newPassword: ADMIN_PASSWORD },
      });
      if (ch.status !== 200 || !ch.json?.token) throw new Error(`change-password failed: ${brief(ch)}`);
      return ch.json.token;
    },
  };
}

async function createUser(srv, token, username, permissions, extra = {}) {
  const r = await srv.req("POST", "/api/users", {
    token,
    body: { username, password: extra.password ?? USER_PASSWORD, role: extra.role ?? "user", permissions, ...extra.body },
  });
  if (r.status !== 201) throw new Error(`create user ${username} failed: ${brief(r)}`);
  const login = await srv.req("POST", "/api/auth/login", { body: { username, password: extra.password ?? USER_PASSWORD } });
  if (login.status !== 200) throw new Error(`login ${username} failed: ${brief(login)}`);
  return { id: Number(r.json.id), token: login.json.token };
}

async function must(promise, what, okStatuses = [200, 201]) {
  const r = await promise;
  if (!okStatuses.includes(r.status)) throw new Error(`${what} failed: ${brief(r)}`);
  return r.json;
}

async function createProduct(srv, token, body) {
  return await must(srv.req("POST", "/api/products", { token, body }), `create product ${body.name}`);
}

async function generalCustomerId(srv, token) {
  const list = await must(srv.req("GET", "/api/customers", { token }), "list customers");
  const walkin = list.find((c) => c.isGeneral === true || Number(c.isGeneral) === 1);
  if (!walkin) throw new Error("no walk-in customer");
  return Number(walkin.id);
}

// ═════════════════════════════ INVARIANTS (SQL + API) ═════════════════════════════
/**
 * Money and stock invariants from AGENTS.md, checked against the database and the API.
 * `label` prefixes every check so failures say when they were found.
 */
async function runInvariants(srv, token, label, { full = true } = {}) {
  const g = `invariants:${label}`;
  const agg = new Agg(g);

  // Rules 2/3/20: movement ledger == products.stock == SUM(warehouse_stock); nothing negative
  const stockRows = await srv.q(`
    SELECT p.id, p.name, p.stock,
      COALESCE((SELECT SUM(change) FROM stock_movements m WHERE m.product_id = p.id), 0) AS mov_sum,
      COALESCE((SELECT SUM(stock) FROM warehouse_stock w WHERE w.product_id = p.id), 0) AS wh_sum,
      (SELECT stock_after FROM stock_movements m WHERE m.product_id = p.id ORDER BY id DESC LIMIT 1) AS last_after
    FROM products p`);
  for (const r of stockRows) {
    agg.add("SUM(stock_movements.change) = products.stock", approx(r.mov_sum, r.stock, 1e-6), `product #${r.id} stock=${r.stock} ledger=${r.mov_sum}`);
    agg.add("SUM(warehouse_stock) = products.stock", approx(r.wh_sum, r.stock, 1e-6), `product #${r.id} stock=${r.stock} warehouses=${r.wh_sum}`);
    agg.add("products.stock >= 0", r.stock !== null && Number(r.stock) >= -1e-9, `product #${r.id} "${r.name}" stock=${r.stock}`);
    if (r.last_after !== null) agg.add("last stock_after = products.stock", approx(r.last_after, r.stock, 1e-6), `product #${r.id} last stock_after=${r.last_after} stock=${r.stock}`);
  }
  const whNeg = await srv.q(`SELECT warehouse_id, product_id, stock FROM warehouse_stock WHERE stock < -1e-9 OR stock IS NULL`);
  agg.add("warehouse_stock >= 0", whNeg.length === 0, JSON.stringify(whNeg.slice(0, 5)));
  const perWh = await srv.q(`
    SELECT ws.warehouse_id, ws.product_id, ws.stock,
      COALESCE((SELECT SUM(change) FROM stock_movements m WHERE m.product_id = ws.product_id AND m.warehouse_id = ws.warehouse_id), 0) AS mov
    FROM warehouse_stock ws`);
  for (const r of perWh) {
    agg.add("per-warehouse ledger = warehouse_stock", approx(r.mov, r.stock, 1e-6), `wh ${r.warehouse_id} product #${r.product_id} stock=${r.stock} ledger=${r.mov}`);
  }

  // Non-finite / absurd money values (Infinity becomes NULL in JSON, so test in SQL)
  const absurd = await srv.q(`
    SELECT 'vaults' AS t, id, balance AS v FROM vaults WHERE balance IS NULL OR ABS(balance) > 1e12
    UNION ALL SELECT 'invoices', id, total_lyd FROM invoices WHERE total_lyd IS NULL OR ABS(total_lyd) > 1e12 OR ABS(paid_lyd) > 1e12
    UNION ALL SELECT 'expenses', id, amount_lyd FROM expenses WHERE amount_lyd IS NULL OR ABS(amount_lyd) > 1e12
    UNION ALL SELECT 'transactions', id, amount_lyd FROM transactions WHERE amount_lyd IS NULL OR ABS(amount_lyd) > 1e12
    UNION ALL SELECT 'products', id, stock FROM products WHERE ABS(stock) > 1e12 OR ABS(sell_price_lyd) > 1e12 OR ABS(cost_lyd) > 1e12
    UNION ALL SELECT 'company_settings', id, usd_exchange_rate FROM company_settings WHERE usd_exchange_rate <= 0 OR usd_exchange_rate > 1e6
    UNION ALL SELECT 'purchases', id, total_lyd FROM purchases WHERE ABS(total_lyd) > 1e12 OR ABS(paid_lyd) > 1e12
    UNION ALL SELECT 'customer_payments', id, amount_lyd FROM customer_payments WHERE ABS(amount_lyd) > 1e12`);
  agg.add("no Infinity/absurd money values stored", absurd.length === 0, JSON.stringify(absurd.slice(0, 6)));

  // Rule 6: invoices — net columns, returns ledger, gross on the sale day
  const inv = await srv.q(`
    SELECT i.id, i.type, i.total_lyd, i.paid_lyd, i.returned_lyd, i.refunded_lyd, i.status,
      COALESCE((SELECT SUM(ii.quantity * ii.unit_price_lyd) FROM invoice_items ii WHERE ii.invoice_id = i.id), 0) AS gross_lines,
      COALESCE((SELECT SUM(ii.returned_quantity * ii.unit_price_lyd) FROM invoice_items ii WHERE ii.invoice_id = i.id), 0) AS returned_lines,
      COALESCE((SELECT SUM(value_lyd) FROM invoice_returns r WHERE r.invoice_id = i.id), 0) AS ret_value,
      COALESCE((SELECT SUM(refund_lyd) FROM invoice_returns r WHERE r.invoice_id = i.id), 0) AS ret_refund,
      (SELECT COUNT(*) FROM invoice_returns r WHERE r.invoice_id = i.id) AS ret_count,
      (SELECT COUNT(*) FROM invoice_items ii WHERE ii.invoice_id = i.id) AS line_count,
      (SELECT COUNT(*) FROM invoice_items ii WHERE ii.invoice_id = i.id AND ii.returned_quantity > ii.quantity + 1e-9) AS over_returned
    FROM invoices i`);
  for (const r of inv) {
    const tol = 0.011 + 0.006 * Number(r.ret_count) + 0.000005 * Number(r.line_count);
    if (r.type === "Proforma") {
      agg.add("Proforma total = lines", approx(r.total_lyd, r.gross_lines, tol), `quote #${r.id} total=${r.total_lyd} lines=${r.gross_lines}`);
      continue;
    }
    agg.add("invoice paid_lyd <= total_lyd", Number(r.paid_lyd) <= Number(r.total_lyd) + 0.005, `invoice #${r.id} paid=${r.paid_lyd} total=${r.total_lyd}`);
    agg.add("invoice paid_lyd >= 0 and total_lyd >= 0", Number(r.paid_lyd) >= -0.005 && Number(r.total_lyd) >= -0.005, `invoice #${r.id} paid=${r.paid_lyd} total=${r.total_lyd}`);
    agg.add("returned_lyd = SUM(invoice_returns.value_lyd)", approx(r.returned_lyd, r.ret_value, 0.001 * (1 + Number(r.ret_count))), `invoice #${r.id} returned_lyd=${r.returned_lyd} returns=${r.ret_value}`);
    agg.add("refunded_lyd = SUM(invoice_returns.refund_lyd)", approx(r.refunded_lyd, r.ret_refund, 0.001 * (1 + Number(r.ret_count))), `invoice #${r.id} refunded_lyd=${r.refunded_lyd} returns=${r.ret_refund}`);
    agg.add("gross: total_lyd + returned_lyd = SUM(qty x unit price)", approx(Number(r.total_lyd) + Number(r.returned_lyd), r.gross_lines, tol), `invoice #${r.id} total+returned=${round2(Number(r.total_lyd) + Number(r.returned_lyd))} lines=${round2(r.gross_lines)}`);
    agg.add("returned_lyd = SUM(returned_qty x unit price)", approx(r.returned_lyd, r.returned_lines, tol), `invoice #${r.id} returned_lyd=${r.returned_lyd} lines=${round2(r.returned_lines)}`);
    agg.add("returned_quantity <= quantity", Number(r.over_returned) === 0, `invoice #${r.id} has ${r.over_returned} over-returned line(s)`);
    agg.add("refunded_lyd <= paid at sale (paid+refunded)", Number(r.refunded_lyd) <= Number(r.paid_lyd) + Number(r.refunded_lyd) + 0.005, `invoice #${r.id}`);
  }
  const retItems = await srv.q(`
    SELECT ii.id, ii.returned_quantity, COALESCE((SELECT SUM(rit.quantity) FROM invoice_return_items rit WHERE rit.invoice_item_id = ii.id), 0) AS rq
    FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE i.type != 'Proforma'`);
  for (const r of retItems) {
    agg.add("SUM(invoice_return_items.quantity) = returned_quantity", approx(r.rq, r.returned_quantity, 1e-6), `invoice item #${r.id} returned_quantity=${r.returned_quantity} return lines=${r.rq}`);
  }

  // Rules 2/3 per document: the movements of a live sale equal the units sold (no clamped oversell)
  const sold = await srv.q(`
    SELECT ii.invoice_id, ii.product_id,
      SUM(ii.quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)) AS sold_units,
      SUM(ii.returned_quantity * COALESCE(NULLIF(ii.contained_units, 0), 1)) AS returned_units
    FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
    WHERE i.type != 'Proforma' GROUP BY ii.invoice_id, ii.product_id`);
  const movs = await srv.q(`
    SELECT ref_id, product_id,
      SUM(CASE WHEN reason IN ('sale', 'quote_converted') THEN change ELSE 0 END) AS out_units,
      SUM(CASE WHEN reason = 'sale_return' THEN change ELSE 0 END) AS back_units
    FROM stock_movements WHERE ref_type = 'invoice' GROUP BY ref_id, product_id`);
  const movMap = new Map(movs.map((m) => [`${m.ref_id}:${m.product_id}`, m]));
  for (const s of sold) {
    const m = movMap.get(`${s.invoice_id}:${s.product_id}`);
    agg.add("sale movements = -units sold (per invoice/product)", m && approx(m.out_units, -Number(s.sold_units), 1e-6), `invoice #${s.invoice_id} product #${s.product_id} sold=${s.sold_units} movements=${m?.out_units}`);
    agg.add("return movements = +units returned (per invoice/product)", approx(m?.back_units ?? 0, s.returned_units, 1e-6), `invoice #${s.invoice_id} product #${s.product_id} returned=${s.returned_units} movements=${m?.back_units ?? 0}`);
  }

  // Rule 9: Proforma never moves stock or money and is never a debt
  const quoteFx = await srv.q(`
    SELECT i.id,
      (SELECT COUNT(*) FROM stock_movements m WHERE m.ref_type = 'invoice' AND m.ref_id = i.id) AS movs,
      (SELECT COUNT(*) FROM invoice_payments p WHERE p.invoice_id = i.id) AS pays,
      (SELECT COUNT(*) FROM invoice_payment_allocations a WHERE a.invoice_id = i.id) AS allocs
    FROM invoices i WHERE i.type = 'Proforma'`);
  for (const q of quoteFx) {
    agg.add("Proforma has no stock movements/payments/allocations", Number(q.movs) + Number(q.pays) + Number(q.allocs) === 0, `quote #${q.id} movements=${q.movs} payments=${q.pays} allocations=${q.allocs}`);
  }

  // Rule 7: statuses follow oldest-first settlement of customer payments
  const custInv = await srv.q(`SELECT id, customer_id, total_lyd, paid_lyd, status FROM invoices WHERE type != 'Proforma' ORDER BY customer_id, created_at ASC, id ASC`);
  const payTotals = new Map((await srv.q(`SELECT customer_id, SUM(amount_lyd) AS paid FROM customer_payments GROUP BY customer_id`)).map((r) => [Number(r.customer_id), Number(r.paid)]));
  const byCust = new Map();
  for (const r of custInv) {
    const list = byCust.get(Number(r.customer_id)) ?? [];
    list.push(r);
    byCust.set(Number(r.customer_id), list);
  }
  for (const [cid, list] of byCust) {
    let remaining = payTotals.get(cid) ?? 0;
    for (const r of list) {
      const unpaid = Math.max(0, Number(r.total_lyd) - Number(r.paid_lyd));
      let expected;
      if (unpaid <= 0) expected = "PAID";
      else if (remaining >= unpaid) {
        expected = "PAID";
        remaining -= unpaid;
      } else if (remaining > 0) {
        expected = "PARTIAL";
        remaining = 0;
      } else expected = Number(r.paid_lyd) > 0 ? "PARTIAL" : "UNPAID";
      agg.add("invoice status = oldest-first settlement", r.status === expected, `customer #${cid} invoice #${r.id} status=${r.status} expected=${expected}`);
    }
  }

  if (full) {
    // Debt reported by the API = SUM(total - paid) - SUM(payments) from the DB (net columns)
    const debtRows = await srv.q(`
      SELECT c.id, c.is_general,
        COALESCE((SELECT SUM(total_lyd - paid_lyd) FROM invoices i WHERE i.customer_id = c.id AND i.type != 'Proforma'), 0)
        - COALESCE((SELECT SUM(amount_lyd) FROM customer_payments p WHERE p.customer_id = c.id), 0) AS balance
      FROM customers c`);
    const apiCustomers = await srv.req("GET", "/api/customers", { token });
    agg.add("GET /customers responds", apiCustomers.status === 200, brief(apiCustomers));
    const apiDebt = new Map((apiCustomers.json ?? []).map((c) => [Number(c.id), Number(c.totalDebt)]));
    for (const d of debtRows) {
      const expected = Math.max(0, Number(d.balance));
      agg.add("/customers totalDebt = max(0, SUM(total-paid) - payments)", approx(apiDebt.get(Number(d.id)), expected, 0.011), `customer #${d.id} api=${apiDebt.get(Number(d.id))} sql=${round2(expected)}`);
    }
    const sample = debtRows.filter((d) => Number(d.is_general) !== 1).slice(0, 12);
    for (const d of sample) {
      const st = await srv.req("GET", `/api/customers/${d.id}/statement`, { token });
      agg.add("customer statement closing balance = SUM(total-paid) - payments", st.status === 200 && approx(st.json?.closingBalanceLyd, d.balance, 0.02), `customer #${d.id} statement=${st.json?.closingBalanceLyd} sql=${round2(d.balance)} (${st.status})`);
      const pl = await srv.req("GET", `/api/finance/partner-ledger?type=customer&id=${d.id}`, { token });
      agg.add("partner ledger balance = SUM(total-paid) - payments", pl.status === 200 && approx(pl.json?.currentBalanceLyd, d.balance, 0.02), `customer #${d.id} ledger=${pl.json?.currentBalanceLyd} sql=${round2(d.balance)} (${pl.status})`);
    }

    // Rule 8: supplier debt = SUM(total_lyd - paid_lyd), no double subtraction of payments
    const supRows = await srv.q(`
      SELECT s.id, s.credit_lyd,
        COALESCE((SELECT SUM(total_lyd - paid_lyd) FROM purchases p WHERE p.supplier_id = s.id), 0) AS debt
      FROM suppliers s`);
    const apiSup = await srv.req("GET", "/api/suppliers", { token });
    agg.add("GET /suppliers responds", apiSup.status === 200, brief(apiSup));
    const apiSupDebt = new Map((apiSup.json ?? []).map((s) => [Number(s.id), Number(s.totalDebt)]));
    for (const s of supRows) {
      agg.add("/suppliers totalDebt = max(0, SUM(total_lyd - paid_lyd))", approx(apiSupDebt.get(Number(s.id)), Math.max(0, Number(s.debt)), 0.011), `supplier #${s.id} api=${apiSupDebt.get(Number(s.id))} sql=${round2(s.debt)}`);
      agg.add("supplier credit_lyd >= 0", Number(s.credit_lyd) >= -0.005, `supplier #${s.id} credit=${s.credit_lyd}`);
    }
    // Supplier statement: SUM(gross) - cash at purchase - returns - payments must equal debt minus credit held
    for (const s of supRows.filter((x) => Math.abs(Number(x.debt)) > 0.005 || Math.abs(Number(x.credit_lyd)) > 0.005).slice(0, 15)) {
      const pl = await srv.req("GET", `/api/finance/partner-ledger?type=supplier&id=${s.id}`, { token });
      const net = Number(s.debt) - Number(s.credit_lyd);
      agg.add("supplier ledger balance = SUM(total_lyd - paid_lyd) - credit_lyd", pl.status === 200 && approx(pl.json?.currentBalanceLyd, net, 0.02), `supplier #${s.id} ledger=${pl.json?.currentBalanceLyd} debt=${round2(s.debt)} credit=${round2(s.credit_lyd)} (${pl.status})`);
    }
    const purBad = await srv.q(`SELECT id, total_lyd, paid_lyd FROM purchases WHERE paid_lyd > total_lyd + 0.005 OR paid_lyd < -0.005 OR total_lyd < -0.005`);
    agg.add("purchase 0 <= paid_lyd <= total_lyd", purBad.length === 0, JSON.stringify(purBad.slice(0, 5)));
    const purRet = await srv.q(`
      SELECT p.id, p.returned_lyd, COALESCE((SELECT SUM(value_lyd) FROM purchase_returns r WHERE r.purchase_id = p.id), 0) AS rv
      FROM purchases p`);
    for (const p of purRet) agg.add("purchases.returned_lyd = SUM(purchase_returns.value_lyd)", approx(p.returned_lyd, p.rv, 0.011), `purchase #${p.id} returned_lyd=${p.returned_lyd} returns=${p.rv}`);

    // Persistent FIFO allocation tables must never allocate more than was owed/paid
    const allocInv = await srv.q(`
      SELECT a.invoice_id, SUM(a.amount_lyd) AS alloc, (i.total_lyd + i.returned_lyd) AS gross
      FROM invoice_payment_allocations a JOIN invoices i ON i.id = a.invoice_id
      GROUP BY a.invoice_id HAVING SUM(a.amount_lyd) > (i.total_lyd + i.returned_lyd) + 0.011`);
    agg.add("invoice_payment_allocations <= invoice value", allocInv.length === 0, `${allocInv.length} invoice(s) over-allocated, e.g. ${JSON.stringify(allocInv.slice(0, 3))}`);
    const allocPay = await srv.q(`
      SELECT a.payment_id, SUM(a.amount_lyd) AS alloc, p.amount_lyd
      FROM invoice_payment_allocations a JOIN customer_payments p ON p.id = a.payment_id
      GROUP BY a.payment_id HAVING SUM(a.amount_lyd) > p.amount_lyd + 0.011`);
    agg.add("allocations of a customer payment <= its amount", allocPay.length === 0, JSON.stringify(allocPay.slice(0, 3)));

    // Salary advances: settled ones point at an existing payroll, pending ones at none
    const advBad = await srv.q(`
      SELECT a.id, a.status, a.settled_in_payment_id FROM salary_advances a
      WHERE (a.status = 'settled' AND (a.settled_in_payment_id IS NULL OR NOT EXISTS (SELECT 1 FROM salary_payments sp WHERE sp.id = a.settled_in_payment_id)))
         OR (a.status = 'pending' AND a.settled_in_payment_id IS NOT NULL)`);
    agg.add("salary advance status matches its payroll link", advBad.length === 0, JSON.stringify(advBad.slice(0, 5)));
  }
  agg.flush();
}

// ═════════════════════════════ PART A — SWEEP SERVER ═════════════════════════════
async function partSweep() {
  console.log("\n━━ Part A: route sweep, validation & security probes ━━");
  const A = await new ApiServer("sweep").start();
  const routes = parseRoutes();
  console.log(`  Parsed ${routes.length} routes from ${path.relative(WORKSPACE_ROOT, ROUTES_DIR)}`);
  rec(routes.length >= 150 ? "pass" : "fail", "sweep", `route parser found ${routes.length} routes`, "parser found suspiciously few routes");
  const FIX = {};
  try {
    const admin = await bootstrapAdmin(A);

    // ── A1: default-password token is fenced off everywhere (rule 22) ──
    console.log("  A1: default-password lockout on every route...");
    const pwAgg = new Agg("auth:default-password");
    for (const r of routes) {
      if (!r.auth) continue;
      if (r.path === "/auth/me" || r.path === "/auth/change-password") continue;
      for (const m of methodsFor(r)) {
        const res = await A.req(m, `/api${materialize(r.path, () => "1")}`, {
          token: admin.defaultToken,
          body: m === "GET" ? undefined : {},
          stream: STREAM_ROUTES.has(routeKey(r)),
        });
        pwAgg.add("admin123 token -> 403 PASSWORD_CHANGE_REQUIRED", res.status === 403 && (STREAM_ROUTES.has(routeKey(r)) || res.json?.code === "PASSWORD_CHANGE_REQUIRED"), `${m} ${r.path} -> ${brief(res)}`);
      }
    }
    const meRes = await A.req("GET", "/api/auth/me", { token: admin.defaultToken });
    pwAgg.add("admin123 token can still read /auth/me", meRes.status === 200 && meRes.json?.mustChangePassword === true, brief(meRes));
    pwAgg.flush();

    const token = await admin.changePassword();
    FIX.adminToken = token;

    // ── A2: unauthenticated / garbage / forged tokens ──
    console.log("  A2: 401 sweep (no token, garbage token, forged tokens)...");
    const forged = [
      signJwt({ userId: 1, username: "admin", role: "admin", permissions: [] }, "fallback_secret"),
      signJwt({ userId: 1, username: "admin", role: "admin", permissions: [] }, "change_me_in_production"),
      signJwt({ userId: 1, username: "admin", role: "admin", permissions: [] }, "amjaad_sales_system_offline_jwt_secret_key_2026"),
      signJwt({ userId: 1, username: "admin", role: "admin", permissions: [] }, "x", "none"),
    ];
    const authAgg = new Agg("auth:401");
    const unguarded = [];
    for (const r of routes) {
      const key = routeKey(r);
      if (!r.auth) {
        if (!PUBLIC_BY_DESIGN.has(key) && !DESKTOP_KEY_ROUTES.has(key)) unguarded.push(`${key} (${r.file}:${r.line})`);
        continue;
      }
      for (const m of methodsFor(r)) {
        const url = `/api${materialize(r.path, () => "1")}`;
        const body = m === "GET" ? undefined : {};
        const stream = STREAM_ROUTES.has(key);
        const none = await A.req(m, url, { body, stream });
        authAgg.add("no token -> 401", none.status === 401, `${m} ${r.path} -> ${brief(none)}`);
        const garbage = await A.req(m, url, { body, stream, authHeader: "Bearer not.a.jwt" });
        authAgg.add("garbage token -> 401", garbage.status === 401, `${m} ${r.path} -> ${brief(garbage)}`);
        const f = await A.req(m, url, { body, stream, token: forged[routes.indexOf(r) % forged.length] });
        authAgg.add("token forged with a published/none secret -> 401", f.status === 401, `${m} ${r.path} -> ${brief(f)}`);
      }
    }
    authAgg.flush();
    check(unguarded.length === 0, "auth:401", "every route except login/redeem/health and the desktop app's print queue uses requireAuth", unguarded.join(", "));

    // ── fixtures ──
    console.log("  Creating sweep fixtures...");
    FIX.walkinId = await generalCustomerId(A, token);
    const cashier = await createUser(A, token, "sweep_cashier", ["sales"]);
    const invUser = await createUser(A, token, "sweep_storekeeper", ["inventory"]);
    FIX.cashierUserId = cashier.id;
    FIX.cashierToken = cashier.token;
    FIX.invUserToken = invUser.token;
    const wh2 = await must(A.req("POST", "/api/warehouses", { token, body: { name: "مخزن الاختبار الخارجي", address: "-", phone: "0910000000" } }), "create warehouse");
    FIX.warehouseId = Number(wh2.id);
    FIX.productId = Number((await createProduct(A, token, { name: "صنف اختبار بالقطعة", unit: "قطعة", costLyd: 6, sellPriceLyd: 10, stock: 100 })).id);
    FIX.meterProductId = Number((await createProduct(A, token, { name: "سلك اختبار بالمتر", unit: "متر", costLyd: 2, sellPriceLyd: 3.5, stock: 100 })).id);
    FIX.boxProductId = Number((await createProduct(A, token, { name: "علبة اختبار جملة", unit: "علبة", costLyd: 50, sellPriceLyd: 80, stock: 20 })).id);
    FIX.packagingBarcode = "6299000000017";
    FIX.packagingId = Number((await must(A.req("POST", `/api/products/${FIX.productId}/packagings`, { token, body: { packageName: "كرتونة 10", barcode: FIX.packagingBarcode, containedUnits: 10, salePriceLyd: 95 } }), "create packaging")).id);
    FIX.customerId = Number((await must(A.req("POST", "/api/customers", { token, body: { name: "عميل اختبار آجل", phone: "0911111111" } }), "create customer")).id);
    FIX.supplierId = Number((await must(A.req("POST", "/api/suppliers", { token, body: { name: "مورد اختبار", contact: "0922222222" } }), "create supplier")).id);
    FIX.purchaseId = Number((await must(A.req("POST", "/api/purchases", { token, body: { supplierId: FIX.supplierId, paidLyd: 0, items: [{ productId: FIX.productId, quantity: 5, unitCost: 6, costCurrency: "LYD" }] } }), "create purchase")).id);
    const inv = await must(A.req("POST", "/api/invoices", { token, body: { customerId: FIX.customerId, paidLyd: 30, paymentMethod: "CASH", items: [{ productId: FIX.productId, quantity: 3, unitPriceLyd: 10 }] } }), "create invoice");
    FIX.invoiceId = Number(inv.id);
    FIX.invoiceItemId = Number((await must(A.req("GET", `/api/invoices/${FIX.invoiceId}`, { token }), "get invoice")).items[0].id);
    FIX.quoteId = Number((await must(A.req("POST", "/api/invoices", { token, body: { customerId: FIX.customerId, type: "Proforma", items: [{ productId: FIX.productId, quantity: 2, unitPriceLyd: 10 }] } }), "create quote")).id);
    FIX.employeeId = Number((await must(A.req("POST", "/api/salaries/employees", { token, body: { name: "موظف اختبار", position: "بائع", monthlySalaryLyd: 1500 } }), "create employee")).id);
    FIX.advanceId = Number((await must(A.req("POST", "/api/salaries/advances", { token, body: { employeeId: FIX.employeeId, type: "advance", amountLyd: 50, payrollMonth: "2027-01", vaultId: 1 } }), "create advance")).id);
    const st = await must(A.req("POST", "/api/stocktaking", { token, body: { title: "جرد اختبار", warehouseId: 1 } }), "create stocktake");
    FIX.stocktakeId = Number(st.id);
    FIX.stocktakeItemId = Number((await must(A.req("GET", `/api/stocktaking/${FIX.stocktakeId}`, { token }), "get stocktake")).items[0].id);
    FIX.sessionId = Number((await must(A.req("POST", "/api/register/sessions/open", { token, body: { openingFloatLyd: 100 } }), "open session")).session.id);
    FIX.requisitionId = Number((await must(A.req("POST", "/api/requisitions", { token, body: { title: "طلب اختبار", supplierId: FIX.supplierId } }), "create requisition")).id);
    FIX.requisitionItemId = Number((await must(A.req("POST", `/api/requisitions/${FIX.requisitionId}/items`, { token, body: { name: "صنف مطلوب", quantity: 2, productId: FIX.productId, estimatedCostLyd: 5 } }), "add requisition item")).id);
    FIX.expenseId = Number((await must(A.req("POST", "/api/finance/expenses", { token, body: { description: "مصروف اختبار", amountLyd: 10, category: "عام", vaultId: 1 } }), "create expense")).id);
    FIX.customerPaymentId = Number((await must(A.req("POST", `/api/customers/${FIX.customerId}/payments`, { token, body: { amountLyd: 1, paymentMethod: "CASH" } }), "customer payment")).id);
    FIX.supplierPaymentId = Number((await must(A.req("POST", `/api/suppliers/${FIX.supplierId}/payments`, { token, body: { amountLyd: 1, amountUsd: 0.14, paymentMethod: "Cash" } }), "supplier payment")).id);
    await createUser(A, token, "phone_seller", ["sales", "inventory", "customers"]);
    FIX.deviceToken = (await phoneSignIn(A, "phone_seller", "robust-phone")).token;

    // ── A3: declared permission guards hold for a cashier and a salesman phone ──
    console.log("  A3: 403 sweep (cashier with only 'sales', salesman phone)...");
    const permAgg = new Agg("auth:403");
    const devicePerms = ["sales", "inventory", "customers"];
    const authOnly = [];
    for (const r of routes) {
      if (!r.auth) continue;
      if (!r.admin && r.perms.length === 0 && !r.path.startsWith("/auth/")) authOnly.push(`${routeKey(r)} (${r.file}:${r.line})`);
      const url = `/api${materialize(r.path, () => "999999")}`;
      for (const m of methodsFor(r)) {
        const body = m === "GET" ? undefined : {};
        const stream = STREAM_ROUTES.has(routeKey(r));
        if (r.admin || (r.perms.length > 0 && !r.perms.includes("sales"))) {
          const res = await A.req(m, url, { token: FIX.cashierToken, body, stream });
          permAgg.add("cashier (sales only) -> 403 outside its permissions", res.status === 403, `${m} ${r.path} -> ${brief(res)}`);
        }
        if (r.admin || (r.perms.length > 0 && !r.perms.some((p) => devicePerms.includes(p)))) {
          const res = await A.req(m, url, { token: FIX.deviceToken, body, stream });
          permAgg.add("salesman phone token -> 403 outside its permissions", res.status === 403, `${m} ${r.path} -> ${brief(res)}`);
        }
      }
    }
    permAgg.flush();
    rec("warn", "auth:403", `${authOnly.length} routes check only requireAuth (any logged-in user or paired phone may call them; AGENTS.md: routes use requireAuth plus requirePermission)`, authOnly.join(", "));

    // ── A3b: view-only sections and hidden costs are enforced by the server, not only by the screens ──
    console.log("  A3b: view-only access and hidden costs...");
    await accessLevelProbes(A, FIX, routes);

    // ── A3c: the phone's item list ──
    console.log("  A3c: the phone's item list, page by page...");
    await phoneItemList(A, FIX);

    // ── A3d: people on phones ──
    console.log("  A3d: phones sign in with the PC's accounts and see what the account may see...");
    await phoneAccounts(A, FIX, routes);

    // ── A4: strict validation probes (money inputs that must be rejected) ──
    console.log("  A4: strict validation probes...");
    await strictProbes(A, FIX);

    // ── A5: security probes ──
    console.log("  A5: security probes...");
    await securityProbes(A, FIX, routes, admin.defaultToken);

    // ── A6: malformed-input sweep over every route ──
    console.log("  A6: malformed-input sweep (5xx / hang detection)...");
    await malformedSweep(A, FIX, routes);

    // ── A7: corruption scan ──
    console.log("  A7: invariants after the sweep (damage done by accepted malformed input)...");
    await runInvariants(A, token, "after-sweep", { full: true });

    // ── A8: destructive probes last ──
    console.log("  A8: backup import of an empty file, login lockout...");
    await destructiveProbes(A, FIX);
  } finally {
    const unhandled = (A.logTail(100000).match(/Unhandled request error/g) ?? []).length;
    if (unhandled > 0) rec("warn", "sweep", `server log has ${unhandled} "Unhandled request error" entries (500s from thrown errors)`, "see failures above");
    await A.stop();
  }
}

// ───────────────────────────── A3b: view-only access and hidden costs ─────────────────────────────
async function accessLevelProbes(A, FIX, routes) {
  const token = FIX.adminToken;
  const G = "access";
  const ID_BY_PREFIX = [
    [/^\/(products|packagings\/by)/, FIX.productId], [/^\/purchases/, FIX.purchaseId], [/^\/invoices/, FIX.invoiceId],
    [/^\/customers|customer-invoices/, FIX.customerId], [/^\/suppliers/, FIX.supplierId], [/^\/stocktaking/, FIX.stocktakeId],
    [/^\/requisitions/, FIX.requisitionId], [/^\/salaries/, FIX.employeeId], [/^\/register/, FIX.sessionId],
  ];
  const idFor = (p) => ID_BY_PREFIX.find(([re]) => re.test(p))?.[1] ?? 1;

  // View-only everywhere it exists: every guarded read opens, every guarded write is refused
  const VIEWABLE = ["inventory", "requisitions", "purchases", "suppliers", "customers", "finance", "salaries", "register"];
  const viewer = await createUser(A, token, "access_viewer", VIEWABLE.map((p) => `${p}_view`));
  const viewAgg = new Agg(G);
  for (const r of routes) {
    if (!r.auth || (r.perms.length === 0 && !r.admin) || SLOW_READ_ROUTES.has(routeKey(r))) continue;
    for (const m of methodsFor(r)) {
      const res = await A.req(m, `/api${materialize(r.path, () => idFor(r.path))}`, { token: viewer.token, body: m === "GET" ? undefined : {} });
      if (m === "GET" && !r.admin && r.perms.some((p) => VIEWABLE.includes(p))) {
        viewAgg.add("view-only user can open every screen of the section", res.status !== 403 && !isCrash(res), `${m} ${r.path} -> ${brief(res)}`);
      } else {
        viewAgg.add("view-only user -> 403 on every guarded write and every other section", res.status === 403, `${m} ${r.path} -> ${brief(res)}`);
      }
    }
  }
  viewAgg.flush();

  // Without can_view_costs no response carries a cost or profit, on any readable route.
  // SECRET is a cost that nothing else in the fixtures can produce.
  const SECRET = 713.37;
  const secretId = Number((await createProduct(A, token, { name: "صنف بتكلفة سرية", unit: "قطعة", costLyd: SECRET, costUsd: 101.91, sellPriceLyd: 990, stock: 4, minStock: 9 })).id);
  await must(A.req("POST", "/api/invoices", { token, body: { customerId: FIX.customerId, paidLyd: 990, paymentMethod: "CASH", items: [{ productId: secretId, quantity: 1, unitPriceLyd: 990 }] } }), "sell the secret-cost product");
  await must(A.req("POST", "/api/scraps", { token, body: { productId: secretId, quantity: 1, reason: "DAMAGED" } }), "scrap the secret-cost product");
  await must(A.req("POST", "/api/stocktaking", { token, body: { title: "جرد التكلفة السرية", warehouseId: 1 } }), "count the secret-cost product");
  const noCosts = await createUser(A, token, "access_no_costs", [
    "sales", "inventory", "requisitions", "customers", "finance", "salaries", "register", "reports", "dashboard", "settings", "users",
  ]);
  const COST_NAMES = /cost(?!Currency)|profit|margin|cogs|working_?capital|total_?loss|netVariance/i;
  const costKeys = (v, at = "") => {
    if (Array.isArray(v)) return v.slice(0, 50).flatMap((x) => costKeys(x, `${at}[]`));
    if (!v || typeof v !== "object") return [];
    return Object.entries(v).flatMap(([k, x]) => (COST_NAMES.test(k) && (typeof x === "number" || x === null) ? [`${at}.${k}`] : costKeys(x, `${at}.${k}`)));
  };
  // Damaged stock is booked as an expense of quantity x cost. That is a real entry in the accounts, so
  // the finance figures that list or total expenses do contain it.
  const BOOKS_DAMAGE_EXPENSE = /^\/(register\/preview|finance\/(expenses|daily-report|monthly-report|yearly-report|budget|summary|cash-flow|daily-summaries))$/;
  const costAgg = new Agg(G);
  const adminSaw = [];
  for (const r of routes) {
    if (r.method !== "GET" || !r.auth || STREAM_ROUTES.has(routeKey(r)) || SLOW_READ_ROUTES.has(routeKey(r))) continue;
    const url = `/api${materialize(r.path, () => (r.path.startsWith("/products") ? secretId : idFor(r.path)))}`;
    const res = await A.req("GET", url, { token: noCosts.token });
    const keys = [...new Set(costKeys(res.json))];
    costAgg.add("no cost or profit field reaches a user without cost access", keys.length === 0 && !isCrash(res), `${r.path} -> ${keys.slice(0, 6).join(", ") || brief(res)}`);
    if (!BOOKS_DAMAGE_EXPENSE.test(r.path)) {
      costAgg.add("the hidden cost appears nowhere, not even inside text", !(res.text ?? "").includes(String(SECRET)), r.path);
    }
    const asAdmin = await A.req("GET", url, { token });
    if ((asAdmin.text ?? "").includes(String(SECRET))) adminSaw.push(r.path);
  }
  costAgg.flush();
  check(adminSaw.length >= 3, G, `the manager still sees that cost (on ${adminSaw.length} routes), so the check above is not passing on empty data`, adminSaw.join(", "));
  const summary = await A.req("GET", "/api/reports/daily-summary", { token: noCosts.token });
  check(summary.status === 200 && !String(summary.json?.message).includes("الربح"), G, "the ready-to-send daily summary leaves the profit line out", brief(summary));
  for (const url of ["/api/backup", "/api/reports/pnl", "/api/purchases"]) {
    const res = await A.req("GET", url, { token: noCosts.token });
    check(res.status === 403 && res.json?.code === "COSTS_HIDDEN", G, `${url} is refused without cost access`, brief(res));
  }

  // Saving a product from a form that never showed the cost must not wipe it
  const costOf = async () => Number((await must(A.req("GET", `/api/products/${secretId}`, { token }), "read product")).costLyd);
  await must(A.req("PUT", `/api/products/${secretId}`, { token: noCosts.token, body: { sellPriceLyd: 995, costLyd: 0, costUsd: 0, costCurrency: "LYD" } }), "edit product without cost access");
  const kept = await costOf();
  check(kept === SECRET, G, "editing a product without cost access keeps its cost", `cost is now ${kept}`);
  await must(A.req("PUT", `/api/products/${secretId}`, { token, body: { costLyd: 720 } }), "edit cost as manager");
  const changed = await costOf();
  check(changed === 720, G, "the manager can still change the cost", `cost is now ${changed}`);

  // Granting: a section includes its view-only form, and nobody grants what they do not hold
  const grant = (username, permissions) => A.req("POST", "/api/users", { token: noCosts.token, body: { username, password: USER_PASSWORD, role: "sales", permissions } });
  const okGrant = await grant("access_granted", ["inventory_view", "customers_view"]);
  check(okGrant.status === 201, G, "whoever holds a section may grant its view-only form", brief(okGrant));
  for (const extra of ["can_view_costs", "purchases_view", "can_delete_invoice"]) {
    const res = await grant(`access_${extra}`, [extra]);
    check(res.status === 403, G, `${extra} cannot be granted by someone who lacks it`, brief(res));
  }

  // A phone signed in with an employee's own account follows that account
  const phone = await must(A.req("POST", "/api/mobile/pair/redeem", { body: { username: "access_viewer", password: USER_PASSWORD, deviceName: "viewer-phone" } }), "pair phone by password");
  const phoneRead = await A.req("GET", "/api/mobile/catalog-lookup", { token: phone.token });
  const phoneWrite = await A.req("POST", "/api/customers", { token: phone.token, body: { name: "يجب أن يرفض" } });
  check(phoneRead.status === 200 && phoneWrite.status === 403, G, "a phone signed in as a view-only employee can look but not change", `read ${brief(phoneRead)} / write ${brief(phoneWrite)}`);
}

// ───────────────────────────── A3d: people on phones ─────────────────────────────
const phoneSignIn = (A, username, deviceName = "phone", password = USER_PASSWORD) =>
  must(A.req("POST", "/api/mobile/pair/redeem", { body: { username, password, deviceName } }), `phone sign-in of ${username}`);

/** Reads a phone's live stream until `stop()`; `closed` resolves when the server ends it. */
function openPhoneStream(A, token) {
  const events = [], abort = new AbortController();
  const closed = (async () => {
    const res = await fetch(`${A.baseUrl}/api/mobile/stream`, { headers: { Authorization: `Bearer ${token}` }, signal: abort.signal });
    let text = "";
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      text += chunk;
      for (let i; (i = text.indexOf("\n\n")) >= 0; text = text.slice(i + 2)) {
        const data = text.slice(0, i).match(/^data: (.*)$/m)?.[1];
        if (data) events.push(JSON.parse(data));
      }
    }
    return true;
  })().catch(() => false);
  return { events, closed, stop: () => abort.abort() };
}

async function phoneAccounts(A, FIX, routes) {
  const G = "phone-accounts", token = FIX.adminToken;
  const signIn = (body) => A.req("POST", "/api/mobile/pair/redeem", { body: { deviceName: "p", ...body } });
  const until = async (ok, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (ok()) return true; return ok(); };

  // Only an account's own username and password open the shop
  const before = (await must(A.req("GET", "/api/mobile/devices", { token }), "phones")).devices.length;
  const tries = {
    "the QR code alone": await signIn({ code: "LINK", secret: "LINK" }),
    "no password": await signIn({ username: "phone_seller" }),
    "a wrong password": await signIn({ username: "phone_seller", password: "nope" }),
    "an unknown user": await signIn({ username: "nobody", password: USER_PASSWORD }),
    "the password as a list": await signIn({ username: "phone_seller", password: [USER_PASSWORD, "x"] }),
  };
  const after = (await must(A.req("GET", "/api/mobile/devices", { token }), "phones")).devices.length;
  check(Object.values(tries).every((r) => [400, 401].includes(r.status) && !r.json?.token) && after === before, G, "PHN-01 nothing but a right username and password lets a phone in", Object.entries(tries).map(([k, r]) => `${k} -> ${r.status}`).join("; "));
  check((await A.req("POST", "/api/mobile/pair/create-qr", { token, body: { role: "admin" } })).status === 404, G, "PHN-02 there is no code any more that signs a phone in");

  // Every page answers a phone exactly as it answers the PC of the same user
  const people = {
    phone_boss: null,
    phone_till: ["sales", "customers", "can_create_proforma"],
    phone_day: ["sales", "dashboard"],
    phone_reports: ["reports", "dashboard"],
    phone_store: ["inventory", "requisitions"],
    phone_books: ["finance_view", "customers_view", "purchases_view", "suppliers_view", "salaries_view", "can_view_costs"],
  };
  const volatile = /uptime|serverTime|lastSeen|generatedAt|exportedAt|timestamp|^device(Id|Name)$|^tokenId$/i, plain = (v) => JSON.stringify(v, (k, x) => (volatile.test(k) ? undefined : x));
  const agg = new Agg(G), phones = {};
  for (const [name, permissions] of Object.entries(people)) {
    const pc = permissions ? await createUser(A, token, name, permissions) : { token };
    const phone = permissions ? await phoneSignIn(A, name) : await phoneSignIn(A, "admin", "boss", ADMIN_PASSWORD);
    phones[name] = { pc, phone };
    for (const r of routes) {
      const key = routeKey(r);
      if (!r.auth || r.method !== "GET" || STREAM_ROUTES.has(key) || SLOW_READ_ROUTES.has(key) || /generate-barcode|unpack-info|\/backup|mobile\/devices/.test(key)) continue;
      const url = `/api${materialize(r.path, () => "1")}`, [a, b] = await Promise.all([A.req("GET", url, { token: pc.token }), A.req("GET", url, { token: phone.token })]);
      agg.add("PHN-03 a phone gets the same answer as the PC of the same user, on every page", a.status === b.status && plain(a.json) === plain(b.json), `${name} ${key}: PC ${brief(a)} / phone ${brief(b)}`);
    }
  }
  agg.flush();

  // What the phone's home page is built from
  await must(A.req("POST", "/api/invoices", { token, body: { customerId: FIX.customerId, paidLyd: 0, items: [{ productId: FIX.productId, quantity: 1, unitPriceLyd: 10 }] } }), "sale on credit");
  const see = async (name) => (await must(A.req("GET", "/api/mobile/overview", { token: phones[name].phone.token }), `overview ${name}`));
  const report = (name, period) => A.req("GET", `/api/mobile/report?period=${period}`, { token: phones[name].phone.token });
  const [boss, till, day, store, books] = await Promise.all(["phone_boss", "phone_till", "phone_day", "phone_store", "phone_books"].map(see));
  check(boss.isOwner && boss.username === "admin" && boss.today && boss.vaults.length >= 5 && boss.recentEvents.length > 0, G, "PHN-04 the owner's phone has the day, the safes and the events", brief({ status: 200, json: { ...boss, recentEvents: boss.recentEvents.length } }));
  check(!till.isOwner && till.username === "phone_till" && till.today === undefined && !till.vaults.length && !till.lowStockItems.length && !till.recentEvents.length && till.usdExchangeRate > 0, G, "PHN-05 a cashier's phone gets no sales total, safe, stock warning or event, but it has the dollar", JSON.stringify(till).slice(0, 300));
  check(day.today?.invoiceCount >= 0 && !day.vaults.length && day.recentEvents.every((e) => !/salary|expense|vault|purchase|supplier|user/i.test(e.entityType)), G, "PHN-06 «ملخص اليوم» shows the day without salaries, safes and purchases", day.recentEvents.map((e) => e.entityType).join(","));
  check(store.lowStockItems.length > 0 && store.today === undefined && books.vaults.length >= 5 && books.today, G, "PHN-07 the store keeper sees what runs low, the accountant the safes");
  const r = { tillToday: await report("phone_till", "today"), dayToday: await report("phone_day", "today"), dayMonth: await report("phone_day", "month"), repMonth: await report("phone_reports", "month"), bookMonth: await report("phone_books", "month"), bossMonth: await report("phone_boss", "month") };
  check(r.tillToday.status === 403 && r.dayToday.status === 200 && r.dayMonth.status === 403 && r.repMonth.status === 200 && r.bookMonth.status === 200, G, "PHN-08 reports: nothing for the cashier, today for «ملخص اليوم», every period for reports and finance", Object.entries(r).map(([k, x]) => `${k} ${x.status}`).join("; "));
  check(r.dayToday.json.topDebtors.length === 0 && r.repMonth.json.topDebtors.length > 0, G, "PHN-09 the names of debtors need the customers, finance or reports page");
  check(r.repMonth.json.grossProfitLyd === undefined && r.repMonth.json.netAfterExpensesLyd === undefined && Number.isFinite(r.bookMonth.json.grossProfitLyd) && r.bookMonth.json.grossProfitLyd === r.bossMonth.json.grossProfitLyd, G, "PHN-10 profit follows «يرى التكلفة والأرباح», not only the owner");

  // The live stream: everyone's prices stay fresh, and nobody reads what is not theirs
  const tillStream = openPhoneStream(A, phones.phone_till.phone.token), bossStream = openPhoneStream(A, phones.phone_boss.phone.token), dayStream = openPhoneStream(A, phones.phone_day.phone.token);
  await until(() => bossStream.events.length > 0);
  await sleep(300);
  const seen = tillStream.events.length, mark = "سلفة سرية 4711";
  await must(A.req("POST", "/api/salaries/advances", { token, body: { employeeId: FIX.employeeId, type: "advance", amountLyd: 1, payrollMonth: "2027-01", vaultId: 1, notes: mark } }), "advance");
  await must(A.req("POST", "/api/settings/exchange-rate", { token, body: { rate: 7.01 } }), "rate");
  await must(A.req("POST", "/api/settings/exchange-rate", { token, body: { rate: 7 } }), "rate back");
  const gotRate = await until(() => tillStream.events.filter((e) => e.newUsdRate).length >= 2 && dayStream.events.filter((e) => e.newUsdRate).length >= 2 && bossStream.events.some((e) => /salary/.test(e.entityType ?? "")));
  const quiet = tillStream.events.slice(seen);
  check(gotRate && seen === 0 && quiet.every((e) => e.quiet && !e.description && !e.actor && e.amountLyd === undefined) && !dayStream.events.some((e) => /salary/.test(JSON.stringify(e))), G, "PHN-11 a cashier's stream carries the new dollar and «something changed», never a salary or a name", JSON.stringify(quiet).slice(0, 400));

  // The account changes on the PC while the phone is in use
  const id = phones.phone_till.pc.id, edit = (body) => must(A.req("PUT", `/api/users/${id}`, { token, body: { username: "phone_till", role: "sales", ...body } }), "edit user");
  const told = tillStream.events.length;
  await edit({ permissions: ["sales", "customers", "dashboard"] });
  const toldNow = await until(() => tillStream.events.length > told);
  check(toldNow && (await see("phone_till")).today !== undefined, G, "PHN-12 a permission given on the PC reaches the phone at once, without signing in again");
  await edit({ permissions: ["customers"] });
  const sale = await A.req("POST", "/api/invoices", { token: phones.phone_till.phone.token, body: { customerId: FIX.customerId, items: [{ productId: FIX.productId, quantity: 1, unitPriceLyd: 10 }] } });
  check(sale.status === 403, G, "PHN-13 a permission taken away on the PC is gone on the phone", brief(sale));

  const second = await phoneSignIn(A, "phone_till", "second phone"), other = phones.phone_store.phone.token;
  const ask = (t) => A.req("GET", "/api/mobile/overview", { token: t });
  await must(A.req("POST", "/api/mobile/sign-out", { token: second.token }), "sign out");
  check((await ask(second.token)).status === 401 && (await ask(phones.phone_till.phone.token)).status === 200, G, "PHN-14 signing out on one phone leaves the person's other phone alone");
  await edit({ permissions: ["sales"], password: "Another#Pass2027" });
  const outAt = await Promise.race([tillStream.closed, sleep(4000).then(() => "still open")]);
  const out = await ask(phones.phone_till.phone.token), oldPass = await signIn({ username: "phone_till", password: USER_PASSWORD }), newPass = await signIn({ username: "phone_till", password: "Another#Pass2027" });
  check(outAt === true && out.status === 401 && out.json?.code === "SIGN_IN_AGAIN" && oldPass.status === 401 && newPass.status === 200 && (await ask(other)).status === 200, G, "PHN-15 a new password signs the person's phones out at once, and nobody else's", `stream ${outAt}; phone ${brief(out)}; old password ${oldPass.status}; new ${newPass.status}`);
  const list = (await must(A.req("GET", "/api/mobile/devices", { token }), "phones")).devices.filter((d) => d.username === "phone_till");
  check(list.filter((d) => d.signedIn).length === 1 && list.length === 3 && !JSON.stringify(list).match(/passwordMark|tokenId|permissionsJson/), G, "PHN-16 the settings list who is signed in on which phone, without keys", JSON.stringify(list).slice(0, 300));

  // A phone connected by QR code before this version has no mark

  await A.sql.query("UPDATE mobile_devices SET password_mark = '' WHERE device_name = 'boss'");
  const old = await ask(phones.phone_boss.phone.token);
  check(old.status === 401 && old.json?.code === "SIGN_IN_AGAIN", G, "PHN-17 a phone that was connected by the old QR code must sign in once", brief(old));
  await must(A.req("DELETE", `/api/users/${id}`, { token }), "delete user");
  check((await ask(newPass.json.token)).status === 401, G, "PHN-18 deleting the user signs the phone out");
  bossStream.stop(); dayStream.stop(); tillStream.stop();
}

// ───────────────────────────── A3c: the phone's item list ─────────────────────────────
async function phoneItemList(A, FIX) {
  const G = "phone-items";
  const category = "أصناف الهاتف";
  const made = [];
  for (let i = 1; i <= 9; i++) {
    made.push(await createProduct(A, FIX.adminToken, {
      name: `صنف هاتف ${i}`, category, unit: "قطعة", costLyd: 1, sellPriceLyd: 2, stock: i === 1 ? 0 : 5,
    }));
  }
  await must(A.req("POST", `/api/products/${made[8].id}/packagings`, {
    token: FIX.adminToken, body: { packageName: "كرتونة", barcode: "2990000000024", containedUnits: 4, salePriceLyd: 7 },
  }), "carton of a phone item");
  const list = (query) => must(A.req("GET", `/api/mobile/catalog-lookup?${new URLSearchParams(query)}`, { token: FIX.deviceToken }), "phone item list");

  const all = (await must(A.req("GET", "/api/products", { token: FIX.adminToken }), "all products")).map((p) => p.id);
  const seen = [];
  let page;
  let first;
  for (let offset = 0; offset <= all.length; offset += 4) {
    page = await list({ q: "", limit: 4, offset });
    first ??= page;
    seen.push(...page.products);
    if (!page.hasMore) break;
  }
  check(seen.length === all.length && new Set(seen.map((p) => p.id)).size === all.length, G,
    "scrolling through the list shows every item of the shop once", `${seen.length} shown, ${all.length} in the shop`);
  const firstEmpty = seen.findIndex((p) => p.stock <= 0);
  check(firstEmpty > 0 && seen.slice(firstEmpty).every((p) => p.stock <= 0), G, "what is out of stock comes last", seen.map((p) => p.stock).join(","));
  check(first.categories.includes(category) && page.categories.length === 0, G, "the categories come with the first page only", JSON.stringify(first.categories));

  const inCategory = await list({ q: "", category, limit: 40 });
  check(inCategory.products.length === 9 && inCategory.products.every((p) => p.category === category) && inCategory.hasMore === false, G,
    "a category shows its own items", `${inCategory.products.length} items`);
  check(inCategory.products.find((p) => p.id === made[8].id)?.packagings[0]?.containedUnits === 4, G, "an item brings its cartons", "no carton in the list");
  const search = await list({ q: "صنف هاتف", limit: 5 });
  check(search.products.length === 5 && search.hasMore === true, G, "a search has pages too", `${search.products.length} items, more: ${search.hasMore}`);

  // Phones that were not updated send no limit
  const old = await list({ q: "" });
  check(old.products.length === Math.min(30, all.length) && old.products[0].id === Math.max(...all), G, "an older phone still gets the newest 30 items", `${old.products.length} items`);
  for (const limit of ["0", "-3", "abc", "99999999", "1e400"]) {
    const res = await A.req("GET", `/api/mobile/catalog-lookup?limit=${limit}&offset=${limit}`, { token: FIX.deviceToken });
    check(res.status === 200 && Array.isArray(res.json?.products), G, `a strange page size (${limit}) is answered`, brief(res));
  }

  // The switch in the company settings
  await must(A.req("PUT", "/api/settings", { token: FIX.adminToken, body: { barcode_direct_cpcl: 1 } }), "switch direct CPCL on");
  const kept = await must(A.req("PUT", "/api/settings", { token: FIX.adminToken, body: { company_phone: "0910000000" } }), "save another setting");
  const settings = await must(A.req("GET", "/api/settings", { token: FIX.adminToken }), "settings");
  check(Number(settings.barcode_direct_cpcl) === 1, "settings", "direct CPCL printing stays on when another setting is saved", `${settings.barcode_direct_cpcl} / ${brief(kept)}`);
  await must(A.req("PUT", "/api/settings", { token: FIX.adminToken, body: { barcode_direct_cpcl: 0 } }), "switch direct CPCL off");
}

// ───────────────────────────── A4: strict validation probes ─────────────────────────────
async function strictProbes(A, FIX) {
  const t = FIX.adminToken;
  const sale = (over = {}, itemOver = {}) => ({
    customerId: FIX.customerId,
    paidLyd: 0,
    paymentMethod: "CASH",
    items: [{ productId: FIX.productId, quantity: 1, unitPriceLyd: 10, ...itemOver }],
    ...over,
  });
  const probes = [
    ["VAL-01", "sale with negative quantity", "POST", "/api/invoices", { body: sale({}, { quantity: -1 }) }],
    ["VAL-02", "sale with zero quantity", "POST", "/api/invoices", { body: sale({}, { quantity: 0 }) }],
    ["VAL-03", "sale with quantity 'abc'", "POST", "/api/invoices", { body: sale({}, { quantity: "abc" }) }],
    ["VAL-04", "sale with quantity Infinity (1e309)", "POST", "/api/invoices", { raw: rawJson(sale({}, { quantity: INF })) }],
    ["VAL-05", "sale of 0.5 of a piece product (rule 13: fractions only for متر/كيلو جرام)", "POST", "/api/invoices", { body: sale({ paidLyd: 5 }, { quantity: 0.5 }) }],
    ["VAL-06", "sale of a non-existent product", "POST", "/api/invoices", { body: sale({}, { productId: 999999 }) }],
    ["VAL-07", "sale with empty items", "POST", "/api/invoices", { body: { ...sale(), items: [] } }],
    ["VAL-08", "sale to a non-existent customer id (fully paid)", "POST", "/api/invoices", { body: sale({ customerId: 999999, paidLyd: 10 }) }],
    ["VAL-09", "sale with taxLyd 'abc'", "POST", "/api/invoices", { body: sale({ paidLyd: 10, taxLyd: "abc" }) }],
    ["VAL-10", "split payment into a non-existent vault", "POST", "/api/invoices", { body: sale({ payments: [{ paymentMethod: "CASH", amountLyd: 10, vaultId: 999999 }] }) }],
    ["VAL-11", "sale attached to a non-existent POS session", "POST", "/api/invoices", { body: sale({ paidLyd: 10, sessionId: 999999 }) }],
    ["VAL-12", "sale paid into a non-existent vault", "POST", "/api/invoices", { body: sale({ paidLyd: 10, vaultId: 999999 }) }],
    ["VAL-14", "return 0.5 of a piece product (rule 13)", "POST", `/api/invoices/${FIX.invoiceId}/returns`, { body: { items: [{ itemId: FIX.invoiceItemId, returnQty: 0.5 }] } }],
    ["VAL-15", "return a negative quantity", "POST", `/api/invoices/${FIX.invoiceId}/returns`, { body: { items: [{ itemId: FIX.invoiceItemId, returnQty: -1 }] } }],
    ["VAL-16", "customer payment with a negative amount", "POST", `/api/customers/${FIX.customerId}/payments`, { body: { amountLyd: -50, paymentMethod: "CASH" } }],
    ["VAL-17", "customer payment of zero", "POST", `/api/customers/${FIX.customerId}/payments`, { body: { amountLyd: 0, paymentMethod: "CASH" } }],
    ["VAL-18", "customer payment of Infinity", "POST", `/api/customers/${FIX.customerId}/payments`, { raw: rawJson({ amountLyd: INF, paymentMethod: "CASH" }) }],
    ["VAL-19", "customer payment into a non-existent vault", "POST", `/api/customers/${FIX.customerId}/payments`, { body: { amountLyd: 5, paymentMethod: "CASH", vaultId: 999999 } }],
    ["VAL-20", "supplier payment with a negative amount", "POST", `/api/suppliers/${FIX.supplierId}/payments`, { body: { amountLyd: -50, amountUsd: -7, paymentMethod: "Cash" } }],
    ["VAL-21", "supplier payment of zero", "POST", `/api/suppliers/${FIX.supplierId}/payments`, { body: { amountLyd: 0, amountUsd: 0, paymentMethod: "Cash" } }],
    ["VAL-22", "purchase with a negative paidLyd", "POST", "/api/purchases", { body: { supplierId: FIX.supplierId, paidLyd: -100, items: [{ productId: FIX.productId, quantity: 1, unitCost: 6, costCurrency: "LYD" }] } }],
    ["VAL-23", "purchase with paidLyd 'abc'", "POST", "/api/purchases", { body: { supplierId: FIX.supplierId, paidLyd: "abc", items: [{ productId: FIX.productId, quantity: 1, unitCost: 6, costCurrency: "LYD" }] } }],
    ["VAL-24", "purchase from a non-existent supplier id", "POST", "/api/purchases", { body: { supplierId: 999999, paidLyd: 0, items: [{ productId: FIX.productId, quantity: 1, unitCost: 6, costCurrency: "LYD" }] } }],
    ["VAL-25", "purchase with taxLyd 'abc'", "POST", "/api/purchases", { body: { supplierId: FIX.supplierId, paidLyd: 0, taxLyd: "abc", items: [{ productId: FIX.productId, quantity: 1, unitCost: 6, costCurrency: "LYD" }] } }],
    ["VAL-27", "expense with a negative amount", "POST", "/api/finance/expenses", { body: { description: "سالب", amountLyd: -100, category: "عام", vaultId: 1 } }],
    ["VAL-28", "expense with amount 'abc'", "POST", "/api/finance/expenses", { body: { description: "نص", amountLyd: "abc", category: "عام", vaultId: 1 } }],
    ["VAL-29", "expense of Infinity", "POST", "/api/finance/expenses", { raw: rawJson({ description: "لانهائي", amountLyd: INF, category: "عام", vaultId: 1 }) }],
    ["VAL-30", "expense from a non-existent vault", "POST", "/api/finance/expenses", { body: { description: "خزينة وهمية", amountLyd: 5, category: "عام", vaultId: 999999 } }],
    ["VAL-31", "vault transfer of Infinity", "POST", "/api/finance/vaults/transfer", { raw: rawJson({ fromVaultId: 1, toVaultId: 2, amount: INF }) }],
    ["VAL-32", "vault transfer from a non-existent vault (money appears)", "POST", "/api/finance/vaults/transfer", { body: { fromVaultId: 999999, toVaultId: 1, amount: 100 } }],
    ["VAL-33", "vault transfer to a non-existent vault (money disappears)", "POST", "/api/finance/vaults/transfer", { body: { fromVaultId: 1, toVaultId: 999999, amount: 100 } }],
    ["VAL-34", "POS cash move of Infinity", "POST", `/api/register/sessions/${FIX.sessionId}/cash-move`, { raw: rawJson({ type: "IN", amountLyd: INF, reason: "اختبار" }) }],
    ["VAL-35", "POS session close with counted cash Infinity", "POST", `/api/register/sessions/${FIX.sessionId}/close`, { raw: rawJson({ countedCashLyd: INF }) }],
    ["VAL-36", "open a POS session on a non-existent vault", "POST", "/api/register/sessions/open", { token: FIX.cashierToken, body: { openingFloatLyd: 10, vaultId: 999999 } }],
    ["VAL-37", "salary advance of Infinity", "POST", "/api/salaries/advances", { raw: rawJson({ employeeId: FIX.employeeId, type: "advance", amountLyd: INF, payrollMonth: "2027-02", vaultId: 1 }) }],
    ["VAL-38", "salary advance with numeric notes", "POST", "/api/salaries/advances", { body: { employeeId: FIX.employeeId, type: "advance", amountLyd: 10, payrollMonth: "2027-02", vaultId: 1, notes: 12345 } }],
    ["VAL-39", "salary advance with payrollMonth 'garbage'", "POST", "/api/salaries/advances", { body: { employeeId: FIX.employeeId, type: "advance", amountLyd: 10, payrollMonth: "garbage", vaultId: 1 } }],
    ["VAL-40", "pay salary with numeric paymentMonth", "POST", "/api/salaries/pay", { body: { employeeId: FIX.employeeId, paymentMonth: 202703, vaultId: 1 } }],
    ["VAL-41", "pay salary with a negative extra deduction (raises net pay)", "POST", "/api/salaries/pay", { body: { employeeId: FIX.employeeId, paymentMonth: "2027-04", vaultId: 1, customDeduction: -500 } }],
    ["VAL-42", "record salary payment with paymentMonth as an array", "POST", "/api/salaries/payments", { body: { employeeId: FIX.employeeId, amountLyd: 10, paymentMonth: ["2027-05"] } }],
    ["VAL-43", "product with negative opening stock", "POST", "/api/products", { body: { name: "مخزون سالب", unit: "قطعة", costLyd: 1, sellPriceLyd: 2, stock: -5 } }],
    ["VAL-44", "product with a non-existent preferred supplier", "POST", "/api/products", { body: { name: "مورد مفضل وهمي", unit: "قطعة", costLyd: 1, sellPriceLyd: 2, stock: 1, preferredSupplierId: 999999 } }],
    ["VAL-45", "unpack with a numeric child name", "POST", `/api/products/${FIX.boxProductId}/unpack`, { body: { packagesCount: 1, piecesPerPackage: 10, childName: 12345 } }],
    ["VAL-46", "stocktake count 'abc'", "PUT", `/api/stocktaking/${FIX.stocktakeId}/items/${FIX.stocktakeItemId}`, { body: { countedStock: "abc" } }],
    ["VAL-47", "stocktake count negative", "PUT", `/api/stocktaking/${FIX.stocktakeId}/items/${FIX.stocktakeItemId}`, { body: { countedStock: -5 } }],
    ["VAL-48", "stocktake item notes numeric", "PUT", `/api/stocktaking/${FIX.stocktakeId}/items/${FIX.stocktakeItemId}`, { body: { countedStock: 1, notes: 12345 } }],
    ["VAL-49", "settings tax_rate 'abc'", "PUT", "/api/settings", { body: { tax_rate: "abc" } }],
    ["VAL-50", "duplicate category name", "POST", "/api/categories", { body: { name: "فئة مكررة" }, repeat: true }],
    ["VAL-51", "duplicate username", "POST", "/api/users", { body: { username: "sweep_cashier", password: USER_PASSWORD, role: "user", permissions: ["sales"] } }],
    ["VAL-52", "stock transfer of Infinity units", "POST", "/api/warehouses/transfers", { raw: rawJson({ fromWarehouseId: 1, toWarehouseId: FIX.warehouseId, items: [{ productId: FIX.productId, quantity: INF }] }) }],
    ["VAL-53", "scrap of Infinity units", "POST", "/api/scraps", { raw: rawJson({ productId: FIX.productId, quantity: INF, reason: "BREAKAGE" }) }],
    ["VAL-54", "landed cost negative", "POST", `/api/purchases/${FIX.purchaseId}/landed-costs`, { body: { amountLyd: -10 } }],
    ["VAL-55", "requisition item with numeric name", "POST", `/api/requisitions/${FIX.requisitionId}/items`, { body: { name: 12345, quantity: 1 } }],
    ["VAL-56", "employee with numeric name", "POST", "/api/salaries/employees", { body: { name: 12345, monthlySalaryLyd: 1000 } }],
    ["VAL-57", "dollar rate Infinity via PUT /settings", "PUT", "/api/settings", { raw: rawJson({ usd_exchange_rate: INF }), restoreRate: true }],
    ["VAL-58", "dollar rate Infinity via POST /settings/exchange-rate", "POST", "/api/settings/exchange-rate", { raw: rawJson({ rate: INF, syncProducts: false }), restoreRate: true }],
  ];
  for (const [id, name, method, url, opts] of probes) {
    if (opts.repeat) await A.req(method, url, { token: t, body: opts.body });
    const r = await A.req(method, url, { token: opts.token ?? t, body: opts.body, raw: opts.raw });
    const verdict = is4xx(r) ? "rejected" : isCrash(r) ? "CRASH" : "ACCEPTED";
    check(is4xx(r), "validation", `${id} ${name} -> 4xx`, `${verdict}: ${method} ${url} ${opts.raw ?? JSON.stringify(opts.body)} -> ${brief(r)}`);
    if (opts.restoreRate && !is4xx(r)) {
      await A.req("POST", "/api/settings/exchange-rate", { token: t, body: { rate: 7, syncProducts: false } });
    }
  }

  // Inputs the clients legitimately send: accepted, but only the amount due is booked
  const lydVaults = async () => Number((await A.q("SELECT SUM(balance) AS s FROM vaults WHERE currency != 'USD'"))[0].s);
  {
    const v0 = await lydVaults();
    const r = await A.req("POST", "/api/invoices", { token: t, body: sale({ payments: [{ paymentMethod: "CASH", amountLyd: 60 }] }) });
    const v1 = await lydVaults();
    const pays = r.json?.id ? (await A.q("SELECT COALESCE(SUM(amount_lyd), 0) AS s FROM invoice_payments WHERE invoice_id = ?", [r.json.id]))[0].s : null;
    check(is4xx(r) || (r.status === 201 && approx(v1 - v0, 10) && approx(pays, 10)), "validation", "VAL-13 cash tendered above a 10 LYD total (60 in split lines) books 10; the rest is change",
      `POST /api/invoices total 10, payments [CASH 60] -> ${brief(r)}; vaults +${round2(v1 - v0)}, invoice_payments ${pays}`);
  }
  {
    const debtCredit = async () => Number((await A.q(`SELECT COALESCE((SELECT SUM(total_lyd - paid_lyd) FROM purchases WHERE supplier_id = ?), 0) - credit_lyd AS n FROM suppliers WHERE id = ?`, [FIX.supplierId, FIX.supplierId]))[0].n);
    const n0 = await debtCredit();
    const v0 = await lydVaults();
    const r = await A.req("POST", "/api/purchases", { token: t, body: { supplierId: FIX.supplierId, paidLyd: 1000, items: [{ productId: FIX.productId, quantity: 1, unitCost: 6, costCurrency: "LYD" }] } });
    const n1 = await debtCredit();
    const v1 = await lydVaults();
    const row = r.json?.id ? (await A.q("SELECT total_lyd, paid_lyd FROM purchases WHERE id = ?", [r.json.id]))[0] : null;
    check(is4xx(r) || (r.status === 201 && row && Number(row.paid_lyd) <= Number(row.total_lyd) + 0.005 && approx(n1 - n0, 6 - 1000) && approx(v1 - v0, -1000)), "validation",
      "VAL-26 paying 1000 on a 6 LYD purchase books 6 on it and the rest on the supplier's account (older purchases, then credit)",
      `POST /api/purchases total 6 paid 1000 -> ${brief(r)}; purchase paid=${row?.paid_lyd} total=${row?.total_lyd}; supplier (debt - credit) moved ${round2(n1 - n0)} (expected -994); vaults ${round2(v1 - v0)}`);
  }
}

// ───────────────────────────── A5: security probes ─────────────────────────────
async function securityProbes(A, FIX, routes, adminDefaultToken) {
  const t = FIX.adminToken;

  // SEC-01/02: the receipts waiting for the counter printer hold customer names and totals. The phone link
  // (cloudflared) connects from 127.0.0.1, so coming from this PC proves nothing: only the desktop app's key does.
  const job = await A.req("POST", `/api/mobile/print-invoice/${FIX.invoiceId}`, { token: FIX.deviceToken });
  const app = { "X-Desktop-Key": DESKTOP_KEY };
  const queue = (headers, opts) => A.req("GET", "/api/mobile/print-jobs/pending", { headers, ...opts });
  const finish = (headers, opts) => A.req("POST", `/api/mobile/print-jobs/${job.json?.jobId}/complete`, { headers, body: { success: false, error: "tampered" }, ...opts });
  const strangers = [["no key", {}], ["a wrong key", { "X-Desktop-Key": "0".repeat(64) }], ["an owner's token instead of the key", {}, { token: t }], ["the right key, but from the internet", { ...app, "CF-Connecting-IP": "203.0.113.5" }], ["the right key through another host name", { ...app, "CF-Ray": "8a0-MXP" }]];
  const seen = [];
  for (const [who, headers, opts] of strangers) seen.push([who, await queue(headers, opts), await finish(headers, opts)]);
  const letIn = seen.filter(([, a, b]) => a.status !== 401 || b.status !== 401 || a.text.includes("jobs"));
  check(letIn.length === 0, "security", "SEC-01 only the desktop app's own key opens the queue of waiting receipts, also for requests that come from this PC", letIn.map(([who, a, b]) => `${who} -> ${brief(a)} / ${brief(b)}`).join("; "));
  const mine = await queue(app);
  const done = await finish(app);
  check(mine.status === 200 && mine.json?.jobs?.some((j) => j.jobId === job.json?.jobId) && done.status === 200 && (await queue(app)).json?.jobs?.every((j) => j.jobId !== job.json?.jobId), "security", "SEC-02 the desktop app still gets the receipts a phone sends, and nobody else could close them first", `with the key -> ${brief(mine)}; complete -> ${brief(done)}`);

  // SEC-03: secrets readable by every logged-in user
  const secret = "eyJhIjoiUk9CVVNULVRVTk5FTC1UT0tFTi1TRUNSRVQtOTk5In0";
  await must(A.req("PUT", "/api/mobile/network-config", { token: t, body: { mobile_tunnel_token: secret } }), "store tunnel token");
  const asCashier = await A.req("GET", "/api/settings", { token: FIX.cashierToken });
  check(!asCashier.text.includes(secret), "security", "SEC-03 GET /settings does not reveal mobile_tunnel_token to a cashier", `cashier GET /api/settings -> ${asCashier.status}, body contains the Cloudflare tunnel token`);
  const asPhone = await A.req("GET", "/api/settings", { token: FIX.deviceToken });
  check(!asPhone.text.includes(secret), "security", "SEC-03b GET /settings does not reveal mobile_tunnel_token to a paired salesman phone", `salesman phone GET /api/settings -> ${asPhone.status}, body contains the tunnel token`);
  await A.req("PUT", "/api/mobile/network-config", { token: t, body: { mobile_tunnel_token: "" } });

  // SEC-04: cash routes of the POS drawer have no permission check
  const active = await A.req("GET", "/api/register/active-session", { token: FIX.cashierToken });
  let drawerId = active.json?.session && Number(active.json.session.cashierUserId) === FIX.cashierUserId ? Number(active.json.session.id) : null;
  if (!drawerId) drawerId = Number((await must(A.req("POST", "/api/register/sessions/open", { token: FIX.cashierToken, body: { openingFloatLyd: 50 } }), "cashier opens a shift")).session.id);
  const drawerVault = async () => Number((await A.q("SELECT balance FROM vaults WHERE id = (SELECT vault_id FROM pos_sessions WHERE id = ?)", [drawerId]))[0]?.balance);
  const v2Before = await drawerVault();
  const move = await A.req("POST", `/api/register/sessions/${drawerId}/cash-move`, { token: FIX.invUserToken, body: { type: "OUT", amountLyd: 7, reason: "سحب من أمين المخزن" } });
  const v2After = await drawerVault();
  check(move.status === 403, "security", "SEC-04 a storekeeper (inventory only) cannot take cash out of the cashier's POS drawer", `inventory-only user POST /register/sessions/${drawerId}/cash-move {type:"OUT", amountLyd:7} -> ${brief(move)}; drawer vault ${v2Before} -> ${v2After}`);
  const openAsPhone = await A.req("POST", "/api/register/sessions/open", { token: FIX.invUserToken, body: { openingFloatLyd: 0 } });
  check(openAsPhone.status === 403, "security", "SEC-04b a storekeeper (inventory only) cannot open a POS shift", `-> ${brief(openAsPhone)}`);
  if (openAsPhone.status === 201) {
    const closeIt = await A.req("POST", `/api/register/sessions/${openAsPhone.json.session.id}/close`, { token: FIX.invUserToken, body: { countedCashLyd: 0 } });
    check(closeIt.status === 403, "security", "SEC-04c a storekeeper (inventory only) cannot close a POS shift", `-> ${brief(closeIt)}`);
  }

  // SEC-05: a token issued for admin123 keeps working once the password is changed
  const stale = await A.req("GET", "/api/finance/vaults", { token: adminDefaultToken });
  check(stale.status === 401, "security", "SEC-05 the token issued with the default password admin123 dies when the password is changed", `token obtained with admin123 before the forced change, used after it: GET /api/finance/vaults -> ${brief(stale)}`);
  await must(A.req("POST", "/api/users", { token: t, body: { username: "legacy_default", password: "admin123", role: "user", permissions: ["sales"] } }), "create default-password user");
  const legacyLogin = await A.req("POST", "/api/auth/login", { body: { username: "legacy_default", password: "admin123" } });
  const legacyPhone = await A.req("POST", "/api/mobile/pair/redeem", { body: { username: "legacy_default", password: "admin123", deviceName: "attacker-phone" } });
  check(legacyPhone.status === 401 || legacyPhone.status === 403, "security", "SEC-06 a phone cannot be paired with a default password that must still be changed", `POST /mobile/pair/redeem {username, password:"admin123"} -> ${brief(legacyPhone)} (365-day device token issued before the forced change)`);
  if (legacyLogin.status === 200) {
    await A.req("POST", "/api/auth/change-password", { token: legacyLogin.json.token, body: { currentPassword: "admin123", newPassword: USER_PASSWORD } });
    if (legacyPhone.status === 200) {
      const after = await A.req("GET", "/api/invoices", { token: legacyPhone.json.token });
      check(after.status === 401, "security", "SEC-06b the phone token paired with admin123 stops working after the password change", `GET /api/invoices with that phone token -> ${after.status}`);
    }
  }

  // SEC-08/09 (advisory): hardware and finance reads have no permission guard
  const rawPrint = await A.req("POST", "/api/hardware/print-raw", { token: FIX.deviceToken, body: {} });
  rec(rawPrint.status === 403 ? "pass" : "warn", "security", "SEC-08 a salesman phone may send raw ESC/POS bytes (incl. cash-drawer kick) to the counter printer", `POST /hardware/print-raw with a salesman phone token passes the guard (-> ${rawPrint.status}; empty body stopped before printing)`);
  const finRead = [];
  for (const p of ["/api/finance/transactions", "/api/finance/expenses", "/api/purchases", "/api/suppliers", `/api/finance/partner-ledger?type=supplier&id=${FIX.supplierId}`]) {
    const r = await A.req("GET", p, { token: FIX.cashierToken });
    if (r.status === 200) finRead.push(p);
  }
  rec(finRead.length === 0 ? "pass" : "warn", "security", "SEC-09 a cashier with only 'sales' can read finance data", `200 for: ${finRead.join(", ")}`);
  const backupAsSettings = await createUser(A, t, "sweep_settings_mgr", ["settings"]);
  const exp = await A.req("GET", "/api/backup", { token: backupAsSettings.token });
  const leaksHashes = exp.status === 200 && Array.isArray(exp.json?.data?.users) && exp.json.data.users.some((u) => String(u.password_hash || "").startsWith("$2"));
  rec(leaksHashes ? "warn" : "pass", "security", "SEC-10 a non-admin with 'settings' can download every user's bcrypt password hash via GET /backup", `GET /api/backup as settings-only user -> ${exp.status}`);
}

// ───────────────────────────── A6: malformed sweep ─────────────────────────────
async function malformedSweep(A, FIX, routes) {
  const t = FIX.adminToken;
  const numericKeys = ["id", "productId", "customerId", "supplierId", "employeeId", "warehouseId", "fromWarehouseId", "toWarehouseId", "fromVaultId", "toVaultId", "vaultId", "sessionId", "itemId", "quantity", "qty", "returnQty", "amount", "amountLyd", "amountUsd", "paidLyd", "paidUsd", "unitPriceLyd", "unitCost", "price", "stock", "minStock", "balance", "rate", "usd_exchange_rate", "countedCashLyd", "countedStock", "openingFloatLyd", "packagesCount", "piecesPerPackage", "discountPct", "invoiceDiscountLyd", "taxLyd", "exchangeRate", "monthlySalaryLyd", "customBonus", "customDeduction", "containedUnits", "salePriceLyd", "creditLimitLyd", "maxDiscountPct", "budgetLyd", "logo_width", "print_copies", "tax_rate"];
  const textKeys = ["name", "title", "description", "notes", "reason", "type", "category", "username", "password", "role", "month", "paymentMonth", "payrollMonth", "date", "childName", "childUnit", "packageName", "barcode", "paymentMethod", "currency", "costType", "allocationMethod", "status", "code", "secret", "deviceName", "unit", "position", "phone", "address", "contact", "label", "period"];
  const listKeys = ["items", "payments", "rules", "tiers", "permissions"];
  const fill = (numVal, textVal, listVal) => Object.fromEntries([...numericKeys.map((k) => [k, numVal]), ...textKeys.map((k) => [k, textVal]), ...listKeys.map((k) => [k, listVal])]);
  const VARIANTS = [
    { name: "{}", body: {} },
    { name: "[] body", body: [] },
    { name: "invalid JSON", raw: '{"broken": ' },
    { name: "strings for numbers, numbers for text", body: fill("abc", 12345, "abc") },
    { name: "all null", body: fill(null, null, null) },
    { name: "negative numbers", body: fill(-5, "x", []) },
    { name: "zeros", body: fill(0, "", []) },
    { name: "huge numbers 1e300", body: fill(1e300, "x", []) },
    { name: "Infinity numbers (1e309)", raw: rawJson(fill(INF, "x", [])) },
    { name: "objects everywhere", body: fill({ a: 1 }, { a: 1 }, { a: 1 }) },
    { name: "lists of null", body: { items: [null], payments: [null], rules: [null], tiers: [null] } },
    { name: "lists of {}", body: { items: [{}], payments: [{}], rules: [{}], tiers: [{}] } },
    { name: "lists of bad lines", body: { items: [{ productId: "abc", quantity: -1, itemId: "x", returnQty: "y", purchaseItemId: -3, qty: 1e309 }], payments: [{ amountLyd: -5, vaultId: "x" }] } },
  ];
  const QUERY_FUZZ = [
    "?month=abc&date=abc&from=abc&to=abc&startDate=abc&endDate=abc&period=abc&type=abc&status=abc&customerId=abc&employeeId=abc&id=abc&limit=-1&q=%27%22&search=%27",
    "?month=2026-01&month=2026-02&date=a&date=b&from=a&from=b&to=a&to=b&startDate=a&startDate=b&endDate=a&endDate=b&period=a&period=b&type=a&type=b&status=a&status=b&customerId=1&customerId=2&employeeId=1&employeeId=2&id=1&id=2&q=a&q=b&search=a&search=b",
    "?from=9999-99-99&to=0000-00-00&startDate=2026-13-45&endDate=2026-00-00&month=2026-13&date=2026-02-30&limit=1e309",
  ];
  const fixtureIds = (routePath) => {
    const table = [
      [/^\/customers\/:id\/payments\/:paymentId/, { id: FIX.customerId, paymentId: FIX.customerPaymentId }],
      [/^\/customers\//, { id: FIX.customerId }],
      [/^\/suppliers\/:id\/payments\/:paymentId/, { id: FIX.supplierId, paymentId: FIX.supplierPaymentId }],
      [/^\/suppliers\//, { id: FIX.supplierId }],
      [/^\/invoices\/:id\/convert/, { id: FIX.quoteId }],
      [/^\/invoices\//, { id: FIX.invoiceId }],
      [/^\/purchases\/:purchaseId/, { purchaseId: FIX.purchaseId }],
      [/^\/purchases\//, { id: FIX.purchaseId }],
      [/^\/products\/:productId/, { productId: FIX.productId }],
      [/^\/products\/:id\/unpack/, { id: FIX.boxProductId }],
      [/^\/products\//, { id: FIX.productId }],
      [/^\/packagings\/by-barcode/, { barcode: FIX.packagingBarcode }],
      [/^\/packagings\//, { id: FIX.packagingId }],
      [/^\/stocktaking\/:id\/items\/:itemId/, { id: FIX.stocktakeId, itemId: FIX.stocktakeItemId }],
      [/^\/stocktaking\//, { id: FIX.stocktakeId }],
      [/^\/warehouses\//, { id: FIX.warehouseId }],
      [/^\/register\/sessions\//, { id: FIX.sessionId }],
      [/^\/salaries\/employees\//, { id: FIX.employeeId }],
      [/^\/salaries\/statement\//, { employeeId: FIX.employeeId }],
      [/^\/salaries\/advances\//, { id: FIX.advanceId }],
      [/^\/requisitions\/items\//, { id: FIX.requisitionItemId }],
      [/^\/requisitions\//, { id: FIX.requisitionId }],
      [/^\/finance\/expenses\//, { id: FIX.expenseId }],
      [/^\/finance\/customer-invoices\//, { customerId: FIX.customerId }],
      [/^\/mobile\/print-invoice\//, { id: FIX.invoiceId }],
      [/^\/users\//, { id: FIX.cashierUserId }],
    ];
    for (const [re, ids] of table) if (re.test(routePath)) return ids;
    return {};
  };

  const sweepAgg = new Agg("sweep:no-5xx-no-hang");
  const crashes = [];
  let crashedServer = false;
  const ordered = [...routes].sort((a, b) => {
    // Rate/settings mutations last so a corrupted rate cannot be blamed on other routes
    const late = (r) => (/^\/settings/.test(r.path) ? 2 : /^\/backup/.test(r.path) ? 1 : 0);
    return late(a) - late(b) || (a.method === "GET" ? 0 : 1) - (b.method === "GET" ? 0 : 1);
  });
  let sent = 0;
  for (const r of ordered) {
    const key = routeKey(r);
    if (NEVER_EXECUTE.has(key)) continue;
    if (!A.alive()) {
      crashedServer = true;
      break;
    }
    const methods = methodsFor(r);
    const hasParams = /:/.test(r.path);
    const stream = STREAM_ROUTES.has(key);
    const tokenFor = () => (r.auth ? t : undefined);
    const record = (desc, res) => {
      sent++;
      const ok = !isCrash(res);
      sweepAgg.add(`${key}`, ok, `${desc} -> ${brief(res)}`);
      if (!ok) crashes.push({ route: key, file: `${r.file}:${r.line}`, request: desc, response: brief(res) });
    };

    if (SCALE_ROUTES.has(key)) {
      // The port name must reach the server on every request (query string for GET): with no port
      // name the server picks the machine's first real COM port and writes to it.
      for (const m of methods) {
        for (const port of ["COM1; calc.exe", "../../etc/passwd", "COM99999"]) {
          const url = `/api${r.path}?portName=${encodeURIComponent(port)}`;
          const res = await A.req(m, url, { token: tokenFor(), body: m === "GET" ? undefined : { portName: port } });
          record(`${m} ${url}`, res);
        }
      }
      continue;
    }
    if (SLOW_READ_ROUTES.has(key)) {
      const res = await A.req("GET", `/api${r.path}`, { token: tokenFor(), timeoutMs: 30000 });
      record(`GET ${r.path}`, res);
      continue;
    }

    for (const m of methods) {
      // 1. Path parameters that do not exist or are not numbers
      if (hasParams) {
        for (const bad of ["999999", "abc", "-1", "0", "99abc", "%27%20OR%201%3D1"]) {
          const url = `/api${r.path.replace(/:([A-Za-z_]+)/g, bad)}`;
          const res = await A.req(m, url, { token: tokenFor(), body: m === "GET" ? undefined : {}, stream });
          record(`${m} ${url} {}`, res);
        }
      }
      // 2. Query-string fuzz on reads
      if (m === "GET") {
        const ids = fixtureIds(r.path);
        const base = `/api${materialize(r.path, (n) => ids[n] ?? 1)}`;
        for (const qs of QUERY_FUZZ) {
          const res = await A.req("GET", `${base}${qs}`, { token: tokenFor(), stream });
          record(`GET ${base}${truncate(qs, 80)}`, res);
        }
        continue;
      }
      // 3. Malformed bodies (valid fixture ids; destructive routes only ever get invalid ids)
      const destructive = m === "DELETE" || /\/revoke$/.test(r.path);
      if (destructive) continue;
      const ids = fixtureIds(r.path);
      const url = `/api${materialize(r.path, (n) => ids[n] ?? 999999)}`;
      for (const v of VARIANTS) {
        // Never send a well-formed username/password pair: 8 failures lock every 127.0.0.1 client out
        if (key === "POST /auth/login" && (v.raw || (v.body && typeof v.body.username === "string" && typeof v.body.password === "string"))) continue;
        const res = await A.req(m, url, { token: tokenFor(), body: v.body, raw: v.raw, stream });
        record(`${m} ${url} body=${v.name}`, res);
      }
    }
  }
  sweepAgg.flush();
  check(!crashedServer && A.alive(), "sweep", "API server survived the malformed-input sweep", crashedServer ? `server process exited during the sweep\n${A.logTail(30)}` : "");
  console.log(`  Sweep sent ${sent} malformed requests; ${crashes.length} returned 5xx/hung.`);
  partSweep.crashes = crashes;
}

// ───────────────────────────── A8: destructive probes ─────────────────────────────
async function destructiveProbes(A, FIX) {
  const t = FIX.adminToken;
  const count = async () => Number((await A.q("SELECT (SELECT COUNT(*) FROM products) + (SELECT COUNT(*) FROM invoices) + (SELECT COUNT(*) FROM customers) AS n"))[0].n);
  const before = await count();
  const imp = await A.req("POST", "/api/backup/import", { token: t, body: { version: "1.0", note: "not a backup" } });
  const after = await count();
  check(is4xx(imp) && after === before, "security", "SEC-07 importing a JSON file that contains no backup data is rejected and wipes nothing", `POST /api/backup/import {"version":"1.0","note":"not a backup"} -> ${brief(imp)}; products+invoices+customers ${before} -> ${after}`);
  // A backup of a year is about 25 MB: the size must not be the reason for a refusal, and only an owner gets to send one
  const big = { version: "1.1", data: {}, counts: {}, filler: "x".repeat(26e6) };
  const large = await A.req("POST", "/api/backup/import", { token: t, body: big }), stranger = await A.req("POST", "/api/backup/import", { body: big }).catch(() => ({ status: 401 })), other = await A.req("POST", "/api/customers", { token: t, body: big }).catch(() => ({ status: 413 }));
  check(large.status === 400 && large.json?.code === "INVALID_BACKUP" && stranger.status === 401 && other.status === 413, "security", "SEC-07b a large backup file is read, for an owner only, and other requests keep their limit", `owner ${brief(large)}; no login ${stranger.status}; another request ${other.status}`);

  // SEC-11: the phone link brings the whole internet in from 127.0.0.1. Wrong passwords from there must not
  // lock the shop's PC out, and guessing must stay hopeless.
  const PC = {};
  const visitor = (ip) => ({ "CF-Connecting-IP": ip, "CF-Ray": "8a0-MXP" });
  const login = (headers, password = "wrong-password", username = "admin") => A.req("POST", "/api/auth/login", { headers, body: { username, password } });
  const pair = (headers, body) => A.req("POST", "/api/mobile/pair/redeem", { headers, body: { deviceName: "phone", ...body } });
  const codes = async (n, fn) => { const out = []; for (let i = 0; i < n; i++) out.push((await fn(i)).status); return out; };

  const guesses = await codes(9, () => login(visitor("203.0.113.10")));
  const pc = await login(PC, ADMIN_PASSWORD);
  const neighbour = await login(visitor("203.0.113.11"), ADMIN_PASSWORD);
  check(guesses.slice(0, 8).every((s) => s === 401) && guesses[8] === 429 && pc.status === 200 && neighbour.status === 200, "security", "SEC-11 wrong passwords from the internet stop that visitor only: the shop's PC and other visitors still sign in", `visitor: ${guesses.join(",")}; PC -> ${pc.status}; another visitor -> ${neighbour.status}`);

  const v6 = await codes(9, (i) => login(visitor(`2001:db8:0:7::${i + 1}`)));
  const v6Other = await login(visitor("2001:db8:0:8::1"), ADMIN_PASSWORD);
  check(v6[8] === 429 && v6Other.status === 200, "security", "SEC-11b changing the address inside one IPv6 network does not give more guesses", `${v6.join(",")}; another network -> ${v6Other.status}`);

  const burst = await Promise.all(Array.from({ length: 30 }, () => login(visitor("203.0.113.12"))));
  const tried = burst.filter((r) => r.status === 401).length;
  check(tried <= 8, "security", "SEC-11c thirty guesses at the same moment are not thirty guesses", `${tried} of 30 were checked`);

  // Someone with many addresses: a limit for the whole internet together
  const many = await codes(40, (i) => login(visitor(`198.51.100.${i + 1}`), "wrong-password", `user${i}`));
  const remote = await login(visitor("192.0.2.1"), ADMIN_PASSWORD);
  const remotePair = await pair(visitor("192.0.2.2"), { username: "admin", password: ADMIN_PASSWORD });
  const noMark = await login({ "CF-Ray": "8a0-MXP" }, ADMIN_PASSWORD);
  const pcAgain = await login(PC, ADMIN_PASSWORD);
  const phone = await A.req("GET", "/api/mobile/overview", { token: FIX.deviceToken, headers: visitor("192.0.2.3") });
  const atShop = await pair(PC, { username: "admin", password: ADMIN_PASSWORD });
  check(many.includes(429) && remote.status === 429 && remotePair.status === 429 && noMark.status === 429, "security", "SEC-11d guessing from many addresses closes password sign-in from the internet for a while", `${many.filter((s) => s === 401).length} guesses were checked; then right password -> ${remote.status}, phone by password -> ${remotePair.status}, unknown address -> ${noMark.status}`);
  check(pcAgain.status === 200 && phone.status === 200 && atShop.status === 200, "security", "SEC-11e meanwhile the shop's PC signs in, a connected phone keeps working, and a phone in the shop can still sign in", `PC -> ${pcAgain.status}; phone -> ${phone.status}; in the shop -> ${atShop.status}`);

  // The PC itself is still protected against someone standing at it
  const atPc = await codes(9, () => login(PC));
  check(atPc.slice(0, 8).every((s) => s === 401) && atPc[8] === 429, "security", "SEC-11f eight wrong passwords at the PC itself still lock it for five minutes", atPc.join(","));
}

// ═════════════════════════════ PART B — LEDGER SERVER ═════════════════════════════
async function partLedger() {
  console.log("\n━━ Part B: money scenarios, seeded operation sequence, concurrency ━━");
  const B = await new ApiServer("ledger").start();
  try {
    const admin = await bootstrapAdmin(B);
    const token = await admin.changePassword();
    const ctx = await ledgerSetup(B, token);
    console.log("  B1: targeted money scenarios...");
    await scenarios(B, ctx);
    console.log(`  B2: seeded random sequence (seed=${SEED}, ops=${OPS})...`);
    await randomSequence(B, ctx);
    console.log("  B3: invariants after the sequence...");
    await runInvariants(B, token, "after-sequence", { full: true });
    console.log("  B4: concurrency bursts...");
    await concurrency(B, ctx);
    console.log("  B5: final invariants...");
    await runInvariants(B, token, "final", { full: true });
  } finally {
    const unhandled = (B.logTail(100000).match(/Unhandled request error/g) ?? []).length;
    if (unhandled > 0) rec("warn", "ledger", `server log has ${unhandled} "Unhandled request error" entries`, B.logTail(20));
    await B.stop();
  }
}

async function ledgerSetup(B, token) {
  const ctx = { B, token, rng: mulberry32(SEED) };
  ctx.walkinId = await generalCustomerId(B, token);
  ctx.cashier = await createUser(B, token, "ledger_cashier", ["sales"]);
  const w2 = await must(B.req("POST", "/api/warehouses", { token, body: { name: "مخزن الميناء", address: "-", phone: "0915550000" } }), "create warehouse");
  ctx.wh2 = Number(w2.id);
  ctx.warehouses = [1, ctx.wh2];
  const catalog = [
    { name: "مفتاح ربط 10 ملم", unit: "قطعة", costLyd: 6, sellPriceLyd: 10, minSellPriceLyd: 8, stock: 400 },
    { name: "شريط عازل", unit: "قطعة", costLyd: 1.2, sellPriceLyd: 2.5, stock: 600 },
    { name: "مثقاب كهربائي", unit: "قطعة", costUsd: 30, costLyd: 210, costCurrency: "USD", sellPriceUsd: 45, sellPriceLyd: 315, minSellPriceUsd: 40, minSellPriceLyd: 280, stock: 80 },
    { name: "مصباح LED", unit: "قطعة", costUsd: 1, costLyd: 7, costCurrency: "USD", sellPriceUsd: 1.6, sellPriceLyd: 11.2, stock: 600 },
    { name: "براغي خشب", unit: "قطعة", costLyd: 0.1, sellPriceLyd: 0.25, stock: 3000 },
    { name: "كابل نحاس 4 ملم", unit: "متر", costLyd: 2.2, sellPriceLyd: 3.5, stock: 1500 },
    { name: "مسامير حديد", unit: "كيلو جرام", costLyd: 4, sellPriceLyd: 6.75, stock: 400 },
    { name: "علبة براغي جملة", unit: "علبة", costLyd: 9, sellPriceLyd: 15, stock: 120 },
  ];
  ctx.products = [];
  for (const p of catalog) {
    const created = await createProduct(B, token, p);
    ctx.products.push({ id: Number(created.id), unit: p.unit, whole: !["متر", "كيلو جرام"].includes(p.unit) });
  }
  ctx.boxProduct = ctx.products[7].id;
  ctx.piecesPerBox = 12;
  ctx.pkg = await must(B.req("POST", `/api/products/${ctx.products[0].id}/packagings`, { token, body: { packageName: "كرتونة 12", barcode: "6299000000123", containedUnits: 12, salePriceLyd: 110 } }), "create packaging");
  ctx.pkg = { id: Number(ctx.pkg.id), units: 12, price: 110, productId: ctx.products[0].id };
  await must(B.req("PUT", `/api/products/${ctx.products[1].id}/tiers`, { token, body: { tiers: [{ minQty: 20, priceLyd: 2.2 }] } }), "price tiers");
  await must(
    B.req("POST", "/api/warehouses/transfers", {
      token,
      body: { fromWarehouseId: 1, toWarehouseId: ctx.wh2, items: ctx.products.slice(0, 6).map((p, i) => ({ productId: p.id, quantity: [100, 150, 20, 150, 800, 400][i] })) },
    }),
    "seed WH2",
  );
  ctx.customers = [];
  for (const [name, limit] of [["شركة النجم", 0], ["مقاولات الواحة", 0], ["ورشة الأمل", 6000], ["محل الفجر", 1500]]) {
    ctx.customers.push(Number((await must(B.req("POST", "/api/customers", { token, body: { name, phone: "0912000000", creditLimitLyd: limit } }), "create customer")).id));
  }
  ctx.suppliers = [];
  for (const name of ["مورد الحديد", "مورد الكهرباء", "مورد العدد"]) {
    ctx.suppliers.push(Number((await must(B.req("POST", "/api/suppliers", { token, body: { name, contact: "0921000000" } }), "create supplier")).id));
  }
  ctx.employees = [];
  for (const [name, salary] of [["علي", 2000], ["سالم", 1500], ["خالد", 1800]]) {
    ctx.employees.push({ id: Number((await must(B.req("POST", "/api/salaries/employees", { token, body: { name, position: "بائع", monthlySalaryLyd: salary } }), "create employee")).id), salary });
  }
  ctx.session = (await must(B.req("POST", "/api/register/sessions/open", { token, body: { openingFloatLyd: 200 } }), "open session")).session;
  ctx.cashIn = new Map(); // invoice id -> cash that entered a vault for it (expected semantics)
  ctx.purchases = new Map(); // purchase id -> { cashAtCreation, creditUsed }
  ctx.custPayments = [];
  ctx.supPayments = [];
  ctx.expenses = [];
  ctx.payrolls = [];
  ctx.months = ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06"];
  ctx.childProduct = null;
  return ctx;
}

// ───────────────────────────── state snapshots ─────────────────────────────
async function snapshot(B) {
  const [vaults, products, wh] = await Promise.all([
    B.q("SELECT id, balance, currency FROM vaults"),
    B.q("SELECT id, stock FROM products"),
    B.q("SELECT warehouse_id AS w, product_id AS p, stock FROM warehouse_stock"),
  ]);
  return {
    vault: new Map(vaults.map((v) => [Number(v.id), Number(v.balance)])),
    lydTotal: vaults.filter((v) => v.currency !== "USD").reduce((s, v) => s + Number(v.balance), 0),
    stock: new Map(products.map((p) => [Number(p.id), Number(p.stock)])),
    wh: new Map(wh.map((r) => [`${r.w}:${r.p}`, Number(r.stock)])),
  };
}

function diffCheck(agg, label, before, after, exp) {
  const cashDelta = round2(after.lydTotal - before.lydTotal);
  agg.add(`${label}: LYD vault total moves by the cash the operation should move`, approx(cashDelta, exp.cash ?? 0, 0.011), `expected ${round2(exp.cash ?? 0)} got ${cashDelta}${exp.note ? ` (${exp.note})` : ""}`);
  for (const [vid, d] of Object.entries(exp.vaults ?? {})) {
    const got = round2((after.vault.get(Number(vid)) ?? 0) - (before.vault.get(Number(vid)) ?? 0));
    agg.add(`${label}: vault #${vid} moves as expected`, approx(got, d, 0.011), `vault #${vid} expected ${round2(d)} got ${got}${exp.note ? ` (${exp.note})` : ""}`);
  }
  const ids = new Set([...before.stock.keys(), ...after.stock.keys()]);
  for (const id of ids) {
    const got = (after.stock.get(id) ?? 0) - (before.stock.get(id) ?? 0);
    const want = exp.stock?.get(id) ?? 0;
    if (!approx(got, want, 1e-6)) {
      agg.add(`${label}: products.stock moves by exactly the units of the operation`, false, `product #${id} expected ${want} got ${round2(got * 1000) / 1000}${exp.note ? ` (${exp.note})` : ""}`);
      return;
    }
  }
  agg.add(`${label}: products.stock moves by exactly the units of the operation`, true, "");
  const keys = new Set([...before.wh.keys(), ...after.wh.keys()]);
  for (const k of keys) {
    const got = (after.wh.get(k) ?? 0) - (before.wh.get(k) ?? 0);
    const want = exp.wh?.get(k) ?? 0;
    if (!approx(got, want, 1e-6)) {
      agg.add(`${label}: warehouse_stock moves in the right warehouse`, false, `wh:product ${k} expected ${want} got ${got}`);
      return;
    }
  }
  agg.add(`${label}: warehouse_stock moves in the right warehouse`, true, "");
}

const addTo = (map, key, d) => map.set(key, (map.get(key) ?? 0) + d);

// ───────────────────────────── B1: targeted scenarios ─────────────────────────────
async function scenarios(B, ctx) {
  const t = ctx.token;
  const g = "scenario";
  const vault = async (id) => Number((await B.q("SELECT balance FROM vaults WHERE id = ?", [id]))[0].balance);
  const lyd = async () => Number((await B.q("SELECT SUM(balance) AS s FROM vaults WHERE currency != 'USD'"))[0].s);
  const credit = async (sid) => Number((await B.q("SELECT credit_lyd FROM suppliers WHERE id = ?", [sid]))[0].credit_lyd);
  const stockOf = async (pid) => Number((await B.q("SELECT stock FROM products WHERE id = ?", [pid]))[0].stock);
  const fresh = async (name, over = {}) => Number((await createProduct(B, t, { name, unit: "قطعة", costLyd: 5, sellPriceLyd: 10, stock: 50, ...over })).id);
  const freshSupplier = async (name) => Number((await must(B.req("POST", "/api/suppliers", { token: t, body: { name, contact: "-" } }), "supplier")).id);
  const freshCustomer = async (name) => Number((await must(B.req("POST", "/api/customers", { token: t, body: { name, phone: "-" } }), "customer")).id);

  // SCN-01: quote -> sale paid in cash
  {
    const pid = await fresh("صنف عرض سعر");
    const cid = await freshCustomer("عميل عرض سعر");
    const q = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: cid, type: "Proforma", items: [{ productId: pid, quantity: 4, unitPriceLyd: 10 }] } }), "quote");
    const v0 = await lyd();
    const conv = await B.req("POST", `/api/invoices/${q.id}/convert`, { token: t, body: { paidLyd: 40, paymentMethod: "CASH" } });
    const v1 = await lyd();
    const pays = await B.q("SELECT COUNT(*) AS n, COALESCE(SUM(amount_lyd), 0) AS s FROM invoice_payments WHERE invoice_id = ?", [q.id]);
    check(conv.status === 200 && approx(v1 - v0, 40), g, "SCN-01 converting a quote into a cash sale puts the 40 LYD collected into a vault", `POST /invoices/${q.id}/convert {paidLyd:40, paymentMethod:"CASH"} -> ${conv.status}; LYD vaults moved ${round2(v1 - v0)} (expected +40); invoice_payments rows=${pays[0].n} sum=${pays[0].s}; invoice now paid_lyd=40`);
    const del = await B.req("DELETE", `/api/invoices/${q.id}`, { token: t });
    const v2 = await lyd();
    check(del.status === 200 && approx(v2 - v0, 0), g, "SCN-01b deleting that converted sale leaves the vaults where they were before the sale", `after convert + delete the LYD vaults moved ${round2(v2 - v0)} in total (expected 0): the delete takes back 40 LYD that never went in`);
  }

  // SCN-02: split tender larger than the total
  {
    const pid = await fresh("صنف دفع مجزأ");
    const v0 = await lyd();
    const sale = await B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, items: [{ productId: pid, quantity: 10, unitPriceLyd: 10 }], payments: [{ paymentMethod: "CASH", amountLyd: 150 }] } });
    const v1 = await lyd();
    const pays = sale.json?.id ? await B.q("SELECT COALESCE(SUM(amount_lyd), 0) AS s FROM invoice_payments WHERE invoice_id = ?", [sale.json.id]) : [{ s: 0 }];
    check(is4xx(sale) || (approx(v1 - v0, 100) && Number(pays[0].s) <= 100.005), g, "SCN-02 a 100 LYD sale tendered as 150 cash books 100 into the drawer (or is refused)", `POST /invoices total 100, payments [CASH 150] -> ${sale.status}; LYD vaults +${round2(v1 - v0)}; invoice_payments sum=${pays[0].s}; invoice paid_lyd=${sale.json?.paidLyd}`);
  }

  // SCN-03: deleting a purchase that consumed supplier credit
  {
    const sid = await freshSupplier("مورد رصيد دائن");
    const pid = await fresh("صنف رصيد المورد", { stock: 0 });
    await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 10, unitCost: 10, costCurrency: "LYD" }] } }), "purchase 1");
    await must(B.req("POST", `/api/suppliers/${sid}/payments`, { token: t, body: { amountLyd: 130, amountUsd: 130 / 7, paymentMethod: "Cash" } }), "overpay");
    const c0 = await credit(sid);
    const p2 = await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 5, unitCost: 10, costCurrency: "LYD" }] } }), "purchase 2");
    const c1 = await credit(sid);
    const v0 = await lyd();
    const del = await B.req("DELETE", `/api/purchases/${p2.id}`, { token: t });
    const v1 = await lyd();
    const c2 = await credit(sid);
    check(del.status === 200 && approx(v1 - v0, 0) && approx(c2, c0), g, "SCN-03 deleting a purchase paid only from supplier credit gives the credit back and moves no cash", `supplier credit ${c0} -> ${c1} after purchase #${p2.id} (paid from credit) -> ${c2} after DELETE (expected ${c0}); LYD vaults moved ${round2(v1 - v0)} (expected 0)`);
  }

  // SCN-04: purchase settled by a later supplier payment, purchase deleted, then the payment deleted
  {
    const sid = await freshSupplier("مورد دفعة لاحقة");
    const pid = await fresh("صنف دفعة لاحقة", { stock: 0 });
    const v0 = await lyd();
    const p = await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 10, unitCost: 10, costCurrency: "LYD" }] } }), "purchase");
    const pay = await must(B.req("POST", `/api/suppliers/${sid}/payments`, { token: t, body: { amountLyd: 100, amountUsd: 100 / 7, paymentMethod: "Cash" } }), "payment");
    const v1 = await lyd();
    await B.req("DELETE", `/api/purchases/${p.id}`, { token: t });
    const v2 = await lyd();
    await B.req("DELETE", `/api/suppliers/${sid}/payments/${pay.id}`, { token: t });
    const v3 = await lyd();
    check(approx(v3 - v0, 0), g, "SCN-04 purchase paid by a later supplier payment, then purchase deleted, then payment cancelled: cash ends where it started", `LYD vaults: start ${round2(v0)}, after payment ${round2(v1)} (-100), after purchase DELETE ${round2(v2)} (+${round2(v2 - v1)}), after payment DELETE ${round2(v3)} (+${round2(v3 - v2)}): net ${round2(v3 - v0)} (expected 0)`);
  }

  // SCN-04b: cash purchase 100, supplier pays 20 on account, 3 units (30) returned to the supplier, then the
  // purchase deleted: the purchase and its return are undone (vault +100) and only the payment stays (credit 20)
  {
    const sid = await freshSupplier("مورد مرتجع ثم حذف");
    const pid = await fresh("صنف مرتجع ثم حذف", { stock: 0 });
    const v0 = await lyd();
    const p = await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 100, items: [{ productId: pid, quantity: 10, unitCost: 10, costCurrency: "LYD" }] } }), "purchase");
    await must(B.req("POST", `/api/suppliers/${sid}/payments`, { token: t, body: { amountLyd: 20, amountUsd: 20 / 7, paymentMethod: "Cash" } }), "payment on account");
    const pi = (await B.q("SELECT id FROM purchase_items WHERE purchase_id = ?", [p.id]))[0];
    await must(B.req("POST", `/api/purchases/${p.id}/returns`, { token: t, body: { items: [{ purchaseItemId: pi.id, qty: 3 }] } }), "return 3");
    const del = await B.req("DELETE", `/api/purchases/${p.id}`, { token: t });
    const v1 = await lyd();
    const c1 = await credit(sid);
    const pl = await B.req("GET", `/api/finance/partner-ledger?type=supplier&id=${sid}`, { token: t });
    check(del.status === 200 && approx(v1 - v0, -20) && approx(c1, 20) && approx(pl.json?.currentBalanceLyd, -20, 0.02), g, "SCN-04b purchase with a return, then deleted: vault gets the purchase cash back, only the 20 paid on account stays as credit, statement agrees", `DELETE -> ${del.status}; LYD vaults net ${round2(v1 - v0)} (expected -20: the payment), credit ${c1} (expected 20), statement balance ${pl.json?.currentBalanceLyd} (expected -20)`);
  }

  // SCN-04c: the credit a return created was spent on the next purchase, then the first purchase is deleted:
  // refused cleanly (409), nothing moves
  {
    const sid = await freshSupplier("مورد رصيد مستخدم");
    const pid = await fresh("صنف رصيد مستخدم", { stock: 0 });
    const p = await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 100, items: [{ productId: pid, quantity: 10, unitCost: 10, costCurrency: "LYD" }] } }), "purchase");
    const pi = (await B.q("SELECT id FROM purchase_items WHERE purchase_id = ?", [p.id]))[0];
    await must(B.req("POST", `/api/purchases/${p.id}/returns`, { token: t, body: { items: [{ purchaseItemId: pi.id, qty: 3 }] } }), "return 3");
    await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 3, unitCost: 10, costCurrency: "LYD" }] } }), "purchase using the credit");
    const v0 = await lyd();
    const c0 = await credit(sid);
    const del = await B.req("DELETE", `/api/purchases/${p.id}`, { token: t });
    const v1 = await lyd();
    const c1 = await credit(sid);
    check(del.status === 409 && del.json?.code === "PURCHASE_CREDIT_SPENT" && approx(v1, v0) && approx(c1, c0), g, "SCN-04c deleting a purchase whose return credit was already spent is refused and moves nothing", `DELETE -> ${brief(del)}; LYD vaults moved ${round2(v1 - v0)}, credit ${c0} -> ${c1}`);
  }

  // SCN-04d: supplier payment cancelled after a return moved part of it to credit (taken back from credit,
  // statement agrees), and after its credit was spent (refused, nothing moves)
  {
    const sid = await freshSupplier("مورد إلغاء دفعة");
    const pid = await fresh("صنف إلغاء دفعة", { stock: 0 });
    const p = await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 10, unitCost: 10, costCurrency: "LYD" }] } }), "purchase");
    const pay = await must(B.req("POST", `/api/suppliers/${sid}/payments`, { token: t, body: { amountLyd: 100, amountUsd: 100 / 7, paymentMethod: "Cash" } }), "payment");
    const pi = (await B.q("SELECT id FROM purchase_items WHERE purchase_id = ?", [p.id]))[0];
    await must(B.req("POST", `/api/purchases/${p.id}/returns`, { token: t, body: { items: [{ purchaseItemId: pi.id, qty: 3 }] } }), "return 3");
    const v0 = await lyd();
    const del = await B.req("DELETE", `/api/suppliers/${sid}/payments/${pay.id}`, { token: t });
    const v1 = await lyd();
    const c1 = await credit(sid);
    const row = (await B.q("SELECT total_lyd, paid_lyd FROM purchases WHERE id = ?", [p.id]))[0];
    const pl = await B.req("GET", `/api/finance/partner-ledger?type=supplier&id=${sid}`, { token: t });
    check(del.status === 200 && approx(v1 - v0, 100) && approx(c1, 0) && approx(row.paid_lyd, 0) && approx(pl.json?.currentBalanceLyd, 70, 0.02), g, "SCN-04d cancelling a payment after a return moved 30 of it to credit: vault +100, credit 0, purchase owes 70, statement 70", `DELETE payment -> ${del.status}; vaults +${round2(v1 - v0)}, credit ${c1}, purchase total ${row.total_lyd} paid ${row.paid_lyd}, statement ${pl.json?.currentBalanceLyd}`);

    const pay2 = await must(B.req("POST", `/api/suppliers/${sid}/payments`, { token: t, body: { amountLyd: 120, amountUsd: 120 / 7, paymentMethod: "Cash" } }), "payment 2 (70 settles, 50 credit)");
    await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 5, unitCost: 10, costCurrency: "LYD" }] } }), "purchase using the 50 credit");
    const v2 = await lyd();
    const del2 = await B.req("DELETE", `/api/suppliers/${sid}/payments/${pay2.id}`, { token: t });
    const v3 = await lyd();
    check(del2.status === 409 && del2.json?.code === "PAYMENT_CREDIT_SPENT" && approx(v3, v2), g, "SCN-04e cancelling a payment whose credit part was already spent is refused and moves nothing", `DELETE payment -> ${brief(del2)}; vaults moved ${round2(v3 - v2)}`);
  }

  // SCN-05/06: landed cost moving-average cost, then return to supplier
  {
    const sid = await freshSupplier("مورد تكاليف شحن");
    const pid = await fresh("صنف تكاليف شحن", { stock: 0, costLyd: 0 });
    const p = await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 1000, items: [{ productId: pid, quantity: 10, unitCost: 100, costCurrency: "LYD" }] } }), "purchase");
    const lc = await B.req("POST", `/api/purchases/${p.id}/landed-costs`, { token: t, body: { amountLyd: 100, allocationMethod: "by_value", costType: "شحن" } });
    const cost = Number((await B.q("SELECT cost_lyd FROM products WHERE id = ?", [pid]))[0].cost_lyd);
    check(lc.status === 201 && approx(cost, 110, 0.011), g, "SCN-05 100 LYD freight on 10 units bought at 100 makes the unit cost 110", `10 units @100 in stock (all from this purchase), landed cost 100 by value -> products.cost_lyd = ${cost} (expected 110)`);
    const items = (await must(B.req("GET", `/api/purchases/${p.id}`, { token: t }), "purchase detail")).items;
    const c0 = await credit(sid);
    const ret = await B.req("POST", `/api/purchases/${p.id}/returns`, { token: t, body: { items: [{ purchaseItemId: items[0].id, qty: 5 }] } });
    const c1 = await credit(sid);
    check(ret.status === 200 && approx(c1 - c0, 500), g, "SCN-06 returning 5 of those units to the supplier credits the supplier price (5 x 100), not the freight", `POST /purchases/${p.id}/returns qty 5 -> ${ret.status}; supplier credit +${round2(c1 - c0)} (expected +500: the 50 LYD of freight was paid to the shipper, not to this supplier)`);
    const del = await B.req("DELETE", `/api/purchases/${p.id}`, { token: t });
    check(!isCrash(del), g, "SCN-07 a purchase with landed costs can be deleted (or is refused cleanly), never a 500", `DELETE /purchases/${p.id} -> ${brief(del)}`);
  }

  // SCN-08: negative customer payment
  {
    const cid = await freshCustomer("عميل دفعة سالبة");
    const r = await B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: -250, paymentMethod: "CASH" } });
    const debt = (await must(B.req("GET", `/api/customers/${cid}`, { token: t }), "customer")).totalDebt;
    check(is4xx(r) && approx(debt, 0), g, "SCN-08 a negative customer 'payment' is refused and creates no debt", `POST /customers/${cid}/payments {amountLyd:-250} -> ${r.status}; customer debt now ${debt} with no invoice`);
  }

  // SCN-09/10: packaging factor trusted from the client
  {
    const pid = await fresh("صنف كرتونة", { stock: 120 });
    const pk = await must(B.req("POST", `/api/products/${pid}/packagings`, { token: t, body: { packageName: "كرتونة 12", barcode: "6299000000321", containedUnits: 12, salePriceLyd: 110 } }), "packaging");
    const s0 = await stockOf(pid);
    const r = await B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 110, items: [{ productId: pid, quantity: 1, unitPriceLyd: 110, packagingId: pk.id }] } });
    const s1 = await stockOf(pid);
    check(r.status === 201 && approx(s0 - s1, 12), g, "SCN-09 selling one 12-unit carton by packagingId (without containedUnits) takes 12 units off stock", `POST /invoices [{packagingId:${pk.id}, quantity:1}] -> ${r.status}; stock ${s0} -> ${s1} (expected -12; the server ignores the packaging's own containedUnits and defaults to 1)`);
    const s2 = await stockOf(pid);
    const r2 = await B.req("POST", "/api/invoices", { token: ctx.cashier.token, body: { customerId: ctx.walkinId, paidLyd: 10, items: [{ productId: pid, quantity: 1, unitPriceLyd: 10, containedUnits: 10 }] } });
    const s3 = await stockOf(pid);
    check(is4xx(r2) || approx(s2 - s3, 1), g, "SCN-10 a cashier without discount rights cannot sell 10 units for the price of 1 via containedUnits", `cashier POST /invoices [{quantity:1, unitPriceLyd:10, containedUnits:10}] (no packagingId) -> ${r2.status}; stock ${s2} -> ${s3}; customer paid 10 LYD for ${s2 - s3} units`);
  }

  // SCN-11: advance larger than the salary
  {
    const emp = Number((await must(B.req("POST", "/api/salaries/employees", { token: t, body: { name: "موظف سلفة كبيرة", monthlySalaryLyd: 1000 } }), "employee")).id);
    await must(B.req("POST", "/api/salaries/advances", { token: t, body: { employeeId: emp, type: "advance", amountLyd: 1300, payrollMonth: "2027-09", vaultId: 1 } }), "advance");
    const pay = await B.req("POST", "/api/salaries/pay", { token: t, body: { employeeId: emp, paymentMonth: "2027-09", vaultId: 1 } });
    const owed = await B.q("SELECT COALESCE(SUM(amount_lyd), 0) AS s FROM salary_advances WHERE employee_id = ? AND status = 'pending'", [emp]);
    const carried = await B.q("SELECT COALESCE(SUM(amount_lyd), 0) AS s FROM salary_advances WHERE employee_id = ? AND status = 'pending' AND payroll_month = '2027-10'", [emp]);
    check(is4xx(pay) || (Number(owed[0].s) >= 299.995 && approx(carried[0].s, 300)), g, "SCN-11 paying payroll when advances (1300) exceed the salary (1000) keeps the uncovered 300 owed (carried into 2027-10)", `POST /salaries/pay -> ${pay.status} net=${pay.json?.netPaidLyd}; pending left=${owed[0].s}, of which carried into 2027-10=${carried[0].s} (the 300 LYD the employee still owes must not disappear)`);
    if (pay.status === 201 && pay.json?.paymentId) {
      // Deleting that payslip undoes the carry: the advance is pending again and the carried row is gone
      const del = await B.req("DELETE", `/api/salaries/payments/${pay.json.paymentId}`, { token: t });
      const after = await B.q("SELECT payroll_month, type, status, amount_lyd FROM salary_advances WHERE employee_id = ? ORDER BY id", [emp]);
      const ok = del.status === 200 && after.length === 1 && after[0].status === "pending" && approx(after[0].amount_lyd, 1300);
      check(ok, g, "SCN-11b deleting that payslip undoes the carry-forward (advance pending again, carried row removed)", `DELETE /salaries/payments/${pay.json.paymentId} -> ${del.status}; advances now ${JSON.stringify(after)}`);
    }
  }

  // SCN-12: LYD -> USD vault transfer without conversion
  {
    const usd = (await B.q("SELECT id FROM vaults WHERE currency = 'USD' LIMIT 1"))[0];
    if (usd) {
      const u0 = await vault(Number(usd.id));
      const r = await B.req("POST", "/api/finance/vaults/transfer", { token: t, body: { fromVaultId: 1, toVaultId: Number(usd.id), amount: 70, currency: "LYD" } });
      const u1 = await vault(Number(usd.id));
      check(is4xx(r) || approx(u1 - u0, 10, 0.011), g, "SCN-12 moving 70 LYD into the USD vault adds 10 USD at 7 LYD/$ (or is refused)", `POST /finance/vaults/transfer 70 LYD vault 1 -> USD vault #${usd.id} -> ${r.status}; USD vault +${round2(u1 - u0)}`);
    }
  }

  // SCN-13: a shift closed 30 short takes the missing cash out of its drawer, and deleting that expense puts it back
  {
    const cashier = await createUser(B, t, "ledger_shift", ["sales", "register"]);
    const v0 = await lyd();
    const s = await must(B.req("POST", "/api/register/sessions/open", { token: cashier.token, body: { openingFloatLyd: 100 } }), "open");
    await must(B.req("POST", `/api/register/sessions/${s.session.id}/close`, { token: cashier.token, body: { countedCashLyd: 70 } }), "close short");
    const exp = (await B.q("SELECT id, amount_lyd, vault_id FROM expenses WHERE category = 'عجز كاشير' ORDER BY id DESC LIMIT 1"))[0];
    const v1 = await lyd();
    const del = await B.req("DELETE", `/api/finance/expenses/${exp.id}`, { token: t });
    const v2 = await lyd();
    check(approx(v1 - v0, -30) && del.status === 200 && approx(v2, v0), g, "SCN-13 a cashier's shortage leaves the drawer, and deleting its expense puts exactly that back", `closed 30 short: vaults ${round2(v1 - v0)}; expense #${exp.id} deleted -> ${del.status}, vaults ${round2(v2 - v0)} from the start`);
  }

  // SCN-14: scrap loss expense — linked correctly, and deleting it moves no cash
  {
    const pid = await fresh("صنف تالف", { stock: 10, costLyd: 8 });
    const sc = await must(B.req("POST", "/api/scraps", { token: t, body: { productId: pid, quantity: 2, reason: "BREAKAGE" } }), "scrap");
    const loss = (await B.q("SELECT id, amount_lyd, vault_id FROM expenses WHERE category = 'خسائر وتوالف' ORDER BY id DESC LIMIT 1"))[0];
    check(Number(sc.expenseId) === Number(loss?.id), g, "SCN-14a the scrap record links to the loss expense written with it", `scrap #${sc.id} stock_scraps.expense_id=${sc.expenseId}, but its loss expense is #${loss?.id} (${loss?.amount_lyd} LYD); the link is computed as (SELECT MAX(id) FROM expenses) before that row is inserted`);
    const v0 = await lyd();
    const del = await B.req("DELETE", `/api/finance/expenses/${loss.id}`, { token: t });
    const v1 = await lyd();
    check(!isCrash(del) && approx(v1 - v0, 0), g, "SCN-14b deleting a scrap's non-cash loss expense puts no cash into a vault", `DELETE /finance/expenses/${loss.id} (scrap loss of ${loss.amount_lyd}, vault_id=${loss.vault_id}, never paid from a vault) -> ${brief(del)}; LYD vaults +${round2(v1 - v0)}`);
  }

  // SCN-15: requisition -> purchase should use supplier credit like any purchase (rule 8)
  {
    const sid = await freshSupplier("مورد طلب شراء");
    const pid = await fresh("صنف طلب شراء", { stock: 0 });
    await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 1, unitCost: 10, costCurrency: "LYD" }] } }), "purchase");
    await must(B.req("POST", `/api/suppliers/${sid}/payments`, { token: t, body: { amountLyd: 40, amountUsd: 40 / 7, paymentMethod: "Cash" } }), "overpay");
    const rq = await must(B.req("POST", "/api/requisitions", { token: t, body: { title: "طلب", supplierId: sid } }), "requisition");
    await must(B.req("POST", `/api/requisitions/${rq.id}/items`, { token: t, body: { name: "صنف طلب شراء", quantity: 5, productId: pid, estimatedCostLyd: 10 } }), "item");
    const conv = await must(B.req("POST", `/api/requisitions/${rq.id}/convert-to-purchase`, { token: t, body: { supplierId: sid } }), "convert");
    const pur = (await B.q("SELECT paid_lyd FROM purchases WHERE id = ?", [conv.purchaseId]))[0];
    check(approx(pur.paid_lyd, 30), g, "SCN-15 a purchase converted from a requisition consumes the supplier's 30 LYD credit (rule 8)", `supplier credit 30; requisition -> purchase #${conv.purchaseId} total 50 paid_lyd=${pur.paid_lyd} (expected 30), credit left ${await credit(sid)}`);
  }

  // SCN-16: whole-bill discount, then every unit returned one by one
  {
    const pid = await fresh("صنف خصم ثلث", { stock: 10 });
    const sale = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 29, discountMode: "lyd", invoiceDiscountLyd: 1, items: [{ productId: pid, quantity: 3, unitPriceLyd: 10 }] } }), "sale");
    const item = (await must(B.req("GET", `/api/invoices/${sale.id}`, { token: t }), "detail")).items[0];
    let refunds = 0;
    for (let i = 0; i < 3; i++) {
      const r = await must(B.req("POST", `/api/invoices/${sale.id}/returns`, { token: t, body: { items: [{ itemId: item.id, returnQty: 1 }] } }), "return");
      refunds += Number(r.refundedLyd);
    }
    const row = (await B.q("SELECT total_lyd, paid_lyd, returned_lyd FROM invoices WHERE id = ?", [sale.id]))[0];
    check(approx(row.total_lyd, 0, 0.001) && approx(refunds, 29, 0.001) && approx(row.returned_lyd, 29, 0.001), g, "SCN-16 a 29 LYD sale (30 less 1 discount) returned one unit at a time refunds exactly 29 and leaves 0", `3 x 10 with 1 LYD bill discount, 3 single returns: refunds=${round2(refunds)}, total_lyd=${row.total_lyd}, returned_lyd=${row.returned_lyd}`);
  }

  // SCN-17: stocktake applied after a sale that happened while counting (the count entered is the
  // truth at the moment it is entered)
  {
    const pid = await fresh("صنف جرد أثناء البيع", { stock: 10 });
    const st = await must(B.req("POST", "/api/stocktaking", { token: t, body: { title: "جرد أثناء البيع", warehouseId: 1 } }), "stocktake");
    const item = (await must(B.req("GET", `/api/stocktaking/${st.id}`, { token: t }), "stocktake detail")).items.find((i) => Number(i.productId) === pid);
    await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 30, items: [{ productId: pid, quantity: 3, unitPriceLyd: 10 }] } }), "sale during count");
    await must(B.req("PUT", `/api/stocktaking/${st.id}/items/${item.id}`, { token: t, body: { countedStock: 7 } }), "count shelf = 7");
    await must(B.req("POST", `/api/stocktaking/${st.id}/apply`, { token: t }), "apply");
    const s = await stockOf(pid);
    check(approx(s, 7), g, "SCN-17 counting a shelf after a sale (snapshot 10, sold 3, counted 7) leaves stock at 7", `final stock ${s} (a variance taken against the session-start snapshot deducts the 3 sold units twice)`);
  }
  // SCN-17b: a sale between the count and applying it is kept (the count is applied relatively)
  {
    const pid = await fresh("صنف بيع بعد العد", { stock: 10 });
    const st = await must(B.req("POST", "/api/stocktaking", { token: t, body: { title: "بيع بعد العد", warehouseId: 1 } }), "stocktake");
    const item = (await must(B.req("GET", `/api/stocktaking/${st.id}`, { token: t }), "stocktake detail")).items.find((i) => Number(i.productId) === pid);
    await must(B.req("PUT", `/api/stocktaking/${st.id}/items/${item.id}`, { token: t, body: { countedStock: 8 } }), "count shelf = 8");
    await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 20, items: [{ productId: pid, quantity: 2, unitPriceLyd: 10 }] } }), "sale after count");
    await must(B.req("POST", `/api/stocktaking/${st.id}/apply`, { token: t }), "apply");
    const s = await stockOf(pid);
    check(approx(s, 6), g, "SCN-17b counted 8 (system 10), then sold 2 before applying: stock ends at 6", `final stock ${s} (applying an absolute count would undo the sale; expected 8 - 2 = 6)`);
  }

  // SCN-18: the cash-flow statement moves exactly as the cash vaults do (rules 8 and 17)
  {
    const range = "startDate=2000-01-01&endDate=2100-12-31";
    const net = async () => Number((await must(B.req("GET", `/api/finance/cash-flow?${range}`, { token: t }), "cash-flow")).netCashFlowLyd);
    const steps = [];
    const measure = async (label, fn) => {
      const n0 = await net();
      const v0 = await lyd();
      await fn();
      const n1 = await net();
      const v1 = await lyd();
      steps.push({ label, cash: round2(v1 - v0), flow: round2(n1 - n0) });
    };
    const pid = await fresh("صنف تدفق نقدي", { stock: 20 });
    const sidPay = await freshSupplier("مورد تدفق نقدي - دفعة");
    const sidBuy = await freshSupplier("مورد تدفق نقدي - شراء");
    const cid = await freshCustomer("عميل تدفق نقدي");
    let saleId = 0;
    await measure("cash sale 30", async () => (saleId = (await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 30, paymentMethod: "CASH", items: [{ productId: pid, quantity: 3, unitPriceLyd: 10 }] } }), "sale")).id));
    await measure("expense 50", () => must(B.req("POST", "/api/finance/expenses", { token: t, body: { description: "مصروف تدفق", amountLyd: 50, category: "نثريات", vaultId: 1 } }), "expense"));
    await measure("supplier payment 100", () => must(B.req("POST", `/api/suppliers/${sidPay}/payments`, { token: t, body: { amountLyd: 100, amountUsd: 100 / 7, paymentMethod: "Cash" } }), "supplier payment"));
    await measure("cash customer payment 40", () => must(B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: 40, paymentMethod: "CASH" } }), "customer payment"));
    await measure("purchase paid 60 cash", () => must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sidBuy, paidLyd: 60, items: [{ productId: pid, quantity: 6, unitCost: 10, costCurrency: "LYD" }] } }), "purchase"));
    await measure("delete today's 30 cash sale", () => must(B.req("DELETE", `/api/invoices/${saleId}`, { token: t }), "delete sale"));
    const bad = steps.filter((s) => !approx(s.cash, s.flow, 0.011));
    check(bad.length === 0, g, "SCN-18 /finance/cash-flow net moves exactly like the LYD vaults for each cash operation (no double counting, rule 8)", steps.map((s) => `${s.label}: vaults ${s.cash >= 0 ? "+" : ""}${s.cash}, cash-flow ${s.flow >= 0 ? "+" : ""}${s.flow}`).join("; "));
  }

  // SCN-19: deleting a split-tender or card sale after a cash refund restores the drawer (rule 17)
  {
    const pid = await fresh("صنف حذف بعد مرتجع", { stock: 30 });
    for (const [label, payBody] of [
      ["split 60 cash + 40 card", { payments: [{ paymentMethod: "CASH", amountLyd: 60 }, { paymentMethod: "BANK_CARD", amountLyd: 40 }] }],
      ["card-paid 100", { paidLyd: 100, paymentMethod: "BANK_CARD" }],
    ]) {
      const v0 = await lyd();
      const sale = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, items: [{ productId: pid, quantity: 10, unitPriceLyd: 10 }], ...payBody } }), "sale");
      const item = (await must(B.req("GET", `/api/invoices/${sale.id}`, { token: t }), "detail")).items[0];
      const ret = await must(B.req("POST", `/api/invoices/${sale.id}/returns`, { token: t, body: { items: [{ itemId: item.id, returnQty: 1 }] } }), "return");
      const v1 = await lyd();
      const del = await B.req("DELETE", `/api/invoices/${sale.id}`, { token: t });
      const v2 = await lyd();
      check(del.status === 200 && approx(v2 - v0, 0), g, `SCN-19 ${label} sale, 1-unit return refunded in cash, then the invoice deleted: the drawer ends where it started`, `sale+return moved the LYD vaults ${round2(v1 - v0)} (refund ${ret.refundedLyd} from the drawer); DELETE moved them ${round2(v2 - v1)}; net ${round2(v2 - v0)} (expected 0)`);
    }
  }

  // SCN-20: the sell screen warns about a discount while it is typed (lib/discount.ts). Its answer must be the
  // server's answer, or the cashier is stopped for nothing or only learns at F9
  {
    const { discountAmountLyd, discountProblem, lowestTotalLyd, subtotalOf } = await import(pathToFileURL(path.resolve(WORKSPACE_ROOT, "artifacts/sales-system/src/lib/discount.ts")).href);
    const limited = await createUser(B, t, "ledger_discount7", ["sales", "can_give_discount"], { body: { maxDiscountPct: 7 } });
    const carton = await fresh("صنف خصم بالكرتون", { stock: 9000, minSellPriceLyd: 8 });
    const pk = await must(B.req("POST", `/api/products/${carton}/packagings`, { token: t, body: { packageName: "كرتونة 12", barcode: "6299000000338", containedUnits: 12, salePriceLyd: 110 } }), "packaging");
    const tiered = await fresh("صنف خصم بالكمية", { stock: 9000 });
    await must(B.req("PUT", `/api/products/${tiered}/tiers`, { token: t, body: { tiers: [{ minQty: 5, priceLyd: 8 }] } }), "tiers");
    const goods = [
      { productId: await fresh("صنف خصم بحد أدنى", { stock: 9000, minSellPriceLyd: 8.5 }), list: () => 10, min: 8.5 },
      { productId: await fresh("صنف خصم بلا حد", { stock: 9000, sellPriceLyd: 33.35 }), list: () => 33.35, min: 0 },
      { productId: await fresh("صنف خصم بالوزن", { stock: 9000, unit: "كيلو جرام", sellPriceLyd: 6.75, minSellPriceLyd: 6 }), list: () => 6.75, min: 6, metric: true },
      { productId: tiered, list: (q) => (q >= 5 ? 8 : 10), min: 0 },
      { productId: carton, packagingId: pk.id, containedUnits: 12, list: () => 110, min: 96 },
    ];
    const rng = mulberry32(SEED ^ 0x20d15c);
    const int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
    const KIND = { DISCOUNT_NOT_ALLOWED: "limit", MIN_PRICE_EXCEEDED: "min-price" };
    const wrong = [];
    const seen = { ok: 0, limit: 0, "min-price": 0, "too-big": 0, lowest: 0 };
    for (let i = 0; i < 60; i++) {
      const user = i % 2 ? { token: limited.token, max: 7 } : { token: t, max: Infinity };
      const cart = goods.filter(() => rng() < 0.5).map((g0) => {
        const quantity = g0.metric ? int(2, 14) / 4 : int(1, 7);
        const list = g0.list(quantity);
        return { ...g0, quantity, listPriceLyd: list, unitPriceLyd: rng() < 0.2 ? round2(list * 0.96) : list };
      });
      if (!cart.length) continue;
      const lines = cart.map((l) => ({ name: String(l.productId), quantity: l.quantity, unitPriceLyd: l.unitPriceLyd, listPriceLyd: l.listPriceLyd, minPriceLyd: l.min }));
      const subtotal = subtotalOf(lines);
      const sell = (discount) => B.req("POST", "/api/invoices", { token: user.token, body: {
        customerId: ctx.walkinId, paidLyd: subtotal,
        discountMode: discount.mode, discountPct: discount.mode === "pct" ? discount.value : 0, invoiceDiscountLyd: discountAmountLyd(discount, subtotal),
        items: cart.map(({ productId, quantity, unitPriceLyd, packagingId, containedUnits }) => ({ productId, quantity, unitPriceLyd, packagingId, containedUnits })),
      } });
      const compare = async (discount, note) => {
        const amount = discountAmountLyd(discount, subtotal);
        const said = discountProblem(lines, amount, user.max)?.kind ?? null;
        const r = await sell(discount);
        const did = r.status === 201 ? null : KIND[r.json?.code] ?? "too-big";
        seen[said ?? "ok"]++;
        if (said !== did || (r.status === 201 && !approx(r.json.totalLyd, round2(subtotal - amount), 0.001))) {
          wrong.push(`${note} ${JSON.stringify(discount)} max=${user.max} on ${JSON.stringify(lines)}: screen=${said} server=${brief(r)}`);
        }
        return said;
      };
      const roll = rng();
      await compare(roll < 0.55 ? { mode: "pct", value: int(1, 40) / 2 } : { mode: "lyd", value: round2(subtotal * (roll < 0.95 ? rng() * 0.2 : 1.1)) }, "typed");
      const lowest = lowestTotalLyd(lines, user.max);
      if (lowest === null || lowest >= subtotal) continue;
      seen.lowest++;
      if (await compare({ mode: "lyd", value: round2(subtotal - lowest) }, "lowest total offered")) wrong.push(`the lowest total ${lowest} is refused by the screen itself`);
      if (lowest > 0 && !(await compare({ mode: "lyd", value: round2(subtotal - lowest * 0.98) }, "2% under the lowest"))) wrong.push(`${lowest} is not the lowest total for ${JSON.stringify(lines)}`);
    }
    check(wrong.length === 0 && seen.ok > 10 && seen.limit > 5 && seen["min-price"] > 5 && seen["too-big"] > 0 && seen.lowest > 10, g, "SCN-20 the discount warning on the sell screen agrees with the server for random carts", `${JSON.stringify(seen)}; ${wrong.length} disagreements${wrong.length ? ": " + wrong.slice(0, 3).join(" | ") : ""}`);
  }

  // SCN-21: a held sale keeps its discount
  {
    const pid = await fresh("صنف بيع معلق بخصم", { stock: 10 });
    const cart = [{ productId: pid, quantity: 2, unitPriceLyd: 10 }];
    const hold = (discount) => B.req("POST", "/api/parked-sales", { token: t, body: { label: "خصم معلق", cart, discount } });
    const back = async (r) => (await must(B.req("GET", "/api/parked-sales", { token: t }), "held sales")).find((p) => p.id === r.json?.id);
    const got = [];
    for (const [discount, total] of [[{ mode: "pct", value: 10 }, 18], [{ mode: "lyd", value: 1.5 }, 18.5], [null, 20], [undefined, 20]]) {
      const p = await back(await hold(discount));
      got.push(JSON.stringify(p?.discount ?? null) === JSON.stringify(discount ?? null) && approx(p?.totalLyd, total, 0.001));
    }
    const bad = await Promise.all([{ mode: "pct", value: 101 }, { mode: "lyd", value: -1 }, { mode: "lyd", value: "abc" }].map(hold));
    check(got.every(Boolean) && bad.every(is4xx), g, "SCN-21 a held sale comes back with its discount and its total after it; a nonsense discount is refused", `kept: ${got.join(", ")}; bad values -> ${bad.map((r) => r.status).join(", ")}`);
  }

  // SCN-22: the shop's own units of measure (rule 13)
  {
    const list = async () => await must(B.req("GET", "/api/units", { token: t }), "units");
    const unit = async (name) => (await list()).find((u) => u.name === name);
    const add = (name, allowsFractions) => B.req("POST", "/api/units", { token: t, body: { name, allowsFractions } });
    const put = (id, body) => B.req("PUT", `/api/units/${id}`, { token: t, body });
    const sell = (productId, quantity) => B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: round2(quantity * 10), items: [{ productId, quantity, unitPriceLyd: 10 }] } });
    const answer = (r) => `${r.status} ${r.json?.code ?? ""}`;

    const made = await must(add("  متر   مربع ", true), "add a unit");
    const same = await Promise.all([add("متر مربع"), add("كيلو جرام")]);
    const bad = await Promise.all([add(""), add("   "), add("س".repeat(31)), add(5), add(null), add("طن", "yes"), put(made.id, {}), put(made.id, { name: "" }), put(made.id, { allowsFractions: 1 })]);
    check(made.name === "متر مربع" && made.allowsFractions === true && same.every((r) => r.status === 409 && r.json?.code === "UNIT_EXISTS") && bad.every((r) => r.status === 400), g, "SCN-22a a unit is added once, without stray spaces; an empty, long or nonsense one is refused", `${JSON.stringify(made)}; same: ${same.map(answer).join(", ")}; bad: ${bad.map(answer).join(", ")}`);

    const carpet = await fresh("سجاد", { unit: "متر مربع", stock: 10 });
    const half = await sell(carpet, 0.5);
    const tooEarly = await put(made.id, { allowsFractions: false }); // 9.5 left
    const rest = await sell(carpet, 0.5);
    const off = await put(made.id, { allowsFractions: false });
    const refused = await sell(carpet, 0.5);
    const whole = await sell(carpet, 2);
    check(half.status === 201 && tooEarly.status === 409 && tooEarly.json?.code === "UNIT_HAS_FRACTIONS" && rest.status === 201 && off.status === 200 && refused.status === 400 && refused.json?.code === "INVALID_QUANTITY" && whole.status === 201 && approx(await stockOf(carpet), 7), g, "SCN-22b a unit is sold in parts only while the shop allows it, and not switched off with half a unit in stock", [half, tooEarly, rest, off, refused, whole].map(answer).join(", "));

    // Renaming: items, purchase requests and stock counts follow, and the rule and the scale stay with it
    const nails = await fresh("مسامير بالوزن", { unit: "كيلو جرام", stock: 4 });
    const rq = await must(B.req("POST", "/api/requisitions", { token: t, body: { title: "طلب وحدات" } }), "requisition");
    await must(B.req("POST", `/api/requisitions/${rq.id}/items`, { token: t, body: { name: "مسامير", quantity: 2, unit: "كيلو جرام" } }), "request line");
    const count = await must(B.req("POST", "/api/stocktaking", { token: t, body: { title: "جرد وحدات", warehouseId: 1 } }), "stocktake");
    const kilo = await unit("كيلو جرام");
    const taken = await put(kilo.id, { name: "متر" });
    const renamed = await put(kilo.id, { name: "كيلو" });
    const left = [];
    for (const table of ["products", "requisition_items", "stocktaking_items"]) left.push(Number((await B.q(`SELECT COUNT(*) AS n FROM ${table} WHERE unit = 'كيلو جرام'`))[0].n));
    const quarter = await sell(nails, 0.25);
    const now = (await must(B.req("GET", `/api/products/${nails}`, { token: t }), "product")).unit;
    check(taken.status === 409 && renamed.json?.name === "كيلو" && renamed.json?.isKilogram === true && renamed.json?.allowsFractions === true && now === "كيلو" && left.every((n) => n === 0) && quarter.status === 201, g, "SCN-22c renaming a unit renames it on products, requests and counts, and keeps its rule", `taken: ${answer(taken)}; ${JSON.stringify(renamed.json)}; product: ${now}; left: ${left.join()}; sale of 0.25: ${answer(quarter)}`);

    const inUse = await B.req("DELETE", `/api/units/${kilo.id}`, { token: t });
    const spare = await must(add("رول"), "spare unit");
    const gone = await B.req("DELETE", `/api/units/${spare.id}`, { token: t });
    const again = await B.req("DELETE", `/api/units/${spare.id}`, { token: t });
    check(inUse.status === 409 && inUse.json?.code === "UNIT_IN_USE" && gone.status === 200 && again.status === 404 && !(await unit("رول")), g, "SCN-22d a unit in use is not deleted, an unused one is", [inUse, gone, again].map(answer).join(", "));

    // A product saved with a unit the list lacks (another program) brings it along; spelling and default come from the list
    const odd = await fresh("صنف بوحدة جديدة", { unit: " لفة " }), spelled = await fresh("صنف بوحدة مكتوبة", { unit: "متر  مربع" }), none = await fresh("صنف بلا وحدة", { unit: undefined });
    const units = (await Promise.all([odd, spelled, none].map((id) => B.req("GET", `/api/products/${id}`, { token: t })))).map((r) => r.json?.unit);
    const wrong = await B.req("POST", "/api/products", { token: t, body: { name: "صنف بوحدة خاطئة", unit: { a: 1 } } });
    check(units.join() === "لفة,متر مربع,قطعة" && Boolean(await unit("لفة")) && wrong.status === 400, g, "SCN-22e every unit in use is on the list", `${units.join()}; nonsense unit: ${answer(wrong)}`);

    await must(put(kilo.id, { name: "كيلو جرام" }), "the usual name back");
    await B.req("DELETE", `/api/stocktaking/${count.id}`, { token: t });
  }

  // ── The dollar: stock and new sales follow it, everything already recorded keeps its own day ──
  const rateNow = async () => Number((await B.q("SELECT usd_exchange_rate AS r FROM company_settings WHERE id = 1"))[0].r);
  const setRate = (rate) => must(B.req("POST", "/api/settings/exchange-rate", { token: t, body: { rate, syncProducts: true } }), `dollar ${rate}`);
  const row = async (sql, args) => (await B.q(sql, args))[0];
  const get = (url) => must(B.req("GET", url, { token: t }), url);

  // SCN-23: many changes in one day
  {
    const start = await rateNow();
    const pid = await fresh("صنف بالدولار", { costUsd: 1.37, costLyd: round2(1.37 * start), sellPriceUsd: 2.11, sellPriceLyd: round2(2.11 * start), stock: 100 });
    const pack = await must(B.req("POST", `/api/products/${pid}/packagings`, { token: t, body: { packageName: "كرتونة 12", barcode: "6299000000413", containedUnits: 12, salePriceLyd: round2(24 * start) } }), "carton");
    const cid = await freshCustomer("عميل آجل بالدولار"), sid = await freshSupplier("مورد آجل بالدولار");
    await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: cid, paidLyd: 0, items: [{ productId: pid, quantity: 10, unitPriceLyd: round2(2.11 * start) }] } }), "sale on credit");
    await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 10, unitCost: 1.37, costCurrency: "USD" }] } }), "purchase on credit");
    await must(B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: 40, paymentMethod: "CASH" } }), "part of the debt");
    const OLD = ["invoices", "invoice_items", "invoice_payments", "invoice_returns", "purchases", "purchase_items", "customer_payments", "supplier_payments", "expenses", "transactions", "stock_movements"];
    const old = async () => JSON.stringify(await Promise.all(OLD.map((x) => B.q(`SELECT * FROM ${x} ORDER BY id`))));
    const strip = (v) => JSON.stringify(v, (k, x) => (k === "usdRate" ? undefined : x));
    const year = `startDate=2000-01-01&endDate=2099-12-31&from=2000-01-01&to=2099-12-31`;
    const asked = ["/api/customers", "/api/suppliers", "/api/reports/debt-ageing", "/api/reports/supplier-ageing", "/api/finance/customer-debts", `/api/customers/${cid}/statement`, `/api/suppliers/${sid}/statement`, `/api/reports/pnl?${year}`, `/api/reports/tax-register?${year}`, `/api/finance/cash-flow?${year}`, "/api/finance/yearly-report", "/api/finance/monthly-report", `/api/finance/profit-report?${year}`, "/api/register/preview", "/api/dashboard/stats"];
    const answers = async () => Promise.all(asked.map(async (u) => strip(await get(u))));
    const rows0 = await old(), said0 = await answers();
    const bad = [];
    for (const rate of [7.05, 7.4, 6.93, 8.18, 8.17, 9.99, 7.31, 10.45, start]) {
      await setRate(rate);
      const p = await row("SELECT sell_price_lyd s, cost_lyd c FROM products WHERE id = ?", [pid]), k = await row("SELECT sale_price_lyd s FROM product_packagings WHERE id = ?", [pack.id]);
      if (!approx(p.s, round2(2.11 * rate + 1e-9)) || !approx(p.c, round2(1.37 * rate + 1e-9)) || !approx(k.s, round2(24 * rate + 1e-9))) bad.push(`${rate}: price ${p.s}, cost ${p.c}, carton ${k.s}`);
      if ((await old()) !== rows0) bad.push(`${rate}: an old row changed`);
      const said = await answers(); said.forEach((x, i) => x !== said0[i] && bad.push(`${rate}: ${asked[i]} answers differently`));
    }
    check(!bad.length, g, "SCN-23 nine dollar changes in a day: prices, costs and cartons follow each one, old sales, debts and reports do not move", bad.slice(0, 6).join(" || "));
    const ageing = (await get("/api/reports/debt-ageing")).customers.find((c) => c.customerId === cid), page = (await get("/api/finance/customer-debts")).customers.find((c) => c.id === cid);
    const owed = round2(10 * round2(2.11 * start)) - 40;
    check(approx(ageing.totalLyd, owed) && approx(ageing.totalUsd, owed / start, 0.011) && approx(page.debtUsd, owed / start, 0.011), g, "SCN-23b what a customer owes in dollars counts what was paid since, at the dollar of the sale", `owes ${owed} LYD at ${start}: ageing $${ageing.totalUsd}, debts page $${page.debtUsd}`);
    const sale = async (rate) => { await setRate(rate); const s = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: round2(2.11 * rate), items: [{ productId: pid, quantity: 1, unitPriceLyd: round2(2.11 * rate) }] } }), "sale"); return row("SELECT i.exchange_rate r, ii.unit_price_usd u, ii.unit_cost_lyd c FROM invoices i JOIN invoice_items ii ON ii.invoice_id = i.id WHERE i.id = ?", [s.id]); };
    const a = await sale(8.2), b = await sale(8.6);
    check(a.r === 8.2 && b.r === 8.6 && approx(a.u, 2.11, 0.001) && approx(b.u, 2.11, 0.001) && approx(a.c, round2(1.37 * 8.2)) && approx(b.c, round2(1.37 * 8.6)), g, "SCN-23c two sales on the same day keep the two different dollars of their moments", JSON.stringify([a, b]));
    await setRate(start);
  }

  // SCN-23d: a sale priced with the dollar of a moment ago is not issued; quantity prices typed in dinars follow too
  {
    const start = await rateNow(), pid = await fresh("صنف سلة مفتوحة", { costUsd: 1, costLyd: start, sellPriceUsd: 2, sellPriceLyd: round2(2 * start) }), n0 = (await B.q("SELECT COUNT(*) n FROM invoices"))[0].n;
    await must(B.req("PUT", `/api/products/${pid}/tiers`, { token: t, body: { tiers: [{ minQty: 10, priceLyd: round2(1.8 * start) }] } }), "quantity price");
    const body = (rate, price) => ({ customerId: ctx.walkinId, paidLyd: price, exchangeRate: rate, items: [{ productId: pid, quantity: 1, unitPriceLyd: price }] });
    await setRate(9.5);
    const late = await B.req("POST", "/api/invoices", { token: t, body: body(start, round2(2 * start)) }), n1 = (await B.q("SELECT COUNT(*) n FROM invoices"))[0].n, now = await B.req("POST", "/api/invoices", { token: t, body: body(9.5, 19) });
    const tier = (await row("SELECT price_lyd p FROM product_price_tiers WHERE product_id = ?", [pid])).p, phone = (await get(`/api/mobile/catalog-lookup?q=&limit=1&ids=${pid},999999`)).products;
    await setRate(start);
    check(late.status === 409 && late.json?.code === "RATE_CHANGED" && n1 === n0 && now.status === 201 && approx(tier, 17.1) && phone.length === 1 && phone[0].sellPriceLyd === 19, g, "SCN-23d a sale with the old dollar is refused and saved nowhere, with the new one it goes through", `old dollar ${brief(late)}; new ${now.status}; price from 10 pieces ${tier}; phone ${JSON.stringify(phone.map((p) => [p.id, p.sellPriceLyd]))}`);
  }

  // SCN-23e: rounding 371.01 off to 371 works, whatever the lines add up to one by one
  {
    const a = await fresh("صنف كسور", { unit: "متر", sellPriceLyd: 8.53, stock: 300 }), b = await fresh("صنف كسور 2", { unit: "متر", sellPriceLyd: 4.11, stock: 300 }), bad = [];
    for (const [x, y] of [[7.5, 2.5], [0.5, 1.5], [3.5, 0.5], [1.5, 4.5], [9.5, 6.5]]) {
      const items = [{ productId: a, quantity: x, unitPriceLyd: 8.53 }, { productId: b, quantity: y, unitPriceLyd: 4.11 }], sub = round2(x * 8.53 + y * 4.11);
      for (const off of [0.01, 0.02, 0.5]) { const due = round2(sub - off), r = await B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: due, discountMode: "lyd", invoiceDiscountLyd: off, items } }); if (r.status !== 201 || !approx(r.json.totalLyd, due, 0.0001)) bad.push(`${sub} less ${off}: ${r.status} ${r.json?.totalLyd ?? r.json?.error}`); }
    }
    check(!bad.length, g, "SCN-23e a discount of one piastre is given", bad.slice(0, 3).join(" || "));
  }

  // SCN-24: shipping stays in the cost when the dollar moves
  {
    const start = await rateNow(), sid = await freshSupplier("مورد شحن"), pid = await fresh("صنف بشحن", { stock: 0, costUsd: 10, costLyd: 10 * start, sellPriceUsd: 15, sellPriceLyd: 15 * start });
    const p = await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 0, items: [{ productId: pid, quantity: 10, unitCost: 10, costCurrency: "USD" }] } }), "purchase");
    await must(B.req("POST", `/api/purchases/${p.id}/landed-costs`, { token: t, body: { amountLyd: 20 * start, allocationMethod: "by_value", vaultId: 1, costType: "شحن" } }), "shipping");
    const before = (await row("SELECT cost_lyd c FROM products WHERE id = ?", [pid])).c;
    await setRate(round2(start * 1.5));
    const after = (await row("SELECT cost_lyd c FROM products WHERE id = ?", [pid])).c;
    await setRate(start);
    const tx = await row("SELECT amount_usd u, exchange_rate r FROM transactions WHERE description LIKE '%Landed Cost%' ORDER BY id DESC LIMIT 1", []);
    check(approx(before, 12 * start) && approx(after, 12 * round2(start * 1.5), 0.02) && approx(tx.u, 20, 0.01) && tx.r === start, g, "SCN-24 shipping added to a purchase stays in the item's cost after a dollar change", `10 $ + 2 $ shipping: ${before} at ${start}, ${after} at ${round2(start * 1.5)}; paid $${tx.u} at ${tx.r}`);
  }

  // SCN-25: a payment to an importer keeps the dollar of its day, although the screen sends no dollars
  {
    const start = await rateNow(), sid = await freshSupplier("مورد سعر اليوم");
    await setRate(9.72);
    await must(B.req("POST", `/api/suppliers/${sid}/payments`, { token: t, body: { amountLyd: 972, amountUsd: 0, paymentMethod: "CASH", description: "" } }), "payment");
    const pay = await row("SELECT amount_usd u, exchange_rate r FROM supplier_payments WHERE supplier_id = ?", [sid]), tx = await row("SELECT amount_usd u, exchange_rate r FROM transactions ORDER BY id DESC LIMIT 1", []);
    const pid = await fresh("صنف دفع زائد", { stock: 0 });
    await must(B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, paidLyd: 197.2, items: [{ productId: pid, quantity: 10, unitCost: 10, costCurrency: "LYD" }] } }), "purchase paid 97.2 too much");
    const extra = await row("SELECT amount_usd u, exchange_rate r FROM supplier_payments WHERE supplier_id = ? ORDER BY id DESC LIMIT 1", [sid]);
    await setRate(start);
    check(approx(extra.u, 10) && extra.r === 9.72, g, "SCN-25b money paid above a purchase keeps the dollar of its day too", JSON.stringify(extra));
    check(approx(pay.u, 100) && pay.r === 9.72 && approx(tx.u, 100) && tx.r === 9.72, g, "SCN-25 972 LYD paid to an importer at 9.72 is saved as 100 $ at 9.72", JSON.stringify({ pay, tx }));
  }

  // SCN-26: a salary advance is a salary expense, once, and cancelling it takes the expense away
  {
    const e = Number((await must(B.req("POST", "/api/salaries/employees", { token: t, body: { name: "موظف سلفة", position: "-", monthlySalaryLyd: 1000 } }), "employee")).id), today = new Date().toLocaleDateString("en-CA"), month = today.slice(0, 7);
    const sums = async () => { const p = (await get(`/api/reports/pnl?startDate=${today}&endDate=${today}`)).current, c = await get(`/api/finance/cash-flow?startDate=${today}&endDate=${today}`), f = await get("/api/finance/summary"); return { salaries: p.expensesByCategory.find((x) => x.category === "رواتب")?.totalLyd ?? 0, flow: c.netCashFlowLyd, cash: f.netLyd, vaults: await lyd() }; };
    const s0 = await sums(), adv = await must(B.req("POST", "/api/salaries/advances", { token: t, body: { employeeId: e, type: "advance", amountLyd: 300, payrollMonth: month, vaultId: 1 } }), "advance"), s1 = await sums();
    await must(B.req("DELETE", `/api/salaries/advances/${adv.id}`, { token: t }), "cancel"); const s2 = await sums();
    await must(B.req("POST", "/api/salaries/advances", { token: t, body: { employeeId: e, type: "advance", amountLyd: 300, payrollMonth: month, vaultId: 1 } }), "advance again"); await must(B.req("POST", "/api/salaries/pay", { token: t, body: { employeeId: e, paymentMonth: month, vaultId: 1 } }), "payday"); const s3 = await sums();
    const d = (a, b) => Object.keys(a).map((k) => round2(b[k] - a[k])).join("/");
    check(d(s0, s1) === "300/-300/-300/-300" && d(s0, s2) === "0/0/0/0" && d(s0, s3) === "1000/-1000/-1000/-1000", g, "SCN-26 a 1000 salary with a 300 advance costs 1000 in the profit, and the cash counts it once", `salary expense/cash flow/net cash/vaults after the advance ${d(s0, s1)}, cancelled ${d(s0, s2)}, after payday ${d(s0, s3)}`);
    const left = await get("/api/salaries/summary"); const unpaid = (await B.q("SELECT COUNT(*) n FROM employees e WHERE is_active = 1 AND NOT EXISTS (SELECT 1 FROM salary_payments p WHERE p.employee_id = e.id AND p.payment_month = ?)", [month]))[0].n;
    check(unpaid > 0 || approx(left.remainingThisMonth, 0), g, "SCN-26b nothing is left to pay once every salary is paid", `remaining ${left.remainingThisMonth}, unpaid employees ${unpaid}`);
  }

  // SCN-27: card and transfer money is in its bank account, not in the drawer or the safe
  {
    const pid = await fresh("صنف بطاقة"), cid = await freshCustomer("عميل حوالة"), v = async () => [await vault(1), await vault(3), await vault(4)], d = (a, b) => a.map((x, i) => round2(b[i] - x)).join("/");
    const v0 = await v(), card = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 20, paymentMethod: "BANK_CARD", items: [{ productId: pid, quantity: 2, unitPriceLyd: 10 }] } }), "card sale"), v1 = await v();
    await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: cid, paidLyd: 0, items: [{ productId: pid, quantity: 3, unitPriceLyd: 10 }] } }), "credit"); await must(B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: 30, paymentMethod: "BANK_TRANSFER" } }), "transfer"); const v2 = await v();
    await must(B.req("DELETE", `/api/invoices/${card.id}`, { token: t }), "delete the card sale"); const v3 = await v();
    check(d(v0, v1) === "0/20/0" && d(v1, v2) === "0/0/30" && d(v2, v3) === "0/-20/0", g, "SCN-27 a card sale fills the card account, a transferred debt the transfer account, and deleting the sale takes it back", `safe/cards/transfers: card sale ${d(v0, v1)}, transfer ${d(v1, v2)}, sale deleted ${d(v2, v3)}`);
  }

  // SCN-28: cash typed by hand moves the chosen safe; «عجز كاشير» is money out
  {
    const v0 = await vault(1), c0 = (await get("/api/finance/summary")).netLyd;
    for (const [type, amount] of [["IN", 500], ["OUT", 120], ["عجز كاشير", 30]]) await must(B.req("POST", "/api/finance/transactions", { token: t, body: { type, amount, currency: "LYD", description: "حركة يدوية" } }), type);
    check(approx((await vault(1)) - v0, 350) && approx((await get("/api/finance/summary")).netLyd - c0, 350), g, "SCN-28 500 in, 120 out and 30 missing change the main safe and the net cash by 350", `safe ${round2((await vault(1)) - v0)}`);
    const bad = await B.req("POST", "/api/finance/transactions", { token: t, body: { type: "IN", amount: 5, currency: "LYD", vaultId: 9999 } }); check(bad.status === 400, g, "SCN-28b an unknown safe is refused", brief(bad));
  }

  // SCN-29: what other documents do to the drawer during a shift is not the cashier's shortage
  {
    const cashier = await createUser(B, t, "drawer_shift", ["sales", "register", "can_delete_invoice"]), owner = (await createUser(B, t, "drawer_owner", [], { role: "admin" })).token, pid = await fresh("صنف درج", { stock: 200 }); // an owner without a shift of their own
    const open = async (f) => (await must(B.req("POST", "/api/register/sessions/open", { token: cashier.token, body: { openingFloatLyd: f } }), "open")).session.id;
    const sell = (n) => must(B.req("POST", "/api/invoices", { token: cashier.token, body: { customerId: ctx.walkinId, paidLyd: n * 10, items: [{ productId: pid, quantity: n, unitPriceLyd: 10 }] } }), "sale");
    const first = await open(0), old = await sell(7); await must(B.req("POST", `/api/register/sessions/${first}/close`, { token: cashier.token, body: { countedCashLyd: 70 } }), "close");
    const v0 = await vault(2), second = await open(100); await sell(9); const today = await sell(4); const day = new Date().toLocaleDateString("en-CA"), flow0 = (await get(`/api/finance/cash-flow?startDate=${day}&endDate=${day}`)).netCashFlowLyd;
    await must(B.req("DELETE", `/api/invoices/${old.id}`, { token: owner }), "delete yesterday's sale"); await must(B.req("DELETE", `/api/invoices/${today.id}`, { token: owner }), "delete today's sale");
    await must(B.req("POST", "/api/finance/expenses", { token: owner, body: { description: "قهوة", amountLyd: 6, category: "ضيافة", vaultId: 2 } }), "coffee from the drawer"); await must(B.req("POST", "/api/finance/vaults/transfer", { token: owner, body: { fromVaultId: 2, toVaultId: 1, amount: 15, currency: "LYD" } }), "cash to the safe");
    const flow1 = (await get(`/api/finance/cash-flow?startDate=${day}&endDate=${day}`)).netCashFlowLyd, moved = (await vault(2)) - v0, closed = await must(B.req("POST", `/api/register/sessions/${second}/close`, { token: cashier.token, body: { countedCashLyd: round2(100 + moved) } }), "close");
    check(approx(moved, 90 - 70 - 6 - 15) && approx(closed.session.differenceLyd, 0) && approx(flow1 - flow0, -70 - 40 - 6), g, "SCN-29 deleting an older cash sale, an expense and a transfer out of the drawer leave the cashier exactly right", `drawer moved ${round2(moved)}, expected ${closed.session.expectedCashLyd}, difference ${closed.session.differenceLyd}; cash flow ${round2(flow1 - flow0)}`);
  }

  // SCN-30: a carton counts as the pieces inside it
  {
    const pid = await fresh("صنف كرتون تقرير", { stock: 300 }), pk = await must(B.req("POST", `/api/products/${pid}/packagings`, { token: t, body: { packageName: "كرتونة 24", barcode: "6299000000420", containedUnits: 24, salePriceLyd: 200 } }), "carton");
    const inv = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 630, items: [{ productId: pid, quantity: 3, unitPriceLyd: 200, packagingId: pk.id }, { productId: pid, quantity: 3, unitPriceLyd: 10 }] } }), "sale"), line = (await get(`/api/invoices/${inv.id}`)).items.find((x) => x.packagingId);
    await must(B.req("POST", `/api/invoices/${inv.id}/returns`, { token: t, body: { items: [{ itemId: line.id, returnQty: 1 }] } }), "return a carton"); const day = new Date().toLocaleDateString("en-CA"), item = (await get(`/api/reports/profit-by-item?from=${day}&to=${day}`)).items.find((x) => x.productId === pid), list = (await get(`/api/finance/daily-report?date=${day}`)).itemsSold.find((x) => x.productName === "صنف كرتون تقرير");
    await must(B.req("PUT", `/api/products/${pid}`, { token: t, body: { minStock: 1000 } }), "needs ordering"); const order = (await get("/api/reports/reorder?days=30")).suggestions.find((x) => x.productId === pid);
    check(approx(item.quantity, 51) && approx(list.quantity, 51) && approx(order.soldInPeriod, 51), g, "SCN-30 3 cartons of 24 and 3 pieces, one carton back, are 51 pieces in every report", `item report ${item.quantity}, day ${list.quantity}, to order ${order.soldInPeriod}`);
  }

  // SCN-31: scrapped goods in dollars, and no cash leaves for them
  {
    const start = await rateNow(), pid = await fresh("صنف تالف", { costUsd: 10, costLyd: 10 * start }), c0 = (await get("/api/finance/summary")).netLyd;
    await must(B.req("POST", "/api/scraps", { token: t, body: { productId: pid, warehouseId: 1, quantity: 2, reason: "DAMAGED" } }), "scrap"); const e = await row("SELECT amount_usd u, exchange_rate r FROM expenses WHERE category = 'خسائر وتوالف' ORDER BY id DESC LIMIT 1", []);
    check(approx(e.u, 20) && e.r === start && approx((await get("/api/finance/summary")).netLyd, c0), g, "SCN-31 two items of 10 $ thrown away are a loss of 20 $ and no cash", JSON.stringify(e));
  }

  // SCN-32: the profit statement answers for the dates it was asked, and compares with a time of the same length
  {
    const day = new Date().toLocaleDateString("en-CA"), a = await get(`/api/reports/pnl?from=${day}&to=${day}`), b = await get("/api/reports/pnl?from=2001-03-01&to=2001-03-31");
    check(a.current.startDate === day && a.current.endDate === day && a.current.netRevenueLyd > 0 && b.current.netRevenueLyd === 0 && b.prior.startDate === "2001-01-29" && b.prior.endDate === "2001-02-28", g, "SCN-32 the dates chosen on the profit page reach the server", `${a.current.startDate}..${a.current.endDate}; before March 2001: ${b.prior.startDate}..${b.prior.endDate}`);
  }

  // SCN-33: thousands of old sales must not slow the next one: a sale writes its own rows, not all older ones
  {
    const pid = await fresh("صنف سرعة", { stock: 500 });
    await B.q("PRAGMA busy_timeout = 8000");
    await B.q(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < 4000) INSERT INTO invoices (created_at, customer_id, total_lyd, total_usd, paid_lyd, paid_usd, exchange_rate, payment_method, status, type) SELECT '2020-06-01T10:00:00.000Z', ${ctx.walkinId}, 20, 2, 20, 2, 10, 'CASH', 'PAID', 'Standard' FROM k`);
    const ms = []; for (let i = 0; i < 9; i++) { const t0 = performance.now(); await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 10, items: [{ productId: pid, quantity: 1, unitPriceLyd: 10 }] } }), "sale"); ms.push(performance.now() - t0); }
    await B.q("DELETE FROM invoices WHERE created_at = '2020-06-01T10:00:00.000Z'"); ms.sort((x, y) => x - y);
    check(ms[4] < 120, g, "SCN-33 a sale stays fast with 4,000 old sales behind it", `half of the sales took more than ${Math.round(ms[4])} ms`);
    const cid = await freshCustomer("عميل حالات"), ids = []; for (const paid of [0, 4, 0, 10]) ids.push((await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: cid, paidLyd: paid, items: [{ productId: pid, quantity: 1, unitPriceLyd: 10 }] } }), "sale")).id);
    const state = async () => (await B.q(`SELECT status FROM invoices WHERE id IN (${ids.join(",")}) ORDER BY id`)).map((x) => x.status).join(); const a = await state(); await must(B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: 13, paymentMethod: "CASH" } }), "pays 13"); const b = await state(); await must(B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: 13, paymentMethod: "CASH" } }), "pays the rest"); const c = await state();
    check(a === "UNPAID,PARTIAL,UNPAID,PAID" && b === "PAID,PARTIAL,UNPAID,PAID" && c === "PAID,PAID,PAID,PAID", g, "SCN-33b payments still mark the oldest sales as paid first", `${a} -> ${b} -> ${c}`);
  }
}

// ───────────────────────────── B2: seeded random sequence ─────────────────────────────
async function randomSequence(B, ctx) {
  const rng = ctx.rng;
  const t = ctx.token;
  const agg = new Agg("sequence");
  const rejectAgg = new Agg("sequence:unexpected-rejections");
  const pickInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const opCounts = new Map();
  let frozenChecks = 0;

  const productRows = async () => B.q("SELECT id, unit, sell_price_lyd, min_sell_price_lyd, parent_product_id FROM products");
  const whStock = async (w) => new Map((await B.q("SELECT product_id, stock FROM warehouse_stock WHERE warehouse_id = ?", [w])).map((r) => [Number(r.product_id), Number(r.stock)]));
  const isWhole = (unit) => !["متر", "كيلو جرام"].includes(unit);
  const qtyFor = (unit, avail, max = 5) => {
    if (isWhole(unit)) return Math.min(Math.floor(avail), pickInt(1, max));
    return Math.min(Math.floor(avail * 4) / 4, pickInt(1, max * 4) / 4);
  };
  const ledgerProducts = new Set(ctx.products.map((p) => p.id));

  async function buildLines(w, maxLines = 3, packagingOk = true) {
    const prods = (await productRows()).filter((p) => ledgerProducts.has(Number(p.id)) || Number(p.id) === ctx.childProduct);
    const stock = await whStock(w);
    const lines = [];
    const used = new Set();
    const n = pickInt(1, maxLines);
    for (let i = 0; i < n * 3 && lines.length < n; i++) {
      const p = pick(prods);
      const pid = Number(p.id);
      if (used.has(pid)) continue;
      const avail = stock.get(pid) ?? 0;
      if (packagingOk && pid === ctx.pkg.productId && avail >= 24 && rng() < 0.35) {
        lines.push({ productId: pid, quantity: pickInt(1, 2), unitPriceLyd: ctx.pkg.price, packagingId: ctx.pkg.id, containedUnits: ctx.pkg.units, unit: p.unit });
        used.add(pid);
        continue;
      }
      const q = qtyFor(p.unit, avail);
      if (!(q > 0)) continue;
      lines.push({ productId: pid, quantity: q, unitPriceLyd: Number(p.sell_price_lyd), unit: p.unit });
      used.add(pid);
    }
    return lines;
  }
  const units = (l) => l.quantity * (l.containedUnits ?? 1);
  const stockExp = (w, lines, sign) => {
    const stock = new Map();
    const wh = new Map();
    for (const l of lines) {
      addTo(stock, l.productId, sign * units(l));
      addTo(wh, `${w}:${l.productId}`, sign * units(l));
    }
    return { stock, wh };
  };
  const strip = (lines) => lines.map(({ unit, ...l }) => l);

  const OPS_MENU = [
    ["sale.cash", 12], ["sale.credit", 9], ["sale.card", 4], ["sale.split", 4], ["sale.discount", 5],
    ["quote", 5], ["quote.convert", 5], ["return.partial", 6], ["return.full", 3], ["invoice.delete", 3],
    ["customer.payment", 6], ["customer.payment.delete", 2], ["purchase", 6], ["supplier.payment", 4],
    ["purchase.return", 3], ["purchase.delete", 2], ["supplier.payment.delete", 1], ["transfer", 4],
    ["scrap", 2], ["unpack", 2], ["stocktake", 2], ["advance", 3], ["payroll", 2], ["payroll.delete", 1],
    ["advance.delete", 1], ["vault.transfer", 3], ["expense", 3], ["expense.delete", 1], ["rate.change", 1],
    ["cash.move", 2], ["landed.cost", 1],
  ];
  const totalWeight = OPS_MENU.reduce((s, [, w]) => s + w, 0);
  const chooseOp = () => {
    let x = rng() * totalWeight;
    for (const [name, w] of OPS_MENU) if ((x -= w) < 0) return name;
    return OPS_MENU[0][0];
  };
  // Business refusals an operation may legitimately get (PURCHASE_HAS_LANDED_COSTS: freight already spread into costs)
  const OK_REJECT = new Set(["CREDIT_LIMIT", "INSUFFICIENT_STOCK", "MIN_PRICE_EXCEEDED", "WALKIN_MUST_PAY", "PURCHASE_HAS_LANDED_COSTS", "CARRY_ALREADY_SETTLED", "PURCHASE_CREDIT_SPENT", "PAYMENT_CREDIT_SPENT"]);

  const impl = {
    async "sale.cash"() {
      const w = rng() < 0.8 ? 1 : ctx.wh2;
      const lines = await buildLines(w);
      if (!lines.length) return { skip: true };
      const customerId = rng() < 0.7 ? ctx.walkinId : pick(ctx.customers);
      const gross = round2(lines.reduce((s, l) => s + l.quantity * l.unitPriceLyd, 0));
      const res = await B.req("POST", "/api/invoices", { token: t, body: { customerId, warehouseId: w, paidLyd: gross + 5, paymentMethod: "CASH", items: strip(lines) } });
      if (res.status === 201) {
        agg.add("sale: invoice total = SUM(qty x price)", approx(res.json.totalLyd, gross), `invoice #${res.json.id} total=${res.json.totalLyd} expected=${gross}`);
        ctx.cashIn.set(Number(res.json.id), Number(res.json.paidLyd));
      }
      return { res, exp: { cash: res.json?.paidLyd ?? 0, ...stockExp(w, lines, -1) } };
    },
    async "sale.credit"() {
      const w = rng() < 0.85 ? 1 : ctx.wh2;
      const lines = await buildLines(w);
      if (!lines.length) return { skip: true };
      const gross = round2(lines.reduce((s, l) => s + l.quantity * l.unitPriceLyd, 0));
      const paid = pick([0, 0, round2(gross * 0.3), round2(gross * 0.5)]);
      const res = await B.req("POST", "/api/invoices", { token: t, body: { customerId: pick(ctx.customers), warehouseId: w, paidLyd: paid, paymentMethod: "CASH", items: strip(lines) } });
      if (res.status === 201) ctx.cashIn.set(Number(res.json.id), Number(res.json.paidLyd));
      return { res, exp: { cash: res.json?.paidLyd ?? 0, ...stockExp(w, lines, -1) } };
    },
    async "sale.card"() {
      const lines = await buildLines(1);
      if (!lines.length) return { skip: true };
      const gross = round2(lines.reduce((s, l) => s + l.quantity * l.unitPriceLyd, 0));
      const res = await B.req("POST", "/api/invoices", { token: t, body: { customerId: rng() < 0.5 ? ctx.walkinId : pick(ctx.customers), paidLyd: gross, paymentMethod: pick(["BANK_CARD", "BANK_TRANSFER"]), items: strip(lines) } });
      if (res.status === 201) ctx.cashIn.set(Number(res.json.id), res.json.paidLyd); // into its bank account
      return { res, exp: { cash: res.json?.paidLyd ?? 0, vaults: { 2: 0 }, ...stockExp(1, lines, -1) } };
    },
    async "sale.split"() {
      const lines = await buildLines(1, 2, false);
      if (!lines.length) return { skip: true };
      const total = round2(lines.reduce((s, l) => s + l.quantity * l.unitPriceLyd, 0));
      const cash = round2(total * pick([0.25, 0.5, 0.75]));
      const card = round2(total - cash);
      const res = await B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, items: strip(lines), payments: [{ paymentMethod: "CASH", amountLyd: cash }, { paymentMethod: "BANK_CARD", amountLyd: card, referenceNumber: "RB-1" }] } });
      if (res.status === 201) ctx.cashIn.set(Number(res.json.id), total); // cash in the drawer, the rest in its bank account
      return { res, exp: { cash: res.status === 201 ? total : 0, ...stockExp(1, lines, -1) } };
    },
    async "sale.discount"() {
      const lines = await buildLines(1, 3, false);
      if (!lines.length) return { skip: true };
      const gross = round2(lines.reduce((s, l) => s + l.quantity * l.unitPriceLyd, 0));
      const pct = rng() < 0.5;
      const discount = pct ? pickInt(1, 10) : Math.min(round2(gross * 0.08), pickInt(1, 5));
      const expectedTotal = pct ? round2(gross - round2(gross * (discount / 100))) : round2(gross - discount);
      const res = await B.req("POST", "/api/invoices", {
        token: t,
        body: { customerId: ctx.walkinId, paidLyd: gross, paymentMethod: "CASH", items: strip(lines), ...(pct ? { discountMode: "pct", discountPct: discount } : { discountMode: "lyd", invoiceDiscountLyd: discount }) },
      });
      if (res.status === 201) {
        agg.add("discounted sale: total = gross - discount (pro-rata, penny exact)", approx(res.json.totalLyd, expectedTotal, 0.011), `invoice #${res.json.id} total=${res.json.totalLyd} expected=${expectedTotal}`);
        ctx.cashIn.set(Number(res.json.id), Number(res.json.paidLyd));
      }
      return { res, exp: { cash: res.json?.paidLyd ?? 0, ...stockExp(1, lines, -1) } };
    },
    async quote() {
      const lines = await buildLines(1, 3, false);
      if (!lines.length) return { skip: true };
      const res = await B.req("POST", "/api/invoices", { token: t, body: { customerId: rng() < 0.4 ? ctx.walkinId : pick(ctx.customers), type: "Proforma", items: strip(lines.map((l) => ({ ...l, quantity: l.quantity + (isWhole(l.unit) ? pickInt(0, 50) : 0) }))) } });
      if (res.status === 201) ctx.cashIn.set(Number(res.json.id), 0);
      return { res, exp: { cash: 0 } };
    },
    async "quote.convert"() {
      const quotes = await B.q("SELECT id, customer_id, total_lyd, warehouse_id FROM invoices WHERE type = 'Proforma'");
      if (!quotes.length) return { skip: true };
      const q = pick(quotes);
      const items = await B.q("SELECT product_id, quantity, contained_units FROM invoice_items WHERE invoice_id = ?", [q.id]);
      const walkin = Number(q.customer_id) === ctx.walkinId;
      const paid = walkin ? Number(q.total_lyd) + 1 : pick([0, round2(Number(q.total_lyd) / 2), Number(q.total_lyd)]);
      const res = await B.req("POST", `/api/invoices/${q.id}/convert`, { token: t, body: { paidLyd: paid, paymentMethod: "CASH" } });
      const stock = new Map();
      const wh = new Map();
      for (const it of items) {
        const u = Number(it.quantity) * (Number(it.contained_units) || 1);
        addTo(stock, Number(it.product_id), -u);
        addTo(wh, `${Number(q.warehouse_id) || 1}:${it.product_id}`, -u);
      }
      const paidNow = res.json?.paidLyd ?? 0;
      if (res.status === 200) ctx.cashIn.set(Number(q.id), Number(paidNow));
      return { res, exp: { cash: paidNow, stock, wh, note: `quote #${q.id} converted, paid ${paidNow} cash` } };
    },
    async "return.partial"() {
      return await doReturn(false);
    },
    async "return.full"() {
      return await doReturn(true);
    },
    async "invoice.delete"() {
      // Only documents this sequence created (their cash at creation is known)
      const invs = (await B.q("SELECT id, type, warehouse_id, paid_lyd FROM invoices")).filter((i) => ctx.cashIn.has(Number(i.id)));
      if (!invs.length) return { skip: true };
      const inv = pick(invs);
      const items = await B.q("SELECT product_id, quantity, returned_quantity, contained_units FROM invoice_items WHERE invoice_id = ?", [inv.id]);
      const refunds = Number((await B.q("SELECT COALESCE(SUM(refund_lyd), 0) AS r FROM invoice_returns WHERE invoice_id = ?", [inv.id]))[0].r);
      const res = await B.req("DELETE", `/api/invoices/${inv.id}`, { token: t });
      const stock = new Map();
      const wh = new Map();
      let cash = 0;
      if (inv.type !== "Proforma") {
        for (const it of items) {
          const u = (Number(it.quantity) - Number(it.returned_quantity)) * (Number(it.contained_units) || 1);
          addTo(stock, Number(it.product_id), u);
          addTo(wh, `${Number(inv.warehouse_id) || 1}:${it.product_id}`, u);
        }
        // The invoice never happened: undo the cash it brought in, net of the cash refunded on it
        cash = -((ctx.cashIn.get(Number(inv.id)) ?? 0) - refunds);
      }
      return { res, exp: { cash, stock, wh, note: `delete invoice #${inv.id} (${inv.type}), cash in ${ctx.cashIn.get(Number(inv.id)) ?? 0}, refunded ${round2(refunds)}` } };
    },
    async "customer.payment"() {
      const cid = pick(ctx.customers);
      const amount = round2(pickInt(500, 30000) / 100);
      const chosen = rng() < 0.5 ? pick([1, 2, 3, 4]) : undefined;
      const paymentMethod = pick(["CASH", "CASH", "Card", "BANK_TRANSFER"]);
      const vaultId = chosen ?? { CASH: 1, Card: 3, BANK_TRANSFER: 4 }[paymentMethod];
      const res = await B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: amount, paymentMethod, vaultId: chosen } });
      if (res.status === 201) ctx.custPayments.push({ id: Number(res.json.id), cid, amount, vaultId });
      return { res, exp: { cash: amount, vaults: { [vaultId]: amount } } };
    },
    async "customer.payment.delete"() {
      if (!ctx.custPayments.length) return { skip: true };
      const p = ctx.custPayments.splice(Math.floor(rng() * ctx.custPayments.length), 1)[0];
      const res = await B.req("DELETE", `/api/customers/${p.cid}/payments/${p.id}`, { token: t });
      return { res, exp: { cash: -p.amount, vaults: { [p.vaultId]: -p.amount } } };
    },
    async purchase() {
      const sid = pick(ctx.suppliers);
      const w = rng() < 0.75 ? 1 : ctx.wh2;
      const n = pickInt(1, 3);
      const items = [];
      for (let i = 0; i < n; i++) {
        const p = pick(ctx.products);
        const usd = rng() < 0.2;
        items.push({ productId: p.id, quantity: p.whole ? pickInt(1, 30) : pickInt(4, 80) / 4, unitCost: usd ? round2(pickInt(100, 4000) / 100) : round2(pickInt(100, 5000) / 100), costCurrency: usd ? "USD" : "LYD" });
      }
      const rate = Number((await B.q("SELECT usd_exchange_rate AS r FROM company_settings WHERE id = 1"))[0].r);
      const total = items.reduce((s, i) => s + i.quantity * (i.costCurrency === "USD" ? i.unitCost * rate : i.unitCost), 0);
      const paid = pick([0, 0, round2(total * 0.5), round2(total)]);
      const creditBefore = Number((await B.q("SELECT credit_lyd FROM suppliers WHERE id = ?", [sid]))[0].credit_lyd);
      const res = await B.req("POST", "/api/purchases", { token: t, body: { supplierId: sid, warehouseId: w, paidLyd: paid, items } });
      const stock = new Map();
      const wh = new Map();
      for (const i of items) {
        addTo(stock, i.productId, i.quantity);
        addTo(wh, `${w}:${i.productId}`, i.quantity);
      }
      if (res.status === 201) {
        const creditUsed = Math.max(0, Math.min(creditBefore, total - paid));
        ctx.purchases.set(Number(res.json.id), { cashAtCreation: paid, creditUsed, supplierId: sid });
      }
      return { res, exp: { cash: -paid, stock, wh } };
    },
    async "supplier.payment"() {
      const sid = pick(ctx.suppliers);
      const amount = round2(pickInt(1000, 60000) / 100);
      const res = await B.req("POST", `/api/suppliers/${sid}/payments`, { token: t, body: { amountLyd: amount, amountUsd: round2(amount / 7), paymentMethod: "Cash" } });
      if (res.status === 201) ctx.supPayments.push({ id: Number(res.json.id), sid, amount });
      return { res, exp: { cash: -amount, vaults: { 1: -amount } } };
    },
    async "supplier.payment.delete"() {
      if (!ctx.supPayments.length) return { skip: true };
      const p = ctx.supPayments.splice(Math.floor(rng() * ctx.supPayments.length), 1)[0];
      const res = await B.req("DELETE", `/api/suppliers/${p.sid}/payments/${p.id}`, { token: t });
      return { res, exp: { cash: p.amount, vaults: { 1: p.amount } } };
    },
    async "purchase.return"() {
      const rows = await B.q(`SELECT pi.id, pi.purchase_id, pi.product_id, pi.quantity - pi.returned_quantity AS left, p.warehouse_id
        FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id WHERE pi.quantity - pi.returned_quantity > 0`);
      if (!rows.length) return { skip: true };
      const r = pick(rows);
      const w = Number(r.warehouse_id) || 1;
      const avail = (await whStock(w)).get(Number(r.product_id)) ?? 0;
      const unit = (await B.q("SELECT unit FROM products WHERE id = ?", [r.product_id]))[0].unit;
      const qty = qtyFor(unit, Math.min(Number(r.left), avail), 10);
      if (!(qty > 0)) return { skip: true };
      const res = await B.req("POST", `/api/purchases/${r.purchase_id}/returns`, { token: t, body: { items: [{ purchaseItemId: r.id, qty }] } });
      return { res, exp: { cash: 0, stock: new Map([[Number(r.product_id), -qty]]), wh: new Map([[`${w}:${r.product_id}`, -qty]]) } };
    },
    async "purchase.delete"() {
      const ids = [...ctx.purchases.keys()];
      if (!ids.length) return { skip: true };
      const id = pick(ids);
      const pr = (await B.q("SELECT warehouse_id, paid_lyd FROM purchases WHERE id = ?", [id]))[0];
      if (!pr) {
        ctx.purchases.delete(id);
        return { skip: true };
      }
      const items = await B.q("SELECT product_id, quantity, returned_quantity FROM purchase_items WHERE purchase_id = ?", [id]);
      const w = Number(pr.warehouse_id) || 1;
      const avail = await whStock(w);
      const stock = new Map();
      const wh = new Map();
      for (const it of items) {
        const left = avail.get(Number(it.product_id)) ?? 0;
        const take = Math.min(Number(it.quantity) - Number(it.returned_quantity), left);
        avail.set(Number(it.product_id), left - take);
        addTo(stock, Number(it.product_id), -take);
        addTo(wh, `${w}:${it.product_id}`, -take);
      }
      const meta = ctx.purchases.get(id);
      // The cash handed over with the purchase comes back in full (the purchase and its returns are undone);
      // credit used and later supplier payments settled on it are not vault cash of this document
      const cash = Math.max(0, meta.cashAtCreation);
      const res = await B.req("DELETE", `/api/purchases/${id}`, { token: t });
      if (res.status === 200) ctx.purchases.delete(id);
      return { res, exp: { cash, stock, wh, note: `purchase #${id} paid_lyd=${pr.paid_lyd}, cash at creation ${meta.cashAtCreation}, credit used ${round2(meta.creditUsed)}` } };
    },
    async transfer() {
      const from = rng() < 0.5 ? 1 : ctx.wh2;
      const to = from === 1 ? ctx.wh2 : 1;
      const stock = await whStock(from);
      const prods = ctx.products.filter((p) => (stock.get(p.id) ?? 0) > 1);
      if (!prods.length) return { skip: true };
      const p = pick(prods);
      const qty = qtyFor(p.unit, stock.get(p.id), 20);
      if (!(qty > 0)) return { skip: true };
      const res = await B.req("POST", "/api/warehouses/transfers", { token: t, body: { fromWarehouseId: from, toWarehouseId: to, items: [{ productId: p.id, quantity: qty }] } });
      return { res, exp: { cash: 0, wh: new Map([[`${from}:${p.id}`, -qty], [`${to}:${p.id}`, qty]]) } };
    },
    async scrap() {
      const w = rng() < 0.7 ? 1 : ctx.wh2;
      const stock = await whStock(w);
      const prods = ctx.products.filter((p) => (stock.get(p.id) ?? 0) >= 1);
      if (!prods.length) return { skip: true };
      const p = pick(prods);
      const qty = qtyFor(p.unit, stock.get(p.id), 3);
      if (!(qty > 0)) return { skip: true };
      const res = await B.req("POST", "/api/scraps", { token: t, body: { productId: p.id, warehouseId: w, quantity: qty, reason: pick(["BREAKAGE", "EXPIRED", "THEFT"]) } });
      return { res, exp: { cash: 0, stock: new Map([[p.id, -qty]]), wh: new Map([[`${w}:${p.id}`, -qty]]) } };
    },
    async unpack() {
      const w = 1;
      const avail = (await whStock(w)).get(ctx.boxProduct) ?? 0;
      const n = Math.min(Math.floor(avail), pickInt(1, 2));
      if (n < 1) return { skip: true };
      const res = await B.req("POST", `/api/products/${ctx.boxProduct}/unpack`, { token: t, body: { warehouseId: w, packagesCount: n, piecesPerPackage: ctx.piecesPerBox, piecePriceLyd: 1.5, pieceCostLyd: 0.75 } });
      const stock = new Map([[ctx.boxProduct, -n]]);
      const wh = new Map([[`${w}:${ctx.boxProduct}`, -n]]);
      if (res.status === 200) {
        ctx.childProduct = Number(res.json.child.id);
        ledgerProducts.add(ctx.childProduct);
        addTo(stock, ctx.childProduct, n * ctx.piecesPerBox);
        addTo(wh, `${w}:${ctx.childProduct}`, n * ctx.piecesPerBox);
      }
      return { res, exp: { cash: 0, stock, wh } };
    },
    async stocktake() {
      const w = rng() < 0.7 ? 1 : ctx.wh2;
      const st = await B.req("POST", "/api/stocktaking", { token: t, body: { title: `جرد ${Date.now()}`, warehouseId: w } });
      if (st.status !== 201) return { res: st, exp: { cash: 0 } };
      const detail = await must(B.req("GET", `/api/stocktaking/${st.json.id}`, { token: t }), "stocktake detail");
      const stock = new Map();
      const wh = new Map();
      const n = pickInt(1, 3);
      for (let i = 0; i < n; i++) {
        const it = pick(detail.items);
        if (stock.has(Number(it.productId))) continue;
        const unit = (await B.q("SELECT unit FROM products WHERE id = ?", [it.productId]))[0].unit;
        const sys = Number(it.systemStock);
        const counted = Math.max(0, sys + (isWhole(unit) ? pickInt(-3, 3) : pickInt(-8, 8) / 4));
        const up = await B.req("PUT", `/api/stocktaking/${st.json.id}/items/${it.id}`, { token: t, body: { countedStock: counted } });
        if (up.status !== 200) return { res: up, exp: { cash: 0 } };
        if (counted !== sys) {
          stock.set(Number(it.productId), counted - sys);
          wh.set(`${w}:${it.productId}`, counted - sys);
        }
      }
      const res = await B.req("POST", `/api/stocktaking/${st.json.id}/apply`, { token: t });
      return { res, exp: { cash: 0, stock, wh } };
    },
    async advance() {
      const emp = pick(ctx.employees);
      const amount = pickInt(50, 400);
      const month = pick(ctx.months);
      const res = await B.req("POST", "/api/salaries/advances", { token: t, body: { employeeId: emp.id, type: pick(["advance", "advance", "deduction", "bonus"]), amountLyd: amount, payrollMonth: month, vaultId: 1 } });
      const row = res.json?.id ? (await B.q("SELECT type FROM salary_advances WHERE id = ?", [res.json.id]))[0] : null;
      const cash = row?.type === "advance" ? -amount : 0;
      return { res, exp: { cash, vaults: { 1: cash } } };
    },
    async payroll() {
      const emp = pick(ctx.employees);
      const month = pick(ctx.months);
      const paidAlready = (await B.q("SELECT COUNT(*) AS n FROM salary_payments WHERE employee_id = ? AND payment_month = ?", [emp.id, month]))[0].n;
      const pend = await B.q("SELECT type, SUM(amount_lyd) AS s FROM salary_advances WHERE employee_id = ? AND payroll_month = ? AND status = 'pending' GROUP BY type", [emp.id, month]);
      const sum = (ty) => Number(pend.find((r) => r.type === ty)?.s ?? 0);
      const net = Math.max(0, emp.salary + sum("bonus") - sum("advance") - sum("deduction"));
      const res = await B.req("POST", "/api/salaries/pay", { token: t, body: { employeeId: emp.id, paymentMonth: month, vaultId: 1 } });
      if (Number(paidAlready) > 0) {
        agg.add("payroll: paying the same month twice is refused", is4xx(res), `employee #${emp.id} ${month} -> ${res.status}`);
        return { res, exp: { cash: 0 }, expectReject: true };
      }
      if (res.status === 201) {
        agg.add("payroll: net = basic + bonuses - advances - deductions", approx(res.json.netPaidLyd, net), `employee #${emp.id} ${month} net=${res.json.netPaidLyd} expected=${net}`);
        ctx.payrolls.push({ id: Number(res.json.paymentId), net: Number(res.json.netPaidLyd) });
      }
      return { res, exp: { cash: -net, vaults: { 1: -net } } };
    },
    async "payroll.delete"() {
      if (!ctx.payrolls.length) return { skip: true };
      const p = ctx.payrolls.splice(Math.floor(rng() * ctx.payrolls.length), 1)[0];
      const res = await B.req("DELETE", `/api/salaries/payments/${p.id}`, { token: t });
      return { res, exp: { cash: p.net, vaults: { 1: p.net } } };
    },
    async "advance.delete"() {
      const rows = await B.q("SELECT id, type, amount_lyd, status, vault_id FROM salary_advances");
      if (!rows.length) return { skip: true };
      const a = pick(rows);
      const res = await B.req("DELETE", `/api/salaries/advances/${a.id}`, { token: t });
      if (a.status === "settled") {
        agg.add("advance: a settled advance cannot be deleted", is4xx(res), `advance #${a.id} -> ${res.status}`);
        return { res, exp: { cash: 0 }, expectReject: true };
      }
      const cash = a.type === "advance" && a.vault_id ? Number(a.amount_lyd) : 0;
      return { res, exp: { cash, vaults: a.vault_id ? { [a.vault_id]: cash } : {} } };
    },
    async "vault.transfer"() {
      const from = pickInt(1, 4);
      let to = pickInt(1, 4);
      if (to === from) to = (from % 4) + 1;
      const amount = pickInt(10, 300);
      const res = await B.req("POST", "/api/finance/vaults/transfer", { token: t, body: { fromVaultId: from, toVaultId: to, amount, currency: "LYD" } });
      return { res, exp: { cash: 0, vaults: { [from]: -amount, [to]: amount } } };
    },
    async expense() {
      const amount = round2(pickInt(500, 15000) / 100);
      const vaultId = pick([1, 1, 2, 3]);
      const res = await B.req("POST", "/api/finance/expenses", { token: t, body: { description: "مصروف تشغيلي", amountLyd: amount, category: pick(["كهرباء", "إيجار", "نثريات"]), vaultId } });
      if (res.status === 201) ctx.expenses.push({ id: Number(res.json.id), amount, vaultId });
      return { res, exp: { cash: -amount, vaults: { [vaultId]: -amount } } };
    },
    async "expense.delete"() {
      if (!ctx.expenses.length) return { skip: true };
      const e = ctx.expenses.splice(Math.floor(rng() * ctx.expenses.length), 1)[0];
      const res = await B.req("DELETE", `/api/finance/expenses/${e.id}`, { token: t });
      return { res, exp: { cash: e.amount, vaults: { [e.vaultId]: e.amount } } };
    },
    async "rate.change"() {
      const lines = await B.q(`SELECT ii.id, ii.unit_price_lyd, ii.unit_price_usd, ii.exchange_rate, ii.list_price_lyd, ii.unit_cost_lyd, ii.unit_cost_usd
        FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE i.type != 'Proforma'`);
      const invRates = await B.q("SELECT id, exchange_rate, total_lyd FROM invoices WHERE type != 'Proforma'");
      const rate = round2(6 + rng() * 4);
      const res = rng() < 0.5
        ? await B.req("PUT", "/api/settings", { token: t, body: { usd_exchange_rate: rate, syncProducts: true } })
        : await B.req("POST", "/api/settings/exchange-rate", { token: t, body: { rate } });
      if (res.status === 200) {
        const after = new Map((await B.q("SELECT id, unit_price_lyd, unit_price_usd, exchange_rate, list_price_lyd, unit_cost_lyd, unit_cost_usd FROM invoice_items")).map((r) => [Number(r.id), r]));
        let changed = 0;
        let example = "";
        for (const l of lines) {
          const a = after.get(Number(l.id));
          if (!a) continue;
          for (const k of ["unit_price_lyd", "unit_price_usd", "exchange_rate", "list_price_lyd", "unit_cost_lyd", "unit_cost_usd"]) {
            if (Number(a[k]) !== Number(l[k])) {
              changed++;
              if (!example) example = `line #${l.id} ${k} ${l[k]} -> ${a[k]}`;
            }
          }
        }
        agg.add("rate change: sold lines stay frozen (rule 4)", changed === 0, `${changed} frozen field(s) changed after the rate moved to ${rate}: ${example}`);
        const invAfter = new Map((await B.q("SELECT id, exchange_rate, total_lyd FROM invoices")).map((r) => [Number(r.id), r]));
        const movedInv = invRates.filter((i) => invAfter.has(Number(i.id)) && (Number(invAfter.get(Number(i.id)).exchange_rate) !== Number(i.exchange_rate) || Number(invAfter.get(Number(i.id)).total_lyd) !== Number(i.total_lyd)));
        agg.add("rate change: invoice rate and totals stay frozen", movedInv.length === 0, JSON.stringify(movedInv.slice(0, 3)));
        const usdProducts = await B.q("SELECT id, sell_price_usd, sell_price_lyd FROM products WHERE sell_price_usd > 0 AND id IN (" + ctx.products.map((p) => p.id).join(",") + ")");
        const notRepriced = usdProducts.filter((p) => !approx(p.sell_price_lyd, round2(Number(p.sell_price_usd) * rate), 0.011));
        agg.add("rate change: USD-priced products repriced (rule 5)", notRepriced.length === 0, `rate ${rate}: ${JSON.stringify(notRepriced.slice(0, 3))}`);
        frozenChecks++;
      }
      return { res, exp: { cash: 0 } };
    },
    async "cash.move"() {
      const sess = (await B.q("SELECT id, vault_id, status FROM pos_sessions WHERE id = ?", [ctx.session.id]))[0];
      if (sess.status !== "opened") return { skip: true };
      const amount = pickInt(5, 150);
      const type = rng() < 0.5 ? "IN" : "OUT";
      const res = await B.req("POST", `/api/register/sessions/${ctx.session.id}/cash-move`, { token: t, body: { type, amountLyd: amount, reason: "تغذية/سحب" } });
      const d = type === "IN" ? amount : -amount;
      return { res, exp: { cash: d, vaults: { [sess.vault_id]: d } } };
    },
    async "landed.cost"() {
      const ids = [...ctx.purchases.keys()];
      if (!ids.length) return { skip: true };
      const id = pick(ids);
      const amount = pickInt(10, 120);
      const res = await B.req("POST", `/api/purchases/${id}/landed-costs`, { token: t, body: { amountLyd: amount, allocationMethod: pick(["by_value", "by_quantity"]), vaultId: 1, costType: "شحن" } });
      return { res, exp: { cash: -amount, vaults: { 1: -amount } } };
    },
  };

  async function doReturn(full) {
    const rows = await B.q(`SELECT ii.id, ii.invoice_id, ii.product_id, ii.quantity - ii.returned_quantity AS left, ii.unit_price_lyd, ii.contained_units, i.warehouse_id, i.total_lyd, i.paid_lyd, p.unit
      FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id JOIN products p ON p.id = ii.product_id
      WHERE i.type != 'Proforma' AND ii.quantity - ii.returned_quantity > 0`);
    if (!rows.length) return { skip: true };
    const first = pick(rows);
    const lines = full ? rows.filter((r) => r.invoice_id === first.invoice_id) : [first];
    const req = [];
    for (const l of lines) {
      const left = Number(l.left);
      let q;
      if (full) q = left;
      else if (isWhole(l.unit) || Number(l.contained_units) > 1) q = Math.min(left, 1 + Math.floor(rng() * left));
      else q = Math.min(left, Math.max(0.25, Math.floor(left * rng() * 4) / 4));
      req.push({ itemId: Number(l.id), returnQty: q, l });
    }
    const value = round2(req.reduce((s, r) => s + r.returnQty * Number(r.l.unit_price_lyd), 0));
    const newTotal = Math.max(0, Number(first.total_lyd) - value);
    const newPaid = Math.min(Number(first.paid_lyd), newTotal);
    const refund = round2(Math.max(0, Number(first.paid_lyd) - newPaid));
    const res = await B.req("POST", `/api/invoices/${first.invoice_id}/returns`, { token: t, body: { items: req.map(({ itemId, returnQty }) => ({ itemId, returnQty })) } });
    if (res.status === 200) {
      agg.add("return: returned value = SUM(qty x frozen unit price)", approx(res.json.returnedValueLyd, value), `invoice #${first.invoice_id} value=${res.json.returnedValueLyd} expected=${value}`);
      agg.add("return: refund = paid above the new net total (rule 6)", approx(res.json.refundedLyd, refund), `invoice #${first.invoice_id} refund=${res.json.refundedLyd} expected=${refund}`);
    }
    const stock = new Map();
    const wh = new Map();
    for (const r of req) {
      const u = r.returnQty * (Number(r.l.contained_units) || 1);
      addTo(stock, Number(r.l.product_id), u);
      addTo(wh, `${Number(first.warehouse_id) || 1}:${r.l.product_id}`, u);
    }
    return { res, exp: { cash: -(res.json?.refundedLyd ?? refund), stock, wh, note: `return on invoice #${first.invoice_id}` } };
  }

  for (let i = 1; i <= OPS; i++) {
    const op = chooseOp();
    const before = await snapshot(B);
    let out;
    try {
      out = await impl[op]();
    } catch (err) {
      rec("fail", "sequence", `op #${i} ${op} threw inside the test harness`, String(err?.stack ?? err));
      continue;
    }
    if (out.skip) {
      opCounts.set(`${op} (skipped)`, (opCounts.get(`${op} (skipped)`) ?? 0) + 1);
      continue;
    }
    opCounts.set(op, (opCounts.get(op) ?? 0) + 1);
    const after = await snapshot(B);
    const res = out.res;
    agg.add(`${op}: no 5xx / hang`, !isCrash(res), `op #${i} -> ${brief(res)}`);
    let exp = out.exp;
    if (!res.ok) {
      const code = res.json?.code;
      if (!out.expectReject && !isCrash(res) && !(is4xx(res) && OK_REJECT.has(code))) {
        rejectAgg.add(`${op}: refused for a reason other than ${[...OK_REJECT].join("/")}`, false, `op #${i} -> ${brief(res)}`);
      }
      exp = { cash: 0 };
    }
    diffCheck(agg, op, before, after, exp);
    if (i % 75 === 0) {
      process.stdout.write(`    ... ${i}/${OPS} operations\n`);
      await runInvariants(B, t, `sequence@${i}`, { full: false });
    }
  }
  agg.flush();
  rejectAgg.flush("warn");
  const summary = [...opCounts.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(", ");
  rec("pass", "sequence", `executed ${OPS} seeded operations (seed ${SEED}); rate-change frozen checks: ${frozenChecks}`, summary);
  console.log(`    Operation mix: ${summary}`);
  randomSequence.mix = summary;
}

// ───────────────────────────── B4: concurrency ─────────────────────────────
async function concurrency(B, ctx) {
  const t = ctx.token;
  const g = "concurrency";
  const stockOf = async (pid) => Number((await B.q("SELECT stock FROM products WHERE id = ?", [pid]))[0].stock);
  const lyd = async () => Number((await B.q("SELECT SUM(balance) AS s FROM vaults WHERE currency != 'USD'"))[0].s);
  const freshProduct = async (name, stock) => Number((await createProduct(B, t, { name, unit: "قطعة", costLyd: 5, sellPriceLyd: 10, stock })).id);
  const statuses = (rs) => rs.reduce((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
  const busy = (rs) => rs.filter((r) => /busy|locked/i.test(r.text)).length;

  // C1/C2: last units
  for (const [qty, n] of [[1, 12], [2, 8]]) {
    const pid = await freshProduct(`آخر الوحدات ${qty}`, 5);
    const v0 = await lyd();
    const rs = await Promise.all(Array.from({ length: n }, () => B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 10 * qty, items: [{ productId: pid, quantity: qty, unitPriceLyd: 10 }] } })));
    const ok = rs.filter((r) => r.status === 201).length;
    const s = await stockOf(pid);
    const v1 = await lyd();
    const expectedOk = Math.floor(5 / qty);
    check(ok === expectedOk && approx(s, 5 - ok * qty, 1e-9) && rs.every((r) => r.status === 201 || (r.status === 400 && r.json?.code === "INSUFFICIENT_STOCK")) && busy(rs) === 0,
      g, `C${qty} ${n} parallel sales of ${qty} unit(s) against the last 5: exactly ${expectedOk} succeed, no oversell, no 5xx/busy`,
      `statuses=${JSON.stringify(statuses(rs))} stock=${s} sold=${ok}`);
    check(approx(v1 - v0, ok * qty * 10), g, `C${qty}b cash in the vaults matches the ${ok} successful sales`, `vaults +${round2(v1 - v0)} expected +${ok * qty * 10}`);
  }

  // C3: parallel debt payments
  {
    const cid = Number((await must(B.req("POST", "/api/customers", { token: t, body: { name: "عميل دفعات متوازية", phone: "-" } }), "customer")).id);
    const pid = await freshProduct("صنف دين متوازي", 100);
    await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: cid, paidLyd: 0, items: [{ productId: pid, quantity: 50, unitPriceLyd: 10 }] } }), "credit sale");
    const v0 = await lyd();
    const rs = await Promise.all(Array.from({ length: 10 }, () => B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: 20, paymentMethod: "CASH" } })));
    const rows = await B.q("SELECT COUNT(*) AS n, SUM(amount_lyd) AS s FROM customer_payments WHERE customer_id = ?", [cid]);
    const debt = (await must(B.req("GET", `/api/customers/${cid}`, { token: t }), "customer")).totalDebt;
    const v1 = await lyd();
    check(rs.every((r) => r.status === 201) && Number(rows[0].n) === 10 && approx(rows[0].s, 200) && approx(debt, 300) && approx(v1 - v0, 200) && busy(rs) === 0,
      g, "C3 10 parallel 20 LYD payments on a 500 LYD debt: 10 rows, debt 300, vaults +200, no double count",
      `statuses=${JSON.stringify(statuses(rs))} rows=${rows[0].n} sum=${rows[0].s} debt=${debt} vaults +${round2(v1 - v0)}`);
  }

  // C4: parallel full returns of the same line
  {
    const pid = await freshProduct("صنف مرتجع متوازي", 10);
    const sale = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 30, items: [{ productId: pid, quantity: 3, unitPriceLyd: 10 }] } }), "sale");
    const item = (await must(B.req("GET", `/api/invoices/${sale.id}`, { token: t }), "detail")).items[0];
    const v0 = await lyd();
    const rs = await Promise.all(Array.from({ length: 6 }, () => B.req("POST", `/api/invoices/${sale.id}/returns`, { token: t, body: { items: [{ itemId: item.id, returnQty: 3 }] } })));
    const row = (await B.q("SELECT returned_quantity FROM invoice_items WHERE id = ?", [item.id]))[0];
    const v1 = await lyd();
    check(rs.filter((r) => r.status === 200).length === 1 && approx(row.returned_quantity, 3) && approx(await stockOf(pid), 10) && approx(v1 - v0, -30) && !rs.some(isCrash),
      g, "C4 6 parallel full returns of one 3-unit line: one succeeds, 3 units back, 30 refunded once",
      `statuses=${JSON.stringify(statuses(rs))} returned_quantity=${row.returned_quantity} stock=${await stockOf(pid)} vaults ${round2(v1 - v0)}`);
  }

  // C5: parallel conversion of the same quote
  {
    const pid = await freshProduct("صنف تحويل متوازي", 10);
    const q = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.customers[0], type: "Proforma", items: [{ productId: pid, quantity: 2, unitPriceLyd: 10 }] } }), "quote");
    const rs = await Promise.all(Array.from({ length: 5 }, () => B.req("POST", `/api/invoices/${q.id}/convert`, { token: t, body: { paidLyd: 0, paymentMethod: "CASH" } })));
    check(rs.filter((r) => r.status === 200).length === 1 && approx(await stockOf(pid), 8) && !rs.some(isCrash),
      g, "C5 5 parallel conversions of one quote: converted once, stock -2 once", `statuses=${JSON.stringify(statuses(rs))} stock=${await stockOf(pid)}`);
  }

  // C6: parallel deletes of the same invoice
  {
    const pid = await freshProduct("صنف حذف متوازي", 10);
    const sale = await must(B.req("POST", "/api/invoices", { token: t, body: { customerId: ctx.walkinId, paidLyd: 40, items: [{ productId: pid, quantity: 4, unitPriceLyd: 10 }] } }), "sale");
    const v0 = await lyd();
    const rs = await Promise.all(Array.from({ length: 5 }, () => B.req("DELETE", `/api/invoices/${sale.id}`, { token: t })));
    const v1 = await lyd();
    check(rs.filter((r) => r.status === 200).length === 1 && rs.filter((r) => r.status === 404).length === 4 && approx(await stockOf(pid), 10) && approx(v1 - v0, -40),
      g, "C6 5 parallel deletes of one invoice: one 200 + four 404, stock and cash reversed once", `statuses=${JSON.stringify(statuses(rs))} stock=${await stockOf(pid)} vaults ${round2(v1 - v0)}`);
  }

  // C7: parallel payroll for the same employee and month
  {
    const emp = Number((await must(B.req("POST", "/api/salaries/employees", { token: t, body: { name: "موظف رواتب متوازية", monthlySalaryLyd: 900 } }), "employee")).id);
    const v0 = await lyd();
    const rs = await Promise.all(Array.from({ length: 4 }, () => B.req("POST", "/api/salaries/pay", { token: t, body: { employeeId: emp, paymentMonth: "2027-11", vaultId: 1 } })));
    const v1 = await lyd();
    const n = (await B.q("SELECT COUNT(*) AS n FROM salary_payments WHERE employee_id = ?", [emp]))[0].n;
    check(Number(n) === 1 && approx(v1 - v0, -900) && !rs.some(isCrash), g, "C7 4 parallel payroll requests for one employee/month: paid once", `statuses=${JSON.stringify(statuses(rs))} payments=${n} vaults ${round2(v1 - v0)}`);
  }

  // C8: parallel stocktake apply
  {
    const pid = await freshProduct("صنف جرد متوازي", 10);
    const st = await must(B.req("POST", "/api/stocktaking", { token: t, body: { title: "جرد متوازي", warehouseId: 1 } }), "stocktake");
    const it = (await must(B.req("GET", `/api/stocktaking/${st.id}`, { token: t }), "detail")).items.find((i) => Number(i.productId) === pid);
    await must(B.req("PUT", `/api/stocktaking/${st.id}/items/${it.id}`, { token: t, body: { countedStock: 6 } }), "count");
    const rs = await Promise.all(Array.from({ length: 3 }, () => B.req("POST", `/api/stocktaking/${st.id}/apply`, { token: t })));
    check(rs.filter((r) => r.status === 200).length === 1 && approx(await stockOf(pid), 6) && !rs.some(isCrash),
      g, "C8 3 parallel applies of one stocktake: applied once (10 -> 6)", `statuses=${JSON.stringify(statuses(rs))} stock=${await stockOf(pid)}`);
  }

  // C9: mixed burst across the shop
  {
    const pids = [];
    for (let i = 0; i < 3; i++) pids.push(await freshProduct(`صنف دفعة مختلطة ${i}`, 40));
    const cid = ctx.customers[1];
    const reqs = [];
    for (let i = 0; i < 24; i++) reqs.push(B.req("POST", "/api/invoices", { token: t, body: { customerId: i % 2 ? ctx.walkinId : cid, paidLyd: i % 2 ? 20 : 0, items: [{ productId: pids[i % 3], quantity: 2, unitPriceLyd: 10 }] } }));
    for (let i = 0; i < 6; i++) reqs.push(B.req("POST", "/api/warehouses/transfers", { token: t, body: { fromWarehouseId: 1, toWarehouseId: ctx.wh2, items: [{ productId: pids[i % 3], quantity: 1 }] } }));
    for (let i = 0; i < 6; i++) reqs.push(B.req("POST", `/api/customers/${cid}/payments`, { token: t, body: { amountLyd: 5, paymentMethod: "CASH" } }));
    for (let i = 0; i < 4; i++) reqs.push(B.req("POST", "/api/purchases", { token: t, body: { supplierId: ctx.suppliers[0], paidLyd: 0, items: [{ productId: pids[i % 3], quantity: 3, unitCost: 5, costCurrency: "LYD" }] } }));
    const rs = await Promise.all(reqs);
    check(!rs.some(isCrash) && busy(rs) === 0, g, "C9 40 mixed parallel writes (sales, transfers, payments, purchases): no 5xx, no 'database is busy'", `statuses=${JSON.stringify(statuses(rs))}`);
  }
}

// ═════════════════════════════ Part C: the phone's fixed address ═════════════════════════════
// A pretend hosting folder (same answers as the PHP file) and a pretend cloudflared.exe (a copy of
// node running tunnel.js) play out what happens in a shop. Every other internet address is blocked
// inside the server under test, so nothing here reaches Cloudflare or a real website.
const FAKE_TUNNEL = `
const fs = require("fs");
if (fs.existsSync("offline")) { console.error("failed to request quick Tunnel: no such host"); process.exit(1); }
const n = (fs.existsSync("count") ? Number(fs.readFileSync("count", "utf8")) : 0) + 1;
fs.writeFileSync("count", String(n));
fs.writeFileSync("pid", String(process.pid));
console.error("INF |  https://fake-link-" + n + ".trycloudflare.com  |");
setInterval(() => {}, 1000);
`;
const FAKE_INTERNET = `
import fs from "fs";
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input?.url ?? input));
  if (url.hostname === "127.0.0.1") return real(input, init);
  const has = (name) => fs.existsSync(name);
  if (url.hostname.endsWith(".trycloudflare.com") && !has("dead-link") && !has("no-internet")) return new Response("{}");
  if (url.hostname === "www.cloudflare.com" && !has("no-internet")) return new Response("ok");
  throw new TypeError("fetch failed");
};
`;

function fakeHosting() {
  const site = { mode: "website", tokenHash: "", data: "", posts: 0 };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const reply = (status, obj) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ app: "amjaad-link", ...obj }));
      if (site.mode === "down") return req.socket.destroy();
      if (site.mode === "website") return res.writeHead(200, { "Content-Type": "text/html" }).end("<html>موقع الشركة</html>");
      if (site.mode === "no-php") return res.writeHead(200).end("<?php $tokenHash = 'x';");
      // The real file hides itself from web browsers, so the app must never ask the way they do
      if (req.method !== "POST" && /text\/html/.test(req.headers.accept ?? "")) return res.writeHead(404).end("Not Found");
      if (req.method !== "POST") return reply(200, { v: 1, data: site.data });
      site.posts++;
      const form = new URLSearchParams(body);
      if (crypto.createHash("sha256").update(form.get("token") ?? "").digest("hex") !== site.tokenHash) return reply(403, { error: "token" });
      if (site.mode === "read-only") return reply(500, { error: "write" });
      site.data = form.get("data") ?? "";
      reply(200, { ok: true });
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(Object.assign(site, { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }))));
}

/** Opens the page the way Signpost.kt does on the phone. */
function openAsPhone(data, key) {
  try {
    const [, iv, body] = data.split(".").map((p) => Buffer.from(p, "base64url"));
    const d = crypto.createDecipheriv("aes-256-gcm", Buffer.from(key, "base64url"), iv);
    d.setAAD(Buffer.from("amjaad-link-v1"));
    d.setAuthTag(body.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(body.subarray(0, -16)), d.final()]).toString()).url;
  } catch {
    return null;
  }
}

async function partLink() {
  console.log("\n━━ Part C: the phone's fixed address on the shop's hosting ━━");
  const g = "phone-link";
  if (process.platform !== "win32") return rec("warn", g, "skipped: the pretend cloudflared.exe needs Windows");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "amjaad_robust_home_"));
  tempDirs.add(home);
  fs.mkdirSync(path.join(home, ".amjaad-tools"));
  fs.copyFileSync(process.execPath, path.join(home, ".amjaad-tools", "cloudflared.exe"));
  fs.writeFileSync(path.join(home, "tunnel.js"), FAKE_TUNNEL);
  fs.writeFileSync(path.join(home, "internet.mjs"), FAKE_INTERNET);
  const flag = (name, on) => (on ? fs.writeFileSync(path.join(home, name), "") : fs.rmSync(path.join(home, name), { force: true }));
  const linkCount = () => Number(fs.readFileSync(path.join(home, "count"), "utf8"));
  const dropLink = () => process.kill(Number(fs.readFileSync(path.join(home, "pid"), "utf8")));
  const until = async (fn, ms = 9000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await fn()) return true;
    return false;
  };

  const site = await fakeHosting();
  const C = await new ApiServer("link").start({
    cwd: home,
    env: { USERPROFILE: home, LINK_RETRY_BASE_MS: "250", LINK_CHECK_MS: "150", NODE_OPTIONS: `--import=${pathToFileURL(path.join(home, "internet.mjs"))}` },
  });
  try {
    const token = await (await bootstrapAdmin(C)).changePassword();
    const save = (url) => C.req("PUT", "/api/mobile/network-config", { token, body: { mobile_signpost_url: url } });
    const test = () => C.req("POST", "/api/mobile/signpost/test", { token });
    const net = async () => (await C.req("GET", "/api/mobile/network-status", { token })).json;

    // Settings
    for (const bad of ["http://pos.example.ly", "javascript:alert(1)", "https://user:pw@pos.example.ly", "pos", "https://abc.trycloudflare.com", "x".repeat(400)]) {
      const r = await save(bad);
      check(r.status === 400, g, `LNK-01 refuses "${bad.slice(0, 40)}" as the hosting address`, brief(r));
    }
    await save("pos.example.ly/link");
    check((await net()).signpostUrl === "https://pos.example.ly/link/", g, "LNK-02 a typed address is completed with https:// and its last slash", JSON.stringify((await net()).signpostUrl));
    const mixedUp = await C.req("PUT", "/api/mobile/network-config", { token, body: { mobile_remote_url: "https://pos.example.ly" } });
    check(mixedUp.status === 400, g, "LNK-25 the hosting address typed in the tunnel box is refused", brief(mixedUp));
    check((await test()).status === 400, g, "LNK-03 the test asks for the internet link first when it is off");

    // The hosting file
    const staff = await createUser(C, token, "link_staff", ["settings"]);
    const staffToken = staff.token ?? staff;
    const denied = await C.req("POST", "/api/mobile/signpost/file", { token: staffToken });
    check(denied.status === 403, g, "LNK-04 only an owner can download the hosting file", brief(denied));
    const file = (await must(C.req("POST", "/api/mobile/signpost/file", { token }), "hosting file")).content;
    const again = (await must(C.req("POST", "/api/mobile/signpost/file", { token }), "hosting file")).content;
    const secrets = Object.fromEntries((await C.q("SELECT key, value FROM app_secrets")).map((r) => [r.key, r.value]));
    check(file === again && file.startsWith("<?php"), g, "LNK-05 the hosting file stays the same when it is downloaded again");
    check(!Object.values(secrets).some((v) => file.includes(v)), g, "LNK-06 the hosting file holds no secret, only the hash of the write token");
    const settingsText = (await C.req("GET", "/api/settings", { token: staffToken })).text + (await C.req("GET", "/api/mobile/network-status", { token: staffToken })).text;
    check(!Object.values(secrets).some((v) => settingsText.includes(v)), g, "LNK-07 the settings screens never show the link's secrets");

    // What the owner sees at each step on the hosting
    await must(C.req("POST", "/api/mobile/tunnel/start", { token }), "start the pretend link");
    await save(site.url);
    const says = async (mode, part, name) => {
      site.mode = mode;
      const r = await test();
      check(r.status === 400 && r.json?.error?.includes(part), g, name, brief(r));
    };
    await says("website", "index.php", "LNK-08 an ordinary website at the address: asks for the file to be uploaded");
    await says("no-php", "PHP", "LNK-09 hosting that shows the file instead of running it: says to switch PHP on");
    await says("old-file", "نزّل الملف من جديد", "LNK-10 a file from another computer: says to download it again");
    site.tokenHash = /tokenHash = '([0-9a-f]{64})'/.exec(file)?.[1] ?? "";
    await says("read-only", "755", "LNK-11 a folder that cannot be written: names the folder permission");
    await says("down", "تعذر الوصول", "LNK-12 hosting that does not answer: says it cannot be reached");
    site.mode = "file";
    const good = await test();
    check(good.status === 200, g, "LNK-13 with the right file the test passes", brief(good));
    check(!/fake-link|trycloudflare|http/.test(site.data) && site.data.startsWith("v1."), g, "LNK-14 the hosting only holds an unreadable address", site.data);

    // A phone
    const qr = (await net()).linkQr;
    check(JSON.parse(qr).remoteUrl === `https://fake-link-${linkCount()}.trycloudflare.com` && !Object.values(secrets).some((v) => qr.includes(v)), g, "LNK-15a the QR code holds the address now, and no secret", qr);
    const { shop } = await must(C.req("POST", "/api/mobile/pair/redeem", { body: { username: "admin", password: ADMIN_PASSWORD, deviceName: "link phone" } }), "phone sign-in");
    const phoneSees = () => openAsPhone(site.data, shop.signpostKey);
    const link = (n) => `https://fake-link-${n}.trycloudflare.com`;
    check(shop.signpostUrl === site.url && phoneSees() === link(linkCount()), g, "LNK-15 pairing gives the phone what it needs to read the address", `${shop.signpostUrl} -> ${phoneSees()}`);
    check(openAsPhone(site.data, "A".repeat(43)) === null, g, "LNK-16 a phone of another shop cannot read it");

    // The link breaks in the ways it does in a shop, and nobody touches the computer
    const newLink = async (name, breakIt) => {
      const before = linkCount();
      await breakIt();
      const ok = await until(() => linkCount() > before && phoneSees() === link(linkCount()));
      check(ok, g, name, `links ${before} -> ${linkCount()}, phone finds ${phoneSees()}, status ${JSON.stringify(await net())}`);
    };
    await newLink("LNK-17 the link program stops: a new link starts and the phone finds it", dropLink);
    await newLink("LNK-18 no internet when the link starts (router still booting): it keeps trying until it works", async () => {
      flag("offline", true);
      dropLink();
      await sleep(1500);
      check((await net()).tunnelStatus === "error", g, "LNK-18a meanwhile Settings says the link is down");
      flag("offline", false);
    });
    await sleep(500);
    await newLink("LNK-19 Cloudflare forgot the link while its program still runs: it is replaced", async () => flag("dead-link", true));
    flag("dead-link", false);
    await until(async () => (await net()).tunnelUrl === link(linkCount()));
    await sleep(600);
    const beforeOutage = linkCount();
    flag("no-internet", true);
    await sleep(1500);
    check(linkCount() === beforeOutage, g, "LNK-20 an internet outage does not change a working address", `${beforeOutage} -> ${linkCount()}`);
    flag("no-internet", false);

    site.mode = "down";
    await newLink("LNK-21 the hosting is down for a while: the address is saved when it is back", async () => {
      dropLink();
      check(await until(async () => (await net()).signpost.state === "error"), g, "LNK-21a meanwhile Settings shows the reason");
      site.mode = "file";
    });

    await must(C.req("POST", "/api/mobile/tunnel/stop", { token }), "stop");
    const stopped = linkCount();
    await sleep(1200);
    check(linkCount() === stopped && (await net()).tunnelStatus === "stopped", g, "LNK-22 a link the owner stopped stays stopped", `${stopped} -> ${linkCount()}`);
    const posts = site.posts;
    await save("");
    await sleep(400);
    check((await net()).signpost.state === "off" && site.posts === posts, g, "LNK-23 clearing the address switches the feature off");
    check(C.child.exitCode === null, g, "LNK-24 the server is still running after all of it", C.logTail(10));
  } finally {
    await C.stop();
    site.close();
    try { dropLink(); } catch {}
  }
}

// ═════════════════════════════ main ═════════════════════════════
async function main() {
  const t0 = Date.now();
  console.log("=================================================");
  console.log("Amjaad Sales System — API robustness & money-invariant test");
  console.log("=================================================");
  console.log(`seed=${SEED} ops=${OPS} part=${PART}`);
  if (!fs.existsSync(path.join(WORKSPACE_ROOT, "pnpm-workspace.yaml"))) {
    throw new Error("Run from the repository root (pnpm-workspace.yaml not found in the current directory).");
  }
  if (!fs.existsSync(API_ENTRY)) {
    throw new Error(`Missing ${API_ENTRY}. Build the API first: pnpm.cmd --filter @workspace/api-server run build`);
  }
  if (PART === "all" || PART === "sweep") await partSweep();
  if (PART === "all" || PART === "ledger") await partLedger();
  if (PART === "all" || PART === "link") await partLink();
  return Date.now() - t0;
}

let exitCode = 0;
let durationMs = 0;
try {
  durationMs = await main();
} catch (err) {
  rec("fail", "harness", "test harness error", String(err?.stack ?? err));
} finally {
  await cleanupAll();
}

const fails = results.filter((r) => r.status === "fail");
const warns = results.filter((r) => r.status === "warn");
const passes = results.filter((r) => r.status === "pass");
console.log("\n=================================================");
console.log(`Summary: ${passes.length} passed, ${warns.length} warnings, ${fails.length} failed — ${counters.requests} HTTP requests in ${Math.round(durationMs / 1000)}s (seed ${SEED}, ${OPS} ops)`);
const groups = new Map();
for (const f of fails) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
for (const [group, list] of groups) {
  console.log(`\n✗ ${group} — ${list.length} failing check(s)`);
  for (const f of list) console.log(`   • ${f.name}\n       ${truncate(f.detail, 900)}`);
}
if (warns.length) {
  console.log(`\n! warnings (do not fail the run)`);
  for (const w of warns) console.log(`   • [${w.group}] ${w.name}\n       ${truncate(w.detail, 600)}`);
}
if (REPORT_PATH) {
  fs.writeFileSync(REPORT_PATH, JSON.stringify({ seed: SEED, ops: OPS, durationMs, requests: counters.requests, crashes: partSweep.crashes ?? [], mix: randomSequence.mix ?? "", results }, null, 2));
  console.log(`\nJSON report written to ${REPORT_PATH}`);
}
console.log("=================================================");
exitCode = fails.length > 0 ? 1 : 0;
console.log(exitCode ? "❌ API robustness test FAILED" : "✅ API robustness test PASSED");
process.exitCode = exitCode;
