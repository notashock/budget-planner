package com.budgetplanner.budget_mobile.capture

import android.content.Context
import org.json.JSONArray

/**
 * The `nosms` build (plan section 3b): no SMS permission and no SMS code, so a
 * Play release can drop SMS by switching flavor. Capture setup is hidden
 * (Dart reads [AVAILABLE] through the capture channel).
 */
object SmsSource {
    const val AVAILABLE = false

    val permissions: Array<String> = emptyArray()

    fun hasPermission(context: Context): Boolean = false

    fun catchUp(context: Context): Int = 0

    fun discover(context: Context): JSONArray = JSONArray()
}
