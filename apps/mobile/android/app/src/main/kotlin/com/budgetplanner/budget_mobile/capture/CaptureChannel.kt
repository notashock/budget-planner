package com.budgetplanner.budget_mobile.capture

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * `budget_planner/capture`: how Flutter (lib/services/capture_service.dart)
 * sets up and reads SMS capture. Answers that carry lists are JSON strings.
 * Anything that reads the inbox or the queue runs off the UI thread.
 */
class CaptureChannel(
    private val context: Context,
    private val requestPermissions: (callback: (Boolean) -> Unit) -> Unit,
    private val requestLocation: (callback: (Boolean) -> Unit) -> Unit,
    private val requestBattery: () -> Unit,
    private val openAutostart: () -> Unit,
    private val takeLaunchTarget: () -> String?,
) : MethodChannel.MethodCallHandler {
    private val main = Handler(Looper.getMainLooper())
    private val background = Executors.newSingleThreadExecutor()

    private fun async(result: MethodChannel.Result, block: () -> Any?) {
        background.execute {
            try {
                val value = block()
                main.post { result.success(value) }
            } catch (e: Exception) {
                main.post { result.error("capture_failed", e.message ?: e.toString(), null) }
            }
        }
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        val config = CaptureConfig.get(context)
        when (call.method) {
            "status" -> async(result) { status(config).toString() }

            "configure" -> {
                val wasOn = config.enabled
                call.argument<String>("baseUrl")?.let { config.baseUrl = it }
                call.argument<String>("owner")?.let { config.owner = it }
                call.argument<String>("token")?.let { config.token = it }
                call.argument<List<String>>("quickCategories")?.let { config.quickCategories = it }
                call.argument<List<String>>("knownCategories")?.let { config.knownCategories = it }
                call.argument<Boolean>("silent")?.let { config.silent = it }
                call.argument<Boolean>("enabled")?.let { on ->
                    config.enabled = on
                    if (on && !wasOn) {
                        config.enabledAt = System.currentTimeMillis()
                        config.smsCheckpoint = -1L
                    }
                }
                if (config.canCapture) {
                    CaptureSendWorker.schedulePeriodicScan(context)
                    CaptureSendWorker.enqueue(context)
                }
                result.success(null)
            }

            "setTemplates" -> async(result) {
                config.saveTemplates(call.argument<String>("json") ?: error("json missing"))
                null
            }

            // [{code, name, senders: [..], status: tracked|ignored, known}]
            "setBanks" -> {
                val banks = call.argument<List<Map<String, Any?>>>("banks").orEmpty()
                val tracked = config.trackedBanks.toMutableSet()
                val ignored = config.ignoredBanks.toMutableSet()
                val custom = config.customBanks.associateBy { it.code }.toMutableMap()
                for (b in banks) {
                    val code = (b["code"] as? String)?.uppercase() ?: continue
                    @Suppress("UNCHECKED_CAST")
                    val senders = (b["senders"] as? List<String>).orEmpty().map { it.uppercase() }
                    if (b["status"] == "ignored") {
                        tracked.remove(code)
                        ignored.add(code)
                        ignored.addAll(senders)
                    } else {
                        tracked.add(code)
                        ignored.remove(code)
                        ignored.removeAll(senders.toSet())
                        if (b["known"] != true) custom[code] = Bank(code, (b["name"] as? String) ?: code, "bank", senders)
                    }
                }
                config.trackedBanks = tracked
                config.ignoredBanks = ignored
                config.customBanks = custom.values.toList()
                result.success(null)
            }

            "requestPermissions" -> requestPermissions { granted -> result.success(granted) }

            "requestLocation" -> requestLocation { granted -> result.success(granted) }

            "requestBattery" -> {
                requestBattery()
                result.success(null)
            }

            "openAutostart" -> {
                config.autostartOpened = true
                openAutostart()
                result.success(null)
            }

            "discover" -> async(result) { SmsSource.discover(context).toString() }

            "catchUp" -> async(result) {
                if (config.canCapture) SmsSource.catchUp(context) else 0
            }

            "parse" -> {
                val text = call.argument<String>("text").orEmpty()
                val sender = call.argument<String>("sender")
                val parsed = AlertParser.parse(text, System.currentTimeMillis())
                val bank = config.directory().run { sender?.let { bankForSms(it, text) } ?: bankInText(text) }
                val out = JSONObject().put("bank", bank?.name ?: JSONObject.NULL)
                if (parsed != null) {
                    out.put("parsed", CapturePipeline.payloadOf(parsed, bank?.code, text, System.currentTimeMillis()))
                }
                result.success(out.toString())
            }

            "queue" -> async(result) {
                val arr = JSONArray()
                for (item in CaptureStore.get(context).list(config.owner)) {
                    arr.put(
                        JSONObject()
                            .put("localId", item.id)
                            .put("kind", item.kind)
                            // Still finding its place: to the app that is one more alert waiting to be sent.
                            .put("state", if (item.state == CaptureStore.STATE_LOCATING) CaptureStore.STATE_QUEUED else item.state)
                            .put("serverId", item.serverId ?: JSONObject.NULL)
                            .put("answer", item.answer ?: JSONObject.NULL)
                            .put("answerState", item.answerState ?: JSONObject.NULL)
                            .put("sender", item.sender)
                            .put("detection", item.payload),
                    )
                }
                arr.toString()
            }

            // The app's inbox answered it (already sent from Flutter): close the matching prompt.
            "markAnswered" -> async(result) {
                val serverId = call.argument<String>("serverId") ?: error("serverId missing")
                val store = CaptureStore.get(context)
                store.markAnsweredByServerId(config.owner, serverId, JSONObject().put("fromApp", true))
                store.list(config.owner).firstOrNull { it.serverId == serverId }?.let { CaptureNotifier.cancel(context, it.id) }
                null
            }

            "flush" -> {
                CaptureSendWorker.enqueue(context)
                result.success(null)
            }

            // Sign-out or "turn off": forget the token and wipe the queue (C-27, C-29).
            "wipe" -> async(result) {
                config.clearSession()
                CaptureStore.get(context).wipe()
                CaptureNotifier.cancelAll(context)
                CaptureSendWorker.cancelAll(context)
                null
            }

            "takeLaunchTarget" -> result.success(takeLaunchTarget())

            else -> result.notImplemented()
        }
    }

    private fun batteryUnrestricted(): Boolean {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    private fun status(config: CaptureConfig): JSONObject {
        val store = CaptureStore.get(context)
        return JSONObject()
            .put("smsAvailable", SmsSource.AVAILABLE)
            .put("smsPermission", SmsSource.hasPermission(context))
            .put("notificationPermission", CaptureNotifier.canNotify(context))
            .put("locationAlways", AlertLocation.hasPrecise(context) && AlertLocation.hasAlways(context))
            .put("batteryUnrestricted", batteryUnrestricted())
            .put("autostartOff", Autostart.isOff(context, config.autostartOpened))
            .put("enabled", config.enabled)
            .put("hasToken", config.token != null)
            .put("tokenRejected", config.tokenRejected)
            .put("owner", config.owner)
            .put("silent", config.silent)
            .put("trackedBanks", JSONArray(config.trackedBanks.toList()))
            .put("ignoredBanks", JSONArray(config.ignoredBanks.toList()))
            .put("templatesVersion", config.directory().version)
            .put("waiting", if (config.owner.isEmpty()) 0 else store.waitingCount(config.owner))
    }
}
