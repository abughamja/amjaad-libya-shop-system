import { Router } from "express";
import { sqliteClient } from "@workspace/db";
import { requireAuth, requirePermission } from "../middlewares/auth.js";
import { logAudit } from "../audit.js";
import { clientError } from "../lib/clientErrors.js";
import { MAX_AMOUNT } from "../lib/pricing.js";
import { today } from "../lib/sqlDates.js";
import { shiftMovesSql } from "../lib/vaults.js";

const router = Router();

/** Optional text field: absent/null is fine, anything else must be a string. */
const isOptionalText = (v: unknown) => v === undefined || v === null || typeof v === "string";
/** Payroll month "YYYY-MM" with a real month number. */
const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
/** A money amount typed into the payroll screens: a finite number from 0 up to MAX_AMOUNT. */
const isAmount = (n: number) => Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT;
const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
/**
 * When advances and deductions are larger than what the month pays, the part not covered is
 * carried into the next month as a pending deduction. Its note ends with the payslip number it
 * came from ("<prefix><paymentId>)"), which is how deleting that payslip finds and removes it.
 */
const carryNotePrefix = (month: string) => `رصيد مرحّل غير مغطى من راتب شهر ${month} (قسيمة #`;

const query = async (sqlText: string, params: any[] = []) => {
  const cleaned = sqlText
    .replace(/::date/gi, '')
    .replace(/::int/gi, '')
    .replace(/::text/gi, '');

  const expandedArgs: any[] = [];
  const sqliteSql = cleaned.replace(/\$([0-9]+)/gi, (_, idx) => {
    const i = Number(idx) - 1;
    expandedArgs.push(params[i] !== undefined ? params[i] : null);
    return "?";
  });

  const finalArgs = expandedArgs.length > 0 ? expandedArgs : params;
  return await sqliteClient.execute({ sql: sqliteSql, args: finalArgs });
};


/* ── List employees ── */
router.get(
  "/salaries/employees",
  requireAuth,
  requirePermission("salaries", "can_manage_employees"),
  async (req, res) => {
    try {
      const result = await query(`
      SELECT e.*,
             COALESCE(p.paid_count, 0)::int AS paid_months_count,
             COALESCE(p.paid_total, 0) AS total_paid_lyd
      FROM employees e
      LEFT JOIN (
        SELECT employee_id,
               COUNT(*)::int AS paid_count,
               SUM(amount_lyd) AS paid_total
        FROM salary_payments GROUP BY employee_id
      ) p ON p.employee_id = e.id
      ORDER BY e.is_active DESC, e.name
    `);
      res.json(
        result.rows.map((r: any) => ({
          id: r.id,
          name: r.name,
          position: r.position,
          phone: r.phone ?? null,
          monthlySalaryLyd: Number(r.monthly_salary_lyd),
          hireDate: r.hire_date,
          isActive: r.is_active,
          linkedUserId: r.linked_user_id ?? null,
          notes: r.notes ?? null,
          createdAt: r.created_at,
          paidMonthsCount: Number(r.paid_months_count),
          totalPaidLyd: Number(r.total_paid_lyd),
        })),
      );
    } catch (err) {
      req.log.error({ err }, "List employees error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Create employee ── */
router.post(
  "/salaries/employees",
  requireAuth,
  requirePermission("salaries", "can_manage_employees"),
  async (req, res) => {
    try {
      const {
        name,
        position,
        phone,
        monthlySalaryLyd,
        hireDate,
        linkedUserId,
        notes,
      } = req.body;
      if (typeof name !== "string" || !name.trim()) {
        res.status(400).json({ error: "الاسم مطلوب" });
        return;
      }
      if (![position, phone, notes, hireDate].every(isOptionalText)) {
        res.status(400).json({ error: "بيانات الموظف غير صالحة", code: "INVALID_INPUT" });
        return;
      }
      if (!monthlySalaryLyd || !isAmount(Number(monthlySalaryLyd))) {
        res.status(400).json({ error: "الراتب غير صالح" });
        return;
      }

      const result = await query(
        `
      INSERT INTO employees (name, position, phone, monthly_salary_lyd, hire_date, linked_user_id, notes)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *
    `,
        [
          name.trim(),
          (position ?? "موظف").trim(),
          phone?.trim() || null,
          Number(monthlySalaryLyd),
          hireDate || today(),
          linkedUserId || null,
          notes?.trim() || null,
        ],
      );

      res.status(201).json({ id: result.rows[0].id, success: true });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Create employee error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Update employee ── */
router.put(
  "/salaries/employees/:id",
  requireAuth,
  requirePermission("salaries", "can_manage_employees"),
  async (req, res) => {
    try {
      const id = Number(req.params.id);
      const {
        name,
        position,
        phone,
        monthlySalaryLyd,
        hireDate,
        isActive,
        linkedUserId,
        notes,
      } = req.body;
      if (typeof name !== "string" || !name.trim()) {
        res.status(400).json({ error: "الاسم مطلوب" });
        return;
      }
      if (![position, phone, notes, hireDate].every(isOptionalText)) {
        res.status(400).json({ error: "بيانات الموظف غير صالحة", code: "INVALID_INPUT" });
        return;
      }
      // A salary left out keeps the current one; one that is sent must be a real amount
      const salary = monthlySalaryLyd === undefined || monthlySalaryLyd === null || monthlySalaryLyd === ""
        ? null
        : Number(monthlySalaryLyd);
      if (salary !== null && !isAmount(salary)) {
        res.status(400).json({ error: "الراتب غير صالح" });
        return;
      }

      await query(
        `
      UPDATE employees SET
        name = $1, position = $2, phone = $3, monthly_salary_lyd = COALESCE($4, monthly_salary_lyd),
        hire_date = $5, is_active = $6, linked_user_id = $7, notes = $8
      WHERE id = $9
    `,
        [
          name.trim(),
          (position ?? "موظف").trim(),
          phone?.trim() || null,
          salary,
          hireDate || today(),
          isActive !== false,
          linkedUserId || null,
          notes?.trim() || null,
          id,
        ],
      );
      res.json({ success: true });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Update employee error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Delete employee ── */
router.delete(
  "/salaries/employees/:id",
  requireAuth,
  requirePermission("salaries", "can_manage_employees"),
  async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: "معرف الموظف غير صالح" });
        return;
      }
      // Payments and advances moved vault cash. Deleting the employee would cascade them away (and
      // their expenses) without putting that cash back, so the vaults and the cash flow would no
      // longer agree. An employee with money history is deactivated instead of deleted.
      const history = await query(
        `SELECT
           (SELECT COUNT(*) FROM salary_payments WHERE employee_id = $1) AS payments,
           (SELECT COUNT(*) FROM salary_advances WHERE employee_id = $1 AND status <> 'cancelled') AS advances`,
        [id],
      );
      const h = history.rows[0] as any;
      if (Number(h?.payments || 0) > 0 || Number(h?.advances || 0) > 0) {
        res.status(409).json({
          error: "لا يمكن حذف موظف له رواتب أو سلف مسجلة. أوقف تفعيله من «تعديل» بدلاً من الحذف",
          code: "EMPLOYEE_HAS_HISTORY",
        });
        return;
      }
      // Payments cascade-delete; linked expenses need manual cleanup
      const payments = await query(
        "SELECT linked_expense_id FROM salary_payments WHERE employee_id = $1 AND linked_expense_id IS NOT NULL",
        [id],
      );
      for (const p of payments.rows as any[]) {
        if (p.linked_expense_id) {
          await query("DELETE FROM expenses WHERE id = $1", [
            p.linked_expense_id,
          ]);
        }
      }
      await query("DELETE FROM employees WHERE id = $1", [id]);
      res.json({ success: true });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Delete employee error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── List payments ── */
router.get(
  "/salaries/payments",
  requireAuth,
  requirePermission("salaries"),
  async (req, res) => {
    try {
      const { employeeId, month } = req.query;
      let where = "WHERE 1=1";
      const params: any[] = [];
      if (employeeId) {
        params.push(Number(employeeId));
        where += ` AND sp.employee_id = $${params.length}`;
      }
      if (month) {
        params.push(month);
        where += ` AND sp.payment_month = $${params.length}`;
      }

      const result = await query(
        `
      SELECT sp.*, e.name AS employee_name, e.position AS employee_position
      FROM salary_payments sp
      JOIN employees e ON sp.employee_id = e.id
      ${where}
      ORDER BY sp.payment_date DESC, sp.id DESC
    `,
        params,
      );

      res.json(
        result.rows.map((r: any) => ({
          id: r.id,
          employeeId: r.employee_id,
          employeeName: r.employee_name,
          employeePosition: r.employee_position,
          amountLyd: Number(r.amount_lyd),
          paymentMonth: r.payment_month,
          paymentDate: r.payment_date,
          notes: r.notes ?? null,
          linkedExpenseId: r.linked_expense_id ?? null,
          createdAt: r.created_at,
        })),
      );
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "List payments error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Record payment ── */
router.post(
  "/salaries/payments",
  requireAuth,
  requirePermission("salaries"),
  async (req, res) => {
    try {
      const { employeeId, amountLyd, paymentMonth, paymentDate, notes } =
        req.body;
      if (!employeeId) {
        res.status(400).json({ error: "الموظف مطلوب" });
        return;
      }
      if (!amountLyd || !(Number(amountLyd) > 0) || !isAmount(Number(amountLyd))) {
        res.status(400).json({ error: "المبلغ غير صالح" });
        return;
      }
      if (!isMonth(paymentMonth)) {
        res.status(400).json({ error: "الشهر غير صالح (YYYY-MM)" });
        return;
      }
      if (!isOptionalText(notes) || !isOptionalText(paymentDate)) {
        res.status(400).json({ error: "بيانات الدفعة غير صالحة", code: "INVALID_INPUT" });
        return;
      }
      if (req.body.vaultId) {
        const vRes = await query("SELECT id FROM vaults WHERE id = $1", [Number(req.body.vaultId)]);
        if (!vRes.rows.length) {
          res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
          return;
        }
      }

      // Fetch employee name for expense description
      const emp = await query("SELECT name FROM employees WHERE id = $1", [
        Number(employeeId),
      ]);
      if (!emp.rows.length) {
        res.status(404).json({ error: "الموظف غير موجود" });
        return;
      }
      const empName = (emp.rows[0] as any).name;

      // Format month in Arabic
      const [yyyy, mm] = paymentMonth.split("-");
      const MONTHS = [
        "يناير",
        "فبراير",
        "مارس",
        "أبريل",
        "مايو",
        "يونيو",
        "يوليو",
        "أغسطس",
        "سبتمبر",
        "أكتوبر",
        "نوفمبر",
        "ديسمبر",
      ];
      const monthAr = `${MONTHS[parseInt(mm) - 1]} ${yyyy}`;

      const settingRes = await query("SELECT usd_exchange_rate FROM company_settings WHERE id = 1");
      const usdRate = Number((settingRes.rows[0] as any)?.usd_exchange_rate) || 7.0;
      const amtLyd = Number(amountLyd);
      const amtUsd = usdRate > 0 ? Math.round((amtLyd / usdRate) * 100) / 100 : 0;
      const chosenVaultId = req.body.vaultId ? Number(req.body.vaultId) : 1;
      const expDesc = `راتب ${empName} — ${monthAr}`;

      // Single atomic batch for vault deduction, linked expense, and salary payment
      const batchStmts: { sql: string; args: any[] }[] = [];
      if (amtLyd > 0 && chosenVaultId) {
        batchStmts.push({
          sql: "UPDATE vaults SET balance = balance - ? WHERE id = ?",
          args: [amtLyd, chosenVaultId],
        });
        batchStmts.push(...(await shiftMovesSql(chosenVaultId, -amtLyd, expDesc, req.user?.userId)));
      }
      batchStmts.push({
        sql: `INSERT INTO expenses (description, amount_lyd, amount_usd, exchange_rate, category, vault_id)
              VALUES (?, ?, ?, ?, 'رواتب', ?)`,
        args: [expDesc, amtLyd, amtUsd, usdRate, chosenVaultId],
      });
      batchStmts.push({
        sql: `INSERT INTO salary_payments (
                employee_id, amount_lyd, basic_salary_lyd, net_paid_lyd, vault_id, payment_month, payment_date, notes, linked_expense_id
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT MAX(id) FROM expenses))`,
        args: [
          Number(employeeId),
          amtLyd,
          amtLyd,
          amtLyd,
          chosenVaultId,
          paymentMonth,
          paymentDate || today(),
          notes?.trim() || null,
        ],
      });

      await sqliteClient.batch(batchStmts, "write");
      const payRes = await query("SELECT MAX(id) as id FROM salary_payments");
      const payId = Number((payRes.rows[0] as any)?.id);
      const expRes = await query("SELECT MAX(id) as id FROM expenses");
      const expenseId = Number((expRes.rows[0] as any)?.id);
      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "نظام",
        action: "salary_paid",
        entityType: "salary_payment",
        entityId: payId,
        description: `صرف راتب الموظف "${empName}" — شهر: ${monthAr} — المبلغ: ${Number(amountLyd).toLocaleString("ar-LY")} د.ل`,
        metadata: {
          employeeId: Number(employeeId),
          amountLyd: Number(amountLyd),
          paymentMonth,
        },
      });
      res
        .status(201)
        .json({ id: payId, linkedExpenseId: expenseId, success: true });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Record payment error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Delete payment ── */
router.delete(
  "/salaries/payments/:id",
  requireAuth,
  requirePermission("salaries"),
  async (req, res) => {
    try {
      const id = Number(req.params.id);
      const p = await query(
        "SELECT id, employee_id, payment_month, amount_lyd, net_paid_lyd, vault_id, linked_expense_id FROM salary_payments WHERE id = $1",
        [id],
      );
      if (!p.rows.length) {
        res.status(404).json({ error: "الدفعة غير موجودة" });
        return;
      }
      const payment = p.rows[0] as any;
      const refundLyd = Number(payment.net_paid_lyd || payment.amount_lyd || 0);
      const vaultId = payment.vault_id ? Number(payment.vault_id) : null;
      const expId = payment.linked_expense_id;

      // The uncovered balance this payslip carried into the next month goes away with it, unless
      // the next month's payroll has already deducted it (that payslip must be deleted first)
      const carryNote = `${carryNotePrefix(String(payment.payment_month))}${id})`;
      const carryRes = await query(
        "SELECT id, status, settled_in_payment_id FROM salary_advances WHERE employee_id = $1 AND type = 'deduction' AND notes = $2",
        [payment.employee_id, carryNote],
      );
      const carriedSettled = (carryRes.rows as any[]).find((r) => r.status === "settled");
      if (carriedSettled) {
        res.status(409).json({
          error: `الرصيد المرحّل من هذا الراتب تم خصمه في قسيمة لاحقة (#${carriedSettled.settled_in_payment_id})، يرجى إلغاء تلك القسيمة أولاً`,
          code: "CARRY_ALREADY_SETTLED",
        });
        return;
      }

      const batchStmts: { sql: string; args: any[] }[] = [];
      for (const r of carryRes.rows as any[]) {
        batchStmts.push({ sql: "DELETE FROM salary_advances WHERE id = ?", args: [r.id] });
      }
      // (a) Refund net paid amount to vault balance
      if (vaultId && refundLyd > 0) {
        batchStmts.push({
          sql: "UPDATE vaults SET balance = balance + ? WHERE id = ?",
          args: [refundLyd, vaultId],
        });
        batchStmts.push(...(await shiftMovesSql(vaultId, refundLyd, `إلغاء راتب #${id}`, req.user?.userId)));
      }
      // (b) Revert salary_advances settled in this payment back from 'settled' to 'pending'
      batchStmts.push({
        sql: "UPDATE salary_advances SET status = 'pending', settled_in_payment_id = NULL WHERE settled_in_payment_id = ?",
        args: [id],
      });
      // (c) Delete payslip lines
      batchStmts.push({
        sql: "DELETE FROM payslip_lines WHERE payment_id = ?",
        args: [id],
      });
      // (d) Delete salary_payments row
      batchStmts.push({
        sql: "DELETE FROM salary_payments WHERE id = ?",
        args: [id],
      });
      // (e) Delete linked expense
      if (expId) {
        batchStmts.push({
          sql: "DELETE FROM expenses WHERE id = ?",
          args: [expId],
        });
      }

      await sqliteClient.batch(batchStmts, "write");
      res.json({ success: true });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Delete payment error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Summary (current month + totals) ── */
router.get("/salaries/summary", requireAuth, requirePermission("salaries"), async (req, res) => {
  try {
    const currentMonth = today().slice(0, 7);
    const [employees, thisMonth, allTime, unpaid, advances] = await Promise.all([
      query(
        "SELECT COUNT(*)::int AS total, SUM(monthly_salary_lyd) AS monthly_payroll FROM employees WHERE is_active = TRUE",
      ),
      query(
        "SELECT COALESCE(SUM(amount_lyd),0) AS paid FROM salary_payments WHERE payment_month = $1",
        [currentMonth],
      ),
      query(
        "SELECT COALESCE(SUM(amount_lyd),0) AS paid FROM salary_payments",
      ),
      query(
        `SELECT COALESCE(SUM(MAX(0, e.monthly_salary_lyd + COALESCE((SELECT SUM(CASE a.type WHEN 'bonus' THEN a.amount_lyd ELSE -a.amount_lyd END)
                  FROM salary_advances a WHERE a.employee_id = e.id AND a.payroll_month = $1 AND a.status = 'pending'), 0))), 0) AS remaining
         FROM employees e WHERE e.is_active = TRUE
           AND NOT EXISTS (SELECT 1 FROM salary_payments p WHERE p.employee_id = e.id AND p.payment_month = $1)`,
        [currentMonth],
      ),
      query(
        "SELECT COALESCE(SUM(amount_lyd),0) AS pending_advances FROM salary_advances WHERE payroll_month = $1 AND type = 'advance' AND status = 'pending'",
        [currentMonth],
      ),
    ]);
    const emp = employees.rows[0] as any;
    const monthlyPayroll = Number(emp.monthly_payroll ?? 0);
    const paidThisMonth = Number((thisMonth.rows[0] as any)?.paid ?? 0);
    const pendingAdvances = Number((advances.rows[0] as any)?.pending_advances ?? 0);

    res.json({
      currentMonth,
      activeEmployees: Number(emp.total ?? 0),
      monthlyPayroll,
      paidThisMonth,
      pendingAdvances,
      remainingThisMonth: Number((unpaid.rows[0] as any)?.remaining ?? 0),
      totalPaidAllTime: Number((allTime.rows[0] as any)?.paid ?? 0),
    });
  } catch (err) {
    req.log.error({ err }, "Salary summary error");
    res.status(500).json({ error: "Server error" });
  }
});

/* ── List advances & deductions ── */
router.get(
  "/salaries/advances",
  requireAuth,
  requirePermission("salaries", "can_disburse_advance", "can_add_deduction_bonus"),
  async (req, res) => {
    try {
      const { employeeId, month, status, type } = req.query;
      let where = "WHERE 1=1";
      const params: any[] = [];
      if (employeeId) {
        params.push(Number(employeeId));
        where += ` AND a.employee_id = $${params.length}`;
      }
      if (month) {
        params.push(month);
        where += ` AND a.payroll_month = $${params.length}`;
      }
      if (status) {
        params.push(status);
        where += ` AND a.status = $${params.length}`;
      }
      if (type) {
        params.push(type);
        where += ` AND a.type = $${params.length}`;
      }

      const result = await query(
        `
        SELECT a.*, e.name AS employee_name, e.position AS employee_position, v.name AS vault_name
        FROM salary_advances a
        JOIN employees e ON a.employee_id = e.id
        LEFT JOIN vaults v ON a.vault_id = v.id
        ${where}
        ORDER BY a.date DESC, a.id DESC
      `,
        params,
      );

      res.json(
        result.rows.map((r: any) => ({
          id: r.id,
          employeeId: r.employee_id,
          employeeName: r.employee_name,
          employeePosition: r.employee_position,
          type: r.type,
          amountLyd: Number(r.amount_lyd),
          date: r.date,
          payrollMonth: r.payroll_month,
          vaultId: r.vault_id ?? null,
          vaultName: r.vault_name ?? null,
          status: r.status,
          settledInPaymentId: r.settled_in_payment_id ?? null,
          notes: r.notes ?? "",
          createdBy: r.created_by ?? "",
          createdAt: r.created_at,
        })),
      );
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "List advances error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Record advance / deduction / bonus ── */
router.post(
  "/salaries/advances",
  requireAuth,
  requirePermission("salaries", "can_disburse_advance", "can_add_deduction_bonus"),
  async (req, res) => {
    try {
      const { employeeId, type, amountLyd, date, payrollMonth, vaultId, notes } = req.body;
      if (!employeeId) {
        res.status(400).json({ error: "الموظف مطلوب" });
        return;
      }
      const amount = Number(amountLyd);
      if (!amount || amount <= 0 || !isAmount(amount)) {
        res.status(400).json({ error: "المبلغ غير صالح" });
        return;
      }
      if (payrollMonth !== undefined && payrollMonth !== null && payrollMonth !== "" && !isMonth(payrollMonth)) {
        res.status(400).json({ error: "الشهر غير صالح (YYYY-MM)" });
        return;
      }
      if (!isOptionalText(notes) || !isOptionalText(date)) {
        res.status(400).json({ error: "بيانات السلفة غير صالحة", code: "INVALID_INPUT" });
        return;
      }
      const pType = type === "deduction" || type === "bonus" ? type : "advance";
      const targetMonth = payrollMonth || today().slice(0, 7);
      const actionDate = date || today();

      // Verify employee exists
      const empRes = await query("SELECT id, name FROM employees WHERE id = $1", [Number(employeeId)]);
      if (!empRes.rows.length) {
        res.status(404).json({ error: "الموظف غير موجود" });
        return;
      }
      const empName = (empRes.rows[0] as any).name;

      const settingRes = await query("SELECT usd_exchange_rate FROM company_settings WHERE id = 1");
      const usdRate = Number((settingRes.rows[0] as any)?.usd_exchange_rate) || 7.0;
      const amountUsd = usdRate > 0 ? Math.round((amount / usdRate) * 100) / 100 : 0;

      // If advance, disburse from vault and record cash-out atomically
      let chosenVaultId: number | null = null;
      let advanceId: number;

      if (pType === "advance") {
        chosenVaultId = vaultId ? Number(vaultId) : 1;
        const vaultRes = await query("SELECT id, name, balance FROM vaults WHERE id = $1", [chosenVaultId]);
        if (!vaultRes.rows.length && vaultId) {
          // A vault that was chosen must exist; the cash would otherwise come out of another one
          res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
          return;
        }
        if (!vaultRes.rows.length) {
          const anyVault = await query("SELECT id, name FROM vaults LIMIT 1");
          chosenVaultId = anyVault.rows.length ? (anyVault.rows[0] as any).id : null;
        }

        const batchStmts: { sql: string; args: any[] }[] = [];
        if (chosenVaultId) {
          batchStmts.push({
            sql: "UPDATE vaults SET balance = balance - ? WHERE id = ?",
            args: [amount, chosenVaultId],
          });
          batchStmts.push(...(await shiftMovesSql(chosenVaultId, -amount, `سلفة نقدية للموظف: ${empName}`, req.user?.userId)));
          batchStmts.push({
            sql: `INSERT INTO transactions (type, amount, currency, amount_lyd, amount_usd, exchange_rate, description, source_kind, vault_id)
                  VALUES ('CASH_OUT', ?, 'LYD', ?, ?, ?, ?, 'document', ?)`,
            args: [amount, amount, amountUsd, usdRate, `سلفة نقدية للموظف: ${empName}`, chosenVaultId],
          });
          // The advance is part of the salary, paid earlier: it is a salary expense of this day, and payday
          // records only the rest. Without it the profit looked higher by every advance.
          batchStmts.push({
            sql: `INSERT INTO expenses (description, amount_lyd, amount_usd, exchange_rate, category, vault_id)
                  VALUES (?, ?, ?, ?, 'رواتب', ?)`,
            args: [`سلفة نقدية للموظف: ${empName}`, amount, amountUsd, usdRate, chosenVaultId],
          });
        }
        batchStmts.push({
          sql: `INSERT INTO salary_advances (employee_id, type, amount_lyd, date, payroll_month, vault_id, status, notes, created_by, linked_expense_id)
                VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ${chosenVaultId ? "(SELECT MAX(id) FROM expenses)" : "NULL"})`,
          args: [
            Number(employeeId),
            pType,
            amount,
            actionDate,
            targetMonth,
            chosenVaultId,
            notes?.trim() || "",
            req.user?.username || "admin",
          ],
        });

        const batchResults = await sqliteClient.batch(batchStmts, "write");
        const lastResult = batchResults[batchResults.length - 1];
        advanceId = Number(lastResult?.lastInsertRowid ?? 0);
      } else {
        const insertRes = await query(
          `INSERT INTO salary_advances (employee_id, type, amount_lyd, date, payroll_month, vault_id, status, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8) RETURNING id`,
          [
            Number(employeeId),
            pType,
            amount,
            actionDate,
            targetMonth,
            null,
            notes?.trim() || "",
            req.user?.username || "admin",
          ],
        );
        advanceId = Number((insertRes.rows[0] as any)?.id);
      }

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "admin",
        action: pType === "advance" ? "salary_advance_issued" : pType === "deduction" ? "salary_deduction_recorded" : "salary_bonus_recorded",
        entityType: "salary_advance",
        entityId: advanceId,
        description: `تسجيل ${pType === "advance" ? "سلفة" : pType === "deduction" ? "خصم" : "مكافأة"} للموظف "${empName}" بمبلغ ${amount} د.ل لشهر ${targetMonth}`,
      });

      res.status(201).json({ success: true, id: advanceId });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Record advance error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Cancel / Delete advance ── */
router.delete(
  "/salaries/advances/:id",
  requireAuth,
  requirePermission("salaries", "can_disburse_advance"),
  async (req, res) => {
    try {
      const id = Number(req.params.id);
      const advRes = await query("SELECT * FROM salary_advances WHERE id = $1", [id]);
      if (!advRes.rows.length) {
        res.status(404).json({ error: "السجل غير موجود" });
        return;
      }
      const adv = advRes.rows[0] as any;
      if (adv.status === "settled") {
        res.status(400).json({ error: "لا يمكن إلغاء سلفة تم استقطاعها بالفعل في مسير رواتب مسدد" });
        return;
      }

      // If it was an advance and took cash from vault, restore the cash atomically
      if (adv.type === "advance" && adv.vault_id) {
        const settingRes = await query("SELECT usd_exchange_rate FROM company_settings WHERE id = 1");
        const usdRate = Number((settingRes.rows[0] as any)?.usd_exchange_rate) || 7.0;
        const refundAmt = Number(adv.amount_lyd);
        const refundUsd = usdRate > 0 ? Math.round((refundAmt / usdRate) * 100) / 100 : 0;

        await sqliteClient.batch(
          [
            {
              sql: "UPDATE vaults SET balance = balance + ? WHERE id = ?",
              args: [refundAmt, adv.vault_id],
            },
            ...(await shiftMovesSql(adv.vault_id, refundAmt, `إلغاء سلفة #${id}`, req.user?.userId)),
            {
              sql: `INSERT INTO transactions (type, amount, currency, amount_lyd, amount_usd, exchange_rate, description, source_kind, vault_id)
                    VALUES ('CASH_IN', ?, 'LYD', ?, ?, ?, ?, 'document', ?)`,
              args: [refundAmt, refundAmt, refundUsd, usdRate, `استرجاع سلفة ملغاة للموظف رقم: ${adv.employee_id}`, adv.vault_id],
            },
            { sql: "DELETE FROM expenses WHERE id = ?", args: [adv.linked_expense_id ?? 0] },
            {
              sql: "DELETE FROM salary_advances WHERE id = ?",
              args: [id],
            },
          ],
          "write",
        );
      } else {
        await query("DELETE FROM salary_advances WHERE id = $1", [id]);
      }
      res.json({ success: true });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Delete advance error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Full Payroll Sheet for Month ── */
router.get(
  "/salaries/payroll-sheet",
  requireAuth,
  requirePermission("salaries"),
  async (req, res) => {
    try {
      const month = (req.query.month as string) || today().slice(0, 7);

      const employeesRes = await query(`
        SELECT e.*,
          COALESCE((
            SELECT SUM(a.amount_lyd) FROM salary_advances a 
            WHERE a.employee_id = e.id AND a.payroll_month = $1 AND a.type = 'advance' AND a.status != 'cancelled'
          ), 0) AS total_advances,
          COALESCE((
            SELECT SUM(a.amount_lyd) FROM salary_advances a 
            WHERE a.employee_id = e.id AND a.payroll_month = $1 AND a.type = 'deduction' AND a.status != 'cancelled'
          ), 0) AS total_deductions,
          COALESCE((
            SELECT SUM(a.amount_lyd) FROM salary_advances a 
            WHERE a.employee_id = e.id AND a.payroll_month = $1 AND a.type = 'bonus' AND a.status != 'cancelled'
          ), 0) AS total_bonuses,
          (
            SELECT sp.id FROM salary_payments sp 
            WHERE sp.employee_id = e.id AND sp.payment_month = $1 LIMIT 1
          ) AS payment_id,
          (
            SELECT sp.net_paid_lyd FROM salary_payments sp 
            WHERE sp.employee_id = e.id AND sp.payment_month = $1 LIMIT 1
          ) AS net_paid,
          (
            SELECT sp.amount_lyd FROM salary_payments sp 
            WHERE sp.employee_id = e.id AND sp.payment_month = $1 LIMIT 1
          ) AS legacy_paid,
          (
            SELECT sp.payment_date FROM salary_payments sp 
            WHERE sp.employee_id = e.id AND sp.payment_month = $1 LIMIT 1
          ) AS payment_date,
          (
            SELECT v.name FROM salary_payments sp 
            LEFT JOIN vaults v ON sp.vault_id = v.id
            WHERE sp.employee_id = e.id AND sp.payment_month = $1 LIMIT 1
          ) AS payment_vault_name
        FROM employees e
        WHERE e.is_active = 1
        ORDER BY e.name ASC
      `, [month]);

      let totalGrossPayroll = 0;
      let totalAdvances = 0;
      let totalDeductions = 0;
      let totalBonuses = 0;
      let totalNetPayable = 0;
      let totalNetPaid = 0;

      const rows = employeesRes.rows.map((r: any) => {
        const basicSalary = Number(r.monthly_salary_lyd);
        const advances = Number(r.total_advances);
        const deductions = Number(r.total_deductions);
        const bonuses = Number(r.total_bonuses);
        const netPayable = Math.max(0, basicSalary + bonuses - advances - deductions);
        const isPaid = !!r.payment_id;
        const netPaid = isPaid ? Number(r.net_paid || r.legacy_paid || netPayable) : 0;

        totalGrossPayroll += basicSalary;
        totalAdvances += advances;
        totalDeductions += deductions;
        totalBonuses += bonuses;
        totalNetPayable += netPayable;
        if (isPaid) totalNetPaid += netPaid;

        return {
          employeeId: r.id,
          name: r.name,
          position: r.position,
          phone: r.phone ?? null,
          hireDate: r.hire_date,
          basicSalary,
          advances,
          deductions,
          bonuses,
          netPayable,
          isPaid,
          paymentId: r.payment_id ?? null,
          netPaid,
          paymentDate: r.payment_date ?? null,
          paymentVaultName: r.payment_vault_name ?? null,
        };
      });

      res.json({
        month,
        summary: {
          totalGrossPayroll,
          totalAdvances,
          totalDeductions,
          totalBonuses,
          totalNetPayable,
          totalNetPaid,
          totalNetRemaining: Math.max(0, totalNetPayable - totalNetPaid),
          paidCount: rows.filter((r) => r.isPaid).length,
          pendingCount: rows.filter((r) => !r.isPaid).length,
        },
        rows,
      });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Get payroll sheet error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Pay Net Salary with automatic deductions ── */
router.post(
  "/salaries/pay",
  requireAuth,
  requirePermission("salaries", "can_pay_salary"),
  async (req, res) => {
    try {
      const {
        employeeId,
        paymentMonth,
        paymentDate,
        vaultId,
        customBonus,
        customDeduction,
        notes,
      } = req.body;

      if (!employeeId) {
        res.status(400).json({ error: "الموظف مطلوب" });
        return;
      }
      if (paymentMonth !== undefined && paymentMonth !== null && paymentMonth !== "" && !isMonth(paymentMonth)) {
        res.status(400).json({ error: "الشهر غير صالح (YYYY-MM)" });
        return;
      }
      if (!isOptionalText(notes) || !isOptionalText(paymentDate)) {
        res.status(400).json({ error: "بيانات الراتب غير صالحة", code: "INVALID_INPUT" });
        return;
      }
      // Extra bonus/deduction typed at pay time and the selected rules only ever add to their side:
      // a negative "deduction" would quietly raise the net pay
      const inputRules = Array.isArray(req.body.rules) ? req.body.rules : [];
      const ruleAmount = (r: any) => Number(r?.amountLyd || r?.amount || 0);
      if (
        !isAmount(Number(customBonus || 0)) ||
        !isAmount(Number(customDeduction || 0)) ||
        inputRules.some((r: any) => !r || typeof r !== "object" || !isAmount(ruleAmount(r)))
      ) {
        res.status(400).json({ error: "قيمة المكافأة أو الخصم غير صالحة", code: "INVALID_AMOUNT" });
        return;
      }
      const month = paymentMonth || today().slice(0, 7);
      const pDate = paymentDate || today();

      // Check if already paid
      const existingPayment = await query(
        "SELECT id FROM salary_payments WHERE employee_id = $1 AND payment_month = $2",
        [Number(employeeId), month],
      );
      if (existingPayment.rows.length) {
        res.status(400).json({ error: "تم صرف راتب هذا الشهر بالفعل لهذا الموظف" });
        return;
      }

      // Fetch employee
      const empRes = await query("SELECT * FROM employees WHERE id = $1", [Number(employeeId)]);
      if (!empRes.rows.length) {
        res.status(404).json({ error: "الموظف غير موجود" });
        return;
      }
      const emp = empRes.rows[0] as any;
      const basicSalary = Number(emp.monthly_salary_lyd);

      // Calculate total pending advances, deductions, bonuses
      const advRes = await query(`
        SELECT type, SUM(amount_lyd) as total 
        FROM salary_advances 
        WHERE employee_id = $1 AND payroll_month = $2 AND status = 'pending'
        GROUP BY type
      `, [Number(employeeId), month]);

      let advancesSum = 0;
      let deductionsSum = Number(customDeduction || 0);
      let bonusesSum = Number(customBonus || 0);

      for (const row of advRes.rows as any[]) {
        if (row.type === "advance") advancesSum += Number(row.total);
        else if (row.type === "deduction") deductionsSum += Number(row.total);
        else if (row.type === "bonus") bonusesSum += Number(row.total);
      }

      // Add dynamic rules (allowances and deductions)
      let rulesAllowances = 0;
      let rulesDeductions = 0;
      for (const r of inputRules) {
        const amt = ruleAmount(r);
        if (r.categoryCode === "ALW") rulesAllowances += amt;
        else if (r.categoryCode === "DED") rulesDeductions += amt;
      }
      bonusesSum += rulesAllowances;
      deductionsSum += rulesDeductions;

      // What the month pays covers deductions first, then advances. Whatever is left uncovered is
      // still owed by the employee and is carried into next month as a pending deduction.
      const round2 = (n: number) => Math.round(n * 100) / 100;
      const grossPay = basicSalary + bonusesSum;
      const deductionsCovered = round2(Math.min(deductionsSum, Math.max(0, grossPay)));
      const advancesCovered = round2(Math.min(advancesSum, Math.max(0, grossPay - deductionsCovered)));
      const carriedForward = round2(advancesSum + deductionsSum - advancesCovered - deductionsCovered);
      const netToPay = Math.max(0, round2(grossPay - advancesCovered - deductionsCovered));

      // Verify vault
      const chosenVaultId = vaultId ? Number(vaultId) : 1;
      if (vaultId) {
        const vRes = await query("SELECT id FROM vaults WHERE id = $1", [chosenVaultId]);
        if (!vRes.rows.length) {
          res.status(400).json({ error: "الخزينة غير موجودة", code: "INVALID_VAULT" });
          return;
        }
      }

      const settingRes = await query("SELECT usd_exchange_rate FROM company_settings WHERE id = 1");
      const usdRate = Number((settingRes.rows[0] as any)?.usd_exchange_rate) || 7.0;
      const netToPayUsd = usdRate > 0 ? Math.round((netToPay / usdRate) * 100) / 100 : 0;

      const [yyyy, mm] = month.split("-");
      const monthLabel = `${mm}/${yyyy}`;

      const batchStmts: { sql: string; args: any[] }[] = [];
      if (netToPay > 0 && chosenVaultId) {
        batchStmts.push({
          sql: "UPDATE vaults SET balance = balance - ? WHERE id = ?",
          args: [netToPay, chosenVaultId],
        });
        batchStmts.push(...(await shiftMovesSql(chosenVaultId, -netToPay, `راتب ${emp.name}`, req.user?.userId)));
      }

      batchStmts.push({
        sql: `INSERT INTO expenses (description, amount_lyd, amount_usd, exchange_rate, category, vault_id)
              VALUES (?, ?, ?, ?, 'رواتب', ?)`,
        args: [`صافي راتب ${emp.name} — شهر ${monthLabel}`, netToPay, netToPayUsd, usdRate, chosenVaultId],
      });

      batchStmts.push({
        sql: `INSERT INTO salary_payments (
          employee_id, amount_lyd, basic_salary_lyd, advances_deducted_lyd, 
          deductions_lyd, bonuses_lyd, net_paid_lyd, vault_id, payment_month, 
          payment_date, notes, linked_expense_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT MAX(id) FROM expenses))`,
        args: [
          Number(employeeId),
          netToPay,
          basicSalary,
          advancesCovered,
          deductionsCovered,
          bonusesSum,
          netToPay,
          chosenVaultId,
          month,
          pDate,
          notes?.trim() || "",
        ],
      });

      batchStmts.push({
        sql: `INSERT INTO payslip_lines (payment_id, rule_name, category_code, amount_lyd)
              VALUES ((SELECT MAX(id) FROM salary_payments), 'المرتب الأساسي', 'BASIC', ?)`,
        args: [basicSalary],
      });
      if (advancesCovered > 0) {
        batchStmts.push({
          sql: `INSERT INTO payslip_lines (payment_id, rule_name, category_code, amount_lyd)
                VALUES ((SELECT MAX(id) FROM salary_payments), 'سلفيات مستردة', 'DED', ?)`,
          args: [advancesCovered],
        });
      }
      if (Number(customBonus || 0) > 0) {
        batchStmts.push({
          sql: `INSERT INTO payslip_lines (payment_id, rule_name, category_code, amount_lyd)
                VALUES ((SELECT MAX(id) FROM salary_payments), 'مكافأة إضافية', 'ALW', ?)`,
          args: [Number(customBonus)],
        });
      }
      if (Number(customDeduction || 0) > 0) {
        batchStmts.push({
          sql: `INSERT INTO payslip_lines (payment_id, rule_name, category_code, amount_lyd)
                VALUES ((SELECT MAX(id) FROM salary_payments), 'خصومات إضافية', 'DED', ?)`,
          args: [Number(customDeduction)],
        });
      }
      for (const r of inputRules) {
        const amt = Number(r.amountLyd || r.amount || 0);
        if (amt > 0) {
          batchStmts.push({
            sql: `INSERT INTO payslip_lines (payment_id, rule_name, category_code, amount_lyd)
                  VALUES ((SELECT MAX(id) FROM salary_payments), ?, ?, ?)`,
            args: [String(r.ruleName || r.name || "بند راتب"), r.categoryCode === "ALW" ? "ALW" : "DED", amt],
          });
        }
      }

      batchStmts.push({
        sql: `UPDATE salary_advances
              SET status = 'settled', settled_in_payment_id = (SELECT MAX(id) FROM salary_payments)
              WHERE employee_id = ? AND payroll_month = ? AND status = 'pending'`,
        args: [Number(employeeId), month],
      });

      // The uncovered balance moves to next month (inserted after the settle above, so it stays pending)
      if (carriedForward > 0.005) {
        batchStmts.push({
          sql: `INSERT INTO payslip_lines (payment_id, rule_name, category_code, amount_lyd)
                VALUES ((SELECT MAX(id) FROM salary_payments), 'رصيد مرحّل للشهر التالي', 'CARRY', ?)`,
          args: [carriedForward],
        });
        batchStmts.push({
          sql: `INSERT INTO salary_advances (employee_id, type, amount_lyd, date, payroll_month, vault_id, status, notes, created_by)
                VALUES (?, 'deduction', ?, ?, ?, NULL, 'pending', ? || (SELECT MAX(id) FROM salary_payments) || ')', ?)`,
          args: [
            Number(employeeId),
            carriedForward,
            pDate,
            nextMonth(month),
            carryNotePrefix(month),
            req.user?.username || "admin",
          ],
        });
      }

      await sqliteClient.batch(batchStmts, "write");
      const payRes = await query("SELECT MAX(id) as id FROM salary_payments");
      const paymentId = Number((payRes.rows[0] as any)?.id);

      void logAudit({
        userId: req.user?.userId,
        username: req.user?.username ?? "admin",
        action: "salary_paid",
        entityType: "salary_payment",
        entityId: paymentId,
        description: `صرف صافي راتب الموظف "${emp.name}" لشهر ${monthLabel} بمبلغ ${netToPay} د.ل (الأساسي: ${basicSalary} د.ل، خصم سلف: ${advancesCovered} د.ل${carriedForward > 0.005 ? `، مرحّل للشهر التالي: ${carriedForward} د.ل` : ""})`,
      });

      res.status(201).json({
        success: true,
        paymentId,
        netPaidLyd: netToPay,
        advancesDeducted: advancesCovered,
        deductions: deductionsCovered,
        bonuses: bonusesSum,
        carriedForwardLyd: carriedForward > 0.005 ? carriedForward : 0,
        carriedToMonth: carriedForward > 0.005 ? nextMonth(month) : null,
      });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Pay salary error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Employee Statement (كشف حساب الموظف) ── */
router.get(
  "/salaries/statement/:employeeId",
  requireAuth,
  requirePermission("salaries", "can_view_employee_statement"),
  async (req, res) => {
    try {
      const employeeId = Number(req.params.employeeId);
      const empRes = await query("SELECT * FROM employees WHERE id = $1", [employeeId]);
      if (!empRes.rows.length) {
        res.status(404).json({ error: "الموظف غير موجود" });
        return;
      }
      const employee = empRes.rows[0] as any;

      // Fetch all advances & payments
      const [advancesRes, paymentsRes] = await Promise.all([
        query("SELECT a.*, v.name as vault_name FROM salary_advances a LEFT JOIN vaults v ON a.vault_id = v.id WHERE a.employee_id = $1 ORDER BY a.date DESC", [employeeId]),
        query("SELECT sp.*, v.name as vault_name FROM salary_payments sp LEFT JOIN vaults v ON sp.vault_id = v.id WHERE sp.employee_id = $1 ORDER BY sp.payment_date DESC", [employeeId]),
      ]);

      const advances = advancesRes.rows.map((r: any) => ({
        id: r.id,
        type: r.type,
        amountLyd: Number(r.amount_lyd),
        date: r.date,
        payrollMonth: r.payroll_month,
        vaultName: r.vault_name,
        status: r.status,
        notes: r.notes ?? "",
      }));

      const payments = paymentsRes.rows.map((r: any) => ({
        id: r.id,
        paymentMonth: r.payment_month,
        paymentDate: r.payment_date,
        basicSalaryLyd: Number(r.basic_salary_lyd || r.amount_lyd),
        advancesDeductedLyd: Number(r.advances_deducted_lyd || 0),
        deductionsLyd: Number(r.deductions_lyd || 0),
        bonusesLyd: Number(r.bonuses_lyd || 0),
        netPaidLyd: Number(r.net_paid_lyd || r.amount_lyd),
        vaultName: r.vault_name,
        notes: r.notes ?? "",
      }));

      const totalAdvancesAllTime = advances.filter((a) => a.type === "advance").reduce((s, a) => s + a.amountLyd, 0);
      const pendingAdvancesNow = advances.filter((a) => a.type === "advance" && a.status === "pending").reduce((s, a) => s + a.amountLyd, 0);
      const totalNetPaidAllTime = payments.reduce((s, p) => s + p.netPaidLyd, 0);

      res.json({
        employee: {
          id: employee.id,
          name: employee.name,
          position: employee.position,
          phone: employee.phone,
          monthlySalaryLyd: Number(employee.monthly_salary_lyd),
          hireDate: employee.hire_date,
          isActive: employee.is_active,
        },
        summary: {
          totalAdvancesAllTime,
          pendingAdvancesNow,
          totalNetPaidAllTime,
          paymentsCount: payments.length,
        },
        advances,
        payments,
      });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Employee statement error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Get Printable Payslip (قسيمة راتب معتمدة) ── */
router.get(
  "/salaries/payments/:id/payslip",
  requireAuth,
  requirePermission("salaries"),
  async (req, res) => {
    try {
      const id = Number(req.params.id);
      const payRes = await query(`
        SELECT p.*, e.name AS employee_name, e.position AS employee_position,
               e.phone AS employee_phone, e.hire_date, v.name AS vault_name
        FROM salary_payments p
        JOIN employees e ON p.employee_id = e.id
        LEFT JOIN vaults v ON p.vault_id = v.id
        WHERE p.id = $1
      `, [id]);
      if (!payRes.rows.length) {
        res.status(404).json({ error: "قسيمة الراتب غير موجودة" });
        return;
      }
      const payment = payRes.rows[0] as any;
      const linesRes = await query("SELECT * FROM payslip_lines WHERE payment_id = $1 ORDER BY id ASC", [id]);

      const [settingRes] = (await query("SELECT name FROM company_settings WHERE id = 1")).rows as any[];
      const companyName = settingRes?.name || "شركة الأمجاد للمبيعات";

      const lines = linesRes.rows as any[];
      const allowances = lines
        .filter((l) => l.category_code === "ALW")
        .map((l) => ({ label: l.rule_name, amount: Number(l.amount_lyd) }));
      const penalties = lines
        .filter((l) => l.category_code === "DED" && l.rule_name !== "سلفيات مستردة")
        .map((l) => ({ label: l.rule_name, amount: Number(l.amount_lyd) }));

      res.json({
        slipNumber: String(payment.id).padStart(5, "0"),
        month: payment.payment_month,
        employeeName: payment.employee_name,
        employeeCode: `EMP-${String(payment.employee_id).padStart(4, "0")}`,
        department: payment.employee_position || "موظف",
        basicSalary: Number(payment.basic_salary_lyd || 0),
        allowances,
        bonuses: [],
        advancesDeducted: Number(payment.advances_deducted_lyd || 0),
        penaltiesDeducted: Number(payment.deductions_lyd || 0),
        netPaid: Number(payment.net_paid_lyd || payment.amount_lyd || 0),
        vaultName: payment.vault_name || "الخزينة الرئيسية",
        paidAt: payment.payment_date,
        companyName,
        lines: lines.map((l) => ({
          id: l.id,
          ruleName: l.rule_name,
          categoryCode: l.category_code,
          amountLyd: Number(l.amount_lyd),
        })),
      });
    } catch (err) {
      const ce = clientError(err);
      if (ce) { res.status(ce.status).json(ce.body); return; }
      req.log.error({ err }, "Get payslip error");
      res.status(500).json({ error: "Server error" });
    }
  },
);

/* ── Salary Rules (إدارة البدلات والاستقطاعات) ── */
router.get("/salaries/rules", requireAuth, async (req, res) => {
  try {
    const rules = await query("SELECT * FROM salary_rules ORDER BY category_code ASC, id ASC");
    res.json(rules.rows.map((r: any) => ({
      id: r.id,
      categoryCode: r.category_code,
      name: r.name,
      defaultAmountLyd: Number(r.default_amount_lyd || 0),
      isPercentage: Boolean(r.is_percentage),
      percentageRate: Number(r.percentage_rate || 0),
      isActive: Boolean(r.is_active),
      createdAt: r.created_at,
    })));
  } catch (err) {
    req.log.error({ err }, "List salary rules error");
    res.status(500).json({ error: "Server error" });
  }
});

router.post("/salaries/rules", requireAuth, requirePermission("salaries", "can_manage_employees"), async (req, res) => {
  try {
    const { categoryCode, name, defaultAmountLyd, isPercentage, percentageRate } = req.body;
    if (typeof name !== "string" || !name.trim()) {
      res.status(400).json({ error: "اسم البند مطلوب" });
      return;
    }
    if (!isAmount(Number(defaultAmountLyd || 0)) || !isAmount(Number(percentageRate || 0))) {
      res.status(400).json({ error: "قيمة البند غير صالحة", code: "INVALID_AMOUNT" });
      return;
    }
    const cat = categoryCode === "DED" ? "DED" : "ALW";
    const resRow = await query(`
      INSERT INTO salary_rules (category_code, name, default_amount_lyd, is_percentage, percentage_rate, is_active)
      VALUES ($1, $2, $3, $4, $5, 1) RETURNING *
    `, [cat, name.trim(), Number(defaultAmountLyd || 0), isPercentage ? 1 : 0, Number(percentageRate || 0)]);
    const r = resRow.rows[0] as any;
    res.status(201).json({
      id: r.id,
      categoryCode: r.category_code,
      name: r.name,
      defaultAmountLyd: Number(r.default_amount_lyd),
      isPercentage: Boolean(r.is_percentage),
      percentageRate: Number(r.percentage_rate),
      isActive: Boolean(r.is_active),
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Create salary rule error");
    res.status(500).json({ error: "Server error" });
  }
});

router.put("/salaries/rules/:id", requireAuth, requirePermission("salaries", "can_manage_employees"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { name, categoryCode, defaultAmountLyd, isPercentage, percentageRate, isActive } = req.body;
    if (
      !isOptionalText(name) ||
      (defaultAmountLyd !== undefined && !isAmount(Number(defaultAmountLyd))) ||
      (percentageRate !== undefined && !isAmount(Number(percentageRate)))
    ) {
      res.status(400).json({ error: "بيانات البند غير صالحة", code: "INVALID_INPUT" });
      return;
    }
    const resRow = await query(`
      UPDATE salary_rules
      SET name = COALESCE($1, name),
          category_code = COALESCE($2, category_code),
          default_amount_lyd = COALESCE($3, default_amount_lyd),
          is_percentage = COALESCE($4, is_percentage),
          percentage_rate = COALESCE($5, percentage_rate),
          is_active = COALESCE($6, is_active)
      WHERE id = $7 RETURNING *
    `, [
      name?.trim() || null,
      categoryCode || null,
      defaultAmountLyd !== undefined ? Number(defaultAmountLyd) : null,
      isPercentage !== undefined ? (isPercentage ? 1 : 0) : null,
      percentageRate !== undefined ? Number(percentageRate) : null,
      isActive !== undefined ? (isActive ? 1 : 0) : null,
      id,
    ]);
    if (!resRow.rows.length) {
      res.status(404).json({ error: "البند غير موجود" });
      return;
    }
    const r = resRow.rows[0] as any;
    res.json({
      id: r.id,
      categoryCode: r.category_code,
      name: r.name,
      defaultAmountLyd: Number(r.default_amount_lyd),
      isPercentage: Boolean(r.is_percentage),
      percentageRate: Number(r.percentage_rate),
      isActive: Boolean(r.is_active),
    });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Update salary rule error");
    res.status(500).json({ error: "Server error" });
  }
});

router.delete("/salaries/rules/:id", requireAuth, requirePermission("salaries", "can_manage_employees"), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await query("DELETE FROM salary_rules WHERE id = $1", [id]);
    res.json({ success: true });
  } catch (err) {
    const ce = clientError(err);
    if (ce) { res.status(ce.status).json(ce.body); return; }
    req.log.error({ err }, "Delete salary rule error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
