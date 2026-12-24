package com.amjaad.pos.network

import com.amjaad.pos.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class UnauthorizedException(message: String) : Exception(message)

enum class ConnectionMode {
    DISCONNECTED,
    WIFI_LAN,
    REMOTE_TUNNEL,
}

@Serializable
private data class ErrorEnvelope(val error: String = "")

private const val SIGNPOST_MIN_WAIT_MS = 8_000L
private const val SIGNPOST_MAX_WAIT_MS = 60_000L

class AmjaadApi(private val store: PreferencesStore) {
    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
        encodeDefaults = true
    }
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private val probeClient = OkHttpClient.Builder()
        .connectTimeout(1200, TimeUnit.MILLISECONDS)
        .readTimeout(1200, TimeUnit.MILLISECONDS)
        .writeTimeout(1200, TimeUnit.MILLISECONDS)
        .build()

    private val apiClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    // The hosting and a fresh link over mobile data need longer than a probe on the shop's Wi-Fi
    private val signpostClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(6, TimeUnit.SECONDS)
        .callTimeout(10, TimeUnit.SECONDS)
        .build()

    private val sseClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS) // infinite stream
        .build()

    @Volatile
    var activeMode: ConnectionMode = ConnectionMode.DISCONNECTED
        private set

    @Volatile
    var activeBaseUrl: String = store.lastWorkingUrl
        private set

    private var nextSignpostLookupMs = 0L
    private var signpostWaitMs = SIGNPOST_MIN_WAIT_MS

    private suspend fun probeUrl(baseUrl: String, client: OkHttpClient = probeClient): Boolean = withContext(Dispatchers.IO) {
        val clean = baseUrl.trim().trimEnd('/')
        if (clean.isBlank()) return@withContext false
        runCatching {
            val req = Request.Builder().url("$clean/api/healthz").get().build()
            client.newCall(req).execute().use { resp -> resp.isSuccessful }
        }.getOrDefault(false)
    }

    /**
     * Asks the shop's hosting where the shop computer is now. Returns the address only when the
     * computer answers there. While it is off, the hosting is asked less and less often.
     */
    private suspend fun findThroughSignpost(): String? {
        val page = store.signpostUrl
        val now = System.currentTimeMillis()
        if (page.isBlank() || now < nextSignpostLookupMs) return null
        nextSignpostLookupMs = now + signpostWaitMs
        signpostWaitMs = (signpostWaitMs * 2).coerceAtMost(SIGNPOST_MAX_WAIT_MS)
        val note = withContext(Dispatchers.IO) {
            runCatching {
                signpostClient.newCall(Request.Builder().url(page).header("Cache-Control", "no-cache").get().build())
                    .execute().use { resp -> Signpost.read(resp.body?.string().orEmpty(), store.signpostKey) }
            }.getOrNull()
        } ?: return null
        store.remoteUrl = note.url
        return note.url.takeIf { probeUrl(it, signpostClient) }
    }

    suspend fun resolveBestBaseUrl(forceProbe: Boolean = false): String {
        val lanList = store.lanUrls
        val remote = store.remoteUrl.trim().trimEnd('/')

        if (!forceProbe && activeBaseUrl.isNotBlank()) {
            if (probeUrl(activeBaseUrl)) {
                activeMode = if (lanList.any { it.trimEnd('/') == activeBaseUrl.trimEnd('/') }) {
                    ConnectionMode.WIFI_LAN
                } else {
                    ConnectionMode.REMOTE_TUNNEL
                }
                return activeBaseUrl
            }
        }

        for (lan in lanList) {
            val clean = lan.trim().trimEnd('/')
            if (probeUrl(clean)) {
                activeBaseUrl = clean
                activeMode = ConnectionMode.WIFI_LAN
                store.lastWorkingUrl = clean
                return clean
            }
        }

        if (remote.isNotBlank() && probeUrl(remote)) {
            activeBaseUrl = remote
            activeMode = ConnectionMode.REMOTE_TUNNEL
            store.lastWorkingUrl = remote
            return remote
        }

        if (forceProbe) signpostWaitMs = SIGNPOST_MIN_WAIT_MS
        findThroughSignpost()?.let { address ->
            activeBaseUrl = address
            activeMode = ConnectionMode.REMOTE_TUNNEL
            store.lastWorkingUrl = address
            signpostWaitMs = SIGNPOST_MIN_WAIT_MS
            return address
        }

        val fallback = lanList.firstOrNull()?.trimEnd('/')
            ?: remote.ifBlank { store.lastWorkingUrl.trimEnd('/') }
        activeBaseUrl = fallback
        activeMode = ConnectionMode.DISCONNECTED
        if (fallback.isBlank()) {
            throw IOException("لا يوجد عنوان خادم متاح. تأكد من تشغيل البرنامج على كمبيوتر المحل.")
        }
        return fallback
    }

    private suspend fun executeJson(
        path: String,
        method: String = "GET",
        bodyJson: String? = null,
        requireToken: Boolean = true,
    ): String = withContext(Dispatchers.IO) {
        val primaryBase = resolveBestBaseUrl(forceProbe = false)
        val candidates = buildList {
            add(primaryBase)
            store.lanUrls.map { it.trim().trimEnd('/') }.filter { it.isNotBlank() && it != primaryBase }.forEach { add(it) }
            val rem = store.remoteUrl.trim().trimEnd('/')
            if (rem.isNotBlank() && rem != primaryBase) add(rem)
        }.distinct()

        var lastIoError: Exception? = null

        for (base in candidates) {
            val reqBuilder = Request.Builder().url("$base/api$path")
            if (requireToken && store.authToken.isNotBlank()) {
                reqBuilder.header("Authorization", "Bearer ${store.authToken}")
            }
            when (method) {
                "POST" -> reqBuilder.post((bodyJson ?: "{}").toRequestBody(jsonMedia))
                "PUT" -> reqBuilder.put((bodyJson ?: "{}").toRequestBody(jsonMedia))
                else -> reqBuilder.get()
            }

            try {
                apiClient.newCall(reqBuilder.build()).execute().use { resp ->
                    val respText = resp.body?.string().orEmpty()
                    if (Signpost.isDeadLink(resp.code, respText)) {
                        throw IOException("كمبيوتر المحل غير متصل بالإنترنت الآن. تجري إعادة المحاولة تلقائياً.")
                    }
                    if (resp.code == 401) {
                        val msg = extractErrorMessage(respText, "تم إلغاء صلاحية هذا الهاتف أو انتهت الجلسة")
                        throw UnauthorizedException(msg)
                    }
                    if (!resp.isSuccessful) {
                        val msg = extractErrorMessage(respText, "خطأ من الخادم (${resp.code})")
                        throw IllegalStateException(msg)
                    }
                    activeBaseUrl = base
                    activeMode = if (store.lanUrls.any { it.trimEnd('/') == base }) {
                        ConnectionMode.WIFI_LAN
                    } else {
                        ConnectionMode.REMOTE_TUNNEL
                    }
                    store.lastWorkingUrl = base
                    return@withContext respText
                }
            } catch (e: UnauthorizedException) {
                throw e
            } catch (e: IllegalStateException) {
                throw e
            } catch (e: Exception) {
                lastIoError = e
            }
        }

        activeMode = ConnectionMode.DISCONNECTED
        throw IOException(lastIoError?.message ?: "تعذر الاتصال بكمبيوتر المحل (تحقق من Wi-Fi أو الاتصال الخارجي)")
    }

    private fun extractErrorMessage(raw: String, fallback: String): String {
        return runCatching {
            val obj = json.decodeFromString<JsonObject>(raw)
            obj["error"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() } ?: fallback
        }.getOrElse { fallback }
    }

    suspend fun redeemQrPairing(payload: QrPairingPayload, deviceName: String): PairRedeemResponse {
        store.lanUrls = payload.lanUrls
        store.remoteUrl = payload.remoteUrl
        store.lastWorkingUrl = payload.lanUrls.firstOrNull() ?: payload.remoteUrl

        @Serializable
        data class RedeemBody(val code: String, val secret: String, val deviceName: String)

        val raw = executeJson(
            path = "/mobile/pair/redeem",
            method = "POST",
            bodyJson = json.encodeToString(RedeemBody(payload.code, payload.secret, deviceName)),
            requireToken = false,
        )
        val res = json.decodeFromString<PairRedeemResponse>(raw)
        savePairingResult(res)
        return res
    }

    suspend fun redeemManualCredentials(
        serverUrl: String,
        codeOrEmpty: String,
        secretOrEmpty: String,
        username: String,
        password: String,
        deviceName: String,
    ): PairRedeemResponse {
        val cleanUrl = serverUrl.trim().trimEnd('/')
        if (cleanUrl.contains("trycloudflare.com") || cleanUrl.startsWith("https://")) {
            store.remoteUrl = cleanUrl
        } else {
            store.lanUrls = listOf(cleanUrl)
        }
        store.lastWorkingUrl = cleanUrl
        store.savedServerUrl = cleanUrl
        if (username.isNotBlank()) store.savedUsername = username.trim()

        @Serializable
        data class ManualRedeemBody(
            val code: String = "",
            val secret: String = "",
            val username: String = "",
            val password: String = "",
            val deviceName: String,
        )

        val raw = executeJson(
            path = "/mobile/pair/redeem",
            method = "POST",
            bodyJson = json.encodeToString(
                ManualRedeemBody(
                    code = codeOrEmpty.trim(),
                    secret = secretOrEmpty.trim(),
                    username = username.trim(),
                    password = password,
                    deviceName = deviceName,
                ),
            ),
            requireToken = false,
        )
        val res = json.decodeFromString<PairRedeemResponse>(raw)
        savePairingResult(res)
        return res
    }

    private fun savePairingResult(res: PairRedeemResponse) {
        store.authToken = res.token
        store.role = res.device.role
        store.deviceName = res.device.deviceName
        store.shopName = res.shop.name
        store.shopPhone = res.shop.phone
        store.shopAddress = res.shop.address
        store.footerNote = res.shop.footerNote
        store.usdRate = res.shop.usdExchangeRate
        store.signpostUrl = res.shop.signpostUrl
        store.signpostKey = res.shop.signpostKey
        if (res.shop.lanUrls.isNotEmpty()) store.lanUrls = res.shop.lanUrls
        if (res.shop.remoteUrl.isNotBlank()) {
            store.remoteUrl = res.shop.remoteUrl
            store.savedServerUrl = res.shop.remoteUrl
        } else if (res.shop.lanUrls.isNotEmpty()) {
            store.savedServerUrl = res.shop.lanUrls.first()
        }
    }

    suspend fun updateUsdExchangeRate(newRate: Double): UpdateUsdRateResponse {
        val raw = executeJson(
            path = "/settings/exchange-rate",
            method = "POST",
            bodyJson = json.encodeToString(UpdateUsdRateRequest(usd_exchange_rate = newRate, syncProducts = true)),
        )
        val parsed = json.decodeFromString<UpdateUsdRateResponse>(raw)
        if (parsed.usd_exchange_rate > 0.0) {
            store.usdRate = parsed.usd_exchange_rate
        }
        return parsed
    }

    suspend fun fetchOverview(): MobileOverviewResponse {
        val raw = executeJson("/mobile/overview")
        val ov = json.decodeFromString<MobileOverviewResponse>(raw)
        store.shopName = ov.shopName
        store.shopPhone = ov.shopPhone
        store.shopAddress = ov.shopAddress
        store.footerNote = ov.footerNote
        store.usdRate = ov.usdExchangeRate
        return ov
    }

    suspend fun lookupCatalog(query: String): CatalogLookupResponse {
        val encoded = withContext(Dispatchers.IO) { URLEncoder.encode(query.trim(), "UTF-8") }
        val raw = executeJson("/mobile/catalog-lookup?q=$encoded")
        return json.decodeFromString(raw)
    }

    suspend fun fetchCustomers(): List<CustomerItem> {
        val raw = executeJson("/customers")
        return json.decodeFromString(raw)
    }

    suspend fun createInvoice(req: CreateInvoiceRequest): CreateInvoiceResponse {
        val raw = executeJson(
            path = "/invoices",
            method = "POST",
            bodyJson = json.encodeToString(req),
        )
        return json.decodeFromString(raw)
    }

    suspend fun fetchInvoices(): List<InvoiceSummary> {
        val raw = executeJson("/invoices")
        return json.decodeFromString<List<InvoiceSummary>>(raw).reversed()
    }

    suspend fun fetchInvoiceDetail(id: Int): InvoiceDetail {
        val raw = executeJson("/invoices/$id")
        return json.decodeFromString(raw)
    }

    suspend fun queueCounterPrint(invoiceId: Int): PrintJobResponse {
        val raw = executeJson("/mobile/print-invoice/$invoiceId", method = "POST")
        return json.decodeFromString(raw)
    }

    // --- Returns ---------------------------------------------------------------

    suspend fun returnInvoiceItems(invoiceId: Int, lines: List<ReturnLineRequest>): ReturnItemsResponse {
        val raw = executeJson(
            path = "/invoices/$invoiceId/returns",
            method = "POST",
            bodyJson = json.encodeToString(ReturnItemsRequest(lines)),
        )
        return json.decodeFromString(raw)
    }

    // --- Customer payments -----------------------------------------------------

    suspend fun addCustomerPayment(customerId: Int, req: CustomerPaymentRequest): CustomerPaymentResponse {
        val raw = executeJson(
            path = "/customers/$customerId/payments",
            method = "POST",
            bodyJson = json.encodeToString(req),
        )
        return json.decodeFromString(raw)
    }

    // --- Stock count (جرد) -----------------------------------------------------

    suspend fun fetchWarehouses(): List<WarehouseItem> = json.decodeFromString(executeJson("/warehouses"))

    suspend fun fetchStocktakeSessions(): List<StocktakeSession> = json.decodeFromString(executeJson("/stocktaking"))

    suspend fun createStocktake(req: CreateStocktakeRequest): StocktakeSession {
        val raw = executeJson("/stocktaking", method = "POST", bodyJson = json.encodeToString(req))
        return json.decodeFromString(raw)
    }

    suspend fun fetchStocktake(id: Int): StocktakeSessionDetail = json.decodeFromString(executeJson("/stocktaking/$id"))

    suspend fun setStocktakeCount(sessionId: Int, itemId: Int, counted: Double): StocktakeItemUpdateResponse {
        val raw = executeJson(
            path = "/stocktaking/$sessionId/items/$itemId",
            method = "PUT",
            bodyJson = json.encodeToString(UpdateStocktakeItemRequest(counted)),
        )
        return json.decodeFromString(raw)
    }

    suspend fun applyStocktake(sessionId: Int): StocktakeApplyResponse {
        val raw = executeJson("/stocktaking/$sessionId/apply", method = "POST")
        return json.decodeFromString(raw)
    }

    // --- Reports -----------------------------------------------------------------

    suspend fun fetchReport(period: String): MobileReport =
        json.decodeFromString(executeJson("/mobile/report?period=$period"))

    fun connectLiveStream(
        onEvent: (LiveShopEvent) -> Unit,
        onStatusChanged: (Boolean) -> Unit,
    ): EventSource? {
        val base = activeBaseUrl.ifBlank {
            store.lanUrls.firstOrNull()?.trimEnd('/') ?: store.remoteUrl.trimEnd('/')
        }
        if (base.isBlank() || store.authToken.isBlank()) {
            onStatusChanged(false)
            return null
        }
        val req = Request.Builder()
            .url("$base/api/mobile/stream")
            .header("Authorization", "Bearer ${store.authToken}")
            .header("Accept", "text/event-stream")
            .build()

        return EventSources.createFactory(sseClient).newEventSource(
            req,
            object : EventSourceListener() {
                override fun onOpen(eventSource: EventSource, response: Response) {
                    onStatusChanged(true)
                }

                override fun onEvent(
                    eventSource: EventSource,
                    id: String?,
                    type: String?,
                    data: String,
                ) {
                    if (type == "shop_event" || type == null) {
                        runCatching { json.decodeFromString<LiveShopEvent>(data) }
                            .onSuccess(onEvent)
                    }
                }

                override fun onClosed(eventSource: EventSource) {
                    onStatusChanged(false)
                }

                override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
                    onStatusChanged(false)
                }
            },
        )
    }
}
