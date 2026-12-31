package com.budgetplanner.budget_mobile.capture

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Telephony
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * The `sms` build's reads of the SMS inbox: the catch-up scan (plan rule 7)
 * and bank discovery (section 3c). Both run on a background thread and read a
 * message body only when its sender could be a bank. Nothing but bank codes,
 * sender headers, last-4s and counts leaves this class.
 */
object SmsSource {
    const val AVAILABLE = true

    val permissions: Array<String> = arrayOf(Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS)

    private const val CATCH_UP_LIMIT = 200
    private const val DISCOVERY_DAYS = 90L
    private const val DISCOVERY_LIMIT = 5_000

    fun hasPermission(context: Context): Boolean = permissions.all {
        ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
    }

    /**
     * Feeds bank SMS that arrived since the last scan through the pipeline.
     * Only messages that arrived after capture was turned on (which is after
     * the build was installed) are read: old inbox messages are never parsed
     * into detections. The queue's key skips ones the receiver already saw.
     */
    fun catchUp(context: Context): Int {
        if (!hasPermission(context)) return 0
        val config = CaptureConfig.get(context)
        val directory = config.directory()
        var captured = 0
        val toLocate = ArrayList<Long>()
        val checkpoint = maxOf(config.smsCheckpoint, 0L)
        var newest = checkpoint
        context.contentResolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            arrayOf(Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.DATE, Telephony.Sms.DATE_SENT, Telephony.Sms.BODY),
            "${Telephony.Sms._ID} > ? AND ${Telephony.Sms.DATE} >= ?",
            arrayOf(checkpoint.toString(), config.enabledAt.toString()),
            "${Telephony.Sms._ID} ASC",
        )?.use { c ->
            var seen = 0
            while (c.moveToNext() && seen < CATCH_UP_LIMIT) {
                seen++
                newest = maxOf(newest, c.getLong(0))
                val address = c.getString(1) ?: continue
                val header = AlertParser.normalizeSender(address)
                if (AlertParser.isPersonalNumber(header)) continue
                if (directory.bankFor(header) == null && !CapturePipeline.looksLikeBankHeader(header)) continue
                val sent = c.getLong(3)
                val at = if (sent > 0) sent else c.getLong(2)
                val result = CapturePipeline.onMessage(context, address, c.getString(4) ?: "", at)
                result.locateId?.let { toLocate.add(it) }
                if (result.outcome == CapturePipeline.Outcome.CAPTURED) captured++
            }
        }
        config.smsCheckpoint = newest
        CapturePipeline.locate(context, toLocate)
        return captured
    }

    private class Found(val code: String, val name: String, val type: String, val known: Boolean) {
        val senders = LinkedHashSet<String>()
        val accounts = LinkedHashMap<String, String>()
        var debits = 0
        var credits = 0
        var withLast4 = 0
        var latest = 0L
    }

    /** Banks that sent this user transaction alerts in the last 90 days (section 3c). */
    fun discover(context: Context): JSONArray {
        if (!hasPermission(context)) return JSONArray()
        val config = CaptureConfig.get(context)
        val directory = config.directory()
        val since = System.currentTimeMillis() - DISCOVERY_DAYS * 24 * 60 * 60 * 1000
        val found = LinkedHashMap<String, Found>()
        context.contentResolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.DATE, Telephony.Sms.BODY),
            "${Telephony.Sms.DATE} > ?",
            arrayOf(since.toString()),
            "${Telephony.Sms.DATE} DESC",
        )?.use { c ->
            var seen = 0
            while (c.moveToNext() && seen < DISCOVERY_LIMIT) {
                seen++
                val header = AlertParser.normalizeSender(c.getString(0))
                if (header.isEmpty() || AlertParser.isPersonalNumber(header)) continue
                // The body is read only for senders that could be a bank.
                if (directory.bankFor(header) == null && !CapturePipeline.looksLikeBankHeader(header)) continue
                val bank = directory.bankForSms(header, c.getString(2))
                val at = c.getLong(1)
                val parsed = AlertParser.parse(c.getString(2), at) ?: continue
                val key = bank?.code ?: header
                val f = found.getOrPut(key) {
                    if (bank != null) Found(bank.code, bank.name, bank.type, true) else Found(header, header, "unknown", false)
                }
                f.senders.add(header)
                if (parsed.direction == "debit") f.debits++ else f.credits++
                parsed.last4?.let {
                    f.withLast4++
                    f.accounts.putIfAbsent(it, parsed.instrument ?: "account")
                }
                f.latest = maxOf(f.latest, at)
            }
        }
        val tracked = config.trackedBanks
        val ignored = config.ignoredBanks
        val out = JSONArray()
        for (f in found.values.sortedByDescending { it.debits + it.credits }) {
            // Shops and telcos send "Rs 299 recharge successful" too: an unknown sender needs 2+ alerts naming an account.
            if (!f.known && f.withLast4 < 2) continue
            out.put(
                JSONObject()
                    .put("code", f.code)
                    .put("name", f.name)
                    .put("type", f.type)
                    .put("known", f.known)
                    .put("senders", JSONArray(f.senders.toList()))
                    .put("accounts", JSONArray(f.accounts.map { (last4, kind) -> JSONObject().put("last4", last4).put("instrument", kind) }))
                    .put("debits", f.debits)
                    .put("credits", f.credits)
                    .put("latest", f.latest)
                    .put("tracked", f.code in tracked)
                    .put("ignored", f.code in ignored || f.senders.any { it in ignored }),
            )
        }
        return out
    }
}
