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

    var role: String
        get() = prefs.getString("device_role", "salesman") ?: "salesman"
        set(v) = prefs.edit().putString("device_role", v).apply()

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
        get() = prefs.getString("theme_mode", "system") ?: "system"
        set(v) = prefs.edit().putString("theme_mode", v).apply()

    var savedServerUrl: String
        get() = prefs.getString("saved_server_url", "") ?: ""
        set(v) = prefs.edit().putString("saved_server_url", v).apply()

    var savedUsername: String
        get() = prefs.getString("saved_username", "admin") ?: "admin"
        set(v) = prefs.edit().putString("saved_username", v).apply()

    var appLockEnabled: Boolean
        get() = prefs.getBoolean("app_lock_enabled", false)
        set(v) = prefs.edit().putBoolean("app_lock_enabled", v).apply()

    val isPaired: Boolean
        get() = authToken.isNotBlank() && (lanUrls.isNotEmpty() || remoteUrl.isNotBlank() || lastWorkingUrl.isNotBlank())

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

    @Synchronized
    fun clearPairing() {
        val pending = prefs.all.keys.filter { it.startsWith("pending_write_") }
        if (pending.isNotEmpty()) prefs.edit().apply { pending.forEach { remove(it) } }.apply()
        val hint = remoteUrl.ifBlank { lanUrls.firstOrNull() ?: lastWorkingUrl }
        if (hint.isNotBlank()) {
            savedServerUrl = hint
        }
        prefs.edit()
            .remove("auth_token")
            .remove("lan_urls")
            .remove("remote_url")
            .remove("last_working_url")
            .remove("signpost_url")
            .remove("signpost_key")
            .apply()
    }
}
