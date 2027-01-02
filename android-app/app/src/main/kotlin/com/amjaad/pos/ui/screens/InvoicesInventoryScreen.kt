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
import com.amjaad.pos.ui.InvoicePager
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd

@Composable
fun InvoicesInventoryScreen(
    state: MainUiState,
    history: InvoicePager,
    onOpenInvoice: (Int) -> Unit,
    onSearchCatalog: (String) -> Unit,
    onLoadMoreItems: () -> Unit,
) {
    val access = state.access
    var picked by rememberSaveable { mutableStateOf("invoices") }
    // Somebody may be allowed to see only one of the two
    val tab = if (!access.seeInvoices) "products" else if (!access.seeItems) "invoices" else picked

    val page by history.page.collectAsStateWithLifecycle()
    DisposableEffect(tab) {
        onDispose { history.clear() }
    }
    val event = state.liveEvents.firstOrNull { entry ->
        listOf("invoice", "return", "payment", "quote").any { entry.type.contains(it, ignoreCase = true) }
    }
    LaunchedEffect(tab, state.sseConnected, event?.id, state.isUnlocked) {
        if (tab != "invoices" || !state.isUnlocked) return@LaunchedEffect
        // Keep an older page open while the cashier is browsing it.
        if (page.rows.size <= 60) history.refresh()
        while (!state.sseConnected) {
            delay(30_000L)
            if (history.page.value.rows.size <= 60) history.refresh()
        }
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (access.seeInvoices && access.seeItems) item {
            ChoiceGrid(
                options = listOf("invoices" to "الفواتير", "products" to "الأصناف والمخزون"),
                selected = tab,
                onSelect = { picked = it },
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
            item { BigSearchField(value = page.query, onValueChange = history::search, placeholder = "رقم الفاتورة أو اسم الزبون") }
            item { BigOutlineButton(text = "تحديث الفواتير", onClick = history::refresh, enabled = !page.loading) }
            page.error?.let { item { ErrorBanner(it, history::dismissError) } }
            if (!page.loading && page.rows.isEmpty() && page.error == null) item { EmptyHint("لا توجد فواتير مطابقة") }
            items(page.rows, key = { "inv${it.id}" }) { inv ->
                InvoiceRow(inv = inv, onClick = { onOpenInvoice(inv.id) })
            }
            if (page.loading) item { LoadingRow() }
            else if (page.hasMore) item { BigOutlineButton("عرض فواتير أقدم", onClick = history::more) }
        } else {
            item { BigSearchField(value = state.searchQuery, onValueChange = onSearchCatalog, placeholder = "ابحث باسم الصنف أو الباركود") }
            if (state.catalogProducts.isEmpty()) item { if (state.isSearchingCatalog) LoadingRow() else EmptyHint("لا توجد أصناف مطابقة") }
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
            if (state.isLoadingMoreItems) item { LoadingRow() }
            else if (state.catalogHasMore) item { BigOutlineButton("عرض أصناف أكثر", onClick = onLoadMoreItems) }
        }
    }
}
