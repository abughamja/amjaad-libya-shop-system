const fs = require("fs");
const path = require("path");

function copyRecursiveSync(src, dest) {
  const exists = fs.existsSync(src);
  const stats = exists && fs.statSync(src);
  const isDirectory = exists && stats.isDirectory();
  if (isDirectory) {
    if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
    fs.readdirSync(src).forEach((childItemName) => {
      copyRecursiveSync(
        path.join(src, childItemName),
        path.join(dest, childItemName),
      );
    });
  } else {
    fs.copyFileSync(src, dest);
  }
}

const bundledDir = path.join(__dirname, "bundled");
if (fs.existsSync(bundledDir)) {
  fs.rmSync(bundledDir, { recursive: true, force: true });
}
fs.mkdirSync(bundledDir);

// Copy sales-system
const salesDist = path.join(__dirname, "../artifacts/sales-system/dist/public");
const salesDest = path.join(bundledDir, "sales-system");
console.log("Copying frontend...", salesDist, "to", salesDest);
if (fs.existsSync(salesDist)) copyRecursiveSync(salesDist, salesDest);

// Copy api-server
const apiDist = path.join(__dirname, "../artifacts/api-server/dist");
const apiDest = path.join(bundledDir, "api-server");
console.log("Copying backend...", apiDist, "to", apiDest);
if (fs.existsSync(apiDist)) copyRecursiveSync(apiDist, apiDest);

// Do NOT copy root .env to prevent leaking local development secrets, ports, or paths into production bundles.
// Production environment defaults are configured portably in main.js.

// Copy raw-printer.ps1
const rawScript = path.join(__dirname, "raw-printer.ps1");
if (fs.existsSync(rawScript)) {
  fs.copyFileSync(rawScript, path.join(bundledDir, "raw-printer.ps1"));
  if (fs.existsSync(apiDest)) {
    fs.copyFileSync(rawScript, path.join(apiDest, "raw-printer.ps1"));
  }
}

// The SQLite database is never copied here to ensure live data is never leaked or overwritten.
// The backend automatically self-bootstraps via migrateDatabase() and bootstrapDatabase() on first run.

console.log("Artifacts copied to bundled directory successfully.");
