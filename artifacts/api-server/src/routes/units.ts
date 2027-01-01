import { Router } from "express";
import { db, sqliteClient, unitsTable } from "@workspace/db";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { cleanUnitName, isKilogramName, sameUnitName, startsFractional } from "../lib/units.js";

const router = Router();

async function listUnits() {
  const { rows } = await sqliteClient.execute(`
    SELECT u.id, u.name, u.allows_fractions, (SELECT COUNT(*) FROM products p WHERE TRIM(p.unit) = u.name) AS products
    FROM units u ORDER BY u.id`);
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    allowsFractions: Number(r.allows_fractions) === 1,
    isKilogram: isKilogramName(String(r.name)),
    productCount: Number(r.products),
  }));
}

const badInput = { error: "اكتب اسم الوحدة (30 حرفاً على الأكثر)", code: "INVALID_INPUT" };
const exists = (name: string) => ({ error: `الوحدة «${name}» موجودة من قبل`, code: "UNIT_EXISTS" });

router.get("/units", requireAuth, async (req, res) => {
  try {
    res.json(await listUnits());
  } catch (err) {
    req.log.error({ err }, "List units error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/units", requireAuth, requirePermission("inventory"), async (req, res) => {
  const name = cleanUnitName(req.body?.name);
  const allowsFractions = req.body?.allowsFractions;
  if (!name || (allowsFractions !== undefined && typeof allowsFractions !== "boolean")) {
    res.status(400).json(badInput);
    return;
  }
  try {
    const same = (await listUnits()).find((u) => sameUnitName(u.name, name));
    if (same) { res.status(409).json(exists(same.name)); return; }
    const [unit] = await db
      .insert(unitsTable)
      .values({ name, allowsFractions: allowsFractions ?? startsFractional(name) })
      .returning();
    void logAudit({
      userId: req.user?.userId, username: req.user?.username ?? "نظام",
      action: "unit_added", entityType: "unit", entityId: unit.id, description: `إضافة وحدة قياس: ${name}`,
    });
    res.status(201).json({ ...unit, isKilogram: isKilogramName(name), productCount: 0 });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create unit error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/units/:id", requireAuth, requirePermission("inventory"), async (req, res) => {
  const id = Number(req.params.id);
  const { name: rawName, allowsFractions } = req.body ?? {};
  const name = rawName === undefined ? undefined : cleanUnitName(rawName);
  if (!Number.isInteger(id) || id <= 0 || name === null || (name === undefined && allowsFractions === undefined)
      || (allowsFractions !== undefined && typeof allowsFractions !== "boolean")) {
    res.status(400).json(badInput);
    return;
  }
  try {
    const units = await listUnits();
    const unit = units.find((u) => u.id === id);
    if (!unit) { res.status(404).json({ error: "الوحدة غير موجودة" }); return; }
    const same = name && units.find((u) => u.id !== id && sameUnitName(u.name, name));
    if (same) { res.status(409).json(exists(same.name)); return; }
    if (unit.allowsFractions && allowsFractions === false) {
      // Half a metre left on the shelf could never be sold again
      const { rows } = await sqliteClient.execute({
        sql: "SELECT name, stock FROM products WHERE TRIM(unit) = ? AND ABS(stock - ROUND(stock)) > 1e-6 LIMIT 1",
        args: [unit.name],
      });
      if (rows[0]) {
        res.status(409).json({
          error: `لا يمكن إيقاف الكسور الآن: رصيد «${rows[0].name}» هو ${Number(rows[0].stock)} ${unit.name}`,
          code: "UNIT_HAS_FRACTIONS",
        });
        return;
      }
    }
    const newName = name ?? unit.name;
    // Everything that shows the unit's name follows in the same batch
    await sqliteClient.batch([
      {
        sql: "UPDATE units SET name = ?, allows_fractions = ? WHERE id = ?",
        args: [newName, (allowsFractions ?? unit.allowsFractions) ? 1 : 0, id],
      },
      ...(newName === unit.name ? [] : ["products", "requisition_items", "stocktaking_items"]).map((table) => ({
        sql: `UPDATE ${table} SET unit = ? WHERE TRIM(unit) = ?`,
        args: [newName, unit.name],
      })),
    ], "write");
    void logAudit({
      userId: req.user?.userId, username: req.user?.username ?? "نظام",
      action: "unit_updated", entityType: "unit", entityId: id,
      description: newName === unit.name
        ? `وحدة القياس ${newName}: ${allowsFractions ? "تباع بالكسور" : "تباع بأعداد صحيحة"}`
        : `تغيير اسم وحدة القياس من ${unit.name} إلى ${newName}`,
    });
    res.json((await listUnits()).find((u) => u.id === id));
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Update unit error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/units/:id", requireAuth, requirePermission("inventory"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const unit = (await listUnits()).find((u) => u.id === id);
    if (!unit) { res.status(404).json({ error: "الوحدة غير موجودة" }); return; }
    // Checked and deleted in one step, so a product saved at the same moment cannot lose its unit
    const { rowsAffected } = await sqliteClient.execute({
      sql: `DELETE FROM units WHERE id = ? AND (SELECT COUNT(*) FROM units) > 1
              AND NOT EXISTS (SELECT 1 FROM products p WHERE TRIM(p.unit) = units.name)`,
      args: [id],
    });
    if (!rowsAffected) {
      const count = (await listUnits()).find((u) => u.id === id)?.productCount ?? 0;
      res.status(409).json(count > 0
        ? { error: `الوحدة «${unit.name}» مستخدمة (المنتجات: ${count}). غيّر وحدة هذه المنتجات أولاً، أو غيّر اسم الوحدة.`, code: "UNIT_IN_USE" }
        : { error: "يجب أن تبقى وحدة واحدة على الأقل", code: "LAST_UNIT" });
      return;
    }
    void logAudit({
      userId: req.user?.userId, username: req.user?.username ?? "نظام",
      action: "unit_removed", entityType: "unit", entityId: id, description: `حذف وحدة القياس: ${unit.name}`,
    });
    res.json({ success: true });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Delete unit error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
