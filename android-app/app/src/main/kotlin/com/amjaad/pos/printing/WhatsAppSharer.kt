package com.amjaad.pos.printing

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import androidx.core.content.FileProvider
import com.amjaad.pos.data.InvoiceDetail
import java.io.File
import java.io.FileOutputStream
import java.util.Locale

object WhatsAppSharer {
    fun shareInvoice(
        context: Context,
        invoice: InvoiceDetail,
        shopName: String,
        bitmap: Bitmap,
    ) {
        val dir = File(context.cacheDir, "receipts").apply { mkdirs() }
        val file = File(dir, "amjaad_invoice_${invoice.id}.png")
        FileOutputStream(file).use { out ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        }

        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file,
        )

        val caption = buildString {
            appendLine("*$shopName*")
            appendLine("فاتورة رقم #${invoice.id}")
            appendLine("العميل: ${invoice.customerName.ifBlank { "زبون عادي" }}")
            if (invoice.discountLyd > 0.005) {
                val sub = invoice.totalLyd + invoice.discountLyd
                appendLine("المجموع قبل الخصم: ${String.format(Locale.US, "%.2f", sub)} د.ل")
                appendLine("الخصم: -${String.format(Locale.US, "%.2f", invoice.discountLyd)} د.ل")
                appendLine("الإجمالي النهائي: ${String.format(Locale.US, "%.2f", invoice.totalLyd)} د.ل")
            } else {
                appendLine("الإجمالي: ${String.format(Locale.US, "%.2f", invoice.totalLyd)} د.ل")
            }
            appendLine("المدفوع: ${String.format(Locale.US, "%.2f", invoice.paidLyd)} د.ل")
        }

        val waPackages = listOf("com.whatsapp", "com.whatsapp.w4b")
        val pm = context.packageManager
        val installedWa = waPackages.firstOrNull { pkg ->
            runCatching { pm.getPackageInfo(pkg, 0) }.isSuccess
        }

        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_TEXT, caption)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            if (installedWa != null) setPackage(installedWa)
        }

        val chooser = if (installedWa != null) {
            intent
        } else {
            Intent.createChooser(intent, "إرسال الفاتورة عبر واتساب / مشاركة")
        }
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(chooser)
    }
}
