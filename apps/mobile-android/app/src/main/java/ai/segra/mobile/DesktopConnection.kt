package ai.segra.mobile

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.net.URL
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.X509TrustManager

internal const val DEFAULT_PORT = 3137

/** Validates one https origin (no path/query/userinfo) and returns it normalised. */
internal fun normalizeOrigin(raw: String): String {
    val uri = URI(raw)
    require(uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null &&
        uri.query == null && uri.fragment == null && uri.path.orEmpty() in listOf("", "/") &&
        (uri.port == -1 || uri.port in 1..65535)) { "Invalid desktop address." }
    return uri.toString().trimEnd('/')
}

internal fun sanitizeUrls(raw: List<String>): List<String> {
    require(raw.size in 1..8) { "Invalid desktop address list." }
    return raw.map(::normalizeOrigin).distinct()
}

/** Reply urls first, then still-saved ones (manual addresses survive); capped at 8. */
internal fun mergeUrls(current: List<String>, incoming: List<String>): List<String> =
    (incoming + current).distinct().take(8)

/** Accepts "host", "host:port", "ipv4:port" or an https:// origin; defaults to port 3137. */
internal fun parseManualAddress(input: String): String {
    val text = input.trim().removePrefix("https://")
    require(text.isNotEmpty() && text.none { it.isWhitespace() || it in "/@?#" }) { "Enter a host or host:port." }
    val origin = normalizeOrigin("https://$text")
    return if (URI(origin).port == -1) "$origin:$DEFAULT_PORT" else origin
}

internal fun isTailnetHost(raw: String): Boolean {
    val host = raw.trim('[', ']').lowercase()
    val parts = host.split('.')
    return host.endsWith(".ts.net") || host.startsWith("fd7a:115c:a1e0:") ||
        (parts.size == 4 && parts[0] == "100" && parts[1].toIntOrNull() in 64..127)
}

internal data class DesktopIdentity(val urls: List<String>, val pin: String) {
    companion object {
        fun parse(json: JSONObject): DesktopIdentity {
            require(json.getInt("v") == 1) { "This pairing code requires a different app version." }
            val raw = json.getJSONArray("urls")
            val urls = sanitizeUrls((0 until raw.length()).map { raw.getString(it) })
            val pin = json.getString("pin")
            require(java.util.Base64.getMimeDecoder().decode(pin).size == 32) { "Invalid desktop certificate fingerprint." }
            return DesktopIdentity(urls, pin)
        }
    }

    fun toJson(): JSONObject = JSONObject().put("v", 1).put("urls", JSONArray(urls)).put("pin", pin)
}

internal class DesktopError(val status: Int, message: String) : IOException(message)
internal class LocalNetworkDenied : IOException("Allow local network access for Segra Mobile in Settings")

/** Every endpoint from the QR must present the pinned desktop certificate before it receives data. */
internal class DesktopConnection(identity: DesktopIdentity) {
    private val pinnedDigest = java.util.Base64.getMimeDecoder().decode(identity.pin)
    private val sockets = SSLContext.getInstance("TLS").apply {
        val trust = object : X509TrustManager {
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {
                throw CertificateException("Client certificates are unsupported")
            }
            override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
                val leaf = chain.firstOrNull() ?: throw CertificateException("Missing desktop certificate")
                leaf.checkValidity()
                if (!MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(leaf.encoded), pinnedDigest)) {
                    throw CertificateException("The desktop certificate differs from the scanned code.")
                }
            }
        }
        init(null, arrayOf(trust), null)
    }.socketFactory

    @Volatile private var lastUrl = identity.urls.first()

    @Volatile var identity = identity
        private set
    /** Called (on a worker thread) when a reply changed the saved address list. Pin is never changed. */
    var onIdentityChanged: ((DesktopIdentity) -> Unit)? = null

    val route: String get() = if (isTailnetHost(URI(lastUrl).host)) "Tailscale" else "Wi-Fi"

    @Synchronized fun updateUrls(urls: List<String>) {
        identity = identity.copy(urls = urls)
        if (lastUrl !in urls) lastUrl = urls.first()
    }

    private fun refreshUrls(reply: JSONObject) {
        val raw = reply.optJSONArray("urls") ?: return
        val incoming = runCatching { sanitizeUrls((0 until raw.length()).map { raw.getString(it) }) }.getOrNull() ?: return
        val merged = mergeUrls(identity.urls, incoming)
        if (merged == identity.urls) return
        updateUrls(merged)
        onIdentityChanged?.invoke(identity)
    }

    fun post(
        action: String, body: JSONObject = JSONObject(), token: String? = null, repeatable: Boolean = false,
    ): JSONObject {
        val candidates = (listOf(lastUrl) + identity.urls).distinct()
        var failure: IOException? = null
        var denied = false
        for (origin in candidates) {
            val connection = URL("$origin/v1/$action").openConnection() as HttpsURLConnection
            var submitted = false
            try {
                connection.sslSocketFactory = sockets
                // The QR establishes a certificate identity independent of IP, DNS or route.
                connection.hostnameVerifier = javax.net.ssl.HostnameVerifier { _, session ->
                    val leaf = session.peerCertificates.firstOrNull() ?: return@HostnameVerifier false
                    MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(leaf.encoded), pinnedDigest)
                }
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.connectTimeout = 3200
                connection.readTimeout = 10000
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                token?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
                val payload = body.toString().toByteArray(Charsets.UTF_8)
                connection.setFixedLengthStreamingMode(payload.size)
                connection.connect()
                // Connection and TLS succeeded. A later failure could occur after delivery.
                submitted = true
                connection.outputStream.use { it.write(payload) }
                val status = connection.responseCode
                if (status !in 200..299) {
                    val message = connection.errorStream?.bufferedReader()?.use { reader ->
                        val chars = CharArray(1024)
                        val count = reader.read(chars)
                        if (count > 0) runCatching { JSONObject(String(chars, 0, count)).optString("error") }.getOrNull() else null
                    }
                    throw DesktopError(status, message?.takeIf { it.isNotBlank() } ?: "Desktop returned HTTP $status")
                }
                lastUrl = origin
                val text = connection.inputStream.bufferedReader().use { it.readText() }
                val reply = if (text.isBlank()) JSONObject() else JSONObject(text)
                if (token != null) refreshUrls(reply)
                return reply
            } catch (error: SecurityException) {
                denied = true
                failure = IOException(error)
            } catch (error: IOException) {
                if (!isTailnetHost(URI(origin).host) && error.message?.contains("EPERM") == true) denied = true
                if (error is DesktopError) throw error
                if (submitted && !repeatable) throw IOException("Delivery is uncertain. Refresh the session before trying again.", error)
                failure = error
            } finally {
                connection.disconnect()
            }
        }
        if (denied) throw LocalNetworkDenied()
        if (failure is SSLException) throw IOException("Desktop identity could not be verified. Check the pairing on your desktop.", failure)
        throw IOException("Desktop offline. Check Wi-Fi or Tailscale and open Segra Desktop.", failure)
    }
}
