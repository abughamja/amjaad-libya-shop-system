import { Router } from "express";
import { db, auditLogsTable } from "@workspace/db";
import { eq, like, and, desc, gte, lt, sql } from "drizzle-orm";
import { canSeeCosts, requireAuth, requirePermission } from "../middlewares/auth.js";
import { clientError } from "../lib/clientErrors.js";

const router = Router();

router.get("/audit-logs", requireAuth, requirePermission("reports"), async (req, res) => {
  try {
    // Query values arrive as a string, or as an array when repeated; only a single string is used
    const text = (v: unknown) => (typeof v === "string" ? v : undefined);
    const limit = Math.max(1, Math.min(parseInt(text(req.query.limit) ?? "") || 100, 500));
    const offset = Math.max(0, parseInt(text(req.query.offset) ?? "") || 0);
    const action = text(req.query.action);
    const entityType = text(req.query.entity_type);
    const from = text(req.query.from);
    const to = text(req.query.to);
    const search = text(req.query.search);
    const isDay = (v: string | undefined) => v === undefined || v === "" || !Number.isNaN(new Date(v).getTime());
    if (!isDay(from) || !isDay(to) || (req.query.from !== undefined && from === undefined) || (req.query.to !== undefined && to === undefined)) {
      res.status(400).json({ error: "التاريخ غير صالح", code: "INVALID_DATE" });
      return;
    }

    const conditions = [];

    if (action) {
      conditions.push(eq(auditLogsTable.action, action));
    }
    if (entityType) {
      conditions.push(eq(auditLogsTable.entityType, entityType));
    }
    if (from) {
      conditions.push(gte(auditLogsTable.createdAt, from));
    }
    if (to) {
      const toDate = new Date(to);
      toDate.setDate(toDate.getDate() + 1);
      const nextDay = toDate.toISOString().slice(0, 10);
      conditions.push(lt(auditLogsTable.createdAt, nextDay));
    }
    if (search) {
      conditions.push(like(auditLogsTable.description, `%${search}%`));
    }

    const whereCond = conditions.length ? and(...conditions) : undefined;

    const logs = await db
      .select()
      .from(auditLogsTable)
      .where(whereCond)
      .orderBy(desc(auditLogsTable.createdAt))
      .limit(limit)
      .offset(offset);

    const [countRow] = await db
      .select({ total: sql<number>`count(*)` })
      .from(auditLogsTable)
      .where(whereCond);

    res.json({
      total: Number(countRow?.total ?? 0),
      logs: logs.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        userId: r.userId,
        username: r.username,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        description: r.description,
        // Stored as JSON text, so hideCosts cannot see the amounts inside it
        metadata: canSeeCosts(req.user) ? r.metadata ?? null : null,
      })),
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "List audit logs error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
