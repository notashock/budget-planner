package com.budgetplanner.budget_mobile.capture

import android.content.Context
import android.os.SystemClock
import org.json.JSONObject
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors

/**
 * Everything a bank message goes through, wherever it came from (the SMS
 * receiver now, the catch-up scan, later Phase 5's notification listener):
 * sender check, parse, queue, notify, find the place, schedule the send. Runs
 * off the main thread; never touches the network.
 */
object CapturePipeline {
    enum class Outcome { OFF, NOT_BANK, NOT_TRANSACTION, DUPLICATE, CAPTURED, NEW_BANK }

    /** [locateId]: the stored alert that still needs a place; pass it to [locate]. */
    class Result(val outcome: Outcome, val locateId: Long? = null)

    private val locator = Executors.newSingleThreadExecutor()

    fun onMessage(context: Context, address: String?, body: String, receivedAt: Long, notify: Boolean = true): Result {
        val config = CaptureConfig.get(context)
        if (!config.canCapture) return Result(Outcome.OFF)
        val header = AlertParser.normalizeSender(address)
        if (header.isEmpty() || AlertParser.isPersonalNumber(header)) return Result(Outcome.NOT_BANK)
        if (header in config.ignoredBanks) return Result(Outcome.NOT_BANK)

        val directory = config.directory()
        val bank = directory.bankForSms(header, body)
        if (bank != null && bank.code in config.ignoredBanks) return Result(Outcome.NOT_BANK)
        if (bank == null && !looksLikeBankHeader(header)) return Result(Outcome.NOT_BANK)

        val parsed = AlertParser.parse(body, receivedAt) ?: return Result(Outcome.NOT_TRANSACTION)
        // An unknown sender only counts when it names an account or card, like a bank does.
        if (bank == null && parsed.last4 == null) return Result(Outcome.NOT_TRANSACTION)
        val payload = payloadOf(parsed, bank?.code, body, receivedAt)
        // A new sender whose message names a bank: tracking it files its alerts under that bank
        if (bank == null) directory.bankInText(body)?.let { payload.put("namedBank", it.code) }

        val owner = config.owner
        val store = CaptureStore.get(context)
        val locating = AlertLocation.isRecent(receivedAt)
        val kind = if (bank == null) CaptureStore.KIND_NEW_BANK else CaptureStore.KIND_TXN
        val alreadyAsked = bank == null && store.held(owner, header).isNotEmpty()
        // A second SMS with the bank's same reference number is the same transaction:
        // never queued again. A close match without a reference might be a real second
        // payment, so it is still offered, marked as a possible repeat for the user to decide.
        val alert = alertOf(payload, receivedAt)
        var repeatOf: CapturedItem? = null
        for (earlier in store.recent(owner, receivedAt)) {
            when (DuplicateRule.match(alertOf(earlier.payload, earlier.receivedAt), alert)) {
                DuplicateRule.Match.SAME_REFERENCE -> return Result(Outcome.DUPLICATE)
                DuplicateRule.Match.LOOKS_LIKE_REPEAT -> if (repeatOf == null) repeatOf = earlier
                DuplicateRule.Match.NONE -> Unit
            }
        }
        repeatOf?.let {
            payload.put(
                "possibleRepeat",
                JSONObject()
                    .put("minutesAgo", maxOf(0L, (receivedAt - it.receivedAt) / 60_000L))
                    .put("counterparty", it.payload.optString("counterparty", "")),
            )
        }
        val id = store.insert(owner, localKey(owner, header, body), kind, bank?.code, header, payload, receivedAt, locating)
            ?: return Result(Outcome.DUPLICATE)

        val item = store.get(id) ?: return Result(Outcome.DUPLICATE)
        if (bank == null) {
            if (notify && !alreadyAsked) CaptureNotifier.showNewBank(context, item)
            return Result(Outcome.NEW_BANK, if (locating) id else null)
        }
        if (notify) CaptureNotifier.showDetection(context, item)
        if (!locating) CaptureSendWorker.enqueue(context)
        return Result(Outcome.CAPTURED, if (locating) id else null)
    }

    /**
     * Finds where the phone is, once for all of [ids], saves it on them and
     * sends them. The prompt is already showing by now, so a slow fix never
     * delays it. [done] always runs.
     */
    fun locate(context: Context, ids: List<Long>, deadline: Long = SystemClock.elapsedRealtime() + AlertLocation.WAIT_MS, done: () -> Unit = {}) {
        if (ids.isEmpty()) return done()
        locator.execute {
            try {
                // If Android kills the app during the search, the alerts still go out.
                CaptureSendWorker.enqueueBackstop(context)
                val fix = try {
                    AlertLocation.find(context, deadline)
                } catch (_: Exception) {
                    null // a phone's location service misbehaving must not cost the entry
                }
                val store = CaptureStore.get(context)
                for (id in ids) {
                    store.finishLocating(id, fix?.latitude, fix?.longitude)
                    if (fix == null) store.get(id)?.let { CaptureNotifier.refreshDetection(context, it) }
                }
                CaptureSendWorker.enqueue(context)
                CaptureSendWorker.cancelBackstop(context)
            } finally {
                done()
            }
        }
    }

    /** The user chose "Track" on a new sender: name it, keep it, and send what it already sent. */
    fun trackNewBank(context: Context, itemId: Long) {
        val config = CaptureConfig.get(context)
        val store = CaptureStore.get(context)
        val item = store.get(itemId) ?: return
        val header = item.sender
        val named = config.directory().byCode(item.payload.optString("namedBank", ""))
        val code = named?.code ?: header.uppercase().replace(Regex("[^A-Z0-9_]"), "_")
        if (config.directory().bankFor(header) == null) {
            config.customBanks = config.customBanks + Bank(code, named?.name ?: header, named?.type ?: "bank", listOf(header))
        }
        config.trackedBanks = config.trackedBanks + code
        config.ignoredBanks = config.ignoredBanks - header - code
        for (held in store.held(item.owner, header)) {
            store.release(held.id, code, JSONObject(held.payload.toString()).put("bankCode", code))
            store.get(held.id)?.let { CaptureNotifier.showDetection(context, it) }
        }
        CaptureSendWorker.enqueue(context)
    }

    /** The user chose "Ignore" on a new sender: never read it again. */
    fun ignoreNewBank(context: Context, itemId: Long) {
        val config = CaptureConfig.get(context)
        val store = CaptureStore.get(context)
        val item = store.get(itemId) ?: return
        config.ignoredBanks = config.ignoredBanks + item.sender
        for (held in store.held(item.owner, item.sender)) store.delete(held.id)
    }

    /**
     * Indian DLT headers are 6 letters after the operator prefix is stripped
     * (HDFCBK, ABCBNK). Shops and telcos send from the same kind of header, so
     * an unknown sender also needs a last-4 in the text (checked by the caller).
     */
    fun looksLikeBankHeader(header: String): Boolean =
        header.length in 5..9 && header.all { it in 'A'..'Z' || it in '0'..'9' } && header.any { it in 'A'..'Z' }

    fun payloadOf(p: ParsedAlert, bankCode: String?, body: String, receivedAt: Long): JSONObject =
        JSONObject().apply {
            put("source", "sms")
            put("direction", p.direction)
            put("amount", p.amount)
            put("currency", p.currency)
            put("receivedAt", isoUtc(receivedAt))
            put("txnDate", p.txnDate)
            if (bankCode != null) put("bankCode", bankCode)
            if (p.last4 != null) put("last4", p.last4)
            if (p.instrument != null) put("instrument", p.instrument)
            if (p.counterparty.isNotEmpty()) put("counterparty", p.counterparty)
            if (p.reference != null) put("reference", p.reference)
            if (p.balanceAfter != null) put("balanceAfter", p.balanceAfter)
            put("isReversal", p.isReversal)
            if (p.otherLast4 != null) put("otherLast4", p.otherLast4)
            if (p.isTransfer) put("isTransfer", true)
            // Raw SMS text never leaves the phone: only this redacted snippet (C-24).
            put("snippet", AlertParser.redact(body))
        }

    private fun alertOf(p: JSONObject, receivedAt: Long) = DuplicateRule.Alert(
        direction = p.optString("direction"),
        amount = p.optLong("amount"),
        currency = p.optString("currency", "INR"),
        bankCode = p.optString("bankCode", "").ifEmpty { null },
        last4 = p.optString("last4", "").ifEmpty { null },
        reference = p.optString("reference", "").ifEmpty { null },
        counterparty = p.optString("counterparty", ""),
        receivedAt = receivedAt,
    )

    /**
     * The same SMS gets the same key wherever it was read (receiver or catch-up
     * scan), whatever timestamp that path reports: sender and text only.
     */
    private fun localKey(owner: String, header: String, body: String): String {
        val text = body.replace(Regex("\\s+"), " ").trim()
        val digest = MessageDigest.getInstance("SHA-256").digest("$owner|$header|$text".toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { String.format(Locale.ROOT, "%02x", it) }
    }

    private fun isoUtc(millis: Long): String =
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(millis))
}
