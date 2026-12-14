package com.amjaad.pos.printing

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import com.amjaad.pos.data.InvoiceDetail
import java.util.Locale

object ReceiptBitmapRenderer {
    fun render(
        invoice: InvoiceDetail,
        shopName: String,
        shopPhone: String,
        shopAddress: String,
        footerNote: String,
        widthMm: Int = 80,
    ): Bitmap {
        val widthPx = if (widthMm <= 58) 384 else 576
        val pad = 16
        val contentWidth = widthPx - (pad * 2)
        val scale = if (widthMm <= 58) 0.85f else 1.0f

        val linesText = buildString {
            appendLine(shopName.ifBlank { "أمجاد للمبيعات" })
            if (shopPhone.isNotBlank()) appendLine("هاتف: $shopPhone")
            if (shopAddress.isNotBlank()) appendLine(shopAddress)
            appendLine("--------------------------------")
            appendLine("فاتورة مبيعات #${invoice.id}")
            appendLine("العميل: ${invoice.customerName.ifBlank { "زبون عادي" }}")
            appendLine("طريقة الدفع: ${paymentArabic(invoice.paymentMethod)}")
            if (invoice.createdBy.isNotBlank()) appendLine("البائع: ${invoice.createdBy}")
            appendLine("--------------------------------")
            for (item in invoice.items) {
                val qtyStr = if (item.quantity % 1.0 == 0.0) {
                    item.quantity.toInt().toString()
                } else {
                    String.format(Locale.US, "%.2f", item.quantity)
                }
                val lineTotal = String.format(Locale.US, "%.2f", item.quantity * item.unitPriceLyd)
                val unitTag = if (item.containedUnits > 1.0) " (عبوة)" else ""
                appendLine("${item.productName}$unitTag")
                appendLine("  الكمية: $qtyStr × ${String.format(Locale.US, "%.2f", item.unitPriceLyd)} = $lineTotal د.ل")
            }
            appendLine("--------------------------------")
            if (invoice.discountLyd > 0.005) {
                val subtotalBefore = invoice.totalLyd + invoice.discountLyd
                appendLine("المجموع قبل الخصم: ${String.format(Locale.US, "%.2f", subtotalBefore)} د.ل")
                appendLine("الخصم: -${String.format(Locale.US, "%.2f", invoice.discountLyd)} د.ل")
                appendLine("الإجمالي النهائي: ${String.format(Locale.US, "%.2f", invoice.totalLyd)} د.ل")
            } else {
                appendLine("الإجمالي: ${String.format(Locale.US, "%.2f", invoice.totalLyd)} د.ل")
            }
            appendLine("المدفوع: ${String.format(Locale.US, "%.2f", invoice.paidLyd)} د.ل")
            val rem = (invoice.totalLyd - invoice.paidLyd).coerceAtLeast(0.0)
            if (rem > 0.01) {
                appendLine("المتبقي (آجل): ${String.format(Locale.US, "%.2f", rem)} د.ل")
            }
            if (footerNote.isNotBlank()) {
                appendLine("--------------------------------")
                appendLine(footerNote)
            }
        }

        val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.BLACK
            textSize = 23f * scale
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }

        val staticLayout = StaticLayout.Builder
            .obtain(linesText, 0, linesText.length, textPaint, contentWidth)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setTextDirection(TextDirectionHeuristics.RTL)
            .setLineSpacing(6f, 1.05f)
            .build()

        val totalHeight = (staticLayout.height + pad * 2 + 24).coerceAtLeast(180)
        val bmp = Bitmap.createBitmap(widthPx, totalHeight, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(Color.WHITE)

        canvas.save()
        canvas.translate(pad.toFloat(), pad.toFloat())
        staticLayout.draw(canvas)
        canvas.restore()

        return bmp
    }

    private fun paymentArabic(method: String): String = when (method.uppercase()) {
        "CASH" -> "نقدي"
        "CARD" -> "بطاقة / تداول"
        "TRANSFER" -> "حوالة"
        "CREDIT" -> "آجل (ذمم)"
        "MULTI" -> "دفع متعدد"
        else -> method
    }
}
