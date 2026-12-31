package com.budgetplanner.budget_mobile

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.graphics.drawable.toBitmap
import androidx.fragment.app.FragmentActivity
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream

/**
 * Scan and pay (lib/services/upi_service.dart, ADR 0104): Google's code scanner, which needs no
 * camera permission here, the UPI apps on this phone, and opening one of them.
 */
class UpiPay(private val activity: FragmentActivity) : MethodChannel.MethodCallHandler {
    private var payResult: MethodChannel.Result? = null

    private val payRequest = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        val result = payResult
        payResult = null
        val data = it.data
        // Most apps put it all in "response"; some send the status on its own.
        val reply = data?.getStringExtra("response")
            ?: (data?.getStringExtra("Status") ?: data?.getStringExtra("status"))?.let { status -> "Status=$status" }
        result?.success(reply)
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "scan" -> scan(result)
            "apps" -> result.success(apps())
            "pay" -> pay(call.argument<String>("package"), call.argument<String>("link"), result)
            "open" -> {
                val intent = (call.arguments as? String)?.let(activity.packageManager::getLaunchIntentForPackage)
                result.success(intent != null && start { activity.startActivity(intent) })
            }
            else -> result.notImplemented()
        }
    }

    private fun scan(result: MethodChannel.Result) {
        val options = GmsBarcodeScannerOptions.Builder()
            .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
            .enableAutoZoom()
            .build()
        val scanner = GmsBarcodeScanning.getClient(activity, options)
        val modules = ModuleInstall.getClient(activity)
        val failed = { e: Exception -> result.error("unavailable", e.message, null) }
        modules.areModulesAvailable(scanner)
            .addOnSuccessListener { answer ->
                if (answer.areModulesAvailable()) {
                    scanner.startScan()
                        .addOnSuccessListener { result.success(it.rawValue) }
                        .addOnCanceledListener { result.success(null) }
                        .addOnFailureListener(failed)
                } else {
                    // Google Play services fetches the scanner once per phone.
                    modules.installModules(ModuleInstallRequest.newBuilder().addApi(scanner).build())
                        .addOnSuccessListener { result.error("downloading", null, null) }
                        .addOnFailureListener(failed)
                }
            }
            .addOnFailureListener(failed)
    }

    /** Every app that opens UPI payment links: all that apps tell others about themselves. */
    private fun apps(): List<Map<String, Any>> {
        val manager = activity.packageManager
        return manager.queryIntentActivities(Intent(Intent.ACTION_VIEW, Uri.parse("upi://pay")), PackageManager.MATCH_DEFAULT_ONLY)
            .map { it.activityInfo.applicationInfo }
            .distinctBy { it.packageName }
            .map {
                val icon = ByteArrayOutputStream()
                it.loadIcon(manager).toBitmap(ICON, ICON).compress(Bitmap.CompressFormat.PNG, 100, icon)
                mapOf("package" to it.packageName, "name" to it.loadLabel(manager).toString(), "icon" to icon.toByteArray())
            }
    }

    private fun pay(app: String?, link: String?, result: MethodChannel.Result) {
        if (app == null || link == null || !link.startsWith("upi://pay?")) {
            result.error("bad_link", null, null)
            return
        }
        payResult?.success(null)
        payResult = result
        if (!start { payRequest.launch(Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(app)) }) {
            payResult = null
            result.error("not_opened", null, null)
        }
    }

    private fun start(open: () -> Unit): Boolean = try {
        open()
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }

    private companion object {
        const val ICON = 144
    }
}
