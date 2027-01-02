package com.amjaad.pos.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

class PreferencesStore(private val prefs: SharedPreferences) {
    constructor(context: Context) : this(context.getSharedPreferences("amjaad_mobile_prefs", Context.MODE_PRIVATE))

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    var authToken: String
        get() = prefs.getString("auth_token", "") ?: ""
        set(v) = prefs.edit().putString("auth_token", v).apply()

    var lanUrls: List<String>
        get() {
            val raw = prefs.getString("lan_urls", "[]") ?: "[]"
            return runCatching { json.decodeFromString<List<String>>(raw) }.getOrDefault(emptyList())
        }
        set(v) = prefs.edit().putString("lan_urls", json.encodeToString(v)).apply()

    var remoteUrl: String
        get() = prefs.getString("remote_url", "") ?: ""
        set(v) = prefs.edit().putString("remote_url", v).apply()

    /** Page on the shop's own hosting that holds the current remote address, and the key to read it. */
    var signpostUrl: String
        get() = prefs.getString("signpost_url", "") ?: ""
        set(v) = prefs.edit().putString("signpost_url", v).apply()

    var signpostKey: String
        get() = prefs.getString("signpost_key", "") ?: ""
        set(v) = prefs.edit().putString("signpost_key", v).apply()

    var lastWorkingUrl: String
        get() = prefs.getString("last_working_url", "") ?: ""
        set(v) = prefs.edit().putString("last_working_url", v).apply()

    var deviceName: String
        get() = prefs.getString("device_name", android.os.Build.MODEL ?: "Android POS") ?: "Android POS"
        set(v) = prefs.edit().putString("device_name", v).apply()

    /** What the user may see, as the PC last said, so the phone opens with the right buttons before it is connected. */
    var access: Access
        get() = Access(prefs.getBoolean("is_owner", false), prefs.getStringSet("permissions", emptySet()).orEmpty().toSet())
        set(v) = prefs.edit().putBoolean("is_owner", v.isOwner).putStringSet("permissions", v.permissions).apply()

    var shopName: String
        get() = prefs.getString("shop_name", "أمجاد للمبيعات") ?: "أمجاد للمبيعات"
        set(v) = prefs.edit().putString("shop_name", v).apply()

    var shopPhone: String
        get() = prefs.getString("shop_phone", "") ?: ""
        set(v) = prefs.edit().putString("shop_phone", v).apply()

    var shopAddress: String
        get() = prefs.getString("shop_address", "") ?: ""
        set(v) = prefs.edit().putString("shop_address", v).apply()

    var footerNote: String
        get() = prefs.getString("footer_note", "") ?: ""
        set(v) = prefs.edit().putString("footer_note", v).apply()

    var usdRate: Double
        get() = prefs.getFloat("usd_rate", 7.0f).toDouble()
        set(v) = prefs.edit().putFloat("usd_rate", v.toFloat()).apply()

    var btPrinterAddress: String
        get() = prefs.getString("bt_address", "") ?: ""
        set(v) = prefs.edit().putString("bt_address", v).apply()

    var btPrinterName: String
        get() = prefs.getString("bt_name", "") ?: ""
        set(v) = prefs.edit().putString("bt_name", v).apply()

    var btPaperWidthMm: Int
        get() = prefs.getInt("bt_paper_mm", 80)
        set(v) = prefs.edit().putInt("bt_paper_mm", v).apply()

    var alertsEnabled: Boolean
        get() = prefs.getBoolean("alerts_enabled", true)
        set(v) = prefs.edit().putBoolean("alerts_enabled", v).apply()

    var themeMode: String
        get() = prefs.getString("theme_mode", "dark") ?: "dark"
        set(v) = prefs.edit().putString("theme_mode", v).apply()

    /** The amounts on the home page are covered until the eye is pressed. */
    var hideAmounts: Boolean
        get() = prefs.getBoolean("hide_amounts", false)
        set(v) = prefs.edit().putBoolean("hide_amounts", v).apply()

    var savedUsername: String
        get() = prefs.getString("saved_username", "") ?: ""
        set(v) = prefs.edit().putString("saved_username", v).apply()

    var appLockEnabled: Boolean
        get() = prefs.getBoolean("app_lock_enabled", false)
        set(v) = prefs.edit().putBoolean("app_lock_enabled", v).apply()

    /** The phone knows where the shop's computer is. It stays so when somebody signs out. */
    val isLinked: Boolean
        get() = lanUrls.isNotEmpty() || remoteUrl.isNotBlank() || signpostUrl.isNotBlank()

    val isSignedIn: Boolean
        get() = authToken.isNotBlank() && isLinked

    init {
        // Apps before 2.4.0 forgot the addresses when they signed out and kept one of them to show in a box
        val kept = prefs.getString("saved_server_url", "").orEmpty()
        if (!isLinked && kept.isNotBlank()) linkTo(shopName, kept)
        if (kept.isNotBlank()) prefs.edit().remove("saved_server_url").remove("device_role").apply()
    }

    /** One address typed by hand, or kept by an older app. */
    fun linkTo(shop: String, address: String) {
        val url = shopAddress(address)
        if (isLocalAddress(url)) linkTo(shop, listOf(url), "") else linkTo(shop, emptyList(), url)
    }

    fun linkTo(shop: String, lan: List<String>, remote: String) {
        forgetShop()
        lanUrls = lan.map { it.trim().trimEnd('/') }.filter { it.isNotBlank() }
        remoteUrl = remote.trim().trimEnd('/')
        lastWorkingUrl = lanUrls.firstOrNull() ?: remoteUrl
        if (shop.isNotBlank()) shopName = shop
    }

    // Only a request fingerprint and its random receipt id survive a connection loss.
    // Synchronous writes run on Dispatchers.IO before any money leaves the phone.
    @Synchronized
    internal fun pendingWrite(fingerprint: String): String {
        val key = "pending_write_" + fingerprint
        return prefs.getString(key, null) ?: java.util.UUID.randomUUID().toString().also {
            check(prefs.edit().putString(key, it).commit()) { "تعذر حفظ رقم العملية على الهاتف" }
        }
    }

    @Synchronized
    internal fun confirmWrite(fingerprint: String, id: String) {
        val key = "pending_write_" + fingerprint
        if (prefs.getString(key, null) == id) prefs.edit().remove(key).commit()
    }

    /** The next person signs in on the same phone: the shop's address stays, everything of this person goes. */
    @Synchronized
    fun signOut() {
        prefs.edit().apply {
            prefs.all.keys.filter { it.startsWith("pending_write_") }.forEach { remove(it) }
            listOf("auth_token", "is_owner", "permissions").forEach { remove(it) }
        }.apply()
    }

    @Synchronized
    fun forgetShop() {
        signOut()
        prefs.edit().apply {
            listOf("lan_urls", "remote_url", "last_working_url", "signpost_url", "signpost_key", "shop_name").forEach { remove(it) }
        }.apply()
    }
}

private val LOCAL = Regex("""^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost|[^.]+$|[^.]+\.local$)""")

private fun hostOf(url: String) = url.substringAfter("://").substringBefore('/').substringBefore(':')

fun isLocalAddress(url: String): Boolean = LOCAL.containsMatchIn(hostOf(url))

/** "192.168.1.50" -> "http://192.168.1.50:38492", "shop.example.com/" -> "https://shop.example.com". */
fun shopAddress(typed: String): String {
    val clean = typed.trim().trimEnd('/')
    if (clean.isBlank() || "://" in clean) return clean
    val local = isLocalAddress(clean) || Regex("""^\d+(\.\d+){3}(:\d+)?$""").matches(clean)
    val withPort = if (local && ':' !in clean) "$clean:38492" else clean
    return if (local) "http://$withPort" else "https://$withPort"
}
