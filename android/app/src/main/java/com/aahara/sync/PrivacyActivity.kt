package com.aahara.sync

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** Shown by Health Connect when the user asks why the app needs access. */
class PrivacyActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            AaharaTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    Column(
                        modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(20.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text("How Ojas Sync uses your health data", style = MaterialTheme.typography.headlineSmall)
                        Text("What it reads: steps, distance, calories, heart rate, resting heart rate, heart rate variability, blood oxygen, respiratory rate, sleep, workouts, floors, VO₂ max, weight, body fat, and home blood pressure, blood glucose and body temperature readings, but only the types you allow in Health Connect.")
                        Text("Why: so your Ojas account can personalise meal plans, calorie targets, activity suggestions and reminders, and show your trends.")
                        Text("Where it goes: over an encrypted HTTPS connection to the private Ojas backend you paired with. Only your account can read it, unless you choose to share a category with your partner in the app.")
                        Text("What it never does: write or change data in Health Connect, sell or share your data with advertisers, or use it for anything other than running Ojas for you.")
                        Text("Your control: change access any time in Health Connect, unpair in this app, turn off wearable sync in the web app's privacy settings, or export or delete all your data there.")
                        Text("Estimates: watch values such as calories burned and sleep stages are device estimates, not medical measurements.")
                    }
                }
            }
        }
    }
}
