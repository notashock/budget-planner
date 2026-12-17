package com.budgetplanner.budget_mobile

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.result.contract.ActivityResultContracts
import com.budgetplanner.budget_mobile.capture.CaptureChannel
import com.budgetplanner.budget_mobile.capture.CaptureNotifier
import com.budgetplanner.budget_mobile.capture.SmsSource
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

// FlutterFragmentActivity: local_auth shows the system BiometricPrompt, which needs a FragmentActivity.
class MainActivity : FlutterFragmentActivity() {
    // SMS capture: what the tapped notification asked to open ("inbox"), read once by Flutter.
    private var launchTarget: String? = null
    private var permissionCallback: ((Boolean) -> Unit)? = null

    private val permissionRequest = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val callback = permissionCallback
        permissionCallback = null
        // Notifications are optional (the inbox still works); SMS ones are not.
        callback?.invoke(SmsSource.permissions.all { granted[it] == true || checkSelfPermissionCompat(it) })
    }

    private fun checkSelfPermissionCompat(permission: String): Boolean =
        androidx.core.content.ContextCompat.checkSelfPermission(this, permission) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        readLaunchTarget(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readLaunchTarget(intent)
    }

    private fun readLaunchTarget(intent: Intent?) {
        if (intent?.action == CaptureNotifier.ACTION_OPEN_INBOX) launchTarget = "inbox"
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

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "budget_planner/app_update")
            .setMethodCallHandler(AppUpdater(applicationContext))

        // SMS capture (docs/SMS_EMAIL_CAPTURE_PLAN.md, lib/services/capture_service.dart)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "budget_planner/capture")
            .setMethodCallHandler(
                CaptureChannel(
                    applicationContext,
                    requestPermissions = { callback -> askCapturePermissions(callback) },
                    takeLaunchTarget = { launchTarget.also { launchTarget = null } },
                ),
            )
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
