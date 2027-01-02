package com.amjaad.pos.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.amjaad.pos.data.LiveShopEvent
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.formatMoney
import com.amjaad.pos.ui.theme.Shop

@Composable
fun LiveMonitorScreen(
    state: MainUiState,
    onRefresh: () -> Unit,
) {
    val ov = state.overview
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            HeroCard {
                Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(verticalAlignment = Alignment.Top) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("مبيعات اليوم", style = MaterialTheme.typography.titleMedium)
                            BigMoney(ov.today.totalSalesLyd)
                        }
                        RoundButton(Icons.Outlined.Refresh, "تحديث", onRefresh, color = HeroGlass, tint = Color.White, enabled = !state.isRefreshing)
                    }
                    Text(
                        (if (ov.today.invoiceCount == 1) "فاتورة واحدة" else "${ov.today.invoiceCount} فاتورة") + " — $" + formatMoney(ov.today.totalSalesUsd),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
        }
        item {
            SectionCard {
                MoneyLine("المبيعات النقدية", formatLyd(ov.today.cashSalesLyd))
                MoneyLine("المرتجعات", formatLyd(ov.today.returnsLyd))
                MoneyLine("المصروفات", formatLyd(ov.today.expensesLyd))
                HorizontalDivider()
                Text(
                    ov.activeShift?.let { "الوردية ${it.sessionNumber} مفتوحة، الكاشير ${it.cashierUsername}" } ?: "لا توجد وردية مفتوحة",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        // The PC sends these only to users who may see them
        if (ov.vaults.isNotEmpty()) {
            item {
                SectionCard {
                    Text("الخزائن", style = MaterialTheme.typography.titleLarge)
                    ov.vaults.forEach { v ->
                        MoneyLine(v.name, "${formatMoney(v.balance)} ${if (v.currency == "USD") "$" else "د.ل"}")
                    }
                }
            }
        }
        if (ov.lowStockItems.isNotEmpty()) {
            item {
                SectionCard {
                    Text("أصناف قاربت على النفاد", style = MaterialTheme.typography.titleLarge)
                    ov.lowStockItems.take(5).forEach { low ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(low.name, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            StockPill(low.stock, low.minStock, low.unit)
                        }
                    }
                }
            }
        }

        item {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 6.dp)) {
                Text("ما يحدث الآن", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                StatusPill(if (state.sseConnected) "مباشر" else "كل 10 ثوانٍ", if (state.sseConnected) Tone.Good else Tone.Warn)
            }
        }
        if (state.liveEvents.isEmpty()) item { EmptyHint("لا شيء بعد") }
        items(state.liveEvents, key = { "${it.id}-${it.type}-${it.timestamp}" }) { EventRow(it) }
    }
}

@Composable
private fun EventRow(ev: LiveShopEvent) {
    val tint = when (ev.severity) {
        "critical" -> Shop.tones.bad
        "warning" -> Shop.tones.warn
        "success" -> Shop.tones.good
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    ListRow(onClick = null) {
        Surface(shape = CircleShape, color = tint.copy(alpha = 0.16f), modifier = Modifier.size(42.dp)) {
            Box(contentAlignment = Alignment.Center) {
                Icon(if (ev.sourceDevice == "mobile") Icons.Outlined.Smartphone else Icons.Outlined.Computer, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
            }
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(ev.title, style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis)
            Text(
                "${ev.actor} — ${shortDateTime(ev.timestamp)}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
