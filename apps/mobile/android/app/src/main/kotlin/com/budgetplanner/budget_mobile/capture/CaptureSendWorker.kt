package com.budgetplanner.budget_mobile.capture

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/**
 * Answers that say nothing about the entry itself: too many requests, or the
 * first send is still being worked on. Taken as a verdict they would drop it.
 */
internal fun isTryAgainLater(code: Int, errorCode: String?): Boolean =
    code == 408 || code == 429 || (code == 409 && errorCode == "IDEMPOTENCY_IN_PROGRESS")

/**
 * Sends the native queue to the server when there is a network (plan rule 3):
 * new detections in batches (POST /api/v1/detections), then the answers given
 * from notifications (POST /api/v1/detections/:id/confirm or /ignore). The
 * server's fingerprint makes a resend safe (C-10, C-28). A 401 stops sending
 * and keeps the queue until the app issues a new capture token (C-27).
 */
class CaptureSendWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    private class HttpResult(val code: Int, val body: JSONObject?)

    private class AuthRejected : Exception()

    override fun doWork(): Result {
        val config = CaptureConfig.get(applicationContext)
        val token = config.token
        val owner = config.owner
        if (token == null || owner.isEmpty() || config.baseUrl.isEmpty() || config.tokenRejected) return Result.success()
        val store = CaptureStore.get(applicationContext)
        store.prune(owner)
        store.releaseStuck()
        return try {
            sendDetections(store, config, owner, token)
            sendAnswers(store, config, owner, token)
            Result.success()
        } catch (_: AuthRejected) {
            // The app may have put a new token in place while this was sending
            if (config.token != token) return Result.retry()
            config.tokenRejected = true
            Result.success()
        } catch (_: IOException) {
            Result.retry()
        }
    }

    private fun sendDetections(store: CaptureStore, config: CaptureConfig, owner: String, token: String) {
        while (true) {
            val batch = store.unsent(owner, BATCH)
            if (batch.isEmpty()) return
            val body = JSONObject().put("detections", JSONArray(batch.map { it.payload }))
            val res = post(config, token, "/api/v1/detections", body, keyFor("batch", batch.map { it.id }))
            when {
                res.code in 200..299 -> {
                    val saved = res.body?.optJSONObject("data")?.optJSONArray("detections")
                        ?: res.body?.optJSONArray("detections")
                        ?: throw IOException("Unreadable reply")
                    batch.forEachIndexed { i, item -> saveReply(store, item, saved.optJSONObject(i)) }
                    onSent?.invoke()
                }
                res.code == 400 || res.code == 422 -> {
                    // One bad item fails the whole batch on the server: find it by sending one at a time.
                    for (item in batch) {
                        val one = post(config, token, "/api/v1/detections", item.payload, keyFor("one", listOf(item.id)))
                        val saved = one.body?.optJSONObject("data")?.optJSONArray("detections")?.optJSONObject(0)
                        when {
                            one.code in 200..299 && saved != null -> {
                                saveReply(store, item, saved)
                                onSent?.invoke()
                            }
                            one.code in 400..499 -> store.markRejected(item.id)
                            else -> throw IOException("Server error ${one.code}")
                        }
                    }
                }
                else -> throw IOException("Server error ${res.code}")
            }
        }
    }

    /**
     * The server stored [item]: keeps its id and what it learned about payments like this one, so a
     * prompt still showing offers that category first.
     */
    private fun saveReply(store: CaptureStore, item: CapturedItem, saved: JSONObject?) {
        val id = saved?.optString("id").orEmpty()
        if (saved == null || id.isEmpty()) return store.markRejected(item.id)
        val category = saved.optString("suggestedCategory", "")
        val note = saved.optString("suggestedNote", "")
        store.markSent(item.id, id, category, note)
        if (item.answerState != null) return
        if (category.isNotEmpty()) store.get(item.id)?.let { CaptureNotifier.refreshDetection(applicationContext, it) }
    }

    private fun sendAnswers(store: CaptureStore, config: CaptureConfig, owner: String, token: String) {
        for (item in store.answersToSend(owner)) {
            val serverId = item.serverId ?: continue
            val answer = item.answer ?: continue
            val res = if (answer.optBoolean("ignore")) {
                post(config, token, "/api/v1/detections/$serverId/ignore", JSONObject(), keyFor("ignore", listOf(item.id)))
            } else {
                post(config, token, "/api/v1/detections/$serverId/confirm", answer, keyFor("confirm", listOf(item.id)))
            }
            when {
                res.code in 200..299 -> store.markAnswer(item.id, CaptureStore.ANSWER_DONE)
                // Already confirmed, ignored or merged elsewhere (the app, the web, a second phone).
                res.code == 409 -> store.markAnswer(item.id, CaptureStore.ANSWER_DONE)
                res.code in 400..499 -> store.markAnswer(item.id, CaptureStore.ANSWER_REJECTED)
                else -> throw IOException("Server error ${res.code}")
            }
        }
    }

    private fun keyFor(kind: String, ids: List<Long>): String {
        val raw = "capture|$kind|${ids.joinToString(",")}|${CaptureConfig.get(applicationContext).owner}"
        val d = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
        return "cap-" + d.take(16).joinToString("") { String.format(java.util.Locale.ROOT, "%02x", it) }
    }

    private fun post(config: CaptureConfig, token: String, path: String, body: JSONObject, idempotencyKey: String): HttpResult {
        val conn = URL(config.baseUrl + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 15_000
            conn.readTimeout = 20_000
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("Idempotency-Key", idempotencyKey)
            conn.setRequestProperty("X-Timezone-Offset", (TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60_000).toString())
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            if (code == 401) throw AuthRejected()
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            val json = try {
                if (text.isNotEmpty()) JSONObject(text) else null
            } catch (_: Exception) {
                null
            }
            if (isTryAgainLater(code, json?.optJSONObject("error")?.optString("code"))) throw IOException("Try later: $code")
            return HttpResult(code, json)
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        private const val BATCH = 50
        private const val SEND = "capture_send"
        private const val BACKSTOP = "capture_send_backstop"
        private const val SCAN = "capture_catch_up"

        /** Tells an open app that detections reached the server; runs off the main thread. */
        @Volatile
        var onSent: (() -> Unit)? = null

        fun enqueue(context: Context) {
            val request = OneTimeWorkRequestBuilder<CaptureSendWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            // APPEND_OR_REPLACE: an item queued while a send is running gets its own run after it.
            WorkManager.getInstance(context).enqueueUniqueWork(SEND, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
        }

        /** A send in case the search for a place never finishes; see [CapturePipeline.locate]. */
        fun enqueueBackstop(context: Context) {
            val request = OneTimeWorkRequestBuilder<CaptureSendWorker>()
                .setInitialDelay(45, TimeUnit.SECONDS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(BACKSTOP, ExistingWorkPolicy.REPLACE, request)
        }

        fun cancelBackstop(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(BACKSTOP)
        }

        /** Catch-up scan every 6 hours, only when the battery isn't low (plan rule 7). */
        fun schedulePeriodicScan(context: Context) {
            val request = PeriodicWorkRequestBuilder<CaptureScanWorker>(6, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiresBatteryNotLow(true).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(SCAN, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        fun cancelAll(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(SEND)
            WorkManager.getInstance(context).cancelUniqueWork(BACKSTOP)
            WorkManager.getInstance(context).cancelUniqueWork(SCAN)
        }
    }
}

/** Picks up bank SMS the receiver missed (app updated, phone off, receiver killed). */
class CaptureScanWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        if (!CaptureConfig.get(applicationContext).canCapture) return Result.success()
        return try {
            SmsSource.catchUp(applicationContext)
            Result.success()
        } catch (_: SecurityException) {
            Result.success() // SMS permission withdrawn: nothing to scan
        }
    }
}
