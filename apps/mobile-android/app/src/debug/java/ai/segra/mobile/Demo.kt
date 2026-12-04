package ai.segra.mobile

/** Debug-only sample data for screenshots: adb shell am start -n ai.segra.mobile/.MainActivity --ez demo true */
internal fun loadDemo(model: Model): Boolean {
    val ago = { minutes: Long -> java.time.Instant.ofEpochMilli(System.currentTimeMillis() - minutes * 60_000).toString() }
    model.demo = true
    model.token = "demo"
    model.desktopName = "Studio desktop"
    model.account = Account(1240.0, "ok")
    model.route = "Wi-Fi"
    model.lastSyncMillis = System.currentTimeMillis()
    model.online = true
    model.sessions = listOf(
        SessionRow("1", "Review the pairing flow", "segra-desktop", "waiting_for_you", ago(3)),
        SessionRow("2", "Refactor sidecar commands", "segra-desktop", "running", ago(0)),
        SessionRow("3", "Fix flaky workspace test", "segra-desktop", "failed", ago(190)),
        SessionRow("4", "Draft release notes", "segra-site", "idle", ago(60 * 52)),
        SessionRow("5", "Plan the week", "segra-site", "approval_needed_on_desktop", ago(12)),
        SessionRow("6", "Quick question about Kotlin", "Chat", "idle", ago(60 * 30)),
    )
    model.demoOpen = {
        it.status = "waiting_for_you"
        it.runId = "run-1"
        it.messages = listOf(
            Msg("a", "user", "Can you check that pairing still works after the TLS change?"),
            Msg("b", "assistant", "## Summary sheet\n\n| Business | Personal | Ali | Geisy |\n|---|---|---|---|\n| Total Income | 153,504.47 | 74,958.38 (net) | 54,000 (T4 gross) |\n| Business Expenses | 16,585.30 | blank | blank |\n| Payroll | 57,056.85 | | |\n\nYes. The **pinned certificate** is verified before any data is sent.\n\n- LAN route: checked first\n- Tailscale route: `100.64.0.3`\n\n```kotlin\nval pin = sha256(cert)\n```"),
            Msg("c", "tool", "read_file PAIRING.md"),
            Msg("d", "assistant", "One thing to confirm before I continue."),
        )
        it.questions = listOf(Question("q1", "Keep manual addresses after re-pairing?"))
    }
    return true
}
