import { Router } from "express";
import {
  db,
  warehousesTable,
  warehouseStockTable,
  stockTransfersTable,
  stockTransferItemsTable,
  productsTable,
} from "@workspace/db";
import { eq, asc, desc, and, inArray, sql } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { logAudit } from "../audit.js";
import { emitLiveEvent } from "../lib/liveBus.js";
import { stockMovement } from "../lib/stockLedger.js";
import {
  resolveWarehouse,
  adjustWarehouseStock,
  syncProductTotalStock,
  getWarehouseStockMap,
  computeProductWarehouseSplit,
  type ProductWarehouseStockDto,
} from "../lib/warehouseStock.js";
import { safeIsoString } from "./customers.js";

const router = Router();

async function generateUniqueWarehouseCode(): Promise<string> {
  const existing = await db.select({ code: warehousesTable.code }).from(warehousesTable);
  const used = new Set(existing.map((w) => String(w.code).toUpperCase()));
  for (let n = existing.length + 1; n <= existing.length + 50; n++) {
    const candidate = `WH-${String(n).padStart(2, "0")}`;
    if (!used.has(candidate)) return candidate;
  }
  while (true) {
    const candidate = `WH-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    if (!used.has(candidate)) return candidate;
  }
}

async function generateUniqueTransferNumber(): Promise<string> {
  const year = new Date().getFullYear();
  while (true) {
    const seq = `${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 90)}`;
    const candidate = `TR-${year}-${seq}`;
    const [exists] = await db
      .select({ id: stockTransfersTable.id })
      .from(stockTransfersTable)
      .where(eq(stockTransfersTable.transferNumber, candidate))
      .limit(1);
    if (!exists) return candidate;
  }
}

async function loadWarehouseSummaries() {
  const warehouses = await db
    .select()
    .from(warehousesTable)
    .orderBy(desc(warehousesTable.isDefault), asc(warehousesTable.id));

  const aggRows = await db
    .select({
      warehouseId: warehouseStockTable.warehouseId,
      productCount: sql<number>`coalesce(sum(case when ${warehouseStockTable.stock} > 0 then 1 else 0 end), 0)`,
      totalUnits: sql<number>`coalesce(sum(${warehouseStockTable.stock}), 0)`,
    })
    .from(warehouseStockTable)
    .groupBy(warehouseStockTable.warehouseId);

  const aggMap = new Map(
    aggRows.map((r) => [
      Number(r.warehouseId),
      {
        productCount: Number(r.productCount || 0),
        totalUnits: Math.round(Number(r.totalUnits || 0) * 1000) / 1000,
      },
    ]),
  );

  return warehouses.map((w) => {
    const stats = aggMap.get(w.id) ?? { productCount: 0, totalUnits: 0 };
    return {
      id: w.id,
      name: w.name,
      code: w.code,
      address: w.address ?? null,
      phone: w.phone ?? null,
      isDefault: Number(w.isDefault) === 1 || w.id === 1,
      isActive: Number(w.isDefault) === 1 || w.id === 1 || Number(w.isActive) === 1,
      productCount: stats.productCount,
      totalUnits: stats.totalUnits,
      createdAt: safeIsoString(w.createdAt),
    };
  });
}

// 1. GET /api/warehouses — list all warehouses with summary
router.get("/warehouses", requireAuth, async (req, res) => {
  try {
    const list = await loadWarehouseSummaries();
    res.json(list);
  } catch (err) {
    req.log.error({ err }, "List warehouses error");
    res.status(500).json({ error: "فشل تحميل قائمة المخازن" });
  }
});

// 2. POST /api/warehouses — create off-site storage
router.post(
  "/warehouses",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    try {
      const name = String(req.body?.name ?? "").trim();
      if (!name) {
        res.status(400).json({ error: "اسم المخزن مطلوب" });
        return;
      }

      const rawCode = String(req.body?.code ?? "").trim().toUpperCase();
      let code: string;
      if (rawCode) {
        const [dup] = await db
          .select({ id: warehousesTable.id })
          .from(warehousesTable)
          .where(eq(warehousesTable.code, rawCode))
          .limit(1);
        if (dup) {
          res.status(409).json({ error: `رمز المخزن "${rawCode}" مستخدم مسبقاً` });
          return;
        }
        code = rawCode;
      } else {
        code = await generateUniqueWarehouseCode();
      }

      const address = req.body?.address !== undefined && req.body?.address !== null
        ? String(req.body.address).trim() || null
        : null;
      const phone = req.body?.phone !== undefined && req.body?.phone !== null
        ? String(req.body.phone).trim() || null
        : null;

      const [created] = await db
        .insert(warehousesTable)
        .values({
          name,
          code,
          address,
          phone,
          isDefault: 0,
          isActive: 1,
          createdAt: new Date().toISOString(),
        })
        .returning();

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "نظام",
        action: "warehouse_created",
        entityType: "warehouse",
        entityId: created.id,
        description: `إنشاء مخزن جديد: "${created.name}" (${created.code})`,
        metadata: { code: created.code, address, phone },
      });

      res.status(201).json({
        id: created.id,
        name: created.name,
        code: created.code,
        address: created.address ?? null,
        phone: created.phone ?? null,
        isDefault: false,
        isActive: true,
        productCount: 0,
        totalUnits: 0,
        createdAt: safeIsoString(created.createdAt),
      });
    } catch (err) {
      req.log.error({ err }, "Create warehouse error");
      res.status(500).json({ error: "فشل إنشاء المخزن" });
    }
  },
);

// 3. GET /api/warehouses/stock-matrix — per-product breakdown across all warehouses
router.get("/warehouses/stock-matrix", requireAuth, async (req, res) => {
  try {
    const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
    const lowOnly = req.query.lowOnly === "true" || req.query.lowOnly === "1";

    const [warehouses, allProducts, allStockRows] = await Promise.all([
      loadWarehouseSummaries(),
      db.select().from(productsTable).orderBy(desc(productsTable.id)),
      db.select().from(warehouseStockTable),
    ]);

    const cellMap = new Map<string, typeof warehouseStockTable.$inferSelect>();
    for (const row of allStockRows) {
      cellMap.set(`${row.warehouseId}:${row.productId}`, row);
    }

    const filteredProducts = allProducts.filter((p) => {
      if (category && category !== "all" && p.category !== category) return false;
      if (search) {
        const matchName = p.name?.toLowerCase().includes(search);
        const matchBarcode = p.barcode?.toLowerCase().includes(search);
        if (!matchName && !matchBarcode) return false;
      }
      return true;
    });

    const items = [];
    for (const p of filteredProducts) {
      const byWarehouse: Record<string, { stock: number; minStock: number; locationRack: string }> = {};
      const entries: ProductWarehouseStockDto[] = [];
      const minStock = Number(p.minStock ?? 5);
      const maxStock = Number(p.maxStock ?? 100);

      for (const w of warehouses) {
        const cell = cellMap.get(`${w.id}:${p.id}`);
        const cellStock = Number(cell?.stock ?? 0);
        const cellMin = Number(cell?.minStock ?? minStock);
        const locationRack = String(cell?.locationRack ?? "");
        byWarehouse[String(w.id)] = {
          stock: cellStock,
          minStock: cellMin,
          locationRack,
        };
        entries.push({
          warehouseId: w.id,
          warehouseName: w.name,
          code: w.code,
          isDefault: w.isDefault,
          isActive: w.isActive,
          stock: cellStock,
          minStock: cellMin,
          maxStock: Number(cell?.maxStock ?? maxStock),
          locationRack,
        });
      }

      const totalStock = Number(p.stock ?? 0);
      const split = computeProductWarehouseSplit(entries, totalStock, minStock);

      if (lowOnly && !split.shopTransferNeeded && !split.supplierReorderNeeded) {
        continue;
      }

      items.push({
        productId: p.id,
        name: p.name,
        barcode: p.barcode ?? null,
        category: p.category,
        unit: p.unit,
        totalStock,
        minStock,
        shopStock: split.shopStock,
        externalStock: split.externalStock,
        shopTransferNeeded: split.shopTransferNeeded,
        supplierReorderNeeded: split.supplierReorderNeeded,
        warehouseAlerts: split.warehouseAlerts,
        byWarehouse,
      });
    }

    res.json({ warehouses, items });
  } catch (err) {
    req.log.error({ err }, "Stock matrix error");
    res.status(500).json({ error: "فشل تحميل مصفوفة المخزون" });
  }
});

// 4. GET /api/warehouses/transfers — transfer history with line items
router.get(
  "/warehouses/transfers",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    try {
      const transfers = await db
        .select()
        .from(stockTransfersTable)
        .orderBy(desc(stockTransfersTable.id));

      const warehouses = await db.select().from(warehousesTable);
      const whNameMap = new Map(warehouses.map((w) => [w.id, w.name]));

      const transferIds = transfers.map((t) => t.id);
      const itemRows = transferIds.length > 0
        ? await db
            .select({
              id: stockTransferItemsTable.id,
              transferId: stockTransferItemsTable.transferId,
              productId: stockTransferItemsTable.productId,
              productName: productsTable.name,
              barcode: productsTable.barcode,
              unit: productsTable.unit,
              quantity: stockTransferItemsTable.quantity,
              unitCostLyd: stockTransferItemsTable.unitCostLyd,
              notes: stockTransferItemsTable.notes,
            })
            .from(stockTransferItemsTable)
            .leftJoin(productsTable, eq(stockTransferItemsTable.productId, productsTable.id))
            .where(inArray(stockTransferItemsTable.transferId, transferIds))
            .orderBy(asc(stockTransferItemsTable.id))
        : [];

      const itemsByTransfer = new Map<number, typeof itemRows>();
      for (const it of itemRows) {
        const list = itemsByTransfer.get(it.transferId) ?? [];
        list.push(it);
        itemsByTransfer.set(it.transferId, list);
      }

      res.json(
        transfers.map((t) => ({
          id: t.id,
          transferNumber: t.transferNumber,
          fromWarehouseId: t.fromWarehouseId,
          fromWarehouseName: whNameMap.get(t.fromWarehouseId) ?? `مخزن #${t.fromWarehouseId}`,
          toWarehouseId: t.toWarehouseId,
          toWarehouseName: whNameMap.get(t.toWarehouseId) ?? `مخزن #${t.toWarehouseId}`,
          status: t.status,
          notes: t.notes,
          dispatchedBy: t.dispatchedBy ?? null,
          dispatchedAt: t.dispatchedAt ? safeIsoString(t.dispatchedAt) : null,
          receivedBy: t.receivedBy ?? null,
          receivedAt: t.receivedAt ? safeIsoString(t.receivedAt) : null,
          createdAt: safeIsoString(t.createdAt),
          items: (itemsByTransfer.get(t.id) ?? []).map((it) => ({
            id: it.id,
            productId: it.productId,
            productName: it.productName ?? "منتج محذوف",
            barcode: it.barcode ?? null,
            unit: it.unit ?? "قطعة",
            quantity: Number(it.quantity),
            unitCostLyd: Number(it.unitCostLyd || 0),
            notes: it.notes ?? "",
          })),
        })),
      );
    } catch (err) {
      req.log.error({ err }, "List stock transfers error");
      res.status(500).json({ error: "فشل تحميل سجل التحويلات المخزنية" });
    }
  },
);

// 5. POST /api/warehouses/transfers — instant 1-step atomic transfer
router.post(
  "/warehouses/transfers",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    try {
      const fromWarehouseId = Number(req.body?.fromWarehouseId);
      const toWarehouseId = Number(req.body?.toWarehouseId);

      if (!Number.isInteger(fromWarehouseId) || !Number.isInteger(toWarehouseId) || fromWarehouseId <= 0 || toWarehouseId <= 0) {
        res.status(400).json({ error: "يرجى اختيار مخزن المصدر ومخزن الوجهة" });
        return;
      }

      if (fromWarehouseId === toWarehouseId) {
        res.status(400).json({ error: "لا يمكن التحويل من وإلى نفس المخزن" });
        return;
      }

      const [fromResolved, toResolved] = await Promise.all([
        resolveWarehouse(fromWarehouseId, { requireActive: true }),
        resolveWarehouse(toWarehouseId, { requireActive: true }),
      ]);
      if ("error" in fromResolved) {
        res.status(fromResolved.status).json({ error: fromResolved.error });
        return;
      }
      if ("error" in toResolved) {
        res.status(toResolved.status).json({ error: toResolved.error });
        return;
      }
      const fromWh = fromResolved.warehouse;
      const toWh = toResolved.warehouse;

      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: "يجب إضافة صنف واحد على الأقل للتحويل" });
        return;
      }

      // Merge duplicate productIds cleanly so every product transfers in a single net line
      const mergedMap = new Map<number, { productId: number; quantity: number; notes: string }>();
      for (const raw of rawItems) {
        const pid = Number(raw?.productId);
        const qty = Number(raw?.quantity);
        if (!Number.isInteger(pid) || pid <= 0 || !Number.isFinite(qty) || qty <= 0) {
          res.status(400).json({ error: "معرف المنتج أو الكمية غير صالحة في أحد بنود التحويل" });
          return;
        }
        const existingLine = mergedMap.get(pid);
        const lineNotes = String(raw?.notes ?? "").trim();
        if (existingLine) {
          existingLine.quantity += qty;
          if (lineNotes && !existingLine.notes) existingLine.notes = lineNotes;
        } else {
          mergedMap.set(pid, { productId: pid, quantity: qty, notes: lineNotes });
        }
      }

      const lines = [...mergedMap.values()];
      const productIds = lines.map((l) => l.productId);
      const products = await db
        .select()
        .from(productsTable)
        .where(inArray(productsTable.id, productIds));
      const productMap = new Map(products.map((p) => [p.id, p]));

      const sourceStockMap = await getWarehouseStockMap(fromWarehouseId, productIds);

      for (const line of lines) {
        const prod = productMap.get(line.productId);
        if (!prod) {
          res.status(404).json({ error: `المنتج رقم #${line.productId} غير موجود` });
          return;
        }
        const availableAtSource = sourceStockMap.get(line.productId) ?? 0;
        if (availableAtSource + 1e-9 < line.quantity) {
          res.status(400).json({
            error: `الرصيد المتوفر من "${prod.name}" في "${fromWh.name}" هو (${availableAtSource} ${prod.unit}) ولا يكفي لتحويل (${line.quantity})`,
            code: "INSUFFICIENT_STOCK",
          });
          return;
        }
      }

      const transferNumber = await generateUniqueTransferNumber();
      const nowIso = new Date().toISOString();
      const username = req.user?.username ?? "نظام";
      const cleanNotes = String(req.body?.notes ?? "").trim();
      const newTransferId = sql`(SELECT MAX(id) FROM stock_transfers)`;

      const [insertedTransfer] = await db.batch([
        db
          .insert(stockTransfersTable)
          .values({
            transferNumber,
            fromWarehouseId,
            toWarehouseId,
            status: "completed",
            notes: cleanNotes,
            dispatchedBy: username,
            dispatchedAt: nowIso,
            receivedBy: username,
            receivedAt: nowIso,
            createdAt: nowIso,
          })
          .returning(),
        ...lines.flatMap((line) => {
          const prod = productMap.get(line.productId)!;
          return [
            db.insert(stockTransferItemsTable).values({
              transferId: newTransferId as unknown as number,
              productId: line.productId,
              quantity: line.quantity,
              unitCostLyd: Number(prod.costLyd || 0),
              notes: line.notes,
            }),
            adjustWarehouseStock(fromWarehouseId, line.productId, -line.quantity),
            adjustWarehouseStock(toWarehouseId, line.productId, line.quantity),
            syncProductTotalStock(line.productId),
            stockMovement({
              productId: line.productId,
              warehouseId: fromWarehouseId,
              change: -line.quantity,
              reason: "transfer_out",
              refType: "stock_transfer",
              refId: newTransferId,
              createdBy: username,
              note: `تحويل صادر إلى ${toWh.name} (${transferNumber})`,
            }),
            stockMovement({
              productId: line.productId,
              warehouseId: toWarehouseId,
              change: line.quantity,
              reason: "transfer_in",
              refType: "stock_transfer",
              refId: newTransferId,
              createdBy: username,
              note: `تحويل وارد من ${fromWh.name} (${transferNumber})`,
            }),
          ];
        }),
      ] as any);

      const createdTransfer = (insertedTransfer as (typeof stockTransfersTable.$inferSelect)[])[0];
      const totalTransferredUnits = lines.reduce((s, l) => s + l.quantity, 0);

      void logAudit({
        userId: req.user?.userId,
        username,
        action: "stock_transfer",
        entityType: "warehouse",
        entityId: createdTransfer.id,
        description: `تحويل مخزني ${transferNumber} من "${fromWh.name}" إلى "${toWh.name}" (${lines.length} أصناف، إجمالي ${totalTransferredUnits} وحدة)`,
        metadata: {
          transferNumber,
          fromWarehouseId,
          toWarehouseId,
          items: lines,
        },
      });

      emitLiveEvent({
        type: "STOCK_TRANSFER",
        severity: "info",
        title: `تحويل مخزني ${transferNumber}`,
        description: `تم تحويل ${lines.length} أصناف من "${fromWh.name}" إلى "${toWh.name}"`,
        actor: username,
        sourceDevice: req.user?.deviceId ? "mobile" : "pc",
        entityType: "stock_transfer",
        entityId: createdTransfer.id,
      });

      const createdItems = await db
        .select({
          id: stockTransferItemsTable.id,
          productId: stockTransferItemsTable.productId,
          productName: productsTable.name,
          barcode: productsTable.barcode,
          unit: productsTable.unit,
          quantity: stockTransferItemsTable.quantity,
          unitCostLyd: stockTransferItemsTable.unitCostLyd,
          notes: stockTransferItemsTable.notes,
        })
        .from(stockTransferItemsTable)
        .leftJoin(productsTable, eq(stockTransferItemsTable.productId, productsTable.id))
        .where(eq(stockTransferItemsTable.transferId, createdTransfer.id))
        .orderBy(asc(stockTransferItemsTable.id));

      res.status(201).json({
        id: createdTransfer.id,
        transferNumber: createdTransfer.transferNumber,
        fromWarehouseId,
        fromWarehouseName: fromWh.name,
        toWarehouseId,
        toWarehouseName: toWh.name,
        status: createdTransfer.status,
        notes: createdTransfer.notes,
        dispatchedBy: createdTransfer.dispatchedBy ?? null,
        dispatchedAt: safeIsoString(createdTransfer.dispatchedAt),
        receivedBy: createdTransfer.receivedBy ?? null,
        receivedAt: safeIsoString(createdTransfer.receivedAt),
        createdAt: safeIsoString(createdTransfer.createdAt),
        items: createdItems.map((it) => ({
          id: it.id,
          productId: it.productId,
          productName: it.productName ?? "منتج",
          barcode: it.barcode ?? null,
          unit: it.unit ?? "قطعة",
          quantity: Number(it.quantity),
          unitCostLyd: Number(it.unitCostLyd || 0),
          notes: it.notes ?? "",
        })),
      });
    } catch (err) {
      req.log.error({ err }, "Create stock transfer error");
      res.status(500).json({ error: "فشل تنفيذ التحويل المخزني" });
    }
  },
);

// 6. PUT /api/warehouses/:id — edit warehouse details (Warehouse #1 stays default & active)
router.put(
  "/warehouses/:id",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    const id = parseInt(req.params.id as string, 10);
    if (isNaN(id) || id <= 0) {
      res.status(400).json({ error: "معرف المخزن غير صالح" });
      return;
    }
    try {
      const [existing] = await db
        .select()
        .from(warehousesTable)
        .where(eq(warehousesTable.id, id));
      if (!existing) {
        res.status(404).json({ error: "المخزن غير موجود" });
        return;
      }

      const isMain = id === 1 || Number(existing.isDefault) === 1;
      if (isMain && (req.body?.isActive === false || req.body?.isActive === 0)) {
        res.status(400).json({ error: "لا يمكن تعطيل المستودع الرئيسي الافتراضي (المحل)" });
        return;
      }

      const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
      if (!name) {
        res.status(400).json({ error: "اسم المخزن مطلوب" });
        return;
      }

      let code = existing.code;
      if (req.body?.code !== undefined) {
        const nextCode = String(req.body.code).trim().toUpperCase();
        if (!nextCode) {
          res.status(400).json({ error: "رمز المخزن غير صالح" });
          return;
        }
        if (nextCode !== existing.code) {
          const [dup] = await db
            .select({ id: warehousesTable.id })
            .from(warehousesTable)
            .where(eq(warehousesTable.code, nextCode))
            .limit(1);
          if (dup && dup.id !== id) {
            res.status(409).json({ error: `رمز المخزن "${nextCode}" مستخدم مسبقاً` });
            return;
          }
          code = nextCode;
        }
      }

      const address = req.body?.address !== undefined
        ? (req.body.address === null ? null : String(req.body.address).trim() || null)
        : existing.address;
      const phone = req.body?.phone !== undefined
        ? (req.body.phone === null ? null : String(req.body.phone).trim() || null)
        : existing.phone;
      const isActive = isMain
        ? 1
        : req.body?.isActive !== undefined
          ? (req.body.isActive ? 1 : 0)
          : existing.isActive;

      const [updated] = await db
        .update(warehousesTable)
        .set({
          name,
          code,
          address,
          phone,
          isDefault: isMain ? 1 : existing.isDefault,
          isActive,
        })
        .where(eq(warehousesTable.id, id))
        .returning();

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "نظام",
        action: "warehouse_updated",
        entityType: "warehouse",
        entityId: id,
        description: `تحديث بيانات المخزن: "${updated.name}" (${updated.code})`,
      });

      const summaries = await loadWarehouseSummaries();
      const summary = summaries.find((w) => w.id === id);
      res.json(
        summary ?? {
          id: updated.id,
          name: updated.name,
          code: updated.code,
          address: updated.address ?? null,
          phone: updated.phone ?? null,
          isDefault: isMain,
          isActive: Number(updated.isActive) === 1,
          productCount: 0,
          totalUnits: 0,
          createdAt: safeIsoString(updated.createdAt),
        },
      );
    } catch (err) {
      req.log.error({ err }, "Update warehouse error");
      res.status(500).json({ error: "فشل تحديث بيانات المخزن" });
    }
  },
);

// 7. PUT /api/warehouses/:id/rack — update locationRack / minStock on (warehouseId, productId)
router.put(
  "/warehouses/:id/rack",
  requireAuth,
  requirePermission("inventory"),
  async (req, res) => {
    const warehouseId = parseInt(req.params.id as string, 10);
    if (isNaN(warehouseId) || warehouseId <= 0) {
      res.status(400).json({ error: "معرف المخزن غير صالح" });
      return;
    }

    try {
      const resolved = await resolveWarehouse(warehouseId, { requireActive: false });
      if ("error" in resolved) {
        res.status(resolved.status).json({ error: resolved.error });
        return;
      }

      const productId = Number(req.body?.productId);
      if (!Number.isInteger(productId) || productId <= 0) {
        res.status(400).json({ error: "معرف المنتج غير صالح" });
        return;
      }

      const [product] = await db
        .select()
        .from(productsTable)
        .where(eq(productsTable.id, productId));
      if (!product) {
        res.status(404).json({ error: "المنتج غير موجود" });
        return;
      }

      const locationRack = String(req.body?.locationRack ?? "").trim().slice(0, 100);
      const hasMinStock =
        req.body?.minStock !== undefined &&
        req.body?.minStock !== null &&
        String(req.body.minStock).trim() !== "";
      const parsedMin = hasMinStock ? Number(req.body.minStock) : undefined;
      if (parsedMin !== undefined && (!Number.isFinite(parsedMin) || parsedMin < 0)) {
        res.status(400).json({ error: "الحد الأدنى للمخزون غير صالح" });
        return;
      }

      const [cell] = await db
        .insert(warehouseStockTable)
        .values({
          warehouseId,
          productId,
          stock: 0,
          minStock: parsedMin ?? Number(product.minStock ?? 5),
          maxStock: Number(product.maxStock ?? 100),
          locationRack,
          updatedAt: sql`CURRENT_TIMESTAMP` as unknown as string,
        })
        .onConflictDoUpdate({
          target: [warehouseStockTable.warehouseId, warehouseStockTable.productId],
          set: {
            locationRack,
            ...(parsedMin !== undefined ? { minStock: parsedMin } : {}),
            updatedAt: sql`CURRENT_TIMESTAMP`,
          },
        })
        .returning();

      res.json({
        success: true,
        warehouseId,
        productId,
        locationRack: cell.locationRack,
        minStock: Number(cell.minStock),
        stock: Number(cell.stock),
      });
    } catch (err) {
      req.log.error({ err }, "Update warehouse rack error");
      res.status(500).json({ error: "فشل تحديث موقع الرف" });
    }
  },
);

export default router;
