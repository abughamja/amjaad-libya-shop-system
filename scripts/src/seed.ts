import {
  db,
  migrateDatabase,
  usersTable,
  customersTable,
  categoriesTable,
  companySettingsTable,
  exchangeRateHistoryTable,
} from "@workspace/db";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";

async function seed() {
  // Bring older or empty databases up to the current schema (also seeds default vaults if empty)
  await migrateDatabase();
  console.log("Seeding database...");

  const existing = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.username, "admin"));
  if (existing.length === 0) {
    const initialPassword = process.env.ADMIN_INITIAL_PASSWORD || "admin123";
    const passwordHash = await bcrypt.hash(initialPassword, 10);
    await db.insert(usersTable).values({
      username: "admin",
      passwordHash,
      role: "admin",
      permissions: "[]",
    });
    console.log("Created admin user (admin/admin123)");
  } else {
    console.log("Admin user already exists");
  }

  const generalCustomer = await db
    .select()
    .from(customersTable)
    .where(eq(customersTable.isGeneral, 1));
  if (generalCustomer.length === 0) {
    await db.insert(customersTable).values({
      name: "زبون عام",
      phone: null,
      address: null,
      isGeneral: 1,
    });
    console.log("Created general customer");
  }

  const cats = await db.select().from(categoriesTable);
  if (cats.length === 0) {
    await db
      .insert(categoriesTable)
      .values([
        { name: "إلكترونيات" },
        { name: "ملابس" },
        { name: "مواد غذائية" },
        { name: "أدوات منزلية" },
      ]);
    console.log("Created default categories");
  }

  const settings = await db.select().from(companySettingsTable).limit(1);
  if (settings.length === 0) {
    await db.insert(companySettingsTable).values({
      id: 1,
      name: "أمجاد ليبيا للمبيعات",
      address: "طرابلس - ليبيا",
      phone: "0910000000",
      email: "info@amjaad-libya.com",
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
    console.log("Created default company settings");
  }

  const rateHist = await db.select().from(exchangeRateHistoryTable).limit(1);
  if (rateHist.length === 0) {
    await db.insert(exchangeRateHistoryTable).values({
      rate: 7.0,
      changedBy: "system",
    });
    console.log("Created initial exchange rate history (7.00 LYD/$)");
  }

  console.log("Seeding complete!");
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed error:", err);
  process.exit(1);
});
