import { Router } from "express";
import fs from "fs";
import path from "path";
import { sqliteClient, migrateDatabase, localDbPath } from "@workspace/db";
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
]);

async function insertRows(tableName: string, rows?: any[]) {
  if (!ALLOWED_TABLES.has(tableName)) {
    throw new Error(`Unauthorized or unknown table for backup restore: ${tableName}`);
  }
  if (!rows || !Array.isArray(rows) || rows.length === 0) return;

  const info = await query(`PRAGMA table_info("${tableName}")`);
  const validCols = new Set(info.rows.map((r: any) => String(r.name)));

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const keys = Object.keys(row).filter((k) => validCols.has(k));
    if (keys.length === 0) continue;
    const placeholders = keys.map(() => "?").join(", ");
    const colNames = keys.map((k) => `"${k.replace(/"/g, '""')}"`).join(", ");
    try {
      await query(
        `INSERT INTO "${tableName}" (${colNames}) VALUES (${placeholders})`,
        keys.map((k) => row[k] ?? null)
      );
    } catch (err) {
      console.error(`Error inserting into ${tableName}:`, err, row);
      throw err;
    }
  }
}

// The export holds every cost and profit figure, so it needs cost access as well
router.get("/backup", requireAuth, requirePermission("settings", "can_manage_backups"), requireCostAccess, async (req, res) => {
  try {
    const [
      customers,
      products,
      categories,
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
    ] = await Promise.all([
      query("SELECT * FROM customers ORDER BY id"),
      query("SELECT * FROM products ORDER BY id"),
      query("SELECT * FROM categories ORDER BY id"),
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
    ]);

    // Staff with the backups permission get everything except the accounts (password hashes) and
    // the tunnel token. Restoring such a file keeps the accounts already on the computer, because
    // import only replaces users when the file has some.
    const isAdmin = req.user?.role === "admin";
    const companySettings = settings.rows[0] ? { ...(settings.rows[0] as Record<string, unknown>) } : null;
    if (companySettings && !isAdmin) delete companySettings.mobile_tunnel_token;

    const backup = {
      version: "1.0",
      exportedAt: new Date().toISOString(),
      data: {
        customers: customers.rows,
        products: products.rows,
        categories: categories.rows,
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
      },
    };

    const filename = `backup-${new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.json(backup);
  } catch (err) {
    req.log.error(err);
    res.status(500).json({ error: "فشل إنشاء النسخة الاحتياطية" });
  }
});

router.post("/backup/import", requireAuth, requireAdmin, async (req, res) => {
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

  try {
    const rawData = req.body?.data || req.body;
    // Every table is emptied before the file's rows go in, so a file that isn't a backup at all
    // (missing the core lists) would wipe the shop and still report success. Refuse it up front.
    if (
      !rawData ||
      typeof rawData !== "object" ||
      Array.isArray(rawData) ||
      !["products", "customers", "invoices"].every((key) => Array.isArray(rawData[key]))
    ) {
      res.status(400).json({ error: "الملف ليس نسخة احتياطية صالحة من النظام", code: "INVALID_BACKUP" });
      return;
    }

    // 1. Create emergency pre-restore snapshot before modifying database
    try {
      const backupDir = path.join(path.dirname(localDbPath), "backups");
      fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      preRestoreSnapshotPath = path.join(backupDir, `pre-restore-${stamp}.sqlite`);
      await sqliteClient.execute({ sql: "VACUUM INTO ?", args: [preRestoreSnapshotPath] });
      req.log.info({ preRestoreSnapshotPath }, "Emergency pre-restore snapshot taken successfully");
    } catch (snapErr) {
      req.log.warn({ snapErr }, "Could not take pre-restore snapshot; proceeding with import");
    }

    try {
      await query("PRAGMA foreign_keys = OFF");

      if (Array.isArray(rawData.users) && rawData.users.length > 0) {
        tablesToDelete.push("users");
      }

      for (const tbl of tablesToDelete) {
        try {
          await query(`DELETE FROM "${tbl}"`);
        } catch (e) {
          console.error(`Error deleting from ${tbl}:`, e);
        }
      }

      if (Array.isArray(rawData.users) && rawData.users.length > 0) {
        await insertRows("users", rawData.users);
      }
      if (rawData.companySettings) {
        const cs = Array.isArray(rawData.companySettings)
          ? rawData.companySettings
          : [rawData.companySettings];
        await insertRows("company_settings", cs);
      }
      await insertRows("vaults", rawData.vaults);
      await insertRows("warehouses", rawData.warehouses);
      await insertRows("customers", rawData.customers);
      await insertRows("categories", rawData.categories);
      await insertRows("products", rawData.products);
      await insertRows("warehouse_stock", rawData.warehouseStock);
      await insertRows("suppliers", rawData.suppliers);
      await insertRows("employees", rawData.employees);
      await insertRows("requisitions", rawData.requisitions);
      await insertRows("invoices", rawData.invoices);
      await insertRows("invoice_items", rawData.invoiceItems);
      await insertRows("purchases", rawData.purchases);
      await insertRows("purchase_items", rawData.purchaseItems);
      await insertRows("requisition_items", rawData.requisitionItems);
      await insertRows("stock_transfers", rawData.stockTransfers);
      await insertRows("stock_transfer_items", rawData.stockTransferItems);
      await insertRows("expenses", rawData.expenses);
      await insertRows("transactions", rawData.transactions);
      await insertRows("register_closures", rawData.registerClosures);
      await insertRows("salary_payments", rawData.salaryPayments);
      await insertRows("salary_advances", rawData.salaryAdvances);
      await insertRows("customer_payments", rawData.customerPayments);
      await insertRows("supplier_payments", rawData.supplierPayments);
      await insertRows("audit_logs", rawData.auditLogs);
      await insertRows("invoice_returns", rawData.invoiceReturns);
      await insertRows("invoice_return_items", rawData.invoiceReturnItems);
      await insertRows("product_price_tiers", rawData.productPriceTiers);
      await insertRows("parked_sales", rawData.parkedSales);
      await insertRows("exchange_rate_history", rawData.exchangeRateHistory);
      await insertRows("stock_movements", rawData.stockMovements);
      await insertRows("purchase_returns", rawData.purchaseReturns);
      await insertRows("purchase_return_items", rawData.purchaseReturnItems);
      await insertRows("stocktaking_sessions", rawData.stocktakingSessions);
      await insertRows("stocktaking_items", rawData.stocktakingItems);
      await insertRows("vault_transfers", rawData.vaultTransfers);
      await insertRows("budgets", rawData.budgets);
      await insertRows("pos_sessions", rawData.posSessions);
      await insertRows("pos_cash_moves", rawData.posCashMoves);
      await insertRows("invoice_payments", rawData.invoicePayments);
      await insertRows("product_packagings", rawData.productPackagings);
      await insertRows("stock_scraps", rawData.stockScraps);
      await insertRows("purchase_landed_costs", rawData.purchaseLandedCosts);
      await insertRows("purchase_landed_cost_lines", rawData.purchaseLandedCostLines);
      await insertRows("salary_rules", rawData.salaryRules);
      await insertRows("payslip_lines", rawData.payslipLines);
      await insertRows("invoice_payment_allocations", rawData.invoicePaymentAllocations);
      await insertRows("purchase_payment_allocations", rawData.purchasePaymentAllocations);
      await insertRows("daily_finance_summaries", rawData.dailyFinanceSummaries);
      await insertRows("mobile_devices", rawData.mobileDevices);
      await insertRows("mobile_print_jobs", rawData.mobilePrintJobs);
    } finally {
      await query("PRAGMA foreign_keys = ON");
    }
    // Older backups predate newer columns/ledgers: bring the restored data up to date
    await migrateDatabase();

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "backup_imported",
      entityType: "system",
      description: "تم استيراد نسخة احتياطية واستعادة النظام بنجاح",
    });

    res.json({ success: true, message: "تم استيراد النسخة الاحتياطية بنجاح", preRestoreSnapshot: preRestoreSnapshotPath });
  } catch (err: any) {
    req.log.error(err, "Backup restore failed");

    // Auto-revert from emergency pre-restore snapshot if available
    let autoReverted = false;
    if (preRestoreSnapshotPath && fs.existsSync(preRestoreSnapshotPath)) {
      try {
        await query("PRAGMA foreign_keys = OFF");
        await query(`ATTACH DATABASE '${preRestoreSnapshotPath.replace(/'/g, "''")}' AS pre_restore_db`);
        for (const tbl of tablesToDelete) {
          try {
            await query(`DELETE FROM main."${tbl}"`);
            await query(`INSERT INTO main."${tbl}" SELECT * FROM pre_restore_db."${tbl}"`);
          } catch (revertTblErr) {
            console.error(`Error rolling back table ${tbl}:`, revertTblErr);
          }
        }
        await query("DETACH DATABASE pre_restore_db");
        await query("PRAGMA foreign_keys = ON");
        autoReverted = true;
        req.log.warn({ preRestoreSnapshotPath }, "Auto-reverted database from emergency pre-restore snapshot after import failure");
      } catch (rollbackErr) {
        req.log.error(rollbackErr, "Failed automatic rollback from pre-restore snapshot");
      }
    }

    res.status(500).json({
      error: autoReverted
        ? "فشل استيراد النسخة الاحتياطية — تم التراجع التلقائي واستعادة قاعدة البيانات إلى حالتها السابقة بنجاح"
        : "فشل استيراد النسخة الاحتياطية",
      autoReverted,
      preRestoreSnapshot: preRestoreSnapshotPath,
      details: err?.message || String(err),
    });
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
