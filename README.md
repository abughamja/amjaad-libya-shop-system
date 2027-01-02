# Amjaad Sales System — منظومة أمجاد للمبيعات

An Arabic (right-to-left), 100% offline point-of-sale and shop management system for Libyan retail shops. It runs as a Windows desktop application (Electron) with a self-bootstrapping local SQLite database, pricing everything in **Libyan dinars (LYD)** while internally tracking **US dollar (USD)** costs, pricing tiers, and historical exchange rates.

---

## What it does

| Area | Highlights |
|---|---|
| **Point of sale (المبيعات)** | Barcode-first fast checkout with full keyboard shortcuts (**F2** search, **F3** discount, **F4** park, **F6** parked sales, **F7** cash in/out, **F8** pay in full, **F9** issue, **F10** kick cash drawer, **F12** close shift). <br>• **Whole-Invoice & Per-Item Discounts (الخصومات)**: The **خصم** button next to the total (or **F3**) opens a small window with three ways to give a whole-bill discount: an amount (`مبلغ`), a percentage (`نسبة %` + `5%`/`10%`/`15%` buttons) or the final price agreed with the customer (`السعر النهائي`). It shows what the customer will pay while typing and, past the cashier's `maxDiscountPct` or an item's `minSellPriceLyd`, says so at once with the lowest total possible. Line prices can still be edited one by one, a held sale keeps its discount, with full discount breakdowns on 80mm/A4 printouts and WhatsApp receipts. <br>• **Fulfillment Warehouse Selection**: Deducts from Shop (`المحل`) by default, with an option to deliver directly from an off-site storage warehouse. <br>• **Active Shift Sessions & Cash Drawer Control (إدارة الورديات وجلسات الكاشير)**: Formal session state machine (`pos_sessions`, `pos_cash_moves`) with verified opening float, real-time live expected cash calculation (`opening + cash sales - refunds + cash in - cash out`), Libyan denomination counting table (50, 20, 10, 5, 1, 0.5 LYD), and automated surplus/shortage variance posting. <br>• **Multi-Tender Split Payments (المدفوعات المجزأة)**: Pay invoice across multiple methods (Cash, Card, Transfer, Check) with 50/50 presets, while strictly preserving Rule 10 (`WALKIN_MUST_PAY`). <br>• Auto-fills walk-in payment, fractional decimal sales for metric items (**متر** و**كيلو جرام**), quotes (فاتورة مبدئية) that convert to sales, returns, and direct **WhatsApp electronic invoice sharing**. |
| **Electronic Weight Scale (ميزان الباركود والميزان الإلكتروني)** | • **EAN-13 Scale Barcodes**: Directly reads EAN-13 barcodes from commercial weight scales (Dibal, CAS, Rongta, Bizerba), automatically decomposing prefix (`99` or `21`), 5-digit PLU, and net weight in grams, adding fractional weight and total price to cart.<br>• **Direct RS-232 / USB Serial Scale Protocol (قراءة الميزان اللحظي ⚖️)**: Real-time weight polling (`W\r\n`) via serial COM ports with stability detection and one-click live cart weight entry for items sold by kilogram (`كيلو جرام`). |
| **Dollar pricing & Historical Freezing (نظام الدولار وتجميد الصرف)** | Products and quantity tiers can be priced in USD; changing the dollar rate re-prices the active catalog. Every completed transaction permanently freezes its **USD price, exchange rate, LYD price, and unit cost** in the database while customer receipts print cleanly in LYD. |
| **Peripherals & Hardware (الأجهزة الطرفية)** | Comprehensive POS hardware management in **الإعدادات ← الأجهزة الطرفية**: <br>• **80mm Receipt Printer**: Real-time Windows Spooler & USB/COM PnP detection, silent printing, configurable Auto-Cut, auto drawer kick, configurable copies (1, 2, or 3), and automatic keyboard/scanner focus restoration. <br>• **`v4` 203-DPI Direct 1-Bit Monochrome Barcode Engine (طباعة ملصقات الباركود)**: Unified bit-exact `8 dots/mm` monochrome label rasterizer (`renderBarcodeLabelMono` + `buildBarcodeRawPayload`) across Electron spooler, Web Browser (`/api/hardware/print-raw`), and Web Bluetooth BLE (`PT-260`, Rongta, Goojprt, TSC, Xprinter, Zebra): <br>&nbsp;&nbsp;- **EAN-13 & Code 128 Auto/C**: GS1 95-module EAN-13 with dropped guard bars (and 12-digit firmware slicing) plus paired-digit Code 128C compression, selectable `2`-dot or extra-wide `3`-dot (`35.6mm`) bar widths. <br>&nbsp;&nbsp;- **Trailing-Edge Bar Width Reduction (BWR)**: Shaves only the trailing bar edge when `moduleWidth >= 2`, preserving exact `1:2:3:4` ISO/IEC 15420 & 15417 edge-to-similar-edge pitch under thermal head dot-gain. <br>&nbsp;&nbsp;- **PT-260 `384`-Dot Printhead & Vertical Stack Centering**: Automatically centers `40mm` (`320`-dot) rolls on `48mm` (`384`-dot) portable mechanisms (`+4mm` / `32` dots + fine mm offset nudge) and vertically centers active label elements (`40×30`, `38×25`, `50×25`, `50×30`). <br>&nbsp;&nbsp;- **Jet-Black Contrast & Dual Polarity**: `SPEED 4` (or a slower, darker `2`) + `TONE +8` (`DENSITY 9`) thermal burn calibration with native CPCL `EG` (`1=black`), TSPL2 `BITMAP` bit-inversion (`0=black`), and ESC/POS `GS v 0` support. <br>• **RJ-11 Cash Drawer**: Native ESC/POS kick pulse (`0x1B 0x70`) via Windows spooler routing, manual test button, and auto-kick on real sales (skipped on Proforma quotes). <br>• **Live Barcode Scanner, Scale & VFD 2×20 Pole Simulators**: Built-in diagnostic stations in Settings. |
| **Customers & Tax (العملاء والضرائب)** | Credit (آجل) sales, configurable credit limits, credit invoice due dates (`due_date`) with overdue warnings in ageing reports, persistent FIFO payment allocation ledgers (`invoice_payment_allocations`), real-time running customer statements (`/customers/:id/statement`), printable / WhatsApp receipts, and universal Excel export. Walk-in customer must pay in full (`WALKIN_MUST_PAY`). |
| **Inventory & Packaging (المخزون والعبوات)** | • **Your Own Units of Measure (وحدات القياس)**: add, rename and delete units from the unit field or from «التصنيفات», and choose which ones may be sold in parts (1.5 m).<br>• **Multi-Level Packaging with Dedicated Barcodes (العبوات المتعددة بالباركود)**: Carton and Box barcodes mapped directly to unified base item stock (`product_packagings`). Scanning carton barcodes at checkout deducts contained pieces automatically without manual break-bulk; invoice returns and deletions restore the exact base units count ($Q \times \text{containedUnits}$).<br>• **سجل الهالك والتوالف الرسمي (Formal Scrap Register)**: Dedicated `stock_scraps` with reason codes (منتهي الصلاحية, كسر وتلف, عيب مصنعي), manager approval, relative stock deduction, and automatic loss expense booking.<br>• **Open Package / Break Bulk (تجزئة العلب)**: Wholesale unpack into retail items with GS1 EAN-13 barcode generation.<br>• **Multi-Warehouse & Off-Site Storage (المخازن المتعددة والتحويلات)**: Dedicated `/warehouses` page (`المخازن والتحويلات`) to manage external storage spaces, shelf/rack codes (`locationRack`), 1-step instant stock transfers with printable vouchers, warehouse-scoped purchases/stocktaking/scrap/unpack, and split alerts distinguishing *Shop low (transfer from storage)* vs *Total low (buy from supplier)*.<br>• Complete **stock movement ledger** per product, and immutable-once-completed atomic stocktaking (جرد). Supports units: **قطعة، متر، كيلو جرام، علبة، لتر، كرتون**. |
| **Purchases & Landed Costs (المشتريات وتكاليف الشحن)** | • **Landed Costs Allocation Engine (توزيع تكاليف الشحن والجمارك)**: Freight, clearance, and customs distribution by Value or Quantity across purchase line items with penny-rounding balancing ($S_N = L - \sum_{i=1}^{N-1} S_i$) and Moving Weighted Average Cost (AVCO) updating.<br>• **Automated Replenishment & 1-Click PO (إعادة التموين الآلي)**: Low-stock detection generating draft requisitions with 1-click conversion to confirmed purchase orders.<br>• Purchases in LYD/USD, purchase tax tracking, supplier payments with persistent allocations (`purchase_payment_allocations`), **returns to supplier**, and automatic **supplier overpayment credit (`credit_lyd`)** consumed on subsequent purchases. |
| **Finance (المالية المتقدمة والخزائن الموحدة)** | • **Unified Vault Cash Binding (محرك الخزائن الموحد)**: Zero cash leakage connecting all expenses, customer debt receipts, supplier disbursements, and POS cash sales/returns directly to `vaults.balance` atomically in `db.batch` with symmetric `transactions` audit records; hard document deletions reverse vault balances automatically with symmetric logs.<br>• **كشف حساب الشريك الموحد (Running Partner Statements)**: Real-time chronological statements with debit, credit, and running balance with upfront purchase cash debit.<br>• **الميزانية التقديرية والمصروف الفعلي (Budget vs Actuals)**: Monthly budgets compared against deduplicated expenses, purchases, and payroll.<br>• **قائمة الدخل والأرباح الشاملة (P&L Income Statement)**: Gross sales, returns on return day, net revenue, AVCO COGS, gross profit, categorized operating expenses, and net profit.<br>• **الخزائن المتعددة والحسابات المصرفية (Multi-Vaults)**: 5 default vaults with atomic transfers.<br>• **كشف التدفقات النقدية (Cash Flow Statement)**: IAS 7 aligned inflows and outflows eliminating double deduction of cash refunds.<br>• **الملخصات المالية اليومية (Daily Summaries)**: High-speed rollup table for multi-year analytical reporting. |
| **Salaries, Payroll & Payslips (الرواتب وقسائم القبض)** | • **Dynamic Salary Rules (هيكل قواعد الرواتب)**: Configurable allowance and deduction rules (`salary_rules`, `payslip_lines`).<br>• **Official Printable Arabic Payslip (قسيمة راتب عربية رسمية)**: Dual-mode A4 and 80mm thermal receipt views with itemized gross earnings, deductions breakdown, net pay in Libyan Dinars (words and numbers), and dual signature blocks.<br>• **صرف السلف النقدية (Cash Advances)**: Atomic vault disbursement + `CASH_OUT` ledger entry (and full vault refund + `CASH_IN` if cancelled before settlement).<br>• **كشف حساب الموظف وتصدير Excel / واتساب**. |
| **Reports (التقارير التحليلية)** | Inventory valuation (**FIFO vs AVCO**), **Tax Register** (Output vs Input tax), **Customer & Category Profitability**, **Customer & Supplier Ageing**, item profitability, cashier & peak-hour analytics, reorder suggestions, dead stock, and universal **UTF-8 BOM Excel (`.csv`)** + print exports. |
| **Users, Security & Backups** | Mandatory JWT authentication (`app_secrets`) with login/pairing brute-force rate limiting (`429`); granular role-aware permissions (`getFirstPermittedRoute`) mirrored on the server; non-blocking Radix UI dialogs everywhere; full audit log; automatic daily `VACUUM INTO` database snapshots + emergency pre-restore snapshot with auto-rollback, plus FK-safe JSON backup export and restore across all **53 data tables** (everything except `app_secrets` and `offline_sync_queue`). |
| **Android Mobile App (`android-app/`)** | Companion POS & Live Control APK (Kotlin + Jetpack Compose): connects over shop Wi-Fi (`38492`) or outside the shop (Cloudflare Tunnel / Tailscale) where each person signs in with their own username and password of the PC, optional Biometric/PIN App Lock, live SSE with periodic fallback refresh, bidirectional USD rate control, mobile POS with discounts, Bluetooth ESC/POS printing, counter printing, and WhatsApp sharing. Every user sees only what their PC account allows. Dark and light mode; home page with the customers' debts, sales and money of today or this month, the dollar price, and round buttons: sell (typed cash with automatic change), returns, customer debt payments, camera stock count (جرد), and plain-language reports for today / 7 days / this month (`GET /api/mobile/report`; profit only for users who may see costs). |

---

## For shop staff

### Connecting a phone
1. On the PC: **الإعدادات → إعدادات الشركة → ربط تطبيق الأندرويد**. Switch the Wi-Fi or the outside connection on; the QR code then shows by itself.
2. On the phone, scan the code. This is needed once per phone. It only tells the phone where the PC is.
3. Sign in with the same username and password as on the PC. Anyone else can sign out and use the same phone with their own account.

A permission changed on the PC applies to the phone at once. A new password or a deleted user signs the person's phones out. Phones connected before version 1.3.0 must sign in once after the update.

### Upgrading the PC and phone together
Install the Windows update first, then the phone app. The phone checks that the PC supports saved receipts before sending a sale, collection or return. If a reply is lost, retry the same details on the same phone to recover the original receipt. Check the history before changing the order, signing out or using another device.

The invoice and return lists show the latest 60 first. Search by invoice number or customer name, or tap **عرض فواتير أقدم** for older records. The home screen no longer downloads invoice history on a timer.

When upgrading, carton costs are recalculated once from the original stored cost per piece and the recorded package size. The update keeps invoice totals, quantities, vault balances and closed shifts unchanged. Daily reports use the individual payment lines for split sales. A cash refund belongs to the shift paying it. When no shift is open it uses the sale's original vault, or the default vault for older sales.

### Fixed phone address on the company's hosting
The phone's internet link gets a new address each time the shop PC starts. One small file on the company's own hosting lets the phone find the new address by itself. The hosting only holds an encrypted address: no sales, customers or passwords.
1. In the hosting panel, make a sub-address with its own **empty** folder, for example `pos.yourshop.ly`, with HTTPS on. Don't use the main website's folder.
2. In the app: **الإعدادات → ربط تطبيق الأندرويد → عنوان ثابت على استضافة الشركة**. Type the address, press **حفظ العنوان**, then **تنزيل ملف الاستضافة**.
3. Upload that file to the folder. Its name there must be exactly `index.php`.
4. Make sure **الاتصال من خارج المحل** is on, then press **اختبار العنوان**. If something is wrong, the message says what to fix.
5. Sign out and in once on each phone, so it learns the address (phone app 2.2.0 or later).

If the app's data is moved to another PC and the test says the file is old, download the file again, upload it over the old one, and sign in again on each phone.

### Starting the app
- Double-click the **Amjaad Sales System** shortcut on the desktop. To install or update, run `Amjaad-Sales-System-Setup-<version>.exe`. If the app is already on the PC, the first page offers **تحديث**: it closes the app, saves a backup of the data in `%APPDATA%\Amjaad Sales System\backups\before-<version>-<date>`, updates in the same place and opens the app again.
- **Updating from inside the app (1.2.0 and later):** the owner opens **الإعدادات** and presses **البحث عن تحديث**. If GitHub has a newer release, **تحديث الآن** downloads it, checks it, closes the app, installs it with a backup of the data and opens the new version. A download that was cut off goes on where it stopped. If the owner goes to another screen meanwhile, the app is not closed until they come back and press **تثبيت الآن**. The PC needs internet; the shop's data is never sent.
- First login on a new database: **`admin` / `admin123`**. The app then requires a new password before anything else works (any account still on `admin123` gets `must_change_password = 1` at startup and the API answers `403 PASSWORD_CHANGE_REQUIRED` until `POST /api/auth/change-password`).

### POS Keyboard Shortcuts
| Key | Function |
|---|---|
| **F2** | Focus barcode & product search bar |
| **F3** | Discount on the whole invoice (خصم) |
| **F4** | Park current sale (تعليق الفاتورة) |
| **F6** | Open parked sales list (الفواتير المعلقة) |
| **F7** | Shift cash in/out movement (حركة نقدية بالوردية) |
| **F8** | Fill received cash with exact total (تسديد كامل) |
| **F9** | Complete and issue invoice (إصدار الفاتورة) |
| **F10** | Open cash drawer manually (فتح درج النقدية) |
| **F12** | Close active POS shift (إغلاق الوردية) |
| **Esc** | Clear search input |

### Where the data lives
- The database is `local_database.sqlite` in `%APPDATA%\Amjaad Sales System\` (automatically created and migrated on first startup). Older installs that kept it next to the `.exe` are copied there once on first start; the old file is left in place as a fallback. `backend-debug.log` is in the same folder.
- Automatic daily backups are stored in `backups/` alongside the database, or in the custom folder configured under **الإعدادات ← النسخ الاحتياطي التلقائي اليومي**.

### After an update
Close the application **completely** (verify in Windows Task Manager that no background "Amjaad Sales System" process remains), then relaunch it.

---

## For developers

### Requirements
- Windows (`win32-x64`)
- Node.js 24+ and pnpm 10+ (use `pnpm.cmd` / `npx.cmd` in Windows PowerShell)

### Repository layout
```text
.agents/skills/      Workspace AI skills (including RFC 9106 `argon` / Argon2id, Drizzle, accounting, React, Electron)
artifacts/
  api-server/        Express 5 API (TypeScript, bundled with esbuild) — core business logic
  sales-system/      React 19 + Vite frontend (Arabic RTL, Tailwind 4, shadcn/ui, TanStack Query)
  mockup-sandbox/    UI component sandbox (dev only)
desktop-app/         Electron shell: starts the bundled API, loads the bundled frontend, handles native IPC
  bundled/           Built API + frontend synced here before packaging (never contains .sqlite or .env)
android-app/         Native Android APK (Kotlin + Compose) for Mobile POS, live alerts & Bluetooth printing
lib/
  db/                Drizzle SQLite schema (`sqlite-schema/*`) + 56-table self-bootstrapping `MIGRATIONS`
  api-spec/          OpenAPI spec + Orval codegen config
  api-client-react/  Generated React Query hooks + fetch client
  api-zod/           Generated Zod validation schemas
scripts/             `reset.ts` (`CONFIRM_RESET=YES` guard), `seed.ts`, `build-offline-pack.mjs`, `full-system-test.mjs`
Amjaad Sales System-win32-x64/   Packaged desktop app directory (git-ignored)
```

### Install & Development mode
```bash
pnpm.cmd install
```
Create `.env` from `.env.example`, then run in separate terminals:
```bash
pnpm.cmd run dev:backend
pnpm.cmd run dev:frontend
```
- API listens on `127.0.0.1:38491` and frontend on `18391` (proxying `/api` to `38491`).
- Launch Electron against dev servers with `pnpm.cmd run dev:desktop`.

### Verification, Testing & Clean Day-1 Reset
1. **Typecheck across all workspace packages**:
   ```bash
   pnpm.cmd run typecheck
   ```
2. **Automated 21-step live HTTP + SQLite integration test**:
   ```bash
   pnpm.cmd run test:system
   ```
   *Boots the built API server on an ephemeral free port against an isolated 0-byte SQLite file in `os.tmpdir()`, verifying 56-table self-bootstrapping, JWT auth, GS1 EAN-13 check digits, package unpack, stock movement ledger integrity, metric decimal sales (`متر`), USD price tiers, `WALKIN_MUST_PAY`, `CREDIT_LIMIT`, Proforma non-deduction, FIFO debt settlements, rate repricing vs historical freezing, fractional returns, supplier overpayment `credit_lyd`, vault transfers, salary advances/payroll/settled locks, POS shift sessions & cash control, multi-tender split checkout, multi-packaging barcodes, scrap write-offs, auto-replenishment, penny-rounding landed costs, mobile companion pairing/revocation, whole-invoice LYD/% discounts & pro-rata returns, multi-warehouse CRUD/transfers/invariants, cash-flow & budget reports, JSON backup roundtrip, `reset.ts`, and deterministic temp-file cleanup.*
3. **Resetting to a clean Day-1 shop database** (protected by `CONFIRM_RESET=YES`):
   ```bash
   cross-env CONFIRM_RESET=YES pnpm.cmd run reset
   ```
   *Truncates all 56 tables, resets `sqlite_sequence`, runs `VACUUM`, and seeds only `admin` (`admin123`), walk-in customer (`زبون نقدي (عام)`), default `company_settings`, and the 5 zero-balance `vaults`.*

### Building and updating the desktop app
```bash
pnpm.cmd --filter @workspace/api-server run build
pnpm.cmd --filter @workspace/sales-system run build
node desktop-app/copy-artifacts.js
node desktop-app/sync-dist.js
```
### Android app (build and test)
Needs the Android SDK and JDK 17 (`%LOCALAPPDATA%\Android\jdk17` on the dev PC):
```bash
cd android-app
set JAVA_HOME=%LOCALAPPDATA%\Android\jdk17
gradlew.bat assembleDebug testDebugUnitTest
```
`ApiContractTest` decodes real server responses from `app/src/test/resources/api-fixtures/`. After changing an endpoint the phone uses, rebuild the API and re-record them with `node scripts/capture-phone-fixtures.mjs` (throwaway database, never the shop's). Screen designs with sample data are in `ui/screens/DesignPreviews.kt` and render without a phone via `android preview render` from `android-app/app`.

### Windows installer (new shop computer)
```bash
pnpm.cmd run build:installer
```
Builds the UI and API, then writes `desktop-app/installer-out/Amjaad-Sales-System-Setup-<version>.exe` (about 105 MB). Copy that one file to the new computer and double-click it; no Node.js, pnpm or internet is needed there. The installer:
- asks "only for me" or "all users" and the install folder (Arabic, with English available), then adds desktop and Start-menu shortcuts and offers to start the app;
- ships the Visual C++ runtime DLLs the SQLite engine needs, so it works on a freshly installed Windows;
- for "all users" installs, opens TCP 38492 in Windows Firewall (private/domain networks) for the phone companion;
- keeps the shop data on uninstall (`%APPDATA%\Amjaad Sales System\` is never deleted).

The Cairo font is bundled into the UI (`src/cairo-font.css`), so screens look the same without internet. Not included: printer / scale drivers (install the vendor's driver, e.g. XP-80). The installer is not code-signed, so Windows SmartScreen shows "Windows protected your PC" — click **More info → Run anyway**.

To build a clean standalone offline ZIP installer (automatically excluding any `*.sqlite*`, `backups/`, logs, and `.env`):
```bash
node scripts/build-offline-pack.mjs
```

### Database resolution & self-bootstrapping
`lib/db/src/index.ts` resolves the SQLite file in this order:
1. `DATABASE_URL=file:<path>` (or `file:///...`)
2. First existing non-empty `local_database.sqlite` walking up from the working directory (stopping at workspace root in dev).
3. New `local_database.sqlite` in the working directory (the desktop app always passes `DATABASE_URL` pointing at `%APPDATA%\Amjaad Sales System\`) — automatically initialized from 0 bytes by `migrateDatabase()` (all 56 tables + 5 default vaults) and `bootstrapDatabase()` (`admin`, walk-in customer, `company_settings`).

### Environment variables
| Variable | Purpose |
|---|---|
| `DATABASE_URL` | `file:` path of the SQLite database |
| `PORT` | API port (`38491` by default) |
| `JWT_SECRET` | Auth secret. If unset, a 48-byte cryptographic secret is generated once and persisted in `app_secrets` |
| `AMJAAD_DATA_DIR` | Desktop app only: folder for the database, backups and log instead of `%APPDATA%\Amjaad Sales System` (portable installs, isolated testing) |
| `ADMIN_INITIAL_PASSWORD` | Initial password for `admin` on a fresh/reset DB (`admin123` by default) |
| `CONFIRM_RESET` | Must be set to `YES` to allow `scripts/src/reset.ts` to wipe any database, regardless of the working directory |

---

## Licence
Private project. All rights reserved.
