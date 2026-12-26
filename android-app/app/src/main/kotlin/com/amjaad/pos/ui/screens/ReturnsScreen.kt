package com.amjaad.pos.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.amjaad.pos.data.InvoiceItemLine
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.tasks.ReturnsUiState
import com.amjaad.pos.ui.tasks.ReturnsViewModel
import com.amjaad.pos.ui.theme.Shop

@Composable
fun ReturnsScreen(vm: ReturnsViewModel, onHome: () -> Unit, onChanged: () -> Unit) {
    val state by vm.state.collectAsStateWithLifecycle()
    val page by vm.history.page.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) {
        // coming back after a finished return starts a fresh one
        if (vm.state.value.result != null) vm.startOver() else vm.load()
    }
    ReturnsContent(
        state = state.copy(
            search = page.query, invoices = page.rows,
            isLoading = state.isLoading || page.loading, error = state.error ?: page.error,
        ),
        onSearch = vm.history::search,
        onMore = if (page.hasMore && !page.loading) vm.history::more else null,
        onOpenInvoice = vm::openInvoice,
        onChangeQty = vm::changeQty,
        onSetQty = vm::setQty,
        onReturnEverything = vm::returnEverything,
        onBack = vm::backToList,
        onSubmit = { vm.submit(onChanged) },
        onStartOver = vm::startOver,
        onHome = onHome,
        onDismissError = { vm.clearError(); vm.history.dismissError() },
    )
}

@Composable
fun ReturnsContent(
    state: ReturnsUiState,
    onSearch: (String) -> Unit,
    onOpenInvoice: (Int) -> Unit,
    onChangeQty: (Int, Double) -> Unit,
    onSetQty: (Int, Double) -> Unit,
    onReturnEverything: () -> Unit,
    onBack: () -> Unit,
    onSubmit: () -> Unit,
    onStartOver: () -> Unit,
    onHome: () -> Unit,
    onDismissError: () -> Unit,
    onMore: (() -> Unit)? = null,
) {
    var confirmOpen by remember { mutableStateOf(false) }
    var typingLine by remember { mutableStateOf<InvoiceItemLine?>(null) }
    val result = state.result
    val invoice = state.invoice

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        state.error?.let { msg -> item { ErrorBanner(msg, onDismissError) } }

        when {
            result != null -> item {
                val offDebt = result.valueLyd - result.refundLyd
                DonePanel(
                    title = "رجعت البضاعة إلى المخزون",
                    lines = buildList {
                        add("قيمة المرتجع: ${formatLyd(result.valueLyd)}" to Tone.Neutral)
                        if (result.refundLyd > 0.005) add("أعد للزبون نقداً: ${formatLyd(result.refundLyd)}" to Tone.Warn)
                        if (offDebt > 0.005) add("نقص من دين الزبون: ${formatLyd(offDebt)}" to Tone.Good)
                    },
                ) {
                    BigButton(text = "إرجاع من فاتورة أخرى", onClick = onStartOver)
                    BigOutlineButton(text = "الرئيسية", onClick = onHome)
                }
            }

            invoice != null -> {
                item {
                    SectionCard {
                        Text("فاتورة رقم ${invoice.id}", style = MaterialTheme.typography.headlineSmall)
                        Text(
                            "${invoice.customerName} — ${shortDateTime(invoice.createdAt)}",
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        MoneyLine("قيمة الفاتورة", formatLyd(invoice.totalLyd))
                        Text("اختر ما أرجعه الزبون، ثم اضغط «أرجع البضاعة».", style = MaterialTheme.typography.bodyLarge)
                        BigOutlineButton(
                            text = "الزبون أرجع كل شيء",
                            onClick = onReturnEverything,
                            enabled = invoice.items.any { it.returnableQuantity > 0.0 },
                        )
                    }
                }
                items(invoice.items, key = { "line${it.id}" }) { line ->
                    val qty = state.returnQty[line.id] ?: 0.0
                    SectionCard(borderColor = if (qty > 0.0) Shop.tones.warn else MaterialTheme.colorScheme.outline) {
                        Text(line.productName, style = MaterialTheme.typography.titleMedium)
                        val pack = if (line.containedUnits > 1.0) " (العبوة ${formatQty(line.containedUnits)})" else ""
                        Text(
                            "اشترى ${formatQty(line.quantity)} ${line.displayUnit}$pack — ${formatLyd(line.unitPriceLyd)} للواحدة",
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (line.returnedQuantity > 0.0) {
                            Text(
                                "أُرجع منه سابقاً: ${formatQty(line.returnedQuantity)}",
                                style = MaterialTheme.typography.bodyLarge,
                                color = Shop.tones.warn,
                            )
                        }
                        if (line.returnableQuantity <= 0.0) {
                            StatusPill("أُرجع بالكامل", Tone.Neutral)
                        } else {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("يُرجع الآن:", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                                QuantityStepper(
                                    value = qty,
                                    onMinus = { onChangeQty(line.id, -1.0) },
                                    onPlus = { onChangeQty(line.id, 1.0) },
                                    minusEnabled = qty > 0.0,
                                    plusEnabled = qty < line.returnableQuantity,
                                    onValueClick = { typingLine = line },
                                )
                            }
                        }
                    }
                }
                item {
                    SectionCard {
                        MoneyLine("قيمة المرتجع", formatLyd(state.returnValueLyd), big = true)
                        BigButton(
                            text = "أرجع البضاعة",
                            onClick = { confirmOpen = true },
                            enabled = state.selectedLineCount > 0,
                            loading = state.isSubmitting,
                            color = Shop.tones.warn,
                        )
                        BigOutlineButton(text = "اختر فاتورة أخرى", onClick = onBack)
                    }
                }
            }

            else -> {
                item { Text("من أي فاتورة يُرجع الزبون؟", style = MaterialTheme.typography.titleLarge) }
                item { BigSearchField(value = state.search, onValueChange = onSearch, placeholder = "رقم الفاتورة أو اسم الزبون") }
                if (state.isLoading && state.invoices.isEmpty()) {
                    item { LoadingRow() }
                } else if (state.shownInvoices.isEmpty()) {
                    item { EmptyHint("لا توجد فواتير مطابقة") }
                }
                items(state.shownInvoices, key = { "inv${it.id}" }) { inv ->
                    InvoiceRow(inv = inv, onClick = { onOpenInvoice(inv.id) })
                }
                if (onMore != null) item { BigOutlineButton("عرض فواتير أقدم", onClick = onMore) }
            }
        }
    }

    if (confirmOpen) {
        AlertDialog(
            onDismissRequest = { confirmOpen = false },
            title = { Text("تأكيد الإرجاع", style = MaterialTheme.typography.headlineSmall) },
            text = {
                Text(
                    "ترجع ${state.selectedLineCount} من الأصناف بقيمة ${formatLyd(state.returnValueLyd)} إلى المخزون. هل أنت متأكد؟",
                    style = MaterialTheme.typography.bodyLarge,
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        confirmOpen = false
                        onSubmit()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Shop.tones.warn),
                    modifier = Modifier.height(52.dp),
                ) { Text("نعم، أرجعها", style = MaterialTheme.typography.titleSmall, color = Color.White) }
            },
            dismissButton = {
                TextButton(onClick = { confirmOpen = false }, modifier = Modifier.height(52.dp)) {
                    Text("لا", style = MaterialTheme.typography.titleSmall)
                }
            },
        )
    }

    typingLine?.let { line ->
        var text by remember(line.id) { mutableStateOf(formatQty(state.returnQty[line.id] ?: 0.0)) }
        val parsed = parseAmount(text)
        AlertDialog(
            onDismissRequest = { typingLine = null },
            title = { Text(line.productName, style = MaterialTheme.typography.headlineSmall) },
            text = {
                BigAmountField(
                    value = text,
                    onValueChange = { text = it },
                    label = "الكمية المُرجعة (حتى ${formatQty(line.returnableQuantity)})",
                    suffix = line.displayUnit,
                    maxDecimals = 3,
                    isError = parsed != null && parsed > line.returnableQuantity,
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        onSetQty(line.id, parsed ?: 0.0)
                        typingLine = null
                    },
                    enabled = parsed == null || parsed <= line.returnableQuantity,
                    colors = ButtonDefaults.buttonColors(containerColor = Shop.tones.action),
                    modifier = Modifier.height(52.dp),
                ) { Text("طبّق", style = MaterialTheme.typography.titleSmall, color = Color.White) }
            },
            dismissButton = {
                TextButton(onClick = { typingLine = null }, modifier = Modifier.height(52.dp)) {
                    Text("إلغاء", style = MaterialTheme.typography.titleSmall)
                }
            },
        )
    }
}

@Composable
fun LoadingRow() {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 28.dp),
        contentAlignment = Alignment.Center,
    ) {
        CircularProgressIndicator(modifier = Modifier.size(40.dp), strokeWidth = 4.dp)
    }
}
