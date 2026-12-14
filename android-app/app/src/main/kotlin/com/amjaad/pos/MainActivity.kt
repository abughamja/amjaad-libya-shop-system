package com.amjaad.pos

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ReceiptLong
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.amjaad.pos.network.ConnectionMode
import com.amjaad.pos.ui.AmjaadViewModel
import com.amjaad.pos.ui.components.ReceiptActionDialog
import com.amjaad.pos.ui.screens.*
import com.amjaad.pos.ui.theme.AmjaadMobileTheme
import com.amjaad.pos.ui.theme.EmeraldPrimary
import com.amjaad.pos.ui.theme.EmeraldVibrant
import com.amjaad.pos.ui.theme.MarineNavy
import kotlinx.coroutines.delay
import java.util.Locale

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val vm: AmjaadViewModel = viewModel()
            val state by vm.state.collectAsStateWithLifecycle()

            val useDark = when (state.themeMode) {
                "dark" -> true
                "light" -> false
                else -> isSystemInDarkTheme()
            }

            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                AmjaadMobileTheme(darkTheme = useDark) {
                    AmjaadRootApp(vm = vm, state = state)
                }
            }
        }
    }
}

@Composable
private fun AmjaadRootApp(
    vm: AmjaadViewModel,
    state: com.amjaad.pos.ui.MainUiState,
) {
    val context = LocalContext.current
    val notifLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {}

    LaunchedEffect(state.isPaired) {
        if (state.isPaired && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        vm.onAppResumed()
    }

    LaunchedEffect(state.toastMessage) {
        if (state.toastMessage != null) {
            delay(2800)
            vm.clearMessages()
        }
    }

    if (!state.isPaired) {
        Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            PairingScreen(
                state = state,
                onQrScanned = vm::handleQrScanForPairing,
                onManualPair = vm::pairManually,
                onClearError = vm::clearMessages,
            )
        }
        return
    }

    if (state.appLockEnabled && !state.isUnlocked) {
        AppLockGateScreen(
            shopName = state.shopName,
            onUnlocked = vm::unlockApp,
            onLogout = vm::disconnectDevice,
        )
        return
    }

    var selectedTab by remember { mutableIntStateOf(0) }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            Surface(color = MarineNavy, modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .statusBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = Color.White,
                            modifier = Modifier.size(38.dp),
                        ) {
                            Image(
                                painter = painterResource(id = R.drawable.ic_amjaad_emblem),
                                contentDescription = "شعار أمجاد",
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(4.dp),
                            )
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = state.shopName.ifBlank { "أمجاد للمبيعات" },
                                color = Color.White,
                                fontWeight = FontWeight.ExtraBold,
                                style = MaterialTheme.typography.titleMedium,
                            )
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(
                                    imageVector = when (state.connectionMode) {
                                        ConnectionMode.WIFI_LAN -> Icons.Default.Wifi
                                        ConnectionMode.REMOTE_TUNNEL -> Icons.Default.Public
                                        ConnectionMode.DISCONNECTED -> Icons.Default.CloudOff
                                    },
                                    contentDescription = null,
                                    tint = if (state.connectionMode == ConnectionMode.DISCONNECTED) Color(0xFFFBBF24) else Color(0xFF6EE7B7),
                                    modifier = Modifier.size(14.dp),
                                )
                                Text(
                                    text = when (state.connectionMode) {
                                        ConnectionMode.WIFI_LAN -> "واي فاي المحل"
                                        ConnectionMode.REMOTE_TUNNEL -> "اتصال خارجي آمن"
                                        ConnectionMode.DISCONNECTED -> "بانتظار الاتصال..."
                                    },
                                    color = Color.White.copy(alpha = 0.85f),
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }

                    Surface(
                        onClick = { if (state.canEditUsdRate) vm.openUsdRateDialog(true) },
                        enabled = state.canEditUsdRate,
                        shape = RoundedCornerShape(10.dp),
                        color = EmeraldVibrant.copy(alpha = 0.22f),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                        ) {
                            Text(
                                text = "1$ = ${String.format(Locale.US, "%.2f", state.overview.usdExchangeRate)} د.ل",
                                color = Color(0xFFFCD34D),
                                fontWeight = FontWeight.Bold,
                                style = MaterialTheme.typography.labelMedium,
                            )
                            if (state.canEditUsdRate) {
                                Icon(
                                    imageVector = Icons.Default.Edit,
                                    contentDescription = "تعديل سعر الصرف",
                                    tint = Color(0xFFFCD34D),
                                    modifier = Modifier.size(13.dp),
                                )
                            }
                        }
                    }
                }
            }
        },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0; vm.onTabSelected(0) },
                    icon = { Icon(Icons.Default.QrCodeScanner, contentDescription = null) },
                    label = { Text("البيع") },
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1; vm.onTabSelected(1) },
                    icon = { Icon(Icons.Default.Sensors, contentDescription = null) },
                    label = { Text("المباشر") },
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2; vm.onTabSelected(2) },
                    icon = { Icon(Icons.AutoMirrored.Filled.ReceiptLong, contentDescription = null) },
                    label = { Text("الفواتير") },
                )
                NavigationBarItem(
                    selected = selectedTab == 3,
                    onClick = { selectedTab = 3; vm.onTabSelected(3) },
                    icon = { Icon(Icons.Default.Settings, contentDescription = null) },
                    label = { Text("الإعدادات") },
                )
            }
        },
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                if (state.errorMessage != null) {
                    Surface(
                        color = MaterialTheme.colorScheme.error.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.error),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 6.dp),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = state.errorMessage,
                                color = MaterialTheme.colorScheme.error,
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.weight(1f),
                            )
                            TextButton(onClick = vm::clearMessages) {
                                Text("حسناً")
                            }
                        }
                    }
                }

                if (state.toastMessage != null) {
                    Surface(
                        color = EmeraldVibrant.copy(alpha = 0.16f),
                        border = BorderStroke(1.dp, EmeraldVibrant),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 6.dp),
                    ) {
                        Text(
                            text = state.toastMessage,
                            color = EmeraldVibrant,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        )
                    }
                }

                Box(modifier = Modifier.weight(1f)) {
                    when (selectedTab) {
                        0 -> PosSellScreen(
                            state = state,
                            onBarcodeScanned = vm::onBarcodeScannedAtPos,
                            onSearchChange = vm::searchCatalog,
                            onAddToCart = vm::addProductToCart,
                            onUpdateQty = vm::updateCartQty,
                            onUpdatePrice = vm::updateCartItemPrice,
                            onRemoveCartItem = vm::removeCartItem,
                            onSelectCustomer = vm::selectCustomer,
                            onSelectPaymentMethod = vm::selectPaymentMethod,
                            onCustomPaidChange = vm::setCustomPaidLyd,
                            onSetDiscountMode = vm::setDiscountMode,
                            onSetDiscountInput = vm::setDiscountInput,
                            onApplyDiscountPreset = vm::applyDiscountPresetPct,
                            onSetProformaMode = vm::setProformaMode,
                            onSubmitSale = vm::submitSale,
                        )
                        1 -> LiveMonitorScreen(
                            state = state,
                            onRefresh = vm::refreshAll,
                        )
                        2 -> InvoicesInventoryScreen(
                            state = state,
                            onOpenInvoice = vm::openInvoiceModal,
                            onSearchCatalog = vm::searchCatalog,
                        )
                        3 -> SettingsMobileScreen(
                            state = state,
                            onReconnect = {
                                vm.refreshAll()
                                vm.startLiveStream()
                            },
                            onEditUsdRate = { vm.openUsdRateDialog(true) },
                            onRefreshPrinters = vm::refreshBtPrinters,
                            onSelectPrinter = vm::selectBtPrinter,
                            onSetPaperWidth = vm::setBtPaperWidth,
                            onTestBtPrint = vm::testBluetoothPrint,
                            onSetTheme = vm::setThemeMode,
                            onSetAlerts = vm::setAlertsEnabled,
                            onSetAppLock = vm::setAppLockEnabled,
                            onDisconnect = vm::disconnectDevice,
                        )
                    }
                }
            }
        }
    }

    if (state.showUsdRateDialog) {
        UsdRateEditDialog(
            currentRate = state.overview.usdExchangeRate,
            isSaving = state.isUpdatingRate,
            onSave = vm::updateUsdRate,
            onDismiss = { vm.openUsdRateDialog(false) },
        )
    }

    val modalInvoice = state.activeInvoiceModal
    if (modalInvoice != null) {
        ReceiptActionDialog(
            invoice = modalInvoice,
            isPrinting = state.isPrintingAction,
            btPrinterName = state.savedPrinterName,
            onPrintCounter = { vm.printOnShopCounter(modalInvoice.id) },
            onPrintBluetooth = { vm.printOverBluetooth(modalInvoice) },
            onShareWhatsApp = { vm.shareOnWhatsApp(modalInvoice) },
            onDismiss = vm::dismissInvoiceModal,
        )
    }
}

@Composable
private fun AppLockGateScreen(
    shopName: String,
    onUnlocked: () -> Unit,
    onLogout: () -> Unit,
) {
    val context = LocalContext.current
    var lockError by remember { mutableStateOf<String?>(null) }

    fun triggerUnlockPrompt() {
        lockError = null
        val activity = context as? FragmentActivity
        if (activity == null) {
            lockError = "تعذر فتح شاشة التحقق الحيوي في هذا الجهاز"
            return
        }
        val authenticators = BiometricManager.Authenticators.BIOMETRIC_WEAK or
            BiometricManager.Authenticators.DEVICE_CREDENTIAL
        val status = BiometricManager.from(context).canAuthenticate(authenticators)
        if (status != BiometricManager.BIOMETRIC_SUCCESS) {
            lockError = "لا يوجد قفل شاشة أو بصمة مفعّلة على الهاتف الآن. يمكنك تسجيل الدخول بكلمة المرور."
            return
        }
        val prompt = BiometricPrompt(
            activity,
            ContextCompat.getMainExecutor(context),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    onUnlocked()
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    if (errorCode != BiometricPrompt.ERROR_USER_CANCELED &&
                        errorCode != BiometricPrompt.ERROR_CANCELED
                    ) {
                        lockError = errString.toString()
                    }
                }
            },
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle("فتح ${shopName.ifBlank { "أمجاد للمبيعات" }}")
            .setSubtitle("تحقق بالبصمة أو رمز قفل الهاتف للمتابعة")
            .setAllowedAuthenticators(authenticators)
            .build()
        prompt.authenticate(info)
    }

    LaunchedEffect(Unit) {
        triggerUnlockPrompt()
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = MarineNavy,
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Surface(
                shape = RoundedCornerShape(22.dp),
                color = Color.White,
                shadowElevation = 6.dp,
                modifier = Modifier.size(84.dp),
            ) {
                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(10.dp)) {
                    Image(
                        painter = painterResource(id = R.drawable.ic_amjaad_emblem),
                        contentDescription = "شعار أمجاد",
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
            Spacer(Modifier.height(18.dp))
            Text(
                text = shopName.ifBlank { "أمجاد للمبيعات" },
                color = Color.White,
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.ExtraBold,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = "التطبيق محمي بالبصمة أو رمز القفل",
                color = Color.White.copy(alpha = 0.8f),
                style = MaterialTheme.typography.bodyMedium,
                textAlign = TextAlign.Center,
            )
            if (lockError != null) {
                Spacer(Modifier.height(14.dp))
                Text(
                    text = lockError!!,
                    color = Color(0xFFFCA5A5),
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
            }
            Spacer(Modifier.height(24.dp))
            Button(
                onClick = { triggerUnlockPrompt() },
                colors = ButtonDefaults.buttonColors(containerColor = EmeraldPrimary),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Icon(Icons.Default.Fingerprint, contentDescription = null, tint = Color.White)
                Spacer(Modifier.width(8.dp))
                Text("فتح بالبصمة / رمز الهاتف", fontWeight = FontWeight.ExtraBold, color = Color.White)
            }
            Spacer(Modifier.height(10.dp))
            TextButton(onClick = onLogout) {
                Text(
                    text = "تسجيل الخروج والدخول بحساب آخر",
                    color = Color.White.copy(alpha = 0.78f),
                    fontWeight = FontWeight.Bold,
                )
            }
        }
    }
}

@Composable
private fun UsdRateEditDialog(
    currentRate: Double,
    isSaving: Boolean,
    onSave: (Double) -> Unit,
    onDismiss: () -> Unit,
) {
    var rateText by remember(currentRate) {
        mutableStateOf(String.format(Locale.US, "%.2f", currentRate))
    }
    val parsed = rateText.replace(',', '.').toDoubleOrNull()

    AlertDialog(
        onDismissRequest = { if (!isSaving) onDismiss() },
        icon = { Icon(Icons.Default.AttachMoney, contentDescription = null, tint = EmeraldPrimary) },
        title = { Text("تغيير سعر صرف الدولار", fontWeight = FontWeight.ExtraBold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "سيتم تحديث السعر وإعادة تسعير الأصناف المرتبطة بالدولار على الهاتف وكمبيوتر المحل فوراً.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = rateText,
                    onValueChange = { rateText = it },
                    label = { Text("سعر 1 دولار بالدينار الليبي (د.ل)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { parsed?.let(onSave) },
                enabled = !isSaving && parsed != null && parsed > 0.0,
                colors = ButtonDefaults.buttonColors(containerColor = EmeraldPrimary),
            ) {
                if (isSaving) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = Color.White,
                    )
                    Spacer(Modifier.width(6.dp))
                }
                Text("حفظ ومزامنة", fontWeight = FontWeight.Bold, color = Color.White)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !isSaving) {
                Text("إلغاء")
            }
        },
    )
}
