package com.amjaad.pos

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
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
import com.amjaad.pos.ui.AmjaadViewModel
import com.amjaad.pos.ui.components.ErrorBanner
import com.amjaad.pos.ui.components.ReceiptActionDialog
import com.amjaad.pos.ui.components.ScreenHeader
import com.amjaad.pos.ui.screens.*
import com.amjaad.pos.ui.tasks.PaymentViewModel
import com.amjaad.pos.ui.tasks.ReportsViewModel
import com.amjaad.pos.ui.tasks.ReturnsViewModel
import com.amjaad.pos.ui.tasks.StockCountViewModel
import com.amjaad.pos.ui.theme.AmjaadMobileTheme
import com.amjaad.pos.ui.theme.EmeraldPrimary
import com.amjaad.pos.ui.theme.MarineNavy
import com.amjaad.pos.ui.theme.Shop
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

    var screen by rememberSaveable { mutableStateOf(AppScreen.Home) }
    val goHome = { screen = AppScreen.Home }
    BackHandler(enabled = screen != AppScreen.Home) { screen = AppScreen.Home }

    val returnsVm: ReturnsViewModel = viewModel()
    val paymentVm: PaymentViewModel = viewModel()
    val stockCountVm: StockCountViewModel = viewModel()
    val reportsVm: ReportsViewModel = viewModel()

    // Fresh data for the screen being opened
    LaunchedEffect(screen) {
        when (screen) {
            AppScreen.Sell -> vm.onTabSelected(0)
            AppScreen.Home, AppScreen.Live -> vm.onTabSelected(1)
            AppScreen.Invoices -> vm.onTabSelected(2)
            AppScreen.Settings -> vm.onTabSelected(3)
            else -> Unit
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            if (screen == AppScreen.Home) {
                HomeTopBar(shopName = state.shopName, connectionMode = state.connectionMode)
            } else {
                ScreenHeader(title = screen.title, onHome = goHome)
            }
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            state.errorMessage?.let { msg ->
                ErrorBanner(
                    text = msg,
                    onDismiss = vm::clearMessages,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
            state.toastMessage?.let { msg ->
                Surface(
                    color = Shop.tones.good.copy(alpha = 0.14f),
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                ) {
                    Text(
                        text = msg,
                        color = Shop.tones.good,
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    )
                }
            }

            Box(modifier = Modifier.weight(1f)) {
                when (screen) {
                    AppScreen.Home -> HomeScreen(
                        todaySalesLyd = state.overview.today.totalSalesLyd,
                        todayInvoiceCount = state.overview.today.invoiceCount,
                        usdRate = state.overview.usdExchangeRate,
                        canEditUsdRate = state.canEditUsdRate,
                        onEditUsdRate = { vm.openUsdRateDialog(true) },
                        onOpen = { screen = it },
                    )
                    AppScreen.Sell -> PosSellScreen(
                        state = state,
                        onBarcodeScanned = vm::onBarcodeScannedAtPos,
                        onSearchChange = vm::searchCatalog,
                        onSelectCategory = vm::selectCatalogCategory,
                        onLoadMoreItems = vm::loadMoreCatalog,
                        onAddToCart = vm::addProductToCart,
                        onUpdateQty = vm::updateCartQty,
                        onUpdatePrice = vm::updateCartItemPrice,
                        onRemoveCartItem = vm::removeCartItem,
                        onSelectCustomer = vm::selectCustomer,
                        onSelectPaymentMethod = vm::selectPaymentMethod,
                        onCustomPaidChange = vm::setCustomPaidLyd,
                        onCashReceivedChange = vm::setCashReceived,
                        onCashExact = vm::setCashExact,
                        onSetDiscountMode = vm::setDiscountMode,
                        onSetDiscountInput = vm::setDiscountInput,
                        onApplyDiscountPreset = vm::applyDiscountPresetPct,
                        onSetProformaMode = vm::setProformaMode,
                        onSubmitSale = vm::submitSale,
                    )
                    AppScreen.Returns -> ReturnsScreen(vm = returnsVm, onHome = goHome, onChanged = vm::refreshAll)
                    AppScreen.Payment -> PaymentScreen(vm = paymentVm, onHome = goHome, onChanged = vm::refreshAll)
                    AppScreen.StockCount -> StockCountScreen(
                        vm = stockCountVm,
                        isOwner = state.overview.isOwner,
                        onHome = goHome,
                        onChanged = vm::refreshAll,
                    )
                    AppScreen.Reports -> ReportsScreen(vm = reportsVm)
                    AppScreen.Invoices -> InvoicesInventoryScreen(
                        history = vm.history,
                        state = state,
                        onOpenInvoice = vm::openInvoiceModal,
                        onSearchCatalog = vm::searchCatalog,
                        onLoadMoreItems = vm::loadMoreCatalog,
                    )
                    AppScreen.Live -> LiveMonitorScreen(
                        state = state,
                        onRefresh = vm::refreshAll,
                    )
                    AppScreen.Settings -> SettingsMobileScreen(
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
            changeLyd = state.lastChangeLyd,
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
