package com.amjaad.pos.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.amjaad.pos.data.CustomerItem
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.BigSearchField
import com.amjaad.pos.ui.components.EmptyHint
import com.amjaad.pos.ui.components.HeroCard

/** Everyone who owes the shop, the biggest debt first. */
@Composable
fun DebtsScreen(state: MainUiState, onPick: (CustomerItem) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    val debtors = state.debtors
    val shown = query.trim().let { q -> if (q.isEmpty()) debtors else debtors.filter { q.lowercase() in it.name.lowercase() || q in it.phone.orEmpty() } }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            HeroCard(wheel = 112.dp) {
                Column(modifier = Modifier.padding(20.dp)) {
                    Text("مجموع ما على الزبائن", style = MaterialTheme.typography.titleMedium)
                    BigMoney(debtors.sumOf { it.totalDebt }, state.hideAmounts)
                    Text(if (debtors.size == 1) "زبون واحد" else "${debtors.size} زبون", style = MaterialTheme.typography.bodyMedium)
                }
            }
        }
        item { BigSearchField(value = query, onValueChange = { query = it }, placeholder = "ابحث بالاسم أو رقم الهاتف") }
        if (shown.isEmpty()) item { EmptyHint(if (debtors.isEmpty()) "لا أحد عليه دين" else "لا يوجد زبون بهذا الاسم عليه دين") }
        items(shown, key = { it.id }) { c -> DebtorRow(c, state.hideAmounts, { onPick(c) }.takeIf { state.access.collect }) }
    }
}
