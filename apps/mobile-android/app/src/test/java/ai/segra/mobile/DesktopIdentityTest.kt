package ai.segra.mobile

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DesktopIdentityTest {
    private val pin = java.util.Base64.getEncoder().encodeToString(ByteArray(32))
    private fun json(urls: String, pin: String = this.pin, v: Int = 1) =
        JSONObject("""{"v":$v,"urls":$urls,"pin":"$pin"}""")

    @Test fun parsesAndDedupes() {
        val id = DesktopIdentity.parse(json("""["https://100.64.0.1:3137/","https://100.64.0.1:3137"]"""))
        assertEquals(listOf("https://100.64.0.1:3137"), id.urls)
    }

    @Test fun rejectsBadInput() {
        for (u in listOf("""["http://a.b"]""", """["https://u@a.b"]""", """["https://a.b/x"]""", """["https://a.b?q=1"]""", "[]",
            "[" + (1..9).joinToString(",") { "\"https://h$it.ts.net\"" } + "]"))
            assertThrows(u, Exception::class.java) { DesktopIdentity.parse(json(u)) }
        assertThrows(Exception::class.java) { DesktopIdentity.parse(json("""["https://a.b"]""", pin = "AAAA")) }
        assertThrows(Exception::class.java) { DesktopIdentity.parse(json("""["https://a.b"]""", v = 2)) }
    }

    @Test fun mergeKeepsExistingAndCaps() {
        assertEquals(listOf("https://n", "https://a", "https://b"), mergeUrls(listOf("https://a", "https://b"), listOf("https://n", "https://a")))
        assertEquals(8, mergeUrls((1..8).map { "https://o$it" }, listOf("https://n")).size)
        assertEquals("https://n", mergeUrls((1..8).map { "https://o$it" }, listOf("https://n")).first())
    }

    @Test fun manualAddress() {
        assertEquals("https://100.101.1.2:3137", parseManualAddress("100.101.1.2"))
        assertEquals("https://box.tail1.ts.net:4000", parseManualAddress(" box.tail1.ts.net:4000 "))
        for (bad in listOf("", "a b", "a.b/path", "u@a.b", "a.b:99999")) assertThrows(bad, Exception::class.java) { parseManualAddress(bad) }
    }

    @Test fun routes() {
        assertTrue(isTailnetHost("100.100.1.1")); assertTrue(isTailnetHost("x.ts.net")); assertFalse(isTailnetHost("192.168.1.5"))
    }
}
