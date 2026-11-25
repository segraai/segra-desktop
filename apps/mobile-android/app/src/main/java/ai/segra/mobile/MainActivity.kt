package ai.segra.mobile

import android.os.Bundle
import android.graphics.Color
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.DisposableEffect
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

class MainActivity : ComponentActivity() {
    private lateinit var model: Model
    private val scanner = registerForActivityResult(ScanContract()) { result -> result.contents?.let { model.beginPair(it) } }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        model = Model(this)
        // Debug builds only: release builds get a stub that always returns false.
        if (BuildConfig.DEBUG && intent.getBooleanExtra("demo", false) && loadDemo(model)) Unit else model.init()
        setContent {
            val dark = isSystemInDarkTheme()
            DisposableEffect(dark) {
                val bars = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark }
                enableEdgeToEdge(bars, bars)
                onDispose {}
            }
            BackHandler(model.selected != null) { model.showSessions() }
            SegraTheme(dark) {
                SegraApp(model) {
                    scanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                        .setPrompt("Scan the code in Segra Desktop").setBeepEnabled(false).setOrientationLocked(false))
                }
            }
        }
    }

    override fun onStart() { super.onStart(); model.start() }
    override fun onStop() { model.stop(); super.onStop() }
    override fun onDestroy() { model.destroy(); super.onDestroy() }
}
