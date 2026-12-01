package com.aahara.sync

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.io.IOException
import java.util.concurrent.TimeUnit

/** One sync: read Health Connect, upload, remember the outcome. */
object Sync {
    suspend fun run(context: Context, days: Long): String {
        val store = SecureStore(context)
        val creds = store.credentials() ?: return "Not paired".also { store.lastResult = it }
        val reader = HealthReader(context)
        val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0"
        val payload = reader.collect(days, version)
        val res = Api.upload(creds, payload.toJson())
        val msg = "Uploaded ${res.optInt("stored")} values" +
            (res.optInt("duplicates_skipped").takeIf { it > 0 }?.let { ", skipped $it duplicates" } ?: "")
        store.lastSyncAt = System.currentTimeMillis()
        store.lastResult = msg
        store.firstSyncDone = true
        return msg
    }
}

/**
 * Hourly background sync. Android may delay it (Doze, battery saver), and
 * background reads only work where Health Connect offers the background
 * permission and the user granted it; otherwise sync happens when the app is opened.
 */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val store = SecureStore(applicationContext)
        if (store.credentials() == null || !store.backgroundSync) return Result.success()
        return try {
            Sync.run(applicationContext, days = 3)
            Result.success()
        } catch (e: SecurityException) {
            store.lastResult = "Background access to Health Connect isn't allowed. Open the app to sync."
            Result.success()
        } catch (e: Api.HttpError) {
            store.lastResult = e.message ?: "Server error"
            if (e.status == 401 || e.status == 403) Result.failure() else Result.retry()
        } catch (e: IOException) {
            store.lastResult = "No connection; will retry."
            Result.retry()
        }
    }

    companion object {
        private const val NAME = "aahara-health-sync"

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<SyncWorker>(1, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.UPDATE, request)
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(NAME)
        }
    }
}
