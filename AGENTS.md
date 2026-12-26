# AGENTS.md — working on the Amjaad Sales System

Guide for coding agents and developers. Read this before changing code. `README.md` covers what the system does and how to run it; this file covers how the code is built and the rules that keep the money correct.

## Stack at a glance
- **pnpm workspace**, TypeScript everywhere, Node 24.
- **API**: `artifacts/api-server` — Express 5, bundled by esbuild (`build.mjs`) into `dist/index.mjs`. Entry `src/index.ts`: `migrateDatabase()` → `bootstrapDatabase()` → `initAuthSecret()` → `startBackupScheduler()` → listen on `127.0.0.1:38491`.
- **DB**: `lib/db` — Drizzle ORM over `@libsql/client` (local SQLite file). Schema lives in `lib/db/src/sqlite-schema/*`. `MIGRATIONS` in `lib/db/src/index.ts` self-bootstraps all **55 SQLite tables** directly from a 0-byte SQLite file (no template DB required), backfills `warehouse_stock` (`warehouse_id = 1`), and drops legacy cloud-sync triggers.
- **Frontend**: `artifacts/sales-system` — React 19, Vite 7, Tailwind 4, shadcn/ui, TanStack Query, wouter (hash routing). Arabic UI, `dir="rtl"`. Non-blocking Radix `<Dialog>` / `<ConfirmDialog>` / `<Popover>` / `<Tooltip>` modals everywhere (zero native `window.alert`, `window.confirm`, or `window.prompt` so Electron never loses input focus), with role-aware entry routing (`getFirstPermittedRoute`) and live SSE sync (`LiveSyncBridge`).
- **Desktop**: `desktop-app/main.js` — Electron; spawns `bundled/api-server/index.mjs` with the database in `%APPDATA%\Amjaad Sales System\`, loads `bundled/sales-system/index.html` in a sandboxed window (no Node.js; the UI reaches hardware IPC only through `desktop-app/preload.js` → `getDesktopIpc()` in `src/lib/desktop.ts` — never `window.require`; new IPC channels must be added to the preload allowlist), enforces in-window navigation guards, restores main-window keyboard/scanner focus after offscreen printing, and handles native spooler/raw thermal printing.
- **Mobile (`android-app/`)**: Native Android APK (Kotlin, Jetpack Compose, CameraX + ML Kit, Biometric/PIN App Lock, Bluetooth ESC/POS thermal printing, WhatsApp sharing). Connects via Wi-Fi LAN (`38492`) or remote HTTPS/Tailscale/Cloudflare Tunnel, supports password login + QR pairing, live SSE with periodic fallback refresh, bidirectional USD rate editing, and POS sales with discounts. Navigation is a big-button home screen (`ui/screens/HomeScreen.kt`, `AppScreen`); task screens (returns, customer payments, camera stock count, reports) have their own ViewModels in `ui/tasks/` sharing one `AmjaadServices` connection; shared big-button components (meaning colours, Arabic-digit amount fields) are in `ui/components/BigUi.kt`. Server-side checks stay the real ones; the phone's "apply stock count" button is only shown on owner phones.
- **Generated API client**: `lib/api-spec/openapi.yaml` → Orval → `lib/api-client-react` (hooks) and `lib/api-zod` (schemas). Newer endpoints are called directly via local `apiFetch` helpers.
- **Agent Skills**: `.agents/skills/*` — workspace skills including `argon` (`.agents/skills/argon/SKILL.md` + RFC 9106 `Argon2id` Node.js/TypeScript, Electron `esbuild` externalization, zero-downtime `bcrypt` → `Argon2id` migration, and Python `argon2-cffi` reference guides), Drizzle ORM, accounting registers, React/Tailwind, and Electron development.

## Where things are
| Concern | File |
|---|---|
| Self-bootstrapping startup migrations (all 55 tables) | `lib/db/src/index.ts` → `MIGRATIONS` array + `migrateDatabase()` |
| Drizzle SQLite tables (53 domain tables; `app_secrets` and `offline_sync_queue` exist only in `MIGRATIONS`) | `lib/db/src/sqlite-schema/*.ts` |
| Auth, JWT secret (`app_secrets`), permissions | `artifacts/api-server/src/middlewares/auth.ts` (`requireAuth`, `requirePermission`, `requireAdmin`) |
| Users screen: jobs, section levels, sensitive switches → permission ids | `artifacts/sales-system/src/lib/permissions.ts`, `components/access-editor.tsx`, `pages/users.tsx` |
| Hiding cost and profit from responses | `artifacts/api-server/src/lib/costVisibility.ts` (`hideCosts`), `canSeeCosts` / `requireCostAccess` in `middlewares/auth.ts` |
| Pricing, rate, discounts, credit limit | `artifacts/api-server/src/lib/pricing.ts` |
| Sales, quotes→sale, returns, delete | `artifacts/api-server/src/routes/invoices.ts` |
| POS Sessions, drawer moves, split payments, float reconciliation | `artifacts/api-server/src/routes/register.ts`, `lib/db/src/sqlite-schema/pos_sessions.ts`, `artifacts/sales-system/src/components/pos-session-dialogs.tsx`, `components/pos-split-payment-dialog.tsx` |
| Multi-level packaging barcodes (Box/Carton) | `artifacts/api-server/src/routes/packagings.ts`, `lib/db/src/sqlite-schema/product_packagings.ts`, `artifacts/sales-system/src/components/multi-packaging-dialog.tsx` |
| Formal scrap/damage register & write-offs | `artifacts/api-server/src/routes/scraps.ts`, `lib/db/src/sqlite-schema/stock_scraps.ts`, `artifacts/sales-system/src/components/stock-scrap-dialog.tsx` |
| Landed costs & penny-rounding AVCO allocation | `artifacts/api-server/src/routes/landed_costs.ts`, `lib/db/src/sqlite-schema/landed_costs.ts`, `artifacts/sales-system/src/components/landed-cost-dialog.tsx` |
| Automated replenishment & 1-click PO conversion | `artifacts/api-server/src/routes/requisitions.ts`, `artifacts/sales-system/src/pages/requisitions.tsx` |
| Purchases, returns to supplier, supplier credit use | `artifacts/api-server/src/routes/purchases.ts` |
| Persistent FIFO payment allocations & partner ledger | `artifacts/api-server/src/lib/settlements.ts`, `lib/db/src/sqlite-schema/customers.ts` (`invoice_payment_allocations`, `purchase_payment_allocations`) |
| Returns ledger helpers for date-based reports | `artifacts/api-server/src/lib/returnsLedger.ts` |
| Stock movement history helper | `artifacts/api-server/src/lib/stockLedger.ts` |
| Local-date SQL helpers | `artifacts/api-server/src/lib/sqlDates.ts` |
| Reports (ageing, reorder, dead stock, profit, tax register, FIFO vs AVCO valuation) | `artifacts/api-server/src/routes/insights.ts` |
| Daily/period finance reports, multi-vaults, cash flow, budget, till | `artifacts/api-server/src/routes/finance.ts`, `routes/register.ts` (positional `$N` expansion in `query()`, `CASH_IN`/`CASH_OUT` inclusion, deduplicated supplier payments & payroll) |
| Salaries, advances, deductions, atomic payroll & printable payslips | `artifacts/api-server/src/routes/salaries.ts`, `artifacts/sales-system/src/pages/salaries.tsx`, `components/printable-payslip-dialog.tsx`, `components/salary-rules-dialog.tsx` |
| Automatic snapshots & FK-safe `ALLOWED_TABLES` JSON backup/restore | `artifacts/api-server/src/lib/backups.ts`, `artifacts/api-server/src/routes/backup.ts` |
| Audit log | `artifacts/api-server/src/audit.ts` (`logAudit`) |
| POS screen | `artifacts/sales-system/src/pages/sales.tsx` |
| RS-232 serial weight scales (CAS / Mettler-Toledo) | `artifacts/api-server/src/routes/hardware.ts`, `desktop-app/main.js`, `artifacts/sales-system/src/pages/sales.tsx` |
| Multi-warehouse & off-site storage transfers | `artifacts/api-server/src/routes/warehouses.ts`, `lib/warehouseStock.ts`, `lib/db/src/sqlite-schema/warehouses.ts`, `artifacts/sales-system/src/pages/warehouses.tsx`, `lib/warehouses.ts`, `components/warehouse-badge.tsx` |
| Phone period report (`GET /mobile/report?period=today|week|month`, same formulas as the daily summary via `buildPeriodSummary`) and phone API contract fixtures | `artifacts/api-server/src/routes/mobile.ts`, `routes/insights.ts`, `scripts/capture-phone-fixtures.mjs`, `android-app/app/src/test/kotlin/com/amjaad/pos/ApiContractTest.kt` |
| Mobile companion API, LAN/Tunnel & SSE | `artifacts/api-server/src/routes/mobile.ts`, `lib/liveBus.ts`, `lib/companionNetwork.ts`, `lib/rateLimit.ts`, `artifacts/sales-system/src/components/mobile-companion-card.tsx` |
| Phone's fixed address on the shop's own hosting ("signpost"): one PHP file holds the current tunnel address, encrypted; the phone reads it when its link stops answering | `artifacts/api-server/src/lib/signpost.ts`, tunnel restart and health check in `lib/companionNetwork.ts`, `android-app/.../network/Signpost.kt` and `AmjaadApi.findThroughSignpost` |
| High-scale daily financial summaries rollups | `artifacts/api-server/src/routes/finance.ts`, `lib/db/src/sqlite-schema/finance.ts` |
| Non-blocking confirmation & numeric input primitives | `artifacts/sales-system/src/components/confirm-dialog.tsx`, `components/numeric-input.tsx` |
| Open package / Break bulk (تجزئة العلب) | `artifacts/api-server/src/routes/products.ts` (`/products/:id/unpack`, `/unpack-info`), `artifacts/sales-system/src/components/unpack-dialog.tsx` |
| Barcode generation & GS1 EAN-13 uniqueness | `artifacts/api-server/src/routes/products.ts` (`generateBarcode`, `getUniqueBarcode`, `GET /products/generate-barcode`) |
| `v4` 203-DPI Direct 1-Bit Monochrome Barcode Engine & Raw Payloads | `artifacts/sales-system/src/lib/barcode-svg.ts` (`renderBarcodeLabelMono`, `buildBarcodeRawPayload`, `generateBarcodeSvg`), `lib/bluetooth-printer.ts` |
| Silent printing, CPCL/TSPL/ESCPOS raw spooling & focus restoration | `desktop-app/main.js` (`print-silent`, `print-raw`, `bgraToMono`, `restoreMainFocus`), `desktop-app/raw-printer.ps1`, `artifacts/api-server/src/routes/hardware.ts` |
| Finance & Report tabs | `artifacts/sales-system/src/components/finance-tabs.tsx`, `components/insight-tabs.tsx` |
| Excel UTF-8 BOM export & WhatsApp helpers | `artifacts/sales-system/src/lib/export.ts`, `lib/whatsapp.ts`, `lib/supplier-statement.ts` |
| Role-aware route guards (UI) | `artifacts/sales-system/src/App.tsx` (`ProtectedRoute`, `getFirstPermittedRoute`) |
| Live HTTP + SQLite 21-step E2E test suite | `scripts/full-system-test.mjs` (`pnpm run test:system`) |
| Day-1 reset & seed scripts | `scripts/src/reset.ts` (`CONFIRM_RESET=YES` guard), `scripts/src/seed.ts` |
| Offline ZIP packager (excludes live DB/logs/env) | `scripts/build-offline-pack.mjs` |
| Windows NSIS installer (`pnpm run build:installer`; stages only runtime files + `@libsql/client` closure + VC++ DLLs, firewall rule in `installer.nsh`) | `desktop-app/build-installer.mjs`, `desktop-app/installer.nsh` |

## Rules that keep the money correct (do not break these)
1. **Writes that belong together go in one `db.batch([...])` / `sqliteClient.batch([...], "write")`.** A sale = invoice + lines + stock updates + stock movements. Use `sql\`(SELECT MAX(id) FROM <table>)\`` to reference the row inserted earlier in the same batch. Do **not** use `db.transaction()`: libsql hands the transaction its own connection with no busy timeout, so other writes fail with "database is busy".
2. **Stock updates are relative**: `sql\`${productsTable.stock} + ${qty}\`` or `MAX(0, stock - qty)` — never read-modify-write.
3. **Every stock change writes a movement** with `stockMovement({...})` placed *right after* the stock update in the same batch. The recorded change is computed from the previous ledger balance, so the history always sums to `products.stock`.
4. **Sold lines are frozen.** Each `invoice_items` row stores `unit_price_lyd`, `unit_price_usd`, `exchange_rate`, `list_price_lyd`, `unit_cost_*`. Never recompute past sales from current product prices or the current rate. Customer-facing receipts and A4 invoices print strictly in LYD without exposing internal USD exchange rates.
5. **Rate changes** go through `repriceProductsForRate()` and `recordRateChange()` in `lib/pricing.ts`.
6. **Returns**: `invoices.total_lyd/paid_lyd` are **net** (after returns); `returned_lyd/refunded_lyd` hold the cumulative returns. Every return is also a dated row in `invoice_returns` (+ items). **Date-based reports** count invoices at gross value on the sale day — `(total_lyd + returned_lyd)`, `(paid_lyd + refunded_lyd)` — and subtract returns on the return day via `returnsByDay` / `sumReturns`. **Debt and balances** use the net columns.
7. **Customer payments settle the oldest invoices first** (excluding `type = 'Proforma'`). Use `settlementsByInvoice()` / `reconcileCustomerInvoices()`; don't invent another allocation.
8. **Supplier payments are written into `purchases.paid_lyd`** when recorded. Supplier debt = `SUM(total_lyd - paid_lyd)` over purchases; never subtract `supplier_payments` again in debt or `/finance/cash-flow`. Overpayment goes to `suppliers.credit_lyd`, which the next purchase consumes.
9. **Proforma** (quotes) never move stock, never kick the cash drawer, and never count as debt or sales.
10. **Walk-in customer** (`customers.is_general = 1`) sales must be fully paid (`WALKIN_MUST_PAY`).
11. Server-side checks are the real ones (stock, min price, discount limit, credit limit, walk-in, completed stocktaking immutability); UI checks are convenience only. Error responses carry a `code` (`CREDIT_LIMIT`, `DISCOUNT_NOT_ALLOWED`, `INSUFFICIENT_STOCK`, `WALKIN_MUST_PAY`, `PASSWORD_CHANGE_REQUIRED`).
22. **Default passwords are blocked**: `requireAuth` refuses every route except `/api/auth/me` and `/api/auth/change-password` while `users.must_change_password = 1`. Startup flags any account whose password is still in `KNOWN_DEFAULT_PASSWORDS` (`lib/passwordPolicy.ts`); the UI shows `ForcePasswordChangeDialog`.
12. **Open package / Break bulk (تجزئة العلب)**: Unpacking wholesale packages (`parent`) into retail items (`child`) runs in a single `db.batch([...])`: deducts `packagesCount` from parent, increments `packagesCount * piecesPerPackage` on child, auto-generates a unique GS1 EAN-13 barcode for child if missing, and records symmetric `stock_movements` rows with `reason = 'unpack'`.
13. **Units and decimals**: Products with unit `"متر"` or `"كيلو جرام"` allow fractional decimal quantities in cart checkout and returns (`step = "any"`).
14. **Salaries, Advances & Deductions (الرواتب والسلفيات)**: Advances (`type = 'advance'`) atomically deduct cash from the chosen vault (`vaults.balance - amount`) and record a `CASH_OUT` transaction (included across all finance/register cash reports; cancelling an unsettled advance refunds the vault and logs `CASH_IN`). Paying monthly payroll calculates `net = basic + bonuses - advances - deductions`, atomically disburses `net` from the vault, links an expense in `expenses` (deduplicated in `/finance/budget`), marks advances `'settled'`, and locks settled advances. Deleting a salary payment atomically refunds `net_paid_lyd` to the vault, unlocks linked advances back to `'pending'`, and removes the linked expense.
15. **Barcode Stickers & `v4` 203-DPI Direct 1-Bit Monochrome Thermal Engine**:
    - Unified bit-exact 203-DPI (`8 dots/mm`) monochrome rasterizer (`renderBarcodeLabelMono` + `buildBarcodeRawPayload` in `barcode-svg.ts`) shared across Electron `print-raw`, Browser `/api/hardware/print-raw`, and Web Bluetooth BLE (`bluetooth-printer.ts`, chunked GATT writes).
    - Symbology: 12/13-digit numeric barcodes encode as **EAN-13** (95 modules, +6-dot guard bar drop; firmware CPCL/TSPL slices 12 base digits so printer firmware computes digit 13 cleanly); other numeric pairs use **Code 128 Subset C**.
    - Trailing-edge Bar Width Reduction (`effectiveBwr = moduleWidth >= 2 ? Math.min(bwr, moduleWidth - 1) : 0` — never shave `moduleWidth === 1`!) preserves exact `1:2:3:4` ISO/IEC 15420 & 15417 edge-to-similar-edge module pitch (`2` or `3` dots/module).
    - Centering & Contrast: Centers `40mm` (`320`-dot) labels on `48mm` (`384`-dot) PT-260 portable printheads (`xOffset = 32` dots + fine `offsetMm`), vertically centers the active element stack on every label height, inverts bits (`0 = black`) solely for TSPL2 `BITMAP`, and defaults to `SPEED 2` / `TONE +8` (`DENSITY 9`) for jet-black contrast.
16. **Packaging Reversals & Stock Multiplier**: When returning or deleting an invoice item sold as a multi-package (`containedUnits > 1`), always multiply `(quantity - returnedQuantity) * containedUnits` to restore the exact base piece stock to `products.stock` and log symmetric `stock_movements`.
17. **Cash Flow & Vault Reversals**: `grossCashSalesLyd` is used in operating cash inflows, while refunds are tracked in outflows. Hard deletion of invoices/purchases atomically reverses vault balances with symmetric `CASH_IN`/`CASH_OUT` transaction logs.
18. **Cross-Table Barcode Uniqueness**: Candidate barcodes must be cross-validated across both `products.barcode` and `product_packagings.barcode` before insertion or generation.
19. **Disaster Recovery Pre-Restore Snapshots**: Database imports take an atomic `VACUUM INTO 'backups/pre-restore-<timestamp>.sqlite'` snapshot *before* touching any data, refusing restore if the snapshot fails. Validate all tables and the 1.1 manifest before replacement. Use one write batch with deferred FK checks so failed restores roll back without deleting newer rows. Complete version 1.0 exports are supported.
20. **Multi-Warehouse Stock Invariant (`SUM(warehouse_stock) === products.stock`)**: POS sales default to Shop (`warehouse_id = 1`) and validate stock against `warehouse_stock` of the selected `warehouseId` (while purchases, returns, invoice deletes, scraps, unpacks, and stocktaking all adjust both `warehouse_stock[warehouseId]` and `products.stock` atomically in `db.batch`). Instant `stock_transfers` move units between locations without changing total `products.stock`.
21. **Whole-Invoice & Per-Item Discounts**: Whole-invoice discounts (`د.ل` / `%`) are distributed pro-rata across sold line `unitPriceLyd` values using integer-penny largest-remainder rounding (`listPriceLyd` stays preserved and `discountLyd` stores total LYD discount), so partial/full returns never over-refund and both `minSellPriceLyd` (`MIN_PRICE_EXCEEDED`) and `maxDiscountPctFor(user)` (`DISCOUNT_NOT_ALLOWED`) are enforced server-side.

## Conventions
- **Schema change** = add idempotent `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE` SQL to `MIGRATIONS` in `lib/db/src/index.ts` **and** update `lib/db/src/sqlite-schema/*.ts`. Run `npx.cmd tsc --build` at root so the API sees updated types, and add any new domain table to `ALLOWED_TABLES` + export/import in `routes/backup.ts` and `scripts/src/reset.ts`.
- **Permissions**: new routes use `requireAuth` plus `requirePermission(<page permission>)`. Admins pass everything. Backup restore is `requireAdmin`.
  - `<section>_view` is the read-only form of a section. `requirePermission` accepts it for GET only, so a write must never be a GET route. In the UI, screens open with `useCanOpen`, and add/edit/delete buttons sit inside `<EditOnly section="...">`.
  - Costs and profits need `can_view_costs` (opening purchases includes it). `requireAuth` strips them from every response by key name, so a new cost field must match `COST_KEY` in `lib/costVisibility.ts`; reports that are only about profit use `requireCostAccess`; amounts inside text need their own check. A write that accepts a cost ignores it when `!canSeeCosts(req.user)`, because that user's form never had the real value.
  - A new permission id must be checked by the server and added to `SECTIONS` or `SWITCHES` in `lib/permissions.ts`; never add a checkbox that nothing enforces.
  - A phone signed in with an employee's own account follows that account's permissions; a phone paired from the manager's QR code keeps the fixed set chosen at pairing.
- **Dates**: stored as UTC ISO text; group by the shop's day with `localDate(col)` / `localHour(col)`. Older SQL in `finance.ts` and `salaries.ts` translates `$1..$N` positional placeholders dynamically in `query()`.
- **UI dialogs**: NEVER use `window.alert`, `window.confirm`, or `window.prompt` (unsupported or focus-locking in Electron). Always use Radix `<Dialog>` or `<ConfirmDialog>`.
- **React hooks**: call every hook before any early `return` (e.g. `if (!item) return null;` goes after the last `useMutation`/`useQuery`/`useState`). A hook after an early return crashed the Salaries screen in v1.1.0; `pnpm.cmd run lint` (`react-hooks/rules-of-hooks` in `artifacts/sales-system/eslint.config.js`) fails on it.
- **Forms and saves**: every `<form>` has an `onSubmit` (lint enforces it; Enter in a bare form reloads the page and empties the cart). Every mutation has an `onError` that shows the server's reason, and every validated field shows its message, because a save that fails silently looks like a dead button. `@hookform/resolvers` must be 5.x with Zod 4: 3.x throws the `ZodError` instead of returning it, so no message appears. A keyboard shortcut needs its own guard (`cartBusyRef` in `sales.tsx`); the button's `disabled` does not cover it.
- **Money retries** use `Idempotency-Key` scoped by user and device. Record the receipt in the same batch as its sale, payment or return. Keep the Android key until the result is confirmed. Unkeyed writes must not be retried automatically.
- **Reports** count tender rows using `lib/tenders.ts`, exclude document-linked vault movements already counted from their source, charge refunds to their disbursing shift, and use the frozen cost per sold unit (including carton size). Preserve the base piece costs during upgrades.
- **Phone history** uses `GET /api/mobile/invoices` with limit, offset, q and salesOnly. Keep invoice lists out of the background refresh loop.
- **Phone link**: the write token and the phone key live in `app_secrets` and never appear in a settings response, a log or the hosting file (which holds only the token's SHA-256). The page format is shared by `signpost.ts`, the PHP inside it and `Signpost.kt`; after changing it run `node scripts/capture-phone-fixtures.mjs --only=signpost` and the phone unit tests. A quick tunnel's address changes on every restart, so `checkTunnel` replaces a link only when it has answered before and the internet itself works.
- **Windows CLI**: invoke `pnpm.cmd` and `npx.cmd` on Windows PowerShell.

## Verify before you finish
```bash
pnpm.cmd run typecheck
pnpm.cmd run lint
pnpm.cmd run test:system
pnpm.cmd run test:api   # ~25 s: every route (401/403/bad input never 500), money scenarios, seeded op sequence + invariants, concurrency, phone link (LNK-xx, `--part=link`)
pnpm.cmd run test:ui    # ~6 min: real headless Chrome opens every route, tab and dialog (owner + cashier); fails on crash screen, console.error, 5xx, or a REGRESSIONS check
```
- `pnpm.cmd run build:installer` runs the same checks itself (typecheck and lint before building, then `test:system`, `test:api` and `test:ui` against the fresh API bundle) and stops on the first failure. `--skip-checks` bypasses them; never use it for a release.
- `test:api` (`scripts/api-robustness-test.mjs`) takes `--seed=N --ops=N` for other random sequences; a new money rule gets a scenario there. A control that does nothing, or too much, without crashing gets a `REGRESSIONS` entry in `scripts/ui-smoke-test.mjs` (`--regressions-only` replays them in about 1 minute). `test:ui` (same file) takes `--routes=a,b` and `--artifacts=<dir>` for screenshots. Neither touches hardware, the LAN/tunnel, or the installed app's port 38491.
- `scripts/review-cases.mjs` runs in a second fresh shop during `test:system`. Run just these cases with `node scripts/full-system-test.mjs --review-cases`. The tests cover receipt replay, split payments, shift refunds, legacy carton costs, cash reports and bounded 10,000-invoice history.
- `pnpm.cmd run test:system` automatically boots `artifacts/api-server/dist/index.mjs` on an ephemeral free localhost port against an isolated 0-byte SQLite file in `os.tmpdir()` and deterministically deletes all temp files on exit.
- **Never test against the shop's real `local_database.sqlite`.** `scripts/src/reset.ts` enforces a `CONFIRM_RESET=YES` safety guard for every target, including the scripts workspace.
- Ship to the desktop app with the rebuild + `node desktop-app/copy-artifacts.js` + `node desktop-app/sync-dist.js` steps in `README.md` (`copy-artifacts.js` and `build-offline-pack.mjs` strictly exclude `*.sqlite*`, `backups/`, `backend-debug.log`, and `.env`).

## Do not
- Commit `.env`, `local_database.sqlite`, `backups/`, build output (`dist/`, `Amjaad Sales System-win32-x64/`, `offline_staging/`) or `*.zip` — all git-ignored.
- Run `CONFIRM_RESET=YES pnpm.cmd run reset` against live production data unless intentionally preparing a fresh Day-1 shop installation.
- Loosen auth or disable `minimumReleaseAge` in `pnpm-workspace.yaml`.
