package com.amjaad.pos.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Print
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.amjaad.pos.network.ConnectionMode
import com.amjaad.pos.printing.BtPrinterDevice
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.theme.Shop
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
    onSignOut: () -> Unit,
) {
    val context = LocalContext.current
    var lockWarning by remember { mutableStateOf<String?>(null) }
    var askSignOut by remember { mutableStateOf(false) }
    val askBluetooth = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { onRefreshPrinters() }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Whose phone this is now
        item {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Surface(shape = CircleShape, color = Shop.tones.action, modifier = Modifier.size(54.dp)) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(state.username.trim().take(1).uppercase(Locale.ROOT), style = MaterialTheme.typography.headlineSmall, color = Color.White)
                        }
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(state.username, style = MaterialTheme.typography.titleLarge, maxLines = 1)
                        Text(
                            if (state.access.isOwner) "مدير، يرى كل شيء" else "يرى ما يسمح به حسابه في الكمبيوتر",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                BigOutlineButton(text = "خروج", icon = Icons.AutoMirrored.Outlined.Logout, onClick = { askSignOut = true })
            }
        }

        item {
            SectionCard {
                Text("الاتصال بالمحل", style = MaterialTheme.typography.titleLarge)
                val (word, tone) = when (state.connectionMode) {
                    ConnectionMode.WIFI_LAN -> "متصل على واي فاي المحل" to Tone.Good
                    ConnectionMode.REMOTE_TUNNEL -> "متصل عبر الإنترنت" to Tone.Good
                    ConnectionMode.DISCONNECTED -> "غير متصل. تأكد أن البرنامج مفتوح في كمبيوتر المحل." to Tone.Warn
                }
                Text(word, style = MaterialTheme.typography.bodyLarge, color = toneColor(tone))
                if (state.activeBaseUrl.isNotBlank()) {
                    Text(
                        state.activeBaseUrl,
                        style = MaterialTheme.typography.bodySmall.copy(textDirection = TextDirection.Ltr),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                BigOutlineButton(text = "أعد الاتصال", icon = Icons.Outlined.Refresh, onClick = onReconnect)
            }
        }

        item {
            SectionCard {
                MoneyLine("سعر الدولار", formatLyd(state.overview.usdExchangeRate), big = true)
                if (state.access.changeRate) {
                    BigButton(text = "غيّر سعر الدولار", onClick = onEditUsdRate)
                } else {
                    Text("تغيير السعر متاح لمن لديه هذه الصلاحية في الكمبيوتر.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }

        item {
            SectionCard {
                Text("المظهر", style = MaterialTheme.typography.titleLarge)
                ChoiceGrid(
                    options = listOf("dark" to "ليلي", "light" to "نهاري", "system" to "كالهاتف"),
                    selected = state.themeMode,
                    onSelect = onSetTheme,
                    columns = 3,
                )
                SwitchLine("تنبيهات ما يحدث في المحل", null, state.alertsEnabled, onSetAlerts)
                SwitchLine("قفل التطبيق بالبصمة أو رمز الهاتف", lockWarning, state.appLockEnabled) { wanted ->
                    lockWarning = null
                    val ready = BiometricManager.from(context).canAuthenticate(
                        BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL,
                    ) == BiometricManager.BIOMETRIC_SUCCESS
                    if (wanted && !ready) lockWarning = "فعّل البصمة أو رمز القفل في إعدادات الهاتف أولاً." else onSetAppLock(wanted)
                }
            }
        }

        item {
            SectionCard {
                Text("طابعة البلوتوث", style = MaterialTheme.typography.titleLarge)
                ChoiceGrid(
                    options = listOf("80" to "ورق 80 مم", "58" to "ورق 58 مم"),
                    selected = state.paperWidthMm.toString(),
                    onSelect = { onSetPaperWidth(it.toInt()) },
                )
                if (state.pairedPrinters.isEmpty()) {
                    Text(
                        "لا توجد طابعة. اربط الطابعة من إعدادات البلوتوث في الهاتف، ثم اضغط «ابحث عن الطابعات».",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                state.pairedPrinters.forEach { dev ->
                    val chosen = dev.address == state.savedPrinterAddress
                    ListRow(onClick = { onSelectPrinter(dev) }, ring = Shop.tones.accent.takeIf { chosen }) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(dev.name, style = MaterialTheme.typography.titleSmall)
                            Text(dev.address, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        if (chosen) Icon(Icons.Outlined.CheckCircle, contentDescription = "مختارة", tint = Shop.tones.accent)
                    }
                }
                BigOutlineButton(
                    text = "ابحث عن الطابعات",
                    icon = Icons.Outlined.Refresh,
                    onClick = {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
                        ) {
                            askBluetooth.launch(arrayOf(Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN))
                        } else {
                            onRefreshPrinters()
                        }
                    },
                )
                if (state.savedPrinterAddress.isNotBlank()) {
                    BigOutlineButton(text = "اطبع ورقة تجربة", icon = Icons.Outlined.Print, onClick = onTestBtPrint, enabled = !state.isPrintingAction)
                }
            }
        }
    }

    if (askSignOut) {
        AskDialog(
            title = "خروج",
            confirm = "نعم، اخرج",
            dismiss = "لا",
            onConfirm = {
                askSignOut = false
                onSignOut()
            },
            onDismiss = { askSignOut = false },
        ) {
            Text(
                if (state.cart.isEmpty()) "يدخل الشخص التالي باسمه وكلمة مروره. يبقى الهاتف مرتبطاً بالمحل."
                else "في الهاتف فاتورة لم تُحفظ، وستُمسح عند الخروج.",
                style = MaterialTheme.typography.bodyLarge,
            )
        }
    }
}

@Composable
private fun SwitchLine(text: String, warning: String?, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
            Text(text, style = MaterialTheme.typography.bodyLarge)
            if (warning != null) Text(warning, style = MaterialTheme.typography.bodySmall, color = Shop.tones.warn)
        }
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(
                checkedTrackColor = Shop.tones.action,
                checkedThumbColor = Color.White,
                uncheckedThumbColor = MaterialTheme.colorScheme.onSurfaceVariant,
                uncheckedBorderColor = MaterialTheme.colorScheme.onSurfaceVariant,
            ),
        )
    }
}
