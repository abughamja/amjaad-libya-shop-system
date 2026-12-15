package com.amjaad.pos

import com.amjaad.pos.data.CustomerItem
import com.amjaad.pos.data.InvoiceDetail
import com.amjaad.pos.data.InvoiceItemLine
import com.amjaad.pos.data.InvoiceSummary
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.data.CartItem
import com.amjaad.pos.ui.components.dayLabel
import com.amjaad.pos.ui.components.formatQty
import com.amjaad.pos.ui.components.sanitizeAmountInput
import com.amjaad.pos.ui.tasks.PaymentUiState
import com.amjaad.pos.ui.tasks.ReturnsUiState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TaskLogicTest {

    @Test
    fun amountInput_acceptsArabicDigitsAndCommas() {
        assertEquals("125.5", sanitizeAmountInput("١٢٥٫٥"))
        assertEquals("12.75", sanitizeAmountInput("12,75"))
        assertEquals("0.5", sanitizeAmountInput(".5"))
        assertEquals("10.12", sanitizeAmountInput("10.129", maxDecimals = 2))
        assertEquals("7", sanitizeAmountInput("7 د.ل"))
    }

    @Test
    fun quantities_showWithoutNeedlessDecimals() {
        assertEquals("3", formatQty(3.0))
        assertEquals("2.5", formatQty(2.5))
        assertEquals("0.125", formatQty(0.125))
    }

    @Test
    fun dayLabel_isDayMonthYear() {
        val label = dayLabel("2026-12-01")
        assertEquals("1/12/2026", label.filter { it.code < 0x2000 })
    }

    @Test
    fun cashChange_isReceivedMinusTotal() {
        val cart = listOf(
            CartItem(
                key = "a", productId = 1, name = "سكر", unitLabel = "قطعة", packagingId = null, containedUnits = 1.0,
                quantity = 2.0, unitPriceLyd = 6.5, minPriceLyd = 0.0, availableBaseStock = 10.0,
            ),
        )
        assertEquals(7.0, MainUiState(cart = cart, cashReceived = "20").cashChangeLyd!!, 0.001)
        assertEquals(-3.0, MainUiState(cart = cart, cashReceived = "10").cashChangeLyd!!, 0.001)
        assertNull(MainUiState(cart = cart, cashReceived = "").cashChangeLyd)
    }

    @Test
    fun returns_valueUsesFrozenInvoicePrices() {
        val invoice = InvoiceDetail(
            id = 5,
            items = listOf(
                InvoiceItemLine(id = 1, quantity = 3.0, unitPriceLyd = 6.5),
                InvoiceItemLine(id = 2, quantity = 2.0, unitPriceLyd = 4.25, returnedQuantity = 1.0),
            ),
        )
        val state = ReturnsUiState(invoice = invoice, returnQty = mapOf(1 to 2.0, 2 to 1.0))
        assertEquals(17.25, state.returnValueLyd, 0.001)
        assertEquals(2, state.selectedLineCount)
        assertEquals(1.0, invoice.items[1].returnableQuantity, 0.001)
    }

    @Test
    fun returns_listHidesQuotesAndSearchesByNumberOrName() {
        val invoices = listOf(
            InvoiceSummary(id = 101, customerName = "محل النور"),
            InvoiceSummary(id = 102, customerName = "مقهى الواحة", type = "Proforma"),
            InvoiceSummary(id = 203, customerName = "ورشة السلام"),
        )
        assertEquals(listOf(101, 203), ReturnsUiState(invoices = invoices).shownInvoices.map { it.id })
        assertEquals(listOf(203), ReturnsUiState(invoices = invoices, search = "#203").shownInvoices.map { it.id })
        assertEquals(listOf(101), ReturnsUiState(invoices = invoices, search = "النور").shownInvoices.map { it.id })
    }

    @Test
    fun payments_listPeopleWhoOweFirstAndHideWalkIn() {
        val customers = listOf(
            CustomerItem(id = 1, name = "زبون عام", isGeneral = true),
            CustomerItem(id = 2, name = "أحمد", totalDebt = 0.0),
            CustomerItem(id = 3, name = "مقهى الواحة", totalDebt = 340.5),
            CustomerItem(id = 4, name = "محل النور", totalDebt = 1250.0),
        )
        assertEquals(listOf(4, 3, 2), PaymentUiState(customers = customers).shownCustomers.map { it.id })
        assertNull(PaymentUiState(amountText = "0").amountLyd)
        assertEquals(12.5, PaymentUiState(amountText = "12.5").amountLyd!!, 0.001)
    }
}
