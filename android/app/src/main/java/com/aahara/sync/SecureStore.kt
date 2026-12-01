package com.aahara.sync

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class Credentials(val server: String, val deviceId: String, val token: String)

/**
 * Stores the device token encrypted with an AES-256-GCM key that never leaves
 * the Android Keystore. Backups are disabled in the manifest.
 */
class SecureStore(context: Context) {
    private val prefs = context.getSharedPreferences("aahara_sync", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        return Base64.encodeToString(cipher.iv + cipher.doFinal(plain.toByteArray()), Base64.NO_WRAP)
    }

    private fun decrypt(value: String): String? = runCatching {
        val all = Base64.decode(value, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, all.copyOfRange(0, 12)))
        String(cipher.doFinal(all.copyOfRange(12, all.size)))
    }.getOrNull()

    fun save(c: Credentials) {
        prefs.edit().putString("server", c.server).putString("device_id", c.deviceId).putString("token", encrypt(c.token)).apply()
    }

    fun credentials(): Credentials? {
        val server = prefs.getString("server", null) ?: return null
        val device = prefs.getString("device_id", null) ?: return null
        val token = prefs.getString("token", null)?.let { decrypt(it) } ?: return null
        return Credentials(server, device, token)
    }

    fun clear() {
        prefs.edit().clear().apply()
    }

    var backgroundSync: Boolean
        get() = prefs.getBoolean("background", true)
        set(v) = prefs.edit().putBoolean("background", v).apply()

    var lastSyncAt: Long
        get() = prefs.getLong("last_sync_at", 0)
        set(v) = prefs.edit().putLong("last_sync_at", v).apply()

    var lastResult: String
        get() = prefs.getString("last_result", "") ?: ""
        set(v) = prefs.edit().putString("last_result", v).apply()

    var firstSyncDone: Boolean
        get() = prefs.getBoolean("first_sync_done", false)
        set(v) = prefs.edit().putBoolean("first_sync_done", v).apply()

    private companion object {
        const val ALIAS = "aahara_sync_token_key"
    }
}
