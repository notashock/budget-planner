package com.budgetplanner.budget_mobile.capture

import org.json.JSONObject

data class Bank(
    val code: String,
    val name: String,
    val type: String,
    val smsSenders: List<String>,
)

/**
 * The known bank sender headers (apps/server/src/capture/senders.json, copied
 * into the APK's assets at build time and refreshed from GET
 * /api/v1/capture/templates) plus the banks the user confirmed or turned down.
 * Lookups are O(1) so the receiver drops non-bank SMS in microseconds.
 */
class BankDirectory(known: List<Bank>, val version: String = "") {
    private val byHeader = HashMap<String, Bank>()
    val banks: List<Bank> = known

    init {
        for (bank in known) for (h in bank.smsSenders) byHeader[h.uppercase()] = bank
    }

    /** The bank that sends from this header ('VM-HDFCBK-S' or 'HDFCBK'), if known. */
    fun bankFor(address: String?): Bank? = byHeader[AlertParser.normalizeSender(address)]

    fun byCode(code: String): Bank? = banks.firstOrNull { it.code == code }

    /** A copy that also knows these extra headers (user-named senders from discovery). */
    fun withExtra(extra: List<Bank>): BankDirectory =
        if (extra.isEmpty()) this else BankDirectory(merge(banks, extra), version)

    companion object {
        fun parse(json: String): BankDirectory {
            val root = JSONObject(json)
            val arr = root.getJSONArray("banks")
            val list = ArrayList<Bank>(arr.length())
            for (i in 0 until arr.length()) {
                val b = arr.getJSONObject(i)
                val senders = b.optJSONArray("smsSenders")
                list.add(
                    Bank(
                        code = b.getString("code"),
                        name = b.optString("name", b.getString("code")),
                        type = b.optString("type", "bank"),
                        smsSenders = if (senders == null) emptyList() else List(senders.length()) { senders.getString(it) },
                    ),
                )
            }
            return BankDirectory(list, root.optString("version", ""))
        }

        private fun merge(base: List<Bank>, extra: List<Bank>): List<Bank> {
            val out = LinkedHashMap<String, Bank>()
            for (b in base) out[b.code] = b
            for (e in extra) {
                val had = out[e.code]
                out[e.code] = if (had == null) e else had.copy(smsSenders = (had.smsSenders + e.smsSenders).distinct())
            }
            return out.values.toList()
        }
    }
}
