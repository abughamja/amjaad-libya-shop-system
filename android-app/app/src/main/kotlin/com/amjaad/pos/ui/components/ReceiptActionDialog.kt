package com.amjaad.pos.ui.components

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Bluetooth
import androidx.compose.material.icons.outlined.Print
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.amjaad.pos.data.InvoiceDetail
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.screens.BigMoney

/** A finished sale or an invoice from the list: what was paid, and where to send the paper. */
@Composable
fun ReceiptActionDialog(
    invoice: InvoiceDetail,
    isPrinting: Boolean,
    btPrinterName: String,
    /** The printer at the shop's counter belongs to people who sell. */
    canPrintAtCounter: Boolean,
    onPrintCounter: () -> Unit,
    onPrintBluetooth: () -> Unit,
    onShareWhatsApp: () -> Unit,
    onDismiss: () -> Unit,
    changeLyd: Double? = null,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.background,
        shape = RoundedCornerShape(30.dp),
        title = { Text(if (invoice.type == "Proforma") "عرض سعر رقم ${invoice.id}" else "فاتورة رقم ${invoice.id}", style = MaterialTheme.typography.headlineSmall) },
        text = {
            Column(modifier = Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (changeLyd != null && changeLyd > 0.005) {
                    HeroCard(wheel = 96.dp) {
                        Column(modifier = Modifier.padding(18.dp)) {
                            Text("أعد للزبون الباقي", style = MaterialTheme.typography.titleMedium)
                            BigMoney(changeLyd)
                        }
                    }
                }
                SectionCard {
                    Text(invoice.customerName.ifBlank { "زبون عام" }, style = MaterialTheme.typography.titleMedium)
                    if (invoice.discountLyd > 0.005) {
                        MoneyLine("قبل الخصم", formatLyd(invoice.totalLyd + invoice.discountLyd))
                        MoneyLine("الخصم", formatLyd(invoice.discountLyd))
                    }
                    MoneyLine("الإجمالي", formatLyd(invoice.totalLyd))
                    MoneyLine("المدفوع", formatLyd(invoice.paidLyd))
                }
                if (canPrintAtCounter) BigButton(text = "اطبع في المحل", icon = Icons.Outlined.Print, onClick = onPrintCounter, enabled = !isPrinting)
                BigOutlineButton(
                    text = if (btPrinterName.isNotBlank()) "اطبع على $btPrinterName" else "اطبع بالبلوتوث",
                    icon = Icons.Outlined.Bluetooth,
                    onClick = onPrintBluetooth,
                    enabled = !isPrinting,
                )
                BigOutlineButton(text = "أرسل بالواتساب", icon = Icons.Outlined.Share, onClick = onShareWhatsApp, enabled = !isPrinting)
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.height(48.dp)) { Text("إغلاق", style = MaterialTheme.typography.titleSmall) }
        },
    )
}
