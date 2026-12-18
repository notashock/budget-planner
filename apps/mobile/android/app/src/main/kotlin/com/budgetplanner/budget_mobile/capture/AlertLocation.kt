package com.budgetplanner.budget_mobile.capture

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.SystemClock
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.round

/**
 * Where the phone was when a bank SMS came in, so a spend logged from the
 * notification still has a place (the server names the spot). Best effort:
 * Android's last known fix, only when location is allowed, and only when that
 * fix and the SMS are both recent. A catch-up scan of old SMS gets none, and
 * the app asks for a place before logging those.
 */
object AlertLocation {
    private const val MAX_AGE_MS = 15 * 60_000L

    fun attach(context: Context, payload: JSONObject, receivedAt: Long) {
        if (payload.has("locationLat")) return
        if (abs(System.currentTimeMillis() - receivedAt) > MAX_AGE_MS) return
        val fix = lastFix(context) ?: return
        payload.put("locationLat", round5(fix.latitude))
        payload.put("locationLng", round5(fix.longitude))
    }

    fun has(payload: JSONObject): Boolean = payload.has("locationLat") && payload.has("locationLng")

    private fun round5(v: Double) = round(v * 1e5) / 1e5

    private fun lastFix(context: Context): Location? {
        val fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !coarse) return null
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        return try {
            lm.getProviders(true)
                .mapNotNull { lm.getLastKnownLocation(it) }
                .filter { SystemClock.elapsedRealtimeNanos() - it.elapsedRealtimeNanos <= MAX_AGE_MS * 1_000_000L }
                .minByOrNull { it.accuracy }
        } catch (_: SecurityException) {
            null // background location not allowed
        } catch (_: IllegalArgumentException) {
            null
        }
    }
}
