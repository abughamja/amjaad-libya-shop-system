package com.amjaad.pos.ui.tasks

import android.app.Application
import android.media.AudioManager
import android.media.ToneGenerator
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.amjaad.pos.data.CreateStocktakeRequest
import com.amjaad.pos.data.StocktakeItem
import com.amjaad.pos.data.StocktakeSession
import com.amjaad.pos.data.StocktakeSessionDetail
import com.amjaad.pos.data.WarehouseItem
import com.amjaad.pos.network.AmjaadServices
import com.amjaad.pos.network.callServer
import com.amjaad.pos.ui.components.formatQty
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class StockCountUiState(
    val isLoading: Boolean = false,
    val sessions: List<StocktakeSession> = emptyList(),
    val warehouses: List<WarehouseItem> = emptyList(),
    val session: StocktakeSessionDetail? = null,
    /** The product being counted right now (after a scan or a pick from the list). */
    val current: StocktakeItem? = null,
    val countText: String = "",
    val search: String = "",
    val isSaving: Boolean = false,
    val lastSaved: StocktakeItem? = null,
    val showApplyConfirm: Boolean = false,
    val appliedMessage: String? = null,
    val error: String? = null,
) {
    val openSessions: List<StocktakeSession>
        get() = sessions.filter { it.isOpen }

    val activeWarehouses: List<WarehouseItem>
        get() = warehouses.filter { it.isActive }

    val searchResults: List<StocktakeItem>
        get() {
            val s = session ?: return emptyList()
            val q = search.trim()
            if (q.isEmpty()) return emptyList()
            return s.items.filter { it.productName.contains(q, ignoreCase = true) || (it.barcode ?: "").contains(q) }.take(20)
        }
}

class StockCountViewModel(app: Application) : AndroidViewModel(app) {
    private val api = AmjaadServices.api(app)
    private val _state = MutableStateFlow(StockCountUiState())
    val state: StateFlow<StockCountUiState> = _state.asStateFlow()

    private fun showError(msg: String) {
        _state.update { it.copy(error = msg, isLoading = false, isSaving = false) }
    }

    fun clearError() = _state.update { it.copy(error = null) }

    private fun beep() {
        runCatching { ToneGenerator(AudioManager.STREAM_MUSIC, 75).startTone(ToneGenerator.TONE_PROP_BEEP, 90) }
    }

    fun load() {
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, error = null) }
            val sessions = async { callServer(::showError) { api.fetchStocktakeSessions() } }
            val warehouses = async { callServer({}) { api.fetchWarehouses() } }
            val s = sessions.await()
            val w = warehouses.await()
            _state.update { it.copy(isLoading = false, sessions = s ?: it.sessions, warehouses = w ?: it.warehouses) }
        }
    }

    fun startNew(warehouseId: Int) {
        if (_state.value.isLoading) return
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, error = null) }
            val day = SimpleDateFormat("yyyy/MM/dd", Locale.US).format(Date())
            val created = callServer(::showError) {
                api.createStocktake(CreateStocktakeRequest(title = "جرد من الهاتف $day", warehouseId = warehouseId))
            } ?: return@launch
            openSession(created.id)
        }
    }

    fun openSession(id: Int) {
        viewModelScope.launch {
            _state.update { it.copy(isLoading = true, error = null) }
            val detail = callServer(::showError) { api.fetchStocktake(id) } ?: return@launch
            _state.update {
                it.copy(
                    isLoading = false,
                    session = detail,
                    current = null,
                    countText = "",
                    search = "",
                    lastSaved = null,
                    appliedMessage = null,
                )
            }
        }
    }

    fun closeSession() {
        _state.update { it.copy(session = null, current = null, lastSaved = null, appliedMessage = null, search = "") }
        load()
    }

    /** Camera or typed barcode: find the product in this count, also when a box barcode was scanned. */
    fun onScan(raw: String) {
        val code = raw.trim()
        val session = _state.value.session ?: return
        if (code.isEmpty() || _state.value.current != null) return
        beep()
        val direct = session.items.find { item ->
            val bc = item.barcode?.trim().orEmpty()
            (bc.isNotEmpty() && (bc == code || bc == code.padStart(13, '0'))) || code == item.productId.toString()
        }
        if (direct != null) {
            selectItem(direct)
            return
        }
        viewModelScope.launch {
            val found = callServer(::showError) { api.lookupCatalog(code) } ?: return@launch
            val ids = listOfNotNull(found.matchedPackaging?.productId) + found.products.map { it.id }
            val item = ids.firstNotNullOfOrNull { id -> session.items.find { it.productId == id } }
            if (item != null) {
                selectItem(item)
            } else {
                showError("الباركود $code ليس لصنف ضمن هذا الجرد")
            }
        }
    }

    fun setSearch(q: String) = _state.update { it.copy(search = q) }

    fun selectItem(item: StocktakeItem) {
        _state.update {
            it.copy(
                current = item,
                countText = item.countedStock?.let(::formatQty) ?: "",
                search = "",
                error = null,
            )
        }
    }

    fun cancelCurrent() = _state.update { it.copy(current = null, countText = "") }

    fun setCountText(text: String) = _state.update { it.copy(countText = text) }

    fun bump(delta: Double) = _state.update {
        val next = ((it.countText.toDoubleOrNull() ?: 0.0) + delta).coerceAtLeast(0.0)
        it.copy(countText = formatQty(next))
    }

    fun saveCount() {
        val cur = _state.value
        val session = cur.session ?: return
        val item = cur.current ?: return
        val counted = cur.countText.toDoubleOrNull()
        if (counted == null || counted < 0.0) {
            showError("اكتب العدد الموجود فعلاً (صفر إذا لم يوجد شيء)")
            return
        }
        if (cur.isSaving) return
        viewModelScope.launch {
            _state.update { it.copy(isSaving = true, error = null) }
            val res = callServer(::showError) { api.setStocktakeCount(session.id, item.id, counted) } ?: return@launch
            _state.update {
                val updated = it.session?.let { s ->
                    s.copy(items = s.items.map { line -> if (line.id == res.item.id) res.item else line }).withStats(res.session)
                }
                it.copy(isSaving = false, session = updated, current = null, countText = "", lastSaved = res.item)
            }
        }
    }

    fun requestApply() = _state.update { it.copy(showApplyConfirm = true) }

    fun dismissApply() = _state.update { it.copy(showApplyConfirm = false) }

    fun confirmApply(onChanged: () -> Unit) {
        val session = _state.value.session ?: return
        viewModelScope.launch {
            _state.update { it.copy(showApplyConfirm = false, isSaving = true, error = null) }
            val res = callServer(::showError) { api.applyStocktake(session.id) } ?: return@launch
            _state.update {
                it.copy(
                    isSaving = false,
                    session = it.session?.copy(status = "completed"),
                    appliedMessage = res.message.ifBlank { "تم اعتماد الجرد" },
                )
            }
            onChanged()
        }
    }
}
