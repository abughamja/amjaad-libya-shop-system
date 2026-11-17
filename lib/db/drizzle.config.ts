import { defineConfig } from "drizzle-kit";

const dbUrl = process.env.DATABASE_URL || "file:../../local_database.sqlite";

export default defineConfig({
  schema: "./src/sqlite-schema/index.ts",
  dialect: "sqlite",
  dbCredentials: {
    url: dbUrl,
  },
});
