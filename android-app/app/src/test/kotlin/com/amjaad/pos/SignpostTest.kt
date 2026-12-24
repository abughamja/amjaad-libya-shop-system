package com.amjaad.pos

import com.amjaad.pos.network.Signpost
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * signpost_page.json is a page written by the real server and signpost_key.txt the key it gives a
 * phone when pairing (scripts/capture-phone-fixtures.mjs), so both sides must keep the same format.
 */
class SignpostTest {
    private fun resource(name: String) =
        javaClass.classLoader!!.getResource("api-fixtures/$name")!!.readText().trim()

    private val page = resource("signpost_page.json")
    private val key = resource("signpost_key.txt")

    @Test
    fun readsTheAddressTheShopComputerWrote() {
        assertEquals("https://fixture-shop-link.trycloudflare.com", Signpost.read(page, key)?.url)
    }

    @Test
    fun refusesAPageThatIsNotFromThisShop() {
        val otherKey = "A".repeat(43)
        assertNull(Signpost.read(page, otherKey))
        assertNull(Signpost.read(page, ""))
        val data = page.substringAfter("\"data\":\"").substringBefore("\"")
        val tampered = data.dropLast(8) + "AAAAAAAA"
        assertNull(Signpost.read(page.replace(data, tampered), key))
    }

    @Test
    fun ignoresAnOrdinaryWebsiteOrAnEmptyPage() {
        assertNull(Signpost.read("<!doctype html><html><body>404</body></html>", key))
        assertNull(Signpost.read("""{"app":"amjaad-link","v":1,"data":""}""", key))
        assertNull(Signpost.read("""{"app":"something-else","data":"x.y.z"}""", key))
        assertNull(Signpost.read("", key))
    }

    @Test
    fun cloudflareErrorPageIsADeadLinkButAShopErrorIsNot() {
        assertTrue(Signpost.isDeadLink(530, "<!DOCTYPE html><title>Cloudflare Tunnel error</title>"))
        assertTrue(Signpost.isDeadLink(502, "error code: 502"))
        assertTrue(Signpost.isDeadLink(530, ""))
        assertFalse(Signpost.isDeadLink(503, """{"error":"busy"}"""))
        assertFalse(Signpost.isDeadLink(500, "<html></html>"))
        assertFalse(Signpost.isDeadLink(200, "<html></html>"))
    }
}
