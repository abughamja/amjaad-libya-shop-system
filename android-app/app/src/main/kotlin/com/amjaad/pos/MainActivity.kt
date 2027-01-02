package com.amjaad.pos

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.amjaad.pos.ui.AmjaadViewModel
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.screens.*
import com.amjaad.pos.ui.tasks.PaymentViewModel
import com.amjaad.pos.ui.tasks.ReportsViewModel
import com.amjaad.pos.ui.tasks.ReturnsViewModel
import com.amjaad.pos.ui.tasks.StockCountViewModel
import com.amjaad.pos.ui.theme.AmjaadMobileTheme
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

            // The clock and battery stay readable: white over the orange sign-in page and in the dark mode
            val whiteIcons = useDark || !state.isSignedIn
            LaunchedEffect(whiteIcons) {
                val clear = android.graphics.Color.TRANSPARENT
                val bar = if (whiteIcons) SystemBarStyle.dark(clear) else SystemBarStyle.light(clear, clear)
                enableEdgeToEdge(statusBarStyle = bar, navigationBarStyle = if (useDark) SystemBarStyle.dark(clear) else SystemBarStyle.light(clear, clear))
            }

            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                AmjaadMobileTheme(darkTheme = useDark) {
                    AmjaadRootApp(vm = vm, state = state, dark = useDark)
                }
            }
        }
    }
}

@Composable
private fun AmjaadRootApp(
    vm: AmjaadViewModel,
    state: com.amjaad.pos.ui.MainUiState,
    dark: Boolean,
) {
    val context = LocalContext.current
    val notifLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {}

    LaunchedEffect(state.isSignedIn) {
        if (state.isSignedIn && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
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

    if (!state.isSignedIn) {
        Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            if (state.isLinked) {
                SignInScreen(state = state, onSignIn = vm::signIn, onChangeShop = vm::linkToAnotherShop, onDismissError = vm::clearMessages)
            } else {
                LinkShopScreen(state = state, onQr = vm::linkByQr, onAddress = vm::linkByAddress, onDismissError = vm::clearMessages)
            }
        }
        return
    }

    if (state.appLockEnabled && !state.isUnlocked) {
        AppLockGateScreen(
            shopName = state.shopName,
            onUnlocked = vm::unlockApp,
            onLogout = vm::signOut,
        )
        return
    }

    // Everything below belongs to the person who is signed in and starts fresh for the next one
    key(state.session) { SignedInApp(vm, state, dark) }
}

@Composable
private fun SignedInApp(vm: AmjaadViewModel, state: com.amjaad.pos.ui.MainUiState, dark: Boolean) {
    val access = state.access
    var wanted by rememberSaveable { mutableStateOf(AppScreen.Home) }
    // A permission taken away on the PC closes the screen it belonged to
    val screen = if (wanted.opens(access)) wanted else AppScreen.Home
    val goHome = { wanted = AppScreen.Home }
    BackHandler(enabled = screen != AppScreen.Home, onBack = goHome)

    val returnsVm: ReturnsViewModel = viewModel(key = "returns-${state.session}")
    val paymentVm: PaymentViewModel = viewModel(key = "payment-${state.session}")
    val stockCountVm: StockCountViewModel = viewModel(key = "count-${state.session}")
    val reportsVm: ReportsViewModel = viewModel(key = "reports-${state.session}")
    val collectFrom = { customer: com.amjaad.pos.data.CustomerItem ->
        paymentVm.pick(customer)
        wanted = AppScreen.Payment
    }

    // Fresh data for the screen being opened
    LaunchedEffect(screen) {
        when (screen) {
            AppScreen.Sell -> vm.onTabSelected(0)
            AppScreen.Home, AppScreen.Live, AppScreen.Debts -> vm.onTabSelected(1)
            AppScreen.Invoices -> vm.onTabSelected(2)
            else -> vm.onTabSelected(3)
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            if (screen == AppScreen.Home) Spacer(Modifier.statusBarsPadding()) else ScreenHeader(title = screen.title, onHome = goHome)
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
                    color = Shop.tones.good.copy(alpha = 0.16f),
                    shape = RoundedCornerShape(22.dp),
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
                        state = state,
                        dark = dark,
                        onOpen = { wanted = it },
                        onPickDebtor = collectFrom,
                        onPeriod = vm::setHomePeriod,
                        onToggleAmounts = vm::toggleHideAmounts,
                        onToggleTheme = { vm.setThemeMode(if (dark) "light" else "dark") },
                        onEditRate = { vm.openUsdRateDialog(true) },
                    )
                    AppScreen.Debts -> DebtsScreen(state = state, onPick = collectFrom)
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
                        onHome = goHome,
                        onChanged = vm::refreshAll,
                    )
                    AppScreen.Reports -> ReportsScreen(vm = reportsVm, periods = access.seePeriods, debts = access.seeDebts)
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
                        onSignOut = vm::signOut,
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
            canPrintAtCounter = access.printAtCounter,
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

    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column {
            WelcomeTop(shopName.ifBlank { "أمجاد للمبيعات" }, "التطبيق مقفل بالبصمة أو رمز الهاتف")
            Column(
                modifier = Modifier.padding(horizontal = 18.dp, vertical = 24.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                lockError?.let { ErrorBanner(it, { lockError = null }) }
                BigButton(text = "افتح", icon = Icons.Default.Fingerprint, onClick = { triggerUnlockPrompt() })
                BigOutlineButton(text = "ادخل بحساب آخر", onClick = onLogout)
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
    val parsed = parseAmount(rateText)

    AskDialog(
        title = "سعر الدولار",
        confirm = "احفظ",
        enabled = parsed != null && parsed > 0.0,
        busy = isSaving,
        onConfirm = { parsed?.let(onSave) },
        onDismiss = onDismiss,
    ) {
        Text(
            "تتغيّر أسعار الأصناف في الهاتف والكمبيوتر فوراً. المبيعات والديون القديمة لا تتغيّر.",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        BigAmountField(value = rateText, onValueChange = { rateText = it }, label = "1 دولار يساوي", maxDecimals = 4)
    }
}
