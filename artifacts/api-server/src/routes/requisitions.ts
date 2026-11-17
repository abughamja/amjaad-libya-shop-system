import { Router } from "express";
import { db } from "@workspace/db";
import { requisitionsTable, requisitionItemsTable } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { safeIsoString } from "./customers.js";

const router = Router();

router.get("/requisitions", requireAuth, requirePermission("requisitions"), async (req, res) => {
  try {
    const list = await db
      .select()
      .from(requisitionsTable)
      .orderBy(desc(requisitionsTable.createdAt));
    res.json(list.map((r) => ({ ...r, createdAt: safeIsoString(r.createdAt) })));
  } catch (err) {
    req.log.error({ err }, "List requisitions error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/requisitions", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const { title, notes } = req.body as { title: string; notes?: string };
  if (!title?.trim()) {
    res.status(400).json({ error: "العنوان مطلوب" });
    return;
  }
  try {
    const [req_] = await db
      .insert(requisitionsTable)
      .values({ title: title.trim(), notes: notes?.trim() ?? "" })
      .returning();
    res.status(201).json({ ...req_, createdAt: safeIsoString(req_.createdAt) });
  } catch (err) {
    req.log.error({ err }, "Create requisition error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/requisitions/:id", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [req_] = await db
      .select()
      .from(requisitionsTable)
      .where(eq(requisitionsTable.id, id));
    if (!req_) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const items = await db
      .select()
      .from(requisitionItemsTable)
      .where(eq(requisitionItemsTable.requisitionId, id));
    res.json({ ...req_, createdAt: safeIsoString(req_.createdAt), items });
  } catch (err) {
    req.log.error({ err }, "Get requisition error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/requisitions/:id", requireAuth, requirePermission("requisitions"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const { title, notes } = req.body as { title?: string; notes?: string };
  try {
    const [updated] = await db
      .update(requisitionsTable)
      .set({
        ...(title !== undefined ? { title: title.trim() } : {}),
        ...(notes !== undefined ? { notes: notes.trim() } : {}),
      })
      .where(eq(requisitionsTable.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json({ ...updated, createdAt: safeIsoString(updated.createdAt) });
  } catch (err) {
    req.log.error({ err }, "Update requisition error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete(
  "/requisitions/:id",
  requireAuth,
  requirePermission("requisitions"),
  async (req, res) => {
    const id = parseInt(req.params.id as string);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    try {
      await db
        .delete(requisitionItemsTable)
        .where(eq(requisitionItemsTable.requisitionId, id));
      await db.delete(requisitionsTable).where(eq(requisitionsTable.id, id));
      res.json({ success: true });
    } catch (err) {
      req.log.error({ err }, "Delete requisition error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.post(
  "/requisitions/:id/items",
  requireAuth,
  requirePermission("requisitions"),
  async (req, res) => {
    const requisitionId = parseInt(req.params.id as string);
    if (isNaN(requisitionId)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const { name, quantity, unit, notes } = req.body as {
      name: string;
      quantity?: number;
      unit?: string;
      notes?: string;
    };
    if (!name?.trim()) {
      res.status(400).json({ error: "اسم الصنف مطلوب" });
      return;
    }
    try {
      const [item] = await db
        .insert(requisitionItemsTable)
        .values({
          requisitionId,
          name: name.trim(),
          quantity: quantity ?? 1,
          unit: unit ?? "قطعة",
          notes: notes?.trim() ?? "",
        })
        .returning();
      res.status(201).json(item);
    } catch (err) {
      req.log.error({ err }, "Add requisition item error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.put(
  "/requisitions/items/:id",
  requireAuth,
  requirePermission("requisitions"),
  async (req, res) => {
    const id = parseInt(req.params.id as string);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const { name, quantity, unit, notes } = req.body as {
      name?: string;
      quantity?: number;
      unit?: string;
      notes?: string;
    };
    try {
      const [updated] = await db
        .update(requisitionItemsTable)
        .set({
          ...(name !== undefined ? { name: name.trim() } : {}),
          ...(quantity !== undefined ? { quantity } : {}),
          ...(unit !== undefined ? { unit } : {}),
          ...(notes !== undefined ? { notes: notes.trim() } : {}),
        })
        .where(eq(requisitionItemsTable.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      res.json(updated);
    } catch (err) {
      req.log.error({ err }, "Update requisition item error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

router.delete(
  "/requisitions/items/:id",
  requireAuth,
  requirePermission("requisitions"),
  async (req, res) => {
    const id = parseInt(req.params.id as string);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    try {
      await db
        .delete(requisitionItemsTable)
        .where(eq(requisitionItemsTable.id, id));
      res.json({ success: true });
    } catch (err) {
      req.log.error({ err }, "Delete requisition item error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

export default router;
