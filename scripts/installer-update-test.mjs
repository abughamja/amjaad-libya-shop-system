/**
 * Clicks through the Windows installer the way the shop does: fresh install, update over an older
 * version while the app is open, repair, other options, the app's own update button, silent update.
 *
 *   node scripts/installer-update-test.mjs [--shots=<dir>] [--keep]
 *
 * It uses the shop's installer settings (desktop-app/installer-config.mjs, installer.nsh) around a tiny
 * stand-in app called "Amjaad Update Test", so the installed app, its registry entries and its data
 * are never touched. Installer windows open on the screen for about half a minute. Windows only.
 * Run it in a normal terminal: an app that keeps private copies of AppData (such as the Claude desktop
 * app) hides the new files from Windows Explorer, and the last step, opening the app, then fails.
 * Not covered: an "all users" copy, because Windows asks a person for permission there.
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { installerConfig } from "../desktop-app/installer-config.mjs";

const { INSTALL_ARGS } = createRequire(import.meta.url)("../desktop-app/updater.js");
const NAME = "Amjaad Update Test";
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../desktop-app");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const shots = arg("shots") && path.resolve(arg("shots"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "amjaad_installer_"));
const data = path.join(process.env.APPDATA, NAME);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);

const APP = `using System; using System.IO; using System.Windows.Forms;
static class P { [STAThread] static void Main() { var here = AppDomain.CurrentDomain.BaseDirectory; var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "${NAME}");
Directory.CreateDirectory(data); File.AppendAllText(Path.Combine(data, "starts.log"), File.ReadAllText(Path.Combine(here, "version.txt")) + "\\n"); Application.Run(new Form { Text = "stand-in app", Width = 300, Height = 120 }); } }`;

// Reads and clicks the installer's window by control, without moving the mouse
const UI = `using System; using System.Collections.Generic; using System.Drawing; using System.Runtime.InteropServices; using System.Text;
static class U { delegate bool E(IntPtr h, IntPtr l); [DllImport("user32.dll")] static extern bool EnumWindows(E e, IntPtr l); [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, E e, IntPtr l);
[DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int p); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, StringBuilder l);
[DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l); [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l); [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr h);
[DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr d, uint f); struct R { public int L, T, Rt, B; } [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
static string Text(IntPtr h) { var s = new StringBuilder(2000); SendMessage(h, 13, (IntPtr)2000, s); return s.ToString(); } static string Class(IntPtr h) { var s = new StringBuilder(99); GetClassName(h, s, 99); return s.ToString(); }
static string J(string s) { var b = new StringBuilder("\\""); foreach (var c in s) if (c == '"' || c == '\\\\') b.Append('\\\\').Append(c); else if (c < 32) b.Append("\\\\u" + ((int)c).ToString("x4")); else b.Append(c); return b.Append('"').ToString(); }
static int Main(string[] a) { Console.OutputEncoding = new UTF8Encoding(false); if (a[0] == "start") { Console.Write(System.Diagnostics.Process.Start(a[1]).Id); return 0; } int pid = int.Parse(a[1]); IntPtr top = IntPtr.Zero;
EnumWindows((h, l) => { int p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h) && Class(h) == "#32770") { top = h; return false; } return true; }, IntPtr.Zero); if (top == IntPtr.Zero) { Console.Write("null"); return 0; }
var kids = new List<IntPtr>(); EnumChildWindows(top, (h, l) => { if (IsWindowVisible(h)) kids.Add(h); return true; }, IntPtr.Zero);
if (a[0] == "dump") { var o = new List<string>(); foreach (var k in kids) { var t = Text(k); if (t.Trim() != "") o.Add("{\\"id\\":" + GetDlgCtrlID(k) + ",\\"kind\\":" + J(Class(k)) + ",\\"text\\":" + J(t) + ",\\"on\\":" + (SendMessage(k, 0xF0, IntPtr.Zero, IntPtr.Zero) == (IntPtr)1 && Class(k) == "Button" ? "true" : "false") + ",\\"enabled\\":" + (IsWindowEnabled(k) ? "true" : "false") + "}"); } Console.Write("[" + string.Join(",", o.ToArray()) + "]"); }
else if (a[0] == "click") foreach (var k in kids) { if ((a[2] == "#" + GetDlgCtrlID(k) || Text(k) == a[2]) && Class(k) == "Button") { PostMessage(k, 0xF5, IntPtr.Zero, IntPtr.Zero); Console.Write("true"); return 0; } }
else if (a[0] == "shot") { R r; GetWindowRect(top, out r); using (var b = new Bitmap(r.Rt - r.L, r.B - r.T)) { using (var g = Graphics.FromImage(b)) { var d = g.GetHdc(); PrintWindow(top, d, 2); g.ReleaseHdc(d); } b.Save(a[2]); } }
return 0; } }`;

let failed = 0;
const check = (ok, name, detail = "") => {
  if (!ok) failed++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`);
};
const reg = (key, value) => {
  try {
    return execFileSync("reg.exe", ["query", key, "/s", "/f", NAME, "/d"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).match(new RegExp(`^HKEY.*$`, "m"))?.[0]
      && execFileSync("reg.exe", ["query", execFileSync("reg.exe", ["query", key, "/s", "/f", NAME, "/d"], { encoding: "utf8" }).match(/^HKEY.*$/m)[0].trim(), "/v", value], { encoding: "utf8" }).match(/REG_SZ\s+(.*)/)?.[1].trim();
  } catch {
    return undefined;
  }
};
const UNINSTALL = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall";
const installed = () => {
  const command = reg(UNINSTALL, "UninstallString");
  const dir = command && path.dirname(command.split('"')[1]);
  return { dir, listed: reg(UNINSTALL, "DisplayVersion"), version: dir && fs.existsSync(path.join(dir, "version.txt")) ? fs.readFileSync(path.join(dir, "version.txt"), "utf8") : undefined };
};
const appRunning = () => execFileSync("tasklist.exe", ["/FI", `IMAGENAME eq ${NAME}.exe`, "/FO", "csv"], { encoding: "utf8" }).includes(NAME);
const closeApp = () => { try { execFileSync("taskkill.exe", ["/f", "/im", `${NAME}.exe`], { stdio: "ignore" }); } catch {} };
const silent = (setup) => run(setup, ["/S", "/currentuser"]).catch((e) => {
  throw new Error(`${path.basename(setup)} /S ended with ${e.code}; app open: ${appRunning()}; installed: ${JSON.stringify(installed())}`);
});
const uninstall = async () => {
  const command = reg(UNINSTALL, "UninstallString");
  if (!command) return;
  closeApp();
  // _?= makes the uninstaller work in place, so that this waits for its end
  const exe = command.split('"')[1];
  await run(exe, ["/S", "/currentuser", `_?=${path.dirname(exe)}`], { windowsVerbatimArguments: true });
  fs.rmSync(path.dirname(exe), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
};
const hashes = (dir) => Object.fromEntries(fs.readdirSync(dir).filter((f) => f.startsWith("local_database")).map((f) => [f, crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, f))).digest("hex")]));

/** Starts a program the way a double-click does (node itself would keep its window hidden). */
const start = async (exe, env = {}) => Number((await run(path.join(tmp, "ui.exe"), ["start", exe], { env: { ...process.env, ...env } })).stdout);

const opened = [];

/** Opens an installer and works its pages. `lang` is a Windows language number. */
class Wizard {
  static async open(setup, lang) {
    const w = new Wizard();
    w.pid = await start(setup, { AMJAAD_TEST_LANG: String(lang) });
    opened.push(w.pid);
    return w;
  }
  ui = async (...a) => JSON.parse((await run(path.join(tmp, "ui.exe"), [a[0], String(this.pid), ...a.slice(1)])).stdout || "null");
  async closed() {
    for (let i = 0; i < 100; i++) {
      try { process.kill(this.pid, 0); } catch { return; }
      await sleep(100);
    }
    throw new Error("the installer did not close");
  }
  /** Waits for a page that `match` accepts and returns its controls. */
  async page(match, what) {
    let last;
    for (let i = 0; i < 100; i++) {
      last = await this.ui("dump");
      if (last && match(last)) {
        // The page may still be filling in: read it once more when it has settled
        await sleep(300);
        return (await this.ui("dump")) ?? last;
      }
      await sleep(200);
    }
    throw new Error(`${what} did not appear; the window shows: ${last?.map((c) => c.text).join(" | ")}`);
  }
  shot = (name) => (shots ? this.ui("shot", path.join(shots, `${name}.png`)) : null);
  next = () => this.ui("click", "#1");
  async cancel() {
    await this.ui("click", "#2");
    await this.closed();
  }
}
const has = (text) => (controls) => controls.some((c) => c.text.includes(text));
const button = (controls) => controls.find((c) => c.id === 1)?.text;
const AR = 1025, EN = 1033;

async function build(version) {
  const app = path.join(tmp, `app-${version}`);
  fs.mkdirSync(path.join(app, "resources"), { recursive: true });
  fs.copyFileSync(path.join(tmp, "app.exe"), path.join(app, `${NAME}.exe`));
  fs.writeFileSync(path.join(app, "version.txt"), version);
  const config = installerConfig({ appId: "com.amjaad.updatetest", productName: NAME, version, outDir: path.join(tmp, "out") });
  // The shop's steps, plus a way to choose the language without changing Windows
  config.nsis.include = path.join(tmp, "test.nsh");
  config.extraMetadata.name = "amjaad-update-test";
  const file = path.join(tmp, `${version}.json`);
  fs.writeFileSync(file, JSON.stringify(config));
  const cli = createRequire(path.join(desktop, "noop.js")).resolve("electron-builder/cli.js");
  await run(process.execPath, [cli, "--win", "nsis", "--x64", "--prepackaged", app, "--config", file], { cwd: desktop, maxBuffer: 1e8 }).catch((e) => {
    throw new Error(`building ${version} failed:\n${(e.stdout + e.stderr).slice(-3000)}`);
  });
  return path.join(tmp, "out", `${NAME.replaceAll(" ", "-")}-Setup-${version}.exe`);
}

async function main() {
  if (process.platform !== "win32") return console.log("skipped: Windows only");
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const csc = path.join(process.env.SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe");
  for (const [name, source, target] of [["app", APP, "winexe"], ["ui", UI, "exe"]]) {
    fs.writeFileSync(path.join(tmp, `${name}.cs`), source);
    execFileSync(csc, ["/nologo", `/target:${target}`, `/out:${path.join(tmp, name)}.exe`, "/r:System.Windows.Forms.dll,System.Drawing.dll", path.join(tmp, `${name}.cs`)], { stdio: "inherit" });
  }
  fs.writeFileSync(path.join(tmp, "test.nsh"), `\ufeff!include /CHARSET=UTF8 "${path.join(desktop, "installer.nsh")}"\r\n!macro preInit\r\n  ReadEnvStr $0 AMJAAD_TEST_LANG\r\n  StrCmp $0 "" +2\r\n  StrCpy $LANGUAGE $0\r\n!macroend\r\n`);
  await uninstall();
  fs.rmSync(data, { recursive: true, force: true });
  const old = await build("1.0.0");
  const fresh = await build("1.0.1");
  console.log("installers built");

  // Fresh PC: no update page
  let w = await Wizard.open(old, EN);
  const first = await w.page((c) => button(c), "the first page");
  check(!has("already installed")(first), "a PC without the app gets the normal install steps", first.map((c) => c.text).join(" | "));
  check(!first.find((c) => c.id === 3)?.enabled, "its first page has no way back");
  await w.cancel();

  await silent(old);
  const before = installed();
  check(before.version === "1.0.0" && before.listed === "1.0.0", "the old version is installed", JSON.stringify(before));
  fs.mkdirSync(data, { recursive: true });
  for (const f of ["local_database.sqlite", "local_database.sqlite-wal", "local_database.sqlite-shm"]) fs.writeFileSync(path.join(data, f), crypto.randomBytes(50_000));
  const shopData = hashes(data);
  await start(path.join(before.dir, `${NAME}.exe`));
  for (let i = 0; !appRunning() && i < 40; i++) await sleep(250);

  // Update while the app is open, in Arabic
  w = await Wizard.open(fresh, AR);
  let page = await w.page(has("البرنامج مثبّت على هذا الكمبيوتر"), "the update page");
  await sleep(400);
  await w.shot("1-update-ar");
  check(has("1.0.0")(page) && has("1.0.1")(page), "it says which version is installed and which is new", page.map((c) => c.text).join(" | "));
  check(page.some((c) => c.on && c.text.includes("تحديث إلى الإصدار 1.0.1")) && button(page) === "تحديث", "updating is already chosen and the button says so", JSON.stringify(page));
  const seen = new Set();
  await w.next();
  page = await w.page((c) => { c.forEach((x) => seen.add(x.text)); return c.some((x) => x.kind === "Button" && x.on && x.id > 1000) && !has("1.0.0")(c); }, "the last page");
  await sleep(400);
  await w.shot("2-finished-ar");
  check(!appRunning(), "the open app was closed");
  check(![...seen].some((t) => t.includes("Programs\\")), "it did not ask about the folder", [...seen].join(" | "));
  const after = installed();
  check(after.version === "1.0.1" && after.listed === "1.0.1" && after.dir === before.dir, "the new version is in the same place", JSON.stringify(after));
  check(JSON.stringify(hashes(data)) === JSON.stringify(shopData), "the data is untouched");
  const backups = fs.existsSync(path.join(data, "backups")) ? fs.readdirSync(path.join(data, "backups")) : [];
  check(backups.length === 1 && /^before-1\.0\.1-\d{8}-\d{6}$/.test(backups[0]) && JSON.stringify(hashes(path.join(data, "backups", backups[0]))) === JSON.stringify(shopData), "a complete backup was saved first", backups.join());
  await w.next();
  await w.closed();
  for (let i = 0; !appRunning() && i < 40; i++) await sleep(250);
  await sleep(500);
  const starts = fs.readFileSync(path.join(data, "starts.log"), "utf8").trim().split("\n");
  check(starts.join() === "1.0.0,1.0.1" && appRunning(), "the new version opens at the end", `started: ${starts.join(", ")}; open now: ${appRunning()}`);
  closeApp();

  // The same file again, and the longer way, in English
  w = await Wizard.open(fresh, EN);
  page = await w.page(has("already installed"), "the update page");
  await w.shot("3-repair-en");
  check(has("again to repair it")(page), "running the same version again offers to repair it", page.map((c) => c.text).join(" | "));
  await w.ui("click", page.find((c) => c.text.startsWith("Other options")).text);
  await w.page((c) => button(c) !== "Update", "the normal button");
  await w.next();
  page = await w.page((c) => !has("Other options")(c) && button(c), "the next page");
  check(page.filter((c) => c.kind === "Button" && c.id > 1000).length >= 2, "«other options» still leads to the choice of users", page.map((c) => c.text).join(" | "));
  await w.cancel();
  w = await Wizard.open(old, EN);
  page = await w.page(has("already installed"), "the update page");
  check(has("not recommended")(page), "an older file warns that it goes back", page.map((c) => c.text).join(" | "));
  await w.cancel();

  // The app's own update button starts the installer like this, and nobody clicks anything
  await uninstall();
  await silent(old);
  await start(path.join(installed().dir, `${NAME}.exe`));
  for (let i = 0; !appRunning() && i < 40; i++) await sleep(250);
  const startsBefore = fs.readFileSync(path.join(data, "starts.log"), "utf8").trim().split("\n").length;
  const saved = fs.readdirSync(path.join(data, "backups")).length;
  const child = spawn(fresh, INSTALL_ARGS, { detached: true, stdio: "ignore", env: { ...process.env, AMJAAD_TEST_LANG: String(AR) } });
  const ended = new Promise((resolve) => child.once("exit", resolve));
  w = new Wizard();
  w.pid = child.pid;
  opened.push(child.pid);
  const shown = new Set();
  let alive = true;
  void ended.then(() => (alive = false));
  for (let i = 0; alive && i < 150; i++) {
    const c = await w.ui("dump").catch(() => null);
    c?.forEach((x) => shown.add(x.text));
    if (c && !shown.has("shot")) shown.add("shot") && (await w.shot("4-in-app-ar"));
    await sleep(200);
  }
  check(!alive, "an update from inside the app ends without a click", [...shown].join(" | "));
  check(shown.size > 0 && ![...shown].some((t) => /مثبّت على هذا الكمبيوتر|Programs\\/.test(t)), "it shows its progress and asks nothing", [...shown].join(" | "));
  for (let i = 0; !appRunning() && i < 40; i++) await sleep(250);
  await sleep(500);
  const again = fs.readFileSync(path.join(data, "starts.log"), "utf8").trim().split("\n");
  check(appRunning() && again.length === startsBefore + 1 && again.at(-1) === "1.0.1" && installed().version === "1.0.1", "the open app was replaced, and the new version opened by itself once", `${again.join(", ")}; open now: ${appRunning()}`);
  check(JSON.stringify(hashes(data)) === JSON.stringify(shopData) && fs.readdirSync(path.join(data, "backups")).length === saved + 1, "with the data untouched and a backup saved");
  closeApp();

  // Without windows, as scripts do it
  await uninstall();
  check(fs.existsSync(path.join(data, "local_database.sqlite")), "removing the app keeps the data");
  await silent(old);
  const count = () => fs.readdirSync(path.join(data, "backups")).length;
  const n = count();
  await sleep(1100);
  await silent(fresh);
  check(installed().version === "1.0.1" && count() === n + 1 && JSON.stringify(hashes(data)) === JSON.stringify(shopData), "a silent update also keeps the data and saves a backup", `${installed().version}, ${n} -> ${count()} backups`);
}

try {
  await main();
} catch (e) {
  check(false, "the test ran to the end", e.message);
} finally {
  if (process.platform === "win32" && !process.argv.includes("--keep")) {
    for (const pid of opened) try { process.kill(pid); } catch {}
    await uninstall().catch(() => {});
    for (const dir of [data, tmp, path.join(process.env.LOCALAPPDATA, "amjaad-update-test-updater")]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}
console.log(failed ? `❌ INSTALLER TEST FAILED (${failed})` : "✅ INSTALLER TEST PASSED");
process.exitCode = failed ? 1 : 0;
