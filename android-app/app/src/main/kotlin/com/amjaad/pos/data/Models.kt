package com.amjaad.pos.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class QrPairingPayload(
    val v: Int = 1,
    val shopName: String = "",
    val lanUrls: List<String> = emptyList(),
    val remoteUrl: String = "",
    val code: String = "",
    val secret: String = "",
    val role: String = "admin",
)

@Serializable
data class PairedDeviceInfo(
    val id: Int = 0,
    val deviceName: String = "",
    val role: String = "salesman",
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
)

@Serializable
data class PairRedeemResponse(
    val token: String = "",
    val device: PairedDeviceInfo = PairedDeviceInfo(),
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
    val ownerOnly: Boolean = false,
)

@Serializable
data class MobileOverviewResponse(
    val shopName: String = "أمجاد للمبيعات",
    val shopPhone: String = "",
    val shopAddress: String = "",
    val footerNote: String = "",
    val usdExchangeRate: Double = 7.0,
    val serverTime: String = "",
    val isOwner: Boolean = false,
    val permissions: List<String> = emptyList(),
    val maxDiscountPct: Double = 0.0,
    val activeShift: ActiveShiftInfo? = null,
    val today: TodayStats = TodayStats(),
    val vaults: List<VaultItem> = emptyList(),
    val lowStockItems: List<LowStockItem> = emptyList(),
    val recentEvents: List<LiveShopEvent> = emptyList(),
)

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
)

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
