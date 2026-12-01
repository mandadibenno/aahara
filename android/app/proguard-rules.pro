# Health Connect and WorkManager ship their own consumer rules.
# Keep the worker class name stable so scheduled work survives app updates.
-keep class com.aahara.sync.SyncWorker { *; }
