package com.amjaad.pos.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** The QR code in the PC's settings: where the shop's computer is. Before PC 1.3.0 it also held a sign-in code, which is not used any more. */
@Serializable
data class ShopLinkQr(
    val v: Int = 1,
    val shopName: String = "",
    val lanUrls: List<String> = emptyList(),
    val remoteUrl: String = "",
)

@Serializable
data class PairedDeviceInfo(
    val id: Int = 0,
    val deviceName: String = "",
    val role: String = "user",
    val permissions: List<String> = emptyList(),
)

@Serializable
data class PairedShopInfo(
    val name: String = "أمجاد للمبيعات",
    val phone: String = "",
    val address: String = "",
    val footerNote: String = "",
    val usdExchangeRate: Double = 7.0,
    val lanUrls: List<String> = emptyList(),
    val remoteUrl: String = "",
    val signpostUrl: String = "",
    val signpostKey: String = "",
)

@Serializable
data class PairRedeemResponse(
    val token: String = "",
    val device: PairedDeviceInfo = PairedDeviceInfo(),
    val username: String = "",
    val shop: PairedShopInfo = PairedShopInfo(),
)

@Serializable
data class ActiveShiftInfo(
    val id: Int = 0,
    val sessionNumber: String = "",
    val cashierUsername: String = "",
    val openedAt: String = "",
    val openingFloatLyd: Double = 0.0,
)

@Serializable
data class TodayStats(
    val invoiceCount: Int = 0,
    val totalSalesLyd: Double = 0.0,
    val totalSalesUsd: Double = 0.0,
    val cashSalesLyd: Double = 0.0,
    val returnsLyd: Double = 0.0,
    val expensesLyd: Double = 0.0,
)

@Serializable
data class VaultItem(
    val id: Int = 0,
    val name: String = "",
    val type: String = "",
    val currency: String = "LYD",
    val balance: Double = 0.0,
)

@Serializable
data class LowStockItem(
    val id: Int = 0,
    val name: String = "",
    val barcode: String = "",
    val stock: Double = 0.0,
    val minStock: Double = 0.0,
    val unit: String = "قطعة",
    val sellPriceLyd: Double = 0.0,
)

@Serializable
data class LiveShopEvent(
    val id: Int = 0,
    val timestamp: String = "",
    val type: String = "",
    val severity: String = "info",
    val title: String = "",
    val description: String = "",
    val amountLyd: Double? = null,
    val newUsdRate: Double? = null,
    val actor: String = "",
    val sourceDevice: String = "pc",
    val entityType: String? = null,
    val entityId: Int? = null,
    /** Something changed that this user may not read: refresh, and show nothing. */
    val quiet: Boolean = false,
)

@Serializable
data class MobileOverviewResponse(
    val shopName: String = "أمجاد للمبيعات",
    val shopPhone: String = "",
    val shopAddress: String = "",
    val footerNote: String = "",
    val usdExchangeRate: Double = 7.0,
    val serverTime: String = "",
    val username: String = "",
    val isOwner: Boolean = false,
    val permissions: List<String> = emptyList(),
    val maxDiscountPct: Double = 0.0,
    val activeShift: ActiveShiftInfo? = null,
    val today: TodayStats = TodayStats(),
    val vaults: List<VaultItem> = emptyList(),
    val lowStockItems: List<LowStockItem> = emptyList(),
    val recentEvents: List<LiveShopEvent> = emptyList(),
) {
    val access: Access get() = Access(isOwner, permissions.toSet())
}

@Serializable
data class ProductPackaging(
    val id: Int = 0,
    val productId: Int = 0,
    val packageName: String = "",
    val barcode: String = "",
    val containedUnits: Double = 1.0,
    val salePriceLyd: Double = 0.0,
)

@Serializable
data class ProductPriceTier(
    val id: Int = 0,
    val minQty: Double = 1.0,
    val priceLyd: Double = 0.0,
)

@Serializable
data class CatalogProduct(
    val id: Int = 0,
    val name: String = "",
    val barcode: String? = null,
    val category: String = "",
    val unit: String = "قطعة",
    val stock: Double = 0.0,
    val minStock: Double = 0.0,
    val sellPriceLyd: Double = 0.0,
    val minSellPriceLyd: Double = 0.0,
    val packagings: List<ProductPackaging> = emptyList(),
    val tiers: List<ProductPriceTier> = emptyList(),
)

@Serializable
data class CatalogLookupResponse(
    val matchedPackaging: ProductPackaging? = null,
    val products: List<CatalogProduct> = emptyList(),
    /** Not sent by shop PCs before 1.1.8: those send one list of 30 items. */
    val hasMore: Boolean = false,
    /** Sent with the first page of the whole list. */
    val categories: List<String> = emptyList(),
)

@Serializable
data class CustomerItem(
    val id: Int = 0,
    val name: String = "",
    val phone: String? = null,
    val isGeneral: Boolean = false,
    val creditLimitLyd: Double = 0.0,
    val totalDebt: Double = 0.0,
)

@Serializable
data class InvoiceSummary(
    val id: Int = 0,
    val createdAt: String = "",
    val customerId: Int? = null,
    val customerName: String? = null,
    val totalLyd: Double = 0.0,
    val paidLyd: Double = 0.0,
    val discountLyd: Double = 0.0,
    val paymentMethod: String = "CASH",
    val status: String = "PAID",
    val type: String = "Standard",
    val createdBy: String? = null,
)

@Serializable
data class InvoiceItemLine(
    val id: Int = 0,
    val productId: Int = 0,
    val productName: String = "",
    val quantity: Double = 1.0,
    val unitPriceLyd: Double = 0.0,
    val containedUnits: Double = 1.0,
    val unit: String = "قطعة",
    val productUnit: String? = null,
    val packagingId: Int? = null,
    val returnedQuantity: Double = 0.0,
) {
    /** How much of this line can still be brought back (in the unit it was sold in). */
    val returnableQuantity: Double
        get() = (quantity - returnedQuantity).coerceAtLeast(0.0)

    val displayUnit: String
        get() = productUnit?.takeIf { it.isNotBlank() } ?: unit
}

@Serializable
data class InvoiceDetail(
    val id: Int = 0,
    val createdAt: String = "",
    val customerName: String = "زبون عادي",
    val totalLyd: Double = 0.0,
    val paidLyd: Double = 0.0,
    val discountLyd: Double = 0.0,
    val paymentMethod: String = "CASH",
    val status: String = "PAID",
    val type: String = "Standard",
    val createdBy: String = "",
    val items: List<InvoiceItemLine> = emptyList(),
)

@Serializable
data class CreateInvoiceLineRequest(
    val productId: Int,
    val quantity: Double,
    val unitPriceLyd: Double,
    val packagingId: Int? = null,
    val containedUnits: Double = 1.0,
)

@Serializable
data class CreateInvoiceRequest(
    val customerId: Int,
    val paymentMethod: String,
    val paidLyd: Double,
    val type: String = "Standard",
    val discountMode: String = "lyd",
    val discountPct: Double = 0.0,
    val invoiceDiscountLyd: Double = 0.0,
    /** The dollar these prices belong to; the shop refuses the sale when it has changed since. */
    val exchangeRate: Double = 0.0,
    val items: List<CreateInvoiceLineRequest>,
)

@Serializable
data class CreateInvoiceResponse(
    val id: Int = 0,
    val createdAt: String = "",
    val customerName: String = "زبون عادي",
    val totalLyd: Double = 0.0,
    val paidLyd: Double = 0.0,
    val paymentMethod: String = "CASH",
    val status: String = "PAID",
    val type: String = "Standard",
    val discountLyd: Double = 0.0,
)

@Serializable
data class PrintJobResponse(
    val jobId: Int = 0,
    val status: String = "pending",
)

@Serializable
data class UpdateUsdRateRequest(
    val usd_exchange_rate: Double,
    val syncProducts: Boolean = true,
)

@Serializable
data class UpdateUsdRateResponse(
    val success: Boolean = false,
    val usd_exchange_rate: Double = 7.0,
    val updatedCount: Int = 0,
    val message: String = "",
)

data class CartItem(
    val key: String,
    val productId: Int,
    val name: String,
    val unitLabel: String,
    val packagingId: Int?,
    val containedUnits: Double,
    val quantity: Double,
    val unitPriceLyd: Double,
    val listPriceLyd: Double = unitPriceLyd,
    val minPriceLyd: Double,
    val availableBaseStock: Double,
)

// ---------------------------------------------------------------------------
// Returns, customer payments, stock count and reports (phone tasks)
// ---------------------------------------------------------------------------

@Serializable
data class ReturnLineRequest(
    val itemId: Int,
    val returnQty: Double,
)

@Serializable
data class ReturnItemsRequest(
    val items: List<ReturnLineRequest>,
)

@Serializable
data class ReturnItemsResponse(
    val success: Boolean = false,
    val refundedLyd: Double = 0.0,
    val returnedValueLyd: Double = 0.0,
)

@Serializable
data class CustomerPaymentRequest(
    val amountLyd: Double,
    val paymentMethod: String,
    val description: String? = null,
)

@Serializable
data class CustomerPaymentResponse(
    val id: Int = 0,
    val amountLyd: Double = 0.0,
    val paymentMethod: String = "CASH",
    val customerName: String = "",
    val balanceAfterLyd: Double = 0.0,
    val creditAfterLyd: Double = 0.0,
)

@Serializable
data class WarehouseItem(
    val id: Int = 0,
    val name: String = "",
    val isDefault: Boolean = false,
    val isActive: Boolean = true,
)

@Serializable
data class StocktakeSession(
    val id: Int = 0,
    val sessionNumber: String = "",
    val title: String = "",
    val status: String = "in_progress",
    val warehouseId: Int = 1,
    val warehouseName: String = "",
    val createdAt: String = "",
    val createdBy: String? = null,
    val totalItemsCount: Int = 0,
    val countedItemsCount: Int = 0,
    val matchedItemsCount: Int = 0,
    val surplusItemsCount: Int = 0,
    val shortageItemsCount: Int = 0,
) {
    val isOpen: Boolean get() = status == "in_progress"
    val changedItemsCount: Int get() = surplusItemsCount + shortageItemsCount
}

@Serializable
data class StocktakeItem(
    val id: Int = 0,
    val productId: Int = 0,
    val productName: String = "",
    val barcode: String? = null,
    val unit: String = "قطعة",
    val systemStock: Double = 0.0,
    val countedStock: Double? = null,
    val difference: Double = 0.0,
    val isCounted: Int = 0,
) {
    val counted: Boolean get() = isCounted == 1 && countedStock != null
}

@Serializable
data class StocktakeSessionDetail(
    val id: Int = 0,
    val sessionNumber: String = "",
    val title: String = "",
    val status: String = "in_progress",
    val warehouseId: Int = 1,
    val warehouseName: String = "",
    val createdAt: String = "",
    val totalItemsCount: Int = 0,
    val countedItemsCount: Int = 0,
    val matchedItemsCount: Int = 0,
    val surplusItemsCount: Int = 0,
    val shortageItemsCount: Int = 0,
    val items: List<StocktakeItem> = emptyList(),
) {
    /** Counted products whose count differs from the system; applying changes their stock. */
    val changedItemsCount: Int get() = surplusItemsCount + shortageItemsCount

    fun withStats(s: StocktakeSession): StocktakeSessionDetail = copy(
        status = s.status,
        totalItemsCount = s.totalItemsCount,
        countedItemsCount = s.countedItemsCount,
        matchedItemsCount = s.matchedItemsCount,
        surplusItemsCount = s.surplusItemsCount,
        shortageItemsCount = s.shortageItemsCount,
    )
}

@Serializable
data class CreateStocktakeRequest(
    val title: String,
    val warehouseId: Int,
    val type: String = "periodic",
    val category: String = "all",
    val notes: String = "",
)

@Serializable
data class UpdateStocktakeItemRequest(
    val countedStock: Double,
)

@Serializable
data class StocktakeItemUpdateResponse(
    val item: StocktakeItem = StocktakeItem(),
    val session: StocktakeSession = StocktakeSession(),
)

@Serializable
data class StocktakeApplyResponse(
    val success: Boolean = false,
    val message: String = "",
)

@Serializable
data class ReportTopProduct(
    val name: String = "",
    val quantity: Double = 0.0,
    val revenueLyd: Double = 0.0,
)

@Serializable
data class ReportDebtor(
    val id: Int = 0,
    val name: String = "",
    val debtLyd: Double = 0.0,
)

@Serializable
data class ReportLowStock(
    val id: Int = 0,
    val name: String = "",
    val stock: Double = 0.0,
    val minStock: Double = 0.0,
    val unit: String = "قطعة",
)

/** GET /mobile/report: profit is only present for users who may see costs. */
@Serializable
data class MobileReport(
    val period: String = "today",
    val from: String = "",
    val to: String = "",
    val isOwner: Boolean = false,
    val invoiceCount: Int = 0,
    val grossSalesLyd: Double = 0.0,
    val returnsLyd: Double = 0.0,
    val returnCount: Int = 0,
    val netSalesLyd: Double = 0.0,
    val discountLyd: Double = 0.0,
    val collectedLyd: Double = 0.0,
    val customerPaymentsLyd: Double = 0.0,
    val refundsLyd: Double = 0.0,
    val newCreditLyd: Double = 0.0,
    val outstandingDebtLyd: Double = 0.0,
    val lowStockCount: Int = 0,
    val grossProfitLyd: Double? = null,
    val expensesLyd: Double? = null,
    val netAfterExpensesLyd: Double? = null,
    val topProducts: List<ReportTopProduct> = emptyList(),
    val topDebtors: List<ReportDebtor> = emptyList(),
    val lowStockItems: List<ReportLowStock> = emptyList(),
)
