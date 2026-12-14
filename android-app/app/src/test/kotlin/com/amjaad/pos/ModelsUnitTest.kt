package com.amjaad.pos

import com.amjaad.pos.data.CatalogLookupResponse
import com.amjaad.pos.data.CreateInvoiceLineRequest
import com.amjaad.pos.data.CreateInvoiceRequest
import com.amjaad.pos.data.LiveShopEvent
import com.amjaad.pos.data.MobileOverviewResponse
import com.amjaad.pos.data.QrPairingPayload
import com.amjaad.pos.data.UpdateUsdRateResponse
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelsUnitTest {
    private val json = Json { ignoreUnknownKeys = true; coerceInputValues = true }

    @Test
    fun qrPayload_parsesLanAndRemoteUrls() {
        val raw = """
            {"v":1,"shopName":"أمجاد","lanUrls":["http://192.168.1.25:38492"],"remoteUrl":"https://shop.trycloudflare.com","code":"A1B2C3","secret":"sec99","role":"admin"}
        """.trimIndent()
        val parsed = json.decodeFromString<QrPairingPayload>(raw)
        assertEquals("A1B2C3", parsed.code)
        assertEquals(listOf("http://192.168.1.25:38492"), parsed.lanUrls)
        assertEquals("https://shop.trycloudflare.com", parsed.remoteUrl)
    }

    @Test
    fun overviewResponse_parsesShiftVaultsAndEvents() {
        val raw = """
            {
              "shopName":"متجر أمجاد",
              "usdExchangeRate":7.25,
              "isOwner":true,
              "today":{"invoiceCount":12,"totalSalesLyd":2400.5,"totalSalesUsd":331.1,"cashSalesLyd":1800.0},
              "vaults":[{"id":1,"name":"الخزينة الرئيسية","currency":"LYD","balance":15000.0}],
              "recentEvents":[{"id":9,"type":"invoice_created","severity":"success","title":"فاتورة #10","sourceDevice":"mobile","amountLyd":150.0}]
            }
        """.trimIndent()
        val ov = json.decodeFromString<MobileOverviewResponse>(raw)
        assertTrue(ov.isOwner)
        assertEquals(7.25, ov.usdExchangeRate, 0.001)
        assertEquals(1, ov.vaults.size)
        assertEquals("mobile", ov.recentEvents.first().sourceDevice)
    }

    @Test
    fun catalogLookup_parsesPackagingMatch() {
        val raw = """
            {
              "matchedPackaging":{"id":5,"productId":2,"packageName":"كرتونة 24","barcode":"2001234567890","containedUnits":24.0,"salePriceLyd":120.0},
              "products":[{"id":2,"name":"سلك لحام","stock":100.0,"sellPriceLyd":6.0,"packagings":[]}]
            }
        """.trimIndent()
        val res = json.decodeFromString<CatalogLookupResponse>(raw)
        assertEquals(24.0, res.matchedPackaging?.containedUnits ?: 0.0, 0.001)
        assertEquals("سلك لحام", res.products.first().name)
    }

    @Test
    fun liveRateEvent_andUpdateRateResponse_parseCorrectly() {
        val rawEvent = """
            {"id":44,"type":"exchange_rate_changed","severity":"warning","title":"تحديث سعر الدولار","newUsdRate":7.45,"sourceDevice":"pc"}
        """.trimIndent()
        val evt = json.decodeFromString<LiveShopEvent>(rawEvent)
        assertEquals("exchange_rate_changed", evt.type)
        assertEquals(7.45, evt.newUsdRate ?: 0.0, 0.001)

        val rawResp = """
            {"success":true,"usd_exchange_rate":7.45,"updatedCount":18,"message":"updated"}
        """.trimIndent()
        val resp = json.decodeFromString<UpdateUsdRateResponse>(rawResp)
        assertTrue(resp.success)
        assertEquals(7.45, resp.usd_exchange_rate, 0.001)
        assertEquals(18, resp.updatedCount)
    }

    @Test
    fun createInvoiceRequest_andMaxDiscountPct_serializeCorrectly() {
        val ov = json.decodeFromString<MobileOverviewResponse>(
            """{"shopName":"أمجاد","isOwner":false,"permissions":["sales","can_give_discount"],"maxDiscountPct":7.5}""",
        )
        assertEquals(7.5, ov.maxDiscountPct, 0.001)
        assertTrue(ov.permissions.contains("can_give_discount"))

        val req = CreateInvoiceRequest(
            customerId = 1,
            paymentMethod = "CASH",
            paidLyd = 90.0,
            type = "Standard",
            discountMode = "pct",
            discountPct = 10.0,
            invoiceDiscountLyd = 10.0,
            items = listOf(CreateInvoiceLineRequest(productId = 2, quantity = 1.0, unitPriceLyd = 100.0)),
        )
        val encoded = json.encodeToString(req)
        assertTrue(encoded.contains("\"discountMode\":\"pct\""))
        assertTrue(encoded.contains("\"discountPct\":10.0"))
        assertTrue(encoded.contains("\"invoiceDiscountLyd\":10.0"))
    }
}
