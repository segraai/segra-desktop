package ai.segra.mobile

import androidx.compose.ui.unit.sp
import androidx.compose.material3.Typography
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.shape.RoundedCornerShape

// sRGB conversions of the desktop palette (graphite primary, cyan accent, slate neutrals).
private val light = lightColorScheme(
    primary = Color(0xFF22272C), onPrimary = Color(0xFFFCFCFC),
    primaryContainer = Color(0xFFE0E5EA), onPrimaryContainer = Color(0xFF161B20),
    secondary = Color(0xFF00779E), onSecondary = Color.White,
    secondaryContainer = Color(0xFFC9EBF8), onSecondaryContainer = Color(0xFF00394B),
    tertiary = Color(0xFF9A6500), onTertiary = Color.White,
    tertiaryContainer = Color(0xFFFFE9C2), onTertiaryContainer = Color(0xFF4A3000),
    error = Color(0xFFCC2827), onError = Color.White,
    errorContainer = Color(0xFFFFDEDC), onErrorContainer = Color(0xFF5C0206),
    background = Color(0xFFF8FAFC), onBackground = Color(0xFF13171A),
    surface = Color(0xFFF8FAFC), onSurface = Color(0xFF13171A),
    surfaceVariant = Color(0xFFE8ECEF), onSurfaceVariant = Color(0xFF4F565D),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF2F5F7),
    surfaceContainer = Color(0xFFEFF2F5), surfaceContainerHigh = Color(0xFFE8ECEF), surfaceContainerHighest = Color(0xFFDDE2E6),
    outline = Color(0xFF7A828A), outlineVariant = Color(0xFFC7CBD0),
)

private val dark = darkColorScheme(
    primary = Color(0xFFE1E5E8), onPrimary = Color(0xFF14171A),
    primaryContainer = Color(0xFF2F3338), onPrimaryContainer = Color(0xFFE8ECEF),
    secondary = Color(0xFF4CBADC), onSecondary = Color(0xFF00232E),
    secondaryContainer = Color(0xFF0B3A4A), onSecondaryContainer = Color(0xFFC9EBF8),
    tertiary = Color(0xFFE9B452), onTertiary = Color(0xFF3A2600),
    tertiaryContainer = Color(0xFF4A3300), onTertiaryContainer = Color(0xFFFFE9C2),
    error = Color(0xFFFD7273), onError = Color(0xFF4A0008),
    errorContainer = Color(0xFF581B1D), onErrorContainer = Color(0xFFFED2CF),
    background = Color(0xFF0B0E10), onBackground = Color(0xFFF0F2F4),
    surface = Color(0xFF0B0E10), onSurface = Color(0xFFF0F2F4),
    surfaceVariant = Color(0xFF282C30), onSurfaceVariant = Color(0xFFA5ACB2),
    surfaceContainerLowest = Color(0xFF07090B), surfaceContainerLow = Color(0xFF141619),
    surfaceContainer = Color(0xFF1C2023), surfaceContainerHigh = Color(0xFF23272A), surfaceContainerHighest = Color(0xFF282C30),
    outline = Color(0xFF6B737A), outlineVariant = Color(0xFF393E42),
)

@Composable
internal fun SegraTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (darkTheme) dark else light,
        shapes = Shapes(
            small = RoundedCornerShape(8.dp), medium = RoundedCornerShape(12.dp),
            large = RoundedCornerShape(16.dp), extraLarge = RoundedCornerShape(20.dp),
        ),
        // Tighter tracking than Material's defaults, closer to the desktop's type.
        typography = Typography().let { d ->
            d.copy(
                bodyLarge = d.bodyLarge.copy(letterSpacing = 0.sp), bodyMedium = d.bodyMedium.copy(letterSpacing = 0.1.sp),
                titleMedium = d.titleMedium.copy(letterSpacing = 0.sp), labelLarge = d.labelLarge.copy(letterSpacing = 0.sp),
            )
        },
        content = content,
    )
}
