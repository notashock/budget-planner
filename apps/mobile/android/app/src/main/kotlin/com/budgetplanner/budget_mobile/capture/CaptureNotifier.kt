package com.budgetplanner.budget_mobile.capture

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import com.budgetplanner.budget_mobile.MainActivity
import com.budgetplanner.budget_mobile.R
import java.text.NumberFormat
import java.util.Locale

/**
 * The "log this ₹450 debit?" prompt (plan section D). Two category buttons and
 * an "Other…" reply box; tapping the body opens the app's inbox. Lock screen
 * shows only "New bank transaction" (C-24), and the buttons need an unlock on
 * Android 12+ (on older versions [CaptureActionReceiver] checks the keyguard).
 * Nothing here opens an activity, vibrates long, or goes full screen (rule 4–5).
 */
object CaptureNotifier {
    // High importance: every prompt floats over the screen as a heads-up popup.
    private const val CHANNEL = "capture_prompts"
    private const val CHANNEL_QUIET = "capture_prompts_quiet"
    private const val GROUP = "capture"
    private const val SUMMARY_ID = 41_000
    private const val ID_BASE = 42_000

    const val KEY_REPLY = "capture_reply"

    fun notificationId(itemId: Long): Int = ID_BASE + (itemId % 1_000_000).toInt()

    fun canNotify(context: Context): Boolean =
        (Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            NotificationManagerCompat.from(context).areNotificationsEnabled()

    private fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, "Bank SMS transactions", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "A popup asking how to log each debit or credit your bank just sent you"
                    lockscreenVisibility = NotificationCompat.VISIBILITY_PRIVATE
                },
            )
        }
        if (nm.getNotificationChannel(CHANNEL_QUIET) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_QUIET, "Bank SMS transactions (quiet)", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "The same popups without sound or vibration, when quiet mode is on"
                    lockscreenVisibility = NotificationCompat.VISIBILITY_PRIVATE
                    setSound(null, null)
                    enableVibration(false)
                },
            )
        }
    }

    fun money(amount: Long, currency: String): String {
        val whole = amount / 100
        val paise = amount % 100
        val grouped = if (currency == "INR") indian(whole) else NumberFormat.getIntegerInstance(Locale.US).format(whole)
        val tail = if (paise == 0L) "" else ".%02d".format(Locale.ROOT, paise)
        return if (currency == "INR") "₹$grouped$tail" else "$currency $grouped$tail"
    }

    /** 120000 -> "1,20,000" (Indian grouping). */
    private fun indian(n: Long): String {
        val s = n.toString()
        if (s.length <= 3) return s
        val last3 = s.takeLast(3)
        val rest = s.dropLast(3).reversed().chunked(2).joinToString(",").reversed()
        return "$rest,$last3"
    }

    private fun openApp(context: Context, itemId: Long?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .setAction(ACTION_OPEN_INBOX)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            context,
            itemId?.toInt() ?: 0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun action(context: Context, action: String, itemId: Long, requestCode: Int, extra: Intent.() -> Unit = {}): PendingIntent {
        val intent = Intent(context, CaptureActionReceiver::class.java)
            .setAction(action)
            .putExtra(CaptureActionReceiver.EXTRA_ITEM, itemId)
            .apply(extra)
        // RemoteInput needs a mutable PendingIntent to receive the typed text.
        val mutability = if (action == CaptureActionReceiver.ACTION_REPLY && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_MUTABLE
        } else {
            PendingIntent.FLAG_IMMUTABLE
        }
        return PendingIntent.getBroadcast(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutability)
    }

    /** Title and line for one detection: "₹450 debit · SWIGGY", "HDFC Bank ··1234". */
    fun describe(context: Context, item: CapturedItem): Pair<String, String> {
        val p = item.payload
        val amount = money(p.optLong("amount"), p.optString("currency", "INR"))
        val dir = if (p.optString("direction") == "debit") "debit" else "credit"
        val who = p.optString("suggestedNote", "").ifEmpty { p.optString("counterparty", "") }
        val title = if (who.isNotEmpty()) "$amount $dir · $who" else "$amount $dir"
        val bankName = item.bankCode?.let { CaptureConfig.get(context).directory().byCode(it)?.name } ?: item.sender
        val last4 = p.optString("last4", "")
        val line = if (last4.isNotEmpty()) "$bankName ··$last4" else bankName
        return title to line
    }

    private fun base(context: Context, itemId: Long?): NotificationCompat.Builder {
        ensureChannels(context)
        val channel = if (CaptureConfig.get(context).silent) CHANNEL_QUIET else CHANNEL
        val public = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_capture)
            .setContentTitle("New bank transaction")
            .setContentText("Unlock to log it")
            .build()
        return NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_capture)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setGroup(GROUP)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setContentIntent(openApp(context, itemId))
    }

    fun showDetection(context: Context, item: CapturedItem, note: String? = null) {
        if (!canNotify(context)) return
        val config = CaptureConfig.get(context)
        val (title, line) = describe(context, item)
        val debit = item.payload.optString("direction") == "debit"
        val reversal = item.payload.optBoolean("isReversal", false)
        val buttons = when {
            // The category the server learned for this payment comes first, once it has answered
            debit -> (listOf(item.payload.optString("suggestedCategory", "")) + config.quickCategories)
                .filter { it.isNotEmpty() }.distinctBy { it.lowercase() }
            reversal -> listOf("Refund", "Income")
            else -> listOf("Income", "Refund")
        }
        val rc = (item.id * 8).toInt()
        // Charged in another currency: the server needs the rupee amount, so it's logged from the app's inbox.
        val foreign = item.payload.optString("currency", "INR") != "INR"
        val repeat = item.payload.optJSONObject("possibleRepeat")
        val repeatNote = repeat?.let {
            val ago = it.optLong("minutesAgo")
            val whenText = if (ago < 1) "under a minute ago" else "$ago min ago"
            val at = it.optString("counterparty", "").let { c -> if (c.isNotEmpty()) " at $c" else "" }
            "Looks like a repeat of the same amount$at $whenText. Log it as a separate payment?"
        }
        val hint = when {
            repeatNote != null -> repeatNote
            foreign -> "$line · open to log it in rupees"
            !AlertLocation.has(item.payload) && item.state != CaptureStore.STATE_LOCATING -> "$line · open to add a place and log it"
            else -> "$line · tap a category to log it"
        }
        val b = base(context, item.id)
            .setContentTitle(title)
            .setContentText(note ?: hint)
            .setStyle(NotificationCompat.BigTextStyle().bigText(listOfNotNull(note, repeatNote, line, item.payload.optString("snippet")).joinToString("\n")))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
        if (foreign) {
            post(context, notificationId(item.id), b)
            return
        }
        buttons.take(2).forEachIndexed { i, label ->
            val pi = action(context, CaptureActionReceiver.ACTION_CATEGORY, item.id, rc + i) {
                putExtra(CaptureActionReceiver.EXTRA_CATEGORY, label)
            }
            b.addAction(NotificationCompat.Action.Builder(0, label, pi).setAuthenticationRequired(true).build())
        }
        if (repeat != null) {
            // Third button: the user says it's the same payment, so nothing is logged.
            b.addAction(
                NotificationCompat.Action.Builder(0, "Same payment", action(context, CaptureActionReceiver.ACTION_REPEAT, item.id, rc + 5))
                    .setAuthenticationRequired(true)
                    .build(),
            )
            post(context, notificationId(item.id), b)
            return
        }
        val reply = RemoteInput.Builder(KEY_REPLY).setLabel("Category or note, or \"ignore\"").build()
        b.addAction(
            NotificationCompat.Action.Builder(0, "Other…", action(context, CaptureActionReceiver.ACTION_REPLY, item.id, rc + 2))
                .addRemoteInput(reply)
                .setAllowGeneratedReplies(false)
                .setAuthenticationRequired(true)
                .build(),
        )
        post(context, notificationId(item.id), b)
    }

    /** Redraws a prompt that is still waiting; one the user swiped away or answered stays gone. */
    fun refreshDetection(context: Context, item: CapturedItem) {
        if (item.kind != CaptureStore.KIND_TXN || item.answerState != null) return
        val showing = NotificationManagerCompat.from(context).activeNotifications.any { it.id == notificationId(item.id) }
        if (showing) showDetection(context, item)
    }

    fun showNewBank(context: Context, item: CapturedItem) {
        if (!canNotify(context)) return
        val last4 = item.payload.optString("last4", "")
        val rc = (item.id * 8).toInt()
        val b = base(context, item.id)
            .setContentTitle("New bank found: ${CaptureConfig.get(context).directory().byCode(item.payload.optString("namedBank", ""))?.name ?: item.sender}")
            .setContentText(if (last4.isNotEmpty()) "A/c ··$last4 · track its transactions?" else "Track its transactions?")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .addAction(
                NotificationCompat.Action.Builder(0, "Track", action(context, CaptureActionReceiver.ACTION_TRACK_BANK, item.id, rc + 3))
                    .setAuthenticationRequired(true).build(),
            )
            .addAction(
                NotificationCompat.Action.Builder(0, "Ignore", action(context, CaptureActionReceiver.ACTION_IGNORE_BANK, item.id, rc + 4))
                    .setAuthenticationRequired(true).build(),
            )
        post(context, notificationId(item.id), b)
    }

    /** "Logged as Food ✓", gone after 2 seconds. */
    fun showDone(context: Context, itemId: Long, text: String) {
        if (!canNotify(context)) return
        val b = base(context, itemId)
            .setContentTitle(text)
            .setSilent(true)
            .setTimeoutAfter(2_000)
        post(context, notificationId(itemId), b, summary = false)
    }

    fun cancel(context: Context, itemId: Long) {
        NotificationManagerCompat.from(context).cancel(notificationId(itemId))
    }

    fun cancelAll(context: Context) {
        val nm = NotificationManagerCompat.from(context)
        for (n in nm.activeNotifications) if (n.id == SUMMARY_ID || n.id >= ID_BASE) nm.cancel(n.id)
    }

    @SuppressLint("MissingPermission") // canNotify() checked by every caller
    private fun post(context: Context, id: Int, b: NotificationCompat.Builder, summary: Boolean = true) {
        val nm = NotificationManagerCompat.from(context)
        try {
            nm.notify(id, b.build())
            if (!summary) return
            // C-25: several waiting prompts fold under one summary.
            val waiting = nm.activeNotifications.count { it.id >= ID_BASE && it.id != id } + 1
            if (waiting > 1) {
                ensureChannels(context)
                val channel = if (CaptureConfig.get(context).silent) CHANNEL_QUIET else CHANNEL
                nm.notify(
                    SUMMARY_ID,
                    NotificationCompat.Builder(context, channel)
                        .setSmallIcon(R.drawable.ic_stat_capture)
                        .setContentTitle("$waiting bank transactions to log")
                        .setStyle(NotificationCompat.InboxStyle().setSummaryText("Bank SMS"))
                        .setGroup(GROUP)
                        .setGroupSummary(true)
                        .setSilent(true)
                        .setAutoCancel(true)
                        .setContentIntent(openApp(context, null))
                        .build(),
                )
            }
        } catch (_: SecurityException) {
            // Notification permission withdrawn between the check and the post: the item still waits in the inbox.
        }
    }

    const val ACTION_OPEN_INBOX = "com.budgetplanner.budget_mobile.OPEN_CAPTURE_INBOX"
}
