package com.amjaad.pos

import android.content.SharedPreferences
import com.amjaad.pos.data.PreferencesStore
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.lang.reflect.Proxy
import java.net.InetSocketAddress

internal fun memoryPrefs(): SharedPreferences {
    val values = java.util.Collections.synchronizedMap(mutableMapOf<String, Any?>())
    lateinit var editor: SharedPreferences.Editor
    editor = Proxy.newProxyInstance(SharedPreferences::class.java.classLoader, arrayOf(SharedPreferences.Editor::class.java)) { _, method, args ->
        when {
            method.name.startsWith("put") -> { values[args[0] as String] = args[1]; editor }
            method.name == "remove" -> { values.remove(args[0] as String); editor }
            method.name == "commit" -> true
            else -> null
        }
    } as SharedPreferences.Editor
    return Proxy.newProxyInstance(SharedPreferences::class.java.classLoader, arrayOf(SharedPreferences::class.java)) { _, method, args ->
        when (method.name) {
            "getAll" -> values.toMap()
            "edit" -> editor
            "contains" -> values.containsKey(args[0] as String)
            else -> values[args[0] as String] ?: args[1]
        }
    } as SharedPreferences
}

/** JVM-only HTTP double. Returning without replying simulates losing a committed write's response. */
internal class LocalShop(receipts: Boolean = true, handler: (HttpExchange) -> Unit) : AutoCloseable {
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { exchange ->
            exchange.use {
                it.requestBody.readBytes()
                if (it.requestURI.path == "/api/healthz") {
                    if (receipts) it.responseHeaders.add("X-Amjaad-Write-Receipts", "1")
                    it.reply("{}")
                } else handler(it)
            }
        }
        start()
    }

    val url = "http://127.0.0.1:${server.address.port}"
    fun phone(alternate: LocalShop? = null) = PreferencesStore(memoryPrefs()).apply {
        authToken = "test-phone"
        lanUrls = listOf(url)
        remoteUrl = alternate?.url.orEmpty()
    }

    override fun close() = server.stop(0)
}

internal fun HttpExchange.reply(json: String, code: Int = 200) {
    val bytes = json.toByteArray()
    sendResponseHeaders(code, bytes.size.toLong())
    responseBody.write(bytes)
}
