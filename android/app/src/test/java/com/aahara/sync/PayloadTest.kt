package com.aahara.sync

import androidx.health.connect.client.records.BloodGlucoseRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.SleepSessionRecord
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PayloadTest {
    @Test
    fun groupsSleepStagesIntoBuckets() {
        val h = 3_600_000L
        val minutes = PayloadMath.stageMinutes(
            listOf(
                Triple(SleepSessionRecord.STAGE_TYPE_LIGHT, 0L, 2 * h),
                Triple(SleepSessionRecord.STAGE_TYPE_DEEP, 2 * h, 3 * h),
                Triple(SleepSessionRecord.STAGE_TYPE_REM, 3 * h, 4 * h),
                Triple(SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED, 4 * h, 4 * h + 600_000),
                Triple(SleepSessionRecord.STAGE_TYPE_LIGHT, 5 * h, 5 * h), // zero length: ignored
            ),
        )
        assertEquals(mapOf("light" to 120, "deep" to 60, "rem" to 60, "awake" to 10), minutes)
    }

    @Test
    fun namesExerciseTypes() {
        assertEquals("walking", PayloadMath.exerciseName(ExerciseSessionRecord.EXERCISE_TYPE_WALKING))
        assertEquals("running", PayloadMath.exerciseName(ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL))
        assertEquals("workout", PayloadMath.exerciseName(9999))
    }

    @Test
    fun namesGlucoseTiming() {
        assertEquals("fasting", PayloadMath.glucoseContext(BloodGlucoseRecord.RELATION_TO_MEAL_FASTING))
        assertEquals("after_meal", PayloadMath.glucoseContext(BloodGlucoseRecord.RELATION_TO_MEAL_AFTER_MEAL))
        assertEquals("random", PayloadMath.glucoseContext(BloodGlucoseRecord.RELATION_TO_MEAL_GENERAL))
        assertEquals(null, PayloadMath.glucoseContext(BloodGlucoseRecord.RELATION_TO_MEAL_UNKNOWN))
    }

    @Test
    fun averagesReadingsPerDay() {
        val avg = PayloadMath.dailyAverage(listOf("2026-12-01" to 40.0, "2026-12-01" to 45.0, "2026-12-02" to 50.0))
        assertEquals(42.5, avg["2026-12-01"]!!, 0.001)
        assertEquals(50.0, avg["2026-12-02"]!!, 0.001)
    }

    @Test
    fun buildsTheJsonTheServerExpects() {
        val payload = SyncPayload(
            timezone = "Asia/Kolkata",
            daily = listOf(DailyValue("2026-12-01", "steps", 8432.0, listOf("com.sec.android.app.shealth"))),
            sleep = listOf(SleepItem("s1", "2026-11-30T17:00:00Z", "2026-12-01T00:30:00Z", mapOf("deep" to 60), "com.fitbit.FitbitMobile")),
            exercise = listOf(ExerciseItem("e1", "walking", null, "2026-12-01T01:00:00Z", "2026-12-01T01:40:00Z", "com.sec.android.app.shealth")),
            weights = listOf(Measurement("w1", "2026-12-01T01:30:00Z", 77.6, "com.sec.android.app.shealth")),
            bodyFat = emptyList(),
            vitals = listOf(
                VitalItem("bp1", "bp", "2026-12-01T02:00:00Z", 128.0, 82.0, null, "com.omronhealthcare.omronconnect"),
                VitalItem("g1", "glucose", "2026-12-01T02:30:00Z", 104.0, null, "fasting", "com.accuchek"),
            ),
            granted = listOf("Steps"),
            denied = listOf("Weight"),
            appVersion = "0.1.0",
        )
        val json = JSONObject(payload.toJson())
        assertEquals("Asia/Kolkata", json.getString("timezone"))
        assertEquals("steps", json.getJSONArray("daily").getJSONObject(0).getString("metric"))
        assertEquals(60, json.getJSONArray("sleep").getJSONObject(0).getJSONObject("stages").getInt("deep"))
        assertTrue(json.getJSONArray("exercise").getJSONObject(0).isNull("title"))
        assertEquals(77.6, json.getJSONArray("weights").getJSONObject(0).getDouble("value"), 0.001)
        assertEquals("Weight", json.getJSONObject("availability").getJSONArray("denied").getString(0))
        val bp = json.getJSONArray("vitals").getJSONObject(0)
        assertEquals("bp", bp.getString("kind"))
        assertEquals(82.0, bp.getDouble("value2"), 0.001)
        assertTrue(bp.isNull("context"))
        assertTrue(json.getJSONArray("vitals").getJSONObject(1).isNull("value2"))
        assertEquals(6, payload.recordCount)
    }
}
