package com.amjaad.pos.network

import android.content.Context
import com.amjaad.pos.data.PreferencesStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import java.io.IOException

/**
 * One saved login and one server connection for the whole app, shared by the main screen
 * and the task screens (returns, payments, stock count, reports).
 */
object AmjaadServices {
    @Volatile private var store: PreferencesStore? = null
    @Volatile private var api: AmjaadApi? = null

    private val revoked = MutableSharedFlow<String>(extraBufferCapacity = 4)

    /** Emits when the shop PC rejected this phone's login (revoked or expired). */
    val sessionRevoked: SharedFlow<String> = revoked

    fun store(context: Context): PreferencesStore =
        store ?: synchronized(this) {
            store ?: PreferencesStore(context.applicationContext).also { store = it }
        }

    fun api(context: Context): AmjaadApi =
        api ?: synchronized(this) {
            api ?: AmjaadApi(store(context)).also { api = it }
        }

    fun reportRevoked(message: String) {
        revoked.tryEmit(message)
    }
}

/** A message a shop worker can act on, instead of a technical exception text. */
fun friendlyError(e: Throwable): String = when (e) {
    is IOException -> "لا يوجد اتصال بكمبيوتر المحل. تأكد أن البرنامج يعمل وأن الهاتف على واي فاي المحل."
    else -> e.message?.takeIf { it.isNotBlank() } ?: "حدث خطأ، حاول مرة أخرى"
}

/**
 * Runs a server call for a task screen. A rejected login is reported once to the app (which
 * returns to the sign-in screen); other failures become a friendly message.
 */
suspend fun <T> callServer(onError: (String) -> Unit, block: suspend () -> T): T? =
    try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (e: UnauthorizedException) {
        AmjaadServices.reportRevoked(e.message ?: "انتهت الجلسة، سجّل الدخول من جديد")
        null
    } catch (e: Exception) {
        onError(friendlyError(e))
        null
    }
