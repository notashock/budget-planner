package com.budgetplanner.budget_mobile.capture

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Which location is good enough to tag a bank SMS with. */
class AlertLocationTest {
    private val minute = 60_000L

    @Test
    fun aFreshFixIsUsedAtOnce() {
        assertTrue(AlertLocation.isGood(20f, 0))
        assertTrue(AlertLocation.isGood(30f, minute))
    }

    @Test
    fun anOldOrVagueFixMakesThePhoneLookAgain() {
        assertFalse(AlertLocation.isGood(5f, 10 * minute))
        assertFalse(AlertLocation.isGood(2_000f, 0))
    }

    @Test
    fun aRecentFixBeatsAnOlderSharperOne() {
        assertTrue(AlertLocation.uncertainty(40f, minute) < AlertLocation.uncertainty(5f, 14 * minute))
    }

    @Test
    fun onlyARecentSmsGetsThePhonesLocation() {
        val now = 1_765_000_000_000L
        assertTrue(AlertLocation.isRecent(now - 5 * minute, now))
        assertFalse(AlertLocation.isRecent(now - 16 * minute, now))
    }

    @Test
    fun coordinatesAreRoundedToAboutAMetre() {
        val payload = AlertLocation.put(JSONObject(), 17.385044123, 78.486671987)
        assertTrue(AlertLocation.has(payload))
        assertEquals(17.38504, payload.getDouble("locationLat"), 0.0)
        assertEquals(78.48667, payload.getDouble("locationLng"), 0.0)
    }
}
