package com.amjaad.pos.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.amjaad.pos.data.CartItem
import com.amjaad.pos.data.CatalogProduct
import com.amjaad.pos.data.CustomerItem
import com.amjaad.pos.data.ProductPackaging
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.quantityInCart
import com.amjaad.pos.ui.theme.Shop
import kotlinx.coroutines.flow.first

@Composable
fun PosSellScreen(
    state: MainUiState,
    onBarcodeScanned: (String) -> Unit,
    onSearchChange: (String) -> Unit,
    onSelectCategory: (String) -> Unit,
    onLoadMoreItems: () -> Unit,
    onAddToCart: (CatalogProduct, ProductPackaging?) -> Unit,
    onUpdateQty: (String, Double) -> Unit,
    onUpdatePrice: (String, Double) -> Unit,
    onRemoveCartItem: (String) -> Unit,
    onSelectCustomer: (Int) -> Unit,
    onSelectPaymentMethod: (String) -> Unit,
    onCustomPaidChange: (String) -> Unit,
    onCashReceivedChange: (String) -> Unit,
    onCashExact: () -> Unit,
    onSetDiscountMode: (String) -> Unit,
    onSetDiscountInput: (String) -> Unit,
    onApplyDiscountPreset: (Int) -> Unit,
    onSetProformaMode: (Boolean) -> Unit,
    onSubmitSale: () -> Unit,
    startWithInvoice: Boolean = false,
) {
    // The items of the shop, or the invoice with its payment once "أكمل البيع" is pressed
    var invoiceOpen by rememberSaveable { mutableStateOf(startWithInvoice) }
    val itemList = rememberLazyListState()
    var customerPickerOpen by remember { mutableStateOf(false) }
    var moreOptions by rememberSaveable { mutableStateOf(false) }
    var editingPriceItem by remember { mutableStateOf<CartItem?>(null) }
    var editingQtyItem by remember { mutableStateOf<CartItem?>(null) }

    val selectedCustomer = remember(state.customers, state.selectedCustomerId) {
        state.customers.find { it.id == state.selectedCustomerId }
            ?: state.customers.firstOrNull { it.isGeneral }
            ?: state.customers.firstOrNull()
    }

    LaunchedEffect(state.cart.isEmpty()) {
        if (state.cart.isEmpty()) {
            invoiceOpen = false
            itemList.scrollToItem(0)
        }
    }
    LaunchedEffect(state.searchQuery, state.catalogCategory) { itemList.scrollToItem(0) }
    BackHandler(enabled = invoiceOpen) { invoiceOpen = false }

    if (!invoiceOpen || state.cart.isEmpty()) {
        ShopItems(
            state = state,
            listState = itemList,
            onBarcodeScanned = onBarcodeScanned,
            onSearchChange = onSearchChange,
            onSelectCategory = onSelectCategory,
            onLoadMoreItems = onLoadMoreItems,
            onAddToCart = onAddToCart,
            onOpenInvoice = { invoiceOpen = true },
        )
    } else {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item {
                BigOutlineButton(
                    text = "أضف أصنافاً أخرى",
                    icon = Icons.Default.Add,
                    onClick = { invoiceOpen = false },
                )
            }
            item {
                CartCard(
                    state = state,
                    onUpdateQty = onUpdateQty,
                    onRemove = onRemoveCartItem,
                    onEditPrice = { editingPriceItem = it },
                    onEditQty = { editingQtyItem = it },
                )
            }
            item {
                PayCard(
                    state = state,
                    customer = selectedCustomer,
                    moreOptions = moreOptions,
                    onToggleMoreOptions = { moreOptions = !moreOptions },
                    onPickCustomer = { customerPickerOpen = true },
                    onSelectPaymentMethod = onSelectPaymentMethod,
                    onCustomPaidChange = onCustomPaidChange,
                    onCashReceivedChange = onCashReceivedChange,
                    onCashExact = onCashExact,
                    onSetDiscountMode = onSetDiscountMode,
                    onSetDiscountInput = onSetDiscountInput,
                    onApplyDiscountPreset = onApplyDiscountPreset,
                    onSetProformaMode = onSetProformaMode,
                    onSubmitSale = onSubmitSale,
                )
            }
        }
    }

    if (customerPickerOpen) {
        CustomerPickerDialog(
            customers = state.customers,
            selectedId = selectedCustomer?.id,
            onPick = {
                onSelectCustomer(it)
                customerPickerOpen = false
            },
            onDismiss = { customerPickerOpen = false },
        )
    }

    editingPriceItem?.let { item ->
        PriceDialog(
            item = item,
            onApply = { price ->
                onUpdatePrice(item.key, price)
                editingPriceItem = null
            },
            onDismiss = { editingPriceItem = null },
        )
    }

    editingQtyItem?.let { item ->
        QuantityDialog(
            item = item,
            onApply = { qty ->
                onUpdateQty(item.key, qty - item.quantity)
                editingQtyItem = null
            },
            onDismiss = { editingQtyItem = null },
        )
    }
}

/** Search and categories stay on top, the invoice button at the bottom, the items scroll in between. */
@Composable
private fun ShopItems(
    state: MainUiState,
    listState: LazyListState,
    onBarcodeScanned: (String) -> Unit,
    onSearchChange: (String) -> Unit,
    onSelectCategory: (String) -> Unit,
    onLoadMoreItems: () -> Unit,
    onAddToCart: (CatalogProduct, ProductPackaging?) -> Unit,
    onOpenInvoice: () -> Unit,
) {
    var cameraOn by rememberSaveable { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val searching = state.searchQuery.isNotBlank()
    val shown = state.catalogProducts.size

    // Scrolling with a finger puts the keyboard away
    val dragged by listState.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged) { if (dragged) focus.clearFocus() }

    // The next items are fetched a little before the end of the list is reached
    val loadMore by rememberUpdatedState(onLoadMoreItems)
    LaunchedEffect(shown, state.catalogHasMore, state.isSearchingCatalog) {
        if (!state.catalogHasMore || state.isSearchingCatalog) return@LaunchedEffect
        snapshotFlow {
            val layout = listState.layoutInfo
            layout.totalItemsCount > shown && (layout.visibleItemsInfo.lastOrNull()?.index ?: 0) >= shown - 8
        }.first { it }
        loadMore()
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.padding(top = 12.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.padding(horizontal = 16.dp),
            ) {
                BigSearchField(
                    value = state.searchQuery,
                    onValueChange = onSearchChange,
                    placeholder = "ابحث عن صنف",
                    modifier = Modifier.weight(1f),
                )
                Button(
                    onClick = {
                        focus.clearFocus()
                        cameraOn = !cameraOn
                    },
                    shape = RoundedCornerShape(16.dp),
                    contentPadding = PaddingValues(horizontal = 14.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (cameraOn) Shop.tones.bad else Shop.tones.action,
                        contentColor = Color.White,
                    ),
                    modifier = Modifier.height(60.dp),
                ) {
                    Icon(
                        if (cameraOn) Icons.Default.Close else Icons.Default.QrCodeScanner,
                        contentDescription = null,
                        modifier = Modifier.size(26.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(if (cameraOn) "إغلاق" else "باركود", style = MaterialTheme.typography.titleSmall)
                }
            }
            if (cameraOn) {
                Box(modifier = Modifier.padding(horizontal = 16.dp)) {
                    CameraBarcodeScanner(
                        hintText = "وجّه الكاميرا على باركود الصنف",
                        onCodeScanned = onBarcodeScanned,
                    )
                }
            }
            if (!searching && state.catalogCategories.size > 1) {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    item(key = "all") {
                        CategoryButton("كل الأصناف", selected = state.catalogCategory.isEmpty()) { onSelectCategory("") }
                    }
                    items(state.catalogCategories, key = { "c$it" }) { name ->
                        CategoryButton(name, selected = name == state.catalogCategory) { onSelectCategory(name) }
                    }
                }
            }
        }

        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // Always the first row: the list keeps its place by it, so a new search starts at the top
            item(key = "title") {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().height(32.dp)) {
                    Text(
                        when {
                            searching -> "نتائج البحث"
                            state.catalogCategory.isNotEmpty() -> state.catalogCategory
                            else -> "أصناف المحل"
                        },
                        style = MaterialTheme.typography.titleLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (state.isSearchingCatalog) CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 3.dp)
                }
            }
            items(state.catalogProducts, key = { "p${it.id}" }) { prod ->
                ProductRow(
                    prod = prod,
                    inInvoice = state.quantityInCart(prod.id),
                    onAdd = { product, packaging ->
                        focus.clearFocus()
                        onAddToCart(product, packaging)
                    },
                )
            }
            if (state.catalogProducts.isEmpty() && !state.isSearchingCatalog) {
                item(key = "none") {
                    EmptyHint(if (searching) "لا يوجد صنف بهذا الاسم أو الباركود" else "لا توجد أصناف لعرضها")
                }
            }
            if (state.isLoadingMoreItems) {
                item(key = "more") { LoadingRow() }
            } else if (state.catalogHasMore) {
                item(key = "more") { BigOutlineButton("عرض أصناف أكثر", onClick = onLoadMoreItems) }
            }
        }

        if (state.cart.isNotEmpty()) {
            Surface(color = MaterialTheme.colorScheme.surface, shadowElevation = 12.dp) {
                BigButton(
                    text = "أكمل البيع (${state.cart.size}) — ${formatLyd(state.cartNetTotalLyd)}",
                    icon = Icons.Default.ShoppingCart,
                    color = Shop.tones.good,
                    onClick = {
                        focus.clearFocus()
                        onOpenInvoice()
                    },
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                )
            }
        }
    }
}

@Composable
private fun CategoryButton(name: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(14.dp),
        color = if (selected) Shop.tones.action else MaterialTheme.colorScheme.surface,
        border = BorderStroke(if (selected) 0.dp else 1.5.dp, MaterialTheme.colorScheme.outline),
        modifier = Modifier.height(48.dp),
    ) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 18.dp)) {
            Text(
                name,
                style = MaterialTheme.typography.titleSmall,
                color = if (selected) Color.White else MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
            )
        }
    }
}

/** One item in the list. Its height does not depend on the invoice, so adding never moves the items below. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProductRow(prod: CatalogProduct, inInvoice: Double, onAdd: (CatalogProduct, ProductPackaging?) -> Unit) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surface,
        border = if (inInvoice > 0.0) BorderStroke(2.dp, Shop.tones.good) else BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(prod.name, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                        Text(formatLyd(prod.sellPriceLyd), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold)
                        Text(
                            when {
                                prod.stock <= 0.0 -> "نفد"
                                prod.stock <= prod.minStock -> "قليل: ${formatQty(prod.stock)} ${prod.unit}"
                                else -> "متوفر: ${formatQty(prod.stock)} ${prod.unit}"
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Bold,
                            color = when {
                                prod.stock <= 0.0 -> Shop.tones.bad
                                prod.stock <= prod.minStock -> Shop.tones.warn
                                else -> Shop.tones.good
                            },
                        )
                    }
                }
                Spacer(Modifier.width(10.dp))
                Button(
                    onClick = { onAdd(prod, null) },
                    enabled = prod.stock > 0.0,
                    shape = RoundedCornerShape(16.dp),
                    contentPadding = PaddingValues(horizontal = 12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Shop.tones.good, contentColor = Color.White),
                    modifier = Modifier.height(56.dp).widthIn(min = 116.dp),
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(24.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(
                        if (inInvoice > 0.0) "أضف (${formatQty(inInvoice)})" else "أضف",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.ExtraBold,
                        maxLines = 1,
                    )
                }
            }
            prod.packagings.forEach { pkg ->
                OutlinedButton(
                    onClick = { onAdd(prod, pkg) },
                    enabled = prod.stock >= pkg.containedUnits,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.5.dp, Shop.tones.warn.copy(alpha = 0.6f)),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp),
                ) {
                    Text(
                        "أضف ${pkg.packageName} (${formatQty(pkg.containedUnits)} ${prod.unit}) — ${formatLyd(pkg.salePriceLyd)}",
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
        }
    }
}

@Composable
private fun CartCard(
    state: MainUiState,
    onUpdateQty: (String, Double) -> Unit,
    onRemove: (String) -> Unit,
    onEditPrice: (CartItem) -> Unit,
    onEditQty: (CartItem) -> Unit,
) {
    val canEditPrice = state.canGiveDiscount || state.isProformaMode
    SectionCard(borderColor = Shop.tones.good.copy(alpha = 0.5f)) {
        Text(
            if (state.cart.size == 1) "الفاتورة (صنف واحد)" else "الفاتورة (${state.cart.size} أصناف)",
            style = MaterialTheme.typography.headlineSmall,
        )
        state.cart.forEachIndexed { idx, item ->
            if (idx > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outline)
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(item.name, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    IconButton(onClick = { onRemove(item.key) }, modifier = Modifier.size(48.dp)) {
                        Icon(Icons.Default.DeleteOutline, contentDescription = "احذف من الفاتورة", tint = Shop.tones.bad, modifier = Modifier.size(28.dp))
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        val discounted = item.unitPriceLyd < item.listPriceLyd - 0.005
                        Surface(onClick = { onEditPrice(item) }, enabled = canEditPrice, color = Color.Transparent) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    "${item.unitLabel}: ${formatLyd(item.unitPriceLyd)}",
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = if (discounted) Shop.tones.bad else MaterialTheme.colorScheme.onSurfaceVariant,
                                    fontWeight = if (discounted) FontWeight.Bold else FontWeight.Normal,
                                )
                                if (canEditPrice) {
                                    Spacer(Modifier.width(4.dp))
                                    Icon(Icons.Default.Edit, contentDescription = "غيّر السعر", tint = Shop.tones.action, modifier = Modifier.size(18.dp))
                                }
                            }
                        }
                        Text(
                            formatLyd(kotlin.math.round(item.quantity * item.unitPriceLyd * 100.0) / 100.0),
                            style = MaterialTheme.typography.titleLarge,
                        )
                    }
                    QuantityStepper(
                        value = item.quantity,
                        onMinus = { onUpdateQty(item.key, -1.0) },
                        onPlus = { onUpdateQty(item.key, 1.0) },
                        onValueClick = { onEditQty(item) },
                    )
                }
            }
        }
    }
}

@Composable
private fun PayCard(
    state: MainUiState,
    customer: CustomerItem?,
    moreOptions: Boolean,
    onToggleMoreOptions: () -> Unit,
    onPickCustomer: () -> Unit,
    onSelectPaymentMethod: (String) -> Unit,
    onCustomPaidChange: (String) -> Unit,
    onCashReceivedChange: (String) -> Unit,
    onCashExact: () -> Unit,
    onSetDiscountMode: (String) -> Unit,
    onSetDiscountInput: (String) -> Unit,
    onApplyDiscountPreset: (Int) -> Unit,
    onSetProformaMode: (Boolean) -> Unit,
    onSubmitSale: () -> Unit,
) {
    val total = state.cartNetTotalLyd
    val change = state.cashChangeLyd
    val cashShort = !state.isProformaMode && state.paymentMethod == "CASH" && change != null && change < -0.005

    SectionCard {
        Text("الزبون", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedButton(
            onClick = onPickCustomer,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.5.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier
                .fillMaxWidth()
                .height(62.dp),
        ) {
            Icon(Icons.Default.Person, contentDescription = null, modifier = Modifier.size(26.dp))
            Spacer(Modifier.width(8.dp))
            Text(
                customer?.name ?: "زبون عام",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                modifier = Modifier.weight(1f),
            )
            if (customer != null && customer.totalDebt > 0.005) {
                StatusPill("عليه ${formatLyd(customer.totalDebt)}", Tone.Bad)
            }
            Icon(Icons.Default.ExpandMore, contentDescription = null)
        }

        HorizontalDivider(color = MaterialTheme.colorScheme.outline)
        if (state.combinedDiscountLyd > 0.005) {
            MoneyLine("قبل الخصم", formatLyd(total + state.combinedDiscountLyd))
            MoneyLine("الخصم", "− ${formatLyd(state.combinedDiscountLyd)}", tone = Tone.Bad)
        }
        MoneyLine(if (state.isProformaMode) "قيمة عرض السعر" else "المطلوب", formatLyd(total), big = true)

        if (!state.isProformaMode) {
            Text("كيف دفع الزبون؟", style = MaterialTheme.typography.titleMedium)
            ChoiceGrid(
                options = listOf("CASH" to "نقداً", "CARD" to "بطاقة", "TRANSFER" to "حوالة", "CREDIT" to "دين (آجل)"),
                selected = state.paymentMethod,
                onSelect = onSelectPaymentMethod,
            )
            when (state.paymentMethod) {
                "CASH" -> {
                    BigAmountField(
                        value = state.cashReceived,
                        onValueChange = onCashReceivedChange,
                        label = "المبلغ الذي أعطاه الزبون",
                        isError = cashShort,
                    )
                    BigOutlineButton(text = "الزبون دفع المبلغ بالضبط", onClick = onCashExact)
                    if (change != null) {
                        if (change >= -0.005) {
                            MoneyLine("الباقي للزبون", formatLyd(change.coerceAtLeast(0.0)), tone = Tone.Good, big = true)
                        } else {
                            MoneyLine("ناقص", formatLyd(-change), tone = Tone.Bad, big = true)
                        }
                    }
                }
                "CREDIT" -> {
                    if (customer == null || customer.isGeneral) {
                        Text(
                            "الزبون العام لا يشتري بالدين. اختر اسم الزبون أولاً من الأعلى.",
                            style = MaterialTheme.typography.bodyLarge,
                            color = Shop.tones.bad,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    BigAmountField(
                        value = state.customPaidLyd,
                        onValueChange = onCustomPaidChange,
                        label = "دفع الآن (اتركه فارغاً إذا كان كله ديناً)",
                    )
                    val paidNow = (state.customPaidLyd.toDoubleOrNull() ?: 0.0).coerceIn(0.0, total)
                    MoneyLine("يُسجَّل ديناً عليه", formatLyd(total - paidNow), tone = Tone.Warn, big = true)
                }
                else -> Text(
                    "يُسجَّل المبلغ كاملاً مدفوعاً ${paymentMethodWord(state.paymentMethod)}.",
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        TextButton(onClick = onToggleMoreOptions, modifier = Modifier.fillMaxWidth()) {
            Text(
                if (moreOptions) "إخفاء الخيارات الأخرى" else "خيارات أخرى: خصم، عرض سعر",
                style = MaterialTheme.typography.titleSmall,
            )
            Icon(if (moreOptions) Icons.Default.ExpandLess else Icons.Default.ExpandMore, contentDescription = null)
        }
        if (moreOptions) {
            Text("نوع الورقة", style = MaterialTheme.typography.titleSmall)
            ChoiceGrid(
                options = listOf("sale" to "فاتورة بيع", "quote" to "عرض سعر فقط"),
                selected = if (state.isProformaMode) "quote" else "sale",
                onSelect = { onSetProformaMode(it == "quote") },
            )
            if (state.isProformaMode) {
                Text(
                    "عرض السعر لا يُنقص المخزون ولا يُسجَّل بيعاً أو ديناً.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (state.canGiveDiscount || state.isProformaMode) {
                Text("خصم على الفاتورة كلها", style = MaterialTheme.typography.titleSmall)
                ChoiceGrid(
                    options = listOf("lyd" to "بالدينار", "pct" to "بالنسبة %"),
                    selected = state.discountMode,
                    onSelect = onSetDiscountMode,
                )
                BigAmountField(
                    value = state.discountInput,
                    onValueChange = onSetDiscountInput,
                    label = "قيمة الخصم",
                    suffix = if (state.discountMode == "pct") "%" else "د.ل",
                    supportingText = if (!state.isProformaMode && state.overview.maxDiscountPct > 0.0) {
                        "أقصى خصم مسموح لك: ${state.overview.maxDiscountPct.toInt()}%"
                    } else null,
                )
                ChoiceGrid(
                    options = listOf("5" to "5%", "10" to "10%", "15" to "15%"),
                    selected = if (state.discountMode == "pct") formatQty(state.parsedDiscountValue) else "",
                    onSelect = { onApplyDiscountPreset(it.toInt()) },
                    columns = 3,
                    height = 50.dp,
                )
            } else {
                Text(
                    "الخصم متاح لمن لديه صلاحية الخصم فقط.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        BigButton(
            text = if (state.isProformaMode) "احفظ عرض السعر" else "تم — احفظ الفاتورة",
            onClick = onSubmitSale,
            color = Shop.tones.good,
            loading = state.isCheckingOut,
            enabled = !cashShort,
            height = 70.dp,
        )
    }
}

@Composable
private fun CustomerPickerDialog(
    customers: List<CustomerItem>,
    selectedId: Int?,
    onPick: (Int) -> Unit,
    onDismiss: () -> Unit,
) {
    var query by remember { mutableStateOf("") }
    val shown = remember(customers, query) {
        val q = query.trim()
        customers
            .filter { q.isEmpty() || it.name.contains(q, ignoreCase = true) || (it.phone ?: "").contains(q) }
            .sortedWith(compareByDescending<CustomerItem> { it.isGeneral }.thenBy { it.name })
    }
    Dialog(onDismissRequest = onDismiss) {
        Surface(shape = RoundedCornerShape(24.dp), color = MaterialTheme.colorScheme.surface) {
            Column(
                modifier = Modifier
                    .padding(16.dp)
                    .heightIn(max = 600.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("اختر الزبون", style = MaterialTheme.typography.headlineSmall)
                BigSearchField(value = query, onValueChange = { query = it }, placeholder = "ابحث بالاسم أو الهاتف")
                LazyColumn(
                    modifier = Modifier.weight(1f, fill = false),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(shown, key = { it.id }) { c ->
                        val isOn = c.id == selectedId
                        Surface(
                            onClick = { onPick(c.id) },
                            shape = RoundedCornerShape(16.dp),
                            color = if (isOn) Shop.tones.action.copy(alpha = 0.1f) else MaterialTheme.colorScheme.surface,
                            border = BorderStroke(if (isOn) 2.dp else 1.dp, if (isOn) Shop.tones.action else MaterialTheme.colorScheme.outline),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 14.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    if (c.isGeneral) "${c.name} (بدون اسم)" else c.name,
                                    style = MaterialTheme.typography.titleMedium,
                                    modifier = Modifier.weight(1f),
                                )
                                if (c.totalDebt > 0.005) StatusPill("عليه ${formatLyd(c.totalDebt)}", Tone.Bad)
                            }
                        }
                    }
                }
                BigOutlineButton(text = "إغلاق", onClick = onDismiss)
            }
        }
    }
}

@Composable
private fun PriceDialog(item: CartItem, onApply: (Double) -> Unit, onDismiss: () -> Unit) {
    var priceText by remember(item.key) { mutableStateOf(formatQty(item.unitPriceLyd)) }
    val parsed = parseAmount(priceText)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("سعر ${item.name}", style = MaterialTheme.typography.headlineSmall) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    "السعر الأصلي: ${formatLyd(item.listPriceLyd)}" +
                        if (item.minPriceLyd > 0.0) "\nأقل سعر مسموح: ${formatLyd(item.minPriceLyd)}" else "",
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                BigAmountField(value = priceText, onValueChange = { priceText = it }, label = "السعر الجديد")
            }
        },
        confirmButton = {
            Button(
                onClick = { parsed?.let(onApply) },
                enabled = parsed != null && parsed >= 0.0,
                colors = ButtonDefaults.buttonColors(containerColor = Shop.tones.action),
                modifier = Modifier.height(52.dp),
            ) { Text("طبّق السعر", style = MaterialTheme.typography.titleSmall, color = Color.White) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.height(52.dp)) {
                Text("إلغاء", style = MaterialTheme.typography.titleSmall)
            }
        },
    )
}

@Composable
private fun QuantityDialog(item: CartItem, onApply: (Double) -> Unit, onDismiss: () -> Unit) {
    var qtyText by remember(item.key) { mutableStateOf(formatQty(item.quantity)) }
    val parsed = parseAmount(qtyText)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("كمية ${item.name}", style = MaterialTheme.typography.headlineSmall) },
        text = {
            BigAmountField(
                value = qtyText,
                onValueChange = { qtyText = it },
                label = "الكمية",
                suffix = item.unitLabel,
                maxDecimals = 3,
            )
        },
        confirmButton = {
            Button(
                onClick = { parsed?.let(onApply) },
                enabled = parsed != null && parsed > 0.0,
                colors = ButtonDefaults.buttonColors(containerColor = Shop.tones.action),
                modifier = Modifier.height(52.dp),
            ) { Text("طبّق", style = MaterialTheme.typography.titleSmall, color = Color.White) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.height(52.dp)) {
                Text("إلغاء", style = MaterialTheme.typography.titleSmall)
            }
        },
    )
}
