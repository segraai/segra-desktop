@file:OptIn(ExperimentalMaterial3Api::class)

package ai.segra.mobile

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.ui.res.painterResource
import com.mikepenz.markdown.compose.components.markdownComponents
import com.mikepenz.markdown.compose.elements.MarkdownTable
import com.mikepenz.markdown.m3.Markdown
import com.mikepenz.markdown.m3.markdownTypography
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ElevatedCard
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.DateFormat
import java.util.Date

@Composable
internal fun SegraApp(model: Model, scan: () -> Unit) {
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(model) { for (message in model.toasts) snackbar.showSnackbar(message) }
    Scaffold(
        contentWindowInsets = WindowInsets(0),
        containerColor = MaterialTheme.colorScheme.background,
        snackbarHost = { SnackbarHost(snackbar, Modifier.imePadding()) },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when {
                model.token == null -> PairScreen(model, scan)
                model.selected == null -> SessionsScreen(model)
                else -> ChatScreen(model)
            }
        }
    }
}

@Composable
private fun SegraLogo(modifier: Modifier) =
    Image(painterResource(R.drawable.segra_logo), null, modifier)

@Composable
private fun ErrorCard(text: String, modifier: Modifier = Modifier) {
    Card(
        modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(MaterialTheme.colorScheme.errorContainer, MaterialTheme.colorScheme.onErrorContainer),
    ) { Text(text, Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium) }
}

@Composable
private fun Busy(model: Model) {
    Box(Modifier.fillMaxWidth().heightIn(min = 4.dp)) { if (model.busy) LinearProgressIndicator(Modifier.fillMaxWidth()) }
}

// ---------- Pairing ----------

@Composable
private fun PairScreen(model: Model, scan: () -> Unit) {
    var paste by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        SegraLogo(Modifier.size(96.dp))
        Spacer(Modifier.size(16.dp))
        Text("Segra", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold)
        Text("Your desktop agent, in your pocket", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Card(
            Modifier.padding(24.dp).widthIn(max = 420.dp).fillMaxWidth(),
            shape = MaterialTheme.shapes.large,
            colors = CardDefaults.cardColors(MaterialTheme.colorScheme.surfaceContainer),
        ) {
            Column(Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text("Pair with your desktop", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Medium)
                val code = model.pairCode
                if (code == null) {
                    Text(
                        "1. Open Settings → Paired devices on your desktop\n2. Click Pair a phone\n3. Scan the code",
                        style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    model.notice?.let { ErrorCard(it) }
                    if (model.busy) {
                        LinearProgressIndicator(Modifier.fillMaxWidth())
                        Text("Contacting desktop…", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Button(scan, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled = !model.busy) { Text("Scan QR code") }
                    TextButton({ paste = true }, Modifier.align(Alignment.CenterHorizontally), enabled = !model.busy) { Text("Paste code") }
                } else {
                    Text(
                        code, Modifier.fillMaxWidth(), style = MaterialTheme.typography.displaySmall, fontFamily = FontFamily.Monospace,
                        letterSpacing = androidx.compose.ui.unit.TextUnit(6f, androidx.compose.ui.unit.TextUnitType.Sp),
                        textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.secondary,
                    )
                    Text(
                        "Check this matches your desktop, then click Confirm there.",
                        style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center,
                    )
                    CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally))
                    model.notice?.let { ErrorCard(it) }
                    TextButton(model::showPair, Modifier.align(Alignment.CenterHorizontally)) { Text("Cancel") }
                }
            }
        }
    }
    if (paste) {
        var text by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { paste = false },
            title = { Text("Pair with Segra Desktop") },
            text = { OutlinedTextField(text, { text = it }, singleLine = true, label = { Text("Pairing code") }) },
            confirmButton = { TextButton({ paste = false; model.beginPair(text) }) { Text("Pair") } },
            dismissButton = { TextButton({ paste = false }) { Text("Cancel") } },
        )
    }
}

// ---------- Sessions ----------

private fun connectionText(model: Model, now: Long): String = when {
    model.online && model.lastSyncMillis != 0L -> "${model.route} · synced ${ageFromMillis(model.lastSyncMillis, now)}"
    model.lastSyncMillis != 0L ->
        "Offline · last synced ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(model.lastSyncMillis))}"
    model.busy -> "Connecting…"
    else -> "Offline"
}

@Composable
private fun SessionsScreen(model: Model) {
    var menu by remember { mutableStateOf(false) }
    var forget by remember { mutableStateOf(false) }
    var address by remember { mutableStateOf(false) }
    val now = System.currentTimeMillis()
    Column(Modifier.fillMaxSize()) {
        TopAppBar(
            navigationIcon = { SegraLogo(Modifier.padding(start = 16.dp, end = 4.dp).size(28.dp)) },
            title = {
                Column {
                    Text(model.desktopName.ifBlank { "Segra Desktop" }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(6.dp).clip(CircleShape).background(if (model.online) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.outline))
                        Spacer(Modifier.size(6.dp))
                        Text(connectionText(model, now), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                    }
                }
            },
            actions = {
                model.account?.let { CreditsPill(it) }
                Box {
                    IconButton({ menu = true }) { Icon(Icons.Filled.MoreVert, "More options") }
                    DropdownMenu(menu, { menu = false }) {
                        DropdownMenuItem({ Text("Refresh") }, { menu = false; model.refresh() })
                        DropdownMenuItem({ Text("Add desktop address") }, { menu = false; address = true })
                        DropdownMenuItem({ Text("Forget desktop") }, { menu = false; forget = true })
                    }
                }
            },
        )
        Busy(model)
        PullToRefreshBox(isRefreshing = false, onRefresh = model::refresh, modifier = Modifier.weight(1f)) {
            SessionList(model, now)
        }
    }
    if (forget) AlertDialog(
        onDismissRequest = { forget = false },
        text = { Text("Remove this pairing from this phone?") },
        confirmButton = { TextButton({ forget = false; model.forget() }) { Text("Forget") } },
        dismissButton = { TextButton({ forget = false }) { Text("Cancel") } },
    )
    if (address) {
        var text by remember { mutableStateOf("") }
        var error by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { address = false },
            title = { Text("Add desktop address") },
            text = {
                OutlinedTextField(
                    text, { text = it; error = null }, singleLine = true, isError = error != null,
                    label = { Text("100.x.y.z or name.ts.net[:3137]") }, supportingText = error?.let { { Text(it) } },
                )
            },
            confirmButton = {
                TextButton({ error = model.addAddress(text); if (error == null) address = false }) { Text("Add") }
            },
            dismissButton = { TextButton({ address = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun CreditsPill(account: Account) {
    val colors = MaterialTheme.colorScheme
    val (text, fg, bg) = when (account.status) {
        "empty" -> Triple("Balance used up", colors.onErrorContainer, colors.errorContainer)
        "setting_up" -> Triple("Setting up…", colors.onSurfaceVariant, colors.surfaceContainerHigh)
        else -> Triple("${formatCredits(account.credits)} credits", colors.onSurfaceVariant, colors.surfaceContainerHigh)
    }
    Text(
        text, Modifier.padding(end = 4.dp).clip(CircleShape).background(bg).padding(horizontal = 10.dp, vertical = 4.dp),
        style = MaterialTheme.typography.labelMedium, color = fg, maxLines = 1,
    )
}

private sealed interface Entry {
    data class Header(val label: String, val count: Int, val collapsible: Boolean) : Entry
    data class Row(val session: SessionRow) : Entry
}

@Composable
private fun SessionList(model: Model, now: Long) {
    val sessions = model.sessions
    val list = rememberLazyListState()
    LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding())) {
        model.notice?.let { item(key = "notice") { ErrorCard(it, Modifier.padding(bottom = 12.dp)) } }
        if (sessions != null && sessions.isEmpty()) item(key = "empty") {
            Column(Modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                SegraLogo(Modifier.size(64.dp))
                Spacer(Modifier.size(16.dp))
                Text("No local sessions yet", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.size(8.dp))
                Text(
                    "Start a chat in Segra Desktop and it will show up here.",
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center,
                )
            }
        }
        val waiting = sessions.orEmpty().filter { statusKind(it.status) == Kind.Waiting }
        if (waiting.isNotEmpty()) {
            item(key = "h:waiting") { GroupHeader("Waiting for you", waiting.size, null, accent = true) {} }
            sessionRows(waiting, model, now)
        }
        sessions.orEmpty().filter { statusKind(it.status) != Kind.Waiting }
            .groupBy { it.workspace.ifBlank { "Other" } }.forEach { (label, rows) ->
                val open = label !in model.collapsed
                item(key = "h:$label") { GroupHeader(label, rows.size, open) { model.toggleGroup(label) } }
                if (open) sessionRows(rows, model, now)
            }
    }
}

private fun LazyListScope.sessionRows(rows: List<SessionRow>, model: Model, now: Long) {
    items(rows, key = { "s:${it.id}" }) { SessionItem(it, now) { model.open(it) } }
}

@Composable
private fun GroupHeader(label: String, count: Int, open: Boolean?, accent: Boolean = false, toggle: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(MaterialTheme.shapes.medium)
            .then(if (open != null) Modifier.clickable(onClick = toggle) else Modifier).padding(top = 8.dp, start = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
        Text(
            label, Modifier.weight(1f, fill = false), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium,
            color = if (accent) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.onSurface, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        Text("  $count", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (open != null) {
            val rotation by androidx.compose.animation.core.animateFloatAsState(if (open) 0f else -90f, label = "chevron")
            Icon(Icons.Filled.ArrowDropDown, if (open) "Collapse" else "Expand", Modifier.rotate(rotation), MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun SessionItem(row: SessionRow, now: Long, click: () -> Unit) {
    val kind = statusKind(row.status)
    Surface(
        click, Modifier.fillMaxWidth().padding(vertical = 2.dp), shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainer,
    ) {
        Column(Modifier.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.Center) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(row.title, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(relativeAge(row.activity, now), Modifier.padding(start = 12.dp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (kind != Kind.Idle) {
                val color = when (kind) {
                    Kind.Waiting, Kind.Running -> MaterialTheme.colorScheme.secondary
                    Kind.Approval -> MaterialTheme.colorScheme.tertiary
                    Kind.Failed -> MaterialTheme.colorScheme.error
                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                }
                Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier.size(8.dp).clip(CircleShape).then(
                            if (kind == Kind.Running) Modifier.background(color.copy(alpha = 0.35f)) else Modifier.background(color)),
                    )
                    Spacer(Modifier.size(8.dp))
                    Text(readableStatus(row.status), style = MaterialTheme.typography.labelMedium, color = color)
                }
            }
        }
    }
}

// ---------- Chat ----------

@Composable
private fun ChatScreen(model: Model) {
    var confirmStop by remember { mutableStateOf(false) }
    val id = model.selected.orEmpty()
    val ready = model.online && !model.busy
    Column(Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text(model.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            navigationIcon = { IconButton(model::showSessions) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back to sessions") } },
            actions = {
                if (model.runId != null) TextButton({ confirmStop = true }, Modifier.heightIn(min = 48.dp), enabled = ready, colors = androidx.compose.material3.ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error)) { Text("Stop", fontWeight = FontWeight.Medium) }
            },
        )
        Busy(model)
        Messages(model, Modifier.weight(1f), ready)
        Row(
            Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background).imePadding().navigationBarsPadding().padding(12.dp),
            verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                model.drafts[id].orEmpty(), { model.drafts[id] = it }, Modifier.weight(1f),
                placeholder = { Text("Message desktop") }, maxLines = 4, shape = RoundedCornerShape(24.dp),
            )
            IconButton(
                model::sendText, Modifier.padding(bottom = 4.dp).size(48.dp),
                enabled = ready && model.drafts[id].orEmpty().isNotBlank(),
            ) { Icon(Icons.AutoMirrored.Filled.Send, "Send message") }
        }
    }
    if (confirmStop) AlertDialog(
        onDismissRequest = { confirmStop = false },
        text = { Text("Stop the current run?") },
        confirmButton = { TextButton({ confirmStop = false; model.stopRun() }) { Text("Stop run") } },
        dismissButton = { TextButton({ confirmStop = false }) { Text("Cancel") } },
    )
}

@Composable
private fun Messages(model: Model, modifier: Modifier, ready: Boolean) {
    val list = rememberLazyListState()
    var stick by remember { mutableStateOf(true) }
    // Only user/animated scrolling updates the flag, so new content does not clear it.
    LaunchedEffect(list) {
        snapshotFlow { !list.canScrollForward }.collect { if (list.isScrollInProgress) stick = it }
    }
    LaunchedEffect(model.messages, model.questions, model.status) {
        if (stick && list.layoutInfo.totalItemsCount > 0) list.scrollToItem(Int.MAX_VALUE)
    }
    LazyColumn(modifier.fillMaxWidth(), list, contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        model.notice?.let { item(key = "notice") { ErrorCard(it) } }
        if (statusKind(model.status) == Kind.Approval) item(key = "approval") {
            Card(
                Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(MaterialTheme.colorScheme.tertiaryContainer, MaterialTheme.colorScheme.onTertiaryContainer),
            ) { Text("Approve or deny this on your desktop.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium) }
        }
        if (model.hasEarlier) item(key = "earlier") {
            TextButton(model::loadEarlier, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !model.busy) { Text("Load earlier") }
        }
        items(model.messages, key = { it.key }) { Bubble(it) }
        items(model.questions, key = { "q:${it.id}" }) { QuestionCard(it, ready, model) }
    }
}

@Composable
private fun Bubble(message: Msg) {
    val colors = MaterialTheme.colorScheme
    val head = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.SemiBold)
    when (message.role.lowercase()) {
        "user", "assistant" -> {
            val user = message.role.lowercase() == "user"
            Box(Modifier.fillMaxWidth(), contentAlignment = if (user) Alignment.CenterEnd else Alignment.CenterStart) {
                Surface(
                    Modifier.widthIn(max = if (user) 320.dp else 560.dp), shape = RoundedCornerShape(16.dp),
                    color = if (user) colors.primary else colors.surfaceVariant,
                    contentColor = if (user) colors.onPrimary else colors.onSurface,
                ) {
                    SelectionContainer {
                        // User text is shown as typed; assistant replies are Markdown.
                        if (user) Text(message.content, Modifier.padding(horizontal = 14.dp, vertical = 10.dp), style = MaterialTheme.typography.bodyLarge)
                        else Markdown(
                            message.content, modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                            typography = markdownTypography(
                                text = MaterialTheme.typography.bodyMedium, paragraph = MaterialTheme.typography.bodyMedium,
                                // Headings stay near body size: a phone bubble is narrow.
                                h1 = head.copy(fontSize = 18.sp), h2 = head.copy(fontSize = 16.sp),
                                h3 = head, h4 = head, h5 = head, h6 = head,
                            ),
                            // Smaller table text so more columns fit on a phone.
                            components = markdownComponents(table = { MarkdownTable(it.content, it.node, MaterialTheme.typography.bodySmall) }),
                        )
                    }
                }
            }
        }
        else -> SelectionContainer {
            Text(
                "${message.role.replaceFirstChar { it.uppercase() }} · ${message.content}", Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                style = MaterialTheme.typography.labelMedium, color = colors.onSurfaceVariant, textAlign = TextAlign.Center, maxLines = 4, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun QuestionCard(question: Question, ready: Boolean, model: Model) {
    var answer by remember(question.id) { mutableStateOf("") }
    ElevatedCard(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(question.text, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            OutlinedTextField(answer, { answer = it }, Modifier.fillMaxWidth(), label = { Text("Your answer") })
            Button({ model.answer(question, answer) }, Modifier.align(Alignment.End), enabled = ready && answer.isNotBlank()) { Text("Answer") }
        }
    }
}
