package com.aahara.sync

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BasalMetabolicRateRecord
import androidx.health.connect.client.records.BloodGlucoseRecord
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.BodyTemperatureRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.FloorsClimbedRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RespiratoryRateRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.records.Vo2MaxRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Instant
import java.time.LocalDate
import java.time.Period
import java.time.ZoneId
import kotlin.reflect.KClass

/** Read-only access to Health Connect. Every read is limited to permissions the user granted. */
class HealthReader(private val context: Context) {

    companion object {
        const val PROVIDER = "com.google.android.apps.healthdata"

        val RECORD_TYPES: Map<String, KClass<out Record>> = linkedMapOf(
            "Steps" to StepsRecord::class,
            "Distance" to DistanceRecord::class,
            "Active calories" to ActiveCaloriesBurnedRecord::class,
            "Total calories" to TotalCaloriesBurnedRecord::class,
            "Basal metabolic rate" to BasalMetabolicRateRecord::class,
            "Heart rate" to HeartRateRecord::class,
            "Resting heart rate" to RestingHeartRateRecord::class,
            "Heart rate variability" to HeartRateVariabilityRmssdRecord::class,
            "Blood oxygen" to OxygenSaturationRecord::class,
            "Respiratory rate" to RespiratoryRateRecord::class,
            "Sleep" to SleepSessionRecord::class,
            "Exercise" to ExerciseSessionRecord::class,
            "Floors climbed" to FloorsClimbedRecord::class,
            "VO2 max" to Vo2MaxRecord::class,
            "Weight" to WeightRecord::class,
            "Body fat" to BodyFatRecord::class,
            "Blood pressure" to BloodPressureRecord::class,
            "Blood glucose" to BloodGlucoseRecord::class,
            "Body temperature" to BodyTemperatureRecord::class,
        )

        val READ_PERMISSIONS: Set<String> = RECORD_TYPES.values.map { HealthPermission.getReadPermission(it) }.toSet()

        fun sdkStatus(context: Context): Int = HealthConnectClient.getSdkStatus(context, PROVIDER)
    }

    val client: HealthConnectClient by lazy { HealthConnectClient.getOrCreate(context) }

    fun backgroundReadAvailable(): Boolean =
        client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND) ==
            HealthConnectFeatures.FEATURE_STATUS_AVAILABLE

    private fun historyReadAvailable(): Boolean =
        client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY) ==
            HealthConnectFeatures.FEATURE_STATUS_AVAILABLE

    /** All permissions to request: every data type, plus background and history reads where supported. */
    fun permissionsToRequest(): Set<String> {
        val extra = mutableSetOf<String>()
        if (backgroundReadAvailable()) extra += HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND
        if (historyReadAvailable()) extra += HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY
        return READ_PERMISSIONS + extra
    }

    suspend fun granted(): Set<String> = client.permissionController.getGrantedPermissions()

    private fun has(granted: Set<String>, type: KClass<out Record>) = HealthPermission.getReadPermission(type) in granted

    private suspend fun <T : Record> readAll(type: KClass<T>, start: Instant, end: Instant): List<T> {
        val out = mutableListOf<T>()
        var token: String? = null
        do {
            // All six arguments are passed so the public constructor is selected.
            val response = client.readRecords(ReadRecordsRequest(type, TimeRangeFilter.between(start, end), emptySet(), true, 1000, token))
            out += response.records
            token = response.pageToken
        } while (!token.isNullOrEmpty() && out.size < 20_000)
        return out
    }

    /** Collects the last [days] days of data (today included) into one upload. */
    suspend fun collect(days: Long, appVersion: String): SyncPayload {
        val granted = granted()
        val zone = ZoneId.systemDefault()
        val today = LocalDate.now(zone)
        val first = today.minusDays(days - 1)
        val startInstant = first.atStartOfDay(zone).toInstant()
        val endInstant = Instant.now()
        val daily = mutableListOf<DailyValue>()

        // 1) Daily totals, midnight to midnight, de-duplicated by Health Connect's source priority.
        val metrics = mutableSetOf<AggregateMetric<*>>()
        if (has(granted, StepsRecord::class)) metrics += StepsRecord.COUNT_TOTAL
        if (has(granted, DistanceRecord::class)) metrics += DistanceRecord.DISTANCE_TOTAL
        if (has(granted, ActiveCaloriesBurnedRecord::class)) metrics += ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL
        if (has(granted, TotalCaloriesBurnedRecord::class)) metrics += TotalCaloriesBurnedRecord.ENERGY_TOTAL
        if (has(granted, BasalMetabolicRateRecord::class)) metrics += BasalMetabolicRateRecord.BASAL_CALORIES_TOTAL
        if (has(granted, HeartRateRecord::class)) metrics += setOf(HeartRateRecord.BPM_AVG, HeartRateRecord.BPM_MIN, HeartRateRecord.BPM_MAX)
        if (has(granted, RestingHeartRateRecord::class)) metrics += RestingHeartRateRecord.BPM_AVG
        if (has(granted, FloorsClimbedRecord::class)) metrics += FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL
        if (has(granted, ExerciseSessionRecord::class)) metrics += ExerciseSessionRecord.EXERCISE_DURATION_TOTAL
        if (metrics.isNotEmpty()) {
            val groups = client.aggregateGroupByPeriod(
                AggregateGroupByPeriodRequest(metrics, TimeRangeFilter.between(first.atStartOfDay(), today.plusDays(1).atStartOfDay()), Period.ofDays(1)),
            )
            for (g in groups) {
                val date = g.startTime.toLocalDate().toString()
                val apps = g.result.dataOrigins.map { it.packageName }
                fun add(metric: String, v: Double?) { if (v != null) daily += DailyValue(date, metric, PayloadMath.round1(v), apps) }
                add("steps", g.result[StepsRecord.COUNT_TOTAL]?.toDouble())
                add("distance_m", g.result[DistanceRecord.DISTANCE_TOTAL]?.inMeters)
                add("active_kcal", g.result[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.inKilocalories)
                add("total_kcal", g.result[TotalCaloriesBurnedRecord.ENERGY_TOTAL]?.inKilocalories)
                add("bmr_kcal", g.result[BasalMetabolicRateRecord.BASAL_CALORIES_TOTAL]?.inKilocalories)
                add("hr_avg", g.result[HeartRateRecord.BPM_AVG]?.toDouble())
                add("hr_min", g.result[HeartRateRecord.BPM_MIN]?.toDouble())
                add("hr_max", g.result[HeartRateRecord.BPM_MAX]?.toDouble())
                add("resting_hr", g.result[RestingHeartRateRecord.BPM_AVG]?.toDouble())
                add("floors", g.result[FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL])
                add("exercise_minutes", g.result[ExerciseSessionRecord.EXERCISE_DURATION_TOTAL]?.toMinutes()?.toDouble())
            }
        }

        // 2) Sleep per night: buckets run noon to noon and are dated by the wake-up day.
        if (has(granted, SleepSessionRecord::class)) {
            val groups = client.aggregateGroupByPeriod(
                AggregateGroupByPeriodRequest(
                    setOf(SleepSessionRecord.SLEEP_DURATION_TOTAL),
                    TimeRangeFilter.between(first.minusDays(1).atTime(12, 0), today.atTime(12, 0)),
                    Period.ofDays(1),
                ),
            )
            for (g in groups) {
                val minutes = g.result[SleepSessionRecord.SLEEP_DURATION_TOTAL]?.toMinutes() ?: continue
                if (minutes > 0) daily += DailyValue(g.endTime.toLocalDate().toString(), "sleep_minutes", minutes.toDouble(), g.result.dataOrigins.map { it.packageName })
            }
        }

        // 3) Point readings averaged per day.
        fun dateOf(i: Instant) = i.atZone(zone).toLocalDate().toString()
        if (has(granted, HeartRateVariabilityRmssdRecord::class)) {
            PayloadMath.dailyAverage(readAll(HeartRateVariabilityRmssdRecord::class, startInstant, endInstant).map { dateOf(it.time) to it.heartRateVariabilityMillis })
                .forEach { (d, v) -> daily += DailyValue(d, "hrv_rmssd_ms", v) }
        }
        if (has(granted, OxygenSaturationRecord::class)) {
            PayloadMath.dailyAverage(readAll(OxygenSaturationRecord::class, startInstant, endInstant).map { dateOf(it.time) to it.percentage.value })
                .forEach { (d, v) -> daily += DailyValue(d, "spo2_avg", v) }
        }
        if (has(granted, RespiratoryRateRecord::class)) {
            PayloadMath.dailyAverage(readAll(RespiratoryRateRecord::class, startInstant, endInstant).map { dateOf(it.time) to it.rate })
                .forEach { (d, v) -> daily += DailyValue(d, "respiratory_rate", v) }
        }
        if (has(granted, Vo2MaxRecord::class)) {
            PayloadMath.dailyAverage(readAll(Vo2MaxRecord::class, startInstant, endInstant).map { dateOf(it.time) to it.vo2MillilitersPerMinuteKilogram })
                .forEach { (d, v) -> daily += DailyValue(d, "vo2max", v) }
        }

        // 4) Sessions and measurements keep their Health Connect ids so re-syncs update rather than duplicate.
        val sleep = if (has(granted, SleepSessionRecord::class)) {
            readAll(SleepSessionRecord::class, startInstant.minusSeconds(86_400), endInstant).map { s ->
                SleepItem(
                    externalId = s.metadata.id,
                    start = s.startTime.toString(),
                    end = s.endTime.toString(),
                    stages = PayloadMath.stageMinutes(s.stages.map { Triple(it.stage, it.startTime.toEpochMilli(), it.endTime.toEpochMilli()) }),
                    sourceApp = s.metadata.dataOrigin.packageName,
                )
            }
        } else emptyList()
        val exercise = if (has(granted, ExerciseSessionRecord::class)) {
            readAll(ExerciseSessionRecord::class, startInstant, endInstant).map { e ->
                ExerciseItem(e.metadata.id, PayloadMath.exerciseName(e.exerciseType), e.title, e.startTime.toString(), e.endTime.toString(), e.metadata.dataOrigin.packageName)
            }
        } else emptyList()
        val weights = if (has(granted, WeightRecord::class)) {
            readAll(WeightRecord::class, startInstant, endInstant).map { Measurement(it.metadata.id, it.time.toString(), PayloadMath.round1(it.weight.inKilograms), it.metadata.dataOrigin.packageName) }
        } else emptyList()
        val bodyFat = if (has(granted, BodyFatRecord::class)) {
            readAll(BodyFatRecord::class, startInstant, endInstant).map { Measurement(it.metadata.id, it.time.toString(), PayloadMath.round1(it.percentage.value), it.metadata.dataOrigin.packageName) }
        } else emptyList()

        // 5) Home readings (cuff, glucometer, thermometer), each kept as its own reading in canonical units.
        val vitals = mutableListOf<VitalItem>()
        if (has(granted, BloodPressureRecord::class)) {
            readAll(BloodPressureRecord::class, startInstant, endInstant).forEach {
                vitals += VitalItem(it.metadata.id, "bp", it.time.toString(), PayloadMath.round1(it.systolic.inMillimetersOfMercury),
                    PayloadMath.round1(it.diastolic.inMillimetersOfMercury), null, it.metadata.dataOrigin.packageName)
            }
        }
        if (has(granted, BloodGlucoseRecord::class)) {
            readAll(BloodGlucoseRecord::class, startInstant, endInstant).forEach {
                vitals += VitalItem(it.metadata.id, "glucose", it.time.toString(), PayloadMath.round1(it.level.inMilligramsPerDeciliter),
                    null, PayloadMath.glucoseContext(it.relationToMeal), it.metadata.dataOrigin.packageName)
            }
        }
        if (has(granted, BodyTemperatureRecord::class)) {
            readAll(BodyTemperatureRecord::class, startInstant, endInstant).forEach {
                vitals += VitalItem(it.metadata.id, "temperature", it.time.toString(), PayloadMath.round1(it.temperature.inCelsius),
                    null, null, it.metadata.dataOrigin.packageName)
            }
        }

        val labels = RECORD_TYPES.entries.associate { (label, type) -> HealthPermission.getReadPermission(type) to label }
        return SyncPayload(
            timezone = zone.id,
            daily = daily,
            sleep = sleep,
            exercise = exercise,
            weights = weights,
            bodyFat = bodyFat,
            vitals = vitals,
            granted = labels.filterKeys { it in granted }.values.toList(),
            denied = labels.filterKeys { it !in granted }.values.toList(),
            appVersion = appVersion,
        )
    }
}
