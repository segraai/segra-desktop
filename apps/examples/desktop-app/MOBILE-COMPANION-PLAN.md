# Segra Mobile companion build plan

## Primary goal

Pair an Android phone with Segra Desktop once, then use it to check local sessions, answer an agent, send a follow-up, or stop a run. The same paired phone should work on home Wi-Fi and, with Wi-Fi turned off, through the user's existing Tailscale network while Desktop is running.

## Phase 0 — Confirm the integration points

**How this serves the primary goal** — The phone must see the session and pending question that the user sees on desktop.

Discovery is complete for the initial design. The build machine has an Android SDK, ADB, JDK and Tailscale CLI. The neighboring Private Coach project provides a working Gradle/Kotlin APK example and an HTTPS-only client. Its manual server setup and WebView are references. Segra needs its own pairing flow and mobile screens. Use a separate Android application ID and signing key. [Private Coach setup](/home/ak/dev/private-coach/README.md:34) · [Gradle project](/home/ak/dev/private-coach/android/app/build.gradle.kts:10)

Use desktop operations internally: session discovery, bounded history, pending questions, answer, existing-session send and abort. Discovery can include cloud sessions. Filter to local desktop workspaces at this boundary. Verify one existing local session across all six operations during implementation. Tool approvals already have a trusted desktop connection owner. Preserve that ownership. [Sidecar commands](sidecar/commands.ts) · [Chat command routing](sidecar/chat-session.ts) · [Existing desktop client](webview/hooks/use-chat-session.ts)

## Phase 1 — Pair one Android device over Wi-Fi

**How this serves the primary goal** — The user can scan once, confirm the phone, and recognize the same desktop on future connections.

Add an opt-in **Settings → Paired devices** screen and a dedicated companion HTTPS listener bound to the chosen LAN address. Keep the general desktop transport on loopback. Persist the desktop TLS identity in the Segra profile with user-only access. The QR carries a protocol version, desktop identity fingerprint, connection addresses and a short-lived single-use invitation. On Android use a maintained TLS client that validates the pinned desktop identity during the first exchange. Review library support for private certificates and IP/hostname changes before selecting the client.

Create the Android shell under the proposed path `apps/mobile-android`. Scan the QR in-app, send a pairing request, and show a matching confirmation code on both devices. After desktop confirmation, issue a unique revocable credential over the authenticated connection. Wrap stored credentials with Android Keystore. Consume the invitation atomically and omit credentials from logs and backups. [Desktop server lifecycle](sidecar/server.ts) · [Android Keystore](https://developer.android.com/privacy-and-security/keystore)

**Pass when** a physical phone pairs on Wi-Fi, reconnects after both apps restart, and can read the desktop name. A second phone cannot reuse the QR. Disabling phone control closes the listener and active connections.

## Phase 2 — Reconnect over Tailscale

**How this serves the primary goal** — The user can leave home mid-session and reconnect without scanning again.

Offer the desktop's Tailscale address as a second endpoint for the same identity. Accept a manually entered tailnet IP or MagicDNS hostname when discovery is unavailable. Bind only to enabled interface addresses. Rely on the installed Tailscale clients for network routing. On Android try the last working route first, fall back to the other saved route after a bounded timeout, and retry on network changes. Display Wi-Fi, Tailscale or Offline and the last successful sync. Honor Android local-network permissions for the chosen target SDK. [Tailscale MagicDNS](https://tailscale.com/docs/features/magicdns) · [Android local-network permissions](https://developer.android.com/privacy-and-security/local-network-permission)

**Pass when** an already-paired phone switches to cellular with Tailscale active and reconnects to the same desktop, then returns to Wi-Fi. Exercise unavailable DNS, a blocked tailnet route, refused LAN permission and a reachable address presenting the wrong desktop identity.

## Phase 3 — See which sessions need attention

**How this serves the primary goal** — Opening the phone immediately shows which task needs a reply and enough conversation to answer it.

Build a narrow, versioned companion API over the listener. Return workspace display names, session IDs, status, bounded transcript pages and pending questions. Keep workspace paths, provider credentials and raw desktop command dispatch off the wire. Start with foreground polling, refreshing immediately on resume or reconnect. Display **Waiting for you** first, distinguish answerable questions from **Approval needed on desktop**, and retain the last view with an offline indicator. [Session discovery and history](sidecar/commands.ts) · [Desktop question handling](webview/hooks/use-chat-session.ts)

**Pass when** two workspaces with active sessions display independently, an agent question rises to the top, and reconnecting reconciles an answer already entered on desktop.

## Phase 4 — Answer, send and stop

**How this serves the primary goal** — A person away from their computer can unblock a run and see the result on both screens.

Expose three typed actions on authorized sessions. Answer binds the request ID to the session and rechecks that the question is outstanding. Follow-up uses the desktop send/queue behavior and the session's existing configuration. Stop targets the observed run and rejects a stale request if the session has advanced. Return a result and refresh the snapshot after each action. Use client-generated operation IDs and desktop-side deduplication for repeated submissions. After an ambiguous disconnect or desktop restart, reconcile state before offering a resend. [Chat command types](sidecar/types.ts) · [Send and queue implementation](sidecar/chat-session.ts) · [Pending question ownership](sidecar/commands.ts)

**Pass when** a simultaneous desktop and phone answer resolves once, a dropped acknowledgment never submits a second follow-up automatically, a delayed Stop cannot cancel the next run, and revoking the phone takes effect on its current and future requests.

## Phase 5 — Verify and deliver both installers

**How this serves the primary goal** — The user can install a matching pair and complete the entire workflow on their own network.

Run desktop sidecar and UI tests, Android pairing and reconnect tests, and an installed-build test. Deliver an installable Linux amd64 desktop .deb, Android APK, checksums and short pairing instructions. Start the release test with an existing desktop profile and a fresh phone install. Record which Android version and network routes were physically tested. [Desktop packaging workflow](../../../.github/workflows/segra-desktop-release.yml) · [Android build example](/home/ak/dev/private-coach/android/app/build.gradle.kts)

**Acceptance walkthrough:** Start a task on Linux, pair on home Wi-Fi, leave the desktop running in the tray, switch the phone to cellular with Tailscale, answer a question, send one follow-up, stop the active run and confirm desktop history agrees. Revoke the phone, verify both routes deny access, then pair again with a fresh invitation.

**First delivery assumptions** — Android APK and existing local desktop sessions. Screen sharing, background push notifications, cloud sessions, iOS and store publication are later decisions.
