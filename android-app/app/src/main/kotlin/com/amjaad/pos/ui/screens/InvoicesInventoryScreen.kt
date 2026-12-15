package com.amjaad.pos.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd

@Composable
fun InvoicesInventoryScreen(
    state: MainUiState,
    onOpenInvoice: (Int) -> Unit,
    onSearchCatalog: (String) -> Unit,
) {
    var tab by rememberSaveable { mutableStateOf("invoices") }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            ChoiceGrid(
                options = listOf("invoices" to "الفواتير", "products" to "الأصناف والمخزون"),
                selected = tab,
                onSelect = { tab = it },
            )
        }
        if (tab == "invoices") {
            item {
                Text(
                    "اضغط على الفاتورة لطباعتها أو إرسالها",
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (state.invoices.isEmpty()) item { EmptyHint("لا توجد فواتير بعد") }
            items(state.invoices.take(60), key = { "inv${it.id}" }) { inv ->
                InvoiceRow(inv = inv, onClick = { onOpenInvoice(inv.id) })
            }
        } else {
            item { BigSearchField(value = state.searchQuery, onValueChange = onSearchCatalog, placeholder = "ابحث باسم الصنف أو الباركود") }
            if (state.catalogProducts.isEmpty()) item { EmptyHint("لا توجد أصناف مطابقة") }
            items(state.catalogProducts, key = { "p${it.id}" }) { prod ->
                SectionCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(prod.name, style = MaterialTheme.typography.titleMedium)
                            Text(
                                listOfNotNull(prod.category.takeIf { it.isNotBlank() }, prod.barcode?.takeIf { it.isNotBlank() })
                                    .joinToString(" — ")
                                    .ifEmpty { "بدون باركود" },
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Text(formatLyd(prod.sellPriceLyd), style = MaterialTheme.typography.titleLarge)
                    }
                    StockPill(stock = prod.stock, minStock = prod.minStock, unit = prod.unit)
                }
            }
        }
    }
}
