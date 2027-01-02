package com.amjaad.pos.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

private val DarkColorScheme = darkColorScheme(
    primary = BrandOnDark,
    onPrimary = Color(0xFF3A1200),
    primaryContainer = Brand,
    onPrimaryContainer = Color.White,
    secondary = BrandOnDark,
    onSecondary = Color(0xFF3A1200),
    secondaryContainer = NightField,
    onSecondaryContainer = NightText,
    tertiary = BrandOnDark,
    onTertiary = Color(0xFF3A1200),
    background = NightBg,
    onBackground = NightText,
    surface = NightCard,
    onSurface = NightText,
    surfaceVariant = NightField,
    onSurfaceVariant = NightMuted,
    surfaceContainerHigh = NightCard,
    surfaceContainerHighest = NightField,
    outline = NightLine,
    outlineVariant = NightLine,
    error = Color(0xFFFF8F8F),
    onError = Color(0xFF3B0000),
)

private val LightColorScheme = lightColorScheme(
    primary = BrandOnLight,
    onPrimary = Color.White,
    primaryContainer = Brand,
    onPrimaryContainer = Color.White,
    secondary = BrandOnLight,
    onSecondary = Color.White,
    secondaryContainer = DayField,
    onSecondaryContainer = DayText,
    tertiary = BrandOnLight,
    onTertiary = Color.White,
    background = DayBg,
    onBackground = DayText,
    surface = DayCard,
    onSurface = DayText,
    surfaceVariant = DayField,
    onSurfaceVariant = DayMuted,
    surfaceContainerHigh = DayCard,
    surfaceContainerHighest = DayField,
    outline = DayLine,
    outlineVariant = DayLine,
    error = Color(0xFFB91C1C),
    onError = Color.White,
)

/**
 * Colours with a meaning. [action] fills a button that carries white text; [accent] is the same orange for
 * icons and words on the page. The others say good (paid), bad (a problem) and warn (look at this).
 */
@Immutable
data class ShopTones(
    val good: Color,
    val bad: Color,
    val warn: Color,
    val accent: Color,
    val action: Color = Brand,
)

internal val LightTones = ShopTones(good = Color(0xFF14773A), bad = Color(0xFFB91C1C), warn = Color(0xFF8F5400), accent = BrandOnLight)
internal val DarkTones = ShopTones(good = Color(0xFF4ADE80), bad = Color(0xFFFF8F8F), warn = Color(0xFFFBBF24), accent = BrandOnDark)

val LocalShopTones = staticCompositionLocalOf { LightTones }

/** Inside a card, fields and choices take the darker field colour; on the page they take the card colour. */
val LocalOnCard = staticCompositionLocalOf { false }

object Shop {
    val tones: ShopTones
        @Composable
        @ReadOnlyComposable
        get() = LocalShopTones.current

    /** Behind a field, a choice or a quiet button, so it shows on whatever it lies on. */
    val field: Color
        @Composable
        @ReadOnlyComposable
        get() = if (LocalOnCard.current) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface
}

@Composable
fun AmjaadMobileTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    CompositionLocalProvider(LocalShopTones provides if (darkTheme) DarkTones else LightTones) {
        MaterialTheme(
            colorScheme = if (darkTheme) DarkColorScheme else LightColorScheme,
            typography = Typography,
            content = content,
        )
    }
}
