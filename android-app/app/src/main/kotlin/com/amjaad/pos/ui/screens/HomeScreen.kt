package com.amjaad.pos.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.AssignmentReturn
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.PointOfSale
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Sensors
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.amjaad.pos.R
import com.amjaad.pos.network.ConnectionMode
import com.amjaad.pos.ui.components.Tone
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.theme.MarineNavy
import com.amjaad.pos.ui.theme.Shop
import java.util.Locale

/** Every task the phone can do; the home screen shows one big tile per task. */
enum class AppScreen(val title: String) {
    Home("الرئيسية"),
    Sell("بيع"),
    Returns("إرجاع بضاعة"),
    Payment("قبض دفعة من زبون"),
    StockCount("جرد بالكاميرا"),
    Reports("التقارير"),
    Invoices("الفواتير والأصناف"),
    Live("المحل الآن"),
    Settings("الإعدادات"),
}

@Composable
fun HomeTopBar(shopName: String, connectionMode: ConnectionMode) {
    Surface(color = MarineNavy, modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .statusBarsPadding()
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Surface(shape = RoundedCornerShape(12.dp), color = Color.White, modifier = Modifier.size(48.dp)) {
                Image(
                    painter = painterResource(id = R.drawable.ic_amjaad_emblem),
                    contentDescription = "شعار أمجاد",
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(5.dp),
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = shopName.ifBlank { "أمجاد للمبيعات" },
                    color = Color.White,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.ExtraBold,
                    maxLines = 1,
                )
                val connected = connectionMode != ConnectionMode.DISCONNECTED
                Text(
                    text = when (connectionMode) {
                        ConnectionMode.WIFI_LAN -> "● متصل بكمبيوتر المحل"
                        ConnectionMode.REMOTE_TUNNEL -> "● متصل عبر الإنترنت"
                        ConnectionMode.DISCONNECTED -> "● بانتظار الاتصال بالمحل..."
                    },
                    color = if (connected) Color(0xFF86EFAC) else Color(0xFFFCD34D),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

@Composable
fun HomeScreen(
    todaySalesLyd: Double,
    todayInvoiceCount: Int,
    usdRate: Double,
    canEditUsdRate: Boolean,
    onEditUsdRate: () -> Unit,
    onOpen: (AppScreen) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Today at a glance
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                modifier = Modifier.padding(18.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("مبيعات اليوم", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(formatLyd(todaySalesLyd), style = MaterialTheme.typography.headlineMedium)
                    Text(
                        if (todayInvoiceCount == 1) "فاتورة واحدة" else "$todayInvoiceCount فاتورة",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Surface(
                    onClick = onEditUsdRate,
                    enabled = canEditUsdRate,
                    shape = RoundedCornerShape(14.dp),
                    color = Shop.tones.warn.copy(alpha = 0.12f),
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text("سعر الدولار", style = MaterialTheme.typography.labelMedium, color = Shop.tones.warn)
                        Text(
                            "${String.format(Locale.US, "%.2f", usdRate)} د.ل",
                            style = MaterialTheme.typography.titleMedium,
                            color = Shop.tones.warn,
                            fontWeight = FontWeight.ExtraBold,
                        )
                        if (canEditUsdRate) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.Edit, contentDescription = null, tint = Shop.tones.warn, modifier = Modifier.size(14.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("تغيير", style = MaterialTheme.typography.labelMedium, color = Shop.tones.warn)
                            }
                        }
                    }
                }
            }
        }

        // The main job gets the biggest button
        Surface(
            onClick = { onOpen(AppScreen.Sell) },
            shape = RoundedCornerShape(24.dp),
            color = Shop.tones.good,
            modifier = Modifier
                .fillMaxWidth()
                .height(118.dp),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 22.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                Icon(Icons.Default.PointOfSale, contentDescription = null, tint = Color.White, modifier = Modifier.size(52.dp))
                Column {
                    Text("بيع", style = MaterialTheme.typography.headlineLarge, color = Color.White)
                    Text("امسح الباركود أو ابحث عن الصنف", style = MaterialTheme.typography.bodyLarge, color = Color.White.copy(alpha = 0.9f))
                }
            }
        }

        val tiles = listOf(
            Triple(AppScreen.Returns, Icons.AutoMirrored.Filled.AssignmentReturn, Tone.Warn),
            Triple(AppScreen.Payment, Icons.Default.Payments, Tone.Good),
            Triple(AppScreen.StockCount, Icons.Default.QrCodeScanner, Tone.Info),
            Triple(AppScreen.Reports, Icons.Default.BarChart, Tone.Info),
            Triple(AppScreen.Invoices, Icons.AutoMirrored.Filled.ReceiptLong, Tone.Neutral),
            Triple(AppScreen.Live, Icons.Default.Sensors, Tone.Neutral),
            Triple(AppScreen.Settings, Icons.Default.Settings, Tone.Neutral),
        )
        tiles.chunked(2).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                row.forEach { (screen, icon, tone) ->
                    TaskTile(
                        label = when (screen) {
                            AppScreen.Payment -> "قبض دفعة"
                            AppScreen.Invoices -> "الفواتير"
                            else -> screen.title
                        },
                        icon = icon,
                        tone = tone,
                        onClick = { onOpen(screen) },
                        modifier = Modifier.weight(1f),
                    )
                }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun TaskTile(
    label: String,
    icon: ImageVector,
    tone: Tone,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val tint = when (tone) {
        Tone.Good -> Shop.tones.good
        Tone.Bad -> Shop.tones.bad
        Tone.Warn -> Shop.tones.warn
        Tone.Info -> Shop.tones.action
        Tone.Neutral -> MaterialTheme.colorScheme.onSurface
    }
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(22.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        modifier = modifier.height(128.dp),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Surface(shape = CircleShape, color = tint.copy(alpha = 0.12f), modifier = Modifier.size(56.dp)) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(32.dp))
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(label, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center, maxLines = 1)
        }
    }
}
