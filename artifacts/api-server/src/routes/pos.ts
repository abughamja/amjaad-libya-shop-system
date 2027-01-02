import { Router } from "express";
import { db, productPriceTiersTable, productsTable, parkedSalesTable, customersTable } from "@workspace/db";
import { eq, desc, asc } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { getCurrentRate, lydFromUsd, tierPriceLyd, round2, MAX_AMOUNT } from "../lib/pricing.js";
import { safeIsoString } from "./customers.js";

const router = Router();

/* ── Quantity pricing tiers ── */

const serializeTier = (t: typeof productPriceTiersTable.$inferSelect, rate: number) => ({
  id: t.id,
  productId: t.productId,
  minQty: Number(t.minQty),
  priceUsd: Number(t.priceUsd),
  priceLyd: tierPriceLyd(t, rate),
});

// All tiers, so the POS can apply quantity prices while building the cart
router.get("/price-tiers", requireAuth, async (req, res) => {
  try {
    const rate = await getCurrentRate();
    const rows = await db.select().from(productPriceTiersTable).orderBy(asc(productPriceTiersTable.minQty));
    res.json(rows.map((t) => serializeTier(t, rate)));
  } catch (err) {
    req.log.error({ err }, "List price tiers error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/products/:id/tiers", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const rate = await getCurrentRate();
    const rows = await db
      .select()
      .from(productPriceTiersTable)
      .where(eq(productPriceTiersTable.productId, id))
      .orderBy(asc(productPriceTiersTable.minQty));
    res.json(rows.map((t) => serializeTier(t, rate)));
  } catch (err) {
    req.log.error({ err }, "Get product tiers error");
    res.status(500).json({ error: "Server error" });
  }
});

/**
 * Replace a product's tiers. Each tier is { minQty, priceUsd?, priceLyd? }:
 * with priceUsd the tier follows the dollar rate like the product's own price.
 */
router.put("/products/:id/tiers", requireAuth, requirePermission("inventory"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const raw = Array.isArray(req.body?.tiers) ? req.body.tiers : null;
  if (!raw) {
    res.status(400).json({ error: "tiers مطلوبة" });
    return;
  }
  try {
    const [product] = await db.select().from(productsTable).where(eq(productsTable.id, id));
    if (!product) {
      res.status(404).json({ error: "المنتج غير موجود" });
      return;
    }
    const rate = await getCurrentRate();
    const tiers = [];
    const seen = new Set<number>();
    for (const t of raw) {
      const minQty = Number(t?.minQty);
      const typedUsd = Number(t?.priceUsd) || 0;
      const priceLyd = typedUsd > 0 ? lydFromUsd(typedUsd, rate) : Number(t?.priceLyd) || 0;
      // A quantity price follows the dollar when the item does; left in dinars it would end below the cost
      const priceUsd = typedUsd > 0 ? typedUsd : Number(product.sellPriceUsd) > 0 ? priceLyd / rate : 0;
      if (!(minQty >= 2) || !(priceLyd > 0)) {
        res.status(400).json({ error: "كل شريحة تحتاج كمية دنيا (2 فأكثر) وسعراً أكبر من صفر" });
        return;
      }
      if (seen.has(minQty)) {
        res.status(400).json({ error: `الكمية ${minQty} مكررة في الشرائح` });
        return;
      }
      if (priceLyd >= Number(product.sellPriceLyd)) {
        res.status(400).json({ error: `سعر شريحة ${minQty} (${priceLyd} د.ل) يجب أن يكون أقل من سعر البيع العادي (${product.sellPriceLyd} د.ل)` });
        return;
      }
      if (Number(product.minSellPriceLyd) > 0 && priceLyd < Number(product.minSellPriceLyd)) {
        res.status(400).json({ error: `سعر شريحة ${minQty} أقل من الحد الأدنى للبيع (${product.minSellPriceLyd} د.ل)` });
        return;
      }
      seen.add(minQty);
      tiers.push({ productId: id, minQty, priceUsd, priceLyd });
    }
    await db.batch([
      db.delete(productPriceTiersTable).where(eq(productPriceTiersTable.productId, id)),
      ...tiers.map((t) => db.insert(productPriceTiersTable).values(t)),
    ] as any);
    const rows = await db
      .select()
      .from(productPriceTiersTable)
      .where(eq(productPriceTiersTable.productId, id))
      .orderBy(asc(productPriceTiersTable.minQty));
    res.json(rows.map((t) => serializeTier(t, rate)));
  } catch (err) {
    req.log.error({ err }, "Save product tiers error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ── Parked (held) sales ── */

router.get("/parked-sales", requireAuth, requirePermission("sales"), async (req, res) => {
  try {
    const rows = await db
      .select({
        id: parkedSalesTable.id,
        createdAt: parkedSalesTable.createdAt,
        createdBy: parkedSalesTable.createdBy,
        label: parkedSalesTable.label,
        customerId: parkedSalesTable.customerId,
        customerName: customersTable.name,
        cartJson: parkedSalesTable.cartJson,
        discountMode: parkedSalesTable.discountMode,
        discountValue: parkedSalesTable.discountValue,
      })
      .from(parkedSalesTable)
      .leftJoin(customersTable, eq(parkedSalesTable.customerId, customersTable.id))
      .orderBy(desc(parkedSalesTable.id));
    res.json(
      rows.map(({ cartJson, discountMode, discountValue, ...r }) => {
        let cart: any[] = [];
        try {
          cart = JSON.parse(cartJson);
        } catch {
          cart = [];
        }
        const subtotal = round2(cart.reduce((s, i) => s + Number(i.quantity) * Number(i.unitPriceLyd), 0));
        const discountLyd = round2(discountMode === "pct" ? subtotal * (discountValue / 100) : discountValue);
        return {
          ...r,
          createdAt: safeIsoString(r.createdAt),
          cart,
          discount: discountValue > 0 ? { mode: discountMode, value: discountValue } : null,
          totalLyd: Math.max(0, round2(subtotal - discountLyd)),
        };
      }),
    );
  } catch (err) {
    req.log.error({ err }, "List parked sales error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/parked-sales", requireAuth, requirePermission("sales"), async (req, res) => {
  const cart = Array.isArray(req.body?.cart) ? req.body.cart : [];
  const clean = cart
    .map((i: any) => ({
      productId: Number(i.productId),
      quantity: Number(i.quantity),
      unitPriceLyd: Number(i.unitPriceLyd),
      // A price typed by hand was agreed with the customer; the others follow today's prices when the sale comes back
      ...(typeof i.manualPrice === "boolean" ? { manualPrice: i.manualPrice } : {}),
      // A carton must come back as a carton, not as one piece at the carton price
      ...(Number(i.packagingId) > 0 && Number(i.containedUnits) > 0
        ? { packagingId: Number(i.packagingId), packageName: String(i.packageName ?? "").slice(0, 100), containedUnits: Number(i.containedUnits) }
        : {}),
    }))
    .filter((i: any) => i.productId > 0 && i.quantity > 0 && Number.isFinite(i.unitPriceLyd));
  if (clean.length === 0) {
    res.status(400).json({ error: "السلة فارغة" });
    return;
  }
  // Only kept for when the sale comes back: limits are checked when it is issued, like any other sale
  const discountMode = req.body?.discount?.mode === "pct" ? "pct" : "lyd";
  const discountValue = Number(req.body?.discount?.value ?? 0);
  if (!Number.isFinite(discountValue) || discountValue < 0 || discountValue > (discountMode === "pct" ? 100 : MAX_AMOUNT)) {
    res.status(400).json({ error: "قيمة الخصم غير صالحة" });
    return;
  }
  try {
    const [row] = await db
      .insert(parkedSalesTable)
      .values({
        createdAt: new Date().toISOString(),
        createdByUserId: req.user?.userId ?? null,
        createdBy: req.user?.username ?? "",
        label: String(req.body?.label ?? "").slice(0, 100),
        customerId: Number(req.body?.customerId) > 0 ? Number(req.body.customerId) : null,
        cartJson: JSON.stringify(clean),
        discountMode,
        discountValue,
      })
      .returning();
    res.status(201).json({ id: row.id });
  } catch (err) {
    req.log.error({ err }, "Park sale error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/parked-sales/:id", requireAuth, requirePermission("sales"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    await db.delete(parkedSalesTable).where(eq(parkedSalesTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete parked sale error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
