package com.amjaad.pos.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.amjaad.pos.data.CartItem
import com.amjaad.pos.data.CatalogProduct
import com.amjaad.pos.data.ProductPackaging
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.CameraBarcodeScanner
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.theme.AmberUsd
import com.amjaad.pos.ui.theme.EmeraldPrimary
import com.amjaad.pos.ui.theme.MarineNavy
import com.amjaad.pos.ui.theme.RoseAlert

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
    onSetDiscountMode: (String) -> Unit,
    onSetDiscountInput: (String) -> Unit,
    onApplyDiscountPreset: (Int) -> Unit,
    onSetProformaMode: (Boolean) -> Unit,
    onSubmitSale: () -> Unit,
) {
    var cameraExpanded by remember { mutableStateOf(true) }
    var customerMenuOpen by remember { mutableStateOf(false) }
    var editingPriceItem by remember { mutableStateOf<CartItem?>(null) }

    val cartTotal = state.cartNetTotalLyd
    val selectedCustomer = remember(state.customers, state.selectedCustomerId) {
        state.customers.find { it.id == state.selectedCustomerId }
            ?: state.customers.firstOrNull { it.isGeneral }
            ?: state.customers.firstOrNull()
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Camera Toggle + Search Row
        item {
            Card(
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Default.QrCodeScanner, contentDescription = null, tint = EmeraldPrimary)
                            Text("كاميرا الباركود المباشرة", fontWeight = FontWeight.Bold)
                        }
                        FilterChip(
                            selected = cameraExpanded,
                            onClick = { cameraExpanded = !cameraExpanded },
                            label = { Text(if (cameraExpanded) "إخفاء الكاميرا" else "فتح الكاميرا") },
                        )
                    }

                    if (cameraExpanded) {
                        CameraBarcodeScanner(
                            hintText = "وجّه الكاميرا على باركود الصنف أو الكرتونة",
                            onCodeScanned = onBarcodeScanned,
                        )
                    }

                    OutlinedTextField(
                        value = state.searchQuery,
                        onValueChange = onSearchChange,
                        placeholder = { Text("ابحث بالاسم أو اكتب الباركود...") },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                        trailingIcon = {
                            if (state.searchQuery.isNotEmpty()) {
                                IconButton(onClick = { onSearchChange("") }) {
                                    Icon(Icons.Default.Close, contentDescription = "مسح")
                                }
                            }
                        },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { onSearchChange(state.searchQuery) }),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }

        // Cart Section
        if (state.cart.isNotEmpty()) {
            item {
                Card(
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.5.dp, EmeraldPrimary.copy(alpha = 0.6f)),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("سلة الفاتورة الحالية (${state.cart.size})", fontWeight = FontWeight.ExtraBold)
                            Text(
                                text = formatLyd(cartTotal),
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.ExtraBold,
                                color = EmeraldPrimary,
                            )
                        }

                        HorizontalDivider(color = MaterialTheme.colorScheme.outline)

                        state.cart.forEach { item ->
                            val canEditItemPrice = state.canGiveDiscount || state.isProformaMode
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(item.name, fontWeight = FontWeight.Bold, maxLines = 1)
                                    Surface(
                                        onClick = { if (canEditItemPrice) editingPriceItem = item },
                                        enabled = canEditItemPrice,
                                        color = Color.Transparent,
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                                        ) {
                                            Text(
                                                "${item.unitLabel} • ${formatLyd(item.unitPriceLyd)}",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = if (item.unitPriceLyd < item.listPriceLyd - 0.005) RoseAlert else MaterialTheme.colorScheme.onSurfaceVariant,
                                                fontWeight = if (item.unitPriceLyd < item.listPriceLyd - 0.005) FontWeight.Bold else FontWeight.Normal,
                                            )
                                            if (canEditItemPrice) {
                                                Icon(
                                                    Icons.Default.Edit,
                                                    contentDescription = "تعديل السعر",
                                                    tint = EmeraldPrimary,
                                                    modifier = Modifier.size(13.dp),
                                                )
                                            }
                                        }
                                    }
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(
                                        onClick = { onUpdateQty(item.key, -1.0) },
                                        modifier = Modifier.size(34.dp),
                                    ) {
                                        Icon(Icons.Default.RemoveCircleOutline, contentDescription = null)
                                    }
                                    Text(
                                        text = if (item.quantity % 1.0 == 0.0) item.quantity.toInt().toString() else item.quantity.toString(),
                                        fontWeight = FontWeight.ExtraBold,
                                        modifier = Modifier.padding(horizontal = 6.dp),
                                    )
                                    IconButton(
                                        onClick = { onUpdateQty(item.key, 1.0) },
                                        modifier = Modifier.size(34.dp),
                                    ) {
                                        Icon(Icons.Default.AddCircleOutline, contentDescription = null, tint = EmeraldPrimary)
                                    }
                                    IconButton(
                                        onClick = { onRemoveCartItem(item.key) },
                                        modifier = Modifier.size(32.dp),
                                    ) {
                                        Icon(Icons.Default.DeleteOutline, contentDescription = null, tint = RoseAlert)
                                    }
                                }
                            }
                        }

                        HorizontalDivider(color = MaterialTheme.colorScheme.outline)

                        // Whole-Invoice Discount Controls
                        if (state.canGiveDiscount || state.isProformaMode) {
                            Surface(
                                shape = RoundedCornerShape(14.dp),
                                color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
                                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.6f)),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(
                                    modifier = Modifier.padding(10.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Icon(Icons.Default.Percent, contentDescription = null, tint = EmeraldPrimary, modifier = Modifier.size(16.dp))
                                            Text("خصم الفاتورة", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.ExtraBold)
                                        }
                                        if (!state.isProformaMode && state.overview.maxDiscountPct > 0.0) {
                                            Surface(
                                                shape = RoundedCornerShape(8.dp),
                                                color = AmberUsd.copy(alpha = 0.15f),
                                            ) {
                                                Text(
                                                    "حد ${state.overview.maxDiscountPct.toInt()}%",
                                                    color = AmberUsd,
                                                    style = MaterialTheme.typography.labelSmall,
                                                    fontWeight = FontWeight.Bold,
                                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                                )
                                            }
                                        }
                                    }

                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        FilterChip(
                                            selected = state.discountMode == "lyd",
                                            onClick = { onSetDiscountMode("lyd") },
                                            label = { Text("د.ل", fontWeight = FontWeight.Bold) },
                                        )
                                        FilterChip(
                                            selected = state.discountMode == "pct",
                                            onClick = { onSetDiscountMode("pct") },
                                            label = { Text("%", fontWeight = FontWeight.Bold) },
                                        )
                                        OutlinedTextField(
                                            value = state.discountInput,
                                            onValueChange = onSetDiscountInput,
                                            placeholder = { Text(if (state.discountMode == "pct") "0%" else "0.00") },
                                            singleLine = true,
                                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                                            trailingIcon = {
                                                if (state.discountInput.isNotEmpty()) {
                                                    IconButton(onClick = { onSetDiscountInput("") }) {
                                                        Icon(Icons.Default.Close, contentDescription = "مسح الخصم", modifier = Modifier.size(16.dp))
                                                    }
                                                }
                                            },
                                            shape = RoundedCornerShape(10.dp),
                                            modifier = Modifier.weight(1f),
                                        )
                                    }

                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            listOf(5, 10, 15).forEach { pct ->
                                                val active = state.discountMode == "pct" && state.parsedDiscountValue == pct.toDouble()
                                                FilterChip(
                                                    selected = active,
                                                    onClick = { onApplyDiscountPreset(pct) },
                                                    label = { Text("$pct%", fontWeight = FontWeight.Bold) },
                                                )
                                            }
                                        }
                                        if (state.invoiceExtraDiscountLyd > 0.005) {
                                            Text(
                                                "-${formatLyd(state.invoiceExtraDiscountLyd)}",
                                                color = RoseAlert,
                                                fontWeight = FontWeight.ExtraBold,
                                                style = MaterialTheme.typography.bodySmall,
                                            )
                                        }
                                    }
                                }
                            }
                        } else {
                            Text(
                                "الخصم متاح لصاحب الصلاحية فقط",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }

                        if (state.combinedDiscountLyd > 0.005) {
                            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text("المجموع قبل الخصم:", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    Text(formatLyd(cartTotal + state.combinedDiscountLyd), style = MaterialTheme.typography.bodySmall)
                                }
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text("إجمالي الخصم:", style = MaterialTheme.typography.bodySmall, color = RoseAlert, fontWeight = FontWeight.Bold)
                                    Text("-${formatLyd(state.combinedDiscountLyd)}", style = MaterialTheme.typography.bodySmall, color = RoseAlert, fontWeight = FontWeight.Bold)
                                }
                            }
                        }

                        // Sale vs Proforma Quote Type Toggle
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilterChip(
                                selected = !state.isProformaMode,
                                onClick = { onSetProformaMode(false) },
                                label = { Text("فاتورة بيع", fontWeight = FontWeight.Bold) },
                            )
                            FilterChip(
                                selected = state.isProformaMode,
                                onClick = { onSetProformaMode(true) },
                                label = { Text("عرض سعر (مبدئية)", fontWeight = FontWeight.Bold) },
                            )
                        }

                        // Customer Dropdown
                        Box {
                            OutlinedButton(
                                onClick = { customerMenuOpen = true },
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Icon(Icons.Default.Person, contentDescription = null)
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    text = selectedCustomer?.let {
                                        if (it.totalDebt > 0) "${it.name} (عليه: ${formatLyd(it.totalDebt)})" else it.name
                                    } ?: "زبون عادي",
                                    modifier = Modifier.weight(1f),
                                )
                                Icon(Icons.Default.ArrowDropDown, contentDescription = null)
                            }
                            DropdownMenu(
                                expanded = customerMenuOpen,
                                onDismissRequest = { customerMenuOpen = false },
                            ) {
                                state.customers.forEach { cust ->
                                    DropdownMenuItem(
                                        text = {
                                            Text(
                                                if (cust.totalDebt > 0) "${cust.name} • دين ${formatLyd(cust.totalDebt)}"
                                                else cust.name,
                                            )
                                        },
                                        onClick = {
                                            onSelectCustomer(cust.id)
                                            customerMenuOpen = false
                                        },
                                    )
                                }
                            }
                        }

                        // Payment Method Chips
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            val methods = listOf(
                                "CASH" to "نقدي",
                                "CARD" to "بطاقة / تداول",
                                "TRANSFER" to "حوالة",
                                "CREDIT" to "آجل (ذمم)",
                            )
                            items(methods) { (code, label) ->
                                FilterChip(
                                    selected = state.paymentMethod == code,
                                    onClick = { onSelectPaymentMethod(code) },
                                    label = { Text(label, fontWeight = FontWeight.Bold) },
                                )
                            }
                        }

                        if (state.paymentMethod == "CREDIT") {
                            OutlinedTextField(
                                value = state.customPaidLyd,
                                onValueChange = onCustomPaidChange,
                                label = { Text("المبلغ المدفوع مقدماً (د.ل) — اتركه فارغاً للدين الكامل") },
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }

                        Button(
                            onClick = onSubmitSale,
                            enabled = !state.isCheckingOut,
                            colors = ButtonDefaults.buttonColors(containerColor = EmeraldPrimary),
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth().height(52.dp),
                        ) {
                            if (state.isCheckingOut) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(20.dp),
                                    strokeWidth = 2.dp,
                                    color = Color.White,
                                )
                            } else {
                                Icon(Icons.Default.PointOfSale, contentDescription = null, tint = Color.White)
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    if (state.isProformaMode) "إصدار عرض سعر (${formatLyd(cartTotal)})" else "إتمام البيع (${formatLyd(cartTotal)})",
                                    color = Color.White,
                                    fontWeight = FontWeight.ExtraBold,
                                    style = MaterialTheme.typography.titleSmall,
                                )
                            }
                        }
                    }
                }
            }
        }

        // Matching Catalog Products
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("الأصناف (${state.catalogProducts.size})", fontWeight = FontWeight.Bold)
                if (state.isSearchingCatalog) {
                    CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                }
            }
        }

        items(state.catalogProducts, key = { it.id }) { prod ->
            Card(
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(prod.name, fontWeight = FontWeight.Bold)
                            Text(
                                text = "متوفر: ${if (prod.stock % 1.0 == 0.0) prod.stock.toInt() else prod.stock} ${prod.unit}" +
                                    (prod.barcode?.let { " • $it" } ?: ""),
                                style = MaterialTheme.typography.bodySmall,
                                color = if (prod.stock <= prod.minStock) RoseAlert else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        FilledTonalButton(
                            onClick = { onAddToCart(prod, null) },
                            enabled = prod.stock > 0.0,
                            shape = RoundedCornerShape(12.dp),
                        ) {
                            Icon(Icons.Default.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("${formatLyd(prod.sellPriceLyd)}", fontWeight = FontWeight.ExtraBold)
                        }
                    }

                    if (prod.packagings.isNotEmpty()) {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(prod.packagings, key = { it.id }) { pkg ->
                                OutlinedButton(
                                    onClick = { onAddToCart(prod, pkg) },
                                    enabled = prod.stock >= pkg.containedUnits,
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                                    border = BorderStroke(1.dp, AmberUsd.copy(alpha = 0.5f)),
                                ) {
                                    Text(
                                        "${pkg.packageName} (${pkg.containedUnits.toInt()}×) • ${formatLyd(pkg.salePriceLyd)}",
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.Bold,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    val targetItem = editingPriceItem
    if (targetItem != null) {
        var priceText by remember(targetItem.key) { mutableStateOf(targetItem.unitPriceLyd.toString()) }
        val parsedPrice = priceText.replace(',', '.').toDoubleOrNull()
        AlertDialog(
            onDismissRequest = { editingPriceItem = null },
            title = { Text("تعديل سعر ${targetItem.name}", fontWeight = FontWeight.ExtraBold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "السعر الأصلي: ${formatLyd(targetItem.listPriceLyd)}" +
                            if (targetItem.minPriceLyd > 0.0) " • الحد الأدنى: ${formatLyd(targetItem.minPriceLyd)}" else "",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    OutlinedTextField(
                        value = priceText,
                        onValueChange = { priceText = it },
                        label = { Text("سعر البيع الجديد (د.ل)") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        if (parsedPrice != null && parsedPrice >= 0.0) {
                            onUpdatePrice(targetItem.key, parsedPrice)
                            editingPriceItem = null
                        }
                    },
                    enabled = parsedPrice != null && parsedPrice >= 0.0,
                    colors = ButtonDefaults.buttonColors(containerColor = EmeraldPrimary),
                ) {
                    Text("تطبيق", color = Color.White, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { editingPriceItem = null }) {
                    Text("إلغاء")
                }
            },
        )
    }
}
