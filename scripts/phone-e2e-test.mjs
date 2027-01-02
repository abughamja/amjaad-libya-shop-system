/**
 * The Android app's own network code against the real API: sign-in, permissions, a sale, the live stream,
 * a changed password, two people on one phone.
 *
 *   node scripts/phone-e2e-test.mjs        (about 20 s; needs the API bundle and the JDK of android-app)
 *
 * Boots artifacts/api-server/dist/index.mjs on a free port against a throwaway SQLite file (never the shop's
 * database) and runs RealShopTest of the phone app with its address.
 */
import fs from "fs";
import os from "os";
import net from "net";
import path from "path";
import { spawn, spawnSync } from "child_process";

const ROOT = process.cwd();
const API_ENTRY = path.resolve(ROOT, "artifacts/api-server/dist/index.mjs");
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "amjaad-phone-e2e-"));
const PASSWORD = "Phone#E2E2027";

const port = await new Promise((resolve, reject) => {
  const srv = net.createServer().on("error", reject).listen(0, "127.0.0.1", () => {
    const { port: free } = srv.address();
    srv.close(() => resolve(free));
  });
});
const base = `http://127.0.0.1:${port}`;
if (!fs.existsSync(API_ENTRY)) throw new Error("Build the API first: pnpm --filter @workspace/api-server run build");
const api = spawn(process.execPath, [API_ENTRY], {
  cwd: DIR,
  env: { ...process.env, PORT: String(port), DATABASE_URL: `file:${path.join(DIR, "shop.sqlite")}`, JWT_SECRET: "", ADMIN_INITIAL_PASSWORD: "" },
  stdio: "ignore",
});

let failed = true;
try {
  for (let i = 0; !(await fetch(`${base}/api/healthz`).then((r) => r.ok, () => false)); i++) {
    if (i > 100 || api.exitCode !== null) throw new Error("The API did not start");
    await new Promise((r) => setTimeout(r, 150));
  }
  const call = async (method, url, token, body) => {
    const res = await fetch(`${base}/api${url}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${await res.text()}`);
    return res.json();
  };
  const first = await call("POST", "/auth/login", null, { username: "admin", password: "admin123" });
  const { token } = await call("POST", "/auth/change-password", first.token, { currentPassword: "admin123", newPassword: PASSWORD });
  await call("POST", "/products", token, { name: "سكر 1 كيلو", category: "مواد غذائية", unit: "قطعة", costLyd: 5, sellPriceLyd: 6.5, stock: 50 });
  await call("POST", "/customers", token, { name: "محل النور", phone: "0910000000", creditLimitLyd: 2000 });
  // Stands in for the shop's Wi-Fi address, which a test must not open
  await call("PUT", "/mobile/network-config", token, { mobile_remote_url: base });

  const android = path.join(ROOT, "android-app");
  const windows = process.platform === "win32";
  const jdk = process.env.JAVA_HOME || path.join(process.env.LOCALAPPDATA ?? "", "Android/jdk17");
  const run = spawnSync(path.join(android, windows ? "gradlew.bat" : "gradlew"), ["testDebugUnitTest", "--tests", "com.amjaad.pos.RealShopTest", "--rerun", "--console=plain"], {
    cwd: android,
    env: { ...process.env, JAVA_HOME: jdk, AMJAAD_E2E_URL: base, AMJAAD_E2E_ADMIN: token, AMJAAD_E2E_PASSWORD: PASSWORD },
    encoding: "utf8",
    shell: windows,
  });
  const report = path.join(android, "app/build/test-results/testDebugUnitTest/TEST-com.amjaad.pos.RealShopTest.xml");
  const xml = fs.existsSync(report) ? fs.readFileSync(report, "utf8") : "";
  const [, tests, skipped] = xml.match(/tests="(\d+)" skipped="(\d+)"/) ?? [];
  failed = run.status !== 0 || !Number(tests) || skipped !== "0";
  if (failed) {
    console.log((run.stdout + run.stderr).split("\n").filter((l) => /^e:|FAILED|Error|Exception|BUILD|at com\.amjaad/.test(l)).slice(0, 40).join("\n"));
    console.log([...xml.matchAll(/<failure message="([^"]*)"/g)].map((m) => m[1].slice(0, 400)).join("\n"));
  }
  console.log(failed ? "❌ PHONE E2E TEST FAILED" : `✅ PHONE E2E TEST PASSED (${tests} stories)`);
} finally {
  api.kill();
  await new Promise((r) => setTimeout(r, 400));
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
