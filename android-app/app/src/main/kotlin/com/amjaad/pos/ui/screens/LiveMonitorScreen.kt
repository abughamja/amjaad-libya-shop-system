package com.amjaad.pos.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.theme.*
import java.util.Locale

@Composable
fun LiveMonitorScreen(
    state: MainUiState,
    onRefresh: () -> Unit,
) {
    val ov = state.overview

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Active Shift & Stream Pulse Card
        item {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier.padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(
                                Icons.Default.Sensors,
                                contentDescription = null,
                                tint = if (state.sseConnected) EmeraldVibrant else AmberUsd,
                            )
                            Text(
                                text = if (state.sseConnected) "البث المباشر نشط الآن" else "تحديث يدوي / جاري المزامنة",
                                fontWeight = FontWeight.ExtraBold,
                            )
                        }
                        Text(
                            text = ov.activeShift?.let {
                                "الوردية #${it.sessionNumber} مفتوحة • الكاشير: ${it.cashierUsername}"
                            } ?: "لا توجد وردية مفتوحة حالياً",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    IconButton(onClick = onRefresh) {
                        if (state.isRefreshing) {
                            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                        } else {
                            Icon(Icons.Default.Refresh, contentDescription = "تحديث")
                        }
                    }
                }
            }
        }

        // KPI Bento Grid
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Card(
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("مبيعات اليوم", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(
                            formatLyd(ov.today.totalSalesLyd),
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.ExtraBold,
                        )
                        Text(
                            "$${String.format(Locale.US, "%.2f", ov.today.totalSalesUsd)} (${ov.today.invoiceCount} فاتورة)",
                            style = MaterialTheme.typography.bodySmall,
                            color = AmberUsd,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }

                Card(
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("المبيعات النقدية", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(
                            formatLyd(ov.today.cashSalesLyd),
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.ExtraBold,
                            color = EmeraldPrimary,
                        )
                        Text(
                            "المرتجعات: ${formatLyd(ov.today.returnsLyd)}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }

        // Owner-only Vault Balances
        if (ov.isOwner && ov.vaults.isNotEmpty()) {
            item {
                Card(
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text("أرصدة الخزائن والحسابات", fontWeight = FontWeight.ExtraBold)
                            Text(
                                "مصروفات اليوم: ${formatLyd(ov.today.expensesLyd)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = RoseAlert,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outline)
                        ov.vaults.forEach { vault ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(vault.name, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
                                Text(
                                    text = "${String.format(Locale.US, "%.2f", vault.balance)} ${vault.currency}",
                                    fontWeight = FontWeight.ExtraBold,
                                    color = EmeraldPrimary,
                                )
                            }
                        }
                    }
                }
            }
        }

        // Low Stock Alerts (Owner only)
        if (ov.isOwner && ov.lowStockItems.isNotEmpty()) {
            item {
                Card(
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, AmberUsd.copy(alpha = 0.6f)),
                    colors = CardDefaults.cardColors(containerColor = AmberUsd.copy(alpha = 0.08f)),
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            "أصناف وصلت للحد الأدنى (${ov.lowStockItems.size})",
                            fontWeight = FontWeight.ExtraBold,
                            color = AmberUsd,
                        )
                        ov.lowStockItems.take(5).forEach { low ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(low.name, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold)
                                Text(
                                    "متبقي: ${low.stock} ${low.unit}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = RoseAlert,
                                    fontWeight = FontWeight.Bold,
                                )
                            }
                        }
                    }
                }
            }
        }

        // Live Real-time Feed Header
        item {
            Text(
                text = "سجل الأحداث المباشر (${state.liveEvents.size})",
                fontWeight = FontWeight.ExtraBold,
                style = MaterialTheme.typography.titleSmall,
            )
        }

        items(state.liveEvents, key = { "${it.id}-${it.timestamp}" }) { ev ->
            val accent = when (ev.severity) {
                "critical" -> RoseAlert
                "warning" -> AmberUsd
                "success" -> EmeraldPrimary
                else -> SkyInfo
            }
            Card(
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, accent.copy(alpha = 0.35f)),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Row(
                    modifier = Modifier.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = accent.copy(alpha = 0.14f),
                        modifier = Modifier.size(36.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = if (ev.sourceDevice == "mobile") Icons.Default.Smartphone else Icons.Default.Computer,
                                contentDescription = null,
                                tint = accent,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(ev.title, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodyMedium)
                        Text(
                            text = "${if (ev.sourceDevice == "mobile") "من الهاتف" else "من الكاشير"} • ${ev.actor}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (ev.amountLyd != null) {
                        Text(
                            formatLyd(ev.amountLyd),
                            fontWeight = FontWeight.ExtraBold,
                            color = accent,
                        )
                    }
                }
            }
        }
    }
}
