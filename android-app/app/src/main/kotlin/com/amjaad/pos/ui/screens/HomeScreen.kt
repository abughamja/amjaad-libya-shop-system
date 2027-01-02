package com.amjaad.pos.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ReceiptLong
import androidx.compose.material.icons.automirrored.outlined.Redo
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.MonetizationOn
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.amjaad.pos.data.Access
import com.amjaad.pos.data.CustomerItem
import com.amjaad.pos.network.ConnectionMode
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.CoveredAmount
import com.amjaad.pos.ui.components.FitText
import com.amjaad.pos.ui.components.HeroCard
import com.amjaad.pos.ui.components.HeroGlass
import com.amjaad.pos.ui.components.ListRow
import com.amjaad.pos.ui.components.RoundButton
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.formatMoney
import com.amjaad.pos.ui.theme.Shop
import java.util.Locale

/** Every task the phone can do, the word under its button, and who may open it. (In Arabic, Redo turns round and points back.) */
enum class AppScreen(val title: String, val label: String, val icon: ImageVector, val opens: (Access) -> Boolean) {
    Home("الرئيسية", "الرئيسية", Icons.Outlined.Storefront, { true }),
    Sell("بيع", "بيع", Icons.Outlined.ShoppingCart, { it.sell }),
    Payment("قبض دفعة", "قبض دفعة", Icons.Outlined.Payments, { it.collect }),
    Returns("إرجاع بضاعة", "راجع", Icons.AutoMirrored.Outlined.Redo, { it.giveBack }),
    StockCount("جرد بالكاميرا", "جرد", Icons.Outlined.QrCodeScanner, { it.countStock }),
    Invoices("الفواتير والأصناف", "الفواتير", Icons.AutoMirrored.Outlined.ReceiptLong, { it.seeInvoices || it.seeItems }),
    Reports("التقارير", "التقارير", Icons.Outlined.BarChart, { it.seeToday }),
    Live("المحل الآن", "المحل الآن", Icons.Outlined.Storefront, { it.seeToday }),
    Settings("الإعدادات", "الإعدادات", Icons.Outlined.Settings, { true }),
    Debts("ديون الزبائن", "الديون", Icons.Outlined.Payments, { it.seeDebts }),
}

private val TASKS = AppScreen.entries - AppScreen.Home - AppScreen.Debts

@Composable
fun HomeScreen(
    state: MainUiState,
    dark: Boolean,
    onOpen: (AppScreen) -> Unit,
    onPickDebtor: (CustomerItem) -> Unit,
    onPeriod: (String) -> Unit,
    onToggleAmounts: () -> Unit,
    onToggleTheme: () -> Unit,
    onEditRate: () -> Unit,
) {
    val access = state.access
    val tasks = TASKS.filter { it.opens(access) }
    // Without the day's numbers the card carries the dollar and the person's main job
    val mainJob = if (access.seeToday) null else tasks.firstOrNull { it != AppScreen.Settings }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 18.dp)
            .padding(top = 8.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Greeting(state, dark, onOpenSettings = { onOpen(AppScreen.Settings) }, onToggleTheme)
        if (state.connectionMode == ConnectionMode.DISCONNECTED && !state.isRefreshing) {
            ListRow(onClick = null) {
                Text("لا يوجد اتصال بكمبيوتر المحل. تجري إعادة المحاولة.", style = MaterialTheme.typography.bodyMedium, color = Shop.tones.warn)
            }
        }
        if (access.seeToday) {
            DayCard(state, onPeriod, onToggleAmounts)
            DollarRow(state.overview.usdExchangeRate, onEditRate.takeIf { access.changeRate })
        } else {
            DollarCard(state.overview.usdExchangeRate, onEditRate.takeIf { access.changeRate }, mainJob, onOpen)
        }

        (tasks - listOfNotNull(mainJob).toSet()).chunked(4).forEach { row ->
            Row(modifier = Modifier.fillMaxWidth()) {
                row.forEach { TaskButton(it, { onOpen(it) }, Modifier.weight(1f)) }
                repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }

        val debtors = state.debtors
        if (access.seeDebts && debtors.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("زبائن عليهم دين", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                TextButton(onClick = { onOpen(AppScreen.Debts) }) {
                    Text("عرض الكل", style = MaterialTheme.typography.titleSmall, color = Shop.tones.accent)
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                debtors.take(3).forEach { c -> DebtorRow(c, state.hideAmounts, { onPickDebtor(c) }.takeIf { access.collect }) }
            }
        }
    }
}

@Composable
private fun Greeting(state: MainUiState, dark: Boolean, onOpenSettings: () -> Unit, onToggleTheme: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box {
            Surface(onClick = onOpenSettings, shape = CircleShape, color = Shop.tones.action, modifier = Modifier.size(54.dp)) {
                Box(contentAlignment = Alignment.Center) {
                    Text(state.username.trim().take(1).uppercase(Locale.ROOT), style = MaterialTheme.typography.headlineSmall, color = Color.White)
                }
            }
            val connected = state.connectionMode != ConnectionMode.DISCONNECTED
            Surface(
                shape = CircleShape,
                color = if (connected) Color(0xFF22C55E) else Shop.tones.warn,
                border = androidx.compose.foundation.BorderStroke(2.5.dp, MaterialTheme.colorScheme.background),
                modifier = Modifier.size(16.dp).align(Alignment.BottomEnd),
            ) {}
        }
        Column(modifier = Modifier.weight(1f)) {
            Text("مرحباً بعودتك", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(state.username, style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        RoundButton(
            if (dark) Icons.Outlined.LightMode else Icons.Outlined.DarkMode,
            if (dark) "المظهر النهاري" else "المظهر الليلي",
            onToggleTheme,
        )
    }
}

/** The orange card of users who may see the day: what customers owe, and the sales and money of the period. */
@Composable
private fun DayCard(state: MainUiState, onPeriod: (String) -> Unit, onToggleAmounts: () -> Unit) {
    val access = state.access
    val report = state.homeReport
    val hide = state.hideAmounts
    HeroCard {
        Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(if (access.seeDebts) "إجمالي الديون" else "المبيعات", style = MaterialTheme.typography.titleMedium)
                    BigMoney(if (access.seeDebts) state.debtors.sumOf { it.totalDebt } else report?.netSalesLyd, hide)
                }
                RoundButton(
                    if (hide) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                    if (hide) "إظهار المبالغ" else "إخفاء المبالغ",
                    onToggleAmounts, color = HeroGlass, tint = Color.White,
                )
            }
            if (access.seePeriods) PeriodSwitch(state.homePeriod, onPeriod)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (access.seeDebts) MoneyBox(Icons.AutoMirrored.Outlined.ReceiptLong, "المبيعات", report?.netSalesLyd?.let(::formatMoney), hide, Modifier.weight(1f))
                else MoneyBox(Icons.AutoMirrored.Outlined.ReceiptLong, "الفواتير", report?.invoiceCount?.toString(), hide, Modifier.weight(1f))
                MoneyBox(Icons.Outlined.Payments, "المقبوض", report?.collectedLyd?.let(::formatMoney), hide, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun PeriodSwitch(selected: String, onSelect: (String) -> Unit) {
    Surface(shape = CircleShape, color = HeroGlass) {
        Row(modifier = Modifier.padding(5.dp)) {
            listOf("today" to "اليوم", "month" to "هذا الشهر").forEach { (id, label) ->
                val on = id == selected
                Surface(
                    onClick = { onSelect(id) },
                    shape = CircleShape,
                    color = if (on) Color.White else Color.Transparent,
                    contentColor = if (on) Color(0xFF1B1A19) else Color.White,
                    modifier = Modifier.weight(1f).height(46.dp).semantics { role = Role.Tab; this.selected = on },
                ) {
                    Box(contentAlignment = Alignment.Center) { Text(label, style = MaterialTheme.typography.titleSmall) }
                }
            }
        }
    }
}

@Composable
private fun MoneyBox(icon: ImageVector, label: String, value: String?, hide: Boolean, modifier: Modifier) {
    Surface(shape = RoundedCornerShape(20.dp), color = HeroGlass, contentColor = Color.White, modifier = modifier) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(24.dp))
            Column {
                Text(label, style = MaterialTheme.typography.bodySmall)
                if (hide) CoveredAmount(7.dp, Modifier.padding(vertical = 9.dp))
                else FitText(value ?: "—", MaterialTheme.typography.titleMedium)
            }
        }
    }
}

/** A large amount with a small «د.ل». */
@Composable
fun BigMoney(amount: Double?, hide: Boolean = false, style: TextStyle = MaterialTheme.typography.displaySmall) {
    if (hide) return CoveredAmount(14.dp, Modifier.padding(vertical = 18.dp), count = 6)
    FitText(
        buildAnnotatedString {
            append(amount?.let(::formatMoney) ?: "—")
            if (amount != null) withStyle(SpanStyle(fontSize = 0.55.em)) { append(" د.ل") }
        },
        style,
    )
}

@Composable
private fun DollarRow(rate: Double, onEdit: (() -> Unit)?) {
    ListRow(onClick = onEdit) {
        Icon(Icons.Outlined.MonetizationOn, contentDescription = null, tint = Shop.tones.accent, modifier = Modifier.size(26.dp))
        Text("سعر الدولار", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        FitText(formatLyd(rate), MaterialTheme.typography.titleLarge, Modifier.weight(1f))
        if (onEdit != null) ChangeWord(Shop.tones.accent)
    }
}

@Composable
private fun ChangeWord(color: Color) {
    Icon(Icons.Outlined.Edit, contentDescription = null, tint = color, modifier = Modifier.size(18.dp))
    Text("تغيير", style = MaterialTheme.typography.titleSmall, color = color)
}

/** The orange card of users without the day's numbers: the dollar, and a button for their main job. */
@Composable
private fun DollarCard(rate: Double, onEdit: (() -> Unit)?, job: AppScreen?, onOpen: (AppScreen) -> Unit) {
    HeroCard {
        Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("سعر الدولار الآن", style = MaterialTheme.typography.titleMedium)
                    BigMoney(rate, style = MaterialTheme.typography.displayMedium)
                }
                if (onEdit != null) RoundButton(Icons.Outlined.Edit, "تغيير سعر الدولار", onEdit, color = HeroGlass, tint = Color.White)
            }
            if (job != null) {
                Surface(
                    onClick = { onOpen(job) },
                    shape = CircleShape,
                    color = Color.White,
                    contentColor = Color(0xFF1B1A19),
                    modifier = Modifier.fillMaxWidth().height(60.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally)) {
                        Icon(job.icon, contentDescription = null, modifier = Modifier.size(26.dp))
                        Text(if (job == AppScreen.Sell) "ابدأ البيع" else job.title, style = MaterialTheme.typography.titleMedium)
                    }
                }
            }
        }
    }
}

@Composable
private fun TaskButton(task: AppScreen, onClick: () -> Unit, modifier: Modifier) {
    Surface(onClick = onClick, color = Color.Transparent, shape = RoundedCornerShape(24.dp), modifier = modifier) {
        Column(
            modifier = Modifier.padding(vertical = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Surface(shape = CircleShape, color = Shop.field, modifier = Modifier.size(66.dp)) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(task.icon, contentDescription = null, tint = Shop.tones.accent, modifier = Modifier.size(29.dp))
                }
            }
            FitText(task.label, MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onBackground, textAlign = TextAlign.Center)
        }
    }
}

/** One customer and what they owe; pressing it opens the payment page for users who may collect. */
@Composable
fun DebtorRow(customer: CustomerItem, hide: Boolean, onClick: (() -> Unit)?) {
    ListRow(onClick = onClick) {
        Column(modifier = Modifier.weight(1f)) {
            Text(customer.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            customer.phone?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (hide) CoveredAmount(7.dp, color = Shop.tones.accent)
        else Text(formatLyd(customer.totalDebt), style = MaterialTheme.typography.titleMedium, color = Shop.tones.accent, maxLines = 1, softWrap = false)
    }
}
