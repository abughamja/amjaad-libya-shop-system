import { Router } from "express";
import { sqliteClient } from "@workspace/db";
import { requireAuth, requirePermission } from "../middlewares/auth.js";

const router = Router();

// Read-only vault list for the screens that pay out of a vault: salary advances and net pay, and
// landed costs on purchases. Managing vaults stays on /finance/vaults (finance permission); before
// this route existed those pickers got a 404, showed no vaults and silently paid from vault 1.
router.get("/vaults", requireAuth, requirePermission("finance", "can_manage_vaults", "salaries", "purchases"), async (req, res) => {
  try {
    const vaultsRes = await sqliteClient.execute("SELECT * FROM vaults ORDER BY id ASC");
    res.json(vaultsRes.rows);
  } catch (err) {
    req.log.error({ err }, "List vaults error");
    res.status(500).json({ error: "Server error" });
  }
});

export default router;
