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

    // Also sync main.js, preload.js, updater.js, receipts.js, label-link.js, raw-printer.ps1, package.json, and desktop icons
    fs.copyFileSync(path.join(__dirname, "main.js"), path.join(appDir, "main.js"));
    fs.copyFileSync(path.join(__dirname, "preload.js"), path.join(appDir, "preload.js"));
    fs.copyFileSync(path.join(__dirname, "updater.js"), path.join(appDir, "updater.js"));
    fs.copyFileSync(path.join(__dirname, "receipts.js"), path.join(appDir, "receipts.js"));
    fs.copyFileSync(path.join(__dirname, "label-link.js"), path.join(appDir, "label-link.js"));
    fs.copyFileSync(path.join(__dirname, "package.json"), path.join(appDir, "package.json"));
    for (const asset of ["raw-printer.ps1", "icon.ico", "icon.png"]) {
      const assetPath = path.join(__dirname, asset);
      if (fs.existsSync(assetPath)) {
        fs.copyFileSync(assetPath, path.join(appDir, asset));
      }
    }
    console.log("Synced latest code to:", appDir);
  }
});
