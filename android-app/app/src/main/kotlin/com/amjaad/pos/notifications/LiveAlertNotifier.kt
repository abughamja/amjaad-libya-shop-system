package com.amjaad.pos.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.amjaad.pos.MainActivity
import com.amjaad.pos.data.LiveShopEvent

class LiveAlertNotifier(private val context: Context) {
    private val channelId = "amjaad_live_alerts"

    init {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            channelId,
            "تنبيهات أمجاد المباشرة",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "تنبيهات الفواتير المحذوفة، الخصومات، ونواقص المخزون لحظة بلحظة"
        }
        manager.createNotificationChannel(channel)
    }

    fun maybeNotify(event: LiveShopEvent) {
        val important = event.severity == "critical" ||
            event.severity == "warning" ||
            event.type.contains("invoice_created")
        if (!important) return

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val title = when (event.severity) {
            "critical" -> "تنبيه عاجل: ${event.title}"
            "warning" -> "تنبيه: ${event.title}"
            else -> event.title
        }

        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(event.description)
            .setStyle(NotificationCompat.BigTextStyle().bigText(event.description))
            .setPriority(if (event.severity == "critical") NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()

        runCatching {
            NotificationManagerCompat.from(context).notify(event.id.takeIf { it > 0 } ?: System.currentTimeMillis().toInt(), notification)
        }
    }
}
