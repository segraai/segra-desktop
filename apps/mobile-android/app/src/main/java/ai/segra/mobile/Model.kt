package ai.segra.mobile

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.channels.Channel
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors

internal data class SessionRow(val id: String, val title: String, val workspace: String, val status: String, val activity: String?)
internal data class Msg(val key: String, val role: String, val content: String)
internal data class Question(val id: String, val text: String)
internal data class Account(val credits: Double, val status: String)

/** Networking and pairing logic from the old view-based activity, exposing Compose state. */
internal class Model(context: Context) {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private val store = PairingStore(app)
    private val ui = app.getSharedPreferences("ui", Context.MODE_PRIVATE)
    val toasts = Channel<String>(Channel.UNLIMITED)
    var demo = false
    var demoOpen: ((Model) -> Unit)? = null

    // Observable state
    var token by mutableStateOf<String?>(null); internal set
    var selected by mutableStateOf<String?>(null); internal set
    var title by mutableStateOf(""); private set
    var busy by mutableStateOf(false); internal set
    var online by mutableStateOf(false); internal set
    var notice by mutableStateOf<String?>(null); internal set
    var pairCode by mutableStateOf<String?>(null); private set
    var route by mutableStateOf(""); internal set
    var lastSyncMillis by mutableStateOf(0L); internal set
    var desktopName by mutableStateOf(""); internal set
    var account by mutableStateOf<Account?>(null); internal set
    var sessions by mutableStateOf<List<SessionRow>?>(null); internal set
    var runId by mutableStateOf<String?>(null); internal set
    var status by mutableStateOf(""); internal set
    var messages by mutableStateOf<List<Msg>>(emptyList()); internal set
    var questions by mutableStateOf<List<Question>>(emptyList()); internal set
    var hasEarlier by mutableStateOf(false); internal set
    var collapsed by mutableStateOf(ui.getStringSet("collapsed", emptySet()).orEmpty().toSet()); private set
    val drafts = mutableStateMapOf<String, String>()

    private var client: DesktopConnection? = null
    private var pending: JSONObject? = null
    private var pendingIdentity: DesktopIdentity? = null
    private var generation = 0
    private var active = false
    private var destroyed = false
    private var previous = ""
    private var lastHistory: JSONObject? = null
    private var earlier = listOf<Msg>()
    private var cursor: Any? = null
    private val poll = Runnable { refresh() }
    private val networkChanges = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { main.post { if (active) refresh() } }
    }
    private val connectivity get() = app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    fun init() {
        val pair = runCatching { store.load() }.getOrNull()
        if (pair != null) {
            client = DesktopConnection(pair.desktop).also { watchIdentity(it, pair.token) }
            token = pair.token
            showSessions()
        } else showPair()
    }

    fun start() {
        if (demo) return
        active = true
        connectivity.registerDefaultNetworkCallback(networkChanges)
        refresh()
    }

    fun stop() {
        if (demo) return
        active = false
        main.removeCallbacks(poll)
        connectivity.unregisterNetworkCallback(networkChanges)
    }

    fun destroy() {
        destroyed = true
        generation++
        main.removeCallbacksAndMessages(null)
        executor.shutdownNow()
    }

    private fun toast(message: String) { toasts.trySend(message) }

    private fun watchIdentity(remote: DesktopConnection, credential: String) {
        remote.onIdentityChanged = { identity -> runCatching { store.save(Pairing(identity, credential)) } }
    }

    fun toggleGroup(label: String) {
        collapsed = if (label in collapsed) collapsed - label else collapsed + label
        ui.edit().putStringSet("collapsed", collapsed).apply()
    }

    /** Returns an error message, or null when the address was saved. */
    fun addAddress(input: String): String? {
        val remote = client ?: return null
        val credential = token ?: return null
        return runCatching {
            val urls = mergeUrls(remote.identity.urls, listOf(parseManualAddress(input)))
            store.save(Pairing(remote.identity.copy(urls = urls), credential))
            remote.updateUrls(urls)
        }.fold({ refresh(); null }, { it.message ?: "Invalid address." })
    }

    fun forget() {
        store.clear()
        client = null
        token = null
        drafts.clear()
        account = null
        desktopName = ""
        showPair()
    }

    private fun resetView(sessionTitle: String, sessionId: String? = null) {
        selected = sessionId
        generation++
        busy = false
        online = false
        runId = null
        previous = ""
        lastHistory = null
        earlier = emptyList()
        cursor = null
        hasEarlier = false
        messages = emptyList()
        questions = emptyList()
        status = ""
        notice = null
        title = sessionTitle
        main.removeCallbacks(poll)
    }

    fun showPair() {
        pending = null
        pendingIdentity = null
        pairCode = null
        resetView("Pair a desktop")
    }

    fun showSessions() { resetView("Sessions"); refresh() }

    fun open(row: SessionRow) { resetView(row.title.ifBlank { "Session" }, row.id); refresh() }

    fun beginPair(raw: String) {
        if (busy || token != null) return
        val (identity, invitation) = runCatching {
            require(raw.length <= 16000)
            val json = JSONObject(raw.trim())
            DesktopIdentity.parse(json) to json.getString("invitation").also { require(it.isNotBlank()) }
        }.getOrElse { notice = "Scan or paste a valid Segra pairing code."; return }
        val remote = DesktopConnection(identity)
        client = remote
        pendingIdentity = identity
        notice = null
        launch({ remote.post("pair", JSONObject().put("invitation", invitation).put("name", Build.MODEL)) }) { result ->
            pending = result
            pairCode = result.getString("code")
        }
    }

    private fun schedulePoll() {
        main.removeCallbacks(poll)
        if (active && (pending != null || token != null)) {
            main.postDelayed(poll, if (pending != null) 1200L else if (online) 2500L else 5000L)
        }
    }

    private fun pairingEnded() { showPair(); notice = "Pairing ended. Create a new code on desktop." }

    private fun launch(work: () -> JSONObject, success: (JSONObject) -> Unit) {
        if (busy) return
        busy = true
        val view = generation
        executor.execute {
            val result = runCatching(work)
            main.post {
                if (destroyed || generation != view) return@post
                busy = false
                result.onSuccess(success).onFailure { error ->
                    online = false
                    if (error is DesktopError && error.status == 409) {
                        toast(error.message ?: "Conflict.")
                        previous = ""
                        main.post { refresh() }
                    } else if (pending != null && error is DesktopError && error.status in listOf(401, 403, 404, 410)) {
                        pairingEnded()
                    } else {
                        notice = when {
                            error is DesktopError && error.status == 401 -> "Phone access expired or was revoked. Forget this desktop and pair again."
                            error is DesktopError || error is LocalNetworkDenied -> error.message
                            lastSyncMillis != 0L -> null // the connection chip already says offline
                            else -> error.message ?: "Could not reach desktop."
                        }
                    }
                }
                schedulePoll()
            }
        }
    }

    fun refresh() {
        if (demo) { online = true; if (selected != null) demoOpen?.invoke(this); return }
        if (!active || busy) return
        val remote = client ?: return
        val attempt = pending
        if (attempt != null) {
            launch({
                remote.post("pair/status", JSONObject().put("requestId", attempt.getString("requestId"))
                    .put("secret", attempt.getString("secret")), repeatable = true)
            }) { response ->
                when (response.getString("state")) {
                    "approved" -> {
                        val pair = Pairing(pendingIdentity!!, response.getString("token"))
                        try { store.save(pair) } catch (error: Exception) {
                            showPair()
                            notice = "Could not save this pairing. Create a new desktop code."
                            return@launch
                        }
                        pending = null
                        pendingIdentity = null
                        pairCode = null
                        token = pair.token
                        watchIdentity(remote, pair.token)
                        showSessions()
                    }
                    "pending" -> {}
                    else -> pairingEnded()
                }
            }
            return
        }
        val credential = token ?: return
        val id = selected
        launch({
            if (id == null) remote.post("sessions", token = credential, repeatable = true)
            else remote.post("history", JSONObject().put("sessionId", id), credential, repeatable = true)
        }) { result ->
            online = true
            notice = null
            lastSyncMillis = System.currentTimeMillis()
            route = remote.route
            result.optJSONObject("desktop")?.optString("name")?.takeIf { it.isNotBlank() }?.let { desktopName = it }
            val signature = result.toString()
            if (previous != signature) {
                previous = signature
                if (id == null) {
                    account = result.optJSONObject("account")?.let { Account(it.optDouble("credits", 0.0), it.optString("status")) }
                    sessions = parseSessions(result.getJSONArray("sessions"))
                } else {
                    lastHistory = result
                    if (earlier.isEmpty()) cursor = result.opt("nextBefore").takeIf { it != JSONObject.NULL }
                    applyHistory(result)
                }
            }
        }
    }

    private fun parseSessions(items: JSONArray) = (0 until items.length()).map { items.getJSONObject(it) }.map {
        SessionRow(
            it.getString("id"), it.optString("title").ifBlank { "Session" }, it.optString("workspace"), it.optString("status"),
            it.optString("lastActivityAt").ifBlank { it.optString("updatedAt") }.ifBlank { null },
        )
    }

    private fun parseMessages(page: JSONArray): List<Msg> {
        val seen = mutableMapOf<String, Int>()
        return (0 until page.length()).map { page.getJSONObject(it) }.map {
            val role = it.optString("role")
            val content = it.optString("content")
            val base = "$role|${content.hashCode()}"
            Msg("$base|${seen.merge(base, 1, Int::plus)}", role, content)
        }
    }

    private fun applyHistory(data: JSONObject) {
        runId = if (data.isNull("runId")) null else data.optString("runId").takeIf { it.isNotBlank() }
        status = data.optString("status")
        hasEarlier = cursor != null
        messages = earlier + parseMessages(data.getJSONArray("messages"))
        val raw = data.optJSONArray("questions") ?: JSONArray()
        questions = if (statusKind(status) == Kind.Approval) emptyList()
        else (0 until raw.length()).map { raw.getJSONObject(it) }.map { Question(it.getString("id"), it.getString("question")) }
    }

    fun loadEarlier() {
        val remote = client ?: return
        val credential = token ?: return
        val id = selected ?: return
        val before = cursor ?: return
        launch({ remote.post("history", JSONObject().put("sessionId", id).put("before", before), credential, repeatable = true) }) { r ->
            earlier = parseMessages(r.getJSONArray("messages")) + messages
            cursor = r.opt("nextBefore").takeIf { it != JSONObject.NULL }
            lastHistory?.let { applyHistory(it) }
        }
    }

    fun sendText() {
        val id = selected ?: return
        val text = drafts[id].orEmpty()
        if (text.isBlank()) return
        mutate("send", JSONObject().put("text", text)) { if (drafts[id] == text) drafts[id] = "" }
    }

    fun stopRun() {
        val run = runId ?: return
        mutate("stop", JSONObject().put("runId", run))
    }

    fun answer(question: Question, answer: String) {
        if (answer.isBlank()) return
        mutate("answer", JSONObject().put("requestId", question.id).put("answer", answer.trim()))
    }

    private fun mutate(action: String, data: JSONObject, accepted: () -> Unit = {}) {
        if (demo) { toast("Demo mode: nothing was sent."); accepted(); return }
        val remote = client ?: return
        val id = selected ?: return
        if (busy || !online) {
            toast("Refresh the session and try again.")
            return
        }
        data.put("sessionId", id).put("operationId", UUID.randomUUID().toString())
        launch({ remote.post(action, data, token) }) { accepted(); refresh() }
    }
}
