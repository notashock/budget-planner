package com.budgetplanner.budget_mobile.capture

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.annotation.RequiresApi
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Capture settings the background code needs without Flutter: on/off, the
 * server, the capture token (C-27), whose phone it is (C-29), the quick
 * categories and the banks the user tracks or ignores. Flutter writes them
 * through the capture MethodChannel.
 *
 * The capture token is encrypted with an AES key kept in the Android Keystore,
 * so a copy of the app's files alone can't be used to post to the server.
 */
class CaptureConfig private constructor(private val context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    var enabled: Boolean
        get() = prefs.getBoolean("enabled", false)
        set(v) = prefs.edit().putBoolean("enabled", v).apply()

    var baseUrl: String
        get() = prefs.getString("baseUrl", "") ?: ""
        set(v) = prefs.edit().putString("baseUrl", v.trimEnd('/')).apply()

    /** User id the token and the queue belong to. */
    var owner: String
        get() = prefs.getString("owner", "") ?: ""
        set(v) = prefs.edit().putString("owner", v).apply()

    /** The server refused the token (401): stop sending until Flutter issues a new one. */
    var tokenRejected: Boolean
        get() = prefs.getBoolean("tokenRejected", false)
        set(v) = prefs.edit().putBoolean("tokenRejected", v).apply()

    /** Quiet notifications (no sound) for people who pay at a counter in a hurry. */
    /** The user has been to the phone maker's Autostart page. */
    var autostartOpened: Boolean
        get() = prefs.getBoolean("autostartOpened", false)
        set(v) = prefs.edit().putBoolean("autostartOpened", v).apply()

    var silent: Boolean
        get() = prefs.getBoolean("silent", false)
        set(v) = prefs.edit().putBoolean("silent", v).apply()

    /** Last SMS inbox row the catch-up scan has seen. */
    var smsCheckpoint: Long
        get() = prefs.getLong("smsCheckpoint", -1L)
        set(v) = prefs.edit().putLong("smsCheckpoint", v).apply()

    /** When capture was turned on: the catch-up scan never reaches back before it. */
    var enabledAt: Long
        get() = prefs.getLong("enabledAt", 0L)
        set(v) = prefs.edit().putLong("enabledAt", v).apply()

    /** The user's two most used spend categories, for the notification buttons. */
    var quickCategories: List<String>
        get() = readList("quickCategories").ifEmpty { listOf("Food", "Shopping") }
        set(v) = writeList("quickCategories", v.filter { it.isNotBlank() }.take(2))

    /** Every category the user has, to read a typed reply like "food lunch with ravi". */
    var knownCategories: List<String>
        get() = readList("knownCategories")
        set(v) = writeList("knownCategories", v.filter { it.isNotBlank() }.take(100))

    /** Bank codes the user turned down: their SMS are never read again. */
    var ignoredBanks: Set<String>
        get() = readList("ignoredBanks").toSet()
        set(v) = writeList("ignoredBanks", v.toList())

    /** Bank codes the user confirmed (discovery or the "new bank" prompt). */
    var trackedBanks: Set<String>
        get() = readList("trackedBanks").toSet()
        set(v) = writeList("trackedBanks", v.toList())

    /** Senders the user named themselves ("Unknown sender ABCBNK"), as extra banks. */
    var customBanks: List<Bank>
        get() {
            val raw = prefs.getString("customBanks", null) ?: return emptyList()
            return try {
                val arr = JSONArray(raw)
                List(arr.length()) {
                    val o = arr.getJSONObject(it)
                    val s = o.getJSONArray("smsSenders")
                    Bank(o.getString("code"), o.getString("name"), o.optString("type", "bank"), List(s.length()) { i -> s.getString(i) })
                }
            } catch (_: Exception) {
                emptyList()
            }
        }
        set(v) {
            val arr = JSONArray()
            for (b in v) {
                arr.put(JSONObject().put("code", b.code).put("name", b.name).put("type", b.type).put("smsSenders", JSONArray(b.smsSenders)))
            }
            prefs.edit().putString("customBanks", arr.toString()).apply()
            directory = null
        }

    var token: String?
        get() {
            val stored = prefs.getString("token", null) ?: return null
            return try {
                TokenCipher.decrypt(stored)
            } catch (_: Exception) {
                null // Keystore key gone (restore to a new phone): Flutter issues a new token
            }
        }
        set(v) {
            if (v.isNullOrEmpty()) {
                prefs.edit().remove("token").apply()
            } else {
                prefs.edit().putString("token", TokenCipher.encrypt(v)).putBoolean("tokenRejected", false).apply()
            }
        }

    /** Capture runs only when it is on, someone is signed in, and the token works. */
    val canCapture: Boolean
        get() = enabled && enabledAt > 0 && owner.isNotEmpty() && baseUrl.isNotEmpty() && prefs.contains("token") && !tokenRejected

    /** Sign-out or "turn off": forget the token and the user; the queue is wiped by the caller. */
    fun clearSession() {
        prefs.edit().remove("token").remove("owner").putBoolean("enabled", false).putBoolean("tokenRejected", false).apply()
    }

    /** Bank list: the newer of the server's saved copy and the one built into the APK. */
    fun directory(): BankDirectory {
        directory?.let { return it }
        val saved = File(context.filesDir, TEMPLATES_FILE)
        val base = listOf(
            { context.assets.open(BUNDLED_TEMPLATES).bufferedReader().use { it.readText() } },
            { saved.readText() },
        ).mapNotNull { read ->
            try {
                BankDirectory.parse(read())
            } catch (_: Exception) {
                null // not saved yet, or unreadable
            }
        }.maxByOrNull { it.version } ?: BankDirectory(emptyList())
        return base.withExtra(customBanks).also { directory = it }
    }

    /** Saves the server's sender list (GET /api/v1/capture/templates). Throws if it doesn't parse. */
    fun saveTemplates(json: String) {
        BankDirectory.parse(json)
        File(context.filesDir, TEMPLATES_FILE).writeText(json)
        directory = null
    }

    private fun readList(key: String): List<String> {
        val raw = prefs.getString(key, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            List(arr.length()) { arr.getString(it) }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun writeList(key: String, values: List<String>) {
        prefs.edit().putString(key, JSONArray(values).toString()).apply()
    }

    companion object {
        private const val PREFS = "budget_planner_capture"
        private const val TEMPLATES_FILE = "capture_senders.json"
        private const val BUNDLED_TEMPLATES = "capture/senders.json"

        @Volatile private var instance: CaptureConfig? = null

        // Parsed once per process: the receiver's sender check must stay O(1).
        @Volatile private var directory: BankDirectory? = null

        fun get(context: Context): CaptureConfig =
            instance ?: synchronized(this) {
                instance ?: CaptureConfig(context.applicationContext).also { instance = it }
            }
    }
}

/** AES-GCM with a non-exportable Keystore key. Android 5 (no Keystore AES) keeps the text as is. */
private object TokenCipher {
    private const val ALIAS = "budget_planner_capture_token"
    private const val PLAIN = "plain:"

    @RequiresApi(Build.VERSION_CODES.M)
    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build(),
        )
        return gen.generateKey()
    }

    fun encrypt(text: String): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return PLAIN + text
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val out = cipher.doFinal(text.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(out, Base64.NO_WRAP)
    }

    fun decrypt(stored: String): String {
        if (stored.startsWith(PLAIN)) return stored.removePrefix(PLAIN)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) error("No Keystore AES before Android 6")
        val (iv, data) = stored.split(":", limit = 2)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
        return String(cipher.doFinal(Base64.decode(data, Base64.NO_WRAP)), Charsets.UTF_8)
    }
}
