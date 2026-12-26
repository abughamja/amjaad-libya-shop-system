package com.amjaad.pos.ui

import com.amjaad.pos.data.InvoiceSummary
import com.amjaad.pos.network.AmjaadApi
import com.amjaad.pos.network.callServer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

data class InvoicePage(
    val rows: List<InvoiceSummary> = emptyList(),
    val query: String = "",
    val loading: Boolean = false,
    val hasMore: Boolean = false,
    val error: String? = null,
)

/** Shared by reprints and returns. Only the visible screen requests a page.
 * Serialise even a cancelled search until its blocking HTTP call has finished. */
class InvoicePager(
    private val api: AmjaadApi,
    private val scope: CoroutineScope,
    private val salesOnly: Boolean = false,
) {
    private val state = MutableStateFlow(InvoicePage())
    val page = state.asStateFlow()
    private val mutex = Mutex()
    private var job: Job? = null

    fun clear() {
        job?.cancel()
        state.value = InvoicePage()
    }

    fun dismissError() = state.update { it.copy(error = null) }

    fun search(query: String) {
        job?.cancel()
        state.value = InvoicePage(query = query, loading = true)
        request(debounce = true)
    }

    fun refresh() {
        if (job?.isActive != true) request()
    }

    fun more() {
        if (state.value.hasMore && job?.isActive != true) request(append = true)
    }

    private fun request(append: Boolean = false, debounce: Boolean = false) {
        val previous = state.value
        state.value = previous.copy(loading = true, error = null)
        job = scope.launch {
            if (debounce) delay(300)
            val offset = if (append) previous.rows.size else 0
            val query = previous.query.map { it.digitToIntOrNull()?.digitToChar() ?: it }.joinToString("")
            var error: String? = null
            val result = mutex.withLock {
                callServer({ error = it }) { api.fetchInvoices(offset, query, salesOnly) }
            }
            ensureActive()
            state.value = if (result == null) previous.copy(loading = false, error = error)
            else InvoicePage(
                rows = if (append) (previous.rows + result).distinctBy { it.id } else result,
                query = previous.query,
                hasMore = result.size == 60,
            )
        }
    }
}
