package com.amjaad.pos.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.LayoutDirection
import com.amjaad.pos.data.*
import com.amjaad.pos.network.ConnectionMode
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.ScreenHeader
import com.amjaad.pos.ui.tasks.*
import com.amjaad.pos.ui.theme.AmjaadMobileTheme

// Design previews with sample data, rendered without a phone (Android Studio or `android preview render`).

@Composable
private fun PhoneFrame(title: String? = null, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        AmjaadMobileTheme(darkTheme = false) {
            Surface(color = MaterialTheme.colorScheme.background) {
                Column {
                    if (title != null) ScreenHeader(title = title, onHome = {})
                    content()
                }
            }
        }
    }
}

private val sampleCustomers = listOf(
    CustomerItem(id = 1, name = "زبون عام", isGeneral = true),
    CustomerItem(id = 2, name = "محل النور للمواد الغذائية", phone = "091-0000000", totalDebt = 1250.0),
    CustomerItem(id = 3, name = "مقهى الواحة", phone = "092-0000000", totalDebt = 340.5),
    CustomerItem(id = 4, name = "ورشة السلام", phone = "094-0000000"),
)

@Preview(name = "01 Home", widthDp = 400, heightDp = 880, showBackground = true)
@Composable
private fun HomePreview() {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        AmjaadMobileTheme(darkTheme = false) {
            Surface(color = MaterialTheme.colorScheme.background) {
                Column {
                    HomeTopBar(shopName = "محل الأمل للمواد الغذائية", connectionMode = ConnectionMode.WIFI_LAN)
                    HomeScreen(
                        todaySalesLyd = 1842.5,
                        todayInvoiceCount = 37,
                        usdRate = 7.0,
                        canEditUsdRate = true,
                        onEditUsdRate = {},
                        onOpen = {},
                    )
                }
            }
        }
    }
}

private val sampleSale = MainUiState(
    isPaired = true,
    customers = sampleCustomers,
    selectedCustomerId = 1,
    paymentMethod = "CASH",
    cashReceived = "50",
    cart = listOf(
        CartItem(
            key = "p_1_base", productId = 1, name = "سكر 1 كيلو", unitLabel = "قطعة", packagingId = null,
            containedUnits = 1.0, quantity = 2.0, unitPriceLyd = 6.5, minPriceLyd = 0.0, availableBaseStock = 40.0,
        ),
        CartItem(
            key = "p_2_base", productId = 2, name = "زيت ذرة 1 لتر", unitLabel = "قطعة", packagingId = null,
            containedUnits = 1.0, quantity = 1.0, unitPriceLyd = 14.0, minPriceLyd = 0.0, availableBaseStock = 12.0,
        ),
        CartItem(
            key = "p_3_base", productId = 3, name = "شاي 100 غرام", unitLabel = "قطعة", packagingId = null,
            containedUnits = 1.0, quantity = 3.0, unitPriceLyd = 4.5, minPriceLyd = 0.0, availableBaseStock = 9.0,
        ),
    ),
)

private val sampleItems = listOf(
    CatalogProduct(id = 1, name = "سكر 1 كيلو", category = "مواد غذائية", stock = 40.0, minStock = 5.0, sellPriceLyd = 6.5),
    CatalogProduct(
        id = 4, name = "مياه معدنية 1.5 لتر", category = "مشروبات", stock = 96.0, minStock = 12.0, sellPriceLyd = 1.5,
        packagings = listOf(ProductPackaging(id = 1, productId = 4, packageName = "كرتونة", containedUnits = 12.0, salePriceLyd = 16.0)),
    ),
    CatalogProduct(id = 3, name = "شاي 100 غرام", category = "مواد غذائية", stock = 4.0, minStock = 5.0, sellPriceLyd = 4.5),
    CatalogProduct(id = 5, name = "صابون سائل برائحة الليمون 750 مل للمطبخ", category = "تنظيف", stock = 18.0, minStock = 2.0, sellPriceLyd = 9.25),
    CatalogProduct(id = 6, name = "قهوة 200 غرام", category = "مواد غذائية", stock = 0.0, minStock = 3.0, sellPriceLyd = 12.0),
)

@Composable
private fun SellFrame(state: MainUiState, startWithInvoice: Boolean) {
    PhoneFrame(title = "بيع") {
        PosSellScreen(
            state = state, onBarcodeScanned = {}, onSearchChange = {}, onSelectCategory = {}, onLoadMoreItems = {},
            onAddToCart = { _, _ -> },
            onUpdateQty = { _, _ -> }, onUpdatePrice = { _, _ -> }, onRemoveCartItem = {}, onSelectCustomer = {},
            onSelectPaymentMethod = {}, onCustomPaidChange = {}, onCashReceivedChange = {}, onCashExact = {},
            onSetDiscountMode = {}, onSetDiscountInput = {}, onApplyDiscountPreset = {}, onSetProformaMode = {},
            onSubmitSale = {}, startWithInvoice = startWithInvoice,
        )
    }
}

@Preview(name = "02 Sell", widthDp = 400, heightDp = 880, showBackground = true)
@Composable
private fun SellPreview() = SellFrame(
    sampleSale.copy(catalogProducts = sampleItems, catalogCategories = listOf("تنظيف", "مشروبات", "مواد غذائية")),
    startWithInvoice = false,
)

@Preview(name = "02 Sell invoice", widthDp = 400, heightDp = 1500, showBackground = true)
@Composable
private fun SellInvoicePreview() = SellFrame(sampleSale, startWithInvoice = true)

@Preview(name = "03 Returns", widthDp = 400, heightDp = 1250, showBackground = true)
@Composable
private fun ReturnsPreview() {
    val invoice = InvoiceDetail(
        id = 1046, createdAt = "2026-12-14T15:40:00.000Z", customerName = "محل النور للمواد الغذائية",
        totalLyd = 41.5, paidLyd = 41.5,
        items = listOf(
            InvoiceItemLine(id = 1, productName = "سكر 1 كيلو", quantity = 3.0, unitPriceLyd = 6.5, productUnit = "قطعة"),
            InvoiceItemLine(id = 2, productName = "زيت ذرة 1 لتر", quantity = 1.0, unitPriceLyd = 14.0, productUnit = "قطعة"),
            InvoiceItemLine(id = 3, productName = "شاي 100 غرام", quantity = 2.0, unitPriceLyd = 4.5, productUnit = "قطعة", returnedQuantity = 2.0),
        ),
    )
    PhoneFrame(title = "إرجاع بضاعة") {
        ReturnsContent(
            state = ReturnsUiState(invoice = invoice, returnQty = mapOf(1 to 1.0)),
            onSearch = {}, onOpenInvoice = {}, onChangeQty = { _, _ -> }, onSetQty = { _, _ -> },
            onReturnEverything = {}, onBack = {}, onSubmit = {}, onStartOver = {}, onHome = {}, onDismissError = {},
        )
    }
}

@Preview(name = "04 Payment", widthDp = 400, heightDp = 1150, showBackground = true)
@Composable
private fun PaymentPreview() {
    PhoneFrame(title = "قبض دفعة من زبون") {
        PaymentContent(
            state = PaymentUiState(customers = sampleCustomers, customer = sampleCustomers[1], amountText = "500"),
            onSearch = {}, onPick = {}, onBack = {}, onAmount = {}, onPayWholeDebt = {}, onMethod = {},
            onSubmit = {}, onStartOver = {}, onHome = {}, onDismissError = {},
        )
    }
}

@Preview(name = "05 Payment list", widthDp = 400, heightDp = 760, showBackground = true)
@Composable
private fun PaymentListPreview() {
    PhoneFrame(title = "قبض دفعة من زبون") {
        PaymentContent(
            state = PaymentUiState(customers = sampleCustomers),
            onSearch = {}, onPick = {}, onBack = {}, onAmount = {}, onPayWholeDebt = {}, onMethod = {},
            onSubmit = {}, onStartOver = {}, onHome = {}, onDismissError = {},
        )
    }
}

@Preview(name = "06 Stock count", widthDp = 400, heightDp = 1250, showBackground = true)
@Composable
private fun StockCountPreview() {
    val items = listOf(
        StocktakeItem(id = 1, productId = 1, productName = "سكر 1 كيلو", barcode = "6221234567890", systemStock = 40.0, countedStock = 38.0, difference = -2.0, isCounted = 1),
        StocktakeItem(id = 2, productId = 2, productName = "زيت ذرة 1 لتر", barcode = "6221234567891", systemStock = 12.0),
    )
    val session = StocktakeSessionDetail(
        id = 7, title = "جرد من الهاتف 2026/12/15", warehouseName = "المحل", totalItemsCount = 184,
        countedItemsCount = 63, matchedItemsCount = 55, shortageItemsCount = 6, surplusItemsCount = 2, items = items,
    )
    PhoneFrame(title = "جرد بالكاميرا") {
        StockCountContent(
            state = StockCountUiState(session = session, current = items[1], countText = "11", lastSaved = items[0]),
            isOwner = true,
            onStart = {}, onOpen = {}, onClose = {}, onScan = {}, onSearch = {}, onSelect = {}, onCountText = {},
            onBump = {}, onSave = {}, onCancel = {}, onRequestApply = {}, onDismissApply = {}, onConfirmApply = {},
            onHome = {}, onDismissError = {},
        )
    }
}

@Preview(name = "07 Reports", widthDp = 400, heightDp = 1900, showBackground = true)
@Composable
private fun ReportsPreview() {
    val report = MobileReport(
        period = "month", from = "2026-12-01", to = "2026-12-15", isOwner = true,
        invoiceCount = 412, netSalesLyd = 18240.5, returnsLyd = 310.0, collectedLyd = 16980.0,
        customerPaymentsLyd = 2150.0, newCreditLyd = 1420.0, outstandingDebtLyd = 3870.25,
        grossProfitLyd = 4120.75, expensesLyd = 1630.0, netAfterExpensesLyd = 2490.75, lowStockCount = 3,
        topProducts = listOf(
            ReportTopProduct("سكر 1 كيلو", 420.0, 2730.0),
            ReportTopProduct("زيت ذرة 1 لتر", 160.0, 2240.0),
            ReportTopProduct("أرز 5 كيلو", 70.0, 1855.0),
        ),
        topDebtors = listOf(ReportDebtor(2, "محل النور للمواد الغذائية", 1250.0), ReportDebtor(3, "مقهى الواحة", 340.5)),
        lowStockItems = listOf(
            ReportLowStock(5, "شاي 100 غرام", 0.0, 10.0),
            ReportLowStock(6, "مصباح LED", 3.0, 10.0),
        ),
    )
    PhoneFrame(title = "التقارير") {
        ReportsContent(state = ReportsUiState(period = "month", report = report), onPeriod = {}, onDismissError = {})
    }
}
