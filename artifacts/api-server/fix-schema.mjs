import { createClient } from "@libsql/client";

async function fixSchema() {
  const client = createClient({ url: "file:../../local_database.sqlite" });

  try {
    const tables = await client.execute("SELECT name FROM sqlite_master WHERE type='table'");
    for (const row of tables.rows) {
      const table = row.name;
      if (table === "sqlite_sequence" || table.startsWith("drizzle")) continue;

      const info = await client.execute(`PRAGMA table_info(${table})`);
      for (const col of info.rows) {
        if (col.name === "$1") {
          console.log(`Fixing column $1 in table ${table}`);
          let newName = "created_at";
          if (table === "employees" && !info.rows.some(r => r.name === "hire_date")) {
            newName = "hire_date";
          } else if (table === "salary_payments" && !info.rows.some(r => r.name === "payment_date")) {
            newName = "payment_date";
          }
          await client.execute(`ALTER TABLE ${table} RENAME COLUMN "$1" TO "${newName}"`);
        }
      }

      // Add missing columns if needed
      if (table === "employees") {
        const info2 = await client.execute(`PRAGMA table_info(employees)`);
        if (!info2.rows.some(r => r.name === "is_active")) {
          await client.execute(`ALTER TABLE employees ADD COLUMN "is_active" INTEGER NOT NULL DEFAULT 1`);
          console.log("Added is_active to employees");
        }
        if (!info2.rows.some(r => r.name === "created_at")) {
          await client.execute(`ALTER TABLE employees ADD COLUMN "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`);
          console.log("Added created_at to employees");
        }
      }
      
      if (table === "salary_payments") {
        const info2 = await client.execute(`PRAGMA table_info(salary_payments)`);
        if (!info2.rows.some(r => r.name === "created_at")) {
          await client.execute(`ALTER TABLE salary_payments ADD COLUMN "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP`);
          console.log("Added created_at to salary_payments");
        }
      }

      if (table === "company_settings") {
        const info2 = await client.execute(`PRAGMA table_info(company_settings)`);
        if (!info2.rows.some(r => r.name === "receipt_printer")) {
          await client.execute(`ALTER TABLE company_settings ADD COLUMN "receipt_printer" TEXT NOT NULL DEFAULT ''`);
          console.log("Added receipt_printer to company_settings");
        }
        if (!info2.rows.some(r => r.name === "barcode_printer")) {
          await client.execute(`ALTER TABLE company_settings ADD COLUMN "barcode_printer" TEXT NOT NULL DEFAULT ''`);
          console.log("Added barcode_printer to company_settings");
        }
        if (!info2.rows.some(r => r.name === "a4_printer")) {
          await client.execute(`ALTER TABLE company_settings ADD COLUMN "a4_printer" TEXT NOT NULL DEFAULT ''`);
          console.log("Added a4_printer to company_settings");
        }
      }
    }
    console.log("Schema fix complete");
  } catch (e) {
    console.error("Error:", e);
  }
}

fixSchema();
