package com.aahara.sync

import androidx.health.connect.client.records.BloodGlucoseRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.SleepSessionRecord
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

/** One day's value for a metric (Health Connect aggregates are already de-duplicated by source priority). */
data class DailyValue(val date: String, val metric: String, val value: Double, val sourceApps: List<String> = emptyList())

data class SleepItem(
    val externalId: String,
    val start: String,
    val end: String,
    val stages: Map<String, Int>,
    val sourceApp: String,
)

data class ExerciseItem(
    val externalId: String,
    val type: String,
    val title: String?,
    val start: String,
    val end: String,
    val sourceApp: String,
)

data class Measurement(val externalId: String, val measuredAt: String, val value: Double, val sourceApp: String)

/** A home reading: blood pressure (value/value2 in mmHg), glucose (mg/dL) or body temperature (°C). */
data class VitalItem(
    val externalId: String,
    val kind: String,
    val measuredAt: String,
    val value: Double,
    val value2: Double?,
    val context: String?,
    val sourceApp: String,
)

/** Exactly what the wearable-ingest Edge Function accepts. */
data class SyncPayload(
    val timezone: String,
    val daily: List<DailyValue>,
    val sleep: List<SleepItem>,
    val exercise: List<ExerciseItem>,
    val weights: List<Measurement>,
    val bodyFat: List<Measurement>,
    val vitals: List<VitalItem> = emptyList(),
    val granted: List<String>,
    val denied: List<String>,
    val appVersion: String,
) {
    val recordCount: Int get() = daily.size + sleep.size + exercise.size + weights.size + bodyFat.size + vitals.size

    fun toJson(): String {
        val root = JSONObject()
        root.put("timezone", timezone)
        root.put("app_version", appVersion)
        root.put("daily", JSONArray(daily.map {
            JSONObject().put("date", it.date).put("metric", it.metric).put("value", it.value).put("source_apps", JSONArray(it.sourceApps))
        }))
        root.put("sleep", JSONArray(sleep.map {
            val stages = JSONObject()
            it.stages.forEach { (k, v) -> stages.put(k, v) }
            JSONObject().put("external_id", it.externalId).put("start", it.start).put("end", it.end).put("stages", stages).put("source_app", it.sourceApp)
        }))
        root.put("exercise", JSONArray(exercise.map {
            JSONObject().put("external_id", it.externalId).put("type", it.type).put("title", it.title ?: JSONObject.NULL)
                .put("start", it.start).put("end", it.end).put("source_app", it.sourceApp)
        }))
        root.put("weights", JSONArray(weights.map { measurementJson(it) }))
        root.put("body_fat", JSONArray(bodyFat.map { measurementJson(it) }))
        root.put("vitals", JSONArray(vitals.map {
            JSONObject().put("external_id", it.externalId).put("kind", it.kind).put("measured_at", it.measuredAt).put("value", it.value)
                .put("value2", it.value2 ?: JSONObject.NULL).put("context", it.context ?: JSONObject.NULL).put("source_app", it.sourceApp)
        }))
        root.put("availability", JSONObject().put("granted", JSONArray(granted)).put("denied", JSONArray(denied)))
        return root.toString()
    }

    private fun measurementJson(m: Measurement) =
        JSONObject().put("external_id", m.externalId).put("measured_at", m.measuredAt).put("value", m.value).put("source_app", m.sourceApp)
}

object PayloadMath {
    /** Groups Health Connect sleep stages into the buckets the server stores. */
    fun stageBucket(type: Int): String = when (type) {
        SleepSessionRecord.STAGE_TYPE_LIGHT -> "light"
        SleepSessionRecord.STAGE_TYPE_DEEP -> "deep"
        SleepSessionRecord.STAGE_TYPE_REM -> "rem"
        SleepSessionRecord.STAGE_TYPE_AWAKE,
        SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
        SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> "awake"
        else -> "unknown"
    }

    /** Minutes per stage bucket from (stage type, start epoch ms, end epoch ms). */
    fun stageMinutes(stages: List<Triple<Int, Long, Long>>): Map<String, Int> {
        val acc = linkedMapOf<String, Double>()
        for ((type, start, end) in stages) {
            if (end <= start) continue
            val key = stageBucket(type)
            acc[key] = (acc[key] ?: 0.0) + (end - start) / 60_000.0
        }
        return acc.mapValues { it.value.roundToInt() }
    }

    fun exerciseName(type: Int): String = when (type) {
        ExerciseSessionRecord.EXERCISE_TYPE_WALKING -> "walking"
        ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "running"
        ExerciseSessionRecord.EXERCISE_TYPE_BIKING -> "cycling"
        ExerciseSessionRecord.EXERCISE_TYPE_YOGA -> "yoga"
        ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING -> "strength"
        ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "hiking"
        ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL -> "swimming"
        ExerciseSessionRecord.EXERCISE_TYPE_BADMINTON -> "badminton"
        ExerciseSessionRecord.EXERCISE_TYPE_CRICKET -> "cricket"
        else -> "workout"
    }

    /** Average of point readings (e.g. HRV, SpO2) per local date. */
    fun dailyAverage(points: List<Pair<String, Double>>): Map<String, Double> =
        points.groupBy({ it.first }, { it.second }).mapValues { (_, v) -> round1(v.average()) }

    /** Health Connect's glucose timing, in the words the app uses; unknown stays unknown. */
    fun glucoseContext(relationToMeal: Int): String? = when (relationToMeal) {
        BloodGlucoseRecord.RELATION_TO_MEAL_FASTING -> "fasting"
        BloodGlucoseRecord.RELATION_TO_MEAL_BEFORE_MEAL -> "before_meal"
        BloodGlucoseRecord.RELATION_TO_MEAL_AFTER_MEAL -> "after_meal"
        BloodGlucoseRecord.RELATION_TO_MEAL_GENERAL -> "random"
        else -> null
    }

    fun round1(x: Double): Double = (x * 10).roundToInt() / 10.0
}
