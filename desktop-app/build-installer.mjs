// Builds the Windows installer: installer-out/Amjaad-Sales-System-Setup-<version>.exe
//
//   node desktop-app/build-installer.mjs               (checks, rebuilds UI + API, tests, packages)
//   node desktop-app/build-installer.mjs --no-build    (uses the current bundled/ folder)
//   node desktop-app/build-installer.mjs --skip-checks (no typecheck, lint or tests; not for releases)
//
// Only what the app needs at runtime is shipped: main/preload, the UI and API bundles,
// @libsql/client with its native SQLite module, and the Visual C++ runtime DLLs that
// module needs (a fresh Windows install may not have them). No databases, .env or logs.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const staging = path.join(here, "installer-staging");
const appDir = path.join(staging, "app");
const packagedParent = path.join(staging, "packaged");
const outDir = path.join(here, "installer-out");
const PRODUCT = "Amjaad Sales System";
const pkg = JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8"));
const isWin = process.platform === "win32";

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { stdio: "inherit", shell: isWin && cmd.endsWith(".cmd"), ...opts });
}

function rm(p) {
  // Long node_modules paths can exceed MAX_PATH; retry a few times like rimraf does
  fs.rmSync(p, { recursive: true, force: true, maxRetries: 5 });
}

// 0. Release gate, part 1: types and the hooks lint (v1.1.0 shipped a Salaries screen crash that
//    only the lint would have caught). --skip-checks bypasses the whole gate.
const checks = !process.argv.includes("--skip-checks");
if (checks) {
  run("pnpm.cmd", ["run", "typecheck"], { cwd: root });
  run("pnpm.cmd", ["run", "lint"], { cwd: root });
}

// 1. Fresh UI + API bundles
if (!process.argv.includes("--no-build")) {
  run("pnpm.cmd", ["--filter", "@workspace/api-server", "run", "build"], { cwd: root });
  run("pnpm.cmd", ["--filter", "@workspace/sales-system", "run", "build"], { cwd: root });
  run(process.execPath, [path.join(here, "copy-artifacts.js")], { cwd: root });
}

// Release gate, part 2: the end-to-end tests run against the API bundle that is about to ship:
// the 21-step system test, the API robustness/money-invariant test, and the UI smoke test that
// opens every screen, tab and dialog in a real browser (about 6 minutes; needs Chrome or Edge).
if (checks) {
  run("pnpm.cmd", ["run", "test:system"], { cwd: root });
  run("pnpm.cmd", ["run", "test:api"], { cwd: root });
  run("pnpm.cmd", ["run", "test:ui"], { cwd: root });
}

// 2. Stage the app folder
console.log("\n[stage] app files");
rm(staging);
fs.mkdirSync(appDir, { recursive: true });
for (const f of ["main.js", "preload.js", "raw-printer.ps1", "icon.ico", "icon.png"]) {
  fs.copyFileSync(path.join(here, f), path.join(appDir, f));
}
fs.cpSync(path.join(here, "bundled"), path.join(appDir, "bundled"), {
  recursive: true,
  filter: (src) => !/\.sqlite|backend-debug\.log|[\\/]backups([\\/]|$)|\.env$/i.test(src),
});
fs.writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify(
    {
      name: "amjaad-sales-system",
      productName: PRODUCT,
      version: pkg.version,
      description: pkg.description,
      author: "Amjaad",
      main: "main.js",
      dependencies: {},
    },
    null,
    2,
  ),
);

// 3. Copy @libsql/client and its whole dependency tree, flattened, from the installed
//    (lockfile-pinned) packages. Nothing is downloaded.
console.log("[stage] runtime node_modules");
const copied = new Map();
function copyPackage(name, fromDir) {
  // Node's lookup order, done by hand because many packages don't export ./package.json
  let pkgJsonPath = null;
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name, "package.json");
    if (fs.existsSync(candidate)) {
      pkgJsonPath = candidate;
      break;
    }
    if (path.dirname(dir) === dir) break;
  }
  if (!pkgJsonPath) return false; // optional dependency for another platform
  const realDir = fs.realpathSync(path.dirname(pkgJsonPath));
  const meta = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
  const seen = copied.get(name);
  if (seen) {
    if (seen !== meta.version) throw new Error(`Two versions of ${name} needed (${seen}, ${meta.version})`);
    return true;
  }
  copied.set(name, meta.version);
  const dest = path.join(appDir, "node_modules", name);
  // Nested node_modules are skipped: dependencies are copied flat by the recursion below
  fs.cpSync(realDir, dest, {
    recursive: true,
    dereference: true,
    filter: (s) => !path.relative(realDir, s).split(path.sep).includes("node_modules"),
  });
  const deps = { ...meta.dependencies, ...meta.optionalDependencies };
  for (const dep of Object.keys(deps)) copyPackage(dep, realDir);
  return true;
}
if (!copyPackage("@libsql/client", here)) throw new Error("@libsql/client is not installed (run pnpm install)");
if (!copied.has("@libsql/win32-x64-msvc")) throw new Error("Native module @libsql/win32-x64-msvc is missing");
console.log(`  ${copied.size} packages: ${[...copied].map(([n, v]) => `${n}@${v}`).join(", ")}`);

// 4. Package with Electron
console.log("\n[package] electron-packager");
const packagerBin = createRequire(path.join(here, "noop.js")).resolve("electron-packager/bin/electron-packager.js");
run(process.execPath, [
  packagerBin,
  appDir,
  PRODUCT,
  "--platform=win32",
  "--arch=x64",
  `--icon=${path.join(here, "icon.ico")}`,
  `--out=${packagedParent}`,
  "--overwrite",
  "--prune=false",
  `--app-copyright=Amjaad`,
  `--win32metadata.CompanyName=Amjaad`,
  `--win32metadata.ProductName=${PRODUCT}`,
  `--win32metadata.FileDescription=${PRODUCT}`,
]);
const packagedDir = path.join(packagedParent, `${PRODUCT}-win32-x64`);

// 5. App-local Visual C++ runtime for the native SQLite module (Microsoft allows
//    redistributing these files next to the app)
const sys32 = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
for (const dll of ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll"]) {
  const src = path.join(sys32, dll);
  if (!fs.existsSync(src)) throw new Error(`${dll} not found in ${sys32}; install the VC++ 2015-2022 x64 redistributable on the build PC`);
  fs.copyFileSync(src, path.join(packagedDir, dll));
}

// 6. Smoke-test that the packaged runtime can load the database engine
console.log("\n[check] native SQLite module loads with the packaged runtime");
execFileSync(path.join(packagedDir, `${PRODUCT}.exe`), ["-e", "require('@libsql/client');console.log('libsql ok')"], {
  cwd: path.join(packagedDir, "resources", "app"),
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  stdio: "inherit",
});

// 7. Installer
console.log("\n[installer] electron-builder NSIS");
const config = {
  appId: "com.amjaad.salessystem",
  productName: PRODUCT,
  copyright: "Amjaad",
  directories: { output: outDir },
  win: { target: [{ target: "nsis", arch: ["x64"] }], icon: path.join(here, "icon.ico"), signAndEditExecutable: false },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: "always",
    createStartMenuShortcut: true,
    shortcutName: PRODUCT,
    menuCategory: false,
    runAfterFinish: true,
    deleteAppDataOnUninstall: false,
    installerIcon: path.join(here, "icon.ico"),
    uninstallerIcon: path.join(here, "icon.ico"),
    installerLanguages: ["ar_SA", "en_US"],
    language: "1025",
    include: path.join(here, "installer.nsh"),
    artifactName: "Amjaad-Sales-System-Setup-${version}.${ext}",
  },
  extraMetadata: { version: pkg.version },
};
const configPath = path.join(staging, "electron-builder.json");
fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
const builderBin = createRequire(path.join(here, "noop.js")).resolve("electron-builder/cli.js");
run(process.execPath, [builderBin, "--win", "nsis", "--x64", "--prepackaged", packagedDir, "--config", configPath], { cwd: here });

const setup = fs.readdirSync(outDir).find((f) => f.endsWith(".exe") && f.includes(pkg.version));
console.log(`\nDone: ${path.join(outDir, setup)}`);
