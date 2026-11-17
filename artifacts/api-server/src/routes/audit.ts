import { Router } from "express";
import { db, auditLogsTable } from "@workspace/db";
import { eq, like, and, desc, gte, lt, sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";

const router = Router();

router.get("/audit-logs", requireAuth, requirePermission("reports"), async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 100, 500);
    const offset = parseInt(req.query.offset as string) || 0;
    const action = req.query.action as string | undefined;
    const entityType = req.query.entity_type as string | undefined;
    const from = req.query.from as string | undefined;
    const to = req.query.to as string | undefined;
    const search = req.query.search as string | undefined;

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
        metadata: r.metadata ?? null,
      })),
    });
  } catch (err) {
    req.log.error({ err }, "List audit logs error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
