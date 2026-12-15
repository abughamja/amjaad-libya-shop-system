package com.amjaad.pos.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.amjaad.pos.data.StocktakeItem
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.tasks.StockCountUiState
import com.amjaad.pos.ui.tasks.StockCountViewModel
import com.amjaad.pos.ui.theme.Shop
import kotlin.math.abs

@Composable
fun StockCountScreen(vm: StockCountViewModel, isOwner: Boolean, onHome: () -> Unit, onChanged: () -> Unit) {
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load() }
    StockCountContent(
        state = state,
        isOwner = isOwner,
        onStart = vm::startNew,
        onOpen = vm::openSession,
        onClose = vm::closeSession,
        onScan = vm::onScan,
        onSearch = vm::setSearch,
        onSelect = vm::selectItem,
        onCountText = vm::setCountText,
        onBump = vm::bump,
        onSave = vm::saveCount,
        onCancel = vm::cancelCurrent,
        onRequestApply = vm::requestApply,
        onDismissApply = vm::dismissApply,
        onConfirmApply = { vm.confirmApply(onChanged) },
        onHome = onHome,
        onDismissError = vm::clearError,
    )
}

@Composable
fun StockCountContent(
    state: StockCountUiState,
    isOwner: Boolean,
    onStart: (Int) -> Unit,
    onOpen: (Int) -> Unit,
    onClose: () -> Unit,
    onScan: (String) -> Unit,
    onSearch: (String) -> Unit,
    onSelect: (StocktakeItem) -> Unit,
    onCountText: (String) -> Unit,
    onBump: (Double) -> Unit,
    onSave: () -> Unit,
    onCancel: () -> Unit,
    onRequestApply: () -> Unit,
    onDismissApply: () -> Unit,
    onConfirmApply: () -> Unit,
    onHome: () -> Unit,
    onDismissError: () -> Unit,
) {
    val session = state.session
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        state.error?.let { msg -> item { ErrorBanner(msg, onDismissError) } }

        if (session == null) {
            // Choose or start a count
            item {
                SectionCard {
                    Text("عدّ البضاعة بالكاميرا", style = MaterialTheme.typography.headlineSmall)
                    Text(
                        "١. ابدأ جرداً جديداً\n٢. امسح باركود الصنف\n٣. اكتب كم موجود فعلاً واضغط «احفظ العدد»",
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
            }
            val warehouses = state.activeWarehouses
            if (warehouses.size <= 1) {
                item {
                    BigButton(
                        text = "ابدأ جرداً جديداً",
                        onClick = { onStart(warehouses.firstOrNull()?.id ?: 1) },
                        loading = state.isLoading,
                    )
                }
            } else {
                item { Text("أين ستعدّ؟", style = MaterialTheme.typography.titleLarge) }
                items(warehouses, key = { "wh${it.id}" }) { w ->
                    BigOutlineButton(text = "ابدأ جرد: ${w.name}", onClick = { onStart(w.id) }, enabled = !state.isLoading)
                }
            }
            if (state.openSessions.isNotEmpty()) {
                item { Text("جرد لم يكتمل بعد", style = MaterialTheme.typography.titleLarge) }
                items(state.openSessions, key = { "s${it.id}" }) { s ->
                    SectionCard {
                        Text(s.title, style = MaterialTheme.typography.titleMedium)
                        Text(
                            "${s.warehouseName} — عُدّ ${s.countedItemsCount} من ${s.totalItemsCount} صنف",
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        BigButton(text = "أكمل هذا الجرد", onClick = { onOpen(s.id) }, height = 58.dp)
                    }
                }
            }
            return@LazyColumn
        }

        val applied = state.appliedMessage
        if (applied != null) {
            item {
                DonePanel(title = "تم اعتماد الجرد", lines = listOf(applied to Tone.Neutral)) {
                    BigButton(text = "الرئيسية", onClick = onHome)
                    BigOutlineButton(text = "قائمة الجرد", onClick = onClose)
                }
            }
            return@LazyColumn
        }

        // Progress of this count
        item {
            SectionCard {
                Text(session.title, style = MaterialTheme.typography.titleMedium)
                Text(session.warehouseName, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                val total = session.totalItemsCount.coerceAtLeast(1)
                SimpleBar(fraction = session.countedItemsCount.toFloat() / total, color = Shop.tones.action, height = 14.dp)
                Text(
                    "عُدّ ${session.countedItemsCount} من ${session.totalItemsCount} صنف",
                    style = MaterialTheme.typography.titleSmall,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    StatusPill("مطابق ${session.matchedItemsCount}", Tone.Good)
                    StatusPill("ناقص ${session.shortageItemsCount}", Tone.Bad)
                    StatusPill("زائد ${session.surplusItemsCount}", Tone.Warn)
                }
            }
        }

        state.lastSaved?.let { saved -> item { SavedCountCard(saved) } }

        val current = state.current
        if (current != null) {
            item {
                SectionCard(borderColor = Shop.tones.action) {
                    Text(current.productName, style = MaterialTheme.typography.headlineSmall)
                    current.barcode?.takeIf { it.isNotBlank() }?.let {
                        Text("باركود: $it", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text("كم ${current.unit} موجودة فعلاً على الرف وفي المخزن؟", style = MaterialTheme.typography.titleMedium)
                    BigAmountField(
                        value = state.countText,
                        onValueChange = onCountText,
                        label = "العدد",
                        suffix = current.unit,
                        maxDecimals = 3,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        listOf(-1.0 to "−1", 1.0 to "+1", 10.0 to "+10").forEach { (delta, label) ->
                            OutlinedButton(
                                onClick = { onBump(delta) },
                                shape = RoundedCornerShape(14.dp),
                                border = BorderStroke(1.5.dp, MaterialTheme.colorScheme.outline),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(56.dp),
                            ) {
                                // "+10" not "10+": signed numbers read left to right even in Arabic
                                Text(
                                    label,
                                    style = MaterialTheme.typography.titleMedium.copy(textDirection = TextDirection.Ltr),
                                    color = MaterialTheme.colorScheme.onSurface,
                                )
                            }
                        }
                    }
                    BigButton(
                        text = "احفظ العدد",
                        onClick = onSave,
                        color = Shop.tones.good,
                        loading = state.isSaving,
                        enabled = state.countText.isNotBlank(),
                    )
                    BigOutlineButton(text = "إلغاء", onClick = onCancel)
                }
            }
        } else {
            item {
                SectionCard {
                    Text("امسح باركود الصنف", style = MaterialTheme.typography.titleMedium)
                    CameraBarcodeScanner(hintText = "وجّه الكاميرا على باركود الصنف", onCodeScanned = onScan)
                    BigSearchField(value = state.search, onValueChange = onSearch, placeholder = "أو ابحث باسم الصنف")
                }
            }
            items(state.searchResults, key = { "it${it.id}" }) {
                Surface(
                    onClick = { onSelect(it) },
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(modifier = Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(it.productName, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                        val counted = it.countedStock
                        if (it.counted && counted != null) StatusPill("عُدّ: ${formatQty(counted)}", Tone.Info)
                        else StatusPill("لم يُعدّ", Tone.Neutral)
                    }
                }
            }
        }

        item {
            SectionCard {
                if (isOwner) {
                    BigButton(
                        text = "انتهيت — اعتمد الجرد",
                        onClick = onRequestApply,
                        enabled = session.countedItemsCount > 0 && current == null,
                        loading = state.isSaving && current == null,
                        color = Shop.tones.good,
                    )
                } else {
                    Text(
                        "عند الانتهاء يعتمد المدير الجرد من الكمبيوتر أو من هاتفه، وعندها يتعدّل المخزون.",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                BigOutlineButton(text = "رجوع لقائمة الجرد", onClick = onClose)
            }
        }
    }

    if (state.showApplyConfirm && session != null) {
        val notCounted = session.totalItemsCount - session.countedItemsCount
        AlertDialog(
            onDismissRequest = onDismissApply,
            title = { Text("اعتماد الجرد", style = MaterialTheme.typography.headlineSmall) },
            text = {
                Text(
                    "سيتغيّر المخزون لـ ${session.changedItemsCount} صنف ليطابق ما عددته." +
                        (if (notCounted > 0) "\nالأصناف التي لم تُعدّ ($notCounted) تبقى كما هي." else "") +
                        "\nلا يمكن التراجع بعد الاعتماد.",
                    style = MaterialTheme.typography.bodyLarge,
                )
            },
            confirmButton = {
                Button(
                    onClick = onConfirmApply,
                    colors = ButtonDefaults.buttonColors(containerColor = Shop.tones.good),
                    modifier = Modifier.height(52.dp),
                ) { Text("نعم، اعتمد", style = MaterialTheme.typography.titleSmall, color = Color.White) }
            },
            dismissButton = {
                TextButton(onClick = onDismissApply, modifier = Modifier.height(52.dp)) {
                    Text("ليس الآن", style = MaterialTheme.typography.titleSmall)
                }
            },
        )
    }
}

@Composable
private fun SavedCountCard(saved: StocktakeItem) {
    SectionCard(borderColor = Shop.tones.good.copy(alpha = 0.5f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.CheckCircle, contentDescription = null, tint = Shop.tones.good, modifier = Modifier.size(34.dp))
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text("حُفظ: ${saved.productName}", style = MaterialTheme.typography.titleMedium)
                Text("العدد: ${formatQty(saved.countedStock ?: 0.0)} ${saved.unit}", style = MaterialTheme.typography.bodyLarge)
            }
            val diff = saved.difference
            when {
                abs(diff) < 0.0001 -> StatusPill("مطابق", Tone.Good)
                diff < 0 -> StatusPill("ناقص ${formatQty(-diff)}", Tone.Bad)
                else -> StatusPill("زائد ${formatQty(diff)}", Tone.Warn)
            }
        }
    }
}
