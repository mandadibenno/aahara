package com.aahara.sync

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Talks to the Aahara Supabase Edge Functions over HTTPS. */
object Api {
    class HttpError(val status: Int, message: String) : IOException(message)

    fun normalizeServer(raw: String): String {
        val s = raw.trim().trimEnd('/')
        require(s.startsWith("https://")) { "The server address must start with https://" }
        URL(s) // validates
        return s
    }

    /** Exchanges the one-time pairing code for a device token (shown once, stored encrypted). */
    suspend fun pair(server: String, code: String, label: String, appVersion: String): Credentials = withContext(Dispatchers.IO) {
        val body = JSONObject().put("action", "exchange").put("code", code).put("label", label).put("app_version", appVersion)
        val res = JSONObject(post("$server/functions/v1/device-link", body.toString(), null))
        Credentials(server, res.getString("device_id"), res.getString("token"))
    }

    suspend fun upload(c: Credentials, json: String): JSONObject = withContext(Dispatchers.IO) {
        JSONObject(post("${c.server}/functions/v1/wearable-ingest", json, c.token))
    }

    /** Places and geofence events (device token). */
    suspend fun context(c: Credentials, body: JSONObject): JSONObject = withContext(Dispatchers.IO) {
        JSONObject(post("${c.server}/functions/v1/context", body.toString(), c.token))
    }

    private fun post(url: String, body: String, token: String?): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 20_000
            readTimeout = 60_000
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            if (token != null) setRequestProperty("Authorization", "Bearer $token")
        }
        try {
            conn.outputStream.use { it.write(body.toByteArray()) }
            val status = conn.responseCode
            val text = (if (status in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            if (status !in 200..299) {
                val msg = runCatching { JSONObject(text).optString("error") }.getOrNull()?.takeIf { it.isNotBlank() } ?: "Server error $status"
                throw HttpError(status, msg)
            }
            return text
        } finally {
            conn.disconnect()
        }
    }
}
