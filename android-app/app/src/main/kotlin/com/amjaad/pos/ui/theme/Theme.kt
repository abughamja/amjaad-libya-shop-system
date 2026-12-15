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
    primary = Color(0xFF60A5FA),
    onPrimary = NightBg,
    primaryContainer = MarineNavy,
    onPrimaryContainer = NightText,
    secondary = Color(0xFF4ADE80),
    onSecondary = NightBg,
    secondaryContainer = NightSurfaceHigh,
    onSecondaryContainer = NightText,
    tertiary = AmberUsdBright,
    onTertiary = NightBg,
    background = NightBg,
    onBackground = NightText,
    surface = NightCard,
    onSurface = NightText,
    surfaceVariant = NightSurfaceHigh,
    onSurfaceVariant = NightMuted,
    outline = NightBorder,
    error = RoseAlertBright,
    onError = NightBg,
)

private val LightColorScheme = lightColorScheme(
    primary = ActionBlue,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDBEAFE),
    onPrimaryContainer = Color(0xFF1E3A8A),
    secondary = GoodGreen,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFEFF6FF),
    onSecondaryContainer = ActionBlue,
    tertiary = WarnAmber,
    onTertiary = Color.White,
    background = ShopBg,
    onBackground = ShopInk,
    surface = ShopCard,
    onSurface = ShopInk,
    surfaceVariant = Color(0xFFEFEDE8),
    onSurfaceVariant = ShopMuted,
    outline = ShopBorder,
    error = BadRed,
    onError = Color.White,
)

/** Meaning colours used by status words, amounts and big buttons. */
@Immutable
data class ShopTones(
    val good: Color,
    val bad: Color,
    val warn: Color,
    val action: Color,
)

private val LightTones = ShopTones(good = GoodGreen, bad = BadRed, warn = WarnAmber, action = ActionBlue)
private val DarkTones = ShopTones(
    good = Color(0xFF4ADE80),
    bad = Color(0xFFF87171),
    warn = Color(0xFFFBBF24),
    action = Color(0xFF3B82F6),
)

val LocalShopTones = staticCompositionLocalOf { LightTones }

object Shop {
    val tones: ShopTones
        @Composable
        @ReadOnlyComposable
        get() = LocalShopTones.current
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
