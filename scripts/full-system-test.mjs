/**
 * Automated 21-Step End-to-End Integration Test for Amjaad Sales System
 *
 * Boots the real built API server (`artifacts/api-server/dist/index.mjs`) on an
 * ephemeral free localhost port against a brand-new 0-byte SQLite file in `os.tmpdir()`
 * (never touching `local_database.sqlite`), exercising real `migrateDatabase()`,
 * `bootstrapDatabase()`, all 15 `AGENTS.md` invariants over HTTP + isolated child
 * SQLite inspection (so Windows file handles close deterministically and 0 temp files
 * ever remain behind), plus `scripts/src/reset.ts` and its live-DB safety guard.
 */

import fs from "fs";
import os from "os";
import net from "net";
import path from "path";
import { spawn, execFileSync } from "child_process";

const WORKSPACE_ROOT = process.cwd();
const API_ENTRY = path.resolve(WORKSPACE_ROOT, "artifacts/api-server/dist/index.mjs");
const TSX_BIN = path.resolve(
  WORKSPACE_ROOT,
  process.platform === "win32"
    ? "scripts/node_modules/.bin/tsx.CMD"
    : "scripts/node_modules/.bin/tsx",
);
const PNPM_CMD = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "amjaad-system-"));
const TEST_DB_PATH = path.join(TEST_DIR, "sandbox.sqlite");
const BACKUP_TMP_DIR = path.join(TEST_DIR, "backups");

console.log("=================================================");
console.log("🚀 Starting Amjaad Sales System Full System Test");
console.log("=================================================\n");

let passedSteps = 0;

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
}

function approxEq(a, b, eps = 0.01) {
  return Math.abs(Number(a) - Number(b)) <= eps;
}

/**
 * Execute SQL against TEST_DB_PATH in a short-lived child Node process so that
 * `@libsql/client`'s native Windows file handle is 100% released when the child
 * exits, allowing deterministic synchronous `fs.unlinkSync` cleanup in `finally`.
 */
function dbQuery(sql, args = []) {
  const payload = JSON.stringify({ dbPath: TEST_DB_PATH, sql, args });
  const script = `
    import { createRequire } from "module";
    import path from "path";
    const req = createRequire(path.join(process.cwd(), "scripts/package.json"));
    const { createClient } = req("@libsql/client");
    const { dbPath, sql, args } = JSON.parse(process.env.SQL_PAYLOAD);
    const c = createClient({ url: "file:" + dbPath });
    const res = await c.execute({ sql, args });
    process.stdout.write(JSON.stringify(res.rows));
    c.close();
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: WORKSPACE_ROOT,
    env: { ...process.env, SQL_PAYLOAD: payload },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out);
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

async function waitForHealth(baseUrl, child, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`API server exited prematurely with code ${child.exitCode}`);
    }
    try {
      const r = await fetch(`${baseUrl}/api/healthz`);
      if (r.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/healthz`);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      resolve();
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill("SIGTERM");
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

function verifyEan13CheckDigit(barcode) {
  if (!/^\d{13}$/.test(barcode)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(barcode[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const expected = (10 - (sum % 10)) % 10;
  return Number(barcode[12]) === expected;
}

async function runTest() {
  if (!fs.existsSync(API_ENTRY)) {
    console.log("Building @workspace/api-server before running system test...");
    execFileSync(
      process.platform === "win32" ? "cmd.exe" : PNPM_CMD,
      process.platform === "win32"
        ? ["/c", PNPM_CMD, "--filter", "@workspace/api-server", "run", "build"]
        : ["--filter", "@workspace/api-server", "run", "build"],
      { cwd: WORKSPACE_ROOT, stdio: "inherit" },
    );
  }

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  let apiChild = null;

  // The desktop app's own key: it alone may read and close the receipts that phones send to the counter
  const DESKTOP_KEY = "system-test-desktop-key-".padEnd(64, "0");
  const apiFetch = async (urlPath, token, opts = {}) => {
    const headers = {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    };
    const res = await fetch(`${baseUrl}${urlPath}`, {
      ...opts,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, ok: res.ok, data: json };
  };

  try {
    // STEP 1: Self-Bootstrapping Schema Migrations on a 0-Byte Scratch SQLite File
    console.log("Step 1: Booting API server & running real migrateDatabase() on fresh scratch DB...");
    fs.mkdirSync(BACKUP_TMP_DIR, { recursive: true });

    const serverEnv = {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: `file:${TEST_DB_PATH}`,
      JWT_SECRET: "",
      ADMIN_INITIAL_PASSWORD: "",
      AMJAAD_DESKTOP_KEY: DESKTOP_KEY,
    };

    apiChild = spawn(process.execPath, [API_ENTRY], {
      cwd: WORKSPACE_ROOT,
      env: serverEnv,
      stdio: ["ignore", "pipe", "pipe"],
    });

    await waitForHealth(baseUrl, apiChild);

    const tableRows = dbQuery(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    const tableNames = tableRows.map((r) => String(r.name));
    assert(
      tableNames.length === 56,
      `Expected all 56 SQLite tables on fresh DB, got ${tableNames.length}: ${tableNames.join(", ")}`,
    );
    const vaultsInit = dbQuery("SELECT COUNT(*) as c FROM vaults");
    assert(Number(vaultsInit[0].c) === 5, "5 default vaults seeded automatically");
    const secretInit = dbQuery("SELECT COUNT(*) as c FROM app_secrets WHERE key='jwt_secret'");
    assert(Number(secretInit[0].c) === 1, "Persistent JWT secret generated in app_secrets");
    passedSteps++;
    console.log(`  ✅ Step 1 Passed: All ${tableNames.length} SQLite tables & 5 default vaults bootstrapped cleanly.\n`);

    // STEP 2: Admin Login, Auth Enforcement & Company Settings Customization
    console.log("Step 2: Testing admin authentication, unauthenticated guard & company settings...");
    const unauthCheck = await apiFetch("/api/products", null);
    assert(unauthCheck.status === 401, `Unauthenticated request blocked with 401 (got ${unauthCheck.status})`);

    const loginRes = await apiFetch("/api/auth/login", null, {
      method: "POST",
      body: { username: "admin", password: "admin123" },
    });
    assert(loginRes.ok && loginRes.data?.token, "Admin login succeeded with JWT token");
    assert(loginRes.data.user?.mustChangePassword === true, "Default admin123 account is flagged mustChangePassword");
    const defaultToken = loginRes.data.token;

    // The API refuses everything except /auth/me and /auth/change-password until admin123 is replaced
    const blockedRes = await apiFetch("/api/products", defaultToken);
    assert(
      blockedRes.status === 403 && blockedRes.data?.code === "PASSWORD_CHANGE_REQUIRED",
      `Default-password account blocked with PASSWORD_CHANGE_REQUIRED (got ${blockedRes.status})`,
    );
    const meBlocked = await apiFetch("/api/auth/me", defaultToken);
    assert(meBlocked.ok && meBlocked.data?.mustChangePassword === true, "/auth/me reachable and reports mustChangePassword");
    const reuseDefault = await apiFetch("/api/auth/change-password", defaultToken, {
      method: "POST",
      body: { currentPassword: "admin123", newPassword: "admin123" },
    });
    assert(reuseDefault.status === 400 && reuseDefault.data?.code === "WEAK_PASSWORD", "Cannot 'change' to admin123 again");
    const wrongCurrent = await apiFetch("/api/auth/change-password", defaultToken, {
      method: "POST",
      body: { currentPassword: "nope", newPassword: "ShopAdmin#2026" },
    });
    assert(wrongCurrent.status === 400 && wrongCurrent.data?.code === "WRONG_PASSWORD", "Wrong current password rejected");
    const changeRes = await apiFetch("/api/auth/change-password", defaultToken, {
      method: "POST",
      body: { currentPassword: "admin123", newPassword: "ShopAdmin#2026" },
    });
    assert(changeRes.ok && changeRes.data?.token, "Admin changed the default password");
    const token = changeRes.data.token;
    const flagAfter = dbQuery("SELECT must_change_password AS f FROM users WHERE username='admin'");
    assert(Number(flagAfter[0].f) === 0, "must_change_password cleared after change");
    const oldPwLogin = await apiFetch("/api/auth/login", null, {
      method: "POST",
      body: { username: "admin", password: "admin123" },
    });
    assert(oldPwLogin.status === 401, "admin123 no longer logs in");

    // Units of measure: an empty shop may drop all but one; step 5 then brings «متر» back with its product
    const unitNames = () => dbQuery("SELECT name, allows_fractions AS f FROM units ORDER BY id").map((u) => u.name + (Number(u.f) ? "*" : "")).join();
    const USUAL_UNITS = "قطعة,حبة,متر*,كيلو جرام*,لتر,علبة,كرتون,كيس";
    assert(unitNames() === USUAL_UNITS, `A new shop starts with the usual units (got ${unitNames()})`);
    const [firstUnit, ...otherUnits] = (await apiFetch("/api/units", token)).data;
    for (const u of otherUnits) {
      assert((await apiFetch(`/api/units/${u.id}`, token, { method: "DELETE" })).ok, `Unused unit ${u.name} deleted`);
    }
    const lastUnit = await apiFetch(`/api/units/${firstUnit.id}`, token, { method: "DELETE" });
    assert(lastUnit.status === 409 && lastUnit.data?.code === "LAST_UNIT" && unitNames() === "قطعة", "The last unit cannot be deleted");

    const settingsUpdate = await apiFetch("/api/settings", token, {
      method: "PUT",
      body: {
        name: "شركة أمجاد ليبيا للاختبار",
        usd_exchange_rate: 7.0,
        logo_width: 140,
        logo_position: "right",
        backup_dir: BACKUP_TMP_DIR,
      },
    });
    assert(settingsUpdate.ok, "Company settings updated via PUT /api/settings");

    const settingsGet = await apiFetch("/api/settings", token);
    assert(Number(settingsGet.data?.logo_width) === 140, "Logo width persisted as 140px");
    assert(settingsGet.data?.logo_position === "right", "Logo position persisted as 'right'");
    passedSteps++;
    console.log("  ✅ Step 2 Passed: Auth guard (401), forced admin123 change, admin JWT login & settings verified.\n");

    // STEP 3: Customers (Walk-in General Customer vs Credit Customer with Limit)
    console.log("Step 3: Verifying walk-in customer & creating credit customer with limit...");
    const custListRes = await apiFetch("/api/customers", token);
    assert(custListRes.ok && Array.isArray(custListRes.data), "Listed customers");
    const walkinCustomer = custListRes.data.find((c) => c.isGeneral === true || Number(c.isGeneral) === 1);
    assert(walkinCustomer, "Default general walk-in customer exists");

    const createCreditCust = await apiFetch("/api/customers", token, {
      method: "POST",
      body: {
        name: "شركة النور للمقاولات",
        phone: "0912345678",
        address: "طرابلس",
        creditLimitLyd: 500,
      },
    });
    assert(createCreditCust.status === 201, "Credit customer created with 500 LYD limit");
    const creditCustId = Number(createCreditCust.data.id);
    passedSteps++;
    console.log("  ✅ Step 3 Passed: Walk-in & credit-limited customer verified.\n");

    // STEP 4: Creating Parent Packaged Product + Opening Stock Movement (Rules 1, 2, 3)
    console.log("Step 4: Creating packaged wholesale product (10 boxes of welding rods)...");
    const genBc1 = await apiFetch("/api/products/generate-barcode", token);
    assert(genBc1.ok && verifyEan13CheckDigit(genBc1.data.barcode), `Generated valid GS1 EAN-13 barcode (${genBc1.data?.barcode})`);

    const parentCreate = await apiFetch("/api/products", token, {
      method: "POST",
      body: {
        name: "علبة أسياخ لحام 3.2 ملم",
        category: "لحام ومعدات",
        unit: "علبة",
        barcode: genBc1.data.barcode,
        costUsd: 10.0,
        costLyd: 70.0,
        costCurrency: "USD",
        sellPriceUsd: 14.0,
        sellPriceLyd: 98.0,
        minSellPriceLyd: 85.0,
        stock: 10,
      },
    });
    assert(parentCreate.status === 201, "Parent packaged product created");
    const parentId = Number(parentCreate.data.id);
    passedSteps++;
    console.log(`  ✅ Step 4 Passed: Created packaged product id=${parentId} with valid EAN-13 barcode ${genBc1.data.barcode}.\n`);

    if (process.argv.includes("--review-cases")) {
      const health = await fetch(baseUrl + "/api/healthz");
      assert(health.headers.get("X-Amjaad-Write-Receipts") === "1", "Phones can verify receipt support before sending money");
      const { runReviewCases } = await import("./review-cases.mjs");
      await runReviewCases({ apiFetch, token, creditCustId, parentId, dbQuery });
      return;
    }

    // STEP 5: Metric Unit Product ("متر") Supporting Fractional Quantities (Rule 13)
    console.log("Step 5: Creating metric unit product ('متر')...");
    const genBc2 = await apiFetch("/api/products/generate-barcode", token);
    const meterCreate = await apiFetch("/api/products", token, {
      method: "POST",
      body: {
        name: "سلك كهربائي 2.5 ملم نحاس",
        category: "كهرباء",
        unit: "متر",
        barcode: genBc2.data.barcode,
        costUsd: 0.28,
        costLyd: 1.96,
        costCurrency: "USD",
        sellPriceUsd: 0.5,
        sellPriceLyd: 3.5,
        stock: 500,
      },
    });
    assert(meterCreate.status === 201, "Meter product created");
    const meterId = Number(meterCreate.data.id);
    passedSteps++;
    console.log("  ✅ Step 5 Passed: Metric unit product ('متر') created with 500m opening stock.\n");

    // STEP 6: Open Package / Break Bulk Execution (Rule 12 & Rule 15)
    console.log("Step 6: Executing atomic 'Open Package' (unpack 1 box into 50 loose pieces)...");
    const unpackRes = await apiFetch(`/api/products/${parentId}/unpack`, token, {
      method: "POST",
      body: {
        packagesCount: 1,
        piecesPerPackage: 50,
        piecePriceLyd: 2.1,
        pieceCostLyd: 1.4,
      },
    });
    assert(unpackRes.ok && unpackRes.data?.success, `Unpack succeeded: ${JSON.stringify(unpackRes.data)}`);
    const childId = Number(unpackRes.data.child.id);
    assert(Number(unpackRes.data.parent.stock) === 9, "Parent stock decremented to 9 boxes");
    assert(Number(unpackRes.data.child.stock) === 50, "Child stock incremented to 50 pieces");
    assert(
      verifyEan13CheckDigit(unpackRes.data.child.barcode),
      `Auto-generated child EAN-13 barcode has valid GS1 check digit (${unpackRes.data.child.barcode})`,
    );
    passedSteps++;
    console.log(`  ✅ Step 6 Passed: Unpacked 1 box -> 50 pieces (child barcode=${unpackRes.data.child.barcode}).\n`);

    // STEP 7: Stock Movement Ledger Integrity (Rules 2 & 3)
    console.log("Step 7: Verifying stock_movements ledger sums equal physical products.stock...");
    const ledgerCheck = dbQuery(
      `SELECT p.id, p.stock, COALESCE(SUM(m.change), 0) AS net
       FROM products p
       LEFT JOIN stock_movements m ON m.product_id = p.id
       GROUP BY p.id`,
    );
    for (const row of ledgerCheck) {
      assert(
        approxEq(row.stock, row.net),
        `Ledger sum (${row.net}) matches products.stock (${row.stock}) for product #${row.id}`,
      );
    }
    passedSteps++;
    console.log("  ✅ Step 7 Passed: Stock movement ledger sums match physical stock 100%.\n");

    // STEP 8: Quantity Price Tiers (Rule 5)
    console.log("Step 8: Configuring USD-linked quantity price tiers...");
    const tierRes = await apiFetch(`/api/products/${childId}/tiers`, token, {
      method: "PUT",
      body: {
        tiers: [{ minQty: 10, priceUsd: 0.25, priceLyd: 1.75 }],
      },
    });
    assert(tierRes.ok && Array.isArray(tierRes.data) && tierRes.data.length === 1, "Quantity tier saved");
    assert(approxEq(tierRes.data[0].priceLyd, 1.75), "Tier LYD price is 1.75 at 7.00 rate");
    passedSteps++;
    console.log("  ✅ Step 8 Passed: Quantity price tier configured.\n");

    // STEP 9: Walk-in Full Payment & Credit Limit Enforcement (Rules 10 & 11)
    console.log("Step 9: Testing server-side WALKIN_MUST_PAY & CREDIT_LIMIT guards...");
    const walkinFail = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        paidLyd: 5,
        exchangeRate: 7.0,
        paymentMethod: "CASH",
        type: "Standard",
        items: [{ productId: childId, quantity: 5, unitPriceLyd: 2.1 }],
      },
    });
    assert(
      walkinFail.status === 400 && walkinFail.data?.code === "WALKIN_MUST_PAY",
      `Expected WALKIN_MUST_PAY (got status=${walkinFail.status}, code=${walkinFail.data?.code})`,
    );

    const creditFail = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        paidLyd: 0,
        exchangeRate: 7.0,
        paymentMethod: "CASH",
        type: "Standard",
        items: [{ productId: parentId, quantity: 6, unitPriceLyd: 98.0 }],
      },
    });
    assert(
      creditFail.status === 400 && creditFail.data?.code === "CREDIT_LIMIT",
      `Expected CREDIT_LIMIT (got status=${creditFail.status}, code=${creditFail.data?.code})`,
    );
    passedSteps++;
    console.log("  ✅ Step 9 Passed: Both WALKIN_MUST_PAY & CREDIT_LIMIT enforced server-side.\n");

    // STEP 10: Proforma Quote — Zero Stock Deduction & Zero Debt Impact (Rule 9)
    console.log("Step 10: Creating Proforma Quote (فاتورة مبدئية) and verifying zero stock/debt impact...");
    const quoteRes = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        paidLyd: 0,
        exchangeRate: 7.0,
        paymentMethod: "CASH",
        type: "Proforma",
        items: [{ productId: childId, quantity: 20, unitPriceLyd: 1.75 }],
      },
    });
    assert(quoteRes.status === 201, "Proforma quote created");
    const childAfterQuote = await apiFetch(`/api/products/${childId}`, token);
    assert(Number(childAfterQuote.data.stock) === 50, "Proforma quote did NOT deduct child stock");
    const custAfterQuote = await apiFetch(`/api/customers/${creditCustId}`, token);
    assert(approxEq(custAfterQuote.data.totalDebt ?? 0, 0), "Proforma quote did NOT create customer debt");
    passedSteps++;
    console.log("  ✅ Step 10 Passed: Proforma quote neither deducted stock nor added debt.\n");

    // STEP 11: Real Decimal Metric Sale ("متر" = 2.5m) + Credit Sale for FIFO Settlement (Rules 1, 4, 7, 13)
    console.log("Step 11: Selling 2.5 meters of wire (cash) & credit invoice for FIFO settlement...");
    const cashMeterSale = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        paidLyd: 8.75,
        exchangeRate: 7.0,
        paymentMethod: "CASH",
        type: "Standard",
        items: [{ productId: meterId, quantity: 2.5, unitPriceLyd: 3.5 }],
      },
    });
    assert(cashMeterSale.status === 201, `Decimal meter sale created: ${JSON.stringify(cashMeterSale.data)}`);
    const cashInvId = Number(cashMeterSale.data.id);

    const meterAfterSale = await apiFetch(`/api/products/${meterId}`, token);
    assert(approxEq(meterAfterSale.data.stock, 497.5), `Meter stock accurately reduced to 497.5 (got ${meterAfterSale.data.stock})`);

    const creditInv1 = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        paidLyd: 0,
        exchangeRate: 7.0,
        paymentMethod: "CASH",
        type: "Standard",
        items: [{ productId: childId, quantity: 10, unitPriceLyd: 1.75 }],
      },
    });
    const creditInv2 = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        paidLyd: 0,
        exchangeRate: 7.0,
        paymentMethod: "CASH",
        type: "Standard",
        items: [{ productId: childId, quantity: 10, unitPriceLyd: 1.75 }],
      },
    });
    assert(creditInv1.status === 201 && creditInv2.status === 201, "Two credit invoices created");
    const payCust = await apiFetch(`/api/customers/${creditCustId}/payments`, token, {
      method: "POST",
      body: { amountLyd: 17.5, paymentMethod: "Card", description: "دفعة أولى بالبطاقة" },
    });
    assert(payCust.status === 201, "Customer debt payment recorded");
    const inv1Detail = await apiFetch(`/api/invoices/${creditInv1.data.id}`, token);
    const inv2Detail = await apiFetch(`/api/invoices/${creditInv2.data.id}`, token);
    assert(inv1Detail.data.status === "PAID", `Oldest credit invoice settled first (status=${inv1Detail.data.status})`);
    assert(inv2Detail.data.status === "UNPAID", `Newer credit invoice remains UNPAID (status=${inv2Detail.data.status})`);
    passedSteps++;
    console.log("  ✅ Step 11 Passed: 2.5m decimal sale & oldest-first FIFO debt settlement verified.\n");

    // STEP 12: Exchange Rate Repricing & Historical Sold Line Freezing (Rules 4 & 5)
    console.log("Step 12: Changing USD rate 7.00 -> 8.50 & verifying catalog repricing + historical freezing...");
    const rateChangeRes = await apiFetch("/api/settings", token, {
      method: "PUT",
      body: { usd_exchange_rate: 8.5, syncProducts: true },
    });
    assert(rateChangeRes.ok, "Updated exchange rate to 8.50 with syncProducts=true");

    const meterRepriced = await apiFetch(`/api/products/${meterId}`, token);
    assert(approxEq(meterRepriced.data.sellPriceLyd, 0.5 * 8.5), "Active USD product repriced to 4.25 LYD");
    const tiersRepriced = await apiFetch(`/api/products/${childId}/tiers`, token);
    assert(approxEq(tiersRepriced.data[0].priceLyd, 0.25 * 8.5), "Active USD price tier repriced to 2.13 LYD");

    const frozenInv = await apiFetch(`/api/invoices/${cashInvId}`, token);
    assert(approxEq(frozenInv.data.exchangeRate, 7.0), "Historical invoice exchangeRate frozen at 7.00");
    assert(approxEq(frozenInv.data.items[0].exchangeRate, 7.0), "Historical line exchangeRate frozen at 7.00");
    assert(approxEq(frozenInv.data.items[0].unitPriceLyd, 3.5), "Historical line unitPriceLyd frozen at 3.50");
    passedSteps++;
    console.log("  ✅ Step 12 Passed: Active catalog repriced at 8.50 while past sold lines stayed frozen at 7.00.\n");

    // STEP 13: Returns Accounting (Rule 6) & Supplier Debt / Overpayment Credit (Rule 8)
    console.log("Step 13: Testing fractional return (0.5m) & supplier overpayment credit consumption...");
    const lineId = Number(frozenInv.data.items[0].id);
    const returnRes = await apiFetch(`/api/invoices/${cashInvId}/returns`, token, {
      method: "POST",
      body: { items: [{ itemId: lineId, returnQty: 0.5 }] },
    });
    assert(returnRes.ok, `Fractional 0.5m return succeeded: ${JSON.stringify(returnRes.data)}`);

    const invNetRow = dbQuery("SELECT total_lyd, returned_lyd FROM invoices WHERE id = ?", [cashInvId])[0];
    assert(approxEq(invNetRow.total_lyd, 7.0), `Net invoice total_lyd is 7.00 after 0.5m return (got ${invNetRow.total_lyd})`);
    assert(approxEq(invNetRow.returned_lyd, 1.75), `Cumulative returned_lyd is 1.75 (got ${invNetRow.returned_lyd})`);
    assert(
      approxEq(Number(invNetRow.total_lyd) + Number(invNetRow.returned_lyd), 8.75),
      "Gross sale-day formula (total_lyd + returned_lyd) equals original 8.75 LYD",
    );
    const meterAfterRet = await apiFetch(`/api/products/${meterId}`, token);
    assert(approxEq(meterAfterRet.data.stock, 498.0), "Meter stock restored to 498.0m");

    const supCreate = await apiFetch("/api/suppliers", token, {
      method: "POST",
      body: { name: "شركة الحديد والصلب", contact: "0921112233" },
    });
    const supId = Number(supCreate.data.id);
    const pur1 = await apiFetch("/api/purchases", token, {
      method: "POST",
      body: {
        supplierId: supId,
        paidLyd: 0,
        paidUsd: 0,
        items: [{ productId: parentId, quantity: 2, unitCost: 85, costCurrency: "LYD" }],
      },
    });
    assert(pur1.status === 201 && approxEq(pur1.data.totalLyd, 170), "Purchase #1 (170 LYD unpaid) recorded");

    const supPay = await apiFetch(`/api/suppliers/${supId}/payments`, token, {
      method: "POST",
      body: { amountLyd: 200, amountUsd: 200 / 8.5, paymentMethod: "Cash", description: "دفعة مع رصيد مقدم" },
    });
    assert(supPay.status === 201, "Supplier payment of 200 LYD recorded");
    const supRow1 = dbQuery("SELECT credit_lyd FROM suppliers WHERE id = ?", [supId])[0];
    assert(approxEq(supRow1.credit_lyd, 30), `Supplier credit_lyd holds 30 LYD overpayment (got ${supRow1.credit_lyd})`);

    const pur2 = await apiFetch("/api/purchases", token, {
      method: "POST",
      body: {
        supplierId: supId,
        paidLyd: 0,
        paidUsd: 0,
        items: [{ productId: parentId, quantity: 1, unitCost: 85, costCurrency: "LYD" }],
      },
    });
    assert(pur2.status === 201 && approxEq(pur2.data.paidLyd, 30), `Purchase #2 auto-consumed 30 LYD credit (paidLyd=${pur2.data.paidLyd})`);
    const supList = await apiFetch("/api/suppliers", token);
    const updatedSup = supList.data.find((s) => Number(s.id) === supId);
    assert(approxEq(updatedSup.totalDebt, 55), `Supplier debt SUM(total-paid) is 55 LYD without double-counting (got ${updatedSup.totalDebt})`);
    passedSteps++;
    console.log("  ✅ Step 13 Passed: Fractional returns ledger & supplier credit/debt invariants verified.\n");

    // STEP 14: Multi-Vaults & Atomic Balance Transfers
    console.log("Step 14: Testing multi-vaults and atomic transfer via /api/finance/vaults/transfer...");
    dbQuery("UPDATE vaults SET balance = 5000 WHERE id = 1");
    dbQuery("UPDATE vaults SET balance = 200 WHERE id = 2");

    const trfRes = await apiFetch("/api/finance/vaults/transfer", token, {
      method: "POST",
      body: { fromVaultId: 1, toVaultId: 2, amount: 150, currency: "LYD", notes: "تغذية درج الكاشير" },
    });
    assert(trfRes.status === 201 && trfRes.data?.success, "Vault transfer API succeeded");

    const vaultsAfterTrf = await apiFetch("/api/finance/vaults", token);
    const v1 = vaultsAfterTrf.data.find((v) => Number(v.id) === 1);
    const v2 = vaultsAfterTrf.data.find((v) => Number(v.id) === 2);
    assert(approxEq(v1.balance, 4850) && approxEq(v2.balance, 350), "Vault balances adjusted to 4850 & 350");
    passedSteps++;
    console.log("  ✅ Step 14 Passed: Multi-vault atomic transfer succeeded.\n");

    // STEP 15: Salaries, Advances, Deductions, Payroll & Locked Settled Advances (Rule 14)
    console.log("Step 15: Testing salary advances, deductions, bonuses, payroll & settled advance lock...");
    const empRes = await apiFetch("/api/salaries/employees", token, {
      method: "POST",
      body: { name: "علي المهدي", position: "أمين مخزن", monthlySalaryLyd: 2500 },
    });
    assert(empRes.status === 201, "Employee created");
    const empId = Number(empRes.data.id);
    const payrollMonth = "2026-11";

    dbQuery("UPDATE vaults SET balance = 5000 WHERE id = 1");

    const advRes = await apiFetch("/api/salaries/advances", token, {
      method: "POST",
      body: { employeeId: empId, type: "advance", amountLyd: 500, payrollMonth, vaultId: 1, notes: "سلفة منتصف الشهر" },
    });
    assert(advRes.status === 201, "Salary advance of 500 LYD disbursed");
    const advId = Number(advRes.data.id);

    await apiFetch("/api/salaries/advances", token, {
      method: "POST",
      body: { employeeId: empId, type: "deduction", amountLyd: 100, payrollMonth, notes: "غياب" },
    });
    await apiFetch("/api/salaries/advances", token, {
      method: "POST",
      body: { employeeId: empId, type: "bonus", amountLyd: 150, payrollMonth, notes: "مكافأة جرد" },
    });

    const sheetBefore = await apiFetch(`/api/salaries/payroll-sheet?month=${payrollMonth}`, token);
    assert(sheetBefore.ok, "Payroll sheet loaded without $1 binding errors");
    const empSheet = sheetBefore.data.rows.find((r) => Number(r.employeeId) === empId);
    assert(
      empSheet &&
        approxEq(empSheet.advances, 500) &&
        approxEq(empSheet.deductions, 100) &&
        approxEq(empSheet.bonuses, 150) &&
        approxEq(empSheet.netPayable, 2050),
      `Payroll sheet calculated netPayable=2050 accurately: ${JSON.stringify(empSheet)}`,
    );

    const payRes = await apiFetch("/api/salaries/pay", token, {
      method: "POST",
      body: { employeeId: empId, paymentMonth: payrollMonth, vaultId: 1, notes: "صرف راتب نوفمبر" },
    });
    assert(payRes.status === 201 || payRes.ok, `Salary payroll settled: ${JSON.stringify(payRes.data)}`);

    const v1Final = Number(dbQuery("SELECT balance FROM vaults WHERE id = 1")[0].balance);
    assert(approxEq(v1Final, 2450), `Vault 1 balance is 5000 - 500 - 2050 = 2450 LYD (got ${v1Final})`);

    const tamperRes = await apiFetch(`/api/salaries/advances/${advId}`, token, { method: "DELETE" });
    assert(tamperRes.status === 400, `Settled advance locked against deletion (status=${tamperRes.status})`);

    const todayStr = new Date().toLocaleDateString("en-CA");
    const cashFlowRes = await apiFetch(`/api/finance/cash-flow?startDate=2026-01-01&endDate=${todayStr}`, token);
    assert(cashFlowRes.ok, `GET /api/finance/cash-flow succeeded (status=${cashFlowRes.status})`);
    const budgetRes = await apiFetch(`/api/finance/budget?month=${payrollMonth}`, token);
    assert(budgetRes.ok, `GET /api/finance/budget succeeded (status=${budgetRes.status})`);

    passedSteps++;
    console.log("  ✅ Step 15 Passed: Advances, payroll, settled lock, cash-flow & budget verified.\n");

    // STEP 16: POS Shift Sessions, Cash Control & Multi-Tender Split Payments
    console.log("Step 16: Testing POS shift session lifecycle, cash in/out, multi-tender split payments & closing variance...");
    const activeCheckBefore = await apiFetch("/api/register/active-session", token);
    assert(activeCheckBefore.ok, "Checked active POS session");

    // 16a: Open POS shift session with 250 LYD opening float
    const openRes = await apiFetch("/api/register/sessions/open", token, {
      method: "POST",
      body: { openingFloatLyd: 250 },
    });
    assert(openRes.status === 201 && openRes.data.success, "Opened POS shift session with 250 LYD opening float");
    const sessionId = openRes.data.session.id;

    // 16b: Verify duplicate session open is rejected
    const dupRes = await apiFetch("/api/register/sessions/open", token, {
      method: "POST",
      body: { openingFloatLyd: 100 },
    });
    assert(dupRes.status === 400, "Duplicate session open rejected with 400");

    // 16c: Cash In move (+50 LYD) & Cash Out move (-20 LYD)
    const moveInRes = await apiFetch(`/api/register/sessions/${sessionId}/cash-move`, token, {
      method: "POST",
      body: { type: "IN", amountLyd: 50, reason: "تغذية فكة إضافية" },
    });
    assert(moveInRes.ok && moveInRes.data.success, "Cash In (+50 LYD) recorded");

    const moveOutRes = await apiFetch(`/api/register/sessions/${sessionId}/cash-move`, token, {
      method: "POST",
      body: { type: "OUT", amountLyd: 20, reason: "شراء ضيافة ونثريات" },
    });
    assert(moveOutRes.ok && moveOutRes.data.success, "Cash Out (-20 LYD) recorded");

    // 16d: Multi-tender split payment sale: 10 units @ 10 LYD = 100 LYD (60 LYD Cash + 40 LYD Card)
    const splitSaleRes = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        type: "Standard",
        sessionId,
        payments: [
          { paymentMethod: "CASH", amountLyd: 60 },
          { paymentMethod: "BANK_CARD", amountLyd: 40, referenceNumber: "TX-998811" },
        ],
        items: [{ productId: childId, quantity: 10, unitPriceLyd: 10 }],
      },
    });
    assert(splitSaleRes.status === 201, `Split tender invoice created (status=${splitSaleRes.status})`);
    const splitInvId = splitSaleRes.data.id;

    const splitDetail = await apiFetch(`/api/invoices/${splitInvId}`, token);
    assert(splitDetail.data.sessionId === sessionId, "Invoice linked to active POS session");
    assert(splitDetail.data.payments?.length === 2, "Invoice has 2 split payment tender lines");

    // 16e: Live real-time session metrics
    const metricsRes = await apiFetch("/api/register/active-session", token);
    assert(metricsRes.ok && metricsRes.data.liveMetrics, "Fetched active session live metrics");
    const m = metricsRes.data.liveMetrics;
    assert(approxEq(m.openingFloatLyd, 250), `Opening float is 250 LYD (got ${m.openingFloatLyd})`);
    assert(approxEq(m.cashSalesLyd, 60), `Cash sales is 60 LYD (got ${m.cashSalesLyd})`);
    assert(approxEq(m.cashInLyd, 50), `Cash In is 50 LYD (got ${m.cashInLyd})`);
    assert(approxEq(m.cashOutLyd, 20), `Cash Out is 20 LYD (got ${m.cashOutLyd})`);
    // Expected cash: 250 + 60 - 0 + 50 - 20 = 340 LYD
    assert(approxEq(m.expectedCashLyd, 340), `Expected cash in till is 340 LYD (got ${m.expectedCashLyd})`);
    assert(approxEq(m.cardSalesLyd, 40), `Card sales is 40 LYD (got ${m.cardSalesLyd})`);

    // 16f: Close shift session with denomination count matching exactly 340 LYD (6x 50 LYD + 2x 20 LYD)
    const closeRes = await apiFetch(`/api/register/sessions/${sessionId}/close`, token, {
      method: "POST",
      body: {
        countedCashLyd: 340,
        denominations: { "50": 6, "20": 2, "10": 0, "5": 0, "1": 0, "0.5": 0 },
        closingNotes: "تسليم وردية نموذجية بدون فروقات",
      },
    });
    assert(closeRes.ok && closeRes.data.success, "Closed POS session successfully");
    assert(approxEq(closeRes.data.session.differenceLyd, 0), "Zero variance between counted and expected cash");

    const sessionRow = dbQuery("SELECT status, expected_cash_lyd, counted_cash_lyd, difference_lyd FROM pos_sessions WHERE id = ?", [sessionId])[0];
    assert(sessionRow.status === "closed", "Session persisted as 'closed' in SQLite");
    assert(approxEq(sessionRow.difference_lyd, 0), "Persisted difference is 0.00");

    passedSteps++;
    console.log("  ✅ Step 16 Passed: POS shift lifecycle, cash moves, multi-tender split & zero-variance closing verified.\n");

    // STEP 17: Multi-Level Packaging, Stock Scrap Register, Auto-Replenishment & Landed Costs (Dev 2 Domain)
    console.log("Step 17: Testing Multi-Level Packaging, Stock Scrap Register, Auto-Replenishment & Landed Costs...");

    // 17a: Multi-Level Packaging: Define packaging tier with dedicated barcode
    const packBarcode = "6281009988776";
    const packCreate = await apiFetch(`/api/products/${childId}/packagings`, token, {
      method: "POST",
      body: {
        packageName: "صندوق 10 قطع",
        barcode: packBarcode,
        containedUnits: 10,
        salePriceLyd: 20.0,
      },
    });
    assert(packCreate.status === 201, `Packaging created: ${JSON.stringify(packCreate.data)}`);
    const packId = Number(packCreate.data.id);

    // Lookup packaging by barcode
    const packLookup = await apiFetch(`/api/packagings/by-barcode/${packBarcode}`, token);
    assert(packLookup.ok && Number(packLookup.data.packaging.id) === packId, "Looked up packaging by barcode");
    assert(Number(packLookup.data.packaging.containedUnits) === 10, "Packaging contains 10 units");

    // Sell at POS using packaging barcode/id: decrements containedUnits * qty directly from base product stock
    const childBeforePackSale = await apiFetch(`/api/products/${childId}`, token);
    const stockBeforePackSale = Number(childBeforePackSale.data.stock);

    const packSaleRes = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        type: "Standard",
        paymentMethod: "CASH",
        paidLyd: 20.0,
        items: [
          {
            productId: childId,
            quantity: 1, // 1 package = 10 base pieces
            unitPriceLyd: 20.0,
            packagingId: packId,
            containedUnits: 10,
          },
        ],
      },
    });
    assert(packSaleRes.status === 201, `Packaged sale created: ${JSON.stringify(packSaleRes.data)}`);

    const childAfterPackSale = await apiFetch(`/api/products/${childId}`, token);
    assert(
      approxEq(childAfterPackSale.data.stock, stockBeforePackSale - 10),
      `Packaging sale decremented 10 base pieces (was ${stockBeforePackSale}, now ${childAfterPackSale.data.stock})`,
    );

    // Verify cross-table barcode uniqueness rejects creating a product with an existing packaging barcode
    const dupBarcodeProd = await apiFetch("/api/products", token, {
      method: "POST",
      body: { name: "صنف مكرر الباركود", barcode: packBarcode, costLyd: 5, sellPriceLyd: 8, stock: 1 },
    });
    assert(dupBarcodeProd.status === 409, `Cross-table barcode collision blocked (status=${dupBarcodeProd.status})`);

    // 17b: Formal Scrap / Damage Register: Write-off tracking with reason code & loss expense
    const stockBeforeScrap = Number(childAfterPackSale.data.stock);
    const scrapRes = await apiFetch("/api/scraps", token, {
      method: "POST",
      body: {
        productId: childId,
        quantity: 2,
        reason: "BREAKAGE",
        notes: "كسر أثناء النقل الداخلي",
      },
    });
    assert(scrapRes.status === 201, `Scrap write-off created: ${JSON.stringify(scrapRes.data)}`);

    const childAfterScrap = await apiFetch(`/api/products/${childId}`, token);
    assert(
      approxEq(childAfterScrap.data.stock, stockBeforeScrap - 2),
      `Scrap write-off reduced stock by 2 (got ${childAfterScrap.data.stock})`,
    );

    const scrapExpense = dbQuery("SELECT * FROM expenses WHERE category = 'خسائر وتوالف' ORDER BY id DESC LIMIT 1");
    assert(scrapExpense.length > 0, "Non-cash loss expense booked for scrap");

    const scrapsList = await apiFetch("/api/scraps", token);
    assert(scrapsList.ok && scrapsList.data.length > 0, "Fetched scraps list");
    const scrapsSummary = await apiFetch("/api/scraps/summary", token);
    assert(scrapsSummary.ok && scrapsSummary.data.totalCount > 0, "Fetched scraps summary statistics");

    // 17c: Automated Replenishment & 1-Click PO Conversion
    await apiFetch(`/api/products/${childId}`, token, {
      method: "PUT",
      body: {
        minStock: 50,
        maxStock: 100,
        reorderMultiple: 5,
        preferredSupplierId: supId,
      },
    });

    const autoReplenishRes = await apiFetch("/api/requisitions/auto-replenish", token, {
      method: "POST",
    });
    assert(autoReplenishRes.status === 201 && autoReplenishRes.data.created, "Auto-replenish generated requisition for low-stock items");
    const reqId = Number(autoReplenishRes.data.requisition.id);

    const stockBeforePO = Number((await apiFetch(`/api/products/${childId}`, token)).data.stock);
    const convertPoRes = await apiFetch(`/api/requisitions/${reqId}/convert-to-purchase`, token, {
      method: "POST",
      body: {
        supplierId: supId,
        paidLyd: 0,
        paymentMethod: "CASH",
      },
    });
    assert(convertPoRes.status === 201, `Requisition converted to purchase: ${JSON.stringify(convertPoRes.data)}`);
    const newPurchaseId = Number(convertPoRes.data.purchaseId);

    const reqDetailAfter = await apiFetch(`/api/requisitions/${reqId}`, token);
    assert(reqDetailAfter.data.status === "converted", "Requisition status updated to 'converted'");

    const stockAfterPO = Number((await apiFetch(`/api/products/${childId}`, token)).data.stock);
    assert(stockAfterPO > stockBeforePO, `PO conversion atomically incremented stock (was ${stockBeforePO}, now ${stockAfterPO})`);

    // 17d: Landed Costs Allocation: Penny-rounding remainder & AVCO update
    const landedRes = await apiFetch(`/api/purchases/${newPurchaseId}/landed-costs`, token, {
      method: "POST",
      body: {
        costType: "شحن وتخليص جمركي",
        amountLyd: 30.0,
        allocationMethod: "by_value",
        notes: "بوليصة شحن رقم 77665",
      },
    });
    assert(landedRes.status === 201, `Landed cost allocated: ${JSON.stringify(landedRes.data)}`);
    assert(approxEq(landedRes.data.amountLyd, 30.0), "Total landed cost recorded as 30.0 LYD");

    const totalAllocatedLines = landedRes.data.allocations.reduce((acc, a) => acc + Number(a.allocatedLyd), 0);
    assert(approxEq(totalAllocatedLines, 30.0), `Zero penny leakage in landed cost allocation (sum=${totalAllocatedLines})`);

    const getLanded = await apiFetch(`/api/purchases/${newPurchaseId}/landed-costs`, token);
    assert(getLanded.ok && getLanded.data.length > 0, "Fetched purchase landed costs history");

    // Verify packaging return & invoice deletion multiplier (containedUnits = 10) + vault cash reversal
    const childStockBeforePack2 = Number((await apiFetch(`/api/products/${childId}`, token)).data.stock);
    const vBeforePackDel = Number(dbQuery("SELECT balance FROM vaults WHERE id = 1")[0].balance);
    const packSale2 = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        type: "Standard",
        paymentMethod: "CASH",
        paidLyd: 40.0,
        vaultId: 1,
        items: [
          {
            productId: childId,
            quantity: 2, // 2 packages = 20 base pieces
            unitPriceLyd: 20.0,
            packagingId: packId,
            containedUnits: 10,
          },
        ],
      },
    });
    assert(packSale2.status === 201, `2-package sale created: ${JSON.stringify(packSale2.data)}`);
    const packInv2Id = Number(packSale2.data.id);
    const packInv2Detail = await apiFetch(`/api/invoices/${packInv2Id}`, token);
    assert(Number(packInv2Detail.data.items[0].containedUnits) === 10, "GET /invoices/:id includes containedUnits=10");

    // Return 1 package -> must restore 10 base pieces & refund 20 LYD
    const packRetRes = await apiFetch(`/api/invoices/${packInv2Id}/returns`, token, {
      method: "POST",
      body: { items: [{ itemId: packInv2Detail.data.items[0].id, returnQty: 1 }] },
    });
    assert(packRetRes.ok, "1-package return succeeded");
    const childAfterPackRet = await apiFetch(`/api/products/${childId}`, token);
    assert(
      approxEq(childAfterPackRet.data.stock, childStockBeforePack2 - 10),
      `1-package return restored 10 base pieces (got ${childAfterPackRet.data.stock})`,
    );

    // Delete remainder of 2-package invoice -> must restore remaining 10 base pieces & reverse remaining 20 LYD vault cash
    const packDelRes = await apiFetch(`/api/invoices/${packInv2Id}`, token, { method: "DELETE" });
    assert(packDelRes.ok, "Delete packaging invoice succeeded");
    const childAfterPackDel = await apiFetch(`/api/products/${childId}`, token);
    assert(
      approxEq(childAfterPackDel.data.stock, childStockBeforePack2),
      `Deleting remainder of packaged invoice restored remaining 10 base pieces (got ${childAfterPackDel.data.stock})`,
    );
    const vAfterPackDel = Number(dbQuery("SELECT balance FROM vaults WHERE id = 1")[0].balance);
    assert(approxEq(vAfterPackDel, vBeforePackDel), `Vault 1 balance cleanly reversed after packaging return+delete (${vAfterPackDel} === ${vBeforePackDel})`);

    // 17e: Daily Financial Rollup, Partner Ledger Parity (after return) & RS-232 Scale Validation
    const rollupRes = await apiFetch("/api/finance/daily-summaries/rollup", token, {
      method: "POST",
      body: { date: todayStr },
    });
    assert(rollupRes.ok && Number(rollupRes.data?.card_sales_lyd) >= 40, `Daily summary rollup captures split card_sales_lyd=${rollupRes.data?.card_sales_lyd}`);
    const listRollup = await apiFetch(`/api/finance/daily-summaries?from=${todayStr}&to=${todayStr}`, token);
    assert(listRollup.ok && listRollup.data?.length >= 1, "Daily summaries listing succeeded");

    const custDebtSummary = await apiFetch(`/api/customers/${creditCustId}`, token);
    const custStmt = await apiFetch(`/api/customers/${creditCustId}/statement`, token);
    const partnerLedger = await apiFetch(`/api/finance/partner-ledger?type=customer&id=${creditCustId}`, token);
    const expectedDebt = Number(custDebtSummary.data.totalDebt || 0);
    assert(
      approxEq(custStmt.data.closingBalanceLyd, expectedDebt) && approxEq(partnerLedger.data.currentBalanceLyd, expectedDebt),
      `Customer statement (${custStmt.data.closingBalanceLyd}) & partner ledger (${partnerLedger.data.currentBalanceLyd}) match true net debt (${expectedDebt}) after returns`,
    );

    const scalePorts = await apiFetch("/api/hardware/scale/ports", token);
    assert(scalePorts.ok && Array.isArray(scalePorts.data?.ports), "Listed serial scale COM ports cleanly");
    const badScalePort = await apiFetch("/api/hardware/scale/read", token, {
      method: "POST",
      body: { portName: "COM1; calc.exe" },
    });
    assert(badScalePort.status === 400, `Unsafe RS-232 port rejected cleanly (status=${badScalePort.status})`);

    passedSteps++;
    console.log("  ✅ Step 17 Passed: Packaging barcodes, scrap write-offs, auto-replenish & landed costs verified.\n");

    // STEP 18: Mobile Companion QR Pairing, Role Isolation, Lookup, Remote Print Queue & Revocation
    console.log("Step 18: Verifying Mobile Companion QR pairing, live overview, print queue & revocation...");
    const qrRes = await apiFetch("/api/mobile/pair/create-qr", token, {
      method: "POST",
      body: { role: "salesman" },
    });
    assert(qrRes.ok && qrRes.data?.code && qrRes.data?.secret, "Generated mobile pairing QR code for salesman");

    const redeemRes = await apiFetch("/api/mobile/pair/redeem", null, {
      method: "POST",
      body: { code: qrRes.data.code, secret: qrRes.data.secret, deviceName: "Test-Galaxy-S24" },
    });
    assert(redeemRes.ok && redeemRes.data?.token && redeemRes.data?.device?.id, "Redeemed QR code into device JWT");
    const mobileToken = redeemRes.data.token;
    const mobileDeviceId = redeemRes.data.device.id;

    // Reusing single-use QR ticket must fail
    const replayQr = await apiFetch("/api/mobile/pair/redeem", null, {
      method: "POST",
      body: { code: qrRes.data.code, secret: qrRes.data.secret, deviceName: "Replay" },
    });
    assert(replayQr.status === 401, "Single-use QR code cannot be replayed");

    // Salesman overview omits vaults & lowStock owner data
    const salesmanOv = await apiFetch("/api/mobile/overview", mobileToken);
    assert(
      salesmanOv.ok && salesmanOv.data?.isOwner === false && Array.isArray(salesmanOv.data?.vaults) && salesmanOv.data.vaults.length === 0,
      "Salesman mobile overview isolates vault balances cleanly",
    );

    // Admin overview includes vaults
    const adminOv = await apiFetch("/api/mobile/overview", token);
    assert(adminOv.ok && adminOv.data?.isOwner === true && adminOv.data.vaults.length >= 5, "Admin mobile overview includes live vaults");

    // Fast camera catalog lookup finds packaging & product
    const lookupRes = await apiFetch(`/api/mobile/catalog-lookup?q=${encodeURIComponent(genBc1.data.barcode)}`, mobileToken);
    assert(lookupRes.ok && Array.isArray(lookupRes.data?.products) && lookupRes.data.products.length >= 1, "Mobile catalog lookup matched product barcode");

    // Queue remote counter print job from mobile & complete from the desktop app
    const anyInv = await apiFetch("/api/invoices", mobileToken);
    const sampleInvId = anyInv.data[0].id;
    const printReq = await apiFetch(`/api/mobile/print-invoice/${sampleInvId}`, mobileToken, { method: "POST" });
    assert(printReq.status === 201 && printReq.data?.jobId, "Mobile counter print job queued");

    const pendingJobs = await apiFetch("/api/mobile/print-jobs/pending", null, { headers: { "X-Desktop-Key": DESKTOP_KEY } });
    assert(pendingJobs.ok && pendingJobs.data?.jobs?.some((j) => j.jobId === printReq.data.jobId), "The desktop app fetched the pending print job");

    const doneJob = await apiFetch(`/api/mobile/print-jobs/${printReq.data.jobId}/complete`, null, {
      method: "POST",
      headers: { "X-Desktop-Key": DESKTOP_KEY },
      body: { success: true },
    });
    assert(doneJob.ok, "Completed remote counter print job cleanly");

    // Phone period report: same formulas as the PC daily summary; profit/expenses only for owner phones
    const ownerReport = await apiFetch("/api/mobile/report?period=today", token);
    const pcDaily = await apiFetch("/api/reports/daily-summary", token);
    assert(ownerReport.ok && pcDaily.ok, "Owner phone report and PC daily summary loaded");
    for (const k of ["invoiceCount", "netSalesLyd", "returnsLyd", "collectedLyd", "newCreditLyd", "grossProfitLyd", "expensesLyd", "outstandingDebtLyd"]) {
      assert(
        Math.abs(Number(ownerReport.data[k]) - Number(pcDaily.data[k])) < 0.01,
        `Phone report ${k} matches PC daily summary (${ownerReport.data[k]} vs ${pcDaily.data[k]})`,
      );
    }
    const monthReport = await apiFetch("/api/mobile/report?period=month", token);
    assert(
      monthReport.ok && monthReport.data.from.endsWith("-01") && monthReport.data.netSalesLyd >= ownerReport.data.netSalesLyd - 0.01,
      "Month report starts on the 1st and covers today's sales",
    );
    const salesmanReport = await apiFetch("/api/mobile/report?period=week", mobileToken);
    assert(
      salesmanReport.ok && salesmanReport.data.isOwner === false &&
        salesmanReport.data.grossProfitLyd === undefined && salesmanReport.data.expensesLyd === undefined,
      "Salesman phone report hides profit and expenses",
    );
    assert(
      Array.isArray(salesmanReport.data.topDebtors) && Array.isArray(salesmanReport.data.lowStockItems),
      "Phone report lists top debtors and low-stock items",
    );

    // Revoking device token immediately locks phone out with 401
    const revokeRes = await apiFetch(`/api/mobile/devices/${mobileDeviceId}/revoke`, token, { method: "POST" });
    assert(revokeRes.ok, "Admin revoked paired mobile device");
    const afterRevoke = await apiFetch("/api/mobile/overview", mobileToken);
    assert(afterRevoke.status === 401, "Revoked mobile device rejected immediately with 401");

    passedSteps++;
    console.log("  ✅ Step 18 Passed: Mobile QR pairing, role isolation, catalog lookup, counter print & revocation verified.\n");

    // STEP 19: Whole-Invoice Discounts (LYD & %), Minimum Price & Cashier Cap Guards, Pro-Rata Returns & Proforma Discounts
    console.log("Step 19: Testing whole-invoice discounts (LYD/%), minPrice & maxDiscountPct guards, pro-rata returns & Proforma...");
    const discProdRes = await apiFetch("/api/products", token, {
      method: "POST",
      body: {
        name: "منشار كهربائي اختبار الخصم",
        category: "معدات",
        unit: "قطعة",
        costLyd: 70,
        sellPriceLyd: 100,
        minSellPriceLyd: 85,
        stock: 20,
      },
    });
    assert(discProdRes.status === 201, "Discount test product created");
    const discProdId = Number(discProdRes.data.id);

    const pennyProdRes = await apiFetch("/api/products", token, {
      method: "POST",
      body: {
        name: "مفك براغي تقريب السنتات",
        category: "معدات",
        unit: "قطعة",
        costLyd: 5,
        sellPriceLyd: 10,
        stock: 10,
      },
    });
    assert(pennyProdRes.status === 201, "Penny-rounding product created");
    const pennyProdId = Number(pennyProdRes.data.id);

    // 19a: 10% whole-invoice discount on 3x100 = 300 -> net 270, discount 30
    const pctDiscInv = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        paymentMethod: "CASH",
        paidLyd: 270,
        discountMode: "pct",
        discountPct: 10,
        items: [{ productId: discProdId, quantity: 3, unitPriceLyd: 100 }],
      },
    });
    assert(
      pctDiscInv.status === 201 &&
        approxEq(pctDiscInv.data.totalLyd, 270) &&
        approxEq(pctDiscInv.data.discountLyd, 30),
      `10% invoice discount computed total=270 & discount=30 (got ${JSON.stringify(pctDiscInv.data)})`,
    );

    // 19b: 5 LYD whole-invoice discount on 3x10 = 30 -> net 25.00 exact + full return refunds exact 25.00
    const lydDiscInv = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        paymentMethod: "CASH",
        paidLyd: 25,
        discountMode: "lyd",
        invoiceDiscountLyd: 5,
        items: [{ productId: pennyProdId, quantity: 3, unitPriceLyd: 10 }],
      },
    });
    assert(
      lydDiscInv.status === 201 &&
        approxEq(lydDiscInv.data.totalLyd, 25) &&
        approxEq(lydDiscInv.data.discountLyd, 5),
      `5 LYD invoice discount computed total=25 & discount=5 (got ${JSON.stringify(lydDiscInv.data)})`,
    );
    const lydInvDetail = await apiFetch(`/api/invoices/${lydDiscInv.data.id}`, token);
    assert(lydInvDetail.ok && lydInvDetail.data.items.length === 1, "Fetched discounted invoice detail");
    const retDiscRes = await apiFetch(`/api/invoices/${lydDiscInv.data.id}/returns`, token, {
      method: "POST",
      body: { items: [{ itemId: lydInvDetail.data.items[0].id, returnQty: 3 }] },
    });
    assert(
      retDiscRes.ok &&
        approxEq(retDiscRes.data.returnedValueLyd, 25) &&
        approxEq(retDiscRes.data.refundedLyd, 25),
      `Full return on pro-rata discounted invoice refunded exact 25 LYD without over-refund (got ${JSON.stringify(retDiscRes.data)})`,
    );

    // 19c: Minimum price guard rejects 20% whole-bill discount (100 -> 80 < minSell 85)
    const minPriceBlock = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        paymentMethod: "CASH",
        paidLyd: 80,
        discountMode: "pct",
        discountPct: 20,
        items: [{ productId: discProdId, quantity: 1, unitPriceLyd: 100 }],
      },
    });
    assert(
      minPriceBlock.status === 400 && minPriceBlock.data?.code === "MIN_PRICE_EXCEEDED",
      `Whole-bill discount blocked below minSellPriceLyd (status=${minPriceBlock.status}, code=${minPriceBlock.data?.code})`,
    );

    // 19d: Cashier with maxDiscountPct=5 is blocked at 10% and allowed at 5%
    const createCashierRes = await apiFetch("/api/users", token, {
      method: "POST",
      body: {
        username: "disc_cashier",
        password: "Password123!",
        role: "cashier",
        permissions: ["sales", "can_give_discount"],
        maxDiscountPct: 5,
      },
    });
    assert(createCashierRes.status === 201, "Created discount-capped cashier user");
    const cashierLogin = await apiFetch("/api/auth/login", null, {
      method: "POST",
      body: { username: "disc_cashier", password: "Password123!" },
    });
    assert(
      cashierLogin.ok &&
        Number(cashierLogin.data?.user?.maxDiscountPct) === 5 &&
        cashierLogin.data?.token,
      "Cashier login exposes maxDiscountPct=5",
    );
    const cashierToken = cashierLogin.data.token;

    const overCapSale = await apiFetch("/api/invoices", cashierToken, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        paymentMethod: "CASH",
        paidLyd: 90,
        discountMode: "pct",
        discountPct: 10,
        items: [{ productId: discProdId, quantity: 1, unitPriceLyd: 100 }],
      },
    });
    assert(
      overCapSale.status === 400 && overCapSale.data?.code === "DISCOUNT_NOT_ALLOWED",
      `Cashier >5% discount rejected cleanly (status=${overCapSale.status}, code=${overCapSale.data?.code})`,
    );

    const withinCapSale = await apiFetch("/api/invoices", cashierToken, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        paymentMethod: "CASH",
        paidLyd: 95,
        discountMode: "pct",
        discountPct: 5,
        items: [{ productId: discProdId, quantity: 1, unitPriceLyd: 100 }],
      },
    });
    assert(
      withinCapSale.status === 201 &&
        approxEq(withinCapSale.data.totalLyd, 95) &&
        approxEq(withinCapSale.data.discountLyd, 5),
      "Cashier within 5% cap succeeded with net=95 & discount=5",
    );

    // 19e: Proforma quote with 15% discount succeeds without deducting stock
    const discStockBeforeQuote = Number(dbQuery("SELECT stock FROM products WHERE id = ?", [discProdId])[0].stock);
    const proformaDisc = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: creditCustId,
        paymentMethod: "CASH",
        paidLyd: 0,
        type: "Proforma",
        discountMode: "pct",
        discountPct: 15,
        items: [{ productId: discProdId, quantity: 1, unitPriceLyd: 100 }],
      },
    });
    const discStockAfterQuote = Number(dbQuery("SELECT stock FROM products WHERE id = ?", [discProdId])[0].stock);
    assert(
      proformaDisc.status === 201 &&
        approxEq(proformaDisc.data.totalLyd, 85) &&
        approxEq(proformaDisc.data.discountLyd, 15) &&
        discStockBeforeQuote === discStockAfterQuote,
      "Proforma quote accepted 15% discount with zero stock deduction",
    );

    passedSteps++;
    console.log("  ✅ Step 19 Passed: Whole-invoice LYD/% discounts, minPrice & maxDiscountPct guards, pro-rata return & Proforma verified.\n");

    // STEP 20: Multi-Warehouse & Off-Site Storage End-to-End (CRUD, Transfers, Split Alerts, Sales/Purchases/Scrap/Unpack/Stocktaking)
    console.log("Step 20: Testing Multi-Warehouse & Off-Site Storage end-to-end...");

    // 20a: Verify default Shop warehouse #1 & create External Storage #2
    const whListInit = await apiFetch("/api/warehouses", token);
    assert(
      whListInit.ok && Array.isArray(whListInit.data) && whListInit.data.some((w) => Number(w.id) === 1 && w.isDefault === true),
      "Default main shop warehouse (#1) exists",
    );
    const lockWh1 = await apiFetch("/api/warehouses/1", token, { method: "PUT", body: { isActive: false } });
    assert(lockWh1.status === 400, "Default Shop warehouse #1 cannot be deactivated");

    const extWhCreate = await apiFetch("/api/warehouses", token, {
      method: "POST",
      body: { name: "المخزن الخارجي - طريق المطار", address: "طريق المطار", phone: "0915554433" },
    });
    assert(extWhCreate.status === 201 && extWhCreate.data?.id && extWhCreate.data?.code?.startsWith("WH-"), "Created External Storage warehouse");
    const extWhId = Number(extWhCreate.data.id);

    const extWhUpdate = await apiFetch(`/api/warehouses/${extWhId}`, token, {
      method: "PUT",
      body: { name: "المخزن الخارجي الرئيسي", phone: "0915554499", isActive: true },
    });
    assert(extWhUpdate.ok && extWhUpdate.data.name === "المخزن الخارجي الرئيسي", "Updated external warehouse metadata");

    // 20b: Create product strictly in External Storage #2 (0 in Shop #1) & configure shelf rack
    const extOnlyProdRes = await apiFetch("/api/products", token, {
      method: "POST",
      body: {
        name: "ضاغط هواء صناعي 200 لتر",
        category: "معدات",
        unit: "قطعة",
        costLyd: 1500,
        sellPriceLyd: 2100,
        minSellPriceLyd: 1850,
        stock: 12,
        minStock: 4,
        warehouseId: extWhId,
      },
    });
    assert(extOnlyProdRes.status === 201, "Created product directly inside External Storage #2");
    const extProdId = Number(extOnlyProdRes.data.id);
    assert(
      extOnlyProdRes.data.warehouseStocks.find((w) => w.warehouseId === 1)?.stock === 0 &&
        extOnlyProdRes.data.warehouseStocks.find((w) => w.warehouseId === extWhId)?.stock === 12,
      "Product warehouseStocks shows 0 in Shop #1 and 12 in External #2",
    );

    const rackRes = await apiFetch(`/api/warehouses/${extWhId}/rack`, token, {
      method: "PUT",
      body: { productId: extProdId, locationRack: "R-04", minStock: 3 },
    });
    assert(rackRes.ok && rackRes.data.locationRack === "R-04", "Updated shelf rack location on External Storage #2");

    // 20c: Shop POS (#1) rejects sale when stock is only in External Storage #2, with helpful hint
    const shopPosBlocked = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        warehouseId: 1,
        paymentMethod: "CASH",
        paidLyd: 2100,
        type: "Standard",
        items: [{ productId: extProdId, quantity: 1, unitPriceLyd: 2100 }],
      },
    });
    assert(
      shopPosBlocked.status === 400 &&
        shopPosBlocked.data?.code === "INSUFFICIENT_STOCK" &&
        String(shopPosBlocked.data?.error || "").includes("المخزن الخارجي الرئيسي"),
      `Shop POS rejected external-only item with warehouse hint (got ${JSON.stringify(shopPosBlocked.data)})`,
    );

    // 20d: Direct external delivery sale, partial return & invoice delete restore exact WH #2 stock
    const extSaleRes = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        warehouseId: extWhId,
        paymentMethod: "CASH",
        paidLyd: 6300,
        type: "Standard",
        items: [{ productId: extProdId, quantity: 3, unitPriceLyd: 2100 }],
      },
    });
    assert(extSaleRes.status === 201 && Number(extSaleRes.data.warehouseId) === extWhId, "Direct External Storage sale succeeded");
    const extInvId = Number(extSaleRes.data.id);
    const extInvDetail = await apiFetch(`/api/invoices/${extInvId}`, token);
    const extLineId = Number(extInvDetail.data.items[0].id);

    const extReturnRes = await apiFetch(`/api/invoices/${extInvId}/returns`, token, {
      method: "POST",
      body: { items: [{ itemId: extLineId, returnQty: 1 }] },
    });
    assert(extReturnRes.ok, "Partial return on External Storage invoice succeeded");
    let extProdSnap = await apiFetch(`/api/products/${extProdId}`, token);
    assert(
      extProdSnap.data.warehouseStocks.find((w) => w.warehouseId === extWhId)?.stock === 10 &&
        extProdSnap.data.warehouseStocks.find((w) => w.warehouseId === 1)?.stock === 0,
      "Return restored 1 unit strictly to External #2 (12-3+1=10)",
    );

    const extDelRes = await apiFetch(`/api/invoices/${extInvId}`, token, { method: "DELETE" });
    assert(extDelRes.ok, "Deleted External Storage invoice");
    extProdSnap = await apiFetch(`/api/products/${extProdId}`, token);
    assert(
      extProdSnap.data.warehouseStocks.find((w) => w.warehouseId === extWhId)?.stock === 12,
      "Deleting External Storage invoice restored remaining 2 units to External #2 (12)",
    );

    // Proforma quote converted with warehouseId=extWhId deducts WH #2
    const extQuote = await apiFetch("/api/invoices", token, {
      method: "POST",
      body: {
        customerId: walkinCustomer.id,
        warehouseId: 1,
        type: "Proforma",
        items: [{ productId: extProdId, quantity: 1, unitPriceLyd: 2100 }],
      },
    });
    assert(extQuote.status === 201, "Created Proforma quote");
    const convFailWh1 = await apiFetch(`/api/invoices/${extQuote.data.id}/convert`, token, {
      method: "POST",
      body: { warehouseId: 1, paidLyd: 2100, paymentMethod: "CASH" },
    });
    assert(convFailWh1.status === 400 && convFailWh1.data?.code === "INSUFFICIENT_STOCK", "Quote conversion blocked in Shop #1");
    const convOkWh2 = await apiFetch(`/api/invoices/${extQuote.data.id}/convert`, token, {
      method: "POST",
      body: { warehouseId: extWhId, paidLyd: 2100, paymentMethod: "CASH" },
    });
    assert(convOkWh2.ok && Number(convOkWh2.data.warehouseId) === extWhId, "Quote converted using External Storage #2 (WH#2 stock=11)");

    // 20e: Split low-stock alerts (shopTransferNeeded vs supplierReorderNeeded) & Atomic Instant Transfer
    const lowStockRes = await apiFetch("/api/dashboard/low-stock", token);
    const extAlert = lowStockRes.data.find((p) => Number(p.id) === extProdId);
    assert(
      extAlert &&
        extAlert.shopTransferNeeded === true &&
        extAlert.supplierReorderNeeded === false &&
        extAlert.warehouseAlerts.includes("shop_transfer_needed"),
      `Dashboard low-stock flags shopTransferNeeded without supplierReorderNeeded: ${JSON.stringify(extAlert)}`,
    );
    const reorderRes = await apiFetch("/api/reports/reorder", token);
    const reorderExt = reorderRes.data.suggestions.find((s) => Number(s.productId) === extProdId);
    assert(
      reorderExt && reorderExt.suggestedQty === 0 && reorderExt.suggestedTransferQty === 4,
      `Reorder report suggests transfer of 4 and 0 supplier purchase: ${JSON.stringify(reorderExt)}`,
    );

    const overTrf = await apiFetch("/api/warehouses/transfers", token, {
      method: "POST",
      body: { fromWarehouseId: extWhId, toWarehouseId: 1, items: [{ productId: extProdId, quantity: 50 }] },
    });
    assert(overTrf.status === 400 && overTrf.data?.code === "INSUFFICIENT_STOCK", "Over-limit transfer rejected cleanly");

    const trfRes20 = await apiFetch("/api/warehouses/transfers", token, {
      method: "POST",
      body: {
        fromWarehouseId: extWhId,
        toWarehouseId: 1,
        notes: "تزويد صالة العرض بالضواغط",
        items: [{ productId: extProdId, quantity: 5 }],
      },
    });
    assert(trfRes20.status === 201 && trfRes20.data.transferNumber.startsWith("TR-"), "Atomic transfer completed");
    const trfHistory = await apiFetch("/api/warehouses/transfers", token);
    assert(trfHistory.ok && trfHistory.data.some((t) => Number(t.id) === Number(trfRes20.data.id)), "Transfer listed in transfer history");

    const matrixRes = await apiFetch("/api/warehouses/stock-matrix", token);
    const matrixItem = matrixRes.data.items.find((it) => Number(it.productId) === extProdId);
    assert(
      matrixItem &&
        approxEq(matrixItem.shopStock, 5) &&
        approxEq(matrixItem.externalStock, 6) &&
        approxEq(matrixItem.totalStock, 11) &&
        matrixItem.byWarehouse[String(extWhId)]?.locationRack === "R-04",
      `Stock matrix reflects Shop=5, External=6, Total=11 & rack R-04: ${JSON.stringify(matrixItem)}`,
    );

    // 20f: Purchase to External Storage #2 + Purchase Return + Scrap + Unpack + WH#2 Stocktaking
    const purWh2 = await apiFetch("/api/purchases", token, {
      method: "POST",
      body: {
        supplierId: supId,
        warehouseId: extWhId,
        paidLyd: 0,
        items: [{ productId: extProdId, quantity: 3, unitCost: 1500, costCurrency: "LYD" }],
      },
    });
    assert(purWh2.status === 201 && Number(purWh2.data.warehouseId) === extWhId, "Purchase received into External Storage #2");
    const purWh2Detail = await apiFetch(`/api/purchases/${purWh2.data.id}`, token);
    const purWh2Ret = await apiFetch(`/api/purchases/${purWh2.data.id}/returns`, token, {
      method: "POST",
      body: { items: [{ purchaseItemId: purWh2Detail.data.items[0].id, qty: 1 }] },
    });
    assert(purWh2Ret.ok, "Purchase return from External Storage #2 succeeded (WH#2=8)");

    const boxWh2Res = await apiFetch("/api/products", token, {
      method: "POST",
      body: {
        name: "طقم فيوزات جملة",
        category: "كهرباء",
        unit: "علبة",
        costLyd: 50,
        sellPriceLyd: 80,
        stock: 4,
        warehouseId: extWhId,
      },
    });
    const boxWh2Id = Number(boxWh2Res.data.id);
    const unpackWh2Res = await apiFetch(`/api/products/${boxWh2Id}/unpack`, token, {
      method: "POST",
      body: { warehouseId: extWhId, packagesCount: 1, piecesPerPackage: 10, piecePriceLyd: 10, pieceCostLyd: 5 },
    });
    assert(unpackWh2Res.ok, "Unpack inside External Storage #2 succeeded");
    const looseWh2Id = Number(unpackWh2Res.data.child.id);
    assert(
      unpackWh2Res.data.parent.warehouseStocks.find((w) => w.warehouseId === extWhId)?.stock === 3 &&
        unpackWh2Res.data.child.warehouseStocks.find((w) => w.warehouseId === extWhId)?.stock === 10 &&
        unpackWh2Res.data.child.warehouseStocks.find((w) => w.warehouseId === 1)?.stock === 0,
      "Unpack modified only External Storage #2",
    );

    const scrapWh2Res = await apiFetch("/api/scraps", token, {
      method: "POST",
      body: { productId: looseWh2Id, warehouseId: extWhId, quantity: 2, reason: "BREAKAGE", notes: "تلف بالمخزن الخارجي" },
    });
    assert(scrapWh2Res.status === 201 && Number(scrapWh2Res.data.warehouseId) === extWhId, "Scrap from WH #2 succeeded (WH#2=8)");

    const stWh2Res = await apiFetch("/api/stocktaking", token, {
      method: "POST",
      body: { title: "جرد المخزن الخارجي الشامل", warehouseId: extWhId },
    });
    assert(stWh2Res.status === 201 && Number(stWh2Res.data.warehouseId) === extWhId, "Stocktaking session started for WH #2");
    const stWh2Detail = await apiFetch(`/api/stocktaking/${stWh2Res.data.id}`, token);
    const stLooseLine = stWh2Detail.data.items.find((it) => Number(it.productId) === looseWh2Id);
    assert(approxEq(stLooseLine.systemStock, 8), `WH #2 stocktaking snapshot shows 8 (got ${stLooseLine.systemStock})`);
    await apiFetch(`/api/stocktaking/${stWh2Res.data.id}/items/${stLooseLine.id}`, token, {
      method: "PUT",
      body: { countedStock: 7 },
    });
    const stWh2Apply = await apiFetch(`/api/stocktaking/${stWh2Res.data.id}/apply`, token, { method: "POST" });
    assert(stWh2Apply.ok, "Applied WH #2 stocktaking variance (-1 -> 7)");

    // 20g: Global SQLite multi-warehouse & ledger consistency invariants
    const whSumCheck = dbQuery(`
      SELECT p.id, p.name, p.stock AS p_stock, COALESCE(SUM(ws.stock), 0) AS ws_sum
      FROM products p
      LEFT JOIN warehouse_stock ws ON ws.product_id = p.id
      GROUP BY p.id
    `);
    for (const row of whSumCheck) {
      assert(
        approxEq(row.p_stock, row.ws_sum),
        `SUM(warehouse_stock.stock)=${row.ws_sum} !== products.stock=${row.p_stock} for product #${row.id} (${row.name})`,
      );
    }
    const movGlobalCheck = dbQuery(`
      SELECT p.id, p.stock AS p_stock, COALESCE(SUM(m.change), 0) AS m_sum
      FROM products p
      LEFT JOIN stock_movements m ON m.product_id = p.id
      GROUP BY p.id
    `);
    for (const row of movGlobalCheck) {
      assert(
        approxEq(row.p_stock, row.m_sum),
        `Global SUM(stock_movements.change)=${row.m_sum} !== products.stock=${row.p_stock} for product #${row.id}`,
      );
    }
    const movPerWhCheck = dbQuery(`
      SELECT w.id AS wh_id, p.id AS prod_id,
             COALESCE((SELECT stock FROM warehouse_stock ws WHERE ws.warehouse_id = w.id AND ws.product_id = p.id), 0) AS ws_stock,
             COALESCE((SELECT SUM(m.change) FROM stock_movements m WHERE m.warehouse_id = w.id AND m.product_id = p.id), 0) AS m_sum
      FROM warehouses w CROSS JOIN products p
    `);
    for (const row of movPerWhCheck) {
      assert(
        approxEq(row.ws_stock, row.m_sum),
        `Per-warehouse SUM(stock_movements.change)=${row.m_sum} !== warehouse_stock=${row.ws_stock} for wh=${row.wh_id}, prod=${row.prod_id}`,
      );
    }

    passedSteps++;
    console.log("  ✅ Step 20 Passed: Multi-Warehouse CRUD, transfers, split alerts, WH-scoped ops & SQLite invariants verified.\n");

    // STEP 21: JSON Backup Roundtrip (incl. Multi-Warehouse Tables), Clean `reset.ts` Truncation & Live-DB Safety Guard
    console.log("Step 21: Verifying JSON backup export/import, clean reset.ts & live-DB safety guard...");
    const backupExport = await apiFetch("/api/backup", token);
    assert(
      backupExport.ok &&
        backupExport.data?.data?.invoices?.length >= 3 &&
        Array.isArray(backupExport.data?.data?.productPackagings) &&
        Array.isArray(backupExport.data?.data?.stockScraps) &&
        Array.isArray(backupExport.data?.data?.purchaseLandedCosts) &&
        backupExport.data?.data?.warehouses?.length >= 2 &&
        backupExport.data?.data?.warehouseStock?.length >= 1 &&
        backupExport.data?.data?.stockTransfers?.length >= 1 &&
        backupExport.data?.data?.stockTransferItems?.length >= 1 &&
        Array.isArray(backupExport.data?.data?.dailyFinanceSummaries) &&
        Array.isArray(backupExport.data?.data?.mobileDevices) &&
        Array.isArray(backupExport.data?.data?.mobilePrintJobs),
      "Full 56-table JSON backup exported (including warehouses, warehouseStock, stockTransfers & mobile tables)",
    );
    const restore = body => apiFetch("/api/backup/import", token, { method: "POST", body });
    const rowsBefore = () => JSON.stringify(dbQuery("SELECT id,invoice_id,quantity FROM invoice_items ORDER BY id"));
    const preserved = rowsBefore();
    const unitsKept = unitNames();
    assert(unitsKept.split(",").includes("متر*") && !unitsKept.includes("كيس"), `A product brought its unit back with its rule (got ${unitsKept})`);
    for (const change of [
      data => { delete data.invoiceItems; },
      data => { data.invoiceItems.pop(); },
      data => { delete data.users; },
      data => { delete data.units; },
      data => { data.products[0].id = data.products[1].id; }, // fail during INSERT after deletes
    ]) {
      const damaged = structuredClone(backupExport.data);
      change(damaged.data);
      const result = await restore(damaged);
      assert(result.status === 400 && rowsBefore() === preserved, "Incomplete or conflicting restore rejected with original lines intact");
    }
    // Block only the temporary shop's snapshot directory, even as an administrator.
    fs.renameSync(BACKUP_TMP_DIR, BACKUP_TMP_DIR + "-saved");
    try {
      fs.writeFileSync(BACKUP_TMP_DIR, "test blocker");
      const unavailable = await restore(backupExport.data);
      assert(unavailable.status === 503 && unavailable.data.code === "SNAPSHOT_FAILED" && rowsBefore() === preserved,
        "Restore requires a successful pre-restore snapshot");
    } finally {
      fs.unlinkSync(BACKUP_TMP_DIR);
      fs.renameSync(BACKUP_TMP_DIR + "-saved", BACKUP_TMP_DIR);
    }
    const backupImport = await apiFetch("/api/backup/import", token, {
      method: "POST",
      body: backupExport.data,
    });
    assert(backupImport.ok && backupImport.data?.success && unitNames() === unitsKept, "JSON backup imported cleanly with FK integrity");
    const older = structuredClone(backupExport.data);
    delete older.data.units;
    delete older.counts.units;
    const olderImport = await restore(older);
    assert(olderImport.ok && unitNames() === unitsKept, `A backup from before the units list is accepted and the list stays (got ${olderImport.status}, ${unitNames()})`);

    // Stop child API server completely before running reset.ts
    await stopChild(apiChild);
    apiChild = null;

    // 21a: the pnpm script starts in scripts/, unlike direct runs from the root.
    for (const cwd of [WORKSPACE_ROOT, path.join(WORKSPACE_ROOT, "scripts")]) {
      const env = { ...process.env, DATABASE_URL: `file:${TEST_DB_PATH}`, CONFIRM_RESET: "" };
      const marker = dbQuery("SELECT COUNT(*) AS n FROM invoices")[0].n;
      let refused = false;
      try {
        execFileSync(process.platform === "win32" ? "cmd.exe" : TSX_BIN,
          [...(process.platform === "win32" ? ["/c", TSX_BIN] : []), path.join(WORKSPACE_ROOT, "scripts/src/reset.ts")],
          { cwd, env, stdio: "pipe" });
      } catch (e) { refused = String(e.stderr).includes("[SAFETY GUARD]"); }
      assert(refused && marker > 0 && dbQuery("SELECT COUNT(*) AS n FROM invoices")[0].n === marker,
        "unconfirmed reset refused with data intact from " + cwd);
    }
    // 21b: Run reset.ts against isolated TEST_DB_PATH and verify clean Day-1 truncation + 5-vault & WH-MAIN re-seed
    execFileSync(
      process.platform === "win32" ? "cmd.exe" : TSX_BIN,
      process.platform === "win32"
        ? ["/c", TSX_BIN, path.resolve(WORKSPACE_ROOT, "scripts/src/reset.ts")]
        : [path.resolve(WORKSPACE_ROOT, "scripts/src/reset.ts")],
      {
        cwd: WORKSPACE_ROOT,
        env: { ...process.env, DATABASE_URL: `file:${TEST_DB_PATH}`, CONFIRM_RESET: "YES" },
        stdio: "pipe",
      },
    );

    for (const emptyTbl of [
      "products",
      "categories",
      "invoices",
      "invoice_items",
      "write_receipts",
      "purchases",
      "suppliers",
      "expenses",
      "transactions",
      "salary_advances",
      "salary_payments",
      "employees",
      "audit_logs",
      "warehouse_stock",
      "stock_transfers",
      "stock_transfer_items",
    ]) {
      const cnt = Number(dbQuery(`SELECT COUNT(*) AS c FROM "${emptyTbl}"`)[0].c);
      assert(cnt === 0, `Operational table ${emptyTbl} truncated to 0 rows (got ${cnt})`);
    }
    const vaultsAfterReset = Number(dbQuery("SELECT COUNT(*) AS c FROM vaults")[0].c);
    const adminAfterReset = Number(dbQuery("SELECT COUNT(*) AS c FROM users WHERE username='admin'")[0].c);
    const custAfterReset = Number(dbQuery("SELECT COUNT(*) AS c FROM customers WHERE is_general=1")[0].c);
    const whAfterReset = Number(dbQuery("SELECT COUNT(*) AS c FROM warehouses WHERE id=1 AND is_default=1")[0].c);
    assert(
      vaultsAfterReset === 5 && adminAfterReset === 1 && custAfterReset === 1 && whAfterReset === 1,
      "reset.ts re-seeded admin, walk-in customer, 5 default vaults & default warehouse #1",
    );
    assert(unitNames() === USUAL_UNITS, `reset.ts brought the usual units back (got ${unitNames()})`);
    passedSteps++;
    console.log("  ✅ Step 21 Passed: JSON backup roundtrip, clean 56-table reset & safety guard verified.\n");

    console.log("=================================================");
    console.log(`🎉 ALL ${passedSteps} INTEGRATION TEST STEPS PASSED (${passedSteps}/21)`);
    console.log("=================================================");
  } catch (err) {
    console.error("\n❌ Test execution error:", err);
    process.exitCode = 1;
  } finally {
    await stopChild(apiChild);
    for (const ext of ["", "-wal", "-shm", "-journal"]) {
      const p = TEST_DB_PATH + ext;
      for (let attempt = 0; attempt < 10 && fs.existsSync(p); attempt++) {
        try {
          fs.unlinkSync(p);
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    }
    if (fs.existsSync(TEST_DIR)) {
      try {
        fs.rmSync(TEST_DIR, { recursive: true, force: true });
      } catch {}
    }
  }
}

await runTest();
if (!process.exitCode && !process.argv.includes("--review-cases")) {
  execFileSync(process.execPath, [process.argv[1], "--review-cases"], { stdio: "inherit" });
}
