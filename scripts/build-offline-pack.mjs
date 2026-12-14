import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const workspaceRoot = path.resolve(__dirname, "..");
const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

console.log("=====================================================");
console.log("Starting Full Build & Packaging of Offline Installer");
console.log("=====================================================");

// 1. Build frontend (sales-system)
console.log("\n[1/6] Building frontend (@workspace/sales-system)...");
try {
  execSync(`${pnpmCmd} --filter @workspace/sales-system run build`, { cwd: workspaceRoot, stdio: "inherit" });
} catch (err) {
  console.error("Frontend build failed!", err);
  process.exit(1);
}

// 2. Build backend (api-server)
console.log("\n[2/6] Building backend (@workspace/api-server)...");
try {
  execSync(`${pnpmCmd} --filter @workspace/api-server run build`, { cwd: workspaceRoot, stdio: "inherit" });
} catch (err) {
  console.error("Backend build failed!", err);
  process.exit(1);
}

// 3. Run copy-artifacts.js and sync-dist.js inside desktop-app
console.log("\n[3/6] Syncing artifacts to desktop-app/bundled and packaged app dirs...");
try {
  execSync("node copy-artifacts.js", { cwd: path.join(workspaceRoot, "desktop-app"), stdio: "inherit" });
  if (fs.existsSync(path.join(workspaceRoot, "desktop-app", "sync-dist.js"))) {
    execSync("node sync-dist.js", { cwd: path.join(workspaceRoot, "desktop-app"), stdio: "inherit" });
  }
} catch (err) {
  console.error("Copy/sync artifacts failed!", err);
  process.exit(1);
}

// Also ensure root Amjaad Sales System-win32-x64 is in sync with desktop-app/dist/Amjaad Sales System-win32-x64
// NEVER copy live databases, WAL/SHM files, backups, debug logs, or .env!
const distWin64 = path.join(workspaceRoot, "desktop-app/dist/Amjaad Sales System-win32-x64");
const rootWin64 = path.join(workspaceRoot, "Amjaad Sales System-win32-x64");

const EXCLUDED_NAMES = new Set([
  "backups",
  "backend-debug.log",
  ".env",
]);

function shouldExcludeFromPack(itemName) {
  const lower = itemName.toLowerCase();
  if (EXCLUDED_NAMES.has(lower)) return true;
  if (
    lower.endsWith(".sqlite") ||
    lower.endsWith(".sqlite-wal") ||
    lower.endsWith(".sqlite-shm") ||
    lower.endsWith(".sqlite-journal") ||
    lower.endsWith(".db")
  ) {
    return true;
  }
  return false;
}

function copyRecursiveSync(src, dest) {
  const exists = fs.existsSync(src);
  const stats = exists && fs.statSync(src);
  const isDirectory = exists && stats.isDirectory();
  if (isDirectory) {
    if (!fs.existsSync(dest)) fs.mkdirSync(dest, { recursive: true });
    fs.readdirSync(src).forEach((childItemName) => {
      if (shouldExcludeFromPack(childItemName)) return;
      copyRecursiveSync(path.join(src, childItemName), path.join(dest, childItemName));
    });
  } else {
    if (shouldExcludeFromPack(path.basename(src))) return;
    fs.copyFileSync(src, dest);
  }
}

if (fs.existsSync(distWin64)) {
  console.log("Syncing dist build to root Amjaad Sales System-win32-x64...");
  copyRecursiveSync(distWin64, rootWin64);
} else if (fs.existsSync(rootWin64)) {
  console.log("Syncing root build to desktop-app/dist...");
  copyRecursiveSync(rootWin64, distWin64);
}

// 4. Create staging folder structure for the offline zip
console.log("\n[4/6] Preparing clean staging directory for ZIP packaging...");
const stagingRoot = path.join(workspaceRoot, "offline_staging");
const stagingAppDir = path.join(stagingRoot, "Amjaad-Sales-System-Offline");
const stagingWin64 = path.join(stagingAppDir, "Amjaad Sales System-win32-x64");

if (fs.existsSync(stagingRoot)) {
  fs.rmSync(stagingRoot, { recursive: true, force: true });
}
fs.mkdirSync(stagingWin64, { recursive: true });

console.log("Copying packaged Electron app to staging folder...");
const sourceAppDir = fs.existsSync(rootWin64) ? rootWin64 : distWin64;
copyRecursiveSync(sourceAppDir, stagingWin64);

// Create batch file to launch the app easily
const startBatContent = `@echo off
chcp 65001 >nul
title منظومة أمجاد للمبيعات (Amjaad Sales System)
echo جاري تشغيل منظومة أمجاد للمبيعات (الوضع الأوفلاين 100%%)...
start "" "%~dp0Amjaad Sales System-win32-x64\\Amjaad Sales System.exe"
exit
`;
fs.writeFileSync(path.join(stagingAppDir, "تشغيل المنظومة (Amjaad Sales System).bat"), startBatContent, "utf8");
fs.writeFileSync(path.join(stagingAppDir, "Start Amjaad Sales System (Offline).bat"), startBatContent, "utf8");

// Create desktop shortcut creator batch file
const shortcutBatContent = `@echo off
chcp 65001 >nul
title إنشاء اختصار لمنظومة أمجاد على سطح المكتب
echo جاري إنشاء اختصار على سطح المكتب لمنظومة أمجاد للمبيعات...
set "APP_PATH=%~dp0Amjaad Sales System-win32-x64\\Amjaad Sales System.exe"
set "WORKING_DIR=%~dp0Amjaad Sales System-win32-x64"
set "VBS_SCRIPT=%TEMP%\\create_shortcut_amjaad.vbs"

echo Set oWS = WScript.CreateObject("WScript.Shell") > "%VBS_SCRIPT%"
echo sLinkFile = oWS.SpecialFolders("Desktop") ^& "\\منظومة أمجاد للمبيعات (أوفلاين).lnk" >> "%VBS_SCRIPT%"
echo Set oLink = oWS.CreateShortcut(sLinkFile) >> "%VBS_SCRIPT%"
echo oLink.TargetPath = "%APP_PATH%" >> "%VBS_SCRIPT%"
echo oLink.WorkingDirectory = "%WORKING_DIR%" >> "%VBS_SCRIPT%"
echo oLink.Description = "منظومة أمجاد لإدارة المبيعات والمخازن (100%% أوفلاين)" >> "%VBS_SCRIPT%"
echo oLink.Save >> "%VBS_SCRIPT%"

cscript //nologo "%VBS_SCRIPT%"
if exist "%VBS_SCRIPT%" del "%VBS_SCRIPT%"
echo.
echo ========================================================
echo تم إنشاء الاختصار على سطح المكتب بنجاح!
echo يمكنك الآن تشغيل المنظومة مباشرة من أيقونة سطح المكتب.
echo ========================================================
timeout /t 4 >nul
`;
fs.writeFileSync(path.join(stagingAppDir, "إنشاء اختصار على سطح المكتب (Create Desktop Shortcut).bat"), shortcutBatContent, "utf8");

// Create clear instruction README text file
const readmeContent = `===========================================================
        منظومة أمجاد لإدارة المبيعات والمخازن (أوفلاين)
        Amjaad Sales & Inventory Management System (Offline)
===========================================================

مرحباً بك في حزمة التثبيت والتشغيل السريع لمنظومة أمجاد للمبيعات.
هذه الحزمة مجهزة للعمل بشكل كامل (100% Offline) على أي جهاز كمبيوتر يعمل بنظام Windows دون الحاجة للإنترنت أو تثبيت أي برامج إضافية.

-----------------------------------------------------------
خطوات التثبيت والتشغيل على أي جهاز كمبيوتر جديد:
-----------------------------------------------------------
1. قم بفك الضغط (Extract All / استخراج الكل) عن هذا الملف المضغوط في أي مكان على جهاز الكمبيوتر (مثلاً على القرص D أو C أو سطح المكتب).
2. للتشغيل المباشر: انقر مزدوجاً على الملف:
   [ تشغيل المنظومة (Amjaad Sales System).bat ]
   أو ادخل إلى مجلد [ Amjaad Sales System-win32-x64 ] ثم شغل ملف [ Amjaad Sales System.exe ].
3. لإنشاء اختصار سريع على سطح المكتب للوصول السهل للمنظومة: انقر مزدوجاً على الملف:
   [ إنشاء اختصار على سطح المكتب (Create Desktop Shortcut).bat ]
   وسيتم فوراً إنشاء أيقونة على سطح المكتب باسم "منظومة أمجاد للمبيعات (أوفلاين)".

-----------------------------------------------------------
بيانات الدخول الافتراضية (Default Credentials):
-----------------------------------------------------------
• اسم المستخدم (Username): admin
• كلمة المرور (Password): admin123
• سيطلب منك البرنامج اختيار كلمة مرور جديدة عند أول دخول.

-----------------------------------------------------------
ملاحظات هامة حول قاعدة البيانات والنسخ الاحتياطي:
-----------------------------------------------------------
- عند التشغيل لأول مرة على الجهاز الجديد، ستقوم المنظومة تلقائياً بإنشاء قاعدة بيانات جديدة وفارغة مع الحساب الافتراضي (admin).
- يتم حفظ قاعدة البيانات محلياً في مجلد بيانات المستخدم تحت اسم:
  [ local_database.sqlite ] داخل المجلد [ %APPDATA%\\Amjaad Sales System ]
  (اكتب %APPDATA% في شريط عنوان مستكشف الملفات للوصول إليه)
- لأخذ نسخة احتياطية من بياناتك أو نقلها لجهاز آخر، يكفي نسخ ملف local_database.sqlite والاحتفاظ به في مكان آمن.

===========================================================
مع تحيات فريق تطوير منظومة أمجاد للمبيعات
`;
fs.writeFileSync(path.join(stagingAppDir, "تعليمات التشغيل والإعداد (README).txt"), readmeContent, "utf8");

// 5. Create the final ZIP archive
console.log("\n[5/6] Creating ZIP archive Amjaad-Sales-System-Offline.zip (this may take a minute depending on disk speed)...");
const zipOutputFile = path.join(workspaceRoot, "Amjaad-Sales-System-Offline.zip");
if (fs.existsSync(zipOutputFile)) {
  try {
    fs.unlinkSync(zipOutputFile);
  } catch (e) {
    console.warn("Could not delete existing zip file, may be locked or overwritten by tar/powershell.");
  }
}

try {
  // Use Windows built-in tar (`tar -a -c -f`) which creates .zip cleanly and super fast
  execSync(`tar -a -c -f "${zipOutputFile}" -C "${stagingRoot}" Amjaad-Sales-System-Offline`, { stdio: "inherit" });
} catch (err) {
  console.log("Tar zip creation failed, falling back to PowerShell Compress-Archive...");
  const psCmd = `Compress-Archive -Path "${stagingAppDir}\\*" -DestinationPath "${zipOutputFile}" -CompressionLevel Optimal -Force`;
  execSync(`powershell -NoProfile -Command "${psCmd}"`, { stdio: "inherit" });
}

// 6. Cleanup staging root
console.log("\n[6/6] Cleaning up temporary staging directory...");
try {
  if (fs.existsSync(stagingRoot)) {
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
} catch (e) {}

if (fs.existsSync(zipOutputFile)) {
  const stat = fs.statSync(zipOutputFile);
  const sizeMB = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`\n=====================================================`);
  console.log(`SUCCESS! Installation package zip file created.`);
  console.log(`File: ${zipOutputFile}`);
  console.log(`Size: ${sizeMB} MB`);
  console.log(`=====================================================\n`);
} else {
  console.error("\nERROR: ZIP file was not generated.");
  process.exit(1);
}
