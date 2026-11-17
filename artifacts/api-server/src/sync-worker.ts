import { logger } from "./lib/logger";

export function startSyncWorker() {
  logger.info("Background sync worker disabled (running local-only).");
}
