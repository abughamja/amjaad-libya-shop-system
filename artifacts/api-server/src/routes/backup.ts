import { Router, json } from "express";
import fs from "fs";
import path from "path";
import { sqliteClient, packageCostStatements, moneyRepairStatements, unitStatements, localDbPath } from "@workspace/db";
import { runBackup, getBackupStatus } from "../lib/backups.js";
import { requireAuth, requireAdmin, requireCostAccess, requirePermission } from "../middlewares/auth.js";
import { logAudit } from "../audit.js";

const router = Router();

const query = async (sqlText: string, args: any[] = []) =>
  await sqliteClient.execute({ sql: sqlText, args });

const ALLOWED_TABLES = new Set([
  "customers",
  "products",
  "categories",
  "units",
  "invoices",
  "invoice_items",
  "purchases",
  "purchase_items",
  "suppliers",
  "expenses",
  "transactions",
  "register_closures",
  "employees",
  "salary_payments",
  "salary_advances",
  "customer_payments",
  "supplier_payments",
  "company_settings",
  "audit_logs",
  "users",
  "requisitions",
  "requisition_items",
  "invoice_returns",
  "invoice_return_items",
  "product_price_tiers",
  "parked_sales",
  "exchange_rate_history",
  "stock_movements",
  "purchase_returns",
  "purchase_return_items",
  "stocktaking_sessions",
  "stocktaking_items",
  "vaults",
  "vault_transfers",
  "budgets",
  "pos_sessions",
  "pos_cash_moves",
  "invoice_payments",
  "product_packagings",
  "stock_scraps",
  "purchase_landed_costs",
  "purchase_landed_cost_lines",
  "salary_rules",
  "payslip_lines",
  "invoice_payment_allocations",
  "purchase_payment_allocations",
  "warehouses",
  "warehouse_stock",
  "stock_transfers",
  "stock_transfer_items",
  "daily_finance_summaries",
  "mobile_devices",
  "mobile_print_jobs",
  "write_receipts",
]);

/** Tables that backups of older versions do not know. Such a file neither holds nor counts them. */
const ADDED_LATER = new Set(["units"]);

type Statement = { sql: string; args: (string | number | null)[] };

function invalidBackup(): never {
  throw new Error("INVALID_BACKUP");
}

// Accept complete 1.0 exports as well as newer backups with a row count manifest.
async function restorePlan(file: any) {
  const data = file?.data;
  if (!data || !["1.0", "1.1"].includes(file.version)) invalidBackup();
  const statements: Statement[] = [];
  for (const table of ALLOWED_TABLES) {
    const key = table.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
    const rows = table === "company_settings" ? [data[key]]
      : (table === "write_receipts" && file.version === "1.0" ? [] : data[key]);
    if (ADDED_LATER.has(table) && rows === undefined && file.counts?.[key] === undefined) continue;
    if (!Array.isArray(rows) || (file.version === "1.1" && file.counts?.[key] !== rows.length)) invalidBackup();
    const { rows: info } = await query(`PRAGMA table_info("${table}")`);
    const cols = new Set(info.map((c) => String(c.name)));
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) invalidBackup();
      if (cols.has("id") && (!Number.isSafeInteger(row.id) || row.id < 1)) invalidBackup();
      if (table === "write_receipts" && (typeof row.response_json !== "string" || ![200,201].includes(row.status))) invalidBackup();
      const keys = Object.keys(row);
      if (keys.length === 0 || keys.some(k => !cols.has(k))) invalidBackup();
      statements.push({
        sql: `INSERT INTO "${table}" (${keys.map(k => '"' + k + '"').join(",")}) VALUES (${keys.map(() => "?").join(",")})`,
        args: keys.map(k => row[k]),
      });
    }
  }
  if (!data.customers.some((c: any) => c.is_general === 1) || !data.warehouses.some((w: any) => w.id === 1)
      || !data.vaults.some((v: any) => v.id === 1) || data.companySettings.id !== 1) invalidBackup();
  for (const [heads, lines, fk] of [
    ["invoices","invoiceItems","invoice_id"], ["purchases","purchaseItems","purchase_id"],
  ]) {
    const ids = new Set(data[heads].map((h: any) => h.id));
    const linked = new Set(data[lines].map((l: any) => l[fk]));
    if ([...ids].some(id => !linked.has(id)) || [...linked].some(id => !ids.has(id))) invalidBackup();
  }
  return statements;
}

// The export holds every cost and profit figure, so it needs cost access as well
router.get("/backup", requireAuth, requirePermission("settings", "can_manage_backups"), requireCostAccess, async (req, res) => {
  try {
    const [
      customers,
      products,
      categories,
      units,
      invoices,
      invoiceItems,
      purchases,
      purchaseItems,
      suppliers,
      expenses,
      transactions,
      registerClosures,
      employees,
      salaryPayments,
      customerPayments,
      supplierPayments,
      settings,
      auditLogs,
      users,
      requisitions,
      requisitionItems,
      invoiceReturns,
      invoiceReturnItems,
      productPriceTiers,
      parkedSales,
      exchangeRateHistory,
      stockMovements,
      purchaseReturns,
      purchaseReturnItems,
      stocktakingSessions,
      stocktakingItems,
      vaults,
      vaultTransfers,
      budgets,
      salaryAdvances,
      posSessions,
      posCashMoves,
      invoicePayments,
      productPackagings,
      stockScraps,
      purchaseLandedCosts,
      purchaseLandedCostLines,
      salaryRules,
      payslipLines,
      invoicePaymentAllocations,
      purchasePaymentAllocations,
      warehouses,
      warehouseStock,
      stockTransfers,
      stockTransferItems,
      dailyFinanceSummaries,
      mobileDevices,
      mobilePrintJobs,
      writeReceipts,
    ] = await Promise.all([
      query("SELECT * FROM customers ORDER BY id"),
      query("SELECT * FROM products ORDER BY id"),
      query("SELECT * FROM categories ORDER BY id"),
      query("SELECT * FROM units ORDER BY id"),
      query("SELECT * FROM invoices ORDER BY id"),
      query("SELECT * FROM invoice_items ORDER BY id"),
      query("SELECT * FROM purchases ORDER BY id"),
      query("SELECT * FROM purchase_items ORDER BY id"),
      query("SELECT * FROM suppliers ORDER BY id"),
      query("SELECT * FROM expenses ORDER BY id"),
      query("SELECT * FROM transactions ORDER BY id"),
      query("SELECT * FROM register_closures ORDER BY id"),
      query("SELECT * FROM employees ORDER BY id"),
      query("SELECT * FROM salary_payments ORDER BY id"),
      query("SELECT * FROM customer_payments ORDER BY id"),
      query("SELECT * FROM supplier_payments ORDER BY id"),
      query("SELECT * FROM company_settings WHERE id = 1"),
      query("SELECT * FROM audit_logs ORDER BY id"),
      query("SELECT * FROM users ORDER BY id"),
      query("SELECT * FROM requisitions ORDER BY id"),
      query("SELECT * FROM requisition_items ORDER BY id"),
      query("SELECT * FROM invoice_returns ORDER BY id"),
      query("SELECT * FROM invoice_return_items ORDER BY id"),
      query("SELECT * FROM product_price_tiers ORDER BY id"),
      query("SELECT * FROM parked_sales ORDER BY id"),
      query("SELECT * FROM exchange_rate_history ORDER BY id"),
      query("SELECT * FROM stock_movements ORDER BY id"),
      query("SELECT * FROM purchase_returns ORDER BY id"),
      query("SELECT * FROM purchase_return_items ORDER BY id"),
      query("SELECT * FROM stocktaking_sessions ORDER BY id"),
      query("SELECT * FROM stocktaking_items ORDER BY id"),
      query("SELECT * FROM vaults ORDER BY id"),
      query("SELECT * FROM vault_transfers ORDER BY id"),
      query("SELECT * FROM budgets ORDER BY id"),
      query("SELECT * FROM salary_advances ORDER BY id"),
      query("SELECT * FROM pos_sessions ORDER BY id"),
      query("SELECT * FROM pos_cash_moves ORDER BY id"),
      query("SELECT * FROM invoice_payments ORDER BY id"),
      query("SELECT * FROM product_packagings ORDER BY id"),
      query("SELECT * FROM stock_scraps ORDER BY id"),
      query("SELECT * FROM purchase_landed_costs ORDER BY id"),
      query("SELECT * FROM purchase_landed_cost_lines ORDER BY id"),
      query("SELECT * FROM salary_rules ORDER BY id"),
      query("SELECT * FROM payslip_lines ORDER BY id"),
      query("SELECT * FROM invoice_payment_allocations ORDER BY id"),
      query("SELECT * FROM purchase_payment_allocations ORDER BY id"),
      query("SELECT * FROM warehouses ORDER BY id"),
      query("SELECT * FROM warehouse_stock ORDER BY id"),
      query("SELECT * FROM stock_transfers ORDER BY id"),
      query("SELECT * FROM stock_transfer_items ORDER BY id"),
      query("SELECT * FROM daily_finance_summaries ORDER BY id"),
      query("SELECT * FROM mobile_devices ORDER BY id"),
      query("SELECT * FROM mobile_print_jobs ORDER BY id"),
      query("SELECT * FROM write_receipts"),
    ]);

    // Staff with the backups permission get everything except the accounts (password hashes) and
    // the tunnel token. Restoring such a file keeps the accounts already on the computer, because
    // import only replaces users when the file has some.
    const isAdmin = req.user?.role === "admin";
    const companySettings = settings.rows[0] ? { ...(settings.rows[0] as Record<string, unknown>) } : null;
    if (companySettings && !isAdmin) delete companySettings.mobile_tunnel_token;

    const backup = {
      version: "1.1",
      exportedAt: new Date().toISOString(),
      data: {
        customers: customers.rows,
        products: products.rows,
        categories: categories.rows,
        units: units.rows,
        invoices: invoices.rows,
        invoiceItems: invoiceItems.rows,
        purchases: purchases.rows,
        purchaseItems: purchaseItems.rows,
        suppliers: suppliers.rows,
        expenses: expenses.rows,
        transactions: transactions.rows,
        registerClosures: registerClosures.rows,
        employees: employees.rows,
        salaryPayments: salaryPayments.rows,
        customerPayments: customerPayments.rows,
        supplierPayments: supplierPayments.rows,
        companySettings,
        auditLogs: auditLogs.rows,
        users: isAdmin ? users.rows : [],
        requisitions: requisitions.rows,
        requisitionItems: requisitionItems.rows,
        invoiceReturns: invoiceReturns.rows,
        invoiceReturnItems: invoiceReturnItems.rows,
        productPriceTiers: productPriceTiers.rows,
        parkedSales: parkedSales.rows,
        exchangeRateHistory: exchangeRateHistory.rows,
        stockMovements: stockMovements.rows,
        purchaseReturns: purchaseReturns.rows,
        purchaseReturnItems: purchaseReturnItems.rows,
        stocktakingSessions: stocktakingSessions.rows,
        stocktakingItems: stocktakingItems.rows,
        vaults: vaults.rows,
        vaultTransfers: vaultTransfers.rows,
        budgets: budgets.rows,
        salaryAdvances: salaryAdvances.rows,
        posSessions: posSessions.rows,
        posCashMoves: posCashMoves.rows,
        invoicePayments: invoicePayments.rows,
        productPackagings: productPackagings.rows,
        stockScraps: stockScraps.rows,
        purchaseLandedCosts: purchaseLandedCosts.rows,
        purchaseLandedCostLines: purchaseLandedCostLines.rows,
        salaryRules: salaryRules.rows,
        payslipLines: payslipLines.rows,
        invoicePaymentAllocations: invoicePaymentAllocations.rows,
        purchasePaymentAllocations: purchasePaymentAllocations.rows,
        warehouses: warehouses.rows,
        warehouseStock: warehouseStock.rows,
        stockTransfers: stockTransfers.rows,
        stockTransferItems: stockTransferItems.rows,
        dailyFinanceSummaries: dailyFinanceSummaries.rows,
        mobileDevices: mobileDevices.rows,
        mobilePrintJobs: mobilePrintJobs.rows,
        writeReceipts: writeReceipts.rows,
      },
    };

    const counts = Object.fromEntries(Object.entries(backup.data).map(([key, rows]) => [key, Array.isArray(rows) ? rows.length : Number(!!rows)]));
    const filename = `backup-${new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json({ ...backup, counts });
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "فشل إنشاء النسخة الاحتياطية" });
  }
});

router.post("/backup/import", requireAuth, requireAdmin, json({ limit: "400mb" }), async (req, res) => {
  let preRestoreSnapshotPath: string | null = null;
  const tablesToDelete = [
    "mobile_print_jobs",
    "mobile_devices",
    "daily_finance_summaries",
    "stock_transfer_items",
    "stock_transfers",
    "warehouse_stock",
    "warehouses",
    "invoice_payment_allocations",
    "purchase_payment_allocations",
    "payslip_lines",
    "salary_rules",
    "purchase_landed_cost_lines",
    "purchase_landed_costs",
    "stock_scraps",
    "product_packagings",
    "invoice_payments",
    "pos_cash_moves",
    "pos_sessions",
    "stocktaking_items",
    "stocktaking_sessions",
    "invoice_return_items",
    "invoice_returns",
    "product_price_tiers",
    "parked_sales",
    "exchange_rate_history",
    "stock_movements",
    "purchase_return_items",
    "purchase_returns",
    "invoice_items",
    "purchase_items",
    "requisition_items",
    "salary_advances",
    "salary_payments",
    "customer_payments",
    "supplier_payments",
    "invoices",
    "purchases",
    "register_closures",
    "transactions",
    "expenses",
    "budgets",
    "vault_transfers",
    "vaults",
    "audit_logs",
    "requisitions",
    "employees",
    "products",
    "categories",
    "suppliers",
    "customers",
    "company_settings",
  ];

  let inserts: Statement[];
  try {
    inserts = await restorePlan(req.body);
    if (req.body.data.users.length) tablesToDelete.push("users");
    // An older backup has no units list: the present one stays, and gets the units its products use
    if (req.body.data.units?.length) tablesToDelete.push("units");
    tablesToDelete.push("write_receipts");
  } catch {
    res.status(400).json({ code: "INVALID_BACKUP", error: "النسخة ناقصة أو غير صالحة. لم يتم تغيير البيانات." });
    return;
  }
  try {
    const backupDir = path.join(path.dirname(localDbPath), "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    preRestoreSnapshotPath = path.join(backupDir, `pre-restore-${Date.now()}.sqlite`);
    await query("VACUUM INTO ?", [preRestoreSnapshotPath]);
    if (!fs.statSync(preRestoreSnapshotPath).size) throw new Error("Empty recovery copy");
  } catch (err) {
    req.log.error({ err }, "Restore cancelled before any changes");
    res.status(503).json({ code: "SNAPSHOT_FAILED", error: "تعذر حفظ نسخة الأمان. لم تتغير البيانات." });
    return;
  }
  try {
    // Foreign keys are checked at commit. Any failed statement rolls back ALL changes.
    await sqliteClient.batch([
      "PRAGMA defer_foreign_keys = ON",
      ...tablesToDelete.map(table => `DELETE FROM "${table}"`),
      ...inserts,
      ...packageCostStatements(),
      ...moneyRepairStatements(),
      ...unitStatements(),
    ], "write");
    void logAudit({userId: req.user?.userId, username: req.user?.username ?? "نظام",
      action: "backup_imported", entityType: "system", description: "تم استيراد نسخة احتياطية بنجاح"});
    res.json({ success: true, preRestoreSnapshot: preRestoreSnapshotPath });
  } catch (err) {
    req.log.error({ err }, "Atomic import failed");
    res.status(400).json({ code: "RESTORE_FAILED", error: "فشل استيراد النسخة. تم إلغاء التغييرات.", preRestoreSnapshot: preRestoreSnapshotPath });
  }
});

// Automatic daily backups (database snapshots on disk)
router.get("/backup/auto", requireAuth, requirePermission("settings", "can_manage_backups"), async (req, res) => {
  try {
    res.json(await getBackupStatus());
  } catch (err) {
    req.log.error({ err }, "Backup status error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/backup/auto/run", requireAuth, requirePermission("settings", "can_manage_backups"), async (req, res) => {
  try {
    const file = await runBackup("manual");
    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "backup_created",
      entityType: "backup",
      description: `نسخة احتياطية يدوية: ${file.path}`,
    });
    res.json(file);
  } catch (err: any) {
    req.log.error({ err }, "Manual backup error");
    res.status(500).json({ error: `فشل إنشاء النسخة الاحتياطية: ${err?.message ?? err}` });
  }
});

export default router;
