package com.amjaad.pos

import com.amjaad.pos.data.Access
import com.amjaad.pos.data.PreferencesStore
import com.amjaad.pos.data.isLocalAddress
import com.amjaad.pos.data.shopAddress
import com.amjaad.pos.network.AmjaadApi
import com.amjaad.pos.network.ConnectionMode
import com.amjaad.pos.network.UnauthorizedException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException

private const val OPEN_DOOR =
    """{"token":"t-1","username":"Salem","device":{"id":4,"deviceName":"Phone","role":"user","permissions":["sales","customers_view"]},"shop":{"name":"محل الأمل","usdExchangeRate":9.63}}"""

/** Signing in with the PC's accounts, and one phone used by several people. */
class SignInTest {
    @Test fun signsInWithTheAccountAndKeepsWhatItMayDo() {
        var asked = ""
        LocalShop { ex ->
            asked = ex.requestURI.path
            assertNull("a password goes without the last person's token", ex.requestHeaders.getFirst("Authorization"))
            ex.reply(OPEN_DOOR)
        }.use { shop ->
            val store = PreferencesStore(memoryPrefs()).apply { linkTo("محل الأمل", listOf(shop.url), "") }
            assertTrue(store.isLinked)
            assertFalse(store.isSignedIn)
            runBlocking { AmjaadApi(store).signIn(" salem ", "secret", "Phone") }
            assertEquals("/api/mobile/pair/redeem", asked)
            assertTrue(store.isSignedIn)
            assertEquals("the PC's own spelling", "Salem", store.savedUsername)
            assertEquals(Access(false, setOf("sales", "customers_view")), store.access)
        }
    }

    @Test fun aWrongPasswordKeepsThePhoneOutside() {
        LocalShop { it.reply("""{"error":"اسم المستخدم أو كلمة المرور غير صحيحة"}""", 401) }.use { shop ->
            val store = PreferencesStore(memoryPrefs()).apply { linkTo("", shop.url) }
            val e = assertThrows(UnauthorizedException::class.java) { runBlocking { AmjaadApi(store).signIn("salem", "wrong", "Phone") } }
            assertEquals("اسم المستخدم أو كلمة المرور غير صحيحة", e.message)
            assertFalse(store.isSignedIn)
            assertTrue("the shop is still known", store.isLinked)
        }
    }

    @Test fun thePcIsOff() {
        val store = PreferencesStore(memoryPrefs()).apply { linkTo("", "http://127.0.0.1:9") }
        val api = AmjaadApi(store)
        assertThrows(IOException::class.java) { runBlocking { api.signIn("salem", "secret", "Phone") } }
        assertEquals(ConnectionMode.DISCONNECTED, api.activeMode)
        assertFalse(store.isSignedIn)
    }

    @Test fun signingOutForgetsThePersonAndNotTheShop() {
        val store = PreferencesStore(memoryPrefs()).apply {
            linkTo("محل الأمل", listOf("http://192.168.1.50:38492"), "https://a.example.com/")
            signpostUrl = "https://pos.example.ly"
            authToken = "t"
            access = Access(true, setOf("x"))
            pendingWrite("sale")
            signOut()
        }
        assertFalse(store.isSignedIn)
        assertEquals(Access(), store.access)
        assertEquals(listOf("http://192.168.1.50:38492"), store.lanUrls)
        assertEquals("https://a.example.com", store.remoteUrl)
        assertEquals("https://pos.example.ly", store.signpostUrl)
        assertEquals("محل الأمل", store.shopName)
        store.forgetShop()
        assertFalse(store.isLinked)
        assertEquals("", store.signpostUrl)
    }

    @Test fun aPhoneWithTheOldAppStaysLinked() {
        // 2.3.1 signed in: addresses and a token
        val signedIn = memoryPrefs().apply { edit().putString("auth_token", "old").putString("lan_urls", """["http://192.168.1.7:38492"]""").putString("saved_server_url", "http://192.168.1.7:38492") }
        assertTrue(PreferencesStore(signedIn).isSignedIn)
        // 2.3.1 signed out: only the address that was shown in the box
        val signedOut = memoryPrefs().apply { edit().putString("saved_server_url", "https://shop.example.com").putString("shop_name", "محل الأمل") }
        PreferencesStore(signedOut).run {
            assertTrue(isLinked)
            assertFalse(isSignedIn)
            assertEquals("https://shop.example.com", remoteUrl)
            assertEquals("محل الأمل", shopName)
        }
    }

    @Test fun typedAddresses() {
        mapOf(
            "192.168.1.50" to "http://192.168.1.50:38492",
            " 192.168.1.50:4000/ " to "http://192.168.1.50:4000",
            "10.0.0.4" to "http://10.0.0.4:38492",
            "100.90.1.2" to "http://100.90.1.2:38492", // Tailscale
            "SHOP-PC" to "http://SHOP-PC:38492",
            "shop.example.com" to "https://shop.example.com",
            "https://x.trycloudflare.com/" to "https://x.trycloudflare.com",
        ).forEach { (typed, url) -> assertEquals(url, shopAddress(typed)) }
        assertTrue(isLocalAddress("http://192.168.1.50:38492"))
        assertTrue(isLocalAddress("http://172.20.1.1:38492"))
        assertFalse(isLocalAddress("https://172.67.1.1"))
        assertFalse(isLocalAddress("https://shop.example.com"))
    }

    @Test fun whoSeesWhat() {
        fun can(vararg p: String) = Access(permissions = p.toSet())
        val cashier = can("sales")
        assertTrue(cashier.sell && cashier.giveBack && cashier.seeInvoices && cashier.seeItems && cashier.printAtCounter)
        assertFalse(cashier.seeToday || cashier.seePeriods || cashier.seeDebts || cashier.collect || cashier.countStock || cashier.changeRate || cashier.discount)
        val day = can("dashboard")
        assertTrue(day.seeToday)
        assertFalse(day.seePeriods || day.seeDebts || day.sell)
        // "view" opens a page and never a button that writes
        val reader = can("customers_view", "inventory_view", "finance_view")
        assertTrue(reader.seeDebts && reader.seeItems && reader.seeToday && reader.seePeriods && reader.seeInvoices)
        assertFalse(reader.collect || reader.countStock || reader.sell || reader.giveBack)
        assertTrue(can("can_change_dollar_rate").changeRate && can("settings").changeRate && can("can_change_price").discount)
        val nobody = can()
        assertFalse(nobody.seeInvoices || nobody.seeItems || nobody.seeToday || nobody.seeDebts)
        val owner = Access(isOwner = true)
        assertTrue(owner.sell && owner.collect && owner.countStock && owner.changeRate && owner.discount && owner.seePeriods && owner.seeDebts)
    }
}
