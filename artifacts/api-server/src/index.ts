import app from "./app";
import { logger } from "./lib/logger";
import { bootstrapDatabase } from "./bootstrap";
import { initAuthSecret } from "./middlewares/auth";
import { migrateDatabase } from "@workspace/db";
import { startBackupScheduler } from "./lib/backups";
import { attachCompanionApp, syncCompanionNetwork } from "./lib/companionNetwork";

const rawPort = process.env["PORT"] || "38491";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function start() {
  await migrateDatabase();
  await bootstrapDatabase();
  await initAuthSecret();
  startBackupScheduler();
  attachCompanionApp(app);
  syncCompanionNetwork().catch((err) => {
    logger.warn({ err }, "Failed to start mobile companion network listener");
  });

  app.listen(port, "127.0.0.1", (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }

    logger.info({ port }, "Server listening on 127.0.0.1");
  });
}

start().catch((err) => {
  logger.error({ err }, "Failed to start server");
  process.exit(1);
});
