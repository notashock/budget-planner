package com.budgetplanner.budget_mobile.capture

import android.app.AppOpsManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Process

/**
 * Xiaomi, Redmi and POCO phones hold an SMS back from a closed app until the
 * user turns on "Autostart" for it. Android has no public way to ask about it.
 */
object Autostart {
    /** Xiaomi's own number for the autostart permission. */
    private const val OP_AUTO_START = 10008

    val page: Intent = Intent().setComponent(
        ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
    )

    /** [opened]: when the phone won't say, stop asking once the user has seen the page. */
    fun isOff(context: Context, opened: Boolean): Boolean {
        if (!Build.MANUFACTURER.equals("Xiaomi", ignoreCase = true)) return false
        if (context.packageManager.resolveActivity(page, 0) == null) return false // another Android on a Xiaomi phone
        val mode = try {
            AppOpsManager::class.java
                .getMethod("checkOpNoThrow", Int::class.java, Int::class.java, String::class.java)
                .invoke(context.getSystemService(Context.APP_OPS_SERVICE), OP_AUTO_START, Process.myUid(), context.packageName) as? Int
        } catch (_: Exception) {
            null
        }
        return if (mode == null) !opened else mode != AppOpsManager.MODE_ALLOWED
    }
}
