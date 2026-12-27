package com.amjaad.pos.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.amjaad.pos.ui.theme.Shop
import java.util.Locale

/** What a status word means; each meaning always has the same colour. */
enum class Tone { Good, Bad, Warn, Info, Neutral }

@Composable
fun toneColor(tone: Tone): Color = when (tone) {
    Tone.Good -> Shop.tones.good
    Tone.Bad -> Shop.tones.bad
    Tone.Warn -> Shop.tones.warn
    Tone.Info -> Shop.tones.action
    Tone.Neutral -> MaterialTheme.colorScheme.onSurfaceVariant
}

/** Top of every task screen: a large "الرئيسية" button and the screen name. */
@Composable
fun ScreenHeader(
    title: String,
    onHome: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(color = MaterialTheme.colorScheme.surface, modifier = modifier.fillMaxWidth()) {
        Column(modifier = Modifier.statusBarsPadding()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                OutlinedButton(
                    onClick = onHome,
                    shape = RoundedCornerShape(14.dp),
                    border = BorderStroke(1.5.dp, MaterialTheme.colorScheme.outline),
                    contentPadding = PaddingValues(horizontal = 14.dp),
                    modifier = Modifier.height(52.dp),
                ) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("الرئيسية", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurface)
                }
                Text(
                    text = title,
                    style = MaterialTheme.typography.headlineSmall,
                    maxLines = 1,
                    modifier = Modifier.weight(1f),
                )
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outline)
        }
    }
}

/** The main action on a screen: tall, coloured, impossible to miss. */
@Composable
fun BigButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    color: Color = Shop.tones.action,
    enabled: Boolean = true,
    loading: Boolean = false,
    icon: ImageVector? = null,
    height: Dp = 64.dp,
) {
    Button(
        onClick = onClick,
        enabled = enabled && !loading,
        shape = RoundedCornerShape(18.dp),
        colors = ButtonDefaults.buttonColors(containerColor = color, contentColor = Color.White),
        modifier = modifier
            .fillMaxWidth()
            .height(height),
    ) {
        if (loading) {
            CircularProgressIndicator(modifier = Modifier.size(26.dp), strokeWidth = 3.dp, color = Color.White)
        } else {
            if (icon != null) {
                Icon(icon, contentDescription = null, modifier = Modifier.size(26.dp))
                Spacer(Modifier.width(10.dp))
            }
            Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.Center)
        }
    }
}

/** A secondary action next to a [BigButton]. */
@Composable
fun BigOutlineButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: ImageVector? = null,
    height: Dp = 58.dp,
) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(2.dp, MaterialTheme.colorScheme.outline),
        modifier = modifier
            .fillMaxWidth()
            .height(height),
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(24.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurface, textAlign = TextAlign.Center)
    }
}

/** A word with a colour, e.g. "مدفوعة" in green or "نفد" in red. */
@Composable
fun StatusPill(text: String, tone: Tone, modifier: Modifier = Modifier) {
    val c = toneColor(tone)
    Surface(shape = RoundedCornerShape(50), color = c.copy(alpha = 0.14f), modifier = modifier) {
        Text(
            text = text,
            color = c,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.ExtraBold,
            maxLines = 1,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
        )
    }
}

@Composable
fun SectionCard(
    modifier: Modifier = Modifier,
    borderColor: Color = MaterialTheme.colorScheme.outline,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(20.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, borderColor),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content,
        )
    }
}

/**
 * Keeps only a number: Arabic-Indic digits become 0-9 and "," or "٫" become a decimal point.
 * A point counts only straight after a digit (or at the very start), so "7 د.ل" stays 7.
 */
fun sanitizeAmountInput(raw: String, maxDecimals: Int = 3): String {
    val sb = StringBuilder()
    var dotSeen = false
    var decimals = 0
    var prevWasDigit = false
    for ((i, ch) in raw.withIndex()) {
        val digit = when (ch) {
            in '0'..'9' -> ch
            in Char(0x0660)..Char(0x0669) -> '0' + (ch - Char(0x0660))
            in Char(0x06F0)..Char(0x06F9) -> '0' + (ch - Char(0x06F0))
            else -> null
        }
        if (digit != null) {
            prevWasDigit = true
            if (dotSeen) {
                if (decimals >= maxDecimals) continue
                decimals++
            }
            sb.append(digit)
            continue
        }
        val isPoint = ch == '.' || ch == ',' || ch == Char(0x066B)
        if (isPoint && !dotSeen && maxDecimals > 0 && (prevWasDigit || i == 0)) {
            if (sb.isEmpty()) sb.append('0')
            sb.append('.')
            dotSeen = true
        }
        prevWasDigit = false
    }
    return sb.toString()
}

fun parseAmount(text: String): Double? = text.trim().takeIf { it.isNotEmpty() }?.toDoubleOrNull()

/** Shows 3 not 3.0, and 2.5 not 2.500. */
fun formatQty(q: Double): String =
    if (q % 1.0 == 0.0) q.toLong().toString()
    else String.format(Locale.US, "%.3f", q).trimEnd('0').trimEnd('.')

/** A big money / number box: the number is the largest thing on the line. */
@Composable
fun BigAmountField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    suffix: String = "د.ل",
    maxDecimals: Int = 2,
    isError: Boolean = false,
    supportingText: String? = null,
) {
    OutlinedTextField(
        value = value,
        onValueChange = { onValueChange(sanitizeAmountInput(it, maxDecimals)) },
        label = { Text(label, style = MaterialTheme.typography.bodyLarge) },
        textStyle = MaterialTheme.typography.headlineMedium,
        suffix = if (suffix.isNotEmpty()) {
            { Text(suffix, style = MaterialTheme.typography.titleMedium) }
        } else null,
        supportingText = supportingText?.let { { Text(it, style = MaterialTheme.typography.bodyMedium) } },
        isError = isError,
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
        shape = RoundedCornerShape(16.dp),
        modifier = modifier.fillMaxWidth(),
    )
}

@Composable
fun BigSearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    val focus = LocalFocusManager.current
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        placeholder = { Text(placeholder, style = MaterialTheme.typography.bodyLarge, maxLines = 1) },
        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, modifier = Modifier.size(26.dp)) },
        trailingIcon = if (value.isEmpty()) null else {
            {
                IconButton(onClick = { onValueChange("") }) {
                    Icon(Icons.Default.Close, contentDescription = "مسح البحث", modifier = Modifier.size(26.dp))
                }
            }
        },
        textStyle = MaterialTheme.typography.bodyLarge,
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
        shape = RoundedCornerShape(16.dp),
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 60.dp),
    )
}

/**
 * Large choice buttons laid out in rows of [columns], e.g. نقداً / بطاقة / حوالة / دين.
 * [options] are (value, label) pairs.
 */
@Composable
fun ChoiceGrid(
    options: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    columns: Int = 2,
    height: Dp = 56.dp,
) {
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        options.chunked(columns).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                row.forEach { (value, label) ->
                    val isOn = value == selected
                    Surface(
                        onClick = { onSelect(value) },
                        shape = RoundedCornerShape(14.dp),
                        color = if (isOn) Shop.tones.action else MaterialTheme.colorScheme.surface,
                        border = BorderStroke(if (isOn) 0.dp else 1.5.dp, MaterialTheme.colorScheme.outline),
                        modifier = Modifier
                            .weight(1f)
                            .height(height),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                label,
                                style = MaterialTheme.typography.titleSmall,
                                color = if (isOn) Color.White else MaterialTheme.colorScheme.onSurface,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** − number + with finger-sized buttons. */
@Composable
fun QuantityStepper(
    value: Double,
    onMinus: () -> Unit,
    onPlus: () -> Unit,
    modifier: Modifier = Modifier,
    minusEnabled: Boolean = true,
    plusEnabled: Boolean = true,
    onValueClick: (() -> Unit)? = null,
) {
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
        StepButton(icon = Icons.Default.Remove, description = "أنقص", enabled = minusEnabled, onClick = onMinus)
        Surface(
            onClick = { onValueClick?.invoke() },
            enabled = onValueClick != null,
            color = Color.Transparent,
            modifier = Modifier.widthIn(min = 56.dp),
        ) {
            Text(
                formatQty(value),
                style = MaterialTheme.typography.headlineSmall,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = 8.dp),
            )
        }
        StepButton(icon = Icons.Default.Add, description = "زِد", enabled = plusEnabled, onClick = onPlus)
    }
}

@Composable
private fun StepButton(icon: ImageVector, description: String, enabled: Boolean, onClick: () -> Unit) {
    FilledTonalIconButton(
        onClick = onClick,
        enabled = enabled,
        shape = CircleShape,
        modifier = Modifier.size(52.dp),
    ) {
        Icon(icon, contentDescription = description, modifier = Modifier.size(28.dp))
    }
}

/** "المطلوب ....... 125.00 د.ل" */
@Composable
fun MoneyLine(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    tone: Tone = Tone.Neutral,
    big: Boolean = false,
) {
    Row(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // the amount never wraps; a long label does
        Text(
            label,
            style = if (big) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        Text(
            value,
            style = if (big) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.titleMedium,
            color = if (tone == Tone.Neutral) MaterialTheme.colorScheme.onSurface else toneColor(tone),
            fontWeight = FontWeight.ExtraBold,
            maxLines = 1,
            softWrap = false,
        )
    }
}

/** Big confirmation shown when a task is finished. */
@Composable
fun DonePanel(
    title: String,
    modifier: Modifier = Modifier,
    lines: List<Pair<String, Tone>> = emptyList(),
    content: @Composable ColumnScope.() -> Unit = {},
) {
    SectionCard(modifier = modifier, borderColor = Shop.tones.good.copy(alpha = 0.5f)) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
            Icon(
                Icons.Default.CheckCircle,
                contentDescription = null,
                tint = Shop.tones.good,
                modifier = Modifier.size(72.dp),
            )
            Spacer(Modifier.height(8.dp))
            Text(title, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
            lines.forEach { (text, tone) ->
                Spacer(Modifier.height(6.dp))
                Text(
                    text,
                    style = MaterialTheme.typography.titleLarge,
                    color = if (tone == Tone.Neutral) MaterialTheme.colorScheme.onSurface else toneColor(tone),
                    textAlign = TextAlign.Center,
                )
            }
        }
        content()
    }
}

@Composable
fun ErrorBanner(text: String, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val c = Shop.tones.bad
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = c.copy(alpha = 0.12f),
        border = BorderStroke(1.5.dp, c),
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.ErrorOutline, contentDescription = null, tint = c, modifier = Modifier.size(26.dp))
            Spacer(Modifier.width(10.dp))
            Text(text, color = c, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            TextButton(onClick = onDismiss) { Text("حسناً", style = MaterialTheme.typography.titleSmall) }
        }
    }
}

@Composable
fun EmptyHint(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.bodyLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
        modifier = modifier
            .fillMaxWidth()
            .padding(vertical = 28.dp, horizontal = 16.dp),
    )
}

/** Stock in words: نفد / قليل / متوفر. */
@Composable
fun StockPill(stock: Double, minStock: Double, unit: String) {
    when {
        stock <= 0.0 -> StatusPill("نفد", Tone.Bad)
        stock <= minStock -> StatusPill("قليل: ${formatQty(stock)} $unit", Tone.Warn)
        else -> StatusPill("متوفر: ${formatQty(stock)} $unit", Tone.Good)
    }
}

fun paymentMethodWord(method: String): String = when (method.uppercase(Locale.US)) {
    "CASH" -> "نقداً"
    "CARD", "BANK_CARD" -> "بطاقة"
    "TRANSFER", "BANK_TRANSFER", "BANK" -> "حوالة"
    "CERTIFIED_CHECK" -> "صك"
    "CREDIT" -> "دين"
    "SPLIT" -> "دفع مجزأ"
    else -> method
}

/** Invoice status as a coloured word. */
fun invoiceStatusWord(status: String, type: String): Pair<String, Tone> = when {
    type == "Proforma" -> "عرض سعر" to Tone.Info
    status == "PAID" -> "مدفوعة" to Tone.Good
    status == "PARTIAL" -> "مدفوعة جزئياً" to Tone.Warn
    status == "UNPAID" -> "غير مدفوعة" to Tone.Bad
    status == "RETURNED" -> "مُرجعة" to Tone.Neutral
    else -> status to Tone.Neutral
}

/** "15/12  10:20" in the phone's time zone, from the server's UTC ISO time. */
fun shortDateTime(iso: String): String = runCatching {
    val t = java.time.Instant.parse(iso).atZone(java.time.ZoneId.systemDefault())
    String.format(Locale.US, "%d/%d  %02d:%02d", t.dayOfMonth, t.monthValue, t.hour, t.minute)
}.getOrElse { iso.take(10) }

/** One invoice in a list: number, customer, time, amount and its status as a coloured word. */
@Composable
fun InvoiceRow(inv: com.amjaad.pos.data.InvoiceSummary, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        modifier = modifier.fillMaxWidth(),
    ) {
        Row(modifier = Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("فاتورة رقم ${inv.id}", style = MaterialTheme.typography.titleMedium)
                Text(
                    inv.customerName?.takeIf { it.isNotBlank() } ?: "زبون عام",
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                )
                Text(
                    "${shortDateTime(inv.createdAt)} — ${paymentMethodWord(inv.paymentMethod)}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    "${String.format(Locale.US, "%.2f", inv.totalLyd)} د.ل",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.ExtraBold,
                )
                val (word, tone) = invoiceStatusWord(inv.status, inv.type)
                StatusPill(word, tone)
            }
        }
    }
}

/** A plain filled bar (0..1) that starts from the reading side. */
@Composable
fun SimpleBar(fraction: Float, color: Color, modifier: Modifier = Modifier, height: Dp = 10.dp) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(50))
            .background(color.copy(alpha = 0.14f)),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction.coerceIn(0f, 1f))
                .fillMaxHeight()
                .clip(RoundedCornerShape(50))
                .background(color),
        )
    }
}

/** "2026-12-01" -> "1/12/2026", kept left to right inside Arabic text. */
fun dayLabel(isoDay: String): String {
    val parts = isoDay.split("-")
    if (parts.size != 3) return isoDay
    val (y, m, d) = parts
    // 0x2066 / 0x2069 (LRI / PDI) keep the date left to right
    return "${Char(0x2066)}${d.toIntOrNull() ?: d}/${m.toIntOrNull() ?: m}/$y${Char(0x2069)}"
}
