package com.amjaad.pos

import com.amjaad.pos.network.AmjaadApi
import com.amjaad.pos.ui.InvoicePager
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

class InvoiceHistoryTest {
    @Test fun newestFirstWithOlderInvoicesReachableAndNoIdleFetches() = runBlocking {
        val requests = CopyOnWriteArrayList<String>()
        LocalShop { http ->
            requests.add(http.requestURI.toString())
            val ids = if (http.requestURI.query.contains("offset=60")) 5 downTo 1 else 65 downTo 6
            http.reply(ids.joinToString(",", "[", "]") { """{"id":$it}""" })
        }.use { server ->
            val api = AmjaadApi(server.phone())
            val pager = InvoicePager(api, this)
            assertEquals(0, requests.size)
            repeat(10) { pager.refresh() }
            val firstPage = withTimeout(5000) { pager.page.first { !it.loading } }
            assertEquals(65, firstPage.rows.first().id)
            assertEquals(60, firstPage.rows.size)
            assertTrue(firstPage.hasMore)
            assertEquals(1, requests.size)
            pager.more()
            val all = withTimeout(5000) { pager.page.first { !it.loading } }
            assertEquals((65 downTo 1).toList(), all.rows.map { it.id })
            assertFalse(all.hasMore)
            assertEquals(2, requests.size)
            assertTrue(requests.all { it.startsWith("/api/mobile/invoices?limit=60&") })
        }
    }

    @Test fun returnsSearchNormalizesArabicDigitsAndSkipsStaleRequests() = runBlocking {
        val requests = CopyOnWriteArrayList<String>()
        LocalShop {
            requests.add(it.requestURI.query)
            it.reply("""[{"id":65}]""")
        }.use { server ->
            val pager = InvoicePager(AmjaadApi(server.phone()), this, salesOnly = true)
            pager.search("6")
            pager.search("٦٥")
            val result = withTimeout(5000) { pager.page.first { !it.loading } }
            assertEquals(65, result.rows.single().id)
            assertEquals(1, requests.size)
            assertTrue(requests.single().contains("q=65"))
            assertTrue(requests.single().contains("salesOnly=1"))
        }
    }

    @Test fun twoPhonesOnlyIssueOneQueryEachDuringSlowRefresh() = runBlocking {
        val hits = AtomicInteger()
        LocalShop {
            hits.incrementAndGet()
            Thread.sleep(100)
            it.reply("""[{"id":10000}]""")
        }.use { server ->
            val phones = List(2) { InvoicePager(AmjaadApi(server.phone()), this) }
            repeat(20) { phones.forEach { it.refresh() } }
            phones.forEach { phone ->
                assertEquals(10000, withTimeout(5000) { phone.page.first { !it.loading } }.rows.first().id)
            }
            assertEquals(2, hits.get())
        }
    }
}
