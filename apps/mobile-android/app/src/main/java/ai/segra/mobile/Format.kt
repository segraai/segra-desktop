package ai.segra.mobile

import java.text.NumberFormat
import java.time.Instant
import java.time.OffsetDateTime
import java.util.Locale

internal fun ageFromMillis(then: Long, now: Long): String {
    val minutes = (now - then).coerceAtLeast(0) / 60_000
    return when {
        minutes < 1 -> "now"
        minutes < 60 -> "${minutes}m"
        minutes < 60 * 24 -> "${minutes / 60}h"
        else -> "${minutes / (60 * 24)}d"
    }
}

/** Short age like the desktop sidebar ("now", "5m", "3h", "2d"); blank when the timestamp is missing or unreadable. */
internal fun relativeAge(iso: String?, nowMillis: Long): String {
    if (iso.isNullOrBlank()) return ""
    val then = runCatching { Instant.parse(iso).toEpochMilli() }
        .recoverCatching { OffsetDateTime.parse(iso).toInstant().toEpochMilli() }.getOrNull() ?: return ""
    return ageFromMillis(then, nowMillis)
}

/** Two decimals under 10, whole numbers above, with locale grouping (matches the desktop). */
internal fun formatCredits(credits: Double, locale: Locale = Locale.getDefault()): String =
    NumberFormat.getNumberInstance(locale).apply {
        val small = credits < 10
        minimumFractionDigits = if (small) 2 else 0
        maximumFractionDigits = if (small) 2 else 0
    }.format(credits)

internal enum class Kind { Waiting, Approval, Running, Failed, Idle, Other }

private fun normalize(raw: String) = raw.lowercase().replace('-', '_').replace(' ', '_')

internal fun statusKind(raw: String): Kind = when (normalize(raw)) {
    "waiting", "waiting_for_you", "waiting_for_input" -> Kind.Waiting
    "approval", "approval_needed", "approval_needed_on_desktop" -> Kind.Approval
    "running" -> Kind.Running
    "failed", "error" -> Kind.Failed
    "", "idle" -> Kind.Idle
    else -> Kind.Other
}

internal fun readableStatus(raw: String): String = when (statusKind(raw)) {
    Kind.Waiting -> "Waiting for you"
    Kind.Approval -> "Approval needed on desktop"
    else -> raw.replace('_', ' ').replaceFirstChar { it.uppercase() }.ifBlank { "Idle" }
}
