package com.amjaad.pos.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.amjaad.pos.data.ReportDebtor
import com.amjaad.pos.data.ReportLowStock
import com.amjaad.pos.data.ReportTopProduct
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.tasks.ReportsUiState
import com.amjaad.pos.ui.tasks.ReportsViewModel
import com.amjaad.pos.ui.theme.Shop

@Composable
fun ReportsScreen(vm: ReportsViewModel, periods: Boolean, debts: Boolean) {
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    ReportsContent(state = state, periods = periods, debts = debts, onPeriod = { vm.load(it) }, onDismissError = vm::clearError)
}

@Composable
fun ReportsContent(
    state: ReportsUiState,
    /** More than today: for users who may open the reports or finance page on the PC. */
    periods: Boolean,
    /** The names of customers who owe. */
    debts: Boolean,
    onPeriod: (String) -> Unit,
    onDismissError: () -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (periods) item {
            ChoiceGrid(
                options = listOf("today" to "اليوم", "week" to "آخر 7 أيام", "month" to "هذا الشهر"),
                selected = state.period,
                onSelect = onPeriod,
                columns = 3,
            )
        }
        state.error?.let { msg -> item { ErrorBanner(msg, onDismissError) } }

        val r = state.report
        if (r == null) {
            item { if (state.isLoading) LoadingRow() else EmptyHint("لا توجد بيانات بعد") }
            return@LazyColumn
        }
        if (state.isLoading) {
            item { LinearProgressIndicator(modifier = Modifier.fillMaxWidth()) }
        }
        item {
            HeroCard {
                Column(modifier = Modifier.padding(20.dp)) {
                    Text("كم بعنا؟", style = MaterialTheme.typography.titleMedium)
                    BigMoney(r.netSalesLyd)
                    Text(
                        buildString {
                            append(if (r.invoiceCount == 1) "فاتورة واحدة" else "${r.invoiceCount} فاتورة")
                            if (r.returnsLyd > 0.005) append("، بعد طرح مرتجعات ${formatLyd(r.returnsLyd)}")
                        },
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Text(
                        if (r.from == r.to) "يوم ${dayLabel(r.to)}" else "من ${dayLabel(r.from)} إلى ${dayLabel(r.to)}",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        }
        item {
            QuestionCard(
                question = "كم دخل من المال؟",
                answer = formatLyd(r.collectedLyd),
                note = if (r.customerPaymentsLyd > 0.005) "منها ${formatLyd(r.customerPaymentsLyd)} من سداد ديون" else null,
            )
        }
        if (r.newCreditLyd > 0.005) {
            item {
                QuestionCard(
                    question = "كم بعنا بالدين؟",
                    answer = formatLyd(r.newCreditLyd),
                    note = "لم يُدفع بعد",
                )
            }
        }
        r.grossProfitLyd?.let { profit ->
            item {
                QuestionCard(
                    question = "كم ربحنا؟",
                    answer = formatLyd(profit),
                    tone = if (profit >= 0.0) Tone.Good else Tone.Bad,
                    note = "الربح = ثمن البيع − تكلفة البضاعة",
                )
            }
        }
        r.expensesLyd?.let { spent ->
            item {
                QuestionCard(
                    question = "كم صرفنا؟",
                    answer = formatLyd(spent),
                    note = r.netAfterExpensesLyd?.let { "يبقى بعد المصروفات: ${formatLyd(it)}" },
                )
            }
        }
        item { TopProductsCard(r.topProducts) }
        if (debts) item { DebtorsCard(r.outstandingDebtLyd, r.topDebtors) }
        item { LowStockCard(r.lowStockCount, r.lowStockItems) }
    }
}

@Composable
private fun QuestionCard(question: String, answer: String, tone: Tone = Tone.Neutral, note: String? = null) {
    SectionCard {
        Text(question, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            answer,
            style = MaterialTheme.typography.headlineMedium,
            color = if (tone == Tone.Neutral) MaterialTheme.colorScheme.onSurface else toneColor(tone),
        )
        note?.let { Text(it, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

@Composable
private fun TopProductsCard(top: List<ReportTopProduct>) {
    SectionCard {
        Text("ما الأكثر مبيعاً؟", style = MaterialTheme.typography.titleLarge)
        if (top.isEmpty()) {
            Text("لم يُبع شيء في هذه الفترة", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val max = top.maxOfOrNull { it.revenueLyd }?.takeIf { it > 0.0 } ?: 1.0
        top.forEach { p ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(p.name, style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f), maxLines = 1)
                    Text(formatLyd(p.revenueLyd), style = MaterialTheme.typography.titleSmall)
                }
                SimpleBar(fraction = (p.revenueLyd / max).toFloat(), color = Shop.tones.accent)
                Text("بيع منه ${formatQty(p.quantity)}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun DebtorsCard(total: Double, debtors: List<ReportDebtor>) {
    SectionCard {
        Text("من عليه ديون؟", style = MaterialTheme.typography.titleLarge)
        if (total <= 0.005) {
            Text("لا أحد عليه دين", style = MaterialTheme.typography.titleMedium, color = Shop.tones.good)
            return@SectionCard
        }
        MoneyLine("مجموع الديون على الزبائن", formatLyd(total), big = true)
        debtors.forEach { d ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(d.name, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f), maxLines = 1)
                Text(formatLyd(d.debtLyd), style = MaterialTheme.typography.titleSmall, color = Shop.tones.accent)
            }
        }
    }
}

@Composable
private fun LowStockCard(count: Int, items: List<ReportLowStock>) {
    SectionCard {
        Text("ما الذي قارب على النفاد؟", style = MaterialTheme.typography.titleLarge)
        if (count == 0) {
            Text("كل الأصناف متوفرة", style = MaterialTheme.typography.titleMedium, color = Shop.tones.good)
            return@SectionCard
        }
        Text(
            if (count == 1) "صنف واحد تحت الحد الأدنى" else "$count صنف تحت الحد الأدنى",
            style = MaterialTheme.typography.titleMedium,
            color = Shop.tones.warn,
        )
        items.forEach { p ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(p.name, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f), maxLines = 1)
                StockPill(stock = p.stock, minStock = p.minStock, unit = p.unit)
            }
        }
    }
}
