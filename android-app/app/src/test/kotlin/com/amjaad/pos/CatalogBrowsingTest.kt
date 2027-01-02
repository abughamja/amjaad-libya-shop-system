package com.amjaad.pos

import com.amjaad.pos.data.CartItem
import com.amjaad.pos.data.CatalogLookupResponse
import com.amjaad.pos.data.CatalogProduct
import com.amjaad.pos.data.ProductPackaging
import com.amjaad.pos.network.AmjaadApi
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.quantityInCart
import com.amjaad.pos.ui.withCatalog
import com.amjaad.pos.ui.withFreshCartPrices
import com.amjaad.pos.ui.withRefreshedCatalog
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

/** The item list of the sell screen: every item of the shop in pages, a category, or a search. */
class CatalogBrowsingTest {
    private fun answer(ids: IntRange, more: Boolean = false, categories: List<String> = emptyList()) =
        CatalogLookupResponse(products = ids.map { CatalogProduct(id = it, name = "صنف $it") }, hasMore = more, categories = categories)

    private fun MainUiState.ids() = catalogProducts.map { it.id }

    @Test fun nextItemsAreAddedBelowAndNoneTwice() {
        val first = MainUiState().withCatalog("", "", answer(1..40, more = true, categories = listOf("أ", "ب")))
        assertTrue(first.catalogHasMore)
        val both = first.withCatalog("", "", answer(38..60), append = true)
        assertEquals((1..60).toList(), both.ids())
        assertFalse(both.catalogHasMore)
        assertEquals("the category buttons stay", listOf("أ", "ب"), both.catalogCategories)
    }

    @Test fun anAnswerToAnOlderSearchOrCategoryIsDropped() {
        val typed = MainUiState(searchQuery = "سكر", catalogProducts = answer(1..2).products)
        assertEquals(listOf(1, 2), typed.withCatalog("سك", "", answer(7..9)).ids())
        assertEquals(listOf(1, 2), typed.withRefreshedCatalog("", "", 40, answer(7..9)).ids())
        val picked = MainUiState(catalogCategory = "مشروبات", catalogProducts = answer(1..2).products)
        assertEquals(listOf(1, 2), picked.withCatalog("", "", answer(7..9), append = true).ids())
    }

    @Test fun aRefreshNeverShortensAListThatGrewWhileItWaited() {
        val shown = MainUiState(catalogProducts = answer(1..80).products, catalogHasMore = false)
        val fresh = shown.withRefreshedCatalog("", "", 40, answer(1..40, more = true))
        assertEquals((1..80).toList(), fresh.ids())
        assertFalse(fresh.catalogHasMore)
        val all = shown.withRefreshedCatalog("", "", 80, answer(1..79))
        assertEquals("a deleted item leaves the list", (1..79).toList(), all.ids())
    }

    @Test fun anOpenSaleFollowsANewDollarButKeepsAgreedPrices() {
        fun line(key: String, product: Int, price: Double, list: Double = price, packaging: Int? = null, contained: Double = 1.0) = CartItem(
            key = key, productId = product, name = "", unitLabel = "", packagingId = packaging, containedUnits = contained,
            quantity = 2.0, unitPriceLyd = price, listPriceLyd = list, minPriceLyd = 0.0, availableBaseStock = 9.0,
        )
        val open = MainUiState(cart = listOf(line("piece", 1, 7.0), line("carton", 1, 80.0, packaging = 5, contained = 12.0), line("agreed", 2, 6.0, list = 7.0), line("gone", 3, 3.0)))
        val answer = listOf(
            CatalogProduct(id = 1, sellPriceLyd = 9.72, minSellPriceLyd = 8.0, stock = 50.0, packagings = listOf(ProductPackaging(id = 5, salePriceLyd = 111.0))),
            CatalogProduct(id = 2, sellPriceLyd = 9.72, stock = 4.0),
        )
        val now = open.withFreshCartPrices(answer)
        assertEquals(listOf(9.72, 111.0, 6.0, 3.0), now.cart.map { it.unitPriceLyd })
        assertEquals("the agreed price is compared with the new price", 9.72, now.cart[2].listPriceLyd, 1e-9)
        assertEquals("the lowest carton price is that of its pieces", 96.0, now.cart[1].minPriceLyd, 1e-9)
        assertEquals(50.0, now.cart[0].availableBaseStock, 1e-9)
        assertNotNull("the seller is told", now.toastMessage)
        assertNull("nothing to tell when nothing changed", now.copy(toastMessage = null).withFreshCartPrices(answer).toastMessage)
    }

    @Test fun aCartonCountsAsItsPiecesInTheInvoice() {
        fun line(key: String, product: Int, qty: Double, contained: Double) = CartItem(
            key = key, productId = product, name = "", unitLabel = "", packagingId = null, containedUnits = contained,
            quantity = qty, unitPriceLyd = 1.0, minPriceLyd = 0.0, availableBaseStock = 100.0,
        )
        val state = MainUiState(cart = listOf(line("a", 4, 2.0, 1.0), line("b", 4, 1.0, 12.0), line("c", 5, 3.0, 1.0)))
        assertEquals(14.0, state.quantityInCart(4), 0.0001)
        assertEquals(0.0, state.quantityInCart(9), 0.0001)
    }

    @Test fun theRequestCarriesThePageAndAnOlderShopStillAnswers() = runBlocking {
        val asked = mutableListOf<String>()
        LocalShop { http ->
            asked.add(http.requestURI.rawQuery)
            // Shop PCs before 1.1.8 know nothing of pages or categories
            http.reply("""{"matchedPackaging":null,"products":[{"id":3,"name":"سكر","stock":4,"sellPriceLyd":6.5}]}""")
        }.use { shop ->
            val res = AmjaadApi(shop.phone()).lookupCatalog(" سكر ", limit = 40, category = "مواد & أخرى", offset = 80)
            assertEquals("سكر", res.products.single().name)
            assertFalse(res.hasMore)
            assertTrue(res.categories.isEmpty())
        }
        val query = asked.single().split("&").associate { it.substringBefore("=") to java.net.URLDecoder.decode(it.substringAfter("="), "UTF-8") }
        assertEquals(mapOf("q" to "سكر", "category" to "مواد & أخرى", "limit" to "40", "offset" to "80"), query)
    }
}
