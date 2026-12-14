package com.amjaad.pos.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val DarkColorScheme = darkColorScheme(
    primary = EmeraldVibrant,
    onPrimary = NightBg,
    primaryContainer = MarineNavy,
    onPrimaryContainer = NightText,
    secondary = SkyInfoBright,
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
    primary = MarineNavy,
    onPrimary = Color.White,
    primaryContainer = EmeraldPrimary,
    onPrimaryContainer = Color.White,
    secondary = EmeraldPrimary,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFEFF6FF),
    onSecondaryContainer = MarineNavy,
    tertiary = AmberUsd,
    onTertiary = Color.White,
    background = PorcelainBg,
    onBackground = SlateText,
    surface = PorcelainCard,
    onSurface = SlateText,
    surfaceVariant = Color(0xFFF1F5F9),
    onSurfaceVariant = SlateMuted,
    outline = PorcelainBorder,
    error = RoseAlert,
    onError = Color.White,
)

@Composable
fun AmjaadMobileTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColorScheme else LightColorScheme,
        typography = Typography,
        content = content,
    )
}
