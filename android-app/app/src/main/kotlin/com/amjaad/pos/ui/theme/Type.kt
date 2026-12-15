package com.amjaad.pos.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

private val Base = Typography()

// Larger than Material's defaults so the app is comfortable for people who find small
// phone text hard to read; body text starts at 17-18sp.
val Typography =
  Typography(
    headlineLarge = Base.headlineLarge.copy(fontSize = 34.sp, lineHeight = 42.sp, fontWeight = FontWeight.ExtraBold),
    headlineMedium = Base.headlineMedium.copy(fontSize = 29.sp, lineHeight = 37.sp, fontWeight = FontWeight.ExtraBold),
    headlineSmall = Base.headlineSmall.copy(fontSize = 25.sp, lineHeight = 33.sp, fontWeight = FontWeight.ExtraBold),
    titleLarge = Base.titleLarge.copy(fontSize = 23.sp, lineHeight = 30.sp, fontWeight = FontWeight.Bold),
    titleMedium = Base.titleMedium.copy(fontSize = 19.sp, lineHeight = 26.sp, fontWeight = FontWeight.Bold),
    titleSmall = Base.titleSmall.copy(fontSize = 17.sp, lineHeight = 24.sp, fontWeight = FontWeight.Bold),
    bodyLarge = Base.bodyLarge.copy(fontSize = 18.sp, lineHeight = 27.sp, letterSpacing = 0.sp),
    bodyMedium = Base.bodyMedium.copy(fontSize = 17.sp, lineHeight = 25.sp, letterSpacing = 0.sp),
    bodySmall = Base.bodySmall.copy(fontSize = 15.sp, lineHeight = 22.sp, letterSpacing = 0.sp),
    labelLarge = Base.labelLarge.copy(fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold),
    labelMedium = Base.labelMedium.copy(fontSize = 15.sp, lineHeight = 20.sp),
    labelSmall = Base.labelSmall.copy(fontSize = 13.sp, lineHeight = 18.sp),
  )
