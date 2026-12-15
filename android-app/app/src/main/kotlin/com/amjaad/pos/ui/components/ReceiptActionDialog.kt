package com.amjaad.pos.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.amjaad.pos.data.InvoiceDetail
import com.amjaad.pos.ui.formatLyd
import com.amjaad.pos.ui.theme.EmeraldPrimary
import com.amjaad.pos.ui.theme.MarineNavy
import com.amjaad.pos.ui.theme.SkyInfo

@Composable
fun ReceiptActionDialog(
    invoice: InvoiceDetail,
    isPrinting: Boolean,
    btPrinterName: String,
    onPrintCounter: () -> Unit,
    onPrintBluetooth: () -> Unit,
    onShareWhatsApp: () -> Unit,
    onDismiss: () -> Unit,
    changeLyd: Double? = null,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = RoundedCornerShape(22.dp),
        title = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(Icons.Default.CheckCircle, contentDescription = null, tint = EmeraldPrimary)
                Text("فاتورة #${invoice.id}", fontWeight = FontWeight.ExtraBold)
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (changeLyd != null && changeLyd > 0.005) {
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = com.amjaad.pos.ui.theme.Shop.tones.good.copy(alpha = 0.12f),
                        border = BorderStroke(1.5.dp, com.amjaad.pos.ui.theme.Shop.tones.good),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Text("أعد للزبون الباقي", style = MaterialTheme.typography.titleMedium)
                            Text(
                                formatLyd(changeLyd),
                                style = MaterialTheme.typography.headlineMedium,
                                color = com.amjaad.pos.ui.theme.Shop.tones.good,
                            )
                        }
                    }
                }
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("العميل:", style = MaterialTheme.typography.bodySmall)
                            Text(invoice.customerName.ifBlank { "زبون عادي" }, fontWeight = FontWeight.Bold)
                        }
                        if (invoice.discountLyd > 0.005) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("قبل الخصم:", style = MaterialTheme.typography.bodySmall)
                                Text(formatLyd(invoice.totalLyd + invoice.discountLyd), fontWeight = FontWeight.Medium)
                            }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("الخصم:", style = MaterialTheme.typography.bodySmall, color = Color(0xFFDC2626))
                                Text("-${formatLyd(invoice.discountLyd)}", fontWeight = FontWeight.Bold, color = Color(0xFFDC2626))
                            }
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("الإجمالي:", style = MaterialTheme.typography.bodySmall)
                            Text(formatLyd(invoice.totalLyd), fontWeight = FontWeight.ExtraBold, color = EmeraldPrimary)
                        }
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("المدفوع:", style = MaterialTheme.typography.bodySmall)
                            Text(formatLyd(invoice.paidLyd), fontWeight = FontWeight.Bold)
                        }
                    }
                }

                Text(
                    "اختر طريقة طباعة أو إرسال الفاتورة:",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                )

                // 1. Shop Counter Printer
                Button(
                    onClick = onPrintCounter,
                    enabled = !isPrinting,
                    colors = ButtonDefaults.buttonColors(containerColor = MarineNavy),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth().height(56.dp),
                ) {
                    Icon(Icons.Default.Print, contentDescription = null, tint = Color.White)
                    Spacer(Modifier.width(8.dp))
                    Text("طباعة في طابعة الكاشير بالمحل", color = Color.White, fontWeight = FontWeight.Bold)
                }

                // 2. Portable Bluetooth Printer
                Button(
                    onClick = onPrintBluetooth,
                    enabled = !isPrinting,
                    colors = ButtonDefaults.buttonColors(containerColor = EmeraldPrimary),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth().height(56.dp),
                ) {
                    Icon(Icons.Default.Bluetooth, contentDescription = null, tint = Color.White)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = if (btPrinterName.isNotBlank()) "بلوتوث ($btPrinterName)" else "طباعة بلوتوث محمولة",
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                    )
                }

                // 3. WhatsApp Share
                OutlinedButton(
                    onClick = onShareWhatsApp,
                    enabled = !isPrinting,
                    border = BorderStroke(1.5.dp, SkyInfo),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth().height(56.dp),
                ) {
                    Icon(Icons.Default.Share, contentDescription = null, tint = SkyInfo)
                    Spacer(Modifier.width(8.dp))
                    Text("إرسال الفاتورة عبر واتساب", color = SkyInfo, fontWeight = FontWeight.Bold)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("إغلاق", fontWeight = FontWeight.Bold)
            }
        },
    )
}
