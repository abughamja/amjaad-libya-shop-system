package com.amjaad.pos.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.tasks.PaymentUiState
import com.amjaad.pos.ui.tasks.PaymentViewModel
import com.amjaad.pos.ui.theme.Shop

@Composable
fun PaymentScreen(vm: PaymentViewModel, onHome: () -> Unit, onChanged: () -> Unit) {
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) {
        if (vm.state.value.result != null) vm.startOver() else vm.load()
    }
    PaymentContent(
        state = state,
        onSearch = vm::setSearch,
        onPick = vm::pick,
        onBack = vm::backToList,
        onAmount = vm::setAmount,
        onPayWholeDebt = vm::payWholeDebt,
        onMethod = vm::setMethod,
        onSubmit = { vm.submit(onChanged) },
        onStartOver = vm::startOver,
        onHome = onHome,
        onDismissError = vm::clearError,
    )
}

@Composable
fun PaymentContent(
    state: PaymentUiState,
    onSearch: (String) -> Unit,
    onPick: (com.amjaad.pos.data.CustomerItem) -> Unit,
    onBack: () -> Unit,
    onAmount: (String) -> Unit,
    onPayWholeDebt: () -> Unit,
    onMethod: (String) -> Unit,
    onSubmit: () -> Unit,
    onStartOver: () -> Unit,
    onHome: () -> Unit,
    onDismissError: () -> Unit,
) {
    var confirmOpen by remember { mutableStateOf(false) }
    val result = state.result
    val customer = state.customer

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        state.error?.let { msg -> item { ErrorBanner(msg, onDismissError) } }

        when {
            result != null -> item {
                DonePanel(
                    title = "استلمت ${formatLyd(result.amountLyd)} من ${result.customerName}",
                    lines = listOf(
                        when {
                            result.creditAfterLyd > 0.005 -> "له رصيد عندنا: ${formatLyd(result.creditAfterLyd)}" to Tone.Good
                            result.balanceAfterLyd > 0.005 -> "الباقي عليه: ${formatLyd(result.balanceAfterLyd)}" to Tone.Bad
                            else -> "سدّد كل ما عليه" to Tone.Good
                        },
                    ),
                ) {
                    BigButton(text = "قبض من زبون آخر", onClick = onStartOver)
                    BigOutlineButton(text = "الرئيسية", onClick = onHome)
                }
            }

            customer != null -> {
                val debt = customer.totalDebt
                val amount = state.amountLyd
                val owes = debt > 0.005
                item {
                    HeroCard(wheel = 118.dp) {
                        Column(modifier = Modifier.padding(20.dp)) {
                            Text(customer.name, style = MaterialTheme.typography.titleLarge)
                            customer.phone?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                            Spacer(Modifier.height(8.dp))
                            Text(if (owes) "عليه الآن" else "لا شيء عليه", style = MaterialTheme.typography.titleMedium)
                            if (owes) BigMoney(debt)
                        }
                    }
                }
                item { BigAmountField(value = state.amountText, onValueChange = onAmount, label = "كم دفع؟") }
                if (owes) item { BigOutlineButton(text = "دفع كل الدين (${formatLyd(debt)})", onClick = onPayWholeDebt) }
                item {
                    Text("كيف دفع؟", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(bottom = 10.dp))
                    ChoiceGrid(
                        options = listOf("CASH" to "نقداً", "BANK_CARD" to "بطاقة", "BANK_TRANSFER" to "حوالة"),
                        selected = state.method,
                        onSelect = onMethod,
                        columns = 3,
                    )
                }
                if (amount != null) {
                    item {
                        when {
                            amount <= debt + 0.005 -> SectionCard { MoneyLine("يبقى عليه", formatLyd((debt - amount).coerceAtLeast(0.0)), big = true) }
                            else -> Text(
                                if (owes) "المبلغ أكبر من الدين، يبقى له رصيد ${formatLyd(amount - debt)} يُخصم من مشترياته القادمة."
                                else "لا دين عليه، فيُسجَّل المبلغ رصيداً له يُخصم من مشترياته القادمة.",
                                style = MaterialTheme.typography.bodyLarge,
                                color = Shop.tones.warn,
                            )
                        }
                    }
                }
                item { BigButton(text = "احفظ الدفعة", onClick = { confirmOpen = true }, enabled = amount != null, loading = state.isSubmitting) }
                item { BigOutlineButton(text = "اختر زبوناً آخر", onClick = onBack) }
            }

            else -> {
                item { Text("من الزبون الذي يدفع؟", style = MaterialTheme.typography.titleLarge) }
                item { BigSearchField(value = state.search, onValueChange = onSearch, placeholder = "ابحث بالاسم أو رقم الهاتف") }
                if (state.isLoading && state.customers.isEmpty()) {
                    item { LoadingRow() }
                } else if (state.shownCustomers.isEmpty()) {
                    item { EmptyHint("لا يوجد زبون بهذا الاسم") }
                }
                items(state.shownCustomers, key = { "c${it.id}" }) { c ->
                    ListRow(onClick = { onPick(c) }) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(c.name, style = MaterialTheme.typography.titleMedium)
                            c.phone?.takeIf { it.isNotBlank() }?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        if (c.totalDebt > 0.005) Text(formatLyd(c.totalDebt), style = MaterialTheme.typography.titleMedium, color = Shop.tones.accent)
                        else Text("لا شيء عليه", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }

    if (confirmOpen && customer != null) {
        AskDialog(
            title = "تأكيد القبض",
            confirm = "نعم، احفظها",
            dismiss = "لا",
            onConfirm = {
                confirmOpen = false
                onSubmit()
            },
            onDismiss = { confirmOpen = false },
        ) {
            Text(
                "استلمت ${formatLyd(state.amountLyd ?: 0.0)} ${paymentMethodWord(state.method)} من ${customer.name}؟",
                style = MaterialTheme.typography.bodyLarge,
            )
        }
    }
}
