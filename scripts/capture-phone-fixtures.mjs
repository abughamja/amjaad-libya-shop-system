/**
 * Records real API responses for the Android app's contract tests.
 *
 *   node scripts/capture-phone-fixtures.mjs [--only=signpost]
 *
 * Boots artifacts/api-server/dist/index.mjs on a free port against a throwaway SQLite file
 * (never the shop's database), creates a small sale, signs an owner and a salesman in on
 * phones, then calls exactly the endpoints the phone's returns / payments / stock count /
 * reports screens use. Each response is written to
 * android-app/app/src/test/resources/api-fixtures/<name>.json and decoded by ApiContractTest.
 */
import fs from "fs";
import os from "os";
import net from "net";
import http from "http";
import path from "path";
import { spawn } from "child_process";

const ROOT = process.cwd();
const API_ENTRY = path.resolve(ROOT, "artifacts/api-server/dist/index.mjs");
const OUT_DIR = path.resolve(ROOT, "android-app/app/src/test/resources/api-fixtures");
const DB_PATH = path.join(os.tmpdir(), `amjaad_phone_fixtures_${process.pid}_${Date.now()}.sqlite`);

function fail(msg) {
  throw new Error(msg);
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

async function main() {
  if (!fs.existsSync(API_ENTRY)) fail("Build the API first: pnpm --filter @workspace/api-server run build");
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [API_ENTRY], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATABASE_URL: `file:${DB_PATH}`, JWT_SECRET: "", ADMIN_INITIAL_PASSWORD: "" },
    stdio: ["ignore", "ignore", "pipe"],
  });

  const call = async (urlPath, token, { method = "GET", body } = {}) => {
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) fail(`${method} ${urlPath} -> ${res.status} ${text}`);
    return data;
  };
  const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
  const save = (name, data) => {
    if (only && !name.startsWith(only)) return;
    fs.writeFileSync(path.join(OUT_DIR, `${name}.json`), JSON.stringify(data, null, 2) + "\n", "utf8");
    console.log(`  saved ${name}.json`);
  };

  try {
    for (let i = 0; ; i++) {
      if (child.exitCode !== null) fail(`API exited with code ${child.exitCode}`);
      try {
        if ((await fetch(`${base}/api/healthz`)).ok) break;
      } catch {}
      if (i > 100) fail("API did not start");
      await new Promise((r) => setTimeout(r, 150));
    }
    fs.mkdirSync(OUT_DIR, { recursive: true });

    // Admin setup on the throwaway database (the default password must be changed first)
    const login = await call("/api/auth/login", null, { method: "POST", body: { username: "admin", password: "admin123" } });
    const changed = await call("/api/auth/change-password", login.token, {
      method: "POST",
      body: { currentPassword: "admin123", newPassword: "Fixture#2026" },
    });
    const admin = changed.token;

    const { barcode } = await call("/api/products/generate-barcode", admin);
    const product = await call("/api/products", admin, {
      method: "POST",
      body: {
        name: "سكر 1 كيلو", category: "مواد غذائية", unit: "قطعة", barcode,
        costLyd: 10, costUsd: 10 / 7, costCurrency: "LYD", sellPriceLyd: 20, sellPriceUsd: 20 / 7, stock: 50,
      },
    });
    const customer = await call("/api/customers", admin, {
      method: "POST",
      body: { name: "محل النور", phone: "0910000000", address: "طرابلس", creditLimitLyd: 2000 },
    });
    const sale = await call("/api/invoices", admin, {
      method: "POST",
      body: {
        customerId: customer.id, paidLyd: 0, exchangeRate: 7, paymentMethod: "CASH", type: "Standard",
        items: [{ productId: product.id, quantity: 3, unitPriceLyd: 20 }],
      },
    });

    await call("/api/users", admin, {
      method: "POST",
      body: { username: "salem", password: "Fixture#2026", role: "sales", permissions: ["sales", "inventory", "customers", "dashboard"] },
    });
    const signIn = (username) =>
      call("/api/mobile/pair/redeem", null, { method: "POST", body: { username, password: "Fixture#2026", deviceName: `fixture-${username}` } });
    const owner = (await signIn("admin")).token;
    const signedIn = await signIn("salem");
    const salesman = signedIn.token;
    save("sign_in", { ...signedIn, token: "fixture-token" });
    save("overview_salesman", await call("/api/mobile/overview", salesman));
    save("overview_owner", await call("/api/mobile/overview", owner));

    // What a salesman phone does on the task screens
    save("invoices", (await call("/api/invoices", salesman)).slice(0, 3));
    const detail = await call(`/api/invoices/${sale.id}`, salesman);
    save("invoice_detail", detail);
    save("return", await call(`/api/invoices/${sale.id}/returns`, salesman, {
      method: "POST",
      body: { items: [{ itemId: detail.items[0].id, returnQty: 1 }] },
    }));
    save("customers", await call("/api/customers", salesman));
    await call(`/api/products/${product.id}/packagings`, admin, {
      method: "POST",
      body: { packageName: "كرتونة", barcode: "2990000000017", containedUnits: 12, salePriceLyd: 220 },
    });
    save("catalog", await call("/api/mobile/catalog-lookup?q=&category=&limit=40&offset=0", salesman));
    save("payment", await call(`/api/customers/${customer.id}/payments`, salesman, {
      method: "POST",
      body: { amountLyd: 50, paymentMethod: "CASH", description: "قبض من الهاتف" },
    }));
    save("warehouses", await call("/api/warehouses", salesman));
    const created = await call("/api/stocktaking", salesman, {
      method: "POST",
      body: { title: "جرد من الهاتف", warehouseId: 1, type: "periodic", category: "all", notes: "" },
    });
    save("stocktake_created", created);
    save("stocktake_list", await call("/api/stocktaking", salesman));
    const session = await call(`/api/stocktaking/${created.id}`, salesman);
    save("stocktake_detail", session);
    const line = session.items.find((it) => it.productId === product.id);
    save("stocktake_item_update", await call(`/api/stocktaking/${created.id}/items/${line.id}`, salesman, {
      method: "PUT",
      body: { countedStock: 45 },
    }));
    save("report_salesman", await call("/api/mobile/report?period=today", salesman));

    // Profit needs the permission to see costs
    save("stocktake_apply", await call(`/api/stocktaking/${created.id}/apply`, owner, { method: "POST" }));
    save("report_owner", await call("/api/mobile/report?period=month", owner));

    // The fixed address on the shop's hosting: the page as the PHP file shows it, and the phone's key
    let saved = "";
    const hosting = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c)).on("end", () => {
        saved = new URLSearchParams(body).get("data") || saved;
        res.end(JSON.stringify({ app: "amjaad-link", ok: true }));
      });
    });
    await new Promise((r) => hosting.listen(0, "127.0.0.1", r));
    await call("/api/mobile/network-config", admin, {
      method: "PUT",
      body: {
        mobile_remote_url: "https://fixture-shop-link.trycloudflare.com",
        mobile_signpost_url: `http://127.0.0.1:${hosting.address().port}`,
      },
    });
    for (let i = 0; !saved && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
    hosting.close();
    if (!saved) fail("The server did not save its address on the hosting");
    fs.writeFileSync(path.join(OUT_DIR, "link_qr.txt"), (await call("/api/mobile/network-status", admin)).linkQr + "\n");
    const paired = await signIn("salem");
    fs.writeFileSync(path.join(OUT_DIR, "signpost_page.json"), JSON.stringify({ app: "amjaad-link", v: 1, data: saved }) + "\n");
    fs.writeFileSync(path.join(OUT_DIR, "signpost_key.txt"), paired.shop.signpostKey + "\n");
    console.log("  saved signpost_page.json and signpost_key.txt");
    console.log(`Fixtures written to ${OUT_DIR}`);
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 300));
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(DB_PATH + suffix, { force: true });
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
