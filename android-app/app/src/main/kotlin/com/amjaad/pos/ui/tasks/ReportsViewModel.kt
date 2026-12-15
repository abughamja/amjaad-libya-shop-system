package com.amjaad.pos.ui.tasks

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.amjaad.pos.data.MobileReport
import com.amjaad.pos.network.AmjaadServices
import com.amjaad.pos.network.callServer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ReportsUiState(
    /** today, week (last 7 days) or month (since the 1st) */
    val period: String = "today",
    val report: MobileReport? = null,
    val isLoading: Boolean = false,
    val error: String? = null,
)

class ReportsViewModel(app: Application) : AndroidViewModel(app) {
    private val api = AmjaadServices.api(app)
    private val _state = MutableStateFlow(ReportsUiState())
    val state: StateFlow<ReportsUiState> = _state.asStateFlow()

    fun clearError() = _state.update { it.copy(error = null) }

    fun load(period: String = _state.value.period) {
        viewModelScope.launch {
            _state.update { it.copy(period = period, isLoading = true, error = null) }
            val report = callServer({ msg -> _state.update { it.copy(error = msg) } }) { api.fetchReport(period) }
            _state.update {
                // ignore a slow answer for a period the user has already left
                if (it.period != period) it
                else it.copy(isLoading = false, report = report ?: it.report)
            }
        }
    }
}
