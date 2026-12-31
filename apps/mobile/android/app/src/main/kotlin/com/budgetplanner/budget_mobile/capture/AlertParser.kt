package com.budgetplanner.budget_mobile.capture

import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/** One completed debit or credit read from a bank alert. Amounts are minor units (paise). */
data class ParsedAlert(
    val direction: String,
    val amount: Long,
    val currency: String,
    val last4: String?,
    val instrument: String?,
    val reference: String?,
    val counterparty: String,
    val txnDate: String,
    val balanceAfter: Long?,
    val isReversal: Boolean,
    /** Last digits of a second account in the message ("credited to A/c XX9012"). */
    val otherLast4: String? = null,
    /** Bank-to-bank wording (NEFT, IMPS, RTGS, "transferred") or a second account. */
    val isTransfer: Boolean = false,
)

/**
 * Bank alert parser, a line-for-line port of apps/server/src/capture/parser.js
 * (ADR 0078). Both copies are checked against the same corpus,
 * apps/server/test/fixtures/capture_corpus.json (AlertParserTest), so a rule
 * changed in one must be changed in the other.
 *
 * Pure Kotlin with no Android imports: it runs inside the SMS receiver with no
 * Flutter engine, and in plain JVM unit tests. The patterns are compiled once,
 * on the first bank SMS.
 */
object AlertParser {
    private val I = RegexOption.IGNORE_CASE

    private val EXCLUDE = Regex("\\b(otp|one[- ]time password|verification code|pre-?approved|offer|eligible|apply now|will be (?:debited|deducted|charged|credited)|is due|due (?:on|date|by)|minimum (?:amount )?due|has requested|collect request|requested money|statement (?:is|has been) generated|e-?mandate (?:registered|created))\\b", I)
    private val FAILED = Regex("\\b(declined|failed|unsuccessful)\\b", I)
    private val REVERSAL = Regex("\\b(revers\\w*|refund\\w*)\\b", I)
    private val DEBIT = Regex("\\b(debited|spent|withdrawn|deducted|paid|sent|purchase|charged)\\b", I)
    private val CREDIT = Regex("\\b(credited|received|deposited|refunded|reversed|added)\\b", I)

    // Card alerts that name no verb ("Txn Rs.500 On HDFC Bank Card 1234 At ..."): a debit, unless a credit word is there
    private val WEAK_DEBIT = Regex("\\b(txn|transaction|used|using|money transfer)\\b", I)

    // Bank of Baroda: "Rs.200 Dr. from A/C XX1234 and Cr. to name@ybl"
    private val SHORT_DEBIT = Regex("\\bdr\\b\\.?", I)
    private val SHORT_CREDIT = Regex("\\bcr\\b\\.?", I)
    private val CARD_WORD = Regex("\\bcard\\b", I)

    private const val NUMBER = "(\\d[\\d,]*(?:\\.\\d{1,2})?)"
    private val MONEY = Regex("(?:(?<![a-z])(?:rs|inr|rupees)|₹)\\s*[.:]?\\s*$NUMBER", I)

    // "500.00 INR": the currency comes after
    private val MONEY_AFTER = Regex("(?<![\\w.,*/-])$NUMBER\\s*(?:inr|rs|rupees)\\b", I)

    // SBI's "debited by 300.0": no currency at all. Nine digits or more is a phone or reference number.
    private val BARE_AMOUNT = Regex(
        "\\b(?:debited|credited|withdrawn|spent|paid|received|sent|transferred)\\s+(?:by|for|with|of)\\s+(?:an?\\s+)?" +
            "(?:amount\\s+(?:of\\s+)?)?(?!\\d{9})$NUMBER(?![\\d/-])",
        I,
    )
    private val FOREIGN = Regex("\\b(usd|eur|gbp|aed|sgd|aud|cad|jpy|chf)\\s*([\\d,]+(?:\\.\\d{1,2})?)", I)
    private val BALANCE = Regex("(?:avl\\.?\\s*bal(?:ance)?|available\\s+bal(?:ance)?|bal(?:ance)?)\\s*(?:is|:|-)?\\s*(?:rs|inr|₹)\\s*[.:]?\\s*(\\d[\\d,]*(?:\\.\\d{1,2})?)", I)
    private val ACCOUNT = Regex(
        "\\b(a/c|ac|acct|account|[a-z]*card)\\b(?:\\s*(?:no\\.?|number|ending(?:\\s*(?:with|in))?))?[\\s:]*[x*.]*\\s*(\\d{3,5})\\b",
        I,
    )
    // XX1234, **1234, 4XXXXXXXXXXX1234, xxxx xxxx xxxx 1234 (Amex shows 5 digits; the last 4 are kept)
    private val MASKED = Regex("\\b\\d{0,6}(?:[x*]{2,}[ -]?)+(\\d{3,5})\\b", I)
    private val TRANSFER = Regex("\\b(neft|imps|rtgs|fund(?:s)? transfer|transferred|self[- ]?transfer|own a/c|own account)\\b", I)
    private val REFERENCE = Regex(
        "\\b(?:upi/[a-z0-9]{2,5}/|upi\\s*ref(?:erence)?(?:\\s*no\\.?)?|upi|ref(?:erence)?(?:\\s*(?:no|number))?\\.?|rrn|utr|txn\\s*id)[\\s.:#-]*([a-z0-9]{6,22})\\b",
        I,
    )
    private val COUNTERPARTY = Regex("\\b(?:to|at|towards|by|from|info:?)\\s+(?:vpa\\s+)?([a-z0-9@._&'* -]{3,60}?)(?=\\s+(?:on|dated?|ref(?:no)?|upi|via|avl|is|for|thru|using|at|by|to|from|towards)\\b|(?<!\\b(?:dr|mr|ms|mrs|st))\\.(?!\\S*@)|[;,()]|\\s*$)", I)
    // "UPI/P2M/998877665501/CHAI POINT": the payee is the part after the reference
    private val UPI_PAYEE = Regex("\\bupi/[a-z0-9]{2,5}/\\d{6,}/([a-z0-9@._&' -]{2,40}?)(?=\\s*[./]|\\s+(?:on|ref|via|avl|bal)\\b|\\s*$)", I)

    // ICICI cards: "on 25-Dec-26 on SWIGGY."
    private val CARD_PAYEE = Regex("\\bon\\s+\\d{1,2}-[a-z]{3}-\\d{2,4}\\s+on\\s+([a-z0-9@._&' -]{2,40}?)(?=\\s*[.,;]|\\s+avl\\b|\\s*$)", I)

    // ICICI: "debited for Rs 598.10 on 02-Jun-26; Dominos Pizza credited."
    private val CREDITED_PAYEE = Regex(";\\s*([a-z0-9@._&'* -]{2,60}?)\\s+credited\\b", I)

    // Axis cards: "06-12-26 14:22:01 IST ZOMATO Avl Limit"
    private val TIMED_PAYEE = Regex("\\b\\d{1,2}:\\d{2}(?::\\d{2})?\\s+ist\\s+([a-z0-9@._&'* -]{2,60}?)(?=\\s+(?:avl|avail\\w*|bal|not)\\b|[.;,]|\\s*$)", I)

    // "to VPA q123@ybl (CHAI CORNER)", but not "(UPI Ref no ...)"
    private val VPA_NAME = Regex("@[a-z]+\\s*\\((?!upi\\b|ref|rrn|utr)([a-z][a-z0-9@._&'* -]{2,59})\\)", I)

    // What the bank or the payer wrote about it, when nobody is named
    private val REMARK = Regex("\\b(?:remarks?|narration|purpose|note)\\s*[:-]\\s*([a-z0-9@._&'* /-]{2,60}?)(?=[.;,()]|\\s+(?:avl|bal|ref|on)\\b|\\s*$)", I)
    private val PURPOSES = listOf(
        Regex("\\batm\\b|\\bcash withdrawal\\b", I) to "ATM withdrawal",
        Regex("\\bsalary\\b", I) to "Salary",
        Regex("\\bemi\\b", I) to "EMI",
        Regex("\\binterest\\b", I) to "Interest",
        Regex("\\bcashback\\b", I) to "Cashback",
        Regex("\\bcash deposit", I) to "Cash deposit",
        Regex("\\b(?:cheque|chq)\\b", I) to "Cheque",
        Regex("\\b(?:charges?|fees?)\\b", I) to "Bank charges",
    )

    // "Not you? SMS BLOCK 2211 to 919951860002": the bank's footer names no payee
    private val FOOTER = Regex("\\b(?:not you|if not (?:you|u|done by you)|not done(?: by you)?\\b|sms block|to block|to dispute|call \\d|(?:never|do not|don't) share|if (?:you (?:did not|didn't|have not|haven't)|this (?:transaction|payment|was not))|in case (?:you have not|this)|please do not reply|(?:warm|best|kind) regards|this is an? (?:system|auto))", I)
    private val ISO_DATE = Regex("\\b(20\\d{2})-(\\d{2})-(\\d{2})\\b")
    private val DATE = Regex("\\b(\\d{1,2})(?:[-/ ]?([a-z]{3})[-/ ,]*|[-/ ](\\d{1,2})[-/ ,]+)(\\d{2,4})\\b", I)
    private val MONTHS = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")

    private const val MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*"
    private val MONTH_FIRST = Regex("\\b$MONTH\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b", I)
    private val LONG_MONTH = Regex("\\b(\\d{1,2})(?:st|nd|rd|th)? $MONTH,? (\\d{4})\\b", I)
    private val LONG_REFERENCE = Regex(
        "\\b(?:upi\\s+)?(?:transaction\\s+)?ref(?:erence)?\\.?\\s*(?:no\\.?|number|id)?\\s*(?:is\\b)?[\\s:.-]*(?=\\d{6})",
        I,
    )
    private val HAS_A = Regex("\\bhas an? (debit|credit)\\b", I)
    private val UPI_ID_FIRST = Regex("^\\S+@\\S+\\s+(?=\\S)")
    private val PHONE_BEFORE = Regex("\\b(?:mobile|phone)\\D{0,10}$", I)
    private val NEAR_BALANCE = Regex("\\b(bal|balance|limit|lmt|avl|available|outstanding)\\b")
    private val HAS_LONG_NUMBER = Regex("\\d{6,}")
    private val NOT_A_PAYEE = Regex("^(your|a/c|ac|acct|account|[a-z]*card)\\b|^[+\\d]|\\b(?:ac|acct|account|[a-z]*card)\\b.*[x*\\d]{2}|^(?:mob(?:ile)? (?:bk|bank(?:ing)?|no|number)|(?:inter)?net ?banking|neft|imps|rtgs|upi|clearing|transfer|using|vpa|rs|inr)\\b", I)
    private val SPACES = Regex("[\\s\\u00A0\\u2007\\u202F]+")
    private val DIGIT_RUN = Regex("\\d{5,}")
    private val WHOLE = Regex("^\\d+$")
    private val OPERATOR_PREFIX = Regex("^[A-Z]{2}-")
    private val ROUTE_SUFFIX = Regex("-[A-Z]$")

    private const val IST_OFFSET_MS = 330L * 60_000L

    /** 'VM-HDFCBK-S' -> 'HDFCBK'. Personal numbers come back unchanged (all digits). */
    fun normalizeSender(address: String?): String =
        (address ?: "").trim().uppercase().replace(OPERATOR_PREFIX, "").replace(ROUTE_SUFFIX, "")

    /** A phone number (personal SMS), never a bank. */
    fun isPersonalNumber(header: String): Boolean = header.removePrefix("+").all { it.isDigit() }

    /** '12,345.5' -> 1234550 (minor units), integer math only. */
    fun toMinor(text: String): Long? {
        val parts = text.replace(",", "").split(".")
        val whole = parts[0]
        if (!WHOLE.matches(whole) || whole.length > 13) return null
        val frac = (parts.getOrElse(1) { "" } + "00").substring(0, 2)
        return whole.toLong() * 100 + frac.toLong()
    }

    private class Found(val amount: Long, val currency: String, val start: Int, val end: Int)

    /** The first money amount that isn't a balance or a limit. */
    private fun findAmount(text: String): Found? {
        for (re in listOf(MONEY, MONEY_AFTER)) {
            var end = 0
            for (m in re.findAll(text)) {
                // Only the words since the amount before: "Bal Rs.100. Sent Rs.50" sent 50
                val before = text.substring(maxOf(end, m.range.first - 25), m.range.first).lowercase()
                end = m.range.last + 1
                if (NEAR_BALANCE.containsMatchIn(before)) continue
                val minor = toMinor(m.groupValues[1])
                if (minor != null && minor > 0) return Found(minor, "INR", m.range.first, end)
            }
        }
        FOREIGN.find(text)?.let { f ->
            val minor = toMinor(f.groupValues[2])
            if (minor != null && minor > 0) return Found(minor, f.groupValues[1].uppercase(), f.range.first, f.range.last + 1)
        }
        val m = BARE_AMOUNT.find(text) ?: return null
        val minor = toMinor(m.groupValues[1])
        return if (minor != null && minor > 0) Found(minor, "INR", m.range.first, m.range.last + 1) else null
    }

    /** The long wording of newer SMS, put the way the rules above read it. */
    private fun plainWording(text: String?): String =
        (text ?: "").replace(SPACES, " ")
            .replace(MONTH_FIRST, "$2 $1 $3")
            .replace(LONG_MONTH, "$1 $2 $3")
            .replace(LONG_REFERENCE, "Ref ")
            .replace(HAS_A, "has been $1ed")
            .trim()

    /** What the money was for, when the message names nobody ("ATM withdrawal"). */
    private fun purposeOf(text: String): String = PURPOSES.firstOrNull { it.first.containsMatchIn(text) }?.second ?: ""

    /** Last digits of a second account in the message ("from A/c XX1234 to A/c XX5678"). */
    private fun otherAccountDigits(text: String, own: String): String? {
        val seen = LinkedHashSet<String>()
        ACCOUNT.findAll(text).forEach { if (!isPhone(text, it)) seen += it.groupValues[2].takeLast(4) }
        MASKED.findAll(text).forEach { if (!isPhone(text, it)) seen += it.groupValues[1].takeLast(4) }
        return seen.firstOrNull { it != own }
    }

    /** "linked to mobile no XX3210" */
    private fun isPhone(text: String, m: MatchResult): Boolean = PHONE_BEFORE.containsMatchIn(text.substring(0, m.range.first))

    private fun firstIndex(re: Regex, text: String): Int = re.find(text)?.range?.first ?: Int.MAX_VALUE

    private fun daysIn(year: Int, month: Int): Int = when (month) {
        2 -> if ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0) 29 else 28
        4, 6, 9, 11 -> 30
        else -> 31
    }

    private fun iso(year: Int, month: Int, day: Int) =
        String.format(Locale.ROOT, "%04d-%02d-%02d", year, month, day)

    /** The calendar day in India at this instant. */
    fun istDate(epochMillis: Long): String {
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.timeInMillis = epochMillis + IST_OFFSET_MS
        return iso(cal.get(Calendar.YEAR), cal.get(Calendar.MONTH) + 1, cal.get(Calendar.DAY_OF_MONTH))
    }

    private fun parseDate(text: String, fallbackMillis: Long): String {
        val isoMatch = ISO_DATE.find(text)
        var day: Int? = null
        var mon: Int? = null
        var year: Int? = null
        if (isoMatch != null) {
            year = isoMatch.groupValues[1].toInt()
            mon = isoMatch.groupValues[2].toInt()
            day = isoMatch.groupValues[3].toInt()
        } else {
            val m = DATE.find(text)
            if (m != null) {
                day = m.groupValues[1].toInt()
                mon = if (m.groupValues[2].isNotEmpty()) {
                    MONTHS.indexOf(m.groupValues[2].lowercase()) + 1
                } else {
                    m.groupValues[3].toInt()
                }
                year = m.groupValues[4].toInt().let { if (it < 100) it + 2000 else it }
            }
        }
        if (day != null && mon != null && year != null &&
            mon in 1..12 && year in 1000..9999 && day in 1..daysIn(year, mon)
        ) {
            return iso(year, mon, day)
        }
        return istDate(fallbackMillis)
    }

    /**
     * Reads a bank alert. Returns null when it isn't a completed debit or credit
     * (OTPs, offers, reminders, declined payments). The caller checks the sender.
     */
    fun parse(text: String?, receivedAtMillis: Long = System.currentTimeMillis()): ParsedAlert? {
        val body = plainWording(text)
        // Safety advice after the alert names OTPs, offers and dues: only what comes before it is judged
        val head = FOOTER.find(body)?.let { body.substring(0, it.range.first) } ?: body
        if (head.isBlank() || EXCLUDE.containsMatchIn(head)) return null
        val reversal = REVERSAL.containsMatchIn(head)
        if (FAILED.containsMatchIn(head) && !reversal) return null

        val found = findAmount(head) ?: return null
        val acct = ACCOUNT.find(body)
        val masked = if (acct == null) MASKED.find(body) else null
        var c = firstIndex(CREDIT, head)
        var d = firstIndex(DEBIT, head)
        if (d == Int.MAX_VALUE && c == Int.MAX_VALUE) d = firstIndex(WEAK_DEBIT, head)
        if (d == Int.MAX_VALUE && c == Int.MAX_VALUE && (acct != null || masked != null)) {
            d = firstIndex(SHORT_DEBIT, head)
            c = firstIndex(SHORT_CREDIT, head)
        }
        if (d == Int.MAX_VALUE && c == Int.MAX_VALUE) return null
        val direction = if (reversal && c != Int.MAX_VALUE) "credit" else if (d < c) "debit" else "credit"

        val ref = REFERENCE.find(body)
        val cp = UPI_PAYEE.find(head) ?: CARD_PAYEE.find(head) ?: TIMED_PAYEE.find(head)
            ?: (if (direction == "debit") CREDITED_PAYEE.find(head) else null)
            ?: COUNTERPARTY.findAll(head).firstOrNull { !NOT_A_PAYEE.containsMatchIn(it.groupValues[1].trim()) }
            ?: REMARK.find(head)
        val bal = BALANCE.find(body)
        // "merchant@ybl MERCHANT NAME": the name reads better than the UPI id
        val raw = (cp?.groupValues?.get(1)?.trim() ?: "").replace(UPI_ID_FIRST, "")
        val named = (if (raw.contains('@')) VPA_NAME.find(head)?.groupValues?.get(1)?.trim() else null) ?: raw
        val counterparty = if (named.isNotEmpty() && !NOT_A_PAYEE.containsMatchIn(named)) named.take(60) else purposeOf(head)
        val last4 = (acct?.groupValues?.get(2) ?: masked?.groupValues?.get(1))?.takeLast(4)
        val otherLast4 = last4?.let { otherAccountDigits(body, it) }

        return ParsedAlert(
            direction = direction,
            amount = found.amount,
            currency = found.currency,
            last4 = last4,
            instrument = when {
                acct != null -> if (acct.groupValues[1].contains("card", ignoreCase = true)) "card" else "account"
                masked != null -> if (CARD_WORD.containsMatchIn(body)) "card" else "account"
                else -> null
            },
            reference = ref?.groupValues?.get(1)?.takeIf { HAS_LONG_NUMBER.containsMatchIn(it) },
            counterparty = counterparty,
            txnDate = parseDate(body, receivedAtMillis),
            balanceAfter = bal?.let { toMinor(it.groupValues[1]) },
            isReversal = reversal,
            otherLast4 = otherLast4,
            isTransfer = TRANSFER.containsMatchIn(body) || otherLast4 != null,
        )
    }

    /**
     * Masks digit runs of 5 or more (references, phone numbers, codes) outside the
     * amount, and cuts to 160 characters. Account last-4s stay readable. Only this
     * redacted text ever leaves the phone; the raw SMS never does.
     */
    fun redact(text: String?): String {
        val body = (text ?: "").replace(SPACES, " ").trim()
        val found = findAmount(body)
        val a = found?.start ?: -1
        val b = found?.end ?: -1
        val masked = DIGIT_RUN.replace(body) { run ->
            val at = run.range.first
            if (at >= a && at < b) run.value else "*".repeat(run.value.length - 2) + run.value.takeLast(2)
        }
        return masked.take(160)
    }
}
