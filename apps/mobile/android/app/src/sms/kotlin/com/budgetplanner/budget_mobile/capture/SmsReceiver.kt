package com.budgetplanner.budget_mobile.capture

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import android.provider.Telephony
import java.util.concurrent.Executors

/**
 * SMS_RECEIVED (plan section 3a, rule 2). Personal numbers and non-bank
 * headers return at once; bank messages go to [CapturePipeline] on a
 * background thread through goAsync(), so the main thread never parses,
 * writes or posts anything. The prompt shows first; the phone's location is
 * looked for after it, within the time Android gives a broadcast. No network here.
 */
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val parts = try {
            Telephony.Sms.Intents.getMessagesFromIntent(intent)
        } catch (_: Exception) {
            null
        } ?: return

        // A long alert arrives in several parts: join them per sender.
        val messages = LinkedHashMap<String, Pair<StringBuilder, Long>>()
        for (part in parts) {
            if (part == null) continue
            val address = part.originatingAddress ?: continue
            val header = AlertParser.normalizeSender(address)
            if (header.isEmpty() || AlertParser.isPersonalNumber(header)) continue
            val entry = messages.getOrPut(address) { StringBuilder() to part.timestampMillis }
            entry.first.append(part.messageBody ?: "")
        }
        if (messages.isEmpty()) return

        val pending = goAsync()
        val deadline = SystemClock.elapsedRealtime() + AlertLocation.WAIT_MS
        worker.execute {
            val app = context.applicationContext
            val toLocate = ArrayList<Long>()
            try {
                if (!CaptureConfig.get(app).canCapture) return@execute
                for ((address, entry) in messages) {
                    CapturePipeline.onMessage(app, address, entry.first.toString(), entry.second).locateId?.let { toLocate.add(it) }
                }
            } catch (_: Exception) {
                // Never crash the receiver over one odd message; the catch-up scan sees it again.
            } finally {
                CapturePipeline.locate(app, toLocate, deadline) { pending.finish() }
            }
        }
    }

    companion object {
        private val worker = Executors.newSingleThreadExecutor()
    }
}
