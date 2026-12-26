package com.amjaad.pos

import com.amjaad.pos.data.*
import com.amjaad.pos.network.AmjaadApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

class MoneyReplayTest {
    private val sale = CreateInvoiceRequest(1, "CASH", 98.0, items = listOf(CreateInvoiceLineRequest(1, 1.0, 98.0)))

    @Test fun lostReplyOnLanUsesOneReceiptForEachMoneyAction() = runBlocking {
        val seen = CopyOnWriteArrayList<String>()
        val committed = ConcurrentHashMap.newKeySet<String>()
        fun record(exchange: com.sun.net.httpserver.HttpExchange) {
            val id = exchange.requestHeaders.getFirst("Idempotency-Key").orEmpty()
            seen.add(id)
            committed.add(id)
        }
        LocalShop { record(it) }.use { lan ->
            LocalShop {
                record(it)
                it.reply("""{"id":12,"success":true,"amountLyd":50.0}""")
            }.use { remote ->
                val store = lan.phone(remote)
                val api = AmjaadApi(store)
                assertEquals(12, api.createInvoice(sale).id)
                // Send each operation to the LAN first, then lose its response.
                api.resolveBestBaseUrl(forceProbe = true)
                assertEquals(12, api.addCustomerPayment(1, CustomerPaymentRequest(50.0, "CASH")).id)
                api.resolveBestBaseUrl(forceProbe = true)
                assertTrue(api.returnInvoiceItems(12, listOf(ReturnLineRequest(1, 1.0))).success)
                assertEquals(6, seen.size)
                assertTrue(seen.all { it.length == 36 })
                assertEquals(3, committed.size)
                seen.chunked(2).forEach { assertEquals(it.first(), it.last()) }
                // A subsequent identical, confirmed sale must be a new order.
                assertEquals(12, api.createInvoice(sale).id)
                assertEquals(4, committed.size)
            }
        }
    }

    @Test fun restartAfterMissingReplyKeepsPendingIdUntilConfirmed() = runBlocking {
        val keys = CopyOnWriteArrayList<String>()
        LocalShop {
            keys.add(it.requestHeaders.getFirst("Idempotency-Key"))
            if (keys.size > 1) it.reply("""{"id":44}""")
        }.use { shop ->
            val prefs = shop.phone()
            assertTrue(runCatching { AmjaadApi(prefs).createInvoice(sale) }.isFailure)
            assertEquals(44, AmjaadApi(prefs).createInvoice(sale).id)
            assertEquals(keys[0], keys[1])
            AmjaadApi(prefs).createInvoice(sale)
            assertNotEquals(keys[1], keys[2])
        }
    }

    @Test fun unprotectedWriteDoesNotFallThroughToAnotherAddress() = runBlocking {
        val writes = AtomicInteger()
        LocalShop { writes.incrementAndGet() }.use { first ->
            LocalShop { writes.incrementAndGet(); it.reply("{}") }.use { second ->
                assertTrue(runCatching { AmjaadApi(first.phone(second)).queueCounterPrint(1) }.isFailure)
                assertEquals(1, writes.get())
            }
        }
    }

    @Test fun olderDesktopIsStoppedBeforeAcceptingTheSale() = runBlocking {
        val writes = AtomicInteger()
        LocalShop(receipts = false) { writes.incrementAndGet(); it.reply("""{"id":1}""") }.use { old ->
            val failure = runCatching { AmjaadApi(old.phone()).createInvoice(sale) }.exceptionOrNull()
            assertTrue(failure?.message?.contains("1.1.6") == true)
            assertEquals(0, writes.get())
        }
    }
}
