package com.amjaad.pos.ui.tasks

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.amjaad.pos.data.InvoiceDetail
import com.amjaad.pos.data.InvoiceSummary
import com.amjaad.pos.data.ReturnLineRequest
import com.amjaad.pos.network.AmjaadServices
import com.amjaad.pos.network.callServer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlin.math.round

data class ReturnResult(
    val invoiceId: Int,
    val customerName: String,
    val valueLyd: Double,
    /** Cash to hand back; the rest of the value came off what the customer owed. */
    val refundLyd: Double,
)

data class ReturnsUiState(
    val isLoading: Boolean = false,
    val invoices: List<InvoiceSummary> = emptyList(),
    val search: String = "",
    val invoice: InvoiceDetail? = null,
    /** invoice item id -> quantity being returned now (in the unit it was sold in) */
    val returnQty: Map<Int, Double> = emptyMap(),
    val isSubmitting: Boolean = false,
    val result: ReturnResult? = null,
    val error: String? = null,
) {
    val shownInvoices: List<InvoiceSummary>
        get() {
            val q = search.trim().removePrefix("#")
            val sales = invoices.filter { it.type != "Proforma" }
            val hits = if (q.isEmpty()) sales else sales.filter {
                it.id.toString().contains(q) || (it.customerName ?: "").contains(q, ignoreCase = true)
            }
            return hits.take(40)
        }

    /** Value at the prices frozen on the invoice; the server makes the final calculation. */
    val returnValueLyd: Double
        get() {
            val inv = invoice ?: return 0.0
            return round(inv.items.sumOf { (returnQty[it.id] ?: 0.0) * it.unitPriceLyd } * 100.0) / 100.0
        }

    val selectedLineCount: Int
        get() = returnQty.values.count { it > 0.0 }
}

class ReturnsViewModel(app: Application) : AndroidViewModel(app) {
    private val api = AmjaadServices.api(app)
    private val _state = MutableStateFlow(ReturnsUiState())
    val state: StateFlow<ReturnsUiState> = _state.asStateFlow()

    private fun showError(msg: String) {
        _state.update { it.copy(error = msg, isLoading = false, isSubmitting = false) }
    }

    fun clearError() = _state.update { it.copy(error = null) }

    fun load() {
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, error = null) }
            val list = callServer(::showError) { api.fetchInvoices() }
            _state.update { it.copy(isLoading = false, invoices = list ?: it.invoices) }
        }
    }

    fun setSearch(q: String) = _state.update { it.copy(search = q) }

    fun openInvoice(id: Int) {
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, error = null) }
            val detail = callServer(::showError) { api.fetchInvoiceDetail(id) } ?: return@launch
            _state.update {
                if (detail.type == "Proforma") {
                    it.copy(isLoading = false, error = "هذا عرض سعر وليس فاتورة بيع، لا يُرجع منه شيء")
                } else {
                    it.copy(isLoading = false, invoice = detail, returnQty = emptyMap(), result = null)
                }
            }
        }
    }

    fun changeQty(itemId: Int, delta: Double) {
        val line = _state.value.invoice?.items?.find { it.id == itemId } ?: return
        val now = _state.value.returnQty[itemId] ?: 0.0
        setQty(itemId, (now + delta).coerceAtMost(line.returnableQuantity))
    }

    fun setQty(itemId: Int, qty: Double) {
        _state.update { cur ->
            val line = cur.invoice?.items?.find { it.id == itemId } ?: return@update cur
            val clean = qty.coerceIn(0.0, line.returnableQuantity)
            cur.copy(returnQty = if (clean > 0.0) cur.returnQty + (itemId to clean) else cur.returnQty - itemId)
        }
    }

    fun returnEverything() {
        _state.update { cur ->
            val inv = cur.invoice ?: return@update cur
            cur.copy(returnQty = inv.items.filter { it.returnableQuantity > 0.0 }.associate { it.id to it.returnableQuantity })
        }
    }

    fun backToList() = _state.update { it.copy(invoice = null, returnQty = emptyMap()) }

    fun submit(onChanged: () -> Unit) {
        val cur = _state.value
        val inv = cur.invoice ?: return
        if (cur.isSubmitting) return
        val lines = inv.items.mapNotNull { line ->
            cur.returnQty[line.id]?.takeIf { it > 0.0 }?.let { ReturnLineRequest(itemId = line.id, returnQty = it) }
        }
        if (lines.isEmpty()) return
        viewModelScope.launch {
            _state.update { it.copy(isSubmitting = true, error = null) }
            val res = callServer(::showError) { api.returnInvoiceItems(inv.id, lines) } ?: return@launch
            _state.update {
                it.copy(
                    isSubmitting = false,
                    result = ReturnResult(
                        invoiceId = inv.id,
                        customerName = inv.customerName,
                        valueLyd = res.returnedValueLyd,
                        refundLyd = res.refundedLyd,
                    ),
                )
            }
            onChanged()
        }
    }

    fun startOver() {
        _state.update { ReturnsUiState(invoices = it.invoices) }
        load()
    }
}
