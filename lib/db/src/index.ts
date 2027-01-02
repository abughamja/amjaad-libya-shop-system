import { drizzle as drizzleSqlite } from "drizzle-orm/libsql";
import { createClient } from "@libsql/client";
import * as sqliteSchema from "./sqlite-schema";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

// Local DB Connection (SQLite)
let baseDir = process.cwd();
let searchDir = process.cwd();
while (searchDir !== path.parse(searchDir).root) {
  if (fs.existsSync(path.join(searchDir, "pnpm-workspace.yaml"))) {
    baseDir = searchDir;
    break;
  }
  searchDir = path.dirname(searchDir);
}

const envUrl = process.env.DATABASE_URL;
let localDbPath = path.resolve(baseDir, "local_database.sqlite");

if (envUrl && envUrl.startsWith("file:")) {
  if (envUrl.startsWith("file://")) {
    try {
      localDbPath = fileURLToPath(envUrl);
    } catch {
      localDbPath = path.resolve(baseDir, envUrl.slice(5));
    }
  } else {
    localDbPath = path.resolve(baseDir, envUrl.slice(5));
  }
} else {
  let currentDir = baseDir;
  while (currentDir !== path.parse(currentDir).root) {
    const checkPath = path.join(currentDir, "local_database.sqlite");
    if (fs.existsSync(checkPath) && fs.statSync(checkPath).size > 0) {
      localDbPath = checkPath;
      break;
    }
    currentDir = path.dirname(currentDir);
  }
}

const localDbDir = path.dirname(localDbPath);
if (!fs.existsSync(localDbDir)) {
  fs.mkdirSync(localDbDir, { recursive: true });
}

console.log("USING DB PATH:", localDbPath);
const sqliteClient = createClient({ url: `file:${localDbPath}` });

// Schema changes applied on every start. Each statement is idempotent or fails
// harmlessly (e.g. "duplicate column"), so they run one by one and errors are ignored.
const MIGRATIONS: string[] = [
  "PRAGMA journal_mode = WAL;",
  "PRAGMA busy_timeout = 5000;",
  "PRAGMA foreign_keys = ON;",

  // Core base tables (self-bootstrapping on fresh installs without template_database.sqlite)
  `CREATE TABLE IF NOT EXISTS app_secrets (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS company_settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    tax_number TEXT NOT NULL DEFAULT '',
    logo_url TEXT NOT NULL DEFAULT '',
    logo_width INTEGER NOT NULL DEFAULT 100,
    logo_position TEXT NOT NULL DEFAULT 'center',
    footer_note TEXT NOT NULL DEFAULT '',
    receipt_printer TEXT NOT NULL DEFAULT '',
    barcode_printer TEXT NOT NULL DEFAULT '',
    a4_printer TEXT NOT NULL DEFAULT '',
    auto_cash_drawer INTEGER NOT NULL DEFAULT 1,
    auto_cut_paper INTEGER NOT NULL DEFAULT 1,
    print_copies INTEGER NOT NULL DEFAULT 1,
    scale_barcode_prefix TEXT NOT NULL DEFAULT '99',
    customer_display_enabled INTEGER NOT NULL DEFAULT 0,
    customer_display_message TEXT NOT NULL DEFAULT 'أهلاً بكم في متجرنا',
    usd_exchange_rate REAL NOT NULL DEFAULT 7.00,
    owner_phone TEXT NOT NULL DEFAULT '',
    tax_rate REAL NOT NULL DEFAULT 0,
    backup_dir TEXT NOT NULL DEFAULT '',
    backup_keep_days INTEGER NOT NULL DEFAULT 30,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    permissions TEXT NOT NULL DEFAULT '[]',
    max_discount_pct REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
  );`,
  `CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    address TEXT,
    is_general INTEGER NOT NULL DEFAULT 0,
    credit_limit_lyd REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS customer_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    customer_id INTEGER NOT NULL,
    amount_lyd REAL NOT NULL DEFAULT 0,
    amount_usd REAL NOT NULL DEFAULT 0,
    exchange_rate REAL NOT NULL DEFAULT 7.0,
    payment_method TEXT NOT NULL DEFAULT 'Cash',
    description TEXT
  );`,
  `CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'قطعة',
    barcode TEXT UNIQUE,
    cost_usd REAL NOT NULL DEFAULT 0,
    cost_lyd REAL NOT NULL DEFAULT 0,
    cost_currency TEXT NOT NULL DEFAULT 'USD',
    sell_price_lyd REAL NOT NULL DEFAULT 0,
    sell_price_usd REAL NOT NULL DEFAULT 0,
    min_sell_price_lyd REAL NOT NULL DEFAULT 0,
    min_sell_price_usd REAL NOT NULL DEFAULT 0,
    stock REAL NOT NULL DEFAULT 0,
    min_stock REAL NOT NULL DEFAULT 5,
    parent_product_id INTEGER,
    package_size REAL
  );`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    customer_id INTEGER NOT NULL,
    total_lyd REAL NOT NULL DEFAULT 0,
    total_usd REAL NOT NULL DEFAULT 0,
    paid_lyd REAL NOT NULL DEFAULT 0,
    paid_usd REAL NOT NULL DEFAULT 0,
    exchange_rate REAL NOT NULL DEFAULT 7.0,
    payment_method TEXT NOT NULL DEFAULT 'Cash',
    status TEXT NOT NULL DEFAULT 'Completed',
    type TEXT NOT NULL DEFAULT 'Standard',
    created_by_user_id INTEGER,
    created_by TEXT NOT NULL DEFAULT '',
    discount_lyd REAL NOT NULL DEFAULT 0,
    quoted_at TEXT,
    returned_lyd REAL NOT NULL DEFAULT 0,
    returned_usd REAL NOT NULL DEFAULT 0,
    refunded_lyd REAL NOT NULL DEFAULT 0,
    refunded_usd REAL NOT NULL DEFAULT 0,
    tax_lyd REAL NOT NULL DEFAULT 0,
    due_date TEXT
  );`,
  `CREATE TABLE IF NOT EXISTS invoice_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity REAL NOT NULL DEFAULT 1,
    unit_price_lyd REAL NOT NULL DEFAULT 0,
    unit_price_usd REAL NOT NULL DEFAULT 0,
    unit_cost_lyd REAL NOT NULL DEFAULT 0,
    unit_cost_usd REAL NOT NULL DEFAULT 0,
    returned_quantity REAL NOT NULL DEFAULT 0,
    exchange_rate REAL NOT NULL DEFAULT 0,
    list_price_lyd REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    contact TEXT,
    credit_lyd REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS supplier_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    supplier_id INTEGER NOT NULL,
    amount_lyd REAL NOT NULL DEFAULT 0,
    amount_usd REAL NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'Cash',
    description TEXT
  );`,
  `CREATE TABLE IF NOT EXISTS purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    supplier_id INTEGER NOT NULL,
    total_usd REAL NOT NULL DEFAULT 0,
    total_lyd REAL NOT NULL DEFAULT 0,
    paid_usd REAL NOT NULL DEFAULT 0,
    paid_lyd REAL NOT NULL DEFAULT 0,
    exchange_rate REAL NOT NULL DEFAULT 7.0,
    returned_lyd REAL NOT NULL DEFAULT 0,
    returned_usd REAL NOT NULL DEFAULT 0,
    tax_lyd REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS purchase_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity REAL NOT NULL DEFAULT 1,
    unit_cost REAL NOT NULL DEFAULT 0,
    cost_currency TEXT NOT NULL DEFAULT 'USD',
    unit_cost_lyd REAL NOT NULL DEFAULT 0,
    unit_cost_usd REAL NOT NULL DEFAULT 0,
    returned_quantity REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    description TEXT NOT NULL,
    amount_lyd REAL NOT NULL DEFAULT 0,
    amount_usd REAL NOT NULL DEFAULT 0,
    exchange_rate REAL NOT NULL DEFAULT 7.0,
    category TEXT NOT NULL
  );`,
  `CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    type TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'LYD',
    amount_lyd REAL NOT NULL DEFAULT 0,
    amount_usd REAL NOT NULL DEFAULT 0,
    exchange_rate REAL NOT NULL DEFAULT 7.0,
    description TEXT
  );`,
  `CREATE TABLE IF NOT EXISTS register_closures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    closed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    total_sales REAL NOT NULL DEFAULT 0,
    total_expenses REAL NOT NULL DEFAULT 0,
    net_cash REAL NOT NULL DEFAULT 0,
    actual_cash REAL NOT NULL DEFAULT 0,
    difference REAL NOT NULL DEFAULT 0,
    notes TEXT,
    linked_expense_id INTEGER,
    linked_transaction_id INTEGER,
    shift_name TEXT NOT NULL DEFAULT 'كامل اليوم',
    cashier_name TEXT NOT NULL DEFAULT 'admin',
    denominations TEXT NOT NULL DEFAULT '{}',
    card_total REAL NOT NULL DEFAULT 0,
    transfer_total REAL NOT NULL DEFAULT 0,
    check_total REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    position TEXT NOT NULL DEFAULT 'موظف',
    phone TEXT,
    monthly_salary_lyd REAL NOT NULL DEFAULT 0,
    hire_date TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    is_active INTEGER NOT NULL DEFAULT 1,
    linked_user_id INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS salary_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    amount_lyd REAL NOT NULL DEFAULT 0,
    basic_salary_lyd REAL NOT NULL DEFAULT 0,
    advances_deducted_lyd REAL NOT NULL DEFAULT 0,
    deductions_lyd REAL NOT NULL DEFAULT 0,
    bonuses_lyd REAL NOT NULL DEFAULT 0,
    net_paid_lyd REAL NOT NULL DEFAULT 0,
    vault_id INTEGER,
    payment_month TEXT NOT NULL,
    payment_date TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    notes TEXT,
    linked_expense_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS requisitions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE TABLE IF NOT EXISTS requisition_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    requisition_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 1,
    unit TEXT NOT NULL DEFAULT 'قطعة',
    notes TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    username TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER,
    description TEXT NOT NULL,
    metadata TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS offline_sync_queue (
    id INTEGER PRIMARY KEY,
    table_name TEXT NOT NULL,
    operation TEXT NOT NULL,
    record_id INTEGER NOT NULL,
    timestamp INTEGER DEFAULT (unixepoch())
  );`,

  // Upgrade alterations for pre-existing databases
  "ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;",
  "ALTER TABLE employees ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;",
  "ALTER TABLE employees ADD COLUMN created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP;",
  "ALTER TABLE salary_payments ADD COLUMN created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP;",
  "ALTER TABLE company_settings ADD COLUMN receipt_printer TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE company_settings ADD COLUMN barcode_printer TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE company_settings ADD COLUMN a4_printer TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE company_settings ADD COLUMN auto_cash_drawer INTEGER NOT NULL DEFAULT 1;",
  "ALTER TABLE company_settings ADD COLUMN auto_cut_paper INTEGER NOT NULL DEFAULT 1;",
  "ALTER TABLE company_settings ADD COLUMN print_copies INTEGER NOT NULL DEFAULT 1;",
  "ALTER TABLE company_settings ADD COLUMN scale_barcode_prefix TEXT NOT NULL DEFAULT '99';",
  "ALTER TABLE company_settings ADD COLUMN customer_display_enabled INTEGER NOT NULL DEFAULT 0;",
  "ALTER TABLE company_settings ADD COLUMN customer_display_message TEXT NOT NULL DEFAULT 'أهلاً بكم في متجرنا';",
  "ALTER TABLE company_settings ADD COLUMN usd_exchange_rate REAL NOT NULL DEFAULT 7.00;",
  "ALTER TABLE invoices ADD COLUMN type TEXT NOT NULL DEFAULT 'Standard';",
  "ALTER TABLE invoices ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 7.00;",
  "ALTER TABLE invoices ADD COLUMN total_usd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoices ADD COLUMN paid_usd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoice_items ADD COLUMN unit_price_usd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoice_items ADD COLUMN unit_cost_usd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE purchases ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 7.00;",
  "ALTER TABLE purchase_items ADD COLUMN unit_cost_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE purchase_items ADD COLUMN unit_cost_usd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE transactions ADD COLUMN amount_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE transactions ADD COLUMN amount_usd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE transactions ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 7.00;",
  "ALTER TABLE customer_payments ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 7.00;",
  "ALTER TABLE customer_payments ADD COLUMN amount_usd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE expenses ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 7.00;",
  "ALTER TABLE expenses ADD COLUMN amount_usd REAL NOT NULL DEFAULT 0;",
  "UPDATE customer_payments SET exchange_rate = 7.00 WHERE exchange_rate IS NULL OR exchange_rate <= 0;",
  "UPDATE customer_payments SET amount_usd = ROUND(amount_lyd / exchange_rate, 2) WHERE (amount_usd IS NULL OR amount_usd = 0) AND amount_lyd > 0;",
  "UPDATE expenses SET exchange_rate = 7.00 WHERE exchange_rate IS NULL OR exchange_rate <= 0;",
  "UPDATE expenses SET amount_usd = ROUND(amount_lyd / exchange_rate, 2) WHERE (amount_usd IS NULL OR amount_usd = 0) AND amount_lyd > 0;",
  "ALTER TABLE products ADD COLUMN min_sell_price_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE products ADD COLUMN min_sell_price_usd REAL NOT NULL DEFAULT 0;",
  "UPDATE invoices SET exchange_rate = 7.00 WHERE exchange_rate IS NULL OR exchange_rate <= 0;",
  "UPDATE invoices SET total_usd = ROUND(total_lyd / exchange_rate, 2) WHERE (total_usd IS NULL OR total_usd = 0) AND total_lyd > 0;",
  "UPDATE invoices SET paid_usd = ROUND(paid_lyd / exchange_rate, 2) WHERE (paid_usd IS NULL OR paid_usd = 0) AND paid_lyd > 0;",
  "UPDATE invoice_items SET unit_price_usd = ROUND(unit_price_lyd / (SELECT COALESCE(NULLIF(invoices.exchange_rate, 0), 7.0) FROM invoices WHERE invoices.id = invoice_items.invoice_id), 2) WHERE (unit_price_usd IS NULL OR unit_price_usd = 0) AND unit_price_lyd > 0;",
  `CREATE TABLE IF NOT EXISTS stocktaking_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_number TEXT NOT NULL,
    title TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'periodic',
    category TEXT NOT NULL DEFAULT 'all',
    status TEXT NOT NULL DEFAULT 'in_progress',
    notes TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT 'admin',
    applied_by TEXT,
    total_items_count INTEGER NOT NULL DEFAULT 0,
    counted_items_count INTEGER NOT NULL DEFAULT 0,
    matched_items_count INTEGER NOT NULL DEFAULT 0,
    surplus_items_count INTEGER NOT NULL DEFAULT 0,
    shortage_items_count INTEGER NOT NULL DEFAULT 0,
    total_shortage_lyd REAL NOT NULL DEFAULT 0,
    total_surplus_lyd REAL NOT NULL DEFAULT 0,
    net_variance_lyd REAL NOT NULL DEFAULT 0,
    total_shortage_usd REAL NOT NULL DEFAULT 0,
    total_surplus_usd REAL NOT NULL DEFAULT 0,
    net_variance_usd REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  );`,
  `CREATE TABLE IF NOT EXISTS stocktaking_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    barcode TEXT,
    category TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT 'قطعة',
    cost_lyd REAL NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    sell_price_lyd REAL NOT NULL DEFAULT 0,
    sell_price_usd REAL NOT NULL DEFAULT 0,
    system_stock REAL NOT NULL DEFAULT 0,
    counted_stock REAL,
    difference REAL NOT NULL DEFAULT 0,
    variance_cost_lyd REAL NOT NULL DEFAULT 0,
    variance_cost_usd REAL NOT NULL DEFAULT 0,
    is_counted INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,

  // Sale price snapshot: every sold line keeps its own USD price, rate and LYD price
  "ALTER TABLE invoice_items ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoice_items ADD COLUMN list_price_lyd REAL NOT NULL DEFAULT 0;",
  "UPDATE invoice_items SET exchange_rate = (SELECT COALESCE(NULLIF(invoices.exchange_rate, 0), 7.0) FROM invoices WHERE invoices.id = invoice_items.invoice_id) WHERE exchange_rate = 0;",
  "UPDATE invoice_items SET list_price_lyd = unit_price_lyd WHERE list_price_lyd = 0;",

  // Who sold it, discounts, quotes converted to sales, cumulative returns
  "ALTER TABLE invoices ADD COLUMN created_by_user_id INTEGER;",
  "ALTER TABLE invoices ADD COLUMN created_by TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE invoices ADD COLUMN discount_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoices ADD COLUMN quoted_at TEXT;",
  "ALTER TABLE invoices ADD COLUMN returned_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoices ADD COLUMN returned_usd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoices ADD COLUMN refunded_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoices ADD COLUMN refunded_usd REAL NOT NULL DEFAULT 0;",

  // Credit limits, discount limits, owner phone, backups
  "ALTER TABLE customers ADD COLUMN credit_limit_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE users ADD COLUMN max_discount_pct REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE company_settings ADD COLUMN owner_phone TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE company_settings ADD COLUMN backup_dir TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE company_settings ADD COLUMN backup_keep_days INTEGER NOT NULL DEFAULT 30;",

  `CREATE TABLE IF NOT EXISTS invoice_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    invoice_id INTEGER NOT NULL,
    customer_id INTEGER NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'CASH',
    exchange_rate REAL NOT NULL DEFAULT 7.0,
    value_lyd REAL NOT NULL DEFAULT 0,
    value_usd REAL NOT NULL DEFAULT 0,
    cost_lyd REAL NOT NULL DEFAULT 0,
    cost_usd REAL NOT NULL DEFAULT 0,
    refund_lyd REAL NOT NULL DEFAULT 0,
    refund_usd REAL NOT NULL DEFAULT 0,
    created_by_user_id INTEGER,
    created_by TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE TABLE IF NOT EXISTS invoice_return_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    return_id INTEGER NOT NULL,
    invoice_item_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    unit_price_lyd REAL NOT NULL DEFAULT 0,
    unit_price_usd REAL NOT NULL DEFAULT 0,
    unit_cost_lyd REAL NOT NULL DEFAULT 0,
    unit_cost_usd REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS product_price_tiers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    min_qty REAL NOT NULL,
    price_usd REAL NOT NULL DEFAULT 0,
    price_lyd REAL NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS parked_sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_by_user_id INTEGER,
    created_by TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    customer_id INTEGER,
    cart_json TEXT NOT NULL DEFAULT '[]'
  );`,
  `CREATE TABLE IF NOT EXISTS exchange_rate_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    rate REAL NOT NULL,
    changed_by TEXT NOT NULL DEFAULT ''
  );`,
  "CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON invoices(created_at);",
  "CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_items_product ON invoice_items(product_id);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_returns_created_at ON invoice_returns(created_at);",
  "CREATE INDEX IF NOT EXISTS idx_price_tiers_product ON product_price_tiers(product_id);",

  // Stock movement history: one row per change to a product's stock
  `CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    product_id INTEGER NOT NULL,
    change REAL NOT NULL DEFAULT 0,
    stock_after REAL NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    ref_type TEXT,
    ref_id INTEGER,
    created_by TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT ''
  );`,
  "CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id, id);",

  // Returns to supplier
  "ALTER TABLE purchase_items ADD COLUMN returned_quantity REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE purchases ADD COLUMN returned_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE purchases ADD COLUMN returned_usd REAL NOT NULL DEFAULT 0;",
  `CREATE TABLE IF NOT EXISTS purchase_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    purchase_id INTEGER NOT NULL,
    supplier_id INTEGER NOT NULL,
    exchange_rate REAL NOT NULL DEFAULT 7.0,
    value_lyd REAL NOT NULL DEFAULT 0,
    value_usd REAL NOT NULL DEFAULT 0,
    credit_lyd REAL NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE TABLE IF NOT EXISTS purchase_return_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    return_id INTEGER NOT NULL,
    purchase_item_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    unit_cost_lyd REAL NOT NULL DEFAULT 0,
    unit_cost_usd REAL NOT NULL DEFAULT 0
  );`,

  // Supplier credit: money paid to a supplier beyond what is owed
  "ALTER TABLE suppliers ADD COLUMN credit_lyd REAL NOT NULL DEFAULT 0;",

  // Multi-Vaults and Bank Accounts
  `CREATE TABLE IF NOT EXISTS vaults (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'MAIN_VAULT',
    currency TEXT NOT NULL DEFAULT 'LYD',
    balance REAL NOT NULL DEFAULT 0,
    is_default INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS vault_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_number TEXT NOT NULL,
    from_vault_id INTEGER NOT NULL,
    to_vault_id INTEGER NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'LYD',
    exchange_rate REAL NOT NULL DEFAULT 7.0,
    notes TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,

  // Shift and Cash Denominations on Register Closures
  "ALTER TABLE register_closures ADD COLUMN shift_name TEXT NOT NULL DEFAULT 'كامل اليوم';",
  "ALTER TABLE register_closures ADD COLUMN cashier_name TEXT NOT NULL DEFAULT 'admin';",
  "ALTER TABLE register_closures ADD COLUMN denominations TEXT NOT NULL DEFAULT '{}';",
  "ALTER TABLE register_closures ADD COLUMN card_total REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE register_closures ADD COLUMN transfer_total REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE register_closures ADD COLUMN check_total REAL NOT NULL DEFAULT 0;",

  // Budgets & Cash Flow Planning
  `CREATE TABLE IF NOT EXISTS budgets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    month TEXT NOT NULL,
    category TEXT NOT NULL,
    budget_lyd REAL NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE INDEX IF NOT EXISTS idx_budgets_month ON budgets(month);",

  // Tax and Due Date tracking
  "ALTER TABLE invoices ADD COLUMN tax_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE invoices ADD COLUMN due_date TEXT;",
  "ALTER TABLE company_settings ADD COLUMN tax_rate REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE purchases ADD COLUMN tax_lyd REAL NOT NULL DEFAULT 0;",

  // Open package / break bulk: link unpacked pieces to parent package
  "ALTER TABLE products ADD COLUMN parent_product_id INTEGER;",
  "ALTER TABLE products ADD COLUMN package_size REAL;",
  "CREATE INDEX IF NOT EXISTS idx_products_parent ON products(parent_product_id);",

  // Salary advances, deductions, bonuses and detailed payroll breakdown
  `CREATE TABLE IF NOT EXISTS salary_advances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    type TEXT NOT NULL DEFAULT 'advance',
    amount_lyd REAL NOT NULL DEFAULT 0,
    date TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    payroll_month TEXT NOT NULL,
    vault_id INTEGER,
    status TEXT NOT NULL DEFAULT 'pending',
    settled_in_payment_id INTEGER,
    notes TEXT DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE INDEX IF NOT EXISTS idx_advances_employee ON salary_advances(employee_id);",
  "CREATE INDEX IF NOT EXISTS idx_advances_month ON salary_advances(payroll_month);",
  "ALTER TABLE salary_payments ADD COLUMN basic_salary_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE salary_payments ADD COLUMN advances_deducted_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE salary_payments ADD COLUMN deductions_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE salary_payments ADD COLUMN bonuses_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE salary_payments ADD COLUMN net_paid_lyd REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE salary_payments ADD COLUMN vault_id INTEGER;",

  // Logo customization for invoices and receipts (width and alignment)
  "ALTER TABLE company_settings ADD COLUMN logo_width INTEGER NOT NULL DEFAULT 100;",
  "ALTER TABLE company_settings ADD COLUMN logo_position TEXT NOT NULL DEFAULT 'center';",

  // Performance indexes for payments, purchases, payroll & audit queries
  "CREATE INDEX IF NOT EXISTS idx_customer_payments_customer ON customer_payments(customer_id, created_at);",
  "CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON supplier_payments(supplier_id, created_at);",
  "CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id, created_at);",
  "CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(purchase_id);",
  "CREATE INDEX IF NOT EXISTS idx_salary_payments_employee ON salary_payments(employee_id, payment_month);",
  "CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);",

  // POS Shift Sessions & Cash Drawer Control
  `CREATE TABLE IF NOT EXISTS pos_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_number TEXT NOT NULL UNIQUE,
    cashier_user_id INTEGER NOT NULL REFERENCES users(id),
    cashier_name TEXT NOT NULL,
    vault_id INTEGER NOT NULL REFERENCES vaults(id),
    status TEXT NOT NULL DEFAULT 'opened',
    opening_float_lyd REAL NOT NULL DEFAULT 0,
    opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    closed_at TEXT,
    cash_sales_lyd REAL NOT NULL DEFAULT 0,
    cash_refunds_lyd REAL NOT NULL DEFAULT 0,
    cash_in_lyd REAL NOT NULL DEFAULT 0,
    cash_out_lyd REAL NOT NULL DEFAULT 0,
    expected_cash_lyd REAL NOT NULL DEFAULT 0,
    counted_cash_lyd REAL NOT NULL DEFAULT 0,
    difference_lyd REAL NOT NULL DEFAULT 0,
    denominations_json TEXT NOT NULL DEFAULT '{}',
    closing_notes TEXT NOT NULL DEFAULT ''
  );`,
  `CREATE TABLE IF NOT EXISTS pos_cash_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL REFERENCES pos_sessions(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    amount_lyd REAL NOT NULL,
    reason TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS invoice_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    payment_method TEXT NOT NULL,
    amount_lyd REAL NOT NULL,
    vault_id INTEGER REFERENCES vaults(id),
    reference_number TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "ALTER TABLE invoices ADD COLUMN session_id INTEGER REFERENCES pos_sessions(id);",
  "ALTER TABLE invoices ADD COLUMN vault_id INTEGER REFERENCES vaults(id);",
  "CREATE INDEX IF NOT EXISTS idx_invoices_session ON invoices(session_id);",
  "CREATE INDEX IF NOT EXISTS idx_pos_sessions_status ON pos_sessions(status);",
  "CREATE INDEX IF NOT EXISTS idx_pos_cash_moves_session ON pos_cash_moves(session_id);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments(invoice_id);",

  // Multi-Level Packaging with dedicated barcodes
  `CREATE TABLE IF NOT EXISTS product_packagings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    package_name TEXT NOT NULL,
    barcode TEXT NOT NULL UNIQUE,
    contained_units REAL NOT NULL DEFAULT 1,
    sale_price_lyd REAL NOT NULL,
    sale_price_usd REAL NOT NULL DEFAULT 0,
    is_default_sale INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE INDEX IF NOT EXISTS idx_product_packagings_product ON product_packagings(product_id);",
  "CREATE INDEX IF NOT EXISTS idx_product_packagings_barcode ON product_packagings(barcode);",
  "ALTER TABLE invoice_items ADD COLUMN packaging_id INTEGER;",
  "ALTER TABLE invoice_items ADD COLUMN contained_units REAL DEFAULT 1;",
  "ALTER TABLE transactions ADD COLUMN source_kind TEXT;",
  "ALTER TABLE invoice_items ADD COLUMN piece_cost_lyd REAL;",
  "ALTER TABLE invoice_items ADD COLUMN piece_cost_usd REAL;",
  "ALTER TABLE invoice_returns ADD COLUMN session_id INTEGER REFERENCES pos_sessions(id);",
  "CREATE INDEX IF NOT EXISTS idx_return_session ON invoice_returns(session_id);",
  "CREATE INDEX IF NOT EXISTS idx_return_line ON invoice_return_items(invoice_item_id);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_customer_order ON invoices(customer_id, created_at, id);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_history ON invoices(created_at DESC, id DESC);",
  `CREATE TABLE IF NOT EXISTS write_receipts (
    operation_key TEXT PRIMARY KEY NOT NULL,
    request_hash TEXT NOT NULL,
    response_json TEXT NOT NULL,
    status INTEGER NOT NULL
  );`,

  // Formal Scrap & Damage Register
  `CREATE TABLE IF NOT EXISTS stock_scraps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scrap_number TEXT NOT NULL UNIQUE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity REAL NOT NULL,
    unit_cost_lyd REAL NOT NULL,
    total_loss_lyd REAL NOT NULL,
    reason TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    approved_by TEXT NOT NULL DEFAULT '',
    expense_id INTEGER REFERENCES expenses(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE INDEX IF NOT EXISTS idx_stock_scraps_product ON stock_scraps(product_id);",
  "CREATE INDEX IF NOT EXISTS idx_stock_scraps_created ON stock_scraps(created_at);",

  // Landed Costs Allocation (shipping, customs, freight)
  `CREATE TABLE IF NOT EXISTS purchase_landed_costs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
    cost_type TEXT NOT NULL,
    amount_lyd REAL NOT NULL,
    allocation_method TEXT NOT NULL DEFAULT 'by_value',
    vault_id INTEGER REFERENCES vaults(id),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS purchase_landed_cost_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    landed_cost_id INTEGER NOT NULL REFERENCES purchase_landed_costs(id) ON DELETE CASCADE,
    purchase_item_id INTEGER NOT NULL REFERENCES purchase_items(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    allocated_lyd REAL NOT NULL,
    previous_unit_cost_lyd REAL NOT NULL,
    adjusted_unit_cost_lyd REAL NOT NULL
  );`,
  "CREATE INDEX IF NOT EXISTS idx_landed_costs_purchase ON purchase_landed_costs(purchase_id);",
  "CREATE INDEX IF NOT EXISTS idx_landed_cost_lines_cost ON purchase_landed_cost_lines(landed_cost_id);",

  // Automated Replenishment & 1-click PO conversion
  "ALTER TABLE products ADD COLUMN preferred_supplier_id INTEGER REFERENCES suppliers(id);",
  "ALTER TABLE products ADD COLUMN max_stock REAL DEFAULT 100;",
  "ALTER TABLE products ADD COLUMN reorder_multiple REAL DEFAULT 1;",
  "ALTER TABLE requisitions ADD COLUMN status TEXT NOT NULL DEFAULT 'pending';",
  "ALTER TABLE requisitions ADD COLUMN supplier_id INTEGER REFERENCES suppliers(id);",
  "ALTER TABLE requisitions ADD COLUMN purchase_id INTEGER REFERENCES purchases(id);",
  "ALTER TABLE requisition_items ADD COLUMN product_id INTEGER REFERENCES products(id);",
  "ALTER TABLE requisition_items ADD COLUMN supplier_id INTEGER REFERENCES suppliers(id);",
  "ALTER TABLE requisition_items ADD COLUMN estimated_cost_lyd REAL NOT NULL DEFAULT 0;",

  // Structured Payroll & Allowance/Deduction Rules
  `CREATE TABLE IF NOT EXISTS salary_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_code TEXT NOT NULL,
    name TEXT NOT NULL,
    default_amount_lyd REAL NOT NULL DEFAULT 0,
    is_percentage INTEGER NOT NULL DEFAULT 0,
    percentage_rate REAL NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  `CREATE TABLE IF NOT EXISTS payslip_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    payment_id INTEGER NOT NULL REFERENCES salary_payments(id) ON DELETE CASCADE,
    rule_name TEXT NOT NULL,
    category_code TEXT NOT NULL,
    amount_lyd REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE INDEX IF NOT EXISTS idx_payslip_lines_payment ON payslip_lines(payment_id);",

  // Persistent FIFO Allocation Ledgers for Debt & Running Partner Statements
  `CREATE TABLE IF NOT EXISTS invoice_payment_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    payment_id INTEGER,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    amount_lyd REAL NOT NULL DEFAULT 0,
    amount_usd REAL NOT NULL DEFAULT 0,
    allocated_by TEXT NOT NULL DEFAULT 'fifo'
  );`,
  "CREATE INDEX IF NOT EXISTS idx_invoice_alloc_invoice ON invoice_payment_allocations(invoice_id);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_alloc_payment ON invoice_payment_allocations(payment_id);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_alloc_customer ON invoice_payment_allocations(customer_id);",

  `CREATE TABLE IF NOT EXISTS purchase_payment_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    payment_id INTEGER,
    purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
    supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
    amount_lyd REAL NOT NULL DEFAULT 0,
    amount_usd REAL NOT NULL DEFAULT 0,
    allocated_by TEXT NOT NULL DEFAULT 'fifo'
  );`,
  "CREATE INDEX IF NOT EXISTS idx_purchase_alloc_purchase ON purchase_payment_allocations(purchase_id);",
  "CREATE INDEX IF NOT EXISTS idx_purchase_alloc_payment ON purchase_payment_allocations(payment_id);",
  "CREATE INDEX IF NOT EXISTS idx_purchase_alloc_supplier ON purchase_payment_allocations(supplier_id);",

  // Unified Vault Cash Binding column extensions
  "ALTER TABLE expenses ADD COLUMN vault_id INTEGER;",
  "ALTER TABLE customer_payments ADD COLUMN vault_id INTEGER;",
  "ALTER TABLE supplier_payments ADD COLUMN vault_id INTEGER;",
  "ALTER TABLE purchases ADD COLUMN vault_id INTEGER;",
  "ALTER TABLE invoice_returns ADD COLUMN vault_id INTEGER;",

  // Multi-Warehouse & Internal Stock Transfers Schema Foundation (P2)
  `CREATE TABLE IF NOT EXISTS warehouses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    address TEXT,
    phone TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_warehouses_code ON warehouses(code);",

  `CREATE TABLE IF NOT EXISTS warehouse_stock (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    stock REAL NOT NULL DEFAULT 0,
    min_stock REAL NOT NULL DEFAULT 5,
    max_stock REAL DEFAULT 100,
    location_rack TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_wh_stock_unique ON warehouse_stock(warehouse_id, product_id);",
  "CREATE INDEX IF NOT EXISTS idx_wh_stock_prod ON warehouse_stock(product_id);",

  `CREATE TABLE IF NOT EXISTS stock_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_number TEXT NOT NULL UNIQUE,
    from_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
    to_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
    status TEXT NOT NULL DEFAULT 'draft',
    notes TEXT NOT NULL DEFAULT '',
    dispatched_by TEXT,
    dispatched_at TEXT,
    received_by TEXT,
    received_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_transfers_num ON stock_transfers(transfer_number);",
  "CREATE INDEX IF NOT EXISTS idx_stock_transfers_from ON stock_transfers(from_warehouse_id);",
  "CREATE INDEX IF NOT EXISTS idx_stock_transfers_to ON stock_transfers(to_warehouse_id);",
  "CREATE INDEX IF NOT EXISTS idx_stock_transfers_status ON stock_transfers(status);",

  `CREATE TABLE IF NOT EXISTS stock_transfer_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_id INTEGER NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity REAL NOT NULL DEFAULT 1,
    unit_cost_lyd REAL NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT ''
  );`,
  "CREATE INDEX IF NOT EXISTS idx_transfer_items_trans ON stock_transfer_items(transfer_id);",
  "CREATE INDEX IF NOT EXISTS idx_transfer_items_prod ON stock_transfer_items(product_id);",

  // Seed default main warehouse if none exists
  `INSERT OR IGNORE INTO warehouses (id, name, code, is_default, is_active)
   VALUES (1, 'المستودع الرئيسي', 'WH-MAIN', 1, 1);`,

  // Daily Financial Summaries Rollup Table (P2)
  `CREATE TABLE IF NOT EXISTS daily_finance_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL UNIQUE,
    total_sales_lyd REAL NOT NULL DEFAULT 0,
    total_sales_usd REAL NOT NULL DEFAULT 0,
    cash_sales_lyd REAL NOT NULL DEFAULT 0,
    card_sales_lyd REAL NOT NULL DEFAULT 0,
    transfer_sales_lyd REAL NOT NULL DEFAULT 0,
    check_sales_lyd REAL NOT NULL DEFAULT 0,
    returns_lyd REAL NOT NULL DEFAULT 0,
    cash_refunds_lyd REAL NOT NULL DEFAULT 0,
    customer_payments_lyd REAL NOT NULL DEFAULT 0,
    expenses_lyd REAL NOT NULL DEFAULT 0,
    purchases_paid_lyd REAL NOT NULL DEFAULT 0,
    supplier_payments_lyd REAL NOT NULL DEFAULT 0,
    net_cash_flow_lyd REAL NOT NULL DEFAULT 0,
    cogs_lyd REAL NOT NULL DEFAULT 0,
    gross_profit_lyd REAL NOT NULL DEFAULT 0,
    net_profit_lyd REAL NOT NULL DEFAULT 0,
    invoice_count INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_finance_date ON daily_finance_summaries(date);",

  // High-Performance Composite & Foreign Key Indexes (Audit P1 Optimizations)
  "CREATE INDEX IF NOT EXISTS idx_pos_sessions_cashier_status ON pos_sessions(cashier_user_id, status);",
  "CREATE INDEX IF NOT EXISTS idx_invoice_payments_vault ON invoice_payments(vault_id, created_at);",
  "CREATE INDEX IF NOT EXISTS idx_transactions_created_type ON transactions(created_at, type, currency);",
  "CREATE INDEX IF NOT EXISTS idx_transactions_type_currency ON transactions(type, currency, amount_lyd);",
  "CREATE INDEX IF NOT EXISTS idx_expenses_created_category ON expenses(created_at, category);",
  "CREATE INDEX IF NOT EXISTS idx_invoices_cust_type_created ON invoices(customer_id, type, created_at);",
  "CREATE INDEX IF NOT EXISTS idx_purchases_created ON purchases(created_at);",
  "CREATE INDEX IF NOT EXISTS idx_requisition_items_req ON requisition_items(requisition_id);",
  "CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at DESC);",
  "CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);",
  "CREATE INDEX IF NOT EXISTS idx_products_supplier ON products(preferred_supplier_id);",
  "CREATE INDEX IF NOT EXISTS idx_purchase_items_product ON purchase_items(product_id);",

  // Mobile Android POS + Live Companion tables & settings columns
  "ALTER TABLE company_settings ADD COLUMN mobile_lan_enabled INTEGER NOT NULL DEFAULT 0;",
  "ALTER TABLE company_settings ADD COLUMN mobile_lan_port INTEGER NOT NULL DEFAULT 38492;",
  "ALTER TABLE company_settings ADD COLUMN mobile_remote_url TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE company_settings ADD COLUMN mobile_tunnel_enabled INTEGER NOT NULL DEFAULT 0;",
  "ALTER TABLE company_settings ADD COLUMN mobile_tunnel_token TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE company_settings ADD COLUMN mobile_signpost_url TEXT NOT NULL DEFAULT '';",
  "ALTER TABLE company_settings ADD COLUMN barcode_direct_cpcl INTEGER NOT NULL DEFAULT 0;",
  // The whole-invoice discount of a held sale (0 = none)
  "ALTER TABLE parked_sales ADD COLUMN discount_mode TEXT NOT NULL DEFAULT 'lyd';",
  "ALTER TABLE parked_sales ADD COLUMN discount_value REAL NOT NULL DEFAULT 0;",
  // The shop's own units of measure (filled by unitStatements)
  `CREATE TABLE IF NOT EXISTS units (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    allows_fractions INTEGER NOT NULL DEFAULT 0
  );`,
  `CREATE TABLE IF NOT EXISTS mobile_devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'salesman',
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_id TEXT NOT NULL UNIQUE,
    permissions_json TEXT NOT NULL DEFAULT '[]',
    last_seen_at TEXT,
    last_ip TEXT NOT NULL DEFAULT '',
    revoked_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`,
  "CREATE INDEX IF NOT EXISTS idx_mobile_devices_token ON mobile_devices(token_id);",
  `CREATE TABLE IF NOT EXISTS mobile_print_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    requested_by TEXT NOT NULL DEFAULT '',
    device_name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    error_message TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  );`,
  "CREATE INDEX IF NOT EXISTS idx_mobile_print_jobs_status ON mobile_print_jobs(status, id);",

  // Multi-Warehouse Stock Attribution & Shop #1 Backfill
  "ALTER TABLE invoices ADD COLUMN warehouse_id INTEGER NOT NULL DEFAULT 1;",
  "ALTER TABLE purchases ADD COLUMN warehouse_id INTEGER NOT NULL DEFAULT 1;",
  "ALTER TABLE stock_scraps ADD COLUMN warehouse_id INTEGER NOT NULL DEFAULT 1;",
  "ALTER TABLE stock_movements ADD COLUMN warehouse_id INTEGER NOT NULL DEFAULT 1;",
  "ALTER TABLE stocktaking_sessions ADD COLUMN warehouse_id INTEGER NOT NULL DEFAULT 1;",
  "CREATE INDEX IF NOT EXISTS idx_invoices_warehouse ON invoices(warehouse_id);",
  "CREATE INDEX IF NOT EXISTS idx_purchases_warehouse ON purchases(warehouse_id);",
  "CREATE INDEX IF NOT EXISTS idx_stock_scraps_warehouse ON stock_scraps(warehouse_id);",
  "CREATE INDEX IF NOT EXISTS idx_stock_movements_warehouse ON stock_movements(warehouse_id, product_id, id);",
  "CREATE INDEX IF NOT EXISTS idx_stocktaking_sessions_warehouse ON stocktaking_sessions(warehouse_id);",
  `INSERT OR IGNORE INTO warehouse_stock (warehouse_id, product_id, stock, min_stock, max_stock)
   SELECT 1, p.id, p.stock, p.min_stock, COALESCE(p.max_stock, 100)
   FROM products p
   WHERE NOT EXISTS (SELECT 1 FROM warehouse_stock ws WHERE ws.product_id = p.id);`,

  // Cash movements know their vault, a shift knows the cash other documents moved, and every payment its dollar
  "ALTER TABLE transactions ADD COLUMN vault_id INTEGER;",
  "ALTER TABLE pos_cash_moves ADD COLUMN source_kind TEXT;",
  "ALTER TABLE supplier_payments ADD COLUMN exchange_rate REAL NOT NULL DEFAULT 0;",
  "ALTER TABLE salary_advances ADD COLUMN linked_expense_id INTEGER;",
  // A phone is signed in with somebody's password; the mark ties it to that password (see passwordMark)
  "ALTER TABLE mobile_devices ADD COLUMN password_mark TEXT NOT NULL DEFAULT '';",
];

/**
 * Returns recorded before the returns ledger existed only changed the invoice.
 * Give each of them a ledger entry dated on the invoice's own day so historical
 * daily reports keep showing the same net figures as before.
 */
async function backfillLegacyReturns() {
  const legacy = await sqliteClient.execute(`
    SELECT i.id, i.created_at, i.customer_id, i.payment_method, i.paid_lyd,
           COALESCE(NULLIF(i.exchange_rate, 0), 7.0) AS rate,
           SUM(ii.returned_quantity * ii.unit_price_lyd) AS value_lyd,
           SUM(ii.returned_quantity * ii.unit_cost_lyd) AS cost_lyd
    FROM invoices i
    JOIN invoice_items ii ON ii.invoice_id = i.id
    WHERE i.returned_lyd = 0
      AND NOT EXISTS (SELECT 1 FROM invoice_returns r WHERE r.invoice_id = i.id)
    GROUP BY i.id
    HAVING SUM(ii.returned_quantity) > 0
  `);
  for (const r of legacy.rows as any[]) {
    const rate = Number(r.rate) || 7;
    const value = Number(r.value_lyd) || 0;
    const cost = Number(r.cost_lyd) || 0;
    // The old code took returns off the amount paid while anything was left to take
    const refund = Number(r.paid_lyd) > 0 ? value : 0;
    await sqliteClient.batch(
      [
        {
          sql: `INSERT INTO invoice_returns (created_at, invoice_id, customer_id, payment_method, exchange_rate,
                  value_lyd, value_usd, cost_lyd, cost_usd, refund_lyd, refund_usd, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'legacy')`,
          args: [r.created_at, r.id, r.customer_id, r.payment_method ?? "CASH", rate, value, value / rate, cost, cost / rate, refund, refund / rate],
        },
        {
          sql: "UPDATE invoices SET returned_lyd = ?, returned_usd = ?, refunded_lyd = ?, refunded_usd = ? WHERE id = ?",
          args: [value, value / rate, refund, refund / rate, r.id],
        },
      ],
      "write",
    );
  }
}

// Pre-1.1.6 orders stored a piece cost next to a carton quantity. Normalize exactly once,
// using only values frozen at sale time. Updating returns and their totals before marking
// the source lines, in one batch, also makes an interrupted upgrade safe to repeat.
/**
 * Fills an empty units list, and adds units that products use but the list lacks (an older database or
 * backup). A unit the shop deleted stays deleted, because no product uses it.
 */
export function unitStatements(): string[] {
  const fractional = "('متر', 'كيلو جرام')";
  return [
    `INSERT INTO units (name, allows_fractions)
     SELECT column1, column1 IN ${fractional}
     FROM (VALUES ('قطعة'), ('حبة'), ('متر'), ('كيلو جرام'), ('لتر'), ('علبة'), ('كرتون'), ('كيس'))
     WHERE NOT EXISTS (SELECT 1 FROM units)`,
    `INSERT OR IGNORE INTO units (name, allows_fractions)
     SELECT DISTINCT TRIM(unit), TRIM(unit) IN ${fractional} FROM products WHERE TRIM(unit) <> ''`,
  ];
}

export function packageCostStatements(): string[] {
  const pending = "contained_units > 1 AND piece_cost_lyd IS NULL";
  return [
    // Classify only old system-generated audit entries. User-entered cash uses IN/OUT.
    `UPDATE transactions SET source_kind='document'
      WHERE source_kind IS NULL AND type IN ('CASH_IN','CASH_OUT') AND
      (description LIKE 'مصروف: %' OR description LIKE 'استرداد مصروف ملغي: %'
       OR description LIKE 'إلغاء واسترداد مبيعات فاتورة محذوفة #%'
       OR description LIKE 'تحصيل ديون من العميل: %' OR description LIKE 'إلغاء دفعة عميل مستلمة رقم #%')`,
    `UPDATE invoice_return_items AS ri
        SET unit_cost_lyd = ri.unit_cost_lyd * ii.contained_units,
            unit_cost_usd = ri.unit_cost_usd * ii.contained_units
       FROM invoice_items AS ii
      WHERE ri.invoice_item_id = ii.id AND ${pending}`,
    `UPDATE invoice_returns AS r
        SET (cost_lyd,cost_usd) = (
          SELECT SUM(quantity * unit_cost_lyd), SUM(quantity * unit_cost_usd)
          FROM invoice_return_items WHERE return_id = r.id
        )
      WHERE id IN (SELECT ri.return_id FROM invoice_return_items ri
        JOIN invoice_items ii ON ii.id = ri.invoice_item_id WHERE ${pending})`,
    `UPDATE invoice_items SET piece_cost_lyd = unit_cost_lyd, piece_cost_usd = unit_cost_usd,
        unit_cost_lyd = unit_cost_lyd * contained_units, unit_cost_usd = unit_cost_usd * contained_units
      WHERE ${pending}`,
  ];
}

/** The dollar that was valid at the moment in `col`. Before the first recorded change it was the starting 7.00. */
export const rateAtSql = (col: string) =>
  `COALESCE((SELECT h.rate FROM exchange_rate_history h WHERE h.rate > 0 AND datetime(h.created_at) <= datetime(${col}) ORDER BY datetime(h.created_at) DESC, h.id DESC LIMIT 1), 7.0)`;

/**
 * Brings money rows written by versions before 1.2.4 up to date, at start-up and after an older backup is
 * restored. Dinar amounts of sales and debts are never changed. Each statement only touches rows that still
 * need it, so running them again does nothing.
 */
export function moneyRepairStatements(): string[] {
  const rate = "COALESCE((SELECT NULLIF(usd_exchange_rate, 0) FROM company_settings WHERE id = 1), 7.0)";
  // A price typed in dinars was kept as a dollar price in whole cents (6.50 LYD as $0.93), which came back as 6.51
  // at the next dollar change. Where the two do not match because of that half cent, the dinar price is right.
  const exactDollars = (table: string, lyd: string, usd: string) =>
    `UPDATE ${table} SET ${usd} = ROUND(${lyd} / ${rate}, 6)
      WHERE ${usd} > 0 AND ${lyd} > 0 AND ABS(${lyd} - ROUND(${usd} * ${rate} + 1e-9, 2)) > 0.004 AND ABS(${usd} - ${lyd} / ${rate}) <= 0.00501`;
  const advance = "a.type = 'advance' AND a.vault_id IS NOT NULL AND a.amount_lyd > 0 AND a.linked_expense_id IS NULL";
  return [
    // A carton price follows the dollar from today's dinar price on
    `UPDATE product_packagings
        SET sale_price_usd = sale_price_lyd / ${rate}
      WHERE sale_price_usd <= 0 AND sale_price_lyd > 0`,
    // So does a quantity price typed in dinars, when its item has a dollar price
    `UPDATE product_price_tiers SET price_usd = price_lyd / ${rate}
      WHERE price_usd <= 0 AND price_lyd > 0 AND product_id IN (SELECT id FROM products WHERE sell_price_usd > 0)`,
    exactDollars("products", "sell_price_lyd", "sell_price_usd"),
    exactDollars("products", "cost_lyd", "cost_usd"),
    exactDollars("products", "min_sell_price_lyd", "min_sell_price_usd"),
    exactDollars("product_price_tiers", "price_lyd", "price_usd"),
    // Payments to importers were stored without their dollar, scrapped goods with "1 dinar = 1 dollar"
    `UPDATE supplier_payments SET exchange_rate = ${rateAtSql("supplier_payments.created_at")} WHERE exchange_rate <= 0`,
    `UPDATE supplier_payments SET amount_usd = ROUND(amount_lyd / exchange_rate, 2) WHERE amount_usd <= 0 AND amount_lyd > 0`,
    `UPDATE transactions SET exchange_rate = ${rateAtSql("transactions.created_at")},
        amount_usd = ROUND(amount_lyd / ${rateAtSql("transactions.created_at")}, 2)
      WHERE amount_usd <= 0 AND amount_lyd > 0 AND COALESCE(currency, 'LYD') = 'LYD'`,
    `UPDATE expenses SET exchange_rate = ${rateAtSql("expenses.created_at")},
        amount_usd = ROUND(amount_lyd / ${rateAtSql("expenses.created_at")}, 2)
      WHERE category = 'خسائر وتوالف' AND exchange_rate = 1 AND amount_lyd > 0`,
    // Purchases are totalled in whole piastres, so a paid purchase leaves no debt of a part of one
    `UPDATE purchases SET total_lyd = ROUND(total_lyd, 2), paid_lyd = ROUND(paid_lyd, 2)
      WHERE ABS(total_lyd - ROUND(total_lyd, 2)) > 1e-7 OR ABS(paid_lyd - ROUND(paid_lyd, 2)) > 1e-7`,
    // The cash of a salary advance is a salary expense of the day it was handed over
    `INSERT INTO expenses (created_at, description, amount_lyd, amount_usd, exchange_rate, category, vault_id)
      SELECT a.created_at, 'سلفة نقدية للموظف: ' || COALESCE(e.name, '') || ' (سلفة #' || a.id || ')', a.amount_lyd,
             ROUND(a.amount_lyd / ${rateAtSql("a.created_at")}, 2), ${rateAtSql("a.created_at")}, 'رواتب', a.vault_id
        FROM salary_advances a LEFT JOIN employees e ON e.id = a.employee_id WHERE ${advance}`,
    `UPDATE salary_advances AS a SET linked_expense_id =
        (SELECT MAX(x.id) FROM expenses x WHERE x.category = 'رواتب' AND x.description LIKE '% (سلفة #' || a.id || ')')
      WHERE ${advance}`,
    `UPDATE transactions SET source_kind = 'document'
      WHERE source_kind IS NULL AND type IN ('CASH_IN', 'CASH_OUT')
        AND (description LIKE 'سلفة نقدية للموظف: %' OR description LIKE 'استرجاع سلفة ملغاة للموظف رقم: %')`,
  ];
}

export async function normalizePackageCosts(): Promise<void> {
  await sqliteClient.batch([...packageCostStatements(), ...moneyRepairStatements()], "write");
}

/** Bring the database schema up to date. Call once at startup before serving requests. */
export async function migrateDatabase(): Promise<void> {
  for (const stmt of MIGRATIONS) {
    try {
      await sqliteClient.execute(stmt);
    } catch {
      // Already applied
    }
  }
  try {
    // Drop legacy cloud-sync triggers that bloated offline_sync_queue on older databases
    const legacyTriggers = await sqliteClient.execute(
      "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'sync_%'",
    );
    for (const row of legacyTriggers.rows as any[]) {
      const trigName = String(row.name || "").replace(/"/g, '""');
      if (trigName) {
        await sqliteClient.execute(`DROP TRIGGER IF EXISTS "${trigName}"`);
      }
    }
  } catch (err) {
    console.error("Legacy trigger cleanup failed:", err);
  }
  try {
    await sqliteClient.batch(unitStatements(), "write");
  } catch (err) {
    console.error("Units list failed:", err);
  }
  await normalizePackageCosts();
  // Older refunds used the original vault. Attribute them to an open shift only
  // when they were actually issued during that shift. Closed counts remain frozen.
  await sqliteClient.execute(`UPDATE invoice_returns AS r
      SET session_id = s.id, vault_id = COALESCE(i.vault_id,1)
     FROM invoices i JOIN pos_sessions s ON s.id = i.session_id
    WHERE r.invoice_id = i.id AND r.session_id IS NULL AND r.vault_id IS NULL
      AND r.refund_lyd > 0 AND s.status = 'opened' AND s.vault_id = COALESCE(i.vault_id,1)
      AND julianday(r.created_at) >= julianday(s.opened_at)`);
  try {
    await backfillLegacyReturns();
  } catch (err) {
    console.error("Legacy returns backfill failed:", err);
  }
  try {
    // Products that existed before the movement history start from an "opening" row
    // holding their current stock, so the running balance always matches the stock.
    await sqliteClient.execute(`
      INSERT INTO stock_movements (created_at, product_id, change, stock_after, reason, created_by, note)
      SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), p.id, p.stock, p.stock, 'opening', 'system', 'الرصيد عند بدء تسجيل الحركات'
      FROM products p
      WHERE NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.product_id = p.id)
    `);
  } catch (err) {
    console.error("Opening stock movements failed:", err);
  }
  try {
    // Seed default vaults if vaults table is empty
    const vCountRes = await sqliteClient.execute("SELECT COUNT(*) as count FROM vaults");
    const vCount = Number((vCountRes.rows[0] as any)?.count || 0);
    if (vCount === 0) {
      await sqliteClient.execute(`
        INSERT INTO vaults (id, name, type, currency, balance, is_default, notes) VALUES 
          (1, 'الخزينة الرئيسية (Main Safe)', 'MAIN_VAULT', 'LYD', 0, 1, 'الخزينة النقدية الرئيسية للمتجر'),
          (2, 'درج نقطة البيع (POS Cashier Till)', 'CASH_TILL', 'LYD', 0, 0, 'درج الكاشير للعمليات اليومية'),
          (3, 'حساب البطاقات المصرفية (Bank Cards / POS)', 'BANK', 'LYD', 0, 0, 'حساب عمليات نقاط البيع الإلكترونية'),
          (4, 'حساب الحوالات المصرفية (Bank Transfers)', 'BANK', 'LYD', 0, 0, 'حساب التحويلات البنكية والصكوك'),
          (5, 'خزينة الدولار النقدي (USD Cash Vault)', 'USD_VAULT', 'USD', 0, 0, 'خزينة النقد الأجنبي بالدولار')
      `);
    }
  } catch (err) {
    console.error("Vaults seeding failed:", err);
  }
  try {
    // Seed default salary rules if table is empty
    const srCountRes = await sqliteClient.execute("SELECT COUNT(*) as count FROM salary_rules");
    const srCount = Number((srCountRes.rows[0] as any)?.count || 0);
    if (srCount === 0) {
      await sqliteClient.execute(`
        INSERT INTO salary_rules (id, category_code, name, default_amount_lyd, is_percentage, percentage_rate) VALUES
          (1, 'ALW', 'بدل سكن', 0, 0, 0),
          (2, 'ALW', 'بدل مواصلات', 0, 0, 0),
          (3, 'ALW', 'مكافأة أداء', 0, 0, 0),
          (4, 'ALW', 'ساعات إضافية', 0, 0, 0),
          (5, 'DED', 'خصم غياب', 0, 0, 0),
          (6, 'DED', 'خصم تأخير', 0, 0, 0),
          (7, 'DED', 'جزاءات إدارية', 0, 0, 0)
      `);
    }
  } catch (err) {
    console.error("Salary rules seeding failed:", err);
  }
}

export const db = drizzleSqlite(sqliteClient, { schema: sqliteSchema });
export { sqliteClient, localDbPath };

// Export the SQLite schema as default so that all API code uses local DB types
export * from "./sqlite-schema";
export * as sqliteSchema from "./sqlite-schema";
