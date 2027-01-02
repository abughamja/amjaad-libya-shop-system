package com.amjaad.pos

import com.amjaad.pos.data.*
import com.amjaad.pos.network.AmjaadApi
import com.amjaad.pos.network.UnauthorizedException
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The phone's own code against the PC's real server. Started by scripts/phone-e2e-test.mjs, which boots a
 * throwaway shop and gives its address here; skipped in an ordinary test run.
 */
class RealShopTest {
    private val shop = System.getenv("AMJAAD_E2E_URL").orEmpty()
    private val admin = System.getenv("AMJAAD_E2E_ADMIN").orEmpty()
    private val password = System.getenv("AMJAAD_E2E_PASSWORD").orEmpty()
    private val json = Json { ignoreUnknownKeys = true }
    private val http = OkHttpClient()

    @Before fun onlyWithAShop() = assumeTrue(shop.isNotBlank())

    /** What the owner does on the PC meanwhile. */
    private fun onThePc(method: String, path: String, body: String? = null): String =
        http.newCall(
            Request.Builder().url("$shop/api$path").header("Authorization", "Bearer $admin")
                .method(method, body?.toRequestBody("application/json".toMediaType())).build(),
        ).execute().use { r ->
            val text = r.body?.string().orEmpty()
            check(r.isSuccessful) { "$method $path -> ${r.code} $text" }
            text
        }

    private fun number(text: String, field: String) = Regex(""""$field":(\d+)""").find(text)!!.groupValues[1].toInt()

    private fun newUser(name: String, vararg permissions: String): Int = number(
        onThePc("POST", "/users", """{"username":"$name","password":"$password","role":"sales","permissions":[${permissions.joinToString { "\"$it\"" }}]}"""),
        "id",
    )

    private fun edit(id: Int, name: String, permissions: String, newPassword: String? = null) = onThePc(
        "PUT", "/users/$id",
        """{"username":"$name","role":"sales","permissions":[$permissions]${newPassword?.let { ""","password":"$it"""" } ?: ""}}""",
    )

    /** A new phone that scanned the QR code of the PC's settings. */
    private fun phone(): Pair<PreferencesStore, AmjaadApi> {
        val status = onThePc("GET", "/mobile/network-status")
        val qr = json.decodeFromString<ShopLinkQr>(json.parseToJsonElement(status).let { (it as kotlinx.serialization.json.JsonObject)["linkQr"]!! }.let { (it as kotlinx.serialization.json.JsonPrimitive).content })
        val store = PreferencesStore(memoryPrefs()).apply { linkTo(qr.shopName, qr.lanUrls, qr.remoteUrl) }
        return store to AmjaadApi(store)
    }

    @Test fun aSellersDayOnThePhone() = runBlocking {
        val id = newUser("e2e_seller", "sales", "customers")
        val (store, api) = phone()
        assertTrue("the phone found the PC", api.findShop())
        assertEquals("اسم المستخدم أو كلمة المرور غير صحيحة", assertThrows(UnauthorizedException::class.java) { runBlocking { api.signIn("e2e_seller", "not this", "Test phone") } }.message)
        api.signIn("e2e_seller", password, "Test phone")
        assertEquals(Access(false, setOf("sales", "customers")), store.access)

        // Sells at the price and dollar on the phone
        val overview = api.fetchOverview()
        assertEquals("e2e_seller", overview.username)
        assertTrue(overview.access.run { sell && collect && seeDebts && !seeToday && !countStock })
        val item = api.lookupCatalog("", limit = 10).products.first { it.stock > 3 }
        val customer = api.fetchCustomers().first { !it.isGeneral }
        val sale = api.createInvoice(
            CreateInvoiceRequest(
                customerId = customer.id, paymentMethod = "CASH", paidLyd = 0.0, exchangeRate = overview.usdExchangeRate,
                items = listOf(CreateInvoiceLineRequest(productId = item.id, quantity = 2.0, unitPriceLyd = item.sellPriceLyd)),
            ),
        )
        assertEquals("e2e_seller", api.fetchInvoiceDetail(sale.id).createdBy)
        assertEquals(customer.totalDebt + 2 * item.sellPriceLyd, api.fetchCustomers().first { it.id == customer.id }.totalDebt, 0.001)
        api.addCustomerPayment(customer.id, CustomerPaymentRequest(amountLyd = item.sellPriceLyd, paymentMethod = "CASH"))
        assertEquals("ليس لديك صلاحية لهذا التقرير", assertThrows(IllegalStateException::class.java) { runBlocking { api.fetchReport("today") } }.message)
        assertThrows(IllegalStateException::class.java) { runBlocking { api.updateUsdExchangeRate(9.0) } }

        // The owner allows more, then less, on the PC
        edit(id, "e2e_seller", """"sales","customers","dashboard","can_change_dollar_rate"""")
        assertTrue(api.fetchOverview().access.run { seeToday && changeRate && !seePeriods })
        assertEquals(1, api.fetchReport("today").invoiceCount)
        assertEquals(api.fetchCustomers().sumOf { it.totalDebt }, api.fetchReport("today").outstandingDebtLyd, 0.01)
        api.updateUsdExchangeRate(overview.usdExchangeRate)
        edit(id, "e2e_seller", """"customers"""")
        assertFalse(api.fetchOverview().access.sell)
        assertEquals("kept for the next start", Access(false, setOf("customers")), store.access)
    }

    @Test fun theStreamAndANewPassword() = runBlocking {
        val id = newUser("e2e_stream", "sales")
        val (store, api) = phone()
        api.signIn("e2e_stream", password, "Test phone")
        val events = CopyOnWriteArrayList<LiveShopEvent>()
        val opened = CountDownLatch(1)
        val closed = CountDownLatch(1)
        val rate = CountDownLatch(1)
        api.connectLiveStream(
            onEvent = { events.add(it); if (it.newUsdRate == 7.5) rate.countDown() },
            onStatusChanged = { if (it) opened.countDown() else closed.countDown() },
        )
        assertTrue(opened.await(5, TimeUnit.SECONDS))
        onThePc("POST", "/settings/exchange-rate", """{"rate":7.5}""")
        assertTrue("the new dollar reaches the phone at once", rate.await(5, TimeUnit.SECONDS))
        assertTrue("and nothing a seller may not read", events.all { it.quiet && it.description.isEmpty() && it.actor.isEmpty() })

        edit(id, "e2e_stream", """"sales"""", newPassword = "Changed#2027")
        assertTrue("the stream ends with the old password", closed.await(5, TimeUnit.SECONDS))
        assertEquals("تغيّرت كلمة المرور. سجّل الدخول من جديد.", assertThrows(UnauthorizedException::class.java) { runBlocking { api.fetchOverview() } }.message)
        store.signOut()
        api.signIn("e2e_stream", "Changed#2027", "Test phone")
        assertEquals(7.5, api.fetchOverview().usdExchangeRate, 0.0)
    }

    @Test fun twoPeopleShareOnePhone() = runBlocking {
        newUser("e2e_morning", "sales")
        newUser("e2e_evening", "inventory")
        val (store, api) = phone()
        api.signIn("e2e_morning", password, "Shared phone")
        val first = store.authToken
        val done = CountDownLatch(1)
        api.signOutOnServer(first) { done.countDown() }
        store.signOut()
        assertTrue(done.await(5, TimeUnit.SECONDS))
        assertTrue("no second scan", store.isLinked)
        api.signIn("e2e_evening", password, "Shared phone")
        assertTrue(api.fetchOverview().access.run { countStock && !sell })
        store.authToken = first
        assertThrows("the first person's sign-in is gone", UnauthorizedException::class.java) { runBlocking { api.fetchOverview() } }
        Unit
    }
}
