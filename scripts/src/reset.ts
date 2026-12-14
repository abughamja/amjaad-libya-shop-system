import path from "path";
import {
  db,
  sqliteClient,
  localDbPath,
  migrateDatabase,
  usersTable,
  customersTable,
  companySettingsTable,
  vaultsTable,
} from "@workspace/db";
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";

async function reset() {
  // Safety guard: refuse to wipe the workspace root local_database.sqlite unless explicitly confirmed
  const rootDefaultDb = path.resolve(process.cwd(), "local_database.sqlite");
  const resolvedTarget = path.resolve(localDbPath);
  if (
    resolvedTarget.toLowerCase() === rootDefaultDb.toLowerCase() &&
    process.env.CONFIRM_RESET !== "YES"
  ) {
    console.error(
      `[SAFETY GUARD] Refusing to reset live database at ${resolvedTarget}.\n` +
        `Set CONFIRM_RESET=YES to wipe local_database.sqlite intentionally, or set DATABASE_URL=file:<scratch.sqlite> for testing.`,
    );
    process.exit(1);
  }

  // Bring schema up to date and drop any legacy sync_* triggers first
  await migrateDatabase();
  console.log(`Resetting database at ${resolvedTarget}...`);

  // SQLite tables in child-before-parent foreign-key order
  const tables = [
    "mobile_print_jobs",
    "mobile_devices",
    "daily_finance_summaries",
    "stock_transfer_items",
    "stock_transfers",
    "warehouse_stock",
    "warehouses",
    "purchase_landed_cost_lines",
    "purchase_landed_costs",
    "stock_scraps",
    "product_packagings",
    "invoice_payments",
    "pos_cash_moves",
    "pos_sessions",
    "payslip_lines",
    "salary_rules",
    "invoice_payment_allocations",
    "purchase_payment_allocations",
    "audit_logs",
    "stocktaking_items",
    "stocktaking_sessions",
    "salary_advances",
    "salary_payments",
    "employees",
    "register_closures",
    "transactions",
    "expenses",
    "vault_transfers",
    "vaults",
    "budgets",
    "supplier_payments",
    "purchase_return_items",
    "purchase_returns",
    "purchase_items",
    "purchases",
    "suppliers",
    "invoice_return_items",
    "invoice_returns",
    "invoice_items",
    "invoices",
    "parked_sales",
    "stock_movements",
    "product_price_tiers",
    "products",
    "categories",
    "customer_payments",
    "customers",
    "requisition_items",
    "requisitions",
    "offline_sync_queue",
    "exchange_rate_history",
    "app_secrets",
    "users",
    "company_settings",
  ];

  await db.run(sql.raw("PRAGMA foreign_keys = OFF"));
  try {
    for (const table of tables) {
      try {
        await db.run(sql.raw(`DELETE FROM "${table}"`));
      } catch {
        console.log(`Skipped clearing ${table}`);
      }
    }
    // Reset all AUTOINCREMENT counters so Invoice #1, Product #1, Purchase #1 start at 1
    await db.run(sql.raw("DELETE FROM sqlite_sequence")).catch(() => {});
  } finally {
    await db.run(sql.raw("PRAGMA foreign_keys = ON"));
  }

  console.log("Database cleared. Seeding clean Day-1 shop defaults...");

  // 1. Seed Default Admin Account (id = 1)
  const initialPassword = process.env.ADMIN_INITIAL_PASSWORD || "admin123";
  const passwordHash = await bcrypt.hash(initialPassword, 10);
  await db.insert(usersTable).values({
    id: 1,
    username: "admin",
    passwordHash,
    role: "admin",
    permissions: "[]",
  });

  // 2. Seed Walk-in General Customer (id = 1, is_general = 1)
  await db.insert(customersTable).values({
    id: 1,
    name: "زبون نقدي (عام)",
    phone: null,
    address: null,
    isGeneral: 1,
    creditLimitLyd: 0,
  });

  // 3. Seed Default Company Settings (id = 1)
  await db.insert(companySettingsTable).values({
    id: 1,
    name: "منظومة أمجاد للمبيعات",
    address: "ليبيا",
    phone: "",
    email: "",
    tax_number: "",
    logo_url: "",
    logo_width: 100,
    logo_position: "center",
    footer_note: "شكراً لتعاملكم معنا",
    receipt_printer: "",
    barcode_printer: "",
    a4_printer: "",
    usd_exchange_rate: 7.0,
    updatedAt: new Date().toISOString(),
  });

  // 4. Seed the 5 Default Vaults with 0.00 Balance
  await db.insert(vaultsTable).values([
    {
      id: 1,
      name: "الخزينة الرئيسية (Main Safe)",
      type: "MAIN_VAULT",
      currency: "LYD",
      balance: 0,
      isDefault: 1,
      notes: "الخزينة النقدية الرئيسية للمتجر",
    },
    {
      id: 2,
      name: "درج نقطة البيع (POS Cashier Till)",
      type: "CASH_TILL",
      currency: "LYD",
      balance: 0,
      isDefault: 0,
      notes: "درج الكاشير للعمليات اليومية",
    },
    {
      id: 3,
      name: "حساب البطاقات المصرفية (Bank Cards / POS)",
      type: "BANK",
      currency: "LYD",
      balance: 0,
      isDefault: 0,
      notes: "حساب عمليات نقاط البيع الإلكترونية",
    },
    {
      id: 4,
      name: "حساب الحوالات المصرفية (Bank Transfers)",
      type: "BANK",
      currency: "LYD",
      balance: 0,
      isDefault: 0,
      notes: "حساب التحويلات البنكية والصكوك",
    },
    {
      id: 5,
      name: "خزينة الدولار النقدي (USD Cash Vault)",
      type: "USD_VAULT",
      currency: "USD",
      balance: 0,
      isDefault: 0,
      notes: "خزينة النقد الأجنبي بالدولار",
    },
  ]);

  // 5. Seed default salary rules
  await sqliteClient.execute(`
    INSERT INTO salary_rules (id, category_code, name, default_amount_lyd, is_percentage, percentage_rate) VALUES
      (1, 'ALW', 'بدل سكن', 0, 0, 0),
      (2, 'ALW', 'بدل مواصلات', 0, 0, 0),
      (3, 'ALW', 'مكافأة أداء', 0, 0, 0),
      (4, 'ALW', 'ساعات إضافية', 0, 0, 0),
      (5, 'DED', 'خصم غياب', 0, 0, 0),
      (6, 'DED', 'خصم تأخير', 0, 0, 0),
      (7, 'DED', 'جزاءات إدارية', 0, 0, 0)
  `).catch(() => {});

  // 6. Seed default main warehouse
  await sqliteClient.execute(`
    INSERT OR IGNORE INTO warehouses (id, name, code, is_default, is_active) VALUES
      (1, 'المستودع الرئيسي', 'WH-MAIN', 1, 1)
  `).catch(() => {});

  // Ensure offline_sync_queue remains empty and compact into a single standalone .sqlite file
  await sqliteClient.execute("DELETE FROM offline_sync_queue").catch(() => {});
  await sqliteClient.execute("PRAGMA wal_checkpoint(TRUNCATE)").catch(() => {});
  await sqliteClient.execute("PRAGMA journal_mode = DELETE").catch(() => {});
  await sqliteClient.execute("VACUUM").catch(() => {});
  sqliteClient.close();

  console.log("Reset and Day-1 Seeding complete!");
  process.exit(0);
}

reset().catch((err) => {
  console.error("Reset error:", err);
  process.exit(1);
});
