import { createHash } from "node:crypto";
import type { Request, Response } from "express";
import { db, sqliteClient, writeReceiptsTable } from "@workspace/db";
import type { SQL } from "drizzle-orm";

export type Operation = { operationKey: string; requestHash: string };

// Called AFTER authentication and the route's normal permission checks. A replay
// must match the caller, device, endpoint and body that originally committed.
export async function replayWrite(op: Operation | undefined, res: Response) {
  if (!op) return false;
  const [row] = (await sqliteClient.execute({
    sql: "SELECT request_hash, response_json, status FROM write_receipts WHERE operation_key = ?",
    args: [op.operationKey],
  })).rows;
  if (!row) return false;
  if (row.request_hash !== op.requestHash) {
    res.status(409).json({ code: "OPERATION_CONFLICT", error: "هذا الرقم يخص عملية أخرى. راجع العمليات المحفوظة." });
  } else {
    res.status(Number(row.status)).json(JSON.parse(String(row.response_json)));
  }
  return true;
}

// A null result means the response was already sent. Legacy callers without a
// key get undefined and continue to use the original API.
export async function beginWrite(req: Request, res: Response): Promise<Operation | null | undefined> {
  const key = req.get("Idempotency-Key");
  if (key === undefined) return undefined;
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(key)) {
    res.status(400).json({ code: "INVALID_OPERATION", error: "رقم العملية غير صالح" });
    return null;
  }
  const op = {
    operationKey: [req.user!.userId, req.user!.deviceId ?? "desktop", key].join(":"),
    requestHash: createHash("sha256").update(JSON.stringify([req.path, req.body])).digest("hex"),
  };
  return (await replayWrite(op, res)) ? null : op;
}

// Always insert inside the money batch. A concurrent duplicate causes a unique
// constraint error that rolls the entire second batch back, then replays the first.
export function recordWrite(op: Operation | undefined, status: number, responseJson: SQL | string) {
  return op ? [db.insert(writeReceiptsTable).values({ ...op, status, responseJson })] : [];
}
