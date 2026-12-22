package com.budgetplanner.budget_mobile.capture

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SendAnswerTest {
    @Test
    fun busyServerIsAskedAgainAndARealAnswerIsKept() {
        assertTrue(isTryAgainLater(429, "RATE_LIMITED"))
        assertTrue(isTryAgainLater(408, null))
        assertTrue(isTryAgainLater(409, "IDEMPOTENCY_IN_PROGRESS"))
        assertFalse(isTryAgainLater(409, "CONFLICT"))
        assertFalse(isTryAgainLater(409, null))
        assertFalse(isTryAgainLater(400, "VALIDATION_ERROR"))
        assertFalse(isTryAgainLater(200, null))
    }
}
