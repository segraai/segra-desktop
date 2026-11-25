package ai.segra.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal data class Pairing(val desktop: DesktopIdentity, val token: String)

internal class PairingStore(context: Context) {
    private val prefs = context.getSharedPreferences("paired_desktop", Context.MODE_PRIVATE)
    private val alias = "segra-mobile-pairing"
    private val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun key(): SecretKey {
        val existing = keyStore.getKey(alias, null) as? SecretKey
        if (existing != null) return existing
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }

    fun save(pairing: Pairing) {
        val data = pairing.desktop.toJson().put("token", pairing.token)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val bytes = cipher.doFinal(data.toString().toByteArray(Charsets.UTF_8))
        check(prefs.edit().putString("pair", Base64.encodeToString(cipher.iv + bytes, Base64.NO_WRAP)).commit())
    }

    fun load(): Pairing? {
        val raw = prefs.getString("pair", null) ?: return null
        val bytes = Base64.decode(raw, Base64.DEFAULT)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        val json = JSONObject(String(cipher.doFinal(bytes.copyOfRange(12, bytes.size)), Charsets.UTF_8))
        return Pairing(DesktopIdentity.parse(json), json.getString("token"))
    }

    fun clear() {
        prefs.edit().clear().commit()
        if (keyStore.containsAlias(alias)) keyStore.deleteEntry(alias)
    }
}
