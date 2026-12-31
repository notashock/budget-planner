package com.budgetplanner.budget_mobile.capture

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import androidx.core.app.RemoteInput
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Notification buttons land here, never in an activity (plan rule 4): write the
 * answer to the native queue, swap the prompt for "Logged as Food ✓", and let
 * [CaptureSendWorker] send it. No Flutter engine, no network on this thread.
 */
class CaptureActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val itemId = intent.getLongExtra(EXTRA_ITEM, -1L)
        if (itemId < 0) return
        val pending = goAsync()
        worker.execute {
            try {
                handle(context.applicationContext, intent, itemId)
            } finally {
                pending.finish()
            }
        }
    }

    private fun handle(context: Context, intent: Intent, itemId: Long) {
        val store = CaptureStore.get(context)
        val item = store.get(itemId)
        if (item == null || item.owner != CaptureConfig.get(context).owner) {
            CaptureNotifier.cancel(context, itemId) // another user's, or already cleaned up
            return
        }

        // Android 11 and older can't require an unlock for a button: nothing is logged from a locked phone (C-24).
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
            if (keyguard.isKeyguardLocked) {
                if (item.kind == CaptureStore.KIND_NEW_BANK) {
                    CaptureNotifier.showNewBank(context, item)
                } else {
                    CaptureNotifier.showDetection(context, item, note = "Unlock your phone, then tap again")
                }
                return
            }
        }

        when (intent.action) {
            ACTION_TRACK_BANK -> {
                CaptureNotifier.cancel(context, itemId)
                CapturePipeline.trackNewBank(context, itemId)
            }
            ACTION_IGNORE_BANK -> {
                CapturePipeline.ignoreNewBank(context, itemId)
                CaptureNotifier.showDone(context, itemId, "${item.sender} won't be read again")
            }
            ACTION_REPEAT -> {
                val ignore = JSONObject().put("ignore", true).put("reason", "repeat")
                if (item.answerState == null) {
                    CaptureStore.get(context).setAnswer(item.id, ignore)
                    CaptureSendWorker.enqueue(context)
                }
                CaptureNotifier.showDone(context, item.id, "Not logged: same payment")
            }
            ACTION_CATEGORY -> {
                val label = intent.getStringExtra(EXTRA_CATEGORY) ?: return
                answer(context, item, answerFor(item, label, null))
            }
            ACTION_REPLY -> {
                val typed = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(CaptureNotifier.KEY_REPLY)?.toString()?.trim()
                if (typed.isNullOrEmpty()) {
                    CaptureNotifier.showDetection(context, item)
                    return
                }
                answer(context, item, ReplyReader.read(item, typed, CaptureConfig.get(context).knownCategories))
            }
        }
    }

    private fun answer(context: Context, stored: CapturedItem, answer: JSONObject) {
        val item = if (answer.optBoolean("ignore")) stored else withPlace(context, stored)
        if (item.answerState != null) {
            CaptureNotifier.showDone(context, item.id, "Already logged ✓")
            return
        }
        // Every spend and income carries a place: the spot from when the SMS came in.
        // Without one, the app asks for it (tapping the prompt opens the inbox).
        if (!answer.optBoolean("ignore") && !AlertLocation.has(item.payload)) {
            CaptureNotifier.showDetection(context, item, note = "Add a place: tap here to log it in the app")
            return
        }
        CaptureStore.get(context).setAnswer(item.id, answer)
        val text = if (answer.optBoolean("ignore")) "Ignored" else "Logged as ${answer.optString("category")} ✓"
        CaptureNotifier.showDone(context, item.id, text)
        CaptureSendWorker.enqueue(context)
    }

    /** Tapped within seconds of the SMS: give the search for a place time to finish. */
    private fun withPlace(context: Context, stored: CapturedItem): CapturedItem {
        if (stored.state != CaptureStore.STATE_LOCATING) return stored
        CaptureNotifier.showDetection(context, stored, note = "Getting your location…")
        val until = SystemClock.elapsedRealtime() + AlertLocation.WAIT_MS
        var item = stored
        while (item.state == CaptureStore.STATE_LOCATING && SystemClock.elapsedRealtime() < until) {
            Thread.sleep(200)
            item = CaptureStore.get(context).get(stored.id) ?: return item
        }
        return item
    }

    companion object {
        const val ACTION_CATEGORY = "com.budgetplanner.budget_mobile.capture.CATEGORY"
        const val ACTION_REPLY = "com.budgetplanner.budget_mobile.capture.REPLY"
        const val ACTION_TRACK_BANK = "com.budgetplanner.budget_mobile.capture.TRACK_BANK"
        const val ACTION_IGNORE_BANK = "com.budgetplanner.budget_mobile.capture.IGNORE_BANK"
        const val ACTION_REPEAT = "com.budgetplanner.budget_mobile.capture.REPEAT"
        const val EXTRA_ITEM = "itemId"
        const val EXTRA_CATEGORY = "category"

        private val worker = Executors.newSingleThreadExecutor()

        /** What a button means: a debit is a spend; a credit is income, or a refund when it says so. */
        fun answerFor(item: CapturedItem, category: String, name: String?): JSONObject {
            val debit = item.payload.optString("direction") == "debit"
            val kind = when {
                debit -> "spend"
                category.equals("Refund", ignoreCase = true) -> "refund"
                else -> "income"
            }
            return JSONObject().apply {
                put("as", kind)
                put("category", category)
                // The name typed in the reply, else the one the server learned for this payee
                val entryName = name?.trim().orEmpty().ifEmpty { item.payload.optString("suggestedNote", "") }
                if (entryName.isNotEmpty()) put("name", entryName)
            }
        }
    }
}

/**
 * Reads a typed reply: "ignore", a category ("food"), or a category and a note
 * ("food lunch with ravi"). Text that starts with no known category is kept as
 * the entry's name under "Other", so nothing typed is lost.
 */
object ReplyReader {
    private val IGNORE = setOf("ignore", "skip", "no", "not mine")

    fun read(item: CapturedItem, typed: String, known: List<String>): JSONObject {
        val text = typed.replace(Regex("\\s+"), " ").trim()
        if (text.lowercase() in IGNORE) return JSONObject().put("ignore", true)
        val lower = text.lowercase()
        // Longest category first, so "Eating out" wins over "Eating".
        val match = known.sortedByDescending { it.length }.firstOrNull { c ->
            val k = c.lowercase()
            lower == k || lower.startsWith("$k ")
        }
        return if (match != null) {
            CaptureActionReceiver.answerFor(item, match, text.substring(match.length).trim().ifEmpty { null })
        } else {
            CaptureActionReceiver.answerFor(item, "Other", text.take(60))
        }
    }
}
