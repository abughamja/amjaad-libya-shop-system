package com.amjaad.pos.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.amjaad.pos.R

/** Cairo, the same letters as the program on the PC (its licence is in assets/Cairo-OFL.txt). */
private val Cairo = FontFamily(
    Font(R.font.cairo_medium, FontWeight.Medium),
    Font(R.font.cairo_bold, FontWeight.Bold),
    Font(R.font.cairo_extrabold, FontWeight.ExtraBold),
)

private fun text(size: Int, line: Int, weight: FontWeight = FontWeight.Medium) =
    TextStyle(fontFamily = Cairo, fontWeight = weight, fontSize = size.sp, lineHeight = line.sp, letterSpacing = 0.sp)

// Larger than Material's defaults so the app is comfortable for people who find small
// phone text hard to read; body text starts at 16-17sp.
val Typography = Typography(
    displayLarge = text(44, 62, FontWeight.ExtraBold),
    displayMedium = text(38, 54, FontWeight.ExtraBold),
    displaySmall = text(34, 48, FontWeight.ExtraBold),
    headlineLarge = text(32, 46, FontWeight.ExtraBold),
    headlineMedium = text(27, 40, FontWeight.ExtraBold),
    headlineSmall = text(22, 33, FontWeight.ExtraBold),
    titleLarge = text(20, 31, FontWeight.ExtraBold),
    titleMedium = text(18, 28, FontWeight.Bold),
    titleSmall = text(16, 25, FontWeight.Bold),
    bodyLarge = text(17, 28),
    bodyMedium = text(16, 26),
    bodySmall = text(14, 22),
    labelLarge = text(16, 24, FontWeight.Bold),
    labelMedium = text(14, 21, FontWeight.Bold),
    labelSmall = text(13, 19, FontWeight.Bold),
)
