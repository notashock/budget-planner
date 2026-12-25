package com.budgetplanner.budget_mobile.capture

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.SystemClock
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import org.json.JSONObject
import java.util.concurrent.Executor
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.round

/**
 * Where the phone was when a bank SMS came in, so a spend logged from the
 * notification has a place (the server names the spot). A last known fix is
 * used only when it is still good; otherwise the phone is asked for a new one.
 * With the app closed, Android 10+ gives neither without "Allow all the time".
 * A catch-up scan of old SMS gets none, and the app asks for a place instead.
 */
object AlertLocation {
    /** An SMS older than this is not from where the phone is now. */
    private const val MAX_AGE_MS = 15 * 60_000L

    /** A broadcast gets about 10 seconds from Android; stop well inside it. */
    const val WAIT_MS = 8_000L

    /** Without background permission a new fix will probably not come: don't hold the entry long. */
    private const val WAIT_UNLIKELY_MS = 3_000L

    private const val GOOD_METRES = 150.0
    private const val WALKING_METRES_PER_S = 1.4

    fun isRecent(receivedAt: Long, now: Long = System.currentTimeMillis()): Boolean = abs(now - receivedAt) <= MAX_AGE_MS

    fun has(payload: JSONObject): Boolean = payload.has("locationLat") && payload.has("locationLng")

    fun put(payload: JSONObject, latitude: Double, longitude: Double): JSONObject =
        payload.put("locationLat", round5(latitude)).put("locationLng", round5(longitude))

    private fun round5(v: Double) = round(v * 1e5) / 1e5

    /** How far off a fix can be by now: its own error, plus walking away since it was taken. */
    internal fun uncertainty(accuracyMetres: Float, ageMs: Long): Double =
        accuracyMetres + maxOf(0L, ageMs) / 1000.0 * WALKING_METRES_PER_S

    /** Good enough to use without waiting for a better one. */
    internal fun isGood(accuracyMetres: Float, ageMs: Long): Boolean = uncertainty(accuracyMetres, ageMs) <= GOOD_METRES

    fun hasPrecise(context: Context): Boolean = granted(context, Manifest.permission.ACCESS_FINE_LOCATION)

    /** Location also works while the app is closed. */
    fun hasAlways(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || granted(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION)

    private fun granted(context: Context, permission: String) =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    private class Reply(val fix: Location?)

    /**
     * The best fix available before [deadline] (SystemClock.elapsedRealtime).
     * Blocks, so never call it on the main thread.
     */
    fun find(context: Context, deadline: Long): Location? {
        if (!hasPrecise(context) && !granted(context, Manifest.permission.ACCESS_COARSE_LOCATION)) return null
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
        val fixes = ArrayList<Location>()
        for (provider in lm.getProviders(true)) {
            quietly { lm.getLastKnownLocation(provider) }?.let { fixes.add(it) }
        }
        best(fixes)?.let { if (isGood(it.accuracy, ageMs(it))) return it }

        val until = if (hasAlways(context)) deadline else minOf(deadline, SystemClock.elapsedRealtime() + WAIT_UNLIKELY_MS)
        val replies = LinkedBlockingQueue<Reply>()
        val cancel = CancellationSignal()
        val direct = Executor { it.run() }
        var waiting = 0
        // Every provider at once: indoors GPS may never answer, but Wi-Fi and cell do.
        for (provider in lm.getProviders(true)) {
            if (provider == LocationManager.PASSIVE_PROVIDER) continue
            quietly {
                LocationManagerCompat.getCurrentLocation(lm, provider, cancel, direct) { replies.add(Reply(it)) }
                waiting++
            }
        }
        try {
            while (waiting > 0) {
                val left = until - SystemClock.elapsedRealtime()
                if (left <= 0) break
                val fix = (replies.poll(left, TimeUnit.MILLISECONDS) ?: break).fix
                waiting--
                if (fix == null) continue
                fixes.add(fix)
                if (isGood(fix.accuracy, ageMs(fix))) break
            }
        } finally {
            cancel.cancel()
        }
        return best(fixes)
    }

    private fun ageMs(fix: Location) = (SystemClock.elapsedRealtimeNanos() - fix.elapsedRealtimeNanos) / 1_000_000L

    private fun best(fixes: List<Location>): Location? =
        fixes.filter { ageMs(it) <= MAX_AGE_MS }.minByOrNull { uncertainty(it.accuracy, ageMs(it)) }

    private inline fun <T> quietly(block: () -> T): T? = try {
        block()
    } catch (_: SecurityException) {
        null // that provider needs a permission we don't have
    } catch (_: IllegalArgumentException) {
        null // provider gone
    }
}
