package com.budgetplanner.budget_mobile

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.WindowManager
import androidx.activity.result.contract.ActivityResultContracts
import com.budgetplanner.budget_mobile.capture.AlertLocation
import com.budgetplanner.budget_mobile.capture.Autostart
import com.budgetplanner.budget_mobile.capture.CaptureChannel
import com.budgetplanner.budget_mobile.capture.CaptureNotifier
import com.budgetplanner.budget_mobile.capture.CaptureSendWorker
import com.budgetplanner.budget_mobile.capture.SmsSource
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

// FlutterFragmentActivity: local_auth shows the system BiometricPrompt, which needs a FragmentActivity.
class MainActivity : FlutterFragmentActivity() {
    // SMS capture: what the tapped notification asked to open ("inbox"), read once by Flutter.
    private var launchTarget: String? = null
    // The links the browser came back with after Google's pages, by host, each read once by Flutter.
    private val googleReturns = mutableMapOf<String, String>()
    private var permissionCallback: ((Boolean) -> Unit)? = null

    private val permissionRequest = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val callback = permissionCallback
        permissionCallback = null
        // Notifications are optional (the inbox still works); SMS ones are not.
        callback?.invoke(SmsSource.permissions.all { granted[it] == true || checkSelfPermissionCompat(it) })
    }

    private var locationCallback: ((Boolean) -> Unit)? = null
    private var locationAskedAt = 0L

    private val backgroundRequest = registerForActivityResult(ActivityResultContracts.RequestPermission()) { locationAnswered() }

    // Precise location first; Android only offers "Allow all the time" once that is given.
    private val locationRequest = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (AlertLocation.hasPrecise(this) && !AlertLocation.hasAlways(this)) {
            locationAskedAt = SystemClock.elapsedRealtime()
            backgroundRequest.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        } else {
            locationAnswered()
        }
    }

    private fun locationAnswered() {
        val granted = AlertLocation.hasPrecise(this) && AlertLocation.hasAlways(this)
        // Answered faster than anyone can tap: Android no longer asks after repeated refusals, so open its settings page.
        if (!granted && SystemClock.elapsedRealtime() - locationAskedAt < 400) {
            open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
        }
        val callback = locationCallback
        locationCallback = null
        callback?.invoke(granted)
    }

    private fun askLocationAlways(callback: (Boolean) -> Unit) {
        locationCallback?.invoke(false)
        locationCallback = callback
        locationAskedAt = SystemClock.elapsedRealtime()
        if (AlertLocation.hasPrecise(this)) {
            if (AlertLocation.hasAlways(this)) locationAnswered() else backgroundRequest.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        } else {
            locationRequest.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
    }

    /** "Let the app run in the background?": without it a battery saver can hold back the SMS or the send. */
    @SuppressLint("BatteryLife") // side-loaded `sms` build only; the permission is not in `nosms`
    private fun askBatteryUnrestricted() {
        if (!open(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", packageName, null)))) {
            open(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    private fun openAutostart() {
        val opened = try {
            open(Autostart.page)
        } catch (_: SecurityException) {
            false // some versions keep the page to themselves
        }
        if (!opened) open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    private fun open(intent: Intent): Boolean = try {
        startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    }

    private fun checkSelfPermissionCompat(permission: String): Boolean =
        androidx.core.content.ContextCompat.checkSelfPermission(this, permission) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        useFastestDisplayMode()
        readLaunchTarget(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readLaunchTarget(intent)
    }

    /** Some phones keep an app at 60 Hz until it asks for more. Same resolution, highest rate. */
    private fun useFastestDisplayMode() {
        @Suppress("DEPRECATION")
        val display = windowManager.defaultDisplay ?: return
        val now = display.mode
        val fastest = display.supportedModes
            .filter { it.physicalWidth == now.physicalWidth && it.physicalHeight == now.physicalHeight }
            .maxByOrNull { it.refreshRate } ?: return
        if (fastest.refreshRate > now.refreshRate) {
            window.attributes = window.attributes.apply { preferredDisplayModeId = fastest.modeId }
        }
    }

    private fun readLaunchTarget(intent: Intent?) {
        if (intent?.action == CaptureNotifier.ACTION_OPEN_INBOX) launchTarget = "inbox"
        intent?.data?.takeIf { it.scheme == "budgetplanner" && it.host in setOf("gmail", "signin") }?.let {
            googleReturns[it.host!!] = it.toString()
            intent.data = null // a recreated activity gets the same intent again
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        // App lock on: keep balances out of screenshots and the recents thumbnail
        // (lib/services/device_auth_service.dart, AndroidScreenSecurity).
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "budget_planner/screen_security")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "setSecure" -> {
                        val secure = call.argument<Boolean>("secure") == true
                        runOnUiThread {
                            if (secure) {
                                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                            } else {
                                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                            }
                            result.success(null)
                        }
                    }
                    else -> result.notImplemented()
                }
            }

        // Android's own feel for each moment (lib/widgets/haptics.dart). False: not on this version.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "budget_planner/haptics")
            .setMethodCallHandler { call, result ->
                val feel = when {
                    call.arguments == "confirm" && Build.VERSION.SDK_INT >= 30 -> HapticFeedbackConstants.CONFIRM
                    call.arguments == "reject" && Build.VERSION.SDK_INT >= 30 -> HapticFeedbackConstants.REJECT
                    call.arguments == "threshold" && Build.VERSION.SDK_INT >= 34 ->
                        HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE
                    call.arguments == "select" && Build.VERSION.SDK_INT >= 34 -> HapticFeedbackConstants.SEGMENT_TICK
                    call.arguments == "select" -> HapticFeedbackConstants.KEYBOARD_TAP
                    else -> null
                }
                if (feel != null) window.decorView.performHapticFeedback(feel)
                result.success(feel != null)
            }

        // Opens a place in Google Maps (its app when installed, else the browser) or Google's permission
        // pages (lib/services/link_service.dart), and hands over the link those came back with.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "budget_planner/links")
            .setMethodCallHandler { call, result ->
                val uri = (call.arguments as? String)?.let(Uri::parse)
                if (call.method == "takeGmailReturn") {
                    result.success(googleReturns.remove("gmail"))
                } else if (call.method == "takeSignInReturn") {
                    result.success(googleReturns.remove("signin"))
                } else if (call.method == "open" && uri != null && uri.scheme == "https") {
                    result.success(open(Intent(Intent.ACTION_VIEW, uri)))
                } else {
                    result.notImplemented()
                }
            }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "budget_planner/app_update")
            .setMethodCallHandler(AppUpdater(applicationContext))

        // SMS capture (docs/SMS_EMAIL_CAPTURE_PLAN.md, lib/services/capture_service.dart)
        val capture = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "budget_planner/capture")
        CaptureSendWorker.onSent = { runOnUiThread { capture.invokeMethod("changed", null) } }
        capture
            .setMethodCallHandler(
                CaptureChannel(
                    applicationContext,
                    requestPermissions = { callback -> askCapturePermissions(callback) },
                    requestLocation = { callback -> askLocationAlways(callback) },
                    requestBattery = { askBatteryUnrestricted() },
                    openAutostart = { openAutostart() },
                    takeLaunchTarget = { launchTarget.also { launchTarget = null } },
                ),
            )
    }

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        CaptureSendWorker.onSent = null
        super.cleanUpFlutterEngine(flutterEngine)
    }

    private fun askCapturePermissions(callback: (Boolean) -> Unit) {
        val wanted = SmsSource.permissions.toMutableList()
        if (Build.VERSION.SDK_INT >= 33) wanted.add(Manifest.permission.POST_NOTIFICATIONS)
        if (wanted.isEmpty()) {
            callback(false)
            return
        }
        permissionCallback?.invoke(false)
        permissionCallback = callback
        permissionRequest.launch(wanted.toTypedArray())
    }
}
