import { Router } from "express";
import { db } from "@workspace/db";
import {
  suppliersTable,
  supplierPaymentsTable,
  purchasesTable,
  purchaseItemsTable,
  productsTable,
} from "@workspace/db";
import { eq, sql, desc } from "drizzle-orm";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { CreateSupplierBody, AddSupplierPaymentBody } from "@workspace/api-zod";
import { logAudit } from "../audit.js";

const router = Router();

export function safeIsoString(val: any): string {
  try {
    if (!val) return new Date().toISOString();
    if (val instanceof Date) return isNaN(val.getTime()) ? new Date().toISOString() : val.toISOString();
    let str = typeof val === "string" ? val.trim() : String(val).trim();
    if (str.includes(" ") && !str.includes("T")) {
      str = str.replace(" ", "T") + (str.endsWith("Z") ? "" : "Z");
    }
    let num = typeof val === "number" ? val : (!isNaN(Number(val)) && str !== "" && !str.includes("-") && !str.includes(":")) ? Number(val) : null;
    if (num !== null) {
      const d = new Date(num > 1e11 ? num : num * 1000);
      return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    }
    const d = new Date(str);
    return isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  } catch (e) {
    return new Date().toISOString();
  }
}

router.get("/suppliers", requireAuth, async (req, res) => {
  try {
    const suppliers = await db.select().from(suppliersTable);
    const result = await Promise.all(
      suppliers.map(async (s) => {
        const [purResult] = await db
          .select({
            totalLyd: sql<number>`coalesce(sum(total_lyd), 0)`,
            paidLyd: sql<number>`coalesce(sum(paid_lyd), 0)`,
          })
          .from(purchasesTable)
          .where(eq(purchasesTable.supplierId, s.id));
        // Supplier payments are distributed into purchases.paid_lyd when recorded,
        // so they must not be subtracted a second time here.
        const totalDebt = Math.max(
          0,
          Number(purResult.totalLyd ?? 0) - Number(purResult.paidLyd ?? 0),
        );
        return { ...s, totalDebt };
      }),
    );
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "List suppliers error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/suppliers", requireAuth, requirePermission("suppliers", "purchases", "can_manage_suppliers"), async (req, res) => {
  const parsed = CreateSupplierBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [supplier] = await db
      .insert(suppliersTable)
      .values({
        name: parsed.data.name,
        contact: parsed.data.contact ?? null,
      })
      .returning();
    res.status(201).json({ ...supplier, totalDebt: 0 });
  } catch (err) {
    req.log.error({ err }, "Create supplier error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/suppliers/:id", requireAuth, requirePermission("suppliers", "can_manage_suppliers"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = CreateSupplierBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [supplier] = await db
      .update(suppliersTable)
      .set({
        name: parsed.data.name,
        contact: parsed.data.contact ?? null,
      })
      .where(eq(suppliersTable.id, id))
      .returning();
    if (!supplier) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [purRes] = await db
      .select({
        totalLyd: sql<number>`coalesce(sum(total_lyd), 0)`,
        paidLyd: sql<number>`coalesce(sum(paid_lyd), 0)`,
      })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id));
    const totalDebt = Math.max(
      0,
      Number(purRes.totalLyd ?? 0) - Number(purRes.paidLyd ?? 0),
    );
    res.json({ ...supplier, totalDebt });
  } catch (err) {
    req.log.error({ err }, "Update supplier error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/suppliers/:id", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [supplier] = await db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.id, id));
    if (!supplier) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const [purResult] = await db
      .select({
        totalUsd: sql<number>`coalesce(sum(total_usd), 0)`,
        totalLyd: sql<number>`coalesce(sum(total_lyd), 0)`,
        paidUsd: sql<number>`coalesce(sum(paid_usd), 0)`,
        paidLyd: sql<number>`coalesce(sum(paid_lyd), 0)`,
        remainingUsd: sql<number>`coalesce(sum((total_lyd - paid_lyd) / coalesce(nullif(exchange_rate, 0), 7.0)), 0)`,
        count: sql<number>`count(*)`,
      })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id));
    // Supplier payments are already distributed into purchases.paid_lyd, so the
    // purchases table alone is the source of truth for what is still owed.
    const debtLyd = Number(purResult.totalLyd) - Number(purResult.paidLyd);
    const debtUsd = Number(purResult.remainingUsd);
    res.json({
      ...supplier,
      totalPurchasedUsd: Number(purResult.totalUsd),
      totalPurchasedLyd: Number(purResult.totalLyd),
      totalPaidUsd: Number(purResult.totalUsd) - debtUsd,
      totalPaidLyd: Number(purResult.paidLyd),
      debtUsd,
      debtLyd,
      purchaseCount: Number(purResult.count),
    });
  } catch (err) {
    req.log.error({ err }, "Get supplier error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/suppliers/:id/purchases", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const purchases = await db
      .select({
        id: purchasesTable.id,
        createdAt: purchasesTable.createdAt,
        totalUsd: purchasesTable.totalUsd,
        totalLyd: purchasesTable.totalLyd,
        paidUsd: purchasesTable.paidUsd,
        paidLyd: purchasesTable.paidLyd,
        exchangeRate: purchasesTable.exchangeRate,
        returnedLyd: purchasesTable.returnedLyd,
      })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id))
      .orderBy(desc(purchasesTable.createdAt));
    const result = await Promise.all(
      purchases.map(async (p) => {
        const rate = Number(p.exchangeRate || 7.0);
        const items = await db
          .select({
            id: purchaseItemsTable.id,
            productName: productsTable.name,
            quantity: purchaseItemsTable.quantity,
            unitCost: purchaseItemsTable.unitCost,
            costCurrency: purchaseItemsTable.costCurrency,
          })
          .from(purchaseItemsTable)
          .leftJoin(
            productsTable,
            eq(purchaseItemsTable.productId, productsTable.id),
          )
          .where(eq(purchaseItemsTable.purchaseId, p.id));
        return {
          ...p,
          exchangeRate: rate,
          createdAt: safeIsoString(p.createdAt),
          items: items.map((i) => ({
            ...i,
            productName: i.productName ?? "منتج محذوف",
          })),
        };
      }),
    );
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "List supplier purchases error");
    res.status(500).json({ error: "Server error" });
  }
});

router.get("/suppliers/:id/payments", requireAuth, async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const payments = await db
      .select()
      .from(supplierPaymentsTable)
      .where(eq(supplierPaymentsTable.supplierId, id))
      .orderBy(desc(supplierPaymentsTable.createdAt));
    res.json(
      payments.map((p) => ({ ...p, createdAt: safeIsoString(p.createdAt) })),
    );
  } catch (err) {
    req.log.error({ err }, "List supplier payments error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/suppliers/:id", requireAuth, requirePermission("suppliers", "can_manage_suppliers"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  try {
    const [purCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id));
    const [payCount] = await db
      .select({ count: sql<number>`count(*)` })
      .from(supplierPaymentsTable)
      .where(eq(supplierPaymentsTable.supplierId, id));
    if (Number(purCount.count) > 0 || Number(payCount.count) > 0) {
      res.status(400).json({
        error: "لا يمكن حذف مورد لديه مشتريات أو دفعات مسجلة",
      });
      return;
    }
    await db.delete(suppliersTable).where(eq(suppliersTable.id, id));
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete supplier error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/suppliers/:id/payments", requireAuth, requirePermission("suppliers", "can_pay_supplier"), async (req, res) => {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const parsed = AddSupplierPaymentBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  try {
    const [supplier] = await db
      .select()
      .from(suppliersTable)
      .where(eq(suppliersTable.id, id));
    if (!supplier) {
      res.status(404).json({ error: "المورد غير موجود" });
      return;
    }

    // Distribute payment across unpaid purchase invoices (oldest first)
    const unpaidPurchases = await db
      .select({
        id: purchasesTable.id,
        totalLyd: purchasesTable.totalLyd,
        paidLyd: purchasesTable.paidLyd,
        exchangeRate: purchasesTable.exchangeRate,
      })
      .from(purchasesTable)
      .where(eq(purchasesTable.supplierId, id))
      .orderBy(purchasesTable.createdAt);

    const batchOps: any[] = [
      db
        .insert(supplierPaymentsTable)
        .values({
          supplierId: id,
          amountLyd: parsed.data.amountLyd,
          amountUsd: parsed.data.amountUsd,
          paymentMethod: parsed.data.paymentMethod,
          description: parsed.data.description ?? null,
        })
        .returning(),
    ];

    let remaining = Number(parsed.data.amountLyd);
    for (const purchase of unpaidPurchases) {
      if (remaining <= 0.001) break;
      const unpaid = Number(purchase.totalLyd) - Number(purchase.paidLyd);
      if (unpaid <= 0.001) continue;
      const toApply = Math.min(remaining, unpaid);
      const newPaidLyd = Number(purchase.paidLyd) + toApply;
      const rate = Number(purchase.exchangeRate) || 7.0;
      batchOps.push(
        db
          .update(purchasesTable)
          .set({
            paidLyd: newPaidLyd,
            paidUsd: newPaidLyd / rate,
          })
          .where(eq(purchasesTable.id, purchase.id)),
      );
      remaining -= toApply;
    }

    if (remaining > 0.005) {
      batchOps.push(
        db
          .update(suppliersTable)
          .set({ creditLyd: sql`${suppliersTable.creditLyd} + ${remaining}` })
          .where(eq(suppliersTable.id, id)),
      );
    }

    const [insertedPayment] = await db.batch(batchOps as any);
    const payment = (insertedPayment as (typeof supplierPaymentsTable.$inferSelect)[])[0];

    void logAudit({
      userId: req.user?.userId,
      username: req.user?.username ?? "نظام",
      action: "supplier_payment_made",
      entityType: "supplier_payment",
      entityId: payment.id,
      description: `دفعة مسددة للمورد "${supplier.name}" — المبلغ: ${parsed.data.amountLyd.toLocaleString("ar-LY")} د.ل${parsed.data.description ? ` — ${parsed.data.description}` : ""}`,
      metadata: {
        supplierId: id,
        amountLyd: parsed.data.amountLyd,
        amountUsd: parsed.data.amountUsd,
        paymentMethod: parsed.data.paymentMethod,
        creditRemaining: remaining > 0.005 ? remaining : 0,
      },
    });

    res
      .status(201)
      .json({ ...payment, createdAt: safeIsoString(payment.createdAt) });
  } catch (err) {
    req.log.error({ err }, "Add supplier payment error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
