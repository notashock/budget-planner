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
    // An account or card word and its number: XX1234, 4375 XXXX XXXX 1234, or a full number.
    // Amex shows 5 digits; the last 4 are kept. "card 500.00" is an amount, not a number.
    private val IDENTITY = Regex(
        "\\b(a/c|acc?|acct|account|[a-z]*card)\\b\\.?(?:\\s*(?:no\\b\\.?|number\\b|(?:ending|ends)\\b(?:\\s*(?:with|in)\\b)?))*[\\s:(-]*" +
            "(?:\\d{1,6}[ -]?[x*]{2,}(?:[ -][x*]{2,})*[ -]?(\\d{3,5})|\\d{5,14}(\\d{4})|[x*.]*[\\s-]*(\\d{3,5}))\\b(?![.,]\\d)",
        I,
    )

    // The same number with no account word before it. "******5769@axl" is a UPI id.
    private val MASKED = Regex("(?<![\\w*])\\d{0,6}[x*]{2,}(?:[ -][x*]{2,})*[ -]?(\\d{3,5})\\b(?!\\S*@)", I)
    private val PHONE_BEFORE = Regex("\\b(?:mobile|phone)\\D{0,10}$", I)
    private val NOT_A_NUMBER_BEFORE = Regex("\\b(?:mob(?:ile)?|phone|vpa|upi|ref(?:erence)?)\\D{0,10}$", I)
    private val DEBIT_CARD_BEFORE = Regex("(?<!credit ?/ ?)\\b(?:debit|atm)[ /-]*$", I)
    private val DIRECTION_WORD = Regex("\\b(from|by|to|into|in|towards|for)\\b", I)
    private val ACCOUNT_WORD = Regex("\\b(?:a/c|acc?|acct|(?<!card )account)\\b", I)
    private val TO_A_CARD = Regex("\\b(?:to|towards|for)\\s+(?:[a-z]+\\s+){0,5}card\\b|\\bcard (?:bill|payment)\\b", I)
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

    /** An account or card number in the text. [kind] is account, card or debit-card. */
    private class Identity(val digits: String, val kind: String, val at: Int, val end: Int)

    /** Every account or card number in the text, in order. */
    private fun identities(text: String): List<Identity> {
        val found = ArrayList<Identity>()
        for (m in IDENTITY.findAll(text)) {
            val before = text.substring(0, m.range.first)
            if (PHONE_BEFORE.containsMatchIn(before)) continue
            val kind = when {
                !m.groupValues[1].endsWith("card", ignoreCase = true) -> "account"
                DEBIT_CARD_BEFORE.containsMatchIn(before) -> "debit-card"
                else -> "card"
            }
            val digits = m.groupValues.drop(2).first { it.isNotEmpty() }.takeLast(4)
            found += Identity(digits, kind, m.range.first, m.range.last + 1)
        }
        for (m in MASKED.findAll(text)) {
            val at = m.range.first
            if (found.any { at >= it.at && at < it.end } || NOT_A_NUMBER_BEFORE.containsMatchIn(text.substring(0, at))) continue
            val kind = if (CARD_WORD.containsMatchIn(text)) "card" else "account"
            found += Identity(m.groupValues[1].takeLast(4), kind, at, m.range.last + 1)
        }
        return found.sortedBy { it.at }
    }

    /** The "from", "to" or similar word that leads to this number. */
    private fun leadWord(text: String, identity: Identity): String =
        DIRECTION_WORD.findAll(text.substring(maxOf(0, identity.at - 40), identity.at)).lastOrNull()?.groupValues?.get(1)?.lowercase() ?: ""

    /** Which account or card the message is about, and the second one it names, if any. */
    private fun ownAndOther(head: String, body: String, direction: String): Pair<Identity?, Identity?> {
        val all = identities(head).ifEmpty { identities(body).take(1) }
        // A debit card only points at the account it draws from
        val named = all.filter { it.kind != "debit-card" }.ifEmpty { all }
        var own = named.firstOrNull() ?: return null to null
        val away = if (direction == "credit") listOf("from", "by") else listOf("to", "into", "towards")
        val home = if (direction == "credit") listOf("to", "into", "in") else listOf("from")
        // "From A/c XX1234 credited to your A/c XX9012": the money came to the second one
        if (leadWord(head, own) in away) {
            val first = own
            own = named.firstOrNull { it.digits != first.digits && leadWord(head, it) in home } ?: first
        }
        // "Card XX1234 used at X, billed to A/c XX9012" is a purchase
        val purchase = own.kind != "account" && direction == "debit" && !TRANSFER.containsMatchIn(body)
        return own to (if (purchase) null else named.firstOrNull { it.digits != own.digits })
    }

    /** Card or account when the message gives no number ("on your Pixel Play credit card"). */
    private fun instrumentInWords(text: String, direction: String): String? = when {
        ACCOUNT_WORD.containsMatchIn(text) -> "account"
        !CARD_WORD.containsMatchIn(text) || (direction == "debit" && TO_A_CARD.containsMatchIn(text)) -> null
        else -> "card"
    }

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
        var c = firstIndex(CREDIT, head)
        var d = firstIndex(DEBIT, head)
        if (d == Int.MAX_VALUE && c == Int.MAX_VALUE) d = firstIndex(WEAK_DEBIT, head)
        if (d == Int.MAX_VALUE && c == Int.MAX_VALUE && identities(body).isNotEmpty()) {
            d = firstIndex(SHORT_DEBIT, head)
            c = firstIndex(SHORT_CREDIT, head)
        }
        if (d == Int.MAX_VALUE && c == Int.MAX_VALUE) return null
        // "A transaction reversal of Rs.500 has been initiated to your card": only "transaction" reads as a debit
        val moneyBack = reversal && (c != Int.MAX_VALUE || !DEBIT.containsMatchIn(head))
        val direction = if (!moneyBack && d < c) "debit" else "credit"
        val (own, other) = ownAndOther(head, body, direction)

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
        val otherLast4 = other?.digits

        return ParsedAlert(
            direction = direction,
            amount = found.amount,
            currency = found.currency,
            last4 = own?.digits,
            instrument = when (own?.kind) {
                null -> instrumentInWords(head, direction)
                "account" -> "account"
                else -> "card"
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
