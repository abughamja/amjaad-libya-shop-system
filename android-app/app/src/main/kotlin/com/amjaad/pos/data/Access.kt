package com.amjaad.pos.data

/**
 * What the signed-in user may open and do, by the same rules as the PC (lib/permissions.ts, the routes, and
 * lib/phoneAccess.ts). It only decides what the phone shows: the PC checks every request again.
 */
data class Access(val isOwner: Boolean = false, val permissions: Set<String> = emptySet()) {
    private fun may(vararg ids: String) = isOwner || ids.any { it in permissions }

    /** A section opened for reading only has the same name with `_view`. */
    private fun sees(vararg ids: String) = isOwner || ids.any { it in permissions || "${it}_view" in permissions }

    val sell get() = may("sales")
    val giveBack get() = may("sales", "can_delete_invoice") && seeInvoices
    val collect get() = may("customers", "can_collect_debt")
    val countStock get() = may("inventory")
    val changeRate get() = may("settings", "can_change_dollar_rate", "can_change_price")
    val discount get() = may("can_give_discount", "can_change_price")
    val printAtCounter get() = may("sales")

    val seeInvoices get() = sees("sales", "customers", "reports")
    val seeItems get() = sees("sales", "inventory")
    val seeDebts get() = sees("customers", "finance", "reports")

    /** «ملخص اليوم»: today's sales and money. */
    val seeToday get() = sees("dashboard", "reports", "finance")

    /** This month, the last 7 days: the reports and finance pages. */
    val seePeriods get() = sees("reports", "finance")
}
