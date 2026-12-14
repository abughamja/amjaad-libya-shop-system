package com.amjaad.pos.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.theme.AmberUsd
import com.amjaad.pos.ui.theme.EmeraldPrimary
import com.amjaad.pos.ui.theme.RoseAlert

@Composable
fun InvoicesInventoryScreen(
    state: MainUiState,
    onOpenInvoice: (Int) -> Unit,
    onSearchCatalog: (String) -> Unit,
) {
    var tabIndex by remember { mutableIntStateOf(0) }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FilterChip(
                selected = tabIndex == 0,
                onClick = { tabIndex = 0 },
                label = { Text("أحدث الفواتير (${state.invoices.size})", fontWeight = FontWeight.Bold) },
                modifier = Modifier.weight(1f),
            )
            FilterChip(
                selected = tabIndex == 1,
                onClick = { tabIndex = 1 },
                label = { Text("جرد وفحص المخزون", fontWeight = FontWeight.Bold) },
                modifier = Modifier.weight(1f),
            )
        }

        if (tabIndex == 0) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(state.invoices.take(60), key = { it.id }) { inv ->
                    Card(
                        onClick = { onOpenInvoice(inv.id) },
                        shape = RoundedCornerShape(16.dp),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    ) {
                        Row(
                            modifier = Modifier.padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text(
                                    "فاتورة #${inv.id} • ${inv.customerName ?: "زبون عادي"}",
                                    fontWeight = FontWeight.ExtraBold,
                                )
                                Text(
                                    "${inv.paymentMethod} • ${inv.status} • ${inv.createdBy ?: ""}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Column(horizontalAlignment = Alignment.End) {
                                Text(
                                    formatLyd(inv.totalLyd),
                                    fontWeight = FontWeight.ExtraBold,
                                    color = EmeraldPrimary,
                                )
                                Icon(
                                    Icons.Default.Print,
                                    contentDescription = "طباعة / إرسال",
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }
                }
            }
        } else {
            Column(modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp)) {
                OutlinedTextField(
                    value = state.searchQuery,
                    onValueChange = onSearchCatalog,
                    placeholder = { Text("بحث باسم الصنف أو الباركود...") },
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                    singleLine = true,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(10.dp))
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(state.catalogProducts, key = { it.id }) { prod ->
                        val isLow = prod.stock <= prod.minStock
                        Card(
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        ) {
                            Row(
                                modifier = Modifier.padding(12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(prod.name, fontWeight = FontWeight.Bold)
                                    Text(
                                        "${prod.category} • ${prod.barcode ?: "بدون باركود"}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    Text(formatLyd(prod.sellPriceLyd), fontWeight = FontWeight.ExtraBold)
                                    Text(
                                        "المتوفر: ${if (prod.stock % 1.0 == 0.0) prod.stock.toInt() else prod.stock} ${prod.unit}",
                                        style = MaterialTheme.typography.bodySmall,
                                        fontWeight = FontWeight.Bold,
                                        color = if (isLow) RoseAlert else EmeraldPrimary,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
