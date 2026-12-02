package com.aahara.sync

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.format.DateUtils
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val permissionsVersion = mutableIntStateOf(0)
    private val pendingPair = mutableStateOf<Pair<String, String>?>(null)

    private val requestPermissions = registerForActivityResult(PermissionController.createRequestPermissionResultContract()) {
        permissionsVersion.intValue++
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handleIntent(intent)
        setContent {
            AaharaTheme {
                Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    SyncScreen(
                        permissionsVersion = permissionsVersion.intValue,
                        pendingPair = pendingPair.value,
                        onRequestPermissions = { perms -> requestPermissions.launch(perms) },
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        permissionsVersion.intValue++
    }

    private fun handleIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "aahara" && data.host == "pair") {
            pendingPair.value = (data.getQueryParameter("server") ?: "") to (data.getQueryParameter("code") ?: "")
        }
    }
}

@Composable
fun AaharaTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    // Ojas palette (forest, turmeric, cream) so the companion matches the web app.
    val scheme = if (dark) {
        darkColorScheme(primary = Color(0xFF84CFAE), onPrimary = Color(0xFF0B231A), secondary = Color(0xFFF2B65A), background = Color(0xFF0E1512), surface = Color(0xFF151F1B))
    } else {
        lightColorScheme(primary = Color(0xFF1F5C4A), onPrimary = Color(0xFFFFFDF9), secondary = Color(0xFFD98E1F), background = Color(0xFFF6F2EA), surface = Color(0xFFFFFDF9))
    }
    MaterialTheme(colorScheme = scheme, content = content)
}

@Composable
private fun SyncScreen(permissionsVersion: Int, pendingPair: Pair<String, String>?, onRequestPermissions: (Set<String>) -> Unit) {
    val context = LocalContext.current
    val store = remember { SecureStore(context) }
    val scope = rememberCoroutineScope()
    val sdk = remember(permissionsVersion) { HealthReader.sdkStatus(context) }
    val reader = remember { HealthReader(context) }
    var creds by remember { mutableStateOf(store.credentials()) }
    var granted by remember { mutableStateOf<Set<String>>(emptySet()) }
    var server by remember(pendingPair) { mutableStateOf(pendingPair?.first ?: "") }
    var code by remember(pendingPair) { mutableStateOf(pendingPair?.second ?: "") }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf(store.lastResult) }
    var background by remember { mutableStateOf(store.backgroundSync) }
    var lastSync by remember { mutableStateOf(store.lastSyncAt) }

    LaunchedEffect(permissionsVersion, sdk) {
        if (sdk == HealthConnectClient.SDK_AVAILABLE) granted = runCatching { reader.granted() }.getOrDefault(emptySet())
    }
    val dataGranted = granted.intersect(HealthReader.READ_PERMISSIONS)

    fun syncNow() {
        scope.launch {
            busy = true
            message = runCatching { Sync.run(context, if (store.firstSyncDone) 7 else 30) }.getOrElse { it.message ?: "Sync failed" }
            lastSync = store.lastSyncAt
            busy = false
        }
    }

    // Sync automatically when the app is opened, at most every 30 minutes.
    LaunchedEffect(creds, dataGranted.size) {
        if (creds != null && dataGranted.isNotEmpty() && System.currentTimeMillis() - store.lastSyncAt > 30 * 60_000) syncNow()
    }

    Column(
        modifier = Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("Watch sync & places", style = MaterialTheme.typography.headlineMedium)
        Text(
            "Sends watch data from Health Connect to your private Ojas account, and lets Ojas notice when you arrive at your saved places. Read-only: it never changes your health data.",
            style = MaterialTheme.typography.bodyMedium,
        )

        when (sdk) {
            HealthConnectClient.SDK_UNAVAILABLE -> InfoCard("Health Connect isn't available on this phone", "It needs Android 9 or newer. Samsung Health and the Fitbit app write to Health Connect on supported phones.")
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> InfoCard("Install or update Health Connect", "Health Connect is needed to read watch data.") {
                Button(onClick = { openStore(context) }) { Text("Open Play Store") }
            }
        }

        if (creds == null) {
            InfoCard("1. Pair with your account", "In the Ojas web app go to Settings → Devices → Pair a phone. Enter the server address and code shown there.") {
                OutlinedTextField(value = server, onValueChange = { server = it }, label = { Text("Server address (https://…)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = code, onValueChange = { code = it.uppercase() }, label = { Text("Pairing code") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Button(
                    enabled = !busy && server.isNotBlank() && code.isNotBlank(),
                    onClick = {
                        scope.launch {
                            busy = true
                            message = try {
                                val c = Api.pair(Api.normalizeServer(server), code, "${Build.MANUFACTURER} ${Build.MODEL}", "1")
                                store.save(c)
                                creds = c
                                if (store.backgroundSync) SyncWorker.schedule(context)
                                "Paired. Now choose what to share."
                            } catch (e: Exception) {
                                e.message ?: "Pairing failed"
                            }
                            busy = false
                        }
                    },
                ) { Text("Pair") }
            }
        } else {
            InfoCard("Paired", "This phone uploads to ${creds!!.server.removePrefix("https://")}.") {
                TextButton(onClick = {
                    store.clear()
                    SyncWorker.cancel(context)
                    creds = null
                    message = "Unpaired."
                }) { Text("Unpair this phone") }
            }
        }

        if (sdk == HealthConnectClient.SDK_AVAILABLE) {
            val bgAvailable = remember { runCatching { reader.backgroundReadAvailable() }.getOrDefault(false) }
            val bgGranted = HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND in granted
            InfoCard(
                "2. Choose what to share",
                "${dataGranted.size} of ${HealthReader.READ_PERMISSIONS.size} data types allowed." +
                    if (bgAvailable) { if (bgGranted) " Background sync is allowed." else " Allow \"access data in the background\" for automatic sync." } else " Your Health Connect version syncs while the app is open.",
            ) {
                Button(onClick = { onRequestPermissions(reader.permissionsToRequest()) }) { Text(if (dataGranted.isEmpty()) "Allow access" else "Change access") }
                OutlinedButton(onClick = { openHealthConnectSettings(context) }) { Text("Health Connect settings") }
                Text(
                    "Wearing two devices? Set app priority in Health Connect so steps and calories aren't counted twice. Ojas also removes duplicate sleep, workouts and weigh-ins.",
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }

        if (creds != null && dataGranted.isNotEmpty()) {
            InfoCard("3. Sync", if (lastSync > 0) "Last sync ${DateUtils.getRelativeTimeSpanString(lastSync)}." else "Not synced yet. The first sync sends the last 30 days.") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Button(enabled = !busy, onClick = { syncNow() }) { Text("Sync now") }
                    Spacer(Modifier.size(12.dp))
                    if (busy) CircularProgressIndicator(modifier = Modifier.size(24.dp))
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Sync every hour in the background", modifier = Modifier.weight(1f))
                    Switch(checked = background, onCheckedChange = {
                        background = it
                        store.backgroundSync = it
                        if (it) SyncWorker.schedule(context) else SyncWorker.cancel(context)
                    })
                }
            }
        }

        if (creds != null) PlacesCard()

        if (message.isNotBlank()) Text(message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.primary)
        TextButton(onClick = { context.startActivity(Intent(context, PrivacyActivity::class.java)) }) { Text("Privacy: what this app reads and sends") }
    }
}

@Composable
internal fun InfoCard(title: String, body: String, content: @Composable () -> Unit = {}) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
            Text(body, style = MaterialTheme.typography.bodyMedium)
            content()
        }
    }
}

private fun openHealthConnectSettings(context: Context) {
    try {
        context.startActivity(Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS))
    } catch (_: ActivityNotFoundException) {
        openStore(context)
    }
}

private fun openStore(context: Context) {
    val uri = Uri.parse("market://details?id=${HealthReader.PROVIDER}&url=healthconnect%3A%2F%2Fonboarding")
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, uri).setPackage("com.android.vending"))
    } catch (_: ActivityNotFoundException) {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=${HealthReader.PROVIDER}")))
    }
}
