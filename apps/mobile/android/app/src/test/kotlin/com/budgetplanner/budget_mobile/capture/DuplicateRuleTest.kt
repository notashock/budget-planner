package com.budgetplanner.budget_mobile.capture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Two bank SMS about one payment are captured once; two real payments stay two. */
class DuplicateRuleTest {
    private val t0 = 1_765_000_000_000L
    private fun at(minutes: Double) = t0 + (minutes * 60_000).toLong()

    private fun read(text: String, receivedAt: Long, bank: String? = "HDFC"): DuplicateRule.Alert {
        val p = AlertParser.parse(text, receivedAt)!!
        return DuplicateRule.Alert(p.direction, p.amount, p.currency, bank, p.last4, p.reference, p.counterparty, receivedAt)
    }

    @Test
    fun twoAlertsForOneUpiPaymentAreOne() {
        val sent = read("Sent Rs.450.00 From HDFC Bank A/C *1234 To SWIGGY On 09/12/26 Ref 634512987654", at(0.0))
        val debited = read("Rs.450.00 debited from A/c XX1234 on 09-12-26 to VPA swiggy@icici UPI Ref 634512987654", at(1.0))
        assertTrue(DuplicateRule.isSameTransaction(sent, debited))
    }

    @Test
    fun theSameReferenceIsOneTransactionEvenHoursApart() {
        val first = read("Rs.450.00 debited from A/c XX1234 Ref 634512987654", at(0.0))
        val redelivered = read("Rs.450.00 debited from A/c XX1234 UPI:634512987654", at(300.0))
        assertTrue(DuplicateRule.isSameTransaction(first, redelivered))
    }

    @Test
    fun differentReferencesAreTwoPayments() {
        val a = read("Rs.20 debited from A/c XX1234 to CHAI Ref 634500000001", at(0.0))
        val b = read("Rs.20 debited from A/c XX1234 to CHAI Ref 634500000002", at(0.5))
        assertFalse(DuplicateRule.isSameTransaction(a, b))
    }

    @Test
    fun withoutReferencesOnlyCloseAlertsMatch() {
        val a = read("Spent Rs.799 On HDFC Bank Card 5678 At FLIPKART", at(0.0))
        val b = read("Rs.799 spent on Card XX5678 at FLIPKART", at(2.0))
        val later = read("Rs.799 spent on Card XX5678 at FLIPKART", at(30.0))
        assertTrue(DuplicateRule.isSameTransaction(a, b))
        assertFalse(DuplicateRule.isSameTransaction(a, later))
    }

    @Test
    fun differentMerchantsAccountsOrDirectionsAreDifferent() {
        val swiggy = read("Rs.450 debited from A/c XX1234 to SWIGGY", at(0.0))
        assertFalse(DuplicateRule.isSameTransaction(swiggy, read("Rs.450 debited from A/c XX1234 to ZOMATO", at(1.0))))
        assertFalse(DuplicateRule.isSameTransaction(swiggy, read("Rs.450 debited from A/c XX9999 to SWIGGY", at(1.0))))
        assertFalse(DuplicateRule.isSameTransaction(swiggy, read("Rs.450 credited to A/c XX1234 from SWIGGY", at(1.0))))
        assertFalse(DuplicateRule.isSameTransaction(swiggy, read("Rs.450 debited from A/c XX1234 to SWIGGY", at(1.0), bank = "SBI")))
        assertFalse(DuplicateRule.isSameTransaction(swiggy, read("Rs.451 debited from A/c XX1234 to SWIGGY", at(1.0))))
    }

    @Test
    fun theSameReferenceIsCertainButACloseMatchIsOnlyAskedAbout() {
        val a = read("Rs.20 debited from A/c XX1234 to CHAI Ref 634500000001", at(0.0))
        val sameRef = read("A/c XX1234 debited Rs.20 UPI Ref 634500000001", at(1.0))
        val noRef = read("Rs.20 debited from A/c XX1234 to CHAI", at(1.0))
        val noRefFirst = read("Rs.20 debited from A/c XX1234 to CHAI", at(0.0))
        assertEquals(DuplicateRule.Match.SAME_REFERENCE, DuplicateRule.match(a, sameRef))
        // Two ₹20 chais a minute apart with no reference: maybe two payments, so the user decides.
        assertEquals(DuplicateRule.Match.LOOKS_LIKE_REPEAT, DuplicateRule.match(a, noRef))
        assertEquals(DuplicateRule.Match.LOOKS_LIKE_REPEAT, DuplicateRule.match(noRefFirst, noRef))
        assertEquals(DuplicateRule.Match.NONE, DuplicateRule.match(a, read("Rs.20 debited from A/c XX1234 to CHAI", at(10.0))))
    }
}
