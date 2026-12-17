package com.budgetplanner.budget_mobile.capture

/**
 * When two bank alerts are the same transaction (pure Kotlin, unit tested).
 *
 * Banks often send more than one SMS for one payment ("Sent Rs.450 from A/c
 * *1234" and "A/c XX1234 debited by Rs.450"), a delayed SMS can be redelivered,
 * and the receiver and the catch-up scan both see every message. The queue's
 * key already drops the exact same text; this catches different texts about
 * the same transaction so it is offered and logged only once.
 */
object DuplicateRule {
    /** Two alerts this close together with the same amount and account are one payment. */
    const val WINDOW_MS = 3 * 60_000L

    data class Alert(
        val direction: String,
        val amount: Long,
        val currency: String,
        val bankCode: String?,
        val last4: String?,
        val reference: String?,
        val counterparty: String,
        val receivedAt: Long,
    )

    enum class Match { NONE, SAME_REFERENCE, LOOKS_LIKE_REPEAT }

    /**
     * SAME_REFERENCE: the bank's own reference number matches, so it is certainly
     * the same transaction. LOOKS_LIKE_REPEAT: same amount, account and merchant
     * within [WINDOW_MS] but no reference to tell: the user decides.
     */
    fun match(a: Alert, b: Alert): Match {
        if (!isSameTransaction(a, b)) return Match.NONE
        val refs = !a.reference.isNullOrEmpty() && !b.reference.isNullOrEmpty()
        return if (refs) Match.SAME_REFERENCE else Match.LOOKS_LIKE_REPEAT
    }

    fun isSameTransaction(a: Alert, b: Alert): Boolean {
        if (a.direction != b.direction || a.amount != b.amount || a.currency != b.currency) return false
        // Same bank, or one side doesn't say; an account number that differs means two accounts.
        if (a.bankCode != null && b.bankCode != null && a.bankCode != b.bankCode) return false
        if (a.last4 != null && b.last4 != null && !a.last4.endsWith(b.last4) && !b.last4.endsWith(a.last4)) return false
        // The bank's reference number decides when both alerts carry one.
        if (!a.reference.isNullOrEmpty() && !b.reference.isNullOrEmpty()) return a.reference == b.reference
        if (kotlin.math.abs(a.receivedAt - b.receivedAt) > WINDOW_MS) return false
        val ca = a.counterparty.trim().lowercase()
        val cb = b.counterparty.trim().lowercase()
        return ca.isEmpty() || cb.isEmpty() || ca == cb || ca.startsWith(cb) || cb.startsWith(ca)
    }
}
