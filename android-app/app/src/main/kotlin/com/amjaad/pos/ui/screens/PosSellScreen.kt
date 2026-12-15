package com.amjaad.pos.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.amjaad.pos.data.CartItem
import com.amjaad.pos.data.CatalogProduct
import com.amjaad.pos.data.CustomerItem
import com.amjaad.pos.data.ProductPackaging
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.theme.Shop

@Composable
fun PosSellScreen(
    state: MainUiState,
    onBarcodeScanned: (String) -> Unit,
    onSearchChange: (String) -> Unit,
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
) {
    var cameraOn by rememberSaveable { mutableStateOf(false) }
    var customerPickerOpen by remember { mutableStateOf(false) }
    var moreOptions by rememberSaveable { mutableStateOf(false) }
    var editingPriceItem by remember { mutableStateOf<CartItem?>(null) }
    var editingQtyItem by remember { mutableStateOf<CartItem?>(null) }

    val selectedCustomer = remember(state.customers, state.selectedCustomerId) {
        state.customers.find { it.id == state.selectedCustomerId }
            ?: state.customers.firstOrNull { it.isGeneral }
            ?: state.customers.firstOrNull()
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // 1. Find the product: camera or typing
        item {
            SectionCard {
                BigOutlineButton(
                    text = if (cameraOn) "أغلق الكاميرا" else "امسح الباركود بالكاميرا",
                    icon = Icons.Default.QrCodeScanner,
                    onClick = { cameraOn = !cameraOn },
                )
                if (cameraOn) {
                    CameraBarcodeScanner(
                        hintText = "وجّه الكاميرا على باركود الصنف",
                        onCodeScanned = onBarcodeScanned,
                    )
                }
                BigSearchField(
                    value = state.searchQuery,
                    onValueChange = onSearchChange,
                    placeholder = "أو اكتب اسم الصنف هنا",
                )
            }
        }

        // 2. Search results, only while something is typed
        if (state.searchQuery.isNotBlank()) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Text("نتائج البحث", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                    if (state.isSearchingCatalog) {
                        CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 3.dp)
                        Spacer(Modifier.width(8.dp))
                    }
                    TextButton(onClick = { onSearchChange("") }) {
                        Text("مسح البحث", style = MaterialTheme.typography.titleSmall)
                    }
                }
            }
            if (state.catalogProducts.isEmpty() && !state.isSearchingCatalog) {
                item { EmptyHint("لا يوجد صنف بهذا الاسم أو الباركود") }
            }
            items(state.catalogProducts.take(12), key = { "p${it.id}" }) { prod ->
                ProductRow(prod = prod, onAdd = onAddToCart)
            }
        }

        // 3. The invoice and the payment
        if (state.cart.isEmpty()) {
            if (state.searchQuery.isBlank()) {
                item { EmptyHint("الفاتورة فارغة.\nامسح باركود الصنف أو اكتب اسمه للبدء.") }
            }
        } else {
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

@Composable
private fun ProductRow(prod: CatalogProduct, onAdd: (CatalogProduct, ProductPackaging?) -> Unit) {
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(prod.name, style = MaterialTheme.typography.titleMedium)
                Text(formatLyd(prod.sellPriceLyd), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold)
                StockPill(stock = prod.stock, minStock = prod.minStock, unit = prod.unit)
            }
            Spacer(Modifier.width(10.dp))
            Button(
                onClick = { onAdd(prod, null) },
                enabled = prod.stock > 0.0,
                shape = RoundedCornerShape(16.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Shop.tones.good, contentColor = Color.White),
                modifier = Modifier.height(60.dp),
            ) {
                Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(26.dp))
                Spacer(Modifier.width(6.dp))
                Text("أضف", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold)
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
                    .height(56.dp),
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
