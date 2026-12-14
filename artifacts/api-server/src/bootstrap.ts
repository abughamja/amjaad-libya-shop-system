import { db, sqliteSchema } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./lib/logger";
import { isKnownDefaultPassword, KNOWN_DEFAULT_PASSWORDS } from "./lib/passwordPolicy";

export async function bootstrapDatabase() {
  try {
    // Check if local database has any users
    const users = await db.select().from(sqliteSchema.usersTable).limit(1);

    if (users.length === 0) {
      logger.info("Local database is empty. Creating default admin account...");
      const bcrypt = await import("bcryptjs");
      const initialPassword = process.env.ADMIN_INITIAL_PASSWORD || "admin123";
      if (!process.env.ADMIN_INITIAL_PASSWORD) {
        logger.warn("WARNING: ADMIN_INITIAL_PASSWORD env variable not set. Creating default admin with password 'admin123'. Please change immediately.");
      }
      const hash = await bcrypt.hash(initialPassword, 10);
      const newAdmin = {
        username: "admin",
        passwordHash: hash,
        role: "admin",
        permissions: "[]",
        mustChangePassword: isKnownDefaultPassword(initialPassword) ? 1 : 0,
      };

      // Insert into local
      await db.insert(sqliteSchema.usersTable).values(newAdmin);
      logger.info("Database bootstrap complete!");
    } else {
      logger.info("Local database already populated.");
    }

    // Existing shops may still be on admin123: flag those accounts so the next login must change it
    const bcrypt = await import("bcryptjs");
    const unflagged = await db
      .select()
      .from(sqliteSchema.usersTable)
      .where(eq(sqliteSchema.usersTable.mustChangePassword, 0));
    for (const u of unflagged) {
      for (const pw of KNOWN_DEFAULT_PASSWORDS) {
        if (await bcrypt.compare(pw, u.passwordHash)) {
          await db
            .update(sqliteSchema.usersTable)
            .set({ mustChangePassword: 1 })
            .where(eq(sqliteSchema.usersTable.id, u.id));
          logger.warn({ username: u.username }, "Account uses a default password; it must be changed at next login.");
          break;
        }
      }
    }

    // Ensure general customer exists
    const hasGeneral = (await db.select().from(sqliteSchema.customersTable)).some(c => c.isGeneral === 1);
    if (!hasGeneral) {
      await db.insert(sqliteSchema.customersTable).values({
        name: "زبون عام",
        phone: null,
        address: null,
        isGeneral: 1,
      });
      logger.info("Created default general customer.");
    }

    // Ensure company settings exists
    const settings = await db.select().from(sqliteSchema.companySettingsTable).limit(1);
    if (settings.length === 0) {
      await db.insert(sqliteSchema.companySettingsTable).values({
        id: 1,
        name: "منظومة الأمجاد للمبيعات",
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
        a4_printer: "Microsoft Print to PDF",
      });
      logger.info("Created default company settings.");
    }

  } catch (err: any) {
    logger.error({ err }, "Error during database bootstrap");
  }
}
