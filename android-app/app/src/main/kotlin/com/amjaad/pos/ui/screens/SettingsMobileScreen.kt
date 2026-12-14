package com.amjaad.pos.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.amjaad.pos.network.ConnectionMode
import com.amjaad.pos.printing.BtPrinterDevice
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.theme.EmeraldPrimary
import com.amjaad.pos.ui.theme.RoseAlert
import java.util.Locale

@Composable
fun SettingsMobileScreen(
    state: MainUiState,
    onReconnect: () -> Unit,
    onEditUsdRate: () -> Unit,
    onRefreshPrinters: () -> Unit,
    onSelectPrinter: (BtPrinterDevice) -> Unit,
    onSetPaperWidth: (Int) -> Unit,
    onTestBtPrint: () -> Unit,
    onSetTheme: (String) -> Unit,
    onSetAlerts: (Boolean) -> Unit,
    onSetAppLock: (Boolean) -> Unit,
    onDisconnect: () -> Unit,
) {
    val context = LocalContext.current
    var bioWarning by remember { mutableStateOf<String?>(null) }
    val btPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        onRefreshPrinters()
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Connection Info Card
        item {
            Card(
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(
                            when (state.connectionMode) {
                                ConnectionMode.WIFI_LAN -> Icons.Default.Wifi
                                ConnectionMode.REMOTE_TUNNEL -> Icons.Default.Public
                                ConnectionMode.DISCONNECTED -> Icons.Default.CloudOff
                            },
                            contentDescription = null,
                            tint = EmeraldPrimary,
                        )
                        Text("حالة الاتصال بالمتجر", fontWeight = FontWeight.ExtraBold)
                    }
                    Text(
                        text = when (state.connectionMode) {
                            ConnectionMode.WIFI_LAN -> "متصل عبر شبكة المحل (Wi-Fi سريع): ${state.activeBaseUrl}"
                            ConnectionMode.REMOTE_TUNNEL -> "متصل عن بُعد عبر الإنترنت: ${state.activeBaseUrl}"
                            ConnectionMode.DISCONNECTED -> "غير متصل حالياً — تأكد من فتح البرنامج في كمبيوتر المحل"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        "الصلاحية الحالية: ${if (state.deviceRole == "admin") "مدير كامل" else if (state.deviceRole == "cashier") "كاشير" else "بائع"}",
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Bold,
                    )
                    Button(
                        onClick = onReconnect,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Icon(Icons.Default.Refresh, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text("إعادة فحص والاتصال بأسرع مسار")
                    }
                }
            }
        }

        // USD Exchange Rate Card
        item {
            Card(
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Default.AttachMoney, contentDescription = null, tint = EmeraldPrimary)
                            Text("سعر صرف الدولار", fontWeight = FontWeight.ExtraBold)
                        }
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = EmeraldPrimary.copy(alpha = 0.14f),
                        ) {
                            Text(
                                text = "1$ = ${String.format(Locale.US, "%.2f", state.overview.usdExchangeRate)} د.ل",
                                color = EmeraldPrimary,
                                fontWeight = FontWeight.ExtraBold,
                                style = MaterialTheme.typography.labelLarge,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                            )
                        }
                    }
                    Text(
                        text = "أي تغيير هنا يحدّث أسعار الأصناف في الهاتف وكمبيوتر المحل لحظياً.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    if (state.canEditUsdRate) {
                        Button(
                            onClick = onEditUsdRate,
                            colors = ButtonDefaults.buttonColors(containerColor = EmeraldPrimary),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(Icons.Default.Edit, contentDescription = null, tint = Color.White)
                            Spacer(Modifier.width(8.dp))
                            Text("تغيير سعر الدولار الآن", fontWeight = FontWeight.Bold, color = Color.White)
                        }
                    } else {
                        Text(
                            text = "تعديل سعر الصرف متاح للمدير أو من لديه صلاحية الإعدادات فقط.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }

        // Portable Bluetooth Printer Card
        item {
            Card(
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Default.Bluetooth, contentDescription = null, tint = EmeraldPrimary)
                            Text("طابعة البلوتوث المحمولة", fontWeight = FontWeight.ExtraBold)
                        }
                        TextButton(
                            onClick = {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                                    ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
                                ) {
                                    btPermLauncher.launch(
                                        arrayOf(
                                            Manifest.permission.BLUETOOTH_CONNECT,
                                            Manifest.permission.BLUETOOTH_SCAN,
                                        ),
                                    )
                                } else {
                                    onRefreshPrinters()
                                }
                            },
                        ) {
                            Text("تحديث الطابعات")
                        }
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = state.paperWidthMm == 80,
                            onClick = { onSetPaperWidth(80) },
                            label = { Text("ورق 80mm") },
                        )
                        FilterChip(
                            selected = state.paperWidthMm == 58,
                            onClick = { onSetPaperWidth(58) },
                            label = { Text("ورق 58mm") },
                        )
                    }

                    if (state.pairedPrinters.isEmpty()) {
                        Text(
                            "لا توجد طابعات مقترنة بالبلوتوث. قم بإقران الطابعة من إعدادات البلوتوث في أندرويد ثم اضغط تحديث.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else {
                        state.pairedPrinters.forEach { dev ->
                            val selected = dev.address == state.savedPrinterAddress
                            Surface(
                                onClick = { onSelectPrinter(dev) },
                                shape = RoundedCornerShape(12.dp),
                                color = if (selected) EmeraldPrimary.copy(alpha = 0.12f) else MaterialTheme.colorScheme.surfaceVariant,
                                border = BorderStroke(1.dp, if (selected) EmeraldPrimary else MaterialTheme.colorScheme.outline),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Row(
                                    modifier = Modifier.padding(10.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column {
                                        Text(dev.name, fontWeight = FontWeight.Bold)
                                        Text(dev.address, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                    if (selected) {
                                        Icon(Icons.Default.CheckCircle, contentDescription = null, tint = EmeraldPrimary)
                                    }
                                }
                            }
                        }
                    }

                    if (state.savedPrinterAddress.isNotBlank()) {
                        OutlinedButton(
                            onClick = onTestBtPrint,
                            enabled = !state.isPrintingAction,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(Icons.Default.Print, contentDescription = null)
                            Spacer(Modifier.width(8.dp))
                            Text("اختبار طباعة الآن (${state.savedPrinterName})")
                        }
                    }
                }
            }
        }

        // Theme & Alerts
        item {
            Card(
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("إشعارات التنبيهات المباشرة", fontWeight = FontWeight.Bold)
                        Switch(checked = state.alertsEnabled, onCheckedChange = onSetAlerts)
                    }
                    HorizontalDivider()
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                            Text("قفل التطبيق بالبصمة / رمز القفل", fontWeight = FontWeight.Bold)
                            Text(
                                "يحمي الوصول الفوري إذا بقي الهاتف مرتبطاً بالمحل",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Switch(
                            checked = state.appLockEnabled,
                            onCheckedChange = { wantEnable ->
                                bioWarning = null
                                if (!wantEnable) {
                                    onSetAppLock(false)
                                } else {
                                    val bm = BiometricManager.from(context)
                                    val canAuth = bm.canAuthenticate(
                                        BiometricManager.Authenticators.BIOMETRIC_WEAK or
                                            BiometricManager.Authenticators.DEVICE_CREDENTIAL,
                                    )
                                    if (canAuth == BiometricManager.BIOMETRIC_SUCCESS) {
                                        onSetAppLock(true)
                                    } else {
                                        bioWarning = "فعّل البصمة أو رمز قفل الشاشة في إعدادات أندرويد أولاً حتى لا يُقفل حسابك."
                                    }
                                }
                            },
                        )
                    }
                    if (bioWarning != null) {
                        Text(
                            text = bioWarning!!,
                            color = RoseAlert,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    Text("مظهر التطبيق", fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("system" to "تلقائي", "light" to "نهاري", "dark" to "ليلي").forEach { (id, label) ->
                            FilterChip(
                                selected = state.themeMode == id,
                                onClick = { onSetTheme(id) },
                                label = { Text(label) },
                            )
                        }
                    }
                }
            }
        }

        // Disconnect
        item {
            Button(
                onClick = onDisconnect,
                colors = ButtonDefaults.buttonColors(containerColor = RoseAlert),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) {
                Icon(Icons.Default.LinkOff, contentDescription = null, tint = Color.White)
                Spacer(Modifier.width(8.dp))
                Text("فصل الهاتف وإلغاء الربط", color = Color.White, fontWeight = FontWeight.Bold)
            }
        }
    }
}
