import { db, auditLogsTable } from "@workspace/db";
import { emitLiveEvent, type LiveEventSeverity } from "./lib/liveBus.js";

export interface AuditEntry {
  userId?: number;
  username: string;
  action: string;
  entityType: string;
  entityId?: number;
  description: string;
  metadata?: Record<string, unknown>;
}

function inferSeverity(action: string): LiveEventSeverity {
  const act = action.toLowerCase();
  if (act.includes("delete") || act.includes("void") || act.includes("restore")) return "critical";
  if (act.includes("return") || act.includes("scrap") || act.includes("override") || act.includes("rate")) return "warning";
  if (act.includes("create") || act.includes("sale") || act.includes("pay") || act.includes("open")) return "success";
  return "info";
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

    const amountVal =
      typeof entry.metadata?.totalLyd === "number"
        ? entry.metadata.totalLyd
        : typeof entry.metadata?.amountLyd === "number"
          ? entry.metadata.amountLyd
          : undefined;

    const rateVal =
      entry.action === "exchange_rate_changed" && typeof entry.metadata?.to === "number"
        ? entry.metadata.to
        : undefined;

    emitLiveEvent({
      type: entry.action,
      severity: inferSeverity(entry.action),
      title: entry.description.slice(0, 72),
      description: entry.description,
      amountLyd: amountVal,
      newUsdRate: rateVal,
      actor: entry.username || "النظام",
      sourceDevice: entry.metadata?.sourceDevice === "mobile" ? "mobile" : "pc",
      entityType: entry.entityType,
      entityId: entry.entityId,
      ownerOnly: entry.entityType === "finance" || entry.entityType === "vault" || entry.entityType === "salary",
    });
  } catch {
    // Audit failures must never break main operations
  }
}
