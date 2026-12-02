package com.aahara.sync

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.google.android.gms.location.ActivityRecognition
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionRequest
import com.google.android.gms.location.ActivityTransitionResult
import com.google.android.gms.location.DetectedActivity
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofenceStatusCodes
import com.google.android.gms.location.GeofencingEvent
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.TimeUnit

/**
 * Battery-efficient place awareness: the system watches circular geofences around the places
 * you saved in Ojas (Home, Office, Gym, ...). This app wakes only when you cross a boundary,
 * queues the event, and uploads it with retry. It never records a continuous location trail.
 */
object Places {
    private const val TAG = "OjasPlaces"
    private const val PREFS = "ojas_places"

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun hasForeground(c: Context) = ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    fun hasBackground(c: Context) = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
        ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
    fun hasActivity(c: Context) = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
        ContextCompat.checkSelfPermission(c, Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED

    fun isEnabled(c: Context) = prefs(c).getBoolean("enabled", false)
    fun setEnabled(c: Context, on: Boolean) = prefs(c).edit().putBoolean("enabled", on).apply()
    fun lastStatus(c: Context) = prefs(c).getString("status", "") ?: ""
    fun placeCount(c: Context) = runCatching { JSONArray(prefs(c).getString("places", "[]")).length() }.getOrDefault(0)

    private fun geofenceIntent(c: Context): PendingIntent = PendingIntent.getBroadcast(
        c, 1, Intent(c, GeofenceReceiver::class.java),
        // Must be mutable: Play services fills in which geofence was crossed.
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
    )

    private fun activityIntent(c: Context): PendingIntent = PendingIntent.getBroadcast(
        c, 2, Intent(c, ActivityReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
    )

    /** Fetches your places from Ojas and (re)registers geofences. Returns a status line for the UI. */
    suspend fun refresh(c: Context): String {
        val creds = SecureStore(c).credentials() ?: return "Pair this phone first."
        if (!isEnabled(c)) { unregister(c); return save(c, "Place tracking is off on this phone.") }
        val res = Api.context(creds, JSONObject().put("action", "places"))
        if (!res.optBoolean("tracking", false)) {
            unregister(c)
            return save(c, res.optString("reason").ifBlank { "Tracking is paused in Ojas." })
        }
        val places = res.optJSONArray("places") ?: JSONArray()
        prefs(c).edit().putString("places", places.toString()).apply()
        return register(c, places)
    }

    @SuppressLint("MissingPermission")
    suspend fun register(c: Context, places: JSONArray = JSONArray(prefs(c).getString("places", "[]"))): String {
        if (!hasForeground(c) || !hasBackground(c)) return save(c, "Allow location \"all the time\" so places work in the background.")
        val client = LocationServices.getGeofencingClient(c)
        runCatching { client.removeGeofences(geofenceIntent(c)).await() }
        if (places.length() == 0) return save(c, "No places yet. Add Home, Office or Gym in Ojas → Connected → Places.")
        val fences = (0 until places.length()).map { i ->
            val p = places.getJSONObject(i)
            Geofence.Builder()
                .setRequestId(p.getString("id"))
                .setCircularRegion(p.getDouble("lat"), p.getDouble("lng"), p.getDouble("radius_m").toFloat())
                .setExpirationDuration(Geofence.NEVER_EXPIRE)
                .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER or Geofence.GEOFENCE_TRANSITION_EXIT or Geofence.GEOFENCE_TRANSITION_DWELL)
                .setLoiteringDelay(5 * 60_000)
                // Up to 3 minutes' delay lets the system batch work and save battery.
                .setNotificationResponsiveness(3 * 60_000)
                .build()
        }
        val request = GeofencingRequest.Builder().setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_ENTER).addGeofences(fences).build()
        return try {
            client.addGeofences(request, geofenceIntent(c)).await()
            if (hasActivity(c)) registerActivity(c)
            save(c, "Watching ${fences.size} place${if (fences.size == 1) "" else "s"}.")
        } catch (e: Exception) {
            Log.w(TAG, "addGeofences failed", e)
            save(c, if (e.message?.contains(GeofenceStatusCodes.GEOFENCE_NOT_AVAILABLE.toString()) == true) "Turn on device location (Google Location Accuracy) to use places." else "Couldn't set up places: ${e.message}")
        }
    }

    @SuppressLint("MissingPermission")
    private suspend fun registerActivity(c: Context) {
        val transitions = listOf(
            ActivityTransition.Builder().setActivityType(DetectedActivity.STILL).setActivityTransition(ActivityTransition.ACTIVITY_TRANSITION_ENTER).build(),
            ActivityTransition.Builder().setActivityType(DetectedActivity.STILL).setActivityTransition(ActivityTransition.ACTIVITY_TRANSITION_EXIT).build(),
        )
        runCatching { ActivityRecognition.getClient(c).requestActivityTransitionUpdates(ActivityTransitionRequest(transitions), activityIntent(c)).await() }
            .onFailure { Log.w(TAG, "activity transitions failed", it) }
    }

    @SuppressLint("MissingPermission")
    suspend fun unregister(c: Context) {
        runCatching { LocationServices.getGeofencingClient(c).removeGeofences(geofenceIntent(c)).await() }
        if (hasActivity(c)) runCatching { ActivityRecognition.getClient(c).removeActivityTransitionUpdates(activityIntent(c)).await() }
    }

    private fun save(c: Context, status: String): String {
        prefs(c).edit().putString("status", status).apply()
        return status
    }

    // ---- Outbox: events survive no signal, app restarts and server outages ----
    @Synchronized
    fun enqueue(c: Context, event: JSONObject) {
        val p = prefs(c)
        val arr = JSONArray(p.getString("outbox", "[]"))
        arr.put(event)
        val trimmed = JSONArray()
        val start = maxOf(0, arr.length() - 200)
        for (i in start until arr.length()) trimmed.put(arr.get(i))
        p.edit().putString("outbox", trimmed.toString()).apply()
        UploadWorker.kick(c)
    }

    @Synchronized
    fun takeOutbox(c: Context): JSONArray = JSONArray(prefs(c).getString("outbox", "[]"))

    @Synchronized
    fun dropSent(c: Context, sent: Int) {
        val p = prefs(c)
        val arr = JSONArray(p.getString("outbox", "[]"))
        val rest = JSONArray()
        for (i in sent until arr.length()) rest.put(arr.get(i))
        p.edit().putString("outbox", rest.toString()).apply()
    }
}

class GeofenceReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val event = GeofencingEvent.fromIntent(intent) ?: return
        if (event.hasError()) { Log.w("OjasPlaces", "geofence error ${event.errorCode}"); return }
        val kind = when (event.geofenceTransition) {
            Geofence.GEOFENCE_TRANSITION_ENTER -> "enter"
            Geofence.GEOFENCE_TRANSITION_EXIT -> "exit"
            Geofence.GEOFENCE_TRANSITION_DWELL -> "dwell"
            else -> return
        }
        val loc = event.triggeringLocation
        val at = Instant.ofEpochMilli(loc?.time ?: System.currentTimeMillis()).toString()
        for (g in event.triggeringGeofences ?: emptyList()) {
            Places.enqueue(context, JSONObject().put("place_id", g.requestId).put("kind", kind).put("occurred_at", at).apply {
                if (loc != null && loc.hasAccuracy()) put("accuracy_m", loc.accuracy.toDouble())
            })
        }
    }
}

class ActivityReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (!ActivityTransitionResult.hasResult(intent)) return
        val result = ActivityTransitionResult.extractResult(intent) ?: return
        for (e in result.transitionEvents) {
            if (e.activityType != DetectedActivity.STILL) continue
            // Event time is in elapsed-realtime; convert to wall clock.
            val wall = System.currentTimeMillis() - (SystemClock.elapsedRealtimeNanos() - e.elapsedRealTimeNanos) / 1_000_000
            val kind = if (e.transitionType == ActivityTransition.ACTIVITY_TRANSITION_ENTER) "still_start" else "still_end"
            Places.enqueue(context, JSONObject().put("kind", kind).put("occurred_at", Instant.ofEpochMilli(wall).toString()))
        }
    }
}

/** After a reboot or app update, geofences are gone: register them again from the saved list. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!Places.isEnabled(context)) return
        RefreshWorker.kickNow(context)
    }
}

class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val creds = SecureStore(applicationContext).credentials() ?: return Result.success()
        val outbox = Places.takeOutbox(applicationContext)
        if (outbox.length() == 0) return Result.success()
        val batch = JSONArray()
        for (i in 0 until minOf(50, outbox.length())) batch.put(outbox.get(i))
        return try {
            Api.context(creds, JSONObject().put("action", "events").put("events", batch))
            Places.dropSent(applicationContext, batch.length())
            if (Places.takeOutbox(applicationContext).length() > 0) kick(applicationContext)
            Result.success()
        } catch (e: Api.HttpError) {
            if (e.status == 401) Result.failure() else Result.retry()
        } catch (e: Exception) {
            Result.retry()
        }
    }

    companion object {
        fun kick(c: Context) {
            val req = OneTimeWorkRequestBuilder<UploadWorker>()
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(c).enqueueUniqueWork("ojas-context-upload", ExistingWorkPolicy.APPEND_OR_REPLACE, req)
        }
    }
}

/** Picks up places added or changed in the app (every 6 hours) and re-registers after boot. */
class RefreshWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = try {
        Places.refresh(applicationContext)
        Result.success()
    } catch (e: Exception) {
        Result.retry()
    }

    companion object {
        fun schedule(c: Context) {
            val req = PeriodicWorkRequestBuilder<RefreshWorker>(6, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
            WorkManager.getInstance(c).enqueueUniquePeriodicWork("ojas-places-refresh", ExistingPeriodicWorkPolicy.UPDATE, req)
        }
        fun cancel(c: Context) = WorkManager.getInstance(c).cancelUniqueWork("ojas-places-refresh")
        fun kickNow(c: Context) {
            WorkManager.getInstance(c).enqueueUniqueWork("ojas-places-now", ExistingWorkPolicy.REPLACE,
                OneTimeWorkRequestBuilder<RefreshWorker>().setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build())
        }
    }
}

/** The "Places" card on the sync screen: permissions with clear disclosure, on/off, status. */
@Composable
fun PlacesCard() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var version by remember { mutableIntStateOf(0) }
    var enabled by remember { mutableStateOf(Places.isEnabled(context)) }
    var status by remember { mutableStateOf(Places.lastStatus(context)) }
    var busy by remember { mutableStateOf(false) }
    var disclose by remember { mutableStateOf(false) }
    val fg = remember(version) { Places.hasForeground(context) }
    val bg = remember(version) { Places.hasBackground(context) }

    val askForeground = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { version++ }
    val askBackground = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { version++ }

    fun apply(on: Boolean) {
        scope.launch {
            busy = true
            Places.setEnabled(context, on)
            enabled = on
            status = runCatching { Places.refresh(context) }.getOrElse { it.message ?: "Couldn't reach Ojas" }
            if (on) RefreshWorker.schedule(context) else RefreshWorker.cancel(context)
            busy = false
        }
    }
    LaunchedEffect(version) { if (enabled && fg && bg) status = runCatching { Places.refresh(context) }.getOrElse { status } }

    if (disclose) {
        AlertDialog(
            onDismissRequest = { disclose = false },
            title = { Text("Use your location for places?") },
            text = {
                Text("Ojas uses your location in the background, even when the app is closed, only to notice when you arrive at or leave the places you saved (like Home, Office and Gym). It records those arrivals and departures, not a continuous trail. Your place history is private to you. You can pause or turn this off at any time.")
            },
            confirmButton = {
                TextButton(onClick = {
                    disclose = false
                    val perms = buildList {
                        add(Manifest.permission.ACCESS_FINE_LOCATION); add(Manifest.permission.ACCESS_COARSE_LOCATION)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) add(Manifest.permission.ACTIVITY_RECOGNITION)
                    }
                    askForeground.launch(perms.toTypedArray())
                }) { Text("Continue") }
            },
            dismissButton = { TextButton(onClick = { disclose = false }) { Text("Not now") } },
        )
    }

    InfoCard("Places & modes", when {
        !fg -> "Ojas can switch to Office, Gym and Home mode automatically when you arrive. It needs your location for this."
        !bg -> "One more step: choose \"Allow all the time\" so arrivals are noticed while the app is closed."
        else -> status.ifBlank { if (enabled) "Starting…" else "Off on this phone." }
    }) {
        when {
            !fg -> Button(onClick = { disclose = true }) { Text("Allow location") }
            !bg && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> Button(onClick = {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } else askBackground.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            }) { Text("Allow all the time") }
            else -> Row(verticalAlignment = Alignment.CenterVertically) {
                if (enabled) OutlinedButton(enabled = !busy, onClick = { apply(false) }) { Text("Pause on this phone") }
                else Button(enabled = !busy, onClick = { apply(true) }) { Text("Turn on places") }
                Spacer(Modifier.size(12.dp))
                if (busy) CircularProgressIndicator(modifier = Modifier.size(24.dp))
            }
        }
        if (fg && bg && enabled) Text("${Places.placeCount(context)} saved place(s). Changes in the app sync within 6 hours, or tap Turn on again.", style = MaterialTheme.typography.bodySmall)
    }
}
