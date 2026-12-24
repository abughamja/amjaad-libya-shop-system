package com.amjaad.pos

import android.content.SharedPreferences
import com.amjaad.pos.data.PreferencesStore
import com.amjaad.pos.network.AmjaadApi
import com.amjaad.pos.network.ConnectionMode
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.Proxy
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Base64
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread

/** The shop computer restarts and its internet address changes: the phone must follow by itself. */
class FindShopAgainTest {
    private val key = ByteArray(32) { it.toByte() }
    private val phoneKey = Base64.getUrlEncoder().withoutPadding().encodeToString(key)
    private val servers = mutableListOf<Server>()

    @After
    fun closeServers() = servers.forEach { it.close() }

    /** A one-answer web server: the shop computer, a Cloudflare error page, or the hosting. */
    private inner class Server(var status: Int = 200, var body: String = "{\"status\":\"ok\"}") {
        val requests = AtomicInteger()
        private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val url = "http://127.0.0.1:${socket.localPort}"

        init {
            servers += this
            thread(isDaemon = true) {
                while (!socket.isClosed) runCatching {
                    socket.accept().use { client ->
                        val input = client.getInputStream().bufferedReader()
                        while (!input.readLine().isNullOrEmpty()) Unit
                        requests.incrementAndGet()
                        val bytes = body.toByteArray()
                        client.getOutputStream().apply {
                            write("HTTP/1.1 $status X\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
                            write(bytes)
                            flush()
                        }
                    }
                }
            }
        }

        fun close() = socket.close()
    }

    private fun page(address: String): String {
        val iv = ByteArray(12) { 7 }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        cipher.updateAAD("amjaad-link-v1".toByteArray())
        val sealed = cipher.doFinal("""{"url":"$address","at":1}""".toByteArray())
        val b64 = Base64.getUrlEncoder().withoutPadding()
        return """{"app":"amjaad-link","v":1,"data":"v1.${b64.encodeToString(iv)}.${b64.encodeToString(sealed)}"}"""
    }

    private fun memoryPrefs(): SharedPreferences {
        val values = mutableMapOf<String, Any?>()
        lateinit var editor: SharedPreferences.Editor
        editor = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences.Editor::class.java)) { _, method, args ->
            when {
                method.name.startsWith("put") -> { values[args[0] as String] = args[1]; editor }
                method.name == "remove" -> { values.remove(args[0] as String); editor }
                else -> null
            }
        } as SharedPreferences.Editor
        return Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences::class.java)) { _, method, args ->
            when (method.name) {
                "edit" -> editor
                "contains" -> values.containsKey(args[0] as String)
                else -> values[args[0] as String] ?: args[1]
            }
        } as SharedPreferences
    }

    private fun pairedPhone(link: Server, hosting: Server) = PreferencesStore(memoryPrefs()).apply {
        authToken = "token"
        remoteUrl = link.url
        lastWorkingUrl = link.url
        signpostUrl = hosting.url + "/"
        signpostKey = phoneKey
    }

    @Test
    fun followsTheShopWhenTheOldLinkIsGone() = runBlocking {
        val oldLink = Server()
        val newLink = Server()
        val hosting = Server(body = page(oldLink.url))
        val store = pairedPhone(oldLink, hosting)
        val api = AmjaadApi(store)
        assertEquals(oldLink.url, api.resolveBestBaseUrl())
        assertEquals("a working link needs no help from the hosting", 0, hosting.requests.get())

        oldLink.close()
        hosting.body = page(newLink.url)
        assertEquals(newLink.url, api.resolveBestBaseUrl())
        assertEquals(ConnectionMode.REMOTE_TUNNEL, api.activeMode)
        assertEquals("remembered for the next time the app opens", newLink.url, store.remoteUrl)
    }

    @Test
    fun followsTheShopWhenCloudflareAnswersForADeadLink() = runBlocking {
        val deadLink = Server(530, "<!DOCTYPE html><title>Cloudflare Tunnel error</title>")
        val newLink = Server(body = """{"lines":[]}""")
        val api = AmjaadApi(pairedPhone(deadLink, Server(body = page(newLink.url))))
        api.fetchReport("today")
        assertEquals(newLink.url, api.activeBaseUrl)
    }

    @Test
    fun ignoresAPageThatSomebodyElseWrote() = runBlocking {
        val deadLink = Server().also { it.close() }
        val stranger = Server()
        val hosting = Server(body = """{"app":"amjaad-link","v":1,"data":"${stranger.url}"}""")
        val store = pairedPhone(deadLink, hosting)
        AmjaadApi(store).resolveBestBaseUrl()
        assertEquals(1, hosting.requests.get())
        assertEquals(0, stranger.requests.get())
        assertEquals(deadLink.url, store.remoteUrl)
    }

    @Test
    fun doesNotFloodTheHostingWhileTheShopIsClosed() = runBlocking {
        val closedShop = Server().also { it.close() }
        val hosting = Server(body = page(closedShop.url))
        val api = AmjaadApi(pairedPhone(closedShop, hosting))
        repeat(20) { api.resolveBestBaseUrl() }
        assertEquals(ConnectionMode.DISCONNECTED, api.activeMode)
        assertTrue("asked ${hosting.requests.get()} times", hosting.requests.get() <= 2)
    }
}
