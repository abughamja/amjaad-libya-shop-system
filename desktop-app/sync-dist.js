const fs = require("fs");
const path = require("path");

function copyRecursiveSync(src, dest) {
  if (!fs.existsSync(src)) return;
  const stats = fs.statSync(src);
  if (stats.isDirectory()) {
    if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
    fs.readdirSync(src).forEach((child) => {
      copyRecursiveSync(path.join(src, child), path.join(dest, child));
    });
  } else {
    fs.copyFileSync(src, dest);
  }
}

const bundledDir = path.join(__dirname, "bundled");
const targets = [
  path.join(__dirname, "dist", "Amjaad Sales System-win32-x64", "resources", "app"),
  path.join(__dirname, "..", "Amjaad Sales System-win32-x64", "resources", "app"),
];

targets.forEach((appDir) => {
  if (fs.existsSync(appDir)) {
    console.log("Syncing bundled files into:", appDir);
    const targetAssets = path.join(appDir, "bundled", "sales-system", "assets");
    if (fs.existsSync(targetAssets)) {
      fs.rmSync(targetAssets, { recursive: true, force: true });
    }
    copyRecursiveSync(bundledDir, path.join(appDir, "bundled"));

    // Also sync main.js, raw-printer.ps1, and package.json
    fs.copyFileSync(path.join(__dirname, "main.js"), path.join(appDir, "main.js"));
    fs.copyFileSync(path.join(__dirname, "package.json"), path.join(appDir, "package.json"));
    const rawScript = path.join(__dirname, "raw-printer.ps1");
    if (fs.existsSync(rawScript)) {
      fs.copyFileSync(rawScript, path.join(appDir, "raw-printer.ps1"));
    }
    console.log("Synced latest code to:", appDir);
  }
});
