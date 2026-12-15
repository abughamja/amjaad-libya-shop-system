package com.amjaad.pos.ui.tasks

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.amjaad.pos.data.CustomerItem
import com.amjaad.pos.data.CustomerPaymentRequest
import com.amjaad.pos.network.AmjaadServices
import com.amjaad.pos.network.callServer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.Locale

data class PaymentResult(
    val customerName: String,
    val amountLyd: Double,
    val method: String,
    /** Still owed after this payment. */
    val balanceAfterLyd: Double,
    /** Paid beyond what was owed; later invoices use it up. */
    val creditAfterLyd: Double,
)

data class PaymentUiState(
    val isLoading: Boolean = false,
    val customers: List<CustomerItem> = emptyList(),
    val search: String = "",
    val customer: CustomerItem? = null,
    val amountText: String = "",
    /** CASH, BANK_CARD or BANK_TRANSFER, the same codes the PC uses for debt payments */
    val method: String = "CASH",
    val isSubmitting: Boolean = false,
    val result: PaymentResult? = null,
    val error: String? = null,
) {
    /** Named customers only (the walk-in customer never owes), people who owe first. */
    val shownCustomers: List<CustomerItem>
        get() {
            val q = search.trim()
            val named = customers
                .filter { !it.isGeneral }
                .sortedWith(
                    compareByDescending<CustomerItem> { it.totalDebt > 0.005 }
                        .thenByDescending { it.totalDebt }
                        .thenBy { it.name },
                )
            return if (q.isEmpty()) named else named.filter {
                it.name.contains(q, ignoreCase = true) || (it.phone ?: "").contains(q)
            }
        }

    val amountLyd: Double?
        get() = amountText.toDoubleOrNull()?.takeIf { it > 0.0 }
}

class PaymentViewModel(app: Application) : AndroidViewModel(app) {
    private val api = AmjaadServices.api(app)
    private val _state = MutableStateFlow(PaymentUiState())
    val state: StateFlow<PaymentUiState> = _state.asStateFlow()

    private fun showError(msg: String) {
        _state.update { it.copy(error = msg, isLoading = false, isSubmitting = false) }
    }

    fun clearError() = _state.update { it.copy(error = null) }

    fun load() {
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, error = null) }
            val list = callServer(::showError) { api.fetchCustomers() }
            _state.update { cur ->
                val fresh = list ?: cur.customers
                cur.copy(
                    isLoading = false,
                    customers = fresh,
                    // keep the open customer's debt up to date
                    customer = cur.customer?.let { open -> fresh.find { it.id == open.id } ?: open },
                )
            }
        }
    }

    fun setSearch(q: String) = _state.update { it.copy(search = q) }

    fun pick(customer: CustomerItem) =
        _state.update { it.copy(customer = customer, amountText = "", method = "CASH", result = null, error = null) }

    fun backToList() = _state.update { it.copy(customer = null, amountText = "") }

    fun setAmount(text: String) = _state.update { it.copy(amountText = text) }

    fun payWholeDebt() = _state.update { cur ->
        val debt = cur.customer?.totalDebt ?: 0.0
        if (debt > 0.005) cur.copy(amountText = String.format(Locale.US, "%.2f", debt)) else cur
    }

    fun setMethod(method: String) = _state.update { it.copy(method = method) }

    fun submit(onChanged: () -> Unit) {
        val cur = _state.value
        val customer = cur.customer ?: return
        val amount = cur.amountLyd ?: return
        if (cur.isSubmitting) return
        viewModelScope.launch {
            _state.update { it.copy(isSubmitting = true, error = null) }
            val res = callServer(::showError) {
                api.addCustomerPayment(
                    customer.id,
                    CustomerPaymentRequest(amountLyd = amount, paymentMethod = cur.method, description = "قبض من الهاتف"),
                )
            } ?: return@launch
            _state.update {
                it.copy(
                    isSubmitting = false,
                    result = PaymentResult(
                        customerName = customer.name,
                        amountLyd = res.amountLyd.takeIf { a -> a > 0.0 } ?: amount,
                        method = cur.method,
                        balanceAfterLyd = res.balanceAfterLyd,
                        creditAfterLyd = res.creditAfterLyd,
                    ),
                )
            }
            onChanged()
            load()
        }
    }

    fun startOver() {
        _state.update { it.copy(customer = null, amountText = "", result = null, search = "") }
        load()
    }
}
