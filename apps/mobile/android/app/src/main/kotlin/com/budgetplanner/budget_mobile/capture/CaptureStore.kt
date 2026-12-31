package com.budgetplanner.budget_mobile.capture

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject

/** One captured bank alert waiting on the phone. */
data class CapturedItem(
    val id: Long,
    val owner: String,
    val kind: String,
    val bankCode: String?,
    val sender: String,
    val payload: JSONObject,
    val state: String,
    val serverId: String?,
    val answer: JSONObject?,
    val answerState: String?,
    val receivedAt: Long,
)

/**
 * The native queue (plan section 3, rule 10): one SQLite table in the app's
 * private storage. The receiver writes a row, the notification action writes
 * the answer, and [CaptureSendWorker] sends both. Rows are kept 7 days after
 * they are done, so a late tap on an old notification still finds its row.
 *
 * state: locating (waiting a few seconds for a place, then queued) · queued (to send) · held (new-bank prompt, not sent unless tracked) · sent · rejected
 * answer_state: null (no answer yet) · queued · done · rejected
 */
class CaptureStore private constructor(context: Context) :
    SQLiteOpenHelper(context, "capture_queue.db", null, 1) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE items (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              owner TEXT NOT NULL,
              local_key TEXT NOT NULL UNIQUE,
              kind TEXT NOT NULL,
              bank_code TEXT,
              sender TEXT NOT NULL,
              payload TEXT NOT NULL,
              state TEXT NOT NULL,
              server_id TEXT,
              answer TEXT,
              answer_state TEXT,
              received_at INTEGER NOT NULL,
              created_at INTEGER NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL("CREATE INDEX items_owner_state ON items(owner, state)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    /** Stores a new alert. Returns its id, or null when the same message was already captured. */
    fun insert(owner: String, localKey: String, kind: String, bankCode: String?, sender: String, payload: JSONObject, receivedAt: Long, locating: Boolean = false): Long? {
        val values = ContentValues().apply {
            put("owner", owner)
            put("local_key", localKey)
            put("kind", kind)
            put("bank_code", bankCode)
            put("sender", sender)
            put("payload", payload.toString())
            put(
                "state",
                when {
                    kind == KIND_NEW_BANK -> STATE_HELD
                    locating -> STATE_LOCATING
                    else -> STATE_QUEUED
                },
            )
            put("received_at", receivedAt)
            put("created_at", System.currentTimeMillis())
        }
        val id = writableDatabase.insertWithOnConflict("items", null, values, SQLiteDatabase.CONFLICT_IGNORE)
        return if (id == -1L) null else id
    }

    fun get(id: Long): CapturedItem? = query("id = ?", arrayOf(id.toString())).firstOrNull()

    fun unsent(owner: String, limit: Int): List<CapturedItem> =
        query("owner = ? AND state = ?", arrayOf(owner, STATE_QUEUED), "id ASC", limit)

    fun answersToSend(owner: String): List<CapturedItem> =
        query("owner = ? AND state = ? AND answer_state = ?", arrayOf(owner, STATE_SENT, ANSWER_QUEUED), "id ASC", 50)

    /** This user's alerts from the last 7 days around [at], to spot a second alert for one transaction. */
    fun recent(owner: String, at: Long): List<CapturedItem> = query(
        "owner = ? AND received_at > ? AND state != ?",
        arrayOf(owner, (at - KEEP_MS).toString(), STATE_REJECTED),
        "received_at DESC",
        500,
    )

    fun held(owner: String, sender: String): List<CapturedItem> =
        query("owner = ? AND state = ? AND sender = ?", arrayOf(owner, STATE_HELD, sender))

    /** Everything this user has waiting or recently answered, newest first, for the app's inbox. */
    fun list(owner: String): List<CapturedItem> = query("owner = ?", arrayOf(owner), "received_at DESC", 200)

    fun waitingCount(owner: String): Int = query(
        "owner = ? AND state IN (?, ?, ?) AND (answer_state IS NULL OR answer_state = ?)",
        arrayOf(owner, STATE_LOCATING, STATE_QUEUED, STATE_SENT, ANSWER_QUEUED),
    ).size

    /**
     * The search for a place is over: saves it if there is one, and lets the
     * alert go to the server. An alert already sent is left as it was sent.
     */
    fun finishLocating(id: Long, latitude: Double?, longitude: Double?) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val item = get(id)
            if (item != null && item.state in setOf(STATE_LOCATING, STATE_HELD)) {
                update(id) {
                    if (latitude != null && longitude != null) {
                        put("payload", AlertLocation.put(item.payload, latitude, longitude).toString())
                    }
                    if (item.state == STATE_LOCATING) put("state", STATE_QUEUED)
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    /** Alerts whose search for a place was cut off (Android killed the app): send them without one. */
    fun releaseStuck() {
        writableDatabase.update(
            "items",
            ContentValues().apply { put("state", STATE_QUEUED) },
            "state = ? AND created_at < ?",
            arrayOf(STATE_LOCATING, (System.currentTimeMillis() - LOCATING_LIMIT_MS).toString()),
        )
    }

    fun markSent(id: Long, serverId: String, suggestedCategory: String = "", suggestedNote: String = "") {
        val payload = get(id)?.payload
        update(id) {
            put("state", STATE_SENT)
            put("server_id", serverId)
            if (payload != null && (suggestedCategory.isNotEmpty() || suggestedNote.isNotEmpty())) {
                if (suggestedCategory.isNotEmpty()) payload.put("suggestedCategory", suggestedCategory)
                if (suggestedNote.isNotEmpty()) payload.put("suggestedNote", suggestedNote)
                put("payload", payload.toString())
            }
        }
    }

    fun markRejected(id: Long) = update(id) { put("state", STATE_REJECTED) }

    /** A tracked new bank: its held messages join the send queue under that bank. */
    fun release(id: Long, bankCode: String, payload: JSONObject) = update(id) {
        put("state", STATE_QUEUED)
        put("kind", KIND_TXN)
        put("bank_code", bankCode)
        put("payload", payload.toString())
    }

    fun delete(id: Long) {
        writableDatabase.delete("items", "id = ?", arrayOf(id.toString()))
    }

    fun setAnswer(id: Long, answer: JSONObject) = update(id) {
        put("answer", answer.toString())
        put("answer_state", ANSWER_QUEUED)
    }

    fun markAnswer(id: Long, state: String) = update(id) { put("answer_state", state) }

    /** Answered in the app's inbox (already sent from Flutter): only keep the local row in step. */
    fun markAnsweredByServerId(owner: String, serverId: String, answer: JSONObject) {
        val values = ContentValues().apply {
            put("answer", answer.toString())
            put("answer_state", ANSWER_DONE)
        }
        writableDatabase.update("items", values, "owner = ? AND server_id = ?", arrayOf(owner, serverId))
    }

    /** Drops finished rows older than 7 days and rows of other users (C-29). */
    fun prune(owner: String) {
        val cutoff = System.currentTimeMillis() - KEEP_MS
        writableDatabase.delete(
            "items",
            "owner != ? OR (created_at < ? AND (state IN (?, ?) OR answer_state IN (?, ?) OR (state = ? AND answer_state IS NULL)))",
            arrayOf(owner, cutoff.toString(), STATE_REJECTED, STATE_HELD, ANSWER_DONE, ANSWER_REJECTED, STATE_SENT),
        )
    }

    fun wipe() {
        writableDatabase.delete("items", null, null)
    }

    private inline fun update(id: Long, block: ContentValues.() -> Unit) {
        writableDatabase.update("items", ContentValues().apply(block), "id = ?", arrayOf(id.toString()))
    }

    private fun query(where: String, args: Array<String>, order: String? = null, limit: Int? = null): List<CapturedItem> {
        val out = ArrayList<CapturedItem>()
        readableDatabase.query("items", null, where, args, null, null, order, limit?.toString()).use { c ->
            while (c.moveToNext()) out.add(read(c))
        }
        return out
    }

    private fun read(c: Cursor): CapturedItem {
        fun s(col: String): String? = c.getColumnIndexOrThrow(col).let { if (c.isNull(it)) null else c.getString(it) }
        return CapturedItem(
            id = c.getLong(c.getColumnIndexOrThrow("id")),
            owner = s("owner") ?: "",
            kind = s("kind") ?: KIND_TXN,
            bankCode = s("bank_code"),
            sender = s("sender") ?: "",
            payload = JSONObject(s("payload") ?: "{}"),
            state = s("state") ?: STATE_QUEUED,
            serverId = s("server_id"),
            answer = s("answer")?.let { JSONObject(it) },
            answerState = s("answer_state"),
            receivedAt = c.getLong(c.getColumnIndexOrThrow("received_at")),
        )
    }

    companion object {
        const val KIND_TXN = "txn"
        const val KIND_NEW_BANK = "new_bank"
        const val STATE_LOCATING = "locating"
        const val STATE_QUEUED = "queued"
        const val STATE_HELD = "held"
        const val STATE_SENT = "sent"
        const val STATE_REJECTED = "rejected"
        const val ANSWER_QUEUED = "queued"
        const val ANSWER_DONE = "done"
        const val ANSWER_REJECTED = "rejected"
        private const val LOCATING_LIMIT_MS = 20_000L
        private const val KEEP_MS = 7L * 24 * 60 * 60 * 1000

        @Volatile private var instance: CaptureStore? = null

        fun get(context: Context): CaptureStore =
            instance ?: synchronized(this) {
                instance ?: CaptureStore(context.applicationContext).also { instance = it }
            }
    }
}
