package com.amjaad.pos

import com.amjaad.pos.data.*
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Decodes real server responses (recorded by scripts/capture-phone-fixtures.mjs) with the same
 * JSON settings as AmjaadApi, so a renamed or retyped field fails here instead of on a phone.
 *
 * The recorded story: a credit sale of 3 x 20 LYD, the customer returns 1, pays 50, and a
 * stock count finds 45 where the system had 48.
 */
class ApiContractTest {
    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
        encodeDefaults = true
    }

    private inline fun <reified T> fixture(name: String): T {
        val text = javaClass.classLoader!!.getResource("api-fixtures/$name.json")!!.readText()
        return json.decodeFromString(text)
    }

    @Test
    fun signIn_saysWhoItIsAndWhatTheyMayDo() {
        val res = fixture<PairRedeemResponse>("sign_in")
        assertEquals("fixture-token", res.token)
        assertEquals("salem", res.username)
        assertEquals("user", res.device.role)
        assertEquals(listOf("sales", "inventory", "customers", "dashboard"), res.device.permissions)
    }

    @Test
    fun overview_followsThePermissions() {
        val salem = fixture<MobileOverviewResponse>("overview_salesman")
        assertEquals("salem", salem.username)
        assertTrue(salem.access.run { sell && collect && countStock && seeToday && seeDebts && !seePeriods && !changeRate && !isOwner })
        assertTrue(salem.vaults.isEmpty())
        val owner = fixture<MobileOverviewResponse>("overview_owner")
        assertTrue(owner.access.isOwner)
        assertTrue(owner.vaults.isNotEmpty())
    }

    @Test
    fun qrCode_holdsTheAddressOnly() {
        val text = javaClass.classLoader!!.getResource("api-fixtures/link_qr.txt")!!.readText().trim()
        val qr = json.decodeFromString<ShopLinkQr>(text)
        assertTrue(qr.remoteUrl.startsWith("https://"))
        assertTrue(qr.shopName.isNotBlank())
    }

    @Test
    fun invoiceDetail_linesKnowHowMuchCanStillBeReturned() {
        val invoice = fixture<InvoiceDetail>("invoice_detail")
        assertEquals(60.0, invoice.totalLyd, 0.001)
        val line = invoice.items.single()
        assertEquals(3.0, line.quantity, 0.001)
        assertEquals(0.0, line.returnedQuantity, 0.001)
        assertEquals(3.0, line.returnableQuantity, 0.001)
        assertEquals("قطعة", line.displayUnit)
    }

    @Test
    fun catalog_listsTheShopsItemsWithCartonsAndCategories() {
        val res = fixture<CatalogLookupResponse>("catalog")
        val item = res.products.single()
        assertEquals("سكر 1 كيلو", item.name)
        assertEquals(20.0, item.sellPriceLyd, 0.001)
        assertEquals(12.0, item.packagings.single().containedUnits, 0.001)
        assertEquals(220.0, item.packagings.single().salePriceLyd, 0.001)
        assertEquals(listOf("مواد غذائية"), res.categories)
        assertFalse(res.hasMore)
    }

    @Test
    fun returnResponse_unpaidInvoiceRefundsNoCash() {
        val res = fixture<ReturnItemsResponse>("return")
        assertTrue(res.success)
        assertEquals(20.0, res.returnedValueLyd, 0.001)
        assertEquals(0.0, res.refundedLyd, 0.001)
    }

    @Test
    fun customers_haveDebtAndWalkInFlag() {
        val customers = fixture<List<CustomerItem>>("customers")
        assertTrue(customers.single { it.isGeneral }.totalDebt < 0.005)
        assertEquals(40.0, customers.single { !it.isGeneral }.totalDebt, 0.001)
    }

    @Test
    fun paymentResponse_overpaymentBecomesCredit() {
        val res = fixture<CustomerPaymentResponse>("payment")
        assertEquals(50.0, res.amountLyd, 0.001)
        assertEquals(0.0, res.balanceAfterLyd, 0.001)
        assertEquals(10.0, res.creditAfterLyd, 0.001)
    }

    @Test
    fun warehouses_decode() {
        val shop = fixture<List<WarehouseItem>>("warehouses").single()
        assertTrue(shop.isActive)
        assertTrue(shop.isDefault)
    }

    @Test
    fun stocktake_sessionAndItems() {
        val created = fixture<StocktakeSession>("stocktake_created")
        assertTrue(created.isOpen)
        assertTrue(fixture<List<StocktakeSession>>("stocktake_list").any { it.id == created.id })

        val detail = fixture<StocktakeSessionDetail>("stocktake_detail")
        val item = detail.items.single()
        assertEquals(48.0, item.systemStock, 0.001)
        assertNull(item.countedStock)
        assertFalse(item.counted)
        assertNotNull(item.barcode)
    }

    @Test
    fun stocktake_savedCountShowsShortage() {
        val res = fixture<StocktakeItemUpdateResponse>("stocktake_item_update")
        assertTrue(res.item.counted)
        assertEquals(45.0, res.item.countedStock!!, 0.001)
        assertEquals(-3.0, res.item.difference, 0.001)
        assertEquals(1, res.session.shortageItemsCount)
        assertEquals(1, res.session.changedItemsCount)
        assertTrue(fixture<StocktakeApplyResponse>("stocktake_apply").success)
    }

    @Test
    fun report_ownerSeesProfit_salesmanDoesNot() {
        val owner = fixture<MobileReport>("report_owner")
        assertTrue(owner.isOwner)
        assertEquals(1, owner.invoiceCount)
        assertEquals(40.0, owner.netSalesLyd, 0.001)
        assertEquals(20.0, owner.returnsLyd, 0.001)
        assertEquals(20.0, owner.grossProfitLyd!!, 0.001)
        assertEquals("سكر 1 كيلو", owner.topProducts.single().name)

        val salesman = fixture<MobileReport>("report_salesman")
        assertFalse(salesman.isOwner)
        assertNull("profit needs the permission to see costs", salesman.grossProfitLyd)
        assertNull(salesman.netAfterExpensesLyd)
    }

    @Test
    fun invoiceList_decodes() {
        val inv = fixture<List<InvoiceSummary>>("invoices").first()
        assertEquals("Standard", inv.type)
        assertEquals(60.0, inv.totalLyd, 0.001)
    }
}
