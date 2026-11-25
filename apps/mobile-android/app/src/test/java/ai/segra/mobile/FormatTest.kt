package ai.segra.mobile

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

class FormatTest {
    private val now = Instant0.parse("2026-01-10T12:00:00Z")

    @Test fun ages() {
        assertEquals("now", relativeAge("2026-01-10T11:59:30Z", now))
        assertEquals("now", relativeAge("2026-01-10T12:05:00Z", now))
        assertEquals("5m", relativeAge("2026-01-10T11:55:00Z", now))
        assertEquals("3h", relativeAge("2026-01-10T08:59:59.250Z", now))
        assertEquals("2d", relativeAge("2026-01-08T12:00:00+00:00", now))
        assertEquals("", relativeAge(null, now))
        assertEquals("", relativeAge("nonsense", now))
    }

    @Test fun credits() {
        assertEquals("1,240", formatCredits(1240.0, Locale.US))
        assertEquals("4.50", formatCredits(4.5, Locale.US))
    }

    @Test fun statuses() {
        assertEquals(Kind.Waiting, statusKind("waiting_for_you"))
        assertEquals("Approval needed on desktop", readableStatus("approval-needed-on-desktop"))
        assertEquals("Idle", readableStatus(""))
    }
}

private object Instant0 { fun parse(s: String) = java.time.Instant.parse(s).toEpochMilli() }
