package ai.segra.mobile

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.*
import com.google.zxing.integration.android.IntentIntegrator
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date
import java.util.UUID
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()
    private lateinit var store: PairingStore
    private lateinit var content: LinearLayout
    private lateinit var statusLine: TextView
    private lateinit var titleLine: TextView
    private lateinit var scroll: ScrollView
    private lateinit var back: Button
    private lateinit var menu: Button
    private lateinit var composer: LinearLayout
    private lateinit var draft: EditText
    private lateinit var send: Button
    private lateinit var stop: Button

    private var client: DesktopConnection? = null
    private var token: String? = null
    private var pending: JSONObject? = null
    private var pendingIdentity: DesktopIdentity? = null
    private var selected: String? = null
    private var runId: String? = null
    private var generation = 0
    private var busy = false
    private var active = false
    private var online = false
    private var previous = ""
    private var lastSync = ""
    private var lastHistory: JSONObject? = null
    private var earlier = listOf<JSONObject>()
    private var cursor: Any? = null
    private val drafts = mutableMapOf<String, String>()
    private val poll = Runnable { refresh() }
    private val networkChanges = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { main.post { if (active) refresh() } }
    }
    private val accent = Color.rgb(116, 209, 193)
    private val muted = Color.rgb(181, 191, 195)
    private val surface = Color.rgb(32, 37, 41)

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        store = PairingStore(this)
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(19, 22, 25))
            setPadding(dp(16), dp(10), dp(16), dp(12))
            if (Build.VERSION.SDK_INT >= 35) setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.ime())
                view.setPadding(dp(16) + bars.left, dp(10) + bars.top, dp(16) + bars.right, dp(12) + bars.bottom)
                insets
            }
        }
        val header = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        back = button("Back") { showSessions() }
        titleLine = label("", 22).apply { setTypeface(null, Typeface.BOLD) }
        menu = button("Device") { deviceMenu() }
        header.addView(back)
        header.addView(titleLine, LinearLayout.LayoutParams(0, -2, 1f))
        header.addView(menu)
        layout.addView(header)
        statusLine = label("", 14, muted)
        layout.addView(statusLine)
        scroll = ScrollView(this)
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, dp(8), 0, dp(6)) }
        scroll.addView(content)
        layout.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        composer = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        draft = EditText(this).apply { hint = "Message desktop"; maxLines = 4 }
        send = button("Send") { sendText() }
        stop = button("Stop") { stopRun() }
        composer.addView(draft, LinearLayout.LayoutParams(0, -2, 1f))
        composer.addView(send)
        composer.addView(stop)
        layout.addView(composer)
        setContentView(layout)
        val pair = runCatching { store.load() }.getOrNull()
        if (pair != null) {
            client = DesktopConnection(pair.desktop).also { watchIdentity(it, pair.token) }
            token = pair.token
            showSessions()
        } else showPair()
    }

    private fun watchIdentity(remote: DesktopConnection, credential: String) {
        remote.onIdentityChanged = { identity -> runCatching { store.save(Pairing(identity, credential)) } }
    }

    private fun addAddress() {
        val remote = client ?: return
        val credential = token ?: return
        val field = EditText(this).apply { hint = "100.x.y.z or name.ts.net[:3137]"; isSingleLine = true; isSaveEnabled = false }
        AlertDialog.Builder(this).setTitle("Add desktop address").setView(field)
            .setPositiveButton("Add") { _, _ ->
                runCatching {
                    val urls = mergeUrls(remote.identity.urls, listOf(parseManualAddress(field.text.toString())))
                    store.save(Pairing(remote.identity.copy(urls = urls), credential))
                    remote.updateUrls(urls)
                }.onSuccess { refresh() }
                    .onFailure { Toast.makeText(this, it.message ?: "Invalid address.", Toast.LENGTH_LONG).show() }
            }.setNegativeButton("Cancel", null).show()
    }

    override fun onStart() {
        super.onStart()
        active = true
        (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).registerDefaultNetworkCallback(networkChanges)
        refresh()
    }

    override fun onStop() {
        active = false
        main.removeCallbacks(poll)
        (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).unregisterNetworkCallback(networkChanges)
        super.onStop()
    }

    override fun onDestroy() {
        generation++
        main.removeCallbacksAndMessages(null)
        executor.shutdownNow()
        super.onDestroy()
    }

    @Deprecated("Handled for minSdk 26")
    override fun onBackPressed() {
        if (selected != null) showSessions() else super.onBackPressed()
    }

    private fun dp(value: Int) = (resources.displayMetrics.density * value).toInt()
    private fun label(value: String, size: Int, color: Int = Color.WHITE) = TextView(this).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(color)
        setPadding(0, dp(6), 0, dp(6))
    }
    private fun button(caption: String, click: () -> Unit) = Button(this).apply {
        text = caption
        isAllCaps = false
        setOnClickListener { click() }
    }

    private fun resetView(title: String, sessionId: String? = null) {
        selected?.let { drafts[it] = draft.text.toString() }
        selected = sessionId
        generation++
        busy = false
        online = false
        runId = null
        previous = ""
        lastSync = ""
        lastHistory = null
        earlier = emptyList()
        cursor = null
        content.removeAllViews()
        titleLine.text = title
        statusLine.text = ""
        back.visibility = if (sessionId == null) View.GONE else View.VISIBLE
        menu.visibility = if (token == null) View.GONE else View.VISIBLE
        composer.visibility = if (sessionId == null) View.GONE else View.VISIBLE
        draft.setText(drafts[sessionId].orEmpty())
        updateControls()
        main.removeCallbacks(poll)
    }

    private fun updateControls() {
        send.isEnabled = online && !busy
        stop.visibility = if (runId == null) View.GONE else View.VISIBLE
        stop.isEnabled = online && !busy
    }

    private fun deviceMenu() {
        AlertDialog.Builder(this).setTitle("Paired desktop")
            .setItems(arrayOf("Refresh", "Add desktop address", "Forget desktop")) { _, i ->
                if (i == 0) refresh() else if (i == 1) addAddress() else AlertDialog.Builder(this)
                    .setMessage("Remove this pairing from this phone?")
                    .setPositiveButton("Forget") { _, _ ->
                        store.clear()
                        client = null
                        token = null
                        drafts.clear()
                        showPair()
                    }.setNegativeButton("Cancel", null).show()
            }.show()
    }

    private fun showPair() {
        pending = null
        pendingIdentity = null
        resetView("Pair a desktop")
        content.addView(label("Open Paired devices in Segra Desktop and create a pairing code.", 16))
        content.addView(button("Scan QR code") {
            IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                .setPrompt("Scan the code in Segra Desktop").setBeepEnabled(false).initiateScan()
        })
        content.addView(button("Paste pairing code") {
            val field = EditText(this).apply { hint = "Pairing code"; isSingleLine = true; isSaveEnabled = false }
            AlertDialog.Builder(this).setTitle("Pair with Segra Desktop").setView(field)
                .setPositiveButton("Pair") { _, _ -> beginPair(field.text.toString()) }
                .setNegativeButton("Cancel", null).show()
        })
    }

    @Deprecated("ZXing scanner result for platform Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val scan = IntentIntegrator.parseActivityResult(requestCode, resultCode, data)
        scan?.contents?.let { beginPair(it) }
    }

    private fun beginPair(raw: String) {
        if (busy || token != null) return
        val (identity, invitation) = runCatching {
            require(raw.length <= 16000)
            val json = JSONObject(raw.trim())
            DesktopIdentity.parse(json) to json.getString("invitation").also { require(it.isNotBlank()) }
        }.getOrElse { statusLine.text = "Scan or paste a valid Segra pairing code."; return }
        val remote = DesktopConnection(identity)
        client = remote
        pendingIdentity = identity
        statusLine.text = "Contacting desktop…"
        launch({ remote.post("pair", JSONObject().put("invitation", invitation).put("name", Build.MODEL)) }) { result ->
            pending = result
            content.removeAllViews()
            content.addView(label(result.getString("code"), 34, accent))
            content.addView(label("Compare this code with Segra Desktop, then confirm the phone there.", 16))
            content.addView(button("Cancel") { showPair() })
            statusLine.text = "Waiting for desktop confirmation"
        }
    }

    private fun schedulePoll() {
        main.removeCallbacks(poll)
        if (active && (pending != null || token != null)) {
            main.postDelayed(poll, if (pending != null) 1200L else if (online) 2500L else 5000L)
        }
    }

    private fun launch(work: () -> JSONObject, success: (JSONObject) -> Unit) {
        if (busy) return
        busy = true
        val view = generation
        executor.execute {
            val result = runCatching(work)
            main.post {
                if (isDestroyed || generation != view) return@post
                busy = false
                result.onSuccess(success).onFailure { error ->
                    online = false
                    if (error is DesktopError && error.status == 409) {
                        Toast.makeText(this, error.message, Toast.LENGTH_LONG).show()
                        previous = ""
                        main.post { refresh() }
                    } else if (pending != null && error is DesktopError && error.status in listOf(401, 403, 404, 410)) {
                        showPair()
                        statusLine.text = "Pairing ended. Create a new code on desktop."
                    } else {
                        val message = when {
                            error is DesktopError && error.status == 401 -> "Phone access expired or was revoked. Pair again in Device."
                            error is DesktopError || error is LocalNetworkDenied -> error.message
                            lastSync.isNotEmpty() -> "Offline · last synced $lastSync"
                            else -> error.message
                        } ?: "Could not reach desktop."
                        statusLine.text = message
                    }
                }
                updateControls()
                schedulePoll()
            }
        }
    }

    private fun refresh() {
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
                            statusLine.text = "Could not save this pairing. Create a new desktop code."
                            return@launch
                        }
                        pending = null
                        pendingIdentity = null
                        token = pair.token
                        watchIdentity(remote, pair.token)
                        showSessions()
                    }
                    "pending" -> statusLine.text = "Waiting for desktop confirmation"
                    else -> { showPair(); statusLine.text = "Pairing ended. Create a new code on desktop." }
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
            lastSync = DateFormat.getTimeInstance(DateFormat.SHORT).format(Date())
            statusLine.text = "${remote.route} · Synced $lastSync"
            val signature = result.toString()
            if (previous != signature) {
                previous = signature
                if (id == null) renderSessions(result.getJSONArray("sessions")) else {
                    lastHistory = result
                    if (earlier.isEmpty()) cursor = result.opt("nextBefore").takeIf { it != JSONObject.NULL }
                    renderHistory(result)
                }
            }
        }
    }

    private fun showSessions() { resetView("Sessions"); refresh() }

    private fun renderSessions(items: JSONArray) {
        content.removeAllViews()
        val sessions = (0 until items.length()).map(items::getJSONObject)
        if (sessions.isEmpty()) content.addView(label("No local sessions yet.", 16, muted))
        sessions.groupBy { readableStatus(it.optString("status")) == "Waiting for you" }
            .toSortedMap(compareByDescending { it }).forEach { (waiting, group) ->
                if (waiting) content.addView(label("Waiting for you", 18, accent))
                group.groupBy { it.optString("workspace").ifBlank { "Workspace" } }.forEach { (workspace, rows) ->
                    content.addView(label(workspace, 15, muted))
                    for (row in rows) {
                        val title = row.optString("title").ifBlank { "Session" }
                        val caption = readableStatus(row.optString("status"))
                        content.addView(button("$title\n$caption") {
                            resetView(title, row.getString("id")); refresh()
                        }.apply { gravity = Gravity.START or Gravity.CENTER_VERTICAL; setTextColor(Color.WHITE) })
                    }
                }
            }
    }

    private fun readableStatus(raw: String): String = when (raw.lowercase().replace('-', '_').replace(' ', '_')) {
        "waiting", "waiting_for_you", "waiting_for_input" -> "Waiting for you"
        "approval", "approval_needed", "approval_needed_on_desktop" -> "Approval needed on desktop"
        else -> raw.replace('_', ' ').replaceFirstChar { it.uppercase() }.ifBlank { "Idle" }
    }

    private fun renderHistory(data: JSONObject) {
        val atEnd = !scroll.canScrollVertically(1)
        val oldY = scroll.scrollY
        content.removeAllViews()
        runId = if (data.isNull("runId")) null else data.optString("runId").takeIf { it.isNotBlank() }
        val status = data.optString("status")
        if (status == "approval_needed_on_desktop") content.addView(label("Approve or deny this on your desktop.", 16, accent))
        if (cursor != null) content.addView(button("Load earlier") { loadEarlier() })
        val page = data.getJSONArray("messages")
        val messages = earlier + (0 until page.length()).map(page::getJSONObject)
        for (message in messages) {
            content.addView(label(message.optString("role").replaceFirstChar { it.uppercase() }, 13, accent))
            content.addView(label(message.optString("content"), 16).apply { setTextIsSelectable(true) })
        }
        val questions = if (status == "approval_needed_on_desktop") JSONArray() else data.getJSONArray("questions")
        for (i in 0 until questions.length()) {
            val q = questions.getJSONObject(i)
            content.addView(button(q.getString("question") + "\nAnswer question") {
                if (!online || busy) return@button
                val input = EditText(this)
                val session = selected
                AlertDialog.Builder(this).setTitle(q.getString("question")).setView(input)
                    .setPositiveButton("Answer") { _, _ ->
                        val answer = input.text.toString().trim()
                        if (selected == session && answer.isNotBlank())
                            mutate("answer", JSONObject().put("requestId", q.getString("id")).put("answer", answer))
                    }.setNegativeButton("Cancel", null).show()
            })
        }
        scroll.post { if (atEnd) scroll.fullScroll(View.FOCUS_DOWN) else scroll.scrollTo(0, oldY) }
    }

    private fun loadEarlier() {
        val remote = client ?: return
        val credential = token ?: return
        val id = selected ?: return
        val before = cursor ?: return
        launch({ remote.post("history", JSONObject().put("sessionId", id).put("before", before), credential, repeatable = true) }) { r ->
            val page = r.getJSONArray("messages")
            earlier = (0 until page.length()).map(page::getJSONObject) + earlier
            cursor = r.opt("nextBefore").takeIf { it != JSONObject.NULL }
            lastHistory?.let { renderHistory(it) }
        }
    }

    private fun sendText() {
        val text = draft.text.toString()
        if (text.isBlank()) return
        mutate("send", JSONObject().put("text", text)) {
            if (draft.text.toString() == text) draft.setText("")
        }
    }

    private fun stopRun() {
        val run = runId ?: return
        AlertDialog.Builder(this).setMessage("Stop the current run?")
            .setPositiveButton("Stop run") { _, _ -> mutate("stop", JSONObject().put("runId", run)) }
            .setNegativeButton("Cancel", null).show()
    }

    private fun mutate(action: String, data: JSONObject, accepted: () -> Unit = {}) {
        val remote = client ?: return
        val id = selected ?: return
        if (busy || !online) {
            Toast.makeText(this, "Refresh the session and try again.", Toast.LENGTH_SHORT).show()
            return
        }
        data.put("sessionId", id).put("operationId", UUID.randomUUID().toString())
        statusLine.text = "Sending…"
        launch({ remote.post(action, data, token) }) { accepted(); refresh() }
        updateControls()
    }
}
