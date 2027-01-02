package com.amjaad.pos.ui

import android.app.Application
import android.media.AudioManager
import android.media.ToneGenerator
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.amjaad.pos.data.*
import com.amjaad.pos.network.AmjaadServices
import com.amjaad.pos.network.ConnectionMode
import com.amjaad.pos.network.UnauthorizedException
import com.amjaad.pos.notifications.LiveAlertNotifier
import com.amjaad.pos.printing.BluetoothPrinterManager
import com.amjaad.pos.printing.BtPrinterDevice
import com.amjaad.pos.printing.ReceiptBitmapRenderer
import com.amjaad.pos.printing.WhatsAppSharer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import okhttp3.sse.EventSource
import java.util.Locale

data class MainUiState(
    val isPaired: Boolean = false,
    val isPairingBusy: Boolean = false,
    val isCheckingOut: Boolean = false,
    val isRefreshing: Boolean = false,
    val isSearchingCatalog: Boolean = false,
    val isPrintingAction: Boolean = false,
    val isUpdatingRate: Boolean = false,
    val showUsdRateDialog: Boolean = false,
    val themeMode: String = "system",
    val alertsEnabled: Boolean = true,
    val appLockEnabled: Boolean = false,
    val isUnlocked: Boolean = true,
    val savedServerUrl: String = "",
    val savedUsername: String = "admin",
    val connectionMode: ConnectionMode = ConnectionMode.DISCONNECTED,
    val sseConnected: Boolean = false,
    val activeBaseUrl: String = "",
    val shopName: String = "أمجاد للمبيعات",
    val deviceRole: String = "admin",
    val deviceName: String = "",
    val overview: MobileOverviewResponse = MobileOverviewResponse(),
    val liveEvents: List<LiveShopEvent> = emptyList(),
    val catalogProducts: List<CatalogProduct> = emptyList(),
    /** "" shows every category */
    val catalogCategory: String = "",
    val catalogCategories: List<String> = emptyList(),
    val catalogHasMore: Boolean = false,
    val isLoadingMoreItems: Boolean = false,
    val customers: List<CustomerItem> = emptyList(),
    val cart: List<CartItem> = emptyList(),
    val selectedCustomerId: Int? = null,
    val paymentMethod: String = "CASH",
    val customPaidLyd: String = "",
    /** Cash the customer handed over; only used to show the change, never sent as paid. */
    val cashReceived: String = "",
    /** Change to give back for the sale just finished, shown on the receipt screen. */
    val lastChangeLyd: Double? = null,
    val discountMode: String = "lyd",
    val discountInput: String = "",
    val isProformaMode: Boolean = false,
    val searchQuery: String = "",
    val activeInvoiceModal: InvoiceDetail? = null,
    val pairedPrinters: List<BtPrinterDevice> = emptyList(),
    val savedPrinterName: String = "",
    val savedPrinterAddress: String = "",
    val paperWidthMm: Int = 80,
    val toastMessage: String? = null,
    val errorMessage: String? = null,
) {
    val canEditUsdRate: Boolean
        get() = overview.isOwner || deviceRole == "admin" || overview.permissions.contains("settings")

    val canGiveDiscount: Boolean
        get() = overview.isOwner ||
            deviceRole == "admin" ||
            overview.permissions.contains("can_give_discount") ||
            overview.permissions.contains("can_change_price")

    val cartSubtotalLyd: Double
        get() = kotlin.math.round(cart.sumOf { it.quantity * it.unitPriceLyd } * 100.0) / 100.0

    val parsedDiscountValue: Double
        get() = discountInput.replace(',', '.').toDoubleOrNull()?.takeIf { it > 0.0 } ?: 0.0

    val invoiceExtraDiscountLyd: Double
        get() {
            if (!canGiveDiscount && !isProformaMode) return 0.0
            val sub = cartSubtotalLyd
            if (sub <= 0.0) return 0.0
            return if (discountMode == "pct") {
                val pct = parsedDiscountValue.coerceIn(0.0, 100.0)
                kotlin.math.round(sub * (pct / 100.0) * 100.0) / 100.0
            } else {
                kotlin.math.round(parsedDiscountValue.coerceIn(0.0, sub) * 100.0) / 100.0
            }
        }

    val cartNetTotalLyd: Double
        get() = kotlin.math.round((cartSubtotalLyd - invoiceExtraDiscountLyd).coerceAtLeast(0.0) * 100.0) / 100.0

    val cashReceivedLyd: Double?
        get() = cashReceived.toDoubleOrNull()

    /** Positive: change to give back. Negative: the customer still has to pay this much. */
    val cashChangeLyd: Double?
        get() = cashReceivedLyd?.let { kotlin.math.round((it - cartNetTotalLyd) * 100.0) / 100.0 }

    val combinedDiscountLyd: Double
        get() {
            val itemDrops = cart.sumOf { ((it.listPriceLyd - it.unitPriceLyd).coerceAtLeast(0.0)) * it.quantity }
            return kotlin.math.round((itemDrops + invoiceExtraDiscountLyd) * 100.0) / 100.0
        }
}

class AmjaadViewModel(application: Application) : AndroidViewModel(application) {
    val store = AmjaadServices.store(application)
    private val api = AmjaadServices.api(application)
    private val btManager = BluetoothPrinterManager(application)
    private val notifier = LiveAlertNotifier(application)
    private val json = Json { ignoreUnknownKeys = true }

    val history = InvoicePager(api, viewModelScope)
    // Serialise full/manual and live refreshes. A timer tick may be skipped while busy.
    private val snapshotLock = Mutex()
    private var eventSource: EventSource? = null
    private var fastSyncJob: Job? = null
    private var catalogJob: Job? = null
    /** An item list is open, so the regular refresh keeps its stock and prices fresh. */
    private var itemsOnScreen = false
    private var lastSseConnectAttemptMs: Long = 0L

    private val _state = MutableStateFlow(
        MainUiState(
            isPaired = store.isPaired,
            themeMode = store.themeMode,
            alertsEnabled = store.alertsEnabled,
            appLockEnabled = store.appLockEnabled,
            isUnlocked = !store.appLockEnabled || !store.isPaired,
            savedServerUrl = store.savedServerUrl,
            savedUsername = store.savedUsername,
            shopName = store.shopName,
            deviceRole = store.role,
            deviceName = store.deviceName,
            savedPrinterName = store.btPrinterName,
            savedPrinterAddress = store.btPrinterAddress,
            paperWidthMm = store.btPaperWidthMm,
        ),
    )
    val state: StateFlow<MainUiState> = _state.asStateFlow()

    init {
        // Any screen that finds the phone's login rejected sends the app back to pairing
        viewModelScope.launch {
            AmjaadServices.sessionRevoked.collect { msg -> handleRevoked(msg) }
        }
        if (store.isPaired) {
            refreshAll()
            startLiveStream()
            startFastSyncLoop()
        }
        refreshBtPrinters()
    }

    fun clearMessages() {
        _state.update { it.copy(toastMessage = null, errorMessage = null) }
    }

    private fun beepScan() {
        runCatching {
            val tg = ToneGenerator(AudioManager.STREAM_MUSIC, 75)
            tg.startTone(ToneGenerator.TONE_PROP_BEEP, 90)
        }
    }

    fun handleQrScanForPairing(rawValue: String) {
        if (_state.value.isPairingBusy) return
        val parsed = runCatching { json.decodeFromString<QrPairingPayload>(rawValue.trim()) }.getOrNull()
        if (parsed == null || parsed.code.isBlank() || parsed.secret.isBlank()) {
            _state.update { it.copy(errorMessage = "رمز QR غير صالح — تأكد من مسح الرمز الظاهر في إعدادات برنامج أمجاد") }
            return
        }
        beepScan()
        viewModelScope.launch {
            _state.update { it.copy(isPairingBusy = true, errorMessage = null) }
            try {
                val res = api.redeemQrPairing(parsed, android.os.Build.MODEL ?: "Android POS")
                onPairingSuccess(res)
            } catch (e: Exception) {
                _state.update { it.copy(isPairingBusy = false, errorMessage = e.message ?: "فشل ربط الهاتف") }
            }
        }
    }

    fun pairManually(
        serverUrl: String,
        code: String,
        secret: String,
        username: String,
        password: String,
    ) {
        if (serverUrl.isBlank()) {
            _state.update { it.copy(errorMessage = "يرجى كتابة رابط أو IP الخادم") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(isPairingBusy = true, errorMessage = null) }
            try {
                val res = api.redeemManualCredentials(
                    serverUrl = serverUrl,
                    codeOrEmpty = code,
                    secretOrEmpty = secret,
                    username = username,
                    password = password,
                    deviceName = android.os.Build.MODEL ?: "Android POS",
                )
                onPairingSuccess(res)
            } catch (e: Exception) {
                _state.update { it.copy(isPairingBusy = false, errorMessage = e.message ?: "تعذر الاتصال بالخادم") }
            }
        }
    }

    private fun onPairingSuccess(res: PairRedeemResponse) {
        _state.update {
            it.copy(
                isPaired = true,
                isPairingBusy = false,
                isUnlocked = true,
                appLockEnabled = store.appLockEnabled,
                savedServerUrl = store.savedServerUrl,
                savedUsername = store.savedUsername,
                shopName = res.shop.name,
                deviceRole = res.device.role,
                deviceName = res.device.deviceName,
                toastMessage = "تم ربط الهاتف بنجاح بمتجر ${res.shop.name}",
            )
        }
        refreshAll()
        startLiveStream()
        startFastSyncLoop()
    }

    fun refreshAll() {
        if (!store.isPaired) return
        viewModelScope.launch {
            snapshotLock.withLock {
                if (!store.isPaired) return@withLock
                _state.update { it.copy(isRefreshing = true) }
                try {
                    val ov = api.fetchOverview()
                    val customers = runCatching { api.fetchCustomers() }.getOrDefault(_state.value.customers)
                    val withFreshCatalog = reloadCatalog()
                    val defaultCust = customers.firstOrNull { it.isGeneral }?.id ?: customers.firstOrNull()?.id

                    _state.update { cur ->
                        val mergedEvents = (ov.recentEvents + cur.liveEvents)
                            .distinctBy { "${it.id}-${it.timestamp}" }
                            .sortedByDescending { it.id }
                            .take(60)
                        cur.copy(
                            isRefreshing = false,
                            connectionMode = api.activeMode,
                            activeBaseUrl = api.activeBaseUrl,
                            shopName = ov.shopName,
                            deviceRole = if (ov.isOwner) "admin" else store.role,
                            overview = ov,
                            liveEvents = mergedEvents,
                            customers = customers,
                            selectedCustomerId = cur.selectedCustomerId ?: defaultCust,
                        ).withFreshCatalog()
                    }
                } catch (e: UnauthorizedException) {
                    handleRevoked(e.message ?: "تم إلغاء صلاحية هذا الهاتف")
                } catch (e: Exception) {
                    _state.update {
                        it.copy(
                            isRefreshing = false,
                            connectionMode = api.activeMode,
                            errorMessage = e.message ?: "تعذر تحديث البيانات",
                        )
                    }
                }
            }
        }
    }

    private fun handleRevoked(msg: String) {
        stopLiveStream()
        stopFastSyncLoop()
        history.clear()
        store.clearPairing()
        _state.update {
            MainUiState(
                isPaired = false,
                isUnlocked = true,
                appLockEnabled = store.appLockEnabled,
                savedServerUrl = store.savedServerUrl,
                savedUsername = store.savedUsername,
                themeMode = store.themeMode,
                alertsEnabled = store.alertsEnabled,
                errorMessage = msg,
            )
        }
    }

    fun startLiveStream() {
        stopLiveStream()
        lastSseConnectAttemptMs = System.currentTimeMillis()
        viewModelScope.launch {
            runCatching { api.resolveBestBaseUrl(forceProbe = true) }
            eventSource = api.connectLiveStream(
                onEvent = { evt ->
                    val incomingRate = evt.newUsdRate
                    if (incomingRate != null && incomingRate > 0.0) {
                        store.usdRate = incomingRate
                    }
                    _state.update { cur ->
                        val dedup = (listOf(evt) + cur.liveEvents)
                            .distinctBy { "${it.id}-${it.type}-${it.timestamp}" }
                            .take(60)
                        val updatedOverview = if (incomingRate != null && incomingRate > 0.0) {
                            cur.overview.copy(usdExchangeRate = incomingRate)
                        } else {
                            cur.overview
                        }
                        cur.copy(
                            liveEvents = dedup,
                            overview = updatedOverview,
                        )
                    }
                    if (_state.value.alertsEnabled && evt.sourceDevice != "mobile") {
                        notifier.maybeNotify(evt)
                    }
                    val t = evt.type.lowercase(Locale.US)
                    if (
                        t.contains("exchange_rate") ||
                        t.contains("rate") ||
                        t.contains("settings") ||
                        t.contains("product") ||
                        t.contains("stock") ||
                        t.contains("scrap") ||
                        t.contains("unpack") ||
                        t.contains("invoice") ||
                        t.contains("return") ||
                        t.contains("session") ||
                        t.contains("vault") ||
                        t.contains("expense") ||
                        t.contains("customer")
                    ) {
                        refreshLiveSnapshot(
                            includeCatalog = itemsOnScreen,
                        )
                    }
                },
                onStatusChanged = { open ->
                    _state.update {
                        it.copy(
                            sseConnected = open,
                            connectionMode = api.activeMode,
                            activeBaseUrl = api.activeBaseUrl,
                        )
                    }
                },
            )
        }
    }

    private fun startFastSyncLoop() {
        fastSyncJob?.cancel()
        fastSyncJob = viewModelScope.launch {
            while (true) {
                delay(if (_state.value.sseConnected) 30_000L else 10_000L)
                if (!store.isPaired || !_state.value.isUnlocked) continue
                refreshLiveSnapshot(includeCatalog = itemsOnScreen)
                val now = System.currentTimeMillis()
                if (!_state.value.sseConnected && now - lastSseConnectAttemptMs >= 10_000L) {
                    startLiveStream()
                }
            }
        }
    }

    private fun stopFastSyncLoop() {
        fastSyncJob?.cancel()
        fastSyncJob = null
    }

    fun onAppResumed() {
        if (!store.isPaired) return
        if (_state.value.isUnlocked) {
            refreshLiveSnapshot(includeCatalog = itemsOnScreen)
        }
        if (!_state.value.sseConnected) {
            startLiveStream()
        }
    }

    fun onTabSelected(tabIndex: Int) {
        if (!store.isPaired || !_state.value.isUnlocked) return
        // Selling and the stock list open with every item in the shop, whatever was searched last time
        itemsOnScreen = tabIndex == 0 || tabIndex == 2
        if (itemsOnScreen) browseCatalog("", "")
        refreshLiveSnapshot(includeCatalog = false)
    }

    /**
     * Fetches again what the item list shows now, as long as it has become by scrolling, and returns
     * how to put it on the screen.
     */
    private suspend fun reloadCatalog(): MainUiState.() -> MainUiState {
        val now = _state.value
        val asked = now.catalogProducts.size.coerceIn(CATALOG_PAGE, CATALOG_MOST)
        val answer = runCatching {
            api.lookupCatalog(now.searchQuery, limit = asked, category = now.catalogCategory)
        }.getOrNull() ?: return { this }
        return { withRefreshedCatalog(now.searchQuery, now.catalogCategory, asked, answer) }
    }

    private fun refreshLiveSnapshot(
        includeCatalog: Boolean = true,
    ) {
        if (!store.isPaired) return
        viewModelScope.launch {
            if (snapshotLock.isLocked) return@launch
            snapshotLock.withLock {
                val ovDeferred = async { runCatching { api.fetchOverview() } }
                val catDeferred = if (includeCatalog) async { reloadCatalog() } else null
                val inCart = _state.value.cart.map { it.productId }.distinct()
                val cartDeferred = if (inCart.isNotEmpty()) async { runCatching { api.fetchItems(inCart) }.getOrNull() } else null
                val ovResult = ovDeferred.await()
                val err = ovResult.exceptionOrNull()
                if (err is UnauthorizedException) {
                    handleRevoked(err.message ?: "تم إلغاء الجلسة")
                    return@withLock
                }

                val ov = ovResult.getOrNull()
                val withFreshCatalog = catDeferred?.await()
                cartDeferred?.await()?.let { items -> _state.update { it.withFreshCartPrices(items) } }

                if (ov != null || withFreshCatalog != null) {
                    _state.update { cur ->
                        val mergedEvents = if (ov != null) {
                            (ov.recentEvents + cur.liveEvents)
                                .distinctBy { "${it.id}-${it.type}-${it.timestamp}" }
                                .sortedByDescending { it.id }
                                .take(60)
                        } else {
                            cur.liveEvents
                        }
                        cur.copy(
                            connectionMode = api.activeMode,
                            activeBaseUrl = api.activeBaseUrl,
                            shopName = ov?.shopName ?: cur.shopName,
                            deviceRole = if (ov != null) (if (ov.isOwner) "admin" else store.role) else cur.deviceRole,
                            overview = ov ?: cur.overview,
                            liveEvents = mergedEvents,
                        ).let { next -> withFreshCatalog?.invoke(next) ?: next }
                    }
                }
            }
        }
    }

    fun stopLiveStream() {
        eventSource?.cancel()
        eventSource = null
    }

    fun onBarcodeScannedAtPos(barcode: String) {
        val code = barcode.trim()
        if (code.isBlank()) return
        beepScan()
        viewModelScope.launch {
            _state.update { it.copy(isSearchingCatalog = true) }
            try {
                val res = api.lookupCatalog(code, limit = CATALOG_PAGE)
                val found = res.products.firstOrNull()
                val pkg = res.matchedPackaging
                // Added straight away or not found: the item list stays as it is. Only a choice replaces it.
                if (found == null) {
                    _state.update { it.copy(isSearchingCatalog = false, errorMessage = "لا يوجد صنف بهذا الباركود: $code") }
                } else if (pkg != null || (res.products.size == 1 && found.barcode == code && found.packagings.isEmpty())) {
                    _state.update { it.copy(isSearchingCatalog = false) }
                    putInCart(found, pkg, announce = true)
                } else {
                    catalogJob?.cancel()
                    _state.update {
                        it.copy(
                            searchQuery = code,
                            catalogCategory = "",
                            isSearchingCatalog = false,
                            isLoadingMoreItems = false,
                            toastMessage = if (res.products.size == 1) "تم إيجاد ${found.name} — اختر قطعة أو عبوة" else it.toastMessage,
                        ).withCatalog(code, "", res)
                    }
                }
            } catch (e: UnauthorizedException) {
                handleRevoked(e.message ?: "")
            } catch (e: Exception) {
                _state.update { it.copy(isSearchingCatalog = false, errorMessage = e.message) }
            }
        }
    }

    /** Typing searches the whole shop, whatever category was open. */
    fun searchCatalog(query: String) = browseCatalog(query, if (query.isBlank()) _state.value.catalogCategory else "", typing = true)

    fun selectCatalogCategory(category: String) = browseCatalog("", category)

    private fun browseCatalog(query: String, category: String, typing: Boolean = false) {
        catalogJob?.cancel()
        _state.update { it.copy(searchQuery = query, catalogCategory = category, isSearchingCatalog = true, isLoadingMoreItems = false) }
        catalogJob = viewModelScope.launch {
            // One request when the typing pauses, not one for every letter
            if (typing && query.isNotBlank()) delay(250)
            try {
                val res = api.lookupCatalog(query, limit = CATALOG_PAGE, category = category)
                _state.update { it.withCatalog(query, category, res).copy(isSearchingCatalog = false) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: UnauthorizedException) {
                handleRevoked(e.message ?: "")
            } catch (e: Exception) {
                _state.update {
                    it.copy(isSearchingCatalog = false, errorMessage = if (it.catalogProducts.isEmpty()) e.message else it.errorMessage)
                }
            }
        }
    }

    fun loadMoreCatalog() {
        val now = _state.value
        if (!now.catalogHasMore || now.isLoadingMoreItems || now.isSearchingCatalog) return
        _state.update { it.copy(isLoadingMoreItems = true) }
        catalogJob = viewModelScope.launch {
            try {
                val res = api.lookupCatalog(now.searchQuery, limit = CATALOG_PAGE, category = now.catalogCategory, offset = now.catalogProducts.size)
                _state.update { it.withCatalog(now.searchQuery, now.catalogCategory, res, append = true).copy(isLoadingMoreItems = false) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: UnauthorizedException) {
                handleRevoked(e.message ?: "")
            } catch (e: Exception) {
                _state.update { it.copy(isLoadingMoreItems = false, errorMessage = e.message) }
            }
        }
    }

    fun addProductToCart(product: CatalogProduct, packaging: ProductPackaging?) = putInCart(product, packaging, announce = false)

    /**
     * [announce] is for the camera, where the item is not on the screen. In the list the item and the
     * invoice button show it, and a message would push the list down under the user's finger.
     */
    private fun putInCart(product: CatalogProduct, packaging: ProductPackaging?, announce: Boolean) {
        val key = if (packaging != null) "p_${product.id}_pkg_${packaging.id}" else "p_${product.id}_base"
        val unitLabel = packaging?.packageName ?: product.unit
        val contained = packaging?.containedUnits?.takeIf { it > 0 } ?: 1.0
        val unitPrice = packaging?.salePriceLyd ?: product.sellPriceLyd

        _state.update { cur ->
            val existing = cur.cart.find { it.key == key }
            val nextQty = (existing?.quantity ?: 0.0) + 1.0
            val totalBaseRequested = cur.cart
                .filter { it.productId == product.id }
                .sumOf { (if (it.key == key) nextQty else it.quantity) * it.containedUnits } +
                (if (existing == null) contained else 0.0)

            if (totalBaseRequested > product.stock + 1e-6) {
                return@update cur.copy(errorMessage = "الرصيد المتوفر من ${product.name} (${product.stock}) لا يكفي")
            }

            val updated = if (existing != null) {
                cur.cart.map { if (it.key == key) it.copy(quantity = nextQty) else it }
            } else {
                val effectiveMin = if (product.minSellPriceLyd > 0.0) {
                    if (packaging != null) kotlin.math.round(product.minSellPriceLyd * contained * 100.0) / 100.0
                    else product.minSellPriceLyd
                } else 0.0
                listOf(
                    CartItem(
                        key = key,
                        productId = product.id,
                        name = product.name,
                        unitLabel = unitLabel,
                        packagingId = packaging?.id,
                        containedUnits = contained,
                        quantity = 1.0,
                        unitPriceLyd = unitPrice,
                        listPriceLyd = unitPrice,
                        minPriceLyd = effectiveMin,
                        availableBaseStock = product.stock,
                    ),
                ) + cur.cart
            }
            cur.copy(
                cart = updated,
                errorMessage = null,
                toastMessage = if (announce) "أُضيف: ${product.name} ($unitLabel)" else cur.toastMessage,
            )
        }
    }

    fun updateCartQty(key: String, delta: Double) {
        _state.update { cur ->
            val target = cur.cart.find { it.key == key } ?: return@update cur
            val next = target.quantity + delta
            if (next <= 0.0) {
                return@update cur.copy(cart = cur.cart.filterNot { it.key == key })
            }
            val otherUnits = cur.cart.filter { it.productId == target.productId && it.key != key }
                .sumOf { it.quantity * it.containedUnits }
            if (otherUnits + next * target.containedUnits > target.availableBaseStock + 1e-6) {
                return@update cur.copy(errorMessage = "تجاوزت الكمية المخزون المتوفر")
            }
            cur.copy(cart = cur.cart.map { if (it.key == key) it.copy(quantity = next) else it })
        }
    }

    fun updateCartItemPrice(key: String, newPrice: Double) {
        if (newPrice.isNaN() || newPrice < 0.0) return
        _state.update { cur ->
            if (!cur.canGiveDiscount && !cur.isProformaMode) {
                return@update cur.copy(errorMessage = "تعديل السعر يتطلب صلاحية منح الخصم")
            }
            val target = cur.cart.find { it.key == key } ?: return@update cur
            if (!cur.isProformaMode && target.minPriceLyd > 0.0 && newPrice < target.minPriceLyd - 0.005) {
                return@update cur.copy(
                    errorMessage = "الحد الأدنى لبيع ${target.name} هو ${formatLyd(target.minPriceLyd)}",
                )
            }
            cur.copy(
                cart = cur.cart.map { if (it.key == key) it.copy(unitPriceLyd = newPrice) else it },
            )
        }
    }

    fun setDiscountMode(mode: String) {
        _state.update { it.copy(discountMode = mode, discountInput = "") }
    }

    fun setDiscountInput(input: String) {
        val clean = buildString {
            var hasDot = false
            for (ch in input) {
                if (ch in '0'..'9') append(ch)
                else if ((ch == '.' || ch == ',') && !hasDot) {
                    append('.')
                    hasDot = true
                }
            }
        }
        _state.update { it.copy(discountInput = clean) }
    }

    fun applyDiscountPresetPct(pct: Int) {
        _state.update { cur ->
            val already = cur.discountMode == "pct" && cur.parsedDiscountValue == pct.toDouble()
            if (already) cur.copy(discountInput = "")
            else cur.copy(discountMode = "pct", discountInput = pct.toString())
        }
    }

    fun setProformaMode(proforma: Boolean) {
        _state.update { it.copy(isProformaMode = proforma) }
    }

    fun removeCartItem(key: String) {
        _state.update { cur -> cur.copy(cart = cur.cart.filterNot { it.key == key }) }
    }

    fun selectCustomer(id: Int) {
        _state.update { it.copy(selectedCustomerId = id) }
    }

    fun selectPaymentMethod(method: String) {
        _state.update {
            it.copy(
                paymentMethod = method,
                customPaidLyd = if (method == "CREDIT") it.customPaidLyd else "",
            )
        }
    }

    fun setCustomPaidLyd(text: String) {
        _state.update { it.copy(customPaidLyd = text) }
    }

    fun setCashReceived(text: String) {
        _state.update { it.copy(cashReceived = text) }
    }

    /** "الزبون دفع المبلغ بالضبط" */
    fun setCashExact() {
        _state.update { it.copy(cashReceived = String.format(Locale.US, "%.2f", it.cartNetTotalLyd)) }
    }

    fun submitSale() {
        val cur = _state.value
        if (cur.cart.isEmpty() || cur.isCheckingOut) return

        val subtotal = cur.cartSubtotalLyd
        val total = cur.cartNetTotalLyd
        val extraDiscount = cur.invoiceExtraDiscountLyd
        val saleType = if (cur.isProformaMode) "Proforma" else "Standard"

        if (!cur.isProformaMode) {
            val scaleFactor = if (subtotal > 0.0 && extraDiscount > 0.0) total / subtotal else 1.0
            for (item in cur.cart) {
                val effectiveUnit = item.unitPriceLyd * scaleFactor
                if (item.minPriceLyd > 0.0 && effectiveUnit < item.minPriceLyd - 0.01) {
                    _state.update {
                        it.copy(
                            errorMessage = "سعر \"${item.name}\" بعد الخصم (${formatLyd(effectiveUnit)}) أقل من الحد الأدنى (${formatLyd(item.minPriceLyd)})",
                        )
                    }
                    return
                }
            }
        }

        val change = if (!cur.isProformaMode && cur.paymentMethod == "CASH") cur.cashChangeLyd else null
        if (change != null && change < -0.005) {
            _state.update {
                it.copy(errorMessage = "المبلغ المستلم أقل من المطلوب بـ ${formatLyd(-change)}")
            }
            return
        }

        val custId = cur.selectedCustomerId ?: cur.customers.firstOrNull()?.id ?: 1
        val paid = when (cur.paymentMethod) {
            "CREDIT" -> cur.customPaidLyd.toDoubleOrNull()?.coerceIn(0.0, total) ?: 0.0
            else -> total
        }
        val apiMethod = if (cur.paymentMethod == "CREDIT") "CASH" else cur.paymentMethod

        viewModelScope.launch {
            _state.update { it.copy(isCheckingOut = true, errorMessage = null) }
            try {
                val created = api.createInvoice(
                    CreateInvoiceRequest(
                        customerId = custId,
                        paymentMethod = apiMethod,
                        paidLyd = paid,
                        type = saleType,
                        discountMode = cur.discountMode,
                        discountPct = if (cur.discountMode == "pct") cur.parsedDiscountValue.coerceIn(0.0, 100.0) else 0.0,
                        invoiceDiscountLyd = extraDiscount,
                        exchangeRate = cur.overview.usdExchangeRate,
                        items = cur.cart.map {
                            CreateInvoiceLineRequest(
                                productId = it.productId,
                                quantity = it.quantity,
                                unitPriceLyd = it.unitPriceLyd,
                                packagingId = it.packagingId,
                                containedUnits = it.containedUnits,
                            )
                        },
                    ),
                )
                val detail = runCatching { api.fetchInvoiceDetail(created.id) }.getOrElse {
                    InvoiceDetail(
                        id = created.id,
                        createdAt = created.createdAt,
                        customerName = created.customerName,
                        totalLyd = created.totalLyd,
                        paidLyd = created.paidLyd,
                        discountLyd = created.discountLyd,
                        paymentMethod = created.paymentMethod,
                        status = created.status,
                        type = created.type,
                        items = cur.cart.mapIndexed { idx, ci ->
                            InvoiceItemLine(
                                id = idx + 1,
                                productId = ci.productId,
                                productName = ci.name,
                                quantity = ci.quantity,
                                unitPriceLyd = ci.unitPriceLyd,
                                containedUnits = ci.containedUnits,
                                unit = ci.unitLabel,
                            )
                        },
                    )
                }
                _state.update {
                    it.copy(
                        isCheckingOut = false,
                        cart = emptyList(),
                        customPaidLyd = "",
                        cashReceived = "",
                        lastChangeLyd = change?.takeIf { c -> c > 0.005 },
                        discountInput = "",
                        discountMode = "lyd",
                        isProformaMode = false,
                        activeInvoiceModal = detail,
                        toastMessage = if (cur.isProformaMode) {
                            "تم إصدار عرض السعر #${created.id}"
                        } else {
                            "تم إصدار الفاتورة #${created.id} بنجاح"
                        },
                    )
                }
                refreshAll()
            } catch (e: UnauthorizedException) {
                handleRevoked(e.message ?: "")
            } catch (e: Exception) {
                _state.update {
                    it.copy(
                        isCheckingOut = false,
                        errorMessage = e.message ?: "تعذر إتمام الفاتورة",
                    )
                }
                // The shop may have refused it because the dollar or a price changed: bring the open sale up to date
                refreshLiveSnapshot(includeCatalog = itemsOnScreen)
            }
        }
    }

    fun openInvoiceModal(invoiceId: Int) {
        viewModelScope.launch {
            _state.update { it.copy(isPrintingAction = true) }
            try {
                val detail = api.fetchInvoiceDetail(invoiceId)
                _state.update { it.copy(isPrintingAction = false, activeInvoiceModal = detail) }
            } catch (e: Exception) {
                _state.update { it.copy(isPrintingAction = false, errorMessage = e.message ?: "تعذر تحميل تفاصيل الفاتورة") }
            }
        }
    }

    fun dismissInvoiceModal() {
        _state.update { it.copy(activeInvoiceModal = null, lastChangeLyd = null) }
    }

    fun printOnShopCounter(invoiceId: Int) {
        viewModelScope.launch {
            _state.update { it.copy(isPrintingAction = true, errorMessage = null) }
            try {
                api.queueCounterPrint(invoiceId)
                _state.update {
                    it.copy(
                        isPrintingAction = false,
                        toastMessage = "تم إرسال الفاتورة #$invoiceId إلى طابعة الكاشير بالمحل",
                    )
                }
            } catch (e: Exception) {
                _state.update { it.copy(isPrintingAction = false, errorMessage = e.message) }
            }
        }
    }

    fun printOverBluetooth(invoice: InvoiceDetail) {
        val addr = store.btPrinterAddress
        if (addr.isBlank()) {
            _state.update { it.copy(errorMessage = "اختر طابعة البلوتوث أولاً من تبويب الإعدادات") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(isPrintingAction = true, errorMessage = null) }
            val bmp = ReceiptBitmapRenderer.render(
                invoice = invoice,
                shopName = store.shopName,
                shopPhone = store.shopPhone,
                shopAddress = store.shopAddress,
                footerNote = store.footerNote,
                widthMm = store.btPaperWidthMm,
            )
            val res = btManager.printBitmap(addr, bmp)
            _state.update {
                if (res.isSuccess) {
                    it.copy(isPrintingAction = false, toastMessage = "تمت طباعة الفاتورة #${invoice.id} عبر البلوتوث")
                } else {
                    it.copy(isPrintingAction = false, errorMessage = res.exceptionOrNull()?.message ?: "فشل طباعة البلوتوث")
                }
            }
        }
    }

    fun testBluetoothPrint() {
        val sample = InvoiceDetail(
            id = 999,
            customerName = "اختبار طابعة البلوتوث",
            totalLyd = 25.0,
            paidLyd = 25.0,
            paymentMethod = "CASH",
            createdBy = store.deviceName,
            items = listOf(
                InvoiceItemLine(
                    id = 1,
                    productName = "صنف تجريبي (طباعة حرارية)",
                    quantity = 1.0,
                    unitPriceLyd = 25.0,
                ),
            ),
        )
        printOverBluetooth(sample)
    }

    fun shareOnWhatsApp(invoice: InvoiceDetail) {
        viewModelScope.launch {
            try {
                val bmp = ReceiptBitmapRenderer.render(
                    invoice = invoice,
                    shopName = store.shopName,
                    shopPhone = store.shopPhone,
                    shopAddress = store.shopAddress,
                    footerNote = store.footerNote,
                    widthMm = 80,
                )
                WhatsAppSharer.shareInvoice(
                    context = getApplication(),
                    invoice = invoice,
                    shopName = store.shopName,
                    bitmap = bmp,
                )
            } catch (e: Exception) {
                _state.update { it.copy(errorMessage = e.message ?: "تعذر مشاركة الفاتورة") }
            }
        }
    }

    fun refreshBtPrinters() {
        val list = btManager.listPairedPrinters()
        _state.update { it.copy(pairedPrinters = list) }
    }

    fun selectBtPrinter(printer: BtPrinterDevice) {
        store.btPrinterAddress = printer.address
        store.btPrinterName = printer.name
        _state.update {
            it.copy(
                savedPrinterAddress = printer.address,
                savedPrinterName = printer.name,
                toastMessage = "تم اختيار طابعة البلوتوث: ${printer.name}",
            )
        }
    }

    fun setBtPaperWidth(mm: Int) {
        store.btPaperWidthMm = mm
        _state.update { it.copy(paperWidthMm = mm) }
    }

    fun setThemeMode(mode: String) {
        store.themeMode = mode
        _state.update { it.copy(themeMode = mode) }
    }

    fun setAlertsEnabled(enabled: Boolean) {
        store.alertsEnabled = enabled
        _state.update { it.copy(alertsEnabled = enabled) }
    }

    fun openUsdRateDialog(show: Boolean) {
        _state.update { it.copy(showUsdRateDialog = show) }
    }

    fun updateUsdRate(newRate: Double) {
        if (newRate <= 0.0 || newRate.isNaN() || newRate.isInfinite()) {
            _state.update { it.copy(errorMessage = "يرجى إدخال سعر صرف صالح أكبر من صفر") }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(isUpdatingRate = true, errorMessage = null) }
            try {
                val res = api.updateUsdExchangeRate(newRate)
                val appliedRate = if (res.usd_exchange_rate > 0.0) res.usd_exchange_rate else newRate
                store.usdRate = appliedRate
                _state.update { cur ->
                    cur.copy(
                        isUpdatingRate = false,
                        showUsdRateDialog = false,
                        overview = cur.overview.copy(usdExchangeRate = appliedRate),
                        toastMessage = "تم تحديث سعر الدولار إلى ${String.format(Locale.US, "%.2f", appliedRate)} د.ل (${res.updatedCount} صنف)",
                    )
                }
                refreshLiveSnapshot(includeCatalog = itemsOnScreen)
            } catch (e: UnauthorizedException) {
                handleRevoked(e.message ?: "تم إلغاء الجلسة")
            } catch (e: Exception) {
                _state.update {
                    it.copy(
                        isUpdatingRate = false,
                        errorMessage = e.message ?: "تعذر تحديث سعر الدولار",
                    )
                }
            }
        }
    }

    fun setAppLockEnabled(enabled: Boolean) {
        store.appLockEnabled = enabled
        _state.update {
            it.copy(
                appLockEnabled = enabled,
                isUnlocked = if (!enabled) true else it.isUnlocked,
                toastMessage = if (enabled) "تم تفعيل قفل التطبيق بالبصمة / رمز القفل" else "تم إيقاف قفل التطبيق",
            )
        }
    }

    fun unlockApp() {
        _state.update { it.copy(isUnlocked = true) }
        if (store.isPaired) {
            refreshAll()
            if (!_state.value.sseConnected) {
                startLiveStream()
            }
        }
    }

    fun disconnectDevice() {
        handleRevoked("تم فصل الهاتف عن المحل. يمكنك تسجيل الدخول باسم المستخدم أو مسح رمز QR.")
    }

    override fun onCleared() {
        stopLiveStream()
        stopFastSyncLoop()
        super.onCleared()
    }
}

fun formatLyd(v: Double): String = "${String.format(Locale.US, "%.2f", v)} د.ل"
