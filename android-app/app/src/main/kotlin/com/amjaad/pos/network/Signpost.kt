package com.amjaad.pos.network

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The shop computer's current address, and when the computer wrote it. */
@Serializable
data class SignpostAddress(val url: String = "", val at: Long = 0)

/**
 * Reads the note the shop computer leaves on the shop's own hosting (server: lib/signpost.ts).
 *
 * The internet link gets a new address whenever the shop computer starts. The note holds that
 * address, encrypted with a key this phone received when it was paired, so a page that was changed
 * by someone else is refused here instead of sending the phone to a stranger.
 */
object Signpost {
    private const val APP_MARK = "amjaad-link"
    private val aad = "amjaad-link-v1".toByteArray()
    private val json = Json { ignoreUnknownKeys = true }

    @Serializable
    private data class Page(val app: String = "", val data: String = "")

    /** Returns null for anything that is not a note from this phone's own shop computer. */
    fun read(pageText: String, phoneKey: String): SignpostAddress? = runCatching {
        val page = json.decodeFromString<Page>(pageText)
        if (page.app != APP_MARK) return null
        val parts = page.data.split(".")
        if (parts.size != 3 || parts[0] != "v1") return null
        val decoder = Base64.getUrlDecoder()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(
            Cipher.DECRYPT_MODE,
            SecretKeySpec(decoder.decode(phoneKey), "AES"),
            GCMParameterSpec(128, decoder.decode(parts[1])),
        )
        cipher.updateAAD(aad)
        val note = json.decodeFromString<SignpostAddress>(String(cipher.doFinal(decoder.decode(parts[2])), Charsets.UTF_8))
        note.copy(url = note.url.trim().trimEnd('/')).takeIf { it.url.startsWith("https://") || it.url.startsWith("http://") }
    }.getOrNull()

    /**
     * Cloudflare answers for a link that no longer exists with its own error page. That is not an
     * answer from the shop, so the phone must keep looking. The shop server always replies in JSON.
     */
    fun isDeadLink(status: Int, body: String): Boolean =
        (status == 502 || status == 503 || status == 504 || status in 520..530) && !body.trimStart().startsWith("{")
}
