import { db, sqliteClient, posCashMovesTable } from "@workspace/db";
import { normalizePaymentMethod } from "./settlements.js";

// Where money really goes: cash into a drawer or a safe, cards and transfers into their bank account.

const num = (v: unknown) => Number(v ?? 0) || 0;

/** The bank account card, transfer and cheque payments land in, or null when the shop has none. */
export async function bankVaultFor(method: unknown): Promise<number | null> {
  const kind = normalizePaymentMethod(String(method ?? ""));
  if (kind === "CASH") return null;
  const { rows } = await sqliteClient.execute("SELECT id, name FROM vaults WHERE type = 'BANK' ORDER BY id");
  const wanted = kind === "BANK_CARD" ? /بطاق|card/i : /حوال|transfer/i;
  const match = rows.find((v) => wanted.test(String(v.name))) ?? rows[0];
  return match ? num(match.id) : null;
}

export async function isBankVault(id: unknown): Promise<boolean> {
  if (!num(id)) return false;
  const { rows } = await sqliteClient.execute({ sql: "SELECT 1 FROM vaults WHERE id = ? AND type = 'BANK'", args: [num(id)] });
  return rows.length > 0;
}

/** Where a payment goes when nobody chose a vault: its bank account, or the main safe for cash. */
export async function defaultVaultFor(method: unknown): Promise<number> {
  const bank = await bankVaultFor(method);
  if (bank) return bank;
  const { rows } = await sqliteClient.execute("SELECT id FROM vaults WHERE is_default = 1 LIMIT 1");
  return rows.length ? num(rows[0].id) : 1;
}

/** The open shift counting this drawer: the user's own shift first, then the latest one. */
export async function openShiftOn(vaultId: unknown, userId?: number | null): Promise<number | null> {
  const { rows } = await sqliteClient.execute({
    sql: "SELECT id FROM pos_sessions WHERE status = 'opened' AND vault_id = ? ORDER BY cashier_user_id = ? DESC, id DESC LIMIT 1",
    args: [num(vaultId), num(userId)],
  });
  return rows.length ? num(rows[0].id) : null;
}

/**
 * Cash that a document (expense, transfer, cancelled sale...) moves in or out of a drawer while a shift is open
 * on it belongs to that shift's expected cash; without this the cashier would look short or over. Reports count
 * the document itself, so these rows are marked and left out there. Empty when no shift is open on the vault.
 */
export async function shiftMoves(vaultId: unknown, deltaLyd: number, reason: string, userId?: number | null) {
  if (Math.abs(deltaLyd) < 0.005) return [];
  const sessionId = await openShiftOn(vaultId, userId);
  if (!sessionId) return [];
  return [
    db.insert(posCashMovesTable).values({
      sessionId,
      type: deltaLyd > 0 ? "IN" : "OUT",
      amountLyd: Math.round(Math.abs(deltaLyd) * 100) / 100,
      reason,
      userId: userId ?? null,
      createdAt: new Date().toISOString(),
      sourceKind: "document",
    }),
  ];
}

/** The same, for batches written as plain SQL. */
export async function shiftMovesSql(vaultId: unknown, deltaLyd: number, reason: string, userId?: number | null): Promise<{ sql: string; args: any[] }[]> {
  return (await shiftMoves(vaultId, deltaLyd, reason, userId)).map((q) => {
    const { sql, params } = q.toSQL();
    return { sql, args: params as any[] };
  });
}

/**
 * The vaults a day's cash sales went into: the drawers, or the safe itself in a shop that sells without shifts.
 * Money paid out of another vault that day (salaries from the main safe) never was in the cashier's hands.
 */
export async function cashierVaults(date: string, localDateSql: (col: string) => string): Promise<number[]> {
  const { rows } = await sqliteClient.execute({
    sql: `SELECT DISTINCT v.id, v.type FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id JOIN vaults v ON v.id = p.vault_id
          WHERE i.type != 'Proforma' AND v.type != 'BANK' AND ${localDateSql("i.created_at")} = ?`,
    args: [date],
  });
  const tills = rows.filter((v) => v.type === "CASH_TILL");
  const used = tills.length ? tills : rows;
  if (used.length) return used.map((v) => num(v.id));
  return (await sqliteClient.execute("SELECT id FROM vaults WHERE type = 'CASH_TILL'")).rows.map((v) => num(v.id));
}
