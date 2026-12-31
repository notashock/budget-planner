package com.budgetplanner.budget_mobile.capture

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant

/**
 * The Kotlin parser must read every message in the server's corpus exactly as
 * apps/server/src/capture/parser.js does (apps/server/test/capture_parser.test.js).
 */
class AlertParserTest {
    private fun repoFile(path: String): File {
        // Gradle runs unit tests from android/app; walk up to the repository root.
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val f = File(dir, path)
            if (f.exists()) return f
            dir = dir.parentFile
        }
        error("$path not found above ${File("").absolutePath}")
    }

    private val corpus = JSONObject(repoFile("apps/server/test/fixtures/capture_corpus.json").readText())
    private val receivedAt = Instant.parse(corpus.getString("receivedAt")).toEpochMilli()

    private fun field(p: ParsedAlert, key: String): Any? = when (key) {
        "direction" -> p.direction
        "amount" -> p.amount
        "currency" -> p.currency
        "last4" -> p.last4
        "instrument" -> p.instrument
        "reference" -> p.reference
        "counterparty" -> p.counterparty
        "txnDate" -> p.txnDate
        "balanceAfter" -> p.balanceAfter
        "isReversal" -> p.isReversal
        "otherLast4" -> p.otherLast4
        "isTransfer" -> p.isTransfer
        else -> error("Unknown corpus field $key")
    }

    @Test
    fun readsTheSharedCorpusLikeTheServer() {
        val cases = corpus.getJSONArray("cases")
        assertTrue(cases.length() > 10)
        val failures = mutableListOf<String>()
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val text = c.getString("text")
            val got = AlertParser.parse(text, receivedAt)
            if (c.isNull("expect")) {
                if (got != null) failures += "#$i should not parse: $text -> $got"
                continue
            }
            if (got == null) {
                failures += "#$i did not parse: $text"
                continue
            }
            val expect = c.getJSONObject("expect")
            for (key in expect.keys()) {
                val want = expect.get(key).let { if (it is Number) it.toLong() else if (it == JSONObject.NULL) null else it }
                val have = field(got, key)
                if (want != have) failures += "#$i $key: want $want, got $have ($text)"
            }
        }
        assertTrue(failures.joinToString("\n"), failures.isEmpty())
    }

    @Test
    fun readsIndianDltSenderHeaders() {
        assertEquals("HDFCBK", AlertParser.normalizeSender("VM-HDFCBK-S"))
        assertEquals("SBIUPI", AlertParser.normalizeSender("jd-sbiupi-t"))
        assertTrue(AlertParser.isPersonalNumber(AlertParser.normalizeSender("+919876543210")))
        assertFalse(AlertParser.isPersonalNumber("HDFCBK"))
    }

    @Test
    fun knowsTheSeedBanks() {
        val dir = BankDirectory.parse(repoFile("apps/server/src/capture/senders.json").readText())
        assertEquals("SBI", dir.bankFor("JD-SBIUPI-T")?.code)
        assertEquals("HDFC", dir.bankFor("VM-HDFCBK-S")?.code)
        assertNull(dir.bankFor("9876543210"))
        val extended = dir.withExtra(listOf(Bank("ABC", "ABC Bank", "bank", listOf("ABCBNK"))))
        assertEquals("ABC", extended.bankFor("AX-ABCBNK-S")?.code)
    }

    @Test
    fun findsTheBankFromTheMessageWhenTheHeaderIsNew() {
        val dir = BankDirectory.parse(repoFile("apps/server/src/capture/senders.json").readText())
        assertEquals("HDFC", dir.bankForSms("VM-HDFCLT-S", "Rs.10 debited from HDFC Bank A/c XX1234")?.code)
        assertNull("a shop that names a bank", dir.bankForSms("VM-FLPKRT-S", "Paid by HDFC Bank card XX1234"))
        assertEquals("SBICARD", dir.bankInText("your SBI Credit Card ending 4321")?.code)
        assertNull("two banks", dir.bankInText("from HDFC Bank to Axis Bank"))
    }

    @Test
    fun convertsAmountsWithIntegerMath() {
        assertEquals(12000050L, AlertParser.toMinor("1,20,000.5"))
        assertEquals(10L, AlertParser.toMinor("0.1"))
        assertEquals(79900L, AlertParser.toMinor("799"))
        assertNull(AlertParser.toMinor(","))
    }

    @Test
    fun fallsBackToTheReceivedDateInIndiaTime() {
        val at = Instant.parse("2026-12-10T20:00:00Z").toEpochMilli()
        assertEquals("2026-12-11", AlertParser.parse("Rs 100 debited from A/c XX1234", at)?.txnDate)
    }

    @Test
    fun rejectsImpossibleDates() {
        val at = Instant.parse("2026-12-10T06:30:00Z").toEpochMilli()
        assertEquals("2026-12-10", AlertParser.parse("Rs 100 debited from A/c XX1234 on 31-02-26", at)?.txnDate)
    }

    @Test
    fun redactsLongNumbersButKeepsTheAmountAndLast4() {
        val out = AlertParser.redact("Rs.50000 debited from A/c XX1234 Ref 634512987654 call 18002586161")
        assertTrue(out.contains("Rs.50000"))
        assertTrue(out.contains("XX1234"))
        assertFalse(out.contains("634512987654"))
        assertTrue(out.contains("**********54"))
        assertEquals(160, AlertParser.redact("x".repeat(300)).length)
    }

    @Test
    fun handlesNonBreakingSpaces() {
        val p = AlertParser.parse("Rs.450\u00A0debited from A/c\u00A0XX1234", receivedAt)
        assertNotNull(p)
        assertEquals(45000L, p!!.amount)
    }
}
