/**
 * The app's own update (desktop-app/updater.js) against a pretend GitHub on this PC: what counts as newer,
 * what is refused, a connection that keeps dropping, and how the installer is started. Nothing is installed.
 *
 *   node scripts/updater-test.mjs      (a few seconds)
 *
 * The installer's side of the same update is in scripts/installer-update-test.mjs.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const { createUpdater, isNewer, INSTALL_ARGS } = createRequire(import.meta.url)("../desktop-app/updater.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amjaad_updater_"));
let failed = 0;
const check = (ok, name, detail = "") => {
  if (!ok) failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`);
};

const FILE = crypto.randomBytes(3_000_000);
const NAME = "Amjaad-Sales-System-Setup-9.0.0.exe";
const good = () => ({ tag_name: "v9.0.0", name: "v9.0.0: test", assets: [{ name: NAME, size: FILE.length, digest: "sha256:" + crypto.createHash("sha256").update(FILE).digest("hex"), browser_download_url: `${base}/download/v9.0.0/${NAME}` }] });
let github = {};
const ranges = [];
const server = http.createServer((req, res) => {
  if (req.url === "/latest") {
    res.writeHead(github.status ?? 200, { "Content-Type": "application/json" });
    return res.end(github.status ? "{}" : JSON.stringify(github.release ?? good()));
  }
  ranges.push(req.headers.range ?? "all");
  const cut = github.cuts?.shift();
  if (cut === "error") return res.writeHead(503).end();
  const from = github.noResume ? 0 : Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
  const body = (github.file ?? FILE).subarray(from);
  res.writeHead(from ? 206 : 200, { "Content-Length": body.length });
  if (cut === undefined) return res.end(body);
  res.write(body.subarray(0, cut), () => (github.hang ? null : setTimeout(() => res.destroy(), 30)));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

let n = 0;
function make(over = {}) {
  const calls = { launched: [], quit: 0 };
  const dir = over.dir ?? path.join(tmp, String(++n));
  const u = createUpdater({ current: "1.2.0", dir, fetch, feed: `${base}/latest`, downloads: `${base}/download/`, retryMs: 5, stallMs: 400, launch: async (...a) => void calls.launched.push(a), quit: () => calls.quit++, ...over });
  return { u, calls, dir };
}
const code = (p) => p.then(() => "no error", (e) => e.code ?? e.message);

try {
  check(isNewer("1.10.0", "1.9.9") && isNewer("v2.0.0", "1.99.99") && !isNewer("1.2.0", "1.2.0") && !isNewer("1.1.9", "1.2.0") && !isNewer("junk", "1.2.0") && !isNewer("1.3.0-beta", "1.2.0"), "versions are compared as numbers, and never go back");

  // The normal way
  {
    const { u, calls, dir } = make();
    const seen = await u.check();
    check(seen.available && seen.latest === "9.0.0" && seen.current === "1.2.0", "a newer release is found", JSON.stringify(seen));
    const working = u.download();
    check(u.status().phase === "downloading", "it downloads in the background");
    await working;
    check(u.status().phase === "ready" && calls.launched.length === 0 && calls.quit === 0, "after the download it waits: the app is not closed yet", JSON.stringify(u.status()));
    await u.install();
    check(calls.quit === 1 && calls.launched.length === 1 && calls.launched[0][0] === path.join(dir, NAME) && calls.launched[0][1] === INSTALL_ARGS && fs.readFileSync(calls.launched[0][0]).equals(FILE), "the installer that starts is exactly the released file, then the app closes");
    await u.install();
    check(calls.launched.length === 1, "pressing twice starts one installer");
  }
  for (const [name, current] of [["the same version", "9.0.0"], ["an older release", "9.0.1"]]) {
    const { u, calls } = make({ current });
    const seen = await u.check();
    await u.download();
    await u.install();
    check(!seen.available && calls.launched.length === 0, `${name} is not an update`);
  }

  // What must not be installed
  const changed = Buffer.from(FILE);
  changed[1234] ^= 1;
  for (const [name, setup, want] of [
    ["a changed file of the same size", { file: changed }, "DAMAGED"],
    ["a longer file", { file: Buffer.concat([FILE, FILE]) }, "DAMAGED"],
  ]) {
    github = setup;
    const { u, calls, dir } = make();
    await u.check();
    await u.download();
    await u.install();
    check(u.status().phase === "failed" && u.status().error === want && calls.launched.length === 0 && calls.quit === 0 && !fs.existsSync(path.join(dir, NAME)), `${name} is refused and deleted`, JSON.stringify(u.status()));
    github = {};
    await u.download();
    check(u.status().phase === "ready", "…and trying again works", JSON.stringify(u.status()));
  }
  {
    const { u, calls, dir } = make();
    await u.check();
    await u.download();
    fs.writeFileSync(path.join(dir, NAME), changed);
    await u.install();
    check(u.status().error === "DAMAGED" && calls.launched.length === 0 && calls.quit === 0, "a file changed on the disk after the download is refused", JSON.stringify(u.status()));
  }
  const asset = (over) => ({ release: { ...good(), assets: [{ ...good().assets[0], ...over }] } });
  for (const [name, setup, want] of [
    ["a release without the installer", { release: { ...good(), assets: [] } }, "NO_INSTALLER"],
    ["an installer without a checksum", asset({ digest: null }), "BAD_RELEASE"],
    ["an installer on another address", asset({ browser_download_url: "https://example.com/x.exe" }), "BAD_RELEASE"],
    ["a release whose tag is not a version", { release: { ...good(), tag_name: "latest" } }, "BAD_RELEASE"],
    ["GitHub's limit for one address", { status: 403 }, "BUSY"],
    ["a repository that is not public", { status: 404 }, "NO_ACCESS"],
  ]) {
    github = setup;
    const got = await code(make().u.check());
    check(got === want, `${name}: ${want}`, got);
  }
  github = {};
  check((await code(make({ feed: "http://127.0.0.1:1/latest" }).u.check())) === "OFFLINE", "no internet: OFFLINE");

  // A bad connection
  {
    github = { cuts: [400_000, "error", 700_000, 900_000] };
    ranges.length = 0;
    const { u } = make();
    await u.check();
    await u.download();
    check(u.status().phase === "ready" && ranges.length === 5 && ranges.slice(1).every((r) => r !== "all"), "a connection that drops four times goes on where it stopped", `${JSON.stringify(u.status())} ${ranges.join(", ")}`);
    github = { cuts: [400_000], noResume: true };
    const again = make().u;
    await again.check();
    await again.download();
    check(again.status().phase === "ready", "a server that starts from the beginning again is handled", JSON.stringify(again.status()));
    github = { cuts: Array(9).fill(0) };
    const dead = make();
    await dead.u.check();
    await dead.u.download();
    check(dead.u.status().error === "OFFLINE" && dead.calls.quit === 0, "it gives up when nothing arrives any more, and the app stays open", JSON.stringify(dead.u.status()));
    github = { cuts: [400_000], hang: true };
    const slow = make().u;
    await slow.check();
    await slow.download();
    check(slow.status().phase === "ready", "a connection that goes silent is dropped and continued", JSON.stringify(slow.status()));
    github = {};
  }

  // Starting the installer
  {
    const cannot = make({ launch: async () => { throw Object.assign(new Error("blocked"), { code: "EACCES" }); } });
    await cannot.u.check();
    await cannot.u.download();
    await cannot.u.install();
    check(cannot.u.status().phase === "failed" && cannot.calls.quit === 0, "if the installer cannot start, the app stays open", JSON.stringify(cannot.u.status()));
  }
  {
    const { u, dir } = make();
    await u.check();
    await u.download();
    u.cleanUp();
    check(fs.existsSync(path.join(dir, NAME)), "the clean-up after opening leaves a waiting update alone");
    make({ dir }).u.cleanUp();
    check(!fs.existsSync(dir), "and removes the installer once it has been used");
  }
} finally {
  server.closeAllConnections();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `❌ UPDATER TEST FAILED (${failed})` : "✅ UPDATER TEST PASSED");
process.exitCode = failed ? 1 : 0;
