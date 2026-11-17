import { db, auditLogsTable } from "@workspace/db";

export interface AuditEntry {
  userId?: number;
  username: string;
  action: string;
  entityType: string;
  entityId?: number;
  description: string;
  metadata?: Record<string, unknown>;
}

export async function logAudit(entry: AuditEntry): Promise<void> {
  try {
    await db.insert(auditLogsTable).values({
      userId: entry.userId ?? null,
      username: entry.username,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      description: entry.description,
      metadata: entry.metadata ? JSON.stringify(entry.metadata) : null,
    });
  } catch {
    // Audit failures must never break main operations
  }
}
