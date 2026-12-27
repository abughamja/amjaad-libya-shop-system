package com.amjaad.pos.ui

import com.amjaad.pos.data.CatalogLookupResponse

/** Items loaded at a time; more follow while scrolling. */
const val CATALOG_PAGE = 40

/** The most items the shop sends in one answer. */
const val CATALOG_MOST = 500

/**
 * Shows the items the shop sent for [query] and [category]. An answer that arrives after the user
 * typed or picked something else is dropped, so an old list never replaces the new one.
 */
fun MainUiState.withCatalog(
    query: String,
    category: String,
    answer: CatalogLookupResponse,
    append: Boolean = false,
): MainUiState {
    if (query != searchQuery || category != catalogCategory) return this
    return copy(
        catalogProducts = if (append) (catalogProducts + answer.products).distinctBy { it.id } else answer.products,
        catalogCategories = answer.categories.ifEmpty { catalogCategories },
        catalogHasMore = answer.hasMore,
    )
}

/**
 * Fresh prices and stock for the first [asked] items already shown. Items loaded by scrolling while
 * the shop was answering stay, so the list never gets shorter under the user's finger.
 */
fun MainUiState.withRefreshedCatalog(query: String, category: String, asked: Int, answer: CatalogLookupResponse): MainUiState {
    val scrolledTo = catalogProducts.drop(asked)
    if (scrolledTo.isEmpty()) return withCatalog(query, category, answer)
    if (query != searchQuery || category != catalogCategory) return this
    return copy(catalogProducts = (answer.products + scrolledTo).distinctBy { it.id })
}

/** How many of an item are in the invoice, in its base unit (a carton counts as its pieces). */
fun MainUiState.quantityInCart(productId: Int): Double =
    cart.filter { it.productId == productId }.sumOf { it.quantity * it.containedUnits }
