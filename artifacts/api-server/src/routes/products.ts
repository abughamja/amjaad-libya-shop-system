import { Router } from "express";
import { db } from "@workspace/db";
import {
  productsTable,
  productPackagingsTable,
  categoriesTable,
  productPriceTiersTable,
  stockMovementsTable,
  invoiceItemsTable,
  purchaseItemsTable,
  stockTransferItemsTable,
  warehouseStockTable,
  warehousesTable,
  companySettingsTable,
} from "@workspace/db";
import { stockMovement } from "../lib/stockLedger.js";
import {
  resolveWarehouse,
  adjustWarehouseStock,
  applyWarehouseStockDelta,
  getAllWarehouseStocksForProducts,
  getWarehouseStockMap,
  type ProductWarehouseStockDto,
} from "../lib/warehouseStock.js";
import { safeIsoString } from "./customers.js";
import { eq, or, and, desc, asc, like, sql } from "drizzle-orm";
import { canSeeCosts, requireAuth, requirePermission } from "../middlewares/auth.js";
import { CreateProductBody, ListProductsQueryParams } from "@workspace/api-zod";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { MAX_AMOUNT } from "../lib/pricing.js";
import { resolveUnit } from "../lib/units.js";

/** Dollar prices keep six decimals: a cheap piece in whole cents would drift away from its dinar price when the dollar moves. */
const exactUsd = (n: number) => Math.round(n * 1e6) / 1e6;

const router = Router();

/** Prices, costs and quantities on a product card: from 0 up to MAX_AMOUNT. */
const inRange = (n: number | null | undefined) => n === null || n === undefined || (Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT);

function generateBarcode(): string {
  const prefix = "200";
  const digits = Array.from({ length: 9 }, () =>
    Math.floor(Math.random() * 10),
  ).join("");
  const body = prefix + digits;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += parseInt(body[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return body + check;
}

async function getUniqueBarcode(requested?: string): Promise<string> {
  if (requested && requested.trim().length > 0) {
    const trimmed = requested.trim();
    const [existsProd] = await db.select({ id: productsTable.id }).from(productsTable).where(eq(productsTable.barcode, trimmed));
    const [existsPkg] = await db.select({ id: productPackagingsTable.id }).from(productPackagingsTable).where(eq(productPackagingsTable.barcode, trimmed));
    if (!existsProd && !existsPkg) return trimmed;
  }
  while (true) {
    const candidate = generateBarcode();
    const [existsProd] = await db.select({ id: productsTable.id }).from(productsTable).where(eq(productsTable.barcode, candidate));
    const [existsPkg] = await db.select({ id: productPackagingsTable.id }).from(productPackagingsTable).where(eq(productPackagingsTable.barcode, candidate));
    if (!existsProd && !existsPkg) return candidate;
  }
}

function toFiniteNumber(val: any, fallback = 0): number {
  if (val === undefined || val === null || val === "") return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function formatProduct(p: any, warehouseStocks: ProductWarehouseStockDto[] = []) {
  if (!p) return p;
  const costLyd = toFiniteNumber(p.costLyd ?? p.cost_lyd, 0);
  const costUsd = toFiniteNumber(p.costUsd ?? p.cost_usd, costLyd > 0 ? costLyd / 7.0 : 0);
  const sellLyd = toFiniteNumber(p.sellPriceLyd ?? p.sell_price_lyd, 0);
  const sellUsd = toFiniteNumber(p.sellPriceUsd ?? p.sell_price_usd, sellLyd > 0 ? sellLyd / 7.0 : 0);
  const minLyd = toFiniteNumber(p.minSellPriceLyd ?? p.min_sell_price_lyd, 0);
  const minUsd = toFiniteNumber(p.minSellPriceUsd ?? p.min_sell_price_usd, minLyd > 0 ? minLyd / 7.0 : 0);

  return {
    ...p,
    cost_price: costLyd,
    costPrice: costLyd,
    cost_price_lyd: costLyd,
    cost_price_usd: costUsd,
    sell_price: sellLyd,
    sellPrice: sellLyd,
    sell_price_lyd: sellLyd,
    sell_price_usd: sellUsd,
    cost_lyd: costLyd,
    cost_usd: costUsd,
    min_sell_price_lyd: minLyd,
    min_sell_price_usd: minUsd,
    parent_product_id: p.parentProductId ?? p.parent_product_id ?? null,
    parentProductId: p.parentProductId ?? p.parent_product_id ?? null,
    package_size: p.packageSize ?? p.package_size ?? null,
    packageSize: p.packageSize ?? p.package_size ?? null,
    warehouseStocks,
  };
}

router.get("/products", requireAuth, async (req, res) => {
  const parsed = ListProductsQueryParams.safeParse(req.query);
  const search = parsed.success ? parsed.data.search : (typeof req.query.search === "string" ? req.query.search : undefined);
  const category = parsed.success ? parsed.data.category : (typeof req.query.category === "string" ? req.query.category : undefined);

  try {
    const conditions = [];
    if (search && search.trim() !== "") {
      conditions.push(
        or(
          like(productsTable.name, `%${search.trim()}%`),
          like(productsTable.barcode, `%${search.trim()}%`),
        ),
      );
    }
    if (category && category.trim() !== "") {
      conditions.push(eq(productsTable.category, category.trim()));
    }

    const whereClause = conditions.length === 1 ? conditions[0] : conditions.length > 1 ? and(...conditions) : undefined;
    const products = await db
      .select()
      .from(productsTable)
      .where(whereClause)
      .orderBy(desc(productsTable.id));

    const { byProduct } = await getAllWarehouseStocksForProducts(products.map((p) => p.id));
    res.json(products.map((p) => formatProduct(p, byProduct.get(p.id) ?? [])));
  } catch (err) {
    req.log.error({ err }, "List products error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/products", requireAuth, requirePermission("inventory", "can_create_product"), async (req, res) => {
  try {
    const name = String(req.body.name || req.body.productName || req.body.title || "").trim();
    const category = String(req.body.category || req.body.categoryName || "عام").trim();
    if (!name) {
      res.status(400).json({ error: "اسم المنتج مطلوب" });
      return;
    }
    const inputBarcode = req.body.barcode ? String(req.body.barcode).trim() : "";
    let barcode: string;
    if (inputBarcode.length > 0) {
      // Check if requested barcode is already taken by product or packaging
      const [existingWithBarcode] = await db
        .select()
        .from(productsTable)
        .where(eq(productsTable.barcode, inputBarcode));
      if (existingWithBarcode) {
        res.status(409).json({ error: `الباركود ${inputBarcode} مستخدم مسبقاً للمنتج "${existingWithBarcode.name}"` });
        return;
      }
      const [existingPkg] = await db
        .select()
        .from(productPackagingsTable)
        .where(eq(productPackagingsTable.barcode, inputBarcode));
      if (existingPkg) {
        res.status(409).json({ error: `الباركود ${inputBarcode} مستخدم مسبقاً لعبوة تغليف (${existingPkg.packageName})` });
        return;
      }
      barcode = inputBarcode;
    } else {
      barcode = await getUniqueBarcode();
    }

    const costLyd = toFiniteNumber(req.body.costLyd ?? req.body.cost_price_lyd ?? req.body.cost_price ?? req.body.cost ?? req.body.unitCost, 0);
    const costUsd = toFiniteNumber(req.body.costUsd ?? req.body.cost_price_usd ?? req.body.cost_usd, costLyd > 0 ? costLyd / 7.0 : 0);
    const sellPriceLyd = toFiniteNumber(req.body.sellPriceLyd ?? req.body.sell_price_lyd ?? req.body.sell_price ?? req.body.sellPrice ?? req.body.price, costLyd > 0 ? costLyd * 1.3 : 0);
    const sellPriceUsd = toFiniteNumber(req.body.sellPriceUsd ?? req.body.sell_price_usd, sellPriceLyd > 0 ? sellPriceLyd / 7.0 : 0);
    const minSellPriceLyd = toFiniteNumber(req.body.minSellPriceLyd ?? req.body.min_sell_price_lyd ?? req.body.min_sell_price, 0);
    const minSellPriceUsd = toFiniteNumber(req.body.minSellPriceUsd ?? req.body.min_sell_price_usd, minSellPriceLyd > 0 ? minSellPriceLyd / 7.0 : 0);
    const stock = toFiniteNumber(req.body.stock ?? req.body.quantity, 0);
    const minStock = toFiniteNumber(req.body.minStock ?? req.body.min_stock, 5);
    const unit = await resolveUnit(req.body.unit);
    if (!unit) {
      res.status(400).json({ error: "وحدة القياس غير صالحة", code: "INVALID_INPUT" });
      return;
    }
    const costCurrency = String(req.body.costCurrency || req.body.cost_currency || (costUsd > 0 ? "USD" : "LYD"));
    const preferredSupplierId = req.body.preferredSupplierId ? Number(req.body.preferredSupplierId) : null;
    const maxStock = req.body.maxStock !== undefined ? toFiniteNumber(req.body.maxStock, minStock * 3) : null;
    const reorderMultiple = req.body.reorderMultiple !== undefined ? toFiniteNumber(req.body.reorderMultiple, 1) : 1;
    // Opening stock cannot be negative (warehouse stock never goes below 0, so products.stock and
    // the warehouses would disagree), and no price or quantity may be absurd
    if (![costLyd, costUsd, sellPriceLyd, sellPriceUsd, minSellPriceLyd, minSellPriceUsd, stock, minStock, maxStock, reorderMultiple].every(inRange)) {
      res.status(400).json({ error: "قيمة السعر أو الكمية غير صالحة (لا يُقبل رصيد سالب)", code: "INVALID_INPUT" });
      return;
    }

    const whResolved = await resolveWarehouse(req.body.warehouseId, { requireActive: true });
    if ("error" in whResolved) {
      res.status(whResolved.status).json({ error: whResolved.error });
      return;
    }
    const targetWarehouseId = whResolved.warehouse.id;
    const newProductId = sql`(SELECT MAX(id) FROM products)`;

    const [inserted] = await db.batch([
      db
        .insert(productsTable)
        .values({
          name,
          category,
          unit,
          barcode,
          costUsd,
          costLyd,
          costCurrency,
          sellPriceLyd,
          sellPriceUsd,
          minSellPriceLyd,
          minSellPriceUsd,
          stock,
          minStock,
          preferredSupplierId,
          maxStock,
          reorderMultiple,
        })
        .returning(),
      adjustWarehouseStock(targetWarehouseId, newProductId, stock, { minStock, maxStock }),
      // Opening balance in the stock history
      stockMovement({
        productId: newProductId,
        warehouseId: targetWarehouseId,
        change: stock,
        reason: "opening",
        refType: "product",
        createdBy: req.user?.username,
      }),
    ] as any);
    const product = (inserted as (typeof productsTable.$inferSelect)[])[0];
    const { byProduct } = await getAllWarehouseStocksForProducts([product.id]);
    res.status(201).json(formatProduct(product, byProduct.get(product.id) ?? []));
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create product error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/products/generate-barcode", requireAuth, async (req, res) => {
  try {
    const barcode = await getUniqueBarcode();
    res.json({ barcode });
  } catch (err) {
    req.log.error({ err }, "Generate unique barcode error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/products/:id", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [product] = await db
      .select()
      .from(productsTable)
      .where(eq(productsTable.id, id));
    if (!product) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const { byProduct } = await getAllWarehouseStocksForProducts([id]);
    res.json(formatProduct(product, byProduct.get(id) ?? []));
  } catch (err) {
    req.log.error({ err }, "Get product error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/products/:id", requireAuth, requirePermission("inventory", "can_edit_product"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [existing] = await db
      .select()
      .from(productsTable)
      .where(eq(productsTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    const name = String(req.body.name ?? existing.name).trim();
    const category = String(req.body.category ?? existing.category).trim();
    // Empty barcode is stored as NULL: the column is UNIQUE, so two "" values would collide
    const rawBarcode = req.body.barcode !== undefined ? String(req.body.barcode ?? "").trim() : existing.barcode;
    const barcode = rawBarcode ? rawBarcode : null;
    if (barcode && barcode !== existing.barcode) {
      const [dup] = await db
        .select({ id: productsTable.id, name: productsTable.name })
        .from(productsTable)
        .where(eq(productsTable.barcode, barcode));
      if (dup && dup.id !== id) {
        res.status(409).json({ error: `الباركود ${barcode} مستخدم مسبقاً للمنتج "${dup.name}"` });
        return;
      }
      const [existingPkg] = await db
        .select()
        .from(productPackagingsTable)
        .where(eq(productPackagingsTable.barcode, barcode));
      if (existingPkg) {
        res.status(409).json({ error: `الباركود ${barcode} مستخدم مسبقاً لعبوة تغليف (${existingPkg.packageName})` });
        return;
      }
    }
    // Whoever cannot see the cost cannot change it either: their form has no real cost to send back
    const costBody = canSeeCosts(req.user) ? req.body : {};
    const costLyd = toFiniteNumber(costBody.costLyd ?? costBody.cost_price, existing.costLyd);
    const costUsd = toFiniteNumber(costBody.costUsd ?? costBody.cost_usd, existing.costUsd);
    const sellPriceLyd = toFiniteNumber(req.body.sellPriceLyd ?? req.body.sell_price, existing.sellPriceLyd);
    const sellPriceUsd = toFiniteNumber(req.body.sellPriceUsd ?? req.body.sell_price_usd, existing.sellPriceUsd);
    const minSellPriceLyd = toFiniteNumber(req.body.minSellPriceLyd ?? req.body.min_sell_price, existing.minSellPriceLyd);
    const minSellPriceUsd = toFiniteNumber(req.body.minSellPriceUsd, existing.minSellPriceUsd);
    const stock = toFiniteNumber(req.body.stock ?? req.body.quantity, existing.stock);
    const minStock = toFiniteNumber(req.body.minStock ?? req.body.min_stock, existing.minStock);
    const unit = req.body.unit === undefined || req.body.unit === existing.unit ? existing.unit : await resolveUnit(req.body.unit);
    if (!unit) {
      res.status(400).json({ error: "وحدة القياس غير صالحة", code: "INVALID_INPUT" });
      return;
    }
    const costCurrency = String(costBody.costCurrency ?? existing.costCurrency ?? "LYD");
    const preferredSupplierId = req.body.preferredSupplierId !== undefined
      ? (req.body.preferredSupplierId ? Number(req.body.preferredSupplierId) : null)
      : (existing as any).preferredSupplierId;
    const maxStock = req.body.maxStock !== undefined
      ? toFiniteNumber(req.body.maxStock, null as any)
      : (existing as any).maxStock;
    const reorderMultiple = req.body.reorderMultiple !== undefined
      ? toFiniteNumber(req.body.reorderMultiple, 1)
      : (existing as any).reorderMultiple;

    // Only values being changed are checked, so a product with older out-of-range data can still be edited
    const changedOutOfRange = ([
      [costLyd, existing.costLyd], [costUsd, existing.costUsd],
      [sellPriceLyd, existing.sellPriceLyd], [sellPriceUsd, existing.sellPriceUsd],
      [minSellPriceLyd, existing.minSellPriceLyd], [minSellPriceUsd, existing.minSellPriceUsd],
      [stock, existing.stock], [minStock, existing.minStock],
      [maxStock, (existing as any).maxStock], [reorderMultiple, (existing as any).reorderMultiple],
    ] as [number | null, unknown][]).some(([n, old]) => n !== old && !inRange(n));
    if (changedOutOfRange) {
      res.status(400).json({ error: "قيمة السعر أو الكمية غير صالحة (لا يُقبل رصيد سالب)", code: "INVALID_INPUT" });
      return;
    }

    const stockChange = stock - Number(existing.stock);
    const hasStockEdit = Math.abs(stockChange) > 1e-9;
    let targetWarehouseId = 1;
    if (hasStockEdit) {
      const whResolved = await resolveWarehouse(req.body.warehouseId, { requireActive: false });
      if ("error" in whResolved) {
        res.status(whResolved.status).json({ error: whResolved.error });
        return;
      }
      targetWarehouseId = whResolved.warehouse.id;
    }

    const baseFields = {
      name,
      category,
      unit,
      barcode,
      costUsd,
      costLyd,
      costCurrency,
      sellPriceLyd,
      sellPriceUsd,
      minSellPriceLyd,
      minSellPriceUsd,
      minStock,
      preferredSupplierId,
      maxStock,
      reorderMultiple,
    };

    if (hasStockEdit) {
      await db.batch([
        ...applyWarehouseStockDelta({
          warehouseId: targetWarehouseId,
          productId: id,
          delta: stockChange,
          extraProductFields: baseFields,
          reason: "manual_edit",
          refType: "product",
          refId: id,
          createdBy: req.user?.username,
          note: `تعديل يدوي من ${existing.stock} إلى ${stock}`,
        }),
      ] as any);
    } else {
      await db
        .update(productsTable)
        .set(baseFields)
        .where(eq(productsTable.id, id));
    }

    const [product] = await db.select().from(productsTable).where(eq(productsTable.id, id));
    const { byProduct } = await getAllWarehouseStocksForProducts([id]);
    res.json(formatProduct(product, byProduct.get(id) ?? []));
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Update product error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/products/:id", requireAuth, requirePermission("inventory", "can_delete_product"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [existing] = await db
      .select()
      .from(productsTable)
      .where(eq(productsTable.id, id));
    if (!existing) {
      res.status(404).json({ error: "المنتج غير موجود" });
      return;
    }

    const [saleCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(invoiceItemsTable)
      .where(eq(invoiceItemsTable.productId, id));
    const [purchaseCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(purchaseItemsTable)
      .where(eq(purchaseItemsTable.productId, id));
    const [transferCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(stockTransferItemsTable)
      .where(eq(stockTransferItemsTable.productId, id));

    if (Number(saleCount.count) > 0 || Number(purchaseCount.count) > 0 || Number(transferCount.count) > 0) {
      res.status(400).json({
        error: "لا يمكن حذف منتج لديه فواتير بيع أو شراء أو تحويلات مخزنية مسجلة في النظام حفاظاً على سلامة الحسابات والتقارير",
      });
      return;
    }

    await db.batch([
      db.delete(stockMovementsTable).where(eq(stockMovementsTable.productId, id)),
      db.delete(productPriceTiersTable).where(eq(productPriceTiersTable.productId, id)),
      db.delete(warehouseStockTable).where(eq(warehouseStockTable.productId, id)),
      db.delete(productsTable).where(eq(productsTable.id, id)),
    ]);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "product_deleted",
      entityType: "product",
      entityId: id,
      description: `حذف المنتج: "${existing.name}" (الباركود: ${existing.barcode ?? "بدون باركود"})`,
      metadata: { name: existing.name, barcode: existing.barcode, category: existing.category },
    });

    res.json({ success: true });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Delete product error");
    res.status(500).json({ error: "Server error" });
  }
});

// Stock movement history of one product, oldest first, with a running balance
router.get("/products/:id/movements", requireAuth, requirePermission("inventory", "reports", "purchases"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [product] = await db.select().from(productsTable).where(eq(productsTable.id, id));
    if (!product) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [rows, warehouses] = await Promise.all([
      db
        .select()
        .from(stockMovementsTable)
        .where(eq(stockMovementsTable.productId, id))
        .orderBy(asc(stockMovementsTable.id)),
      db.select().from(warehousesTable),
    ]);
    const whMap = new Map(warehouses.map((w) => [w.id, w.name]));
    res.json({
      productId: id,
      name: product.name,
      unit: product.unit,
      currentStock: Number(product.stock),
      movements: rows.map((m) => ({
        ...m,
        warehouseId: Number(m.warehouseId || 1),
        warehouseName: whMap.get(Number(m.warehouseId || 1)) ?? "المستودع الرئيسي",
        change: Number(m.change),
        stockAfter: Number(m.stockAfter),
        createdAt: safeIsoString(m.createdAt),
      })),
    });
  } catch (err) {
    req.log.error({ err }, "Stock movements error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/products/:id/unpack-info", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [parent] = await db.select().from(productsTable).where(eq(productsTable.id, id));
    if (!parent) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    // Find child linked product if any
    const [child] = await db
      .select()
      .from(productsTable)
      .where(eq(productsTable.parentProductId, id));

    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    const usdRate = Number(settings?.usd_exchange_rate) || 7.0;
    const suggestedBarcode = child?.barcode || (await getUniqueBarcode());
    const { byProduct } = await getAllWarehouseStocksForProducts(
      child ? [parent.id, child.id] : [parent.id],
    );

    res.json({
      parent: formatProduct(parent, byProduct.get(parent.id) ?? []),
      child: child ? formatProduct(child, byProduct.get(child.id) ?? []) : null,
      suggestedBarcode,
      usdRate,
    });
  } catch (err) {
    req.log.error({ err }, "Get unpack-info error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/products/:id/unpack", requireAuth, requirePermission("inventory", "can_unpack_package"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [parent] = await db.select().from(productsTable).where(eq(productsTable.id, id));
    if (!parent) {
      res.status(404).json({ error: "المنتج غير موجود" });
      return;
    }

    const packagesCount = Math.max(0, toFiniteNumber(req.body.packagesCount, 1));
    if (packagesCount <= 0) {
      res.status(400).json({ error: "يجب تحديد عدد علب أكبر من صفر" });
      return;
    }

    const whResolved = await resolveWarehouse(req.body.warehouseId, { requireActive: true });
    if ("error" in whResolved) {
      res.status(whResolved.status).json({ error: whResolved.error });
      return;
    }
    const targetWarehouseId = whResolved.warehouse.id;
    const targetWhName = whResolved.warehouse.name;

    const whStockMap = await getWarehouseStockMap(targetWarehouseId, [parent.id]);
    const parentWhStock = whStockMap.get(parent.id) ?? 0;

    if (parentWhStock + 1e-9 < packagesCount) {
      res.status(400).json({
        error: `المخزون المتوفر في "${targetWhName}" (${parentWhStock} ${parent.unit}) لا يكفي لفتح ${packagesCount} علبة`,
        code: "INSUFFICIENT_STOCK",
      });
      return;
    }

    const piecesPerPackage = Math.max(0, toFiniteNumber(req.body.piecesPerPackage, parent.packageSize || 0));
    if (piecesPerPackage <= 0) {
      res.status(400).json({ error: "يجب تحديد عدد القطع داخل العلبة" });
      return;
    }
    const totalPieces = packagesCount * piecesPerPackage;
    if (!inRange(totalPieces)) {
      res.status(400).json({ error: "عدد القطع غير صالح", code: "INVALID_QUANTITY" });
      return;
    }
    if (![req.body.childName, req.body.childUnit, req.body.childBarcode].every((v) => v === undefined || v === null || typeof v === "string")) {
      res.status(400).json({ error: "بيانات صنف التجزئة غير صالحة", code: "INVALID_INPUT" });
      return;
    }

    const [settings] = await db.select().from(companySettingsTable).where(eq(companySettingsTable.id, 1));
    const usdRate = Number(settings?.usd_exchange_rate) || 7.0;

    const childName = (req.body.childName || `${parent.name} (بالقطعة)`).trim();
    const childUnit = await resolveUnit(req.body.childUnit);
    if (!childUnit) {
      res.status(400).json({ error: "وحدة القياس غير صالحة", code: "INVALID_INPUT" });
      return;
    }

    // Default calculated prices:
    const defaultPieceSellLyd = piecesPerPackage > 0 ? parent.sellPriceLyd / piecesPerPackage : 0;
    const defaultPieceCostLyd = piecesPerPackage > 0 ? parent.costLyd / piecesPerPackage : 0;

    const piecePriceLyd = Math.max(0, toFiniteNumber(req.body.piecePriceLyd, defaultPieceSellLyd));
    const piecePriceUsd = Math.max(0, toFiniteNumber(req.body.piecePriceUsd, usdRate > 0 ? piecePriceLyd / usdRate : 0));
    const costBody = canSeeCosts(req.user) ? req.body : {};
    const pieceCostLyd = Math.max(0, toFiniteNumber(costBody.pieceCostLyd, defaultPieceCostLyd));
    const pieceCostUsd = Math.max(0, toFiniteNumber(costBody.pieceCostUsd, usdRate > 0 ? pieceCostLyd / usdRate : 0));

    // Find child linked product or create it
    let [child] = await db
      .select()
      .from(productsTable)
      .where(eq(productsTable.parentProductId, parent.id));

    if (!child) {
      const childBarcode = await getUniqueBarcode(req.body.childBarcode);
      const [newChild] = await db
        .insert(productsTable)
        .values({
          name: childName,
          category: parent.category,
          unit: childUnit,
          barcode: childBarcode,
          costLyd: Math.round(pieceCostLyd * 100) / 100,
          costUsd: exactUsd(pieceCostUsd),
          costCurrency: parent.costCurrency || "USD",
          sellPriceLyd: Math.round(piecePriceLyd * 100) / 100,
          sellPriceUsd: exactUsd(piecePriceUsd),
          minSellPriceLyd: 0,
          minSellPriceUsd: 0,
          stock: 0,
          minStock: 5,
          parentProductId: parent.id,
          packageSize: piecesPerPackage,
        })
        .returning();
      child = newChild;
    } else if (!child.barcode) {
      const assignedBarcode = await getUniqueBarcode(req.body.childBarcode);
      await db
        .update(productsTable)
        .set({ barcode: assignedBarcode })
        .where(eq(productsTable.id, child.id));
      child.barcode = assignedBarcode;
    }

    if (!child) {
      res.status(500).json({ error: "فشل إنشاء أو تحديد صنف التجزئة" });
      return;
    }

    // Atomic execution of unpack in target warehouse
    await db.batch([
      ...applyWarehouseStockDelta({
        warehouseId: targetWarehouseId,
        productId: parent.id,
        delta: -packagesCount,
        extraProductFields: { packageSize: piecesPerPackage },
        reason: "unpack",
        refType: "product",
        refId: child.id,
        createdBy: req.user?.username || "admin",
        note: `فتح ${packagesCount} ${parent.unit} وتجزئة إلى: ${child.name} (${targetWhName})`,
      }),
      ...applyWarehouseStockDelta({
        warehouseId: targetWarehouseId,
        productId: child.id,
        delta: totalPieces,
        extraProductFields: {
          sellPriceLyd: Math.round(piecePriceLyd * 100) / 100,
          sellPriceUsd: exactUsd(piecePriceUsd),
          costLyd: Math.round(pieceCostLyd * 100) / 100,
          costUsd: exactUsd(pieceCostUsd),
        },
        reason: "unpack",
        refType: "product",
        refId: parent.id,
        createdBy: req.user?.username || "admin",
        note: `ناتج فتح ${packagesCount} ${parent.unit} من: ${parent.name} (${targetWhName})`,
      }),
    ] as any);

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username || "admin",
      action: "UNPACK_PRODUCT",
      entityType: "product",
      entityId: parent.id,
      description: `فتح ${packagesCount} ${parent.unit} من [${parent.name}] إلى ${totalPieces} ${child.unit} في [${child.name}] (${targetWhName})`,
      metadata: {
        warehouseId: targetWarehouseId,
        parentId: parent.id,
        childId: child.id,
        packagesOpened: packagesCount,
        piecesAdded: totalPieces,
        piecePriceLyd,
      },
    });

    const [updatedParent] = await db.select().from(productsTable).where(eq(productsTable.id, parent.id));
    const [updatedChild] = await db.select().from(productsTable).where(eq(productsTable.id, child.id));
    const { byProduct } = await getAllWarehouseStocksForProducts([parent.id, child.id]);

    res.json({
      success: true,
      warehouseId: targetWarehouseId,
      parent: formatProduct(updatedParent, byProduct.get(parent.id) ?? []),
      child: formatProduct(updatedChild, byProduct.get(child.id) ?? []),
      packagesOpened: packagesCount,
      piecesAdded: totalPieces,
    });
  } catch (err: any) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Unpack product error");
    res.status(500).json({ error: "Server error during unpack" });
  }
});

router.get("/categories", requireAuth, async (req, res) => {
  try {
    const cats = await db.select().from(categoriesTable);
    res.json(cats);
  } catch (err) {
    req.log.error({ err }, "List categories error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/categories", requireAuth, requirePermission("inventory"), async (req, res) => {
  const { name } = req.body ?? {};
  if (typeof name !== "string" || !name.trim()) {
    res.status(400).json({ error: "Name required" });
    return;
  }
  try {
    const [cat] = await db.insert(categoriesTable).values({ name: name.trim() }).returning();
    res.status(201).json(cat);
  } catch (err) {
    // A name that already exists comes back as 409 DUPLICATE
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create category error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/categories/:id", requireAuth, requirePermission("inventory"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    await db.delete(categoriesTable).where(eq(categoriesTable.id, id));
    res.json({ success: true });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Delete category error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
