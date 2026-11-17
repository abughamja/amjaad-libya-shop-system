import fs from "fs";
import path from "path";
import { db, sqliteClient, localDbPath, companySettingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger";

const FILE_PREFIX = "amjaad-backup-";
const CHECK_EVERY_MS = 30 * 60 * 1000;

export interface BackupFile {
  name: string;
  path: string;
  sizeBytes: number;
  createdAt: string;
}

export interface BackupStatus {
  dir: string;
  defaultDir: string;
  keepDays: number;
  lastError: string | null;
  files: BackupFile[];
}

let lastError: string | null = null;
let running = false;

const defaultDir = () => path.join(path.dirname(localDbPath), "backups");

async function backupConfig() {
  const [settings] = await db
    .select({ dir: companySettingsTable.backup_dir, keepDays: companySettingsTable.backup_keep_days })
    .from(companySettingsTable)
    .where(eq(companySettingsTable.id, 1));
  const dir = (settings?.dir ?? "").trim() || defaultDir();
  const keepDays = Number(settings?.keepDays) > 0 ? Number(settings?.keepDays) : 30;
  return { dir, keepDays };
}

/** Local calendar date (the shop's day), e.g. 2026-10-30 */
const localDate = (d = new Date()) => d.toLocaleDateString("en-CA");

function listFiles(dir: string): BackupFile[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => n.startsWith(FILE_PREFIX) && n.endsWith(".sqlite"))
    .map((name) => {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      return { name, path: full, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * Write a consistent copy of the live database. VACUUM INTO takes a snapshot
 * through SQLite itself, so it is safe while the shop keeps selling.
 */
export async function runBackup(reason: "auto" | "manual"): Promise<BackupFile> {
  const { dir, keepDays } = await backupConfig();
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `${FILE_PREFIX}${localDate()}_${stamp}.sqlite`;
  const target = path.join(dir, name);
  await sqliteClient.execute({ sql: "VACUUM INTO ?", args: [target] });
  pruneOld(dir, keepDays);
  lastError = null;
  logger.info({ target, reason }, "Database backup written");
  const stat = fs.statSync(target);
  return { name, path: target, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
}

function pruneOld(dir: string, keepDays: number) {
  const cutoff = Date.now() - keepDays * 86400000;
  for (const f of listFiles(dir)) {
    if (new Date(f.createdAt).getTime() < cutoff) {
      try {
        fs.unlinkSync(f.path);
      } catch {
        // A locked or already-removed file is not worth failing over
      }
    }
  }
}

/** Make today's automatic backup if there isn't one yet. */
async function ensureTodaysBackup() {
  if (running) return;
  running = true;
  try {
    const { dir } = await backupConfig();
    const today = `${FILE_PREFIX}${localDate()}_`;
    if (!listFiles(dir).some((f) => f.name.startsWith(today))) {
      await runBackup("auto");
    }
  } catch (err: any) {
    lastError = String(err?.message ?? err);
    logger.error({ err }, "Automatic backup failed");
  } finally {
    running = false;
  }
}

export function startBackupScheduler() {
  // Shortly after start, then every 30 minutes: covers shops that stay open past midnight
  setTimeout(() => void ensureTodaysBackup(), 15_000);
  setInterval(() => void ensureTodaysBackup(), CHECK_EVERY_MS).unref();
}

export async function getBackupStatus(): Promise<BackupStatus> {
  const { dir, keepDays } = await backupConfig();
  return { dir, defaultDir: defaultDir(), keepDays, lastError, files: listFiles(dir) };
}
