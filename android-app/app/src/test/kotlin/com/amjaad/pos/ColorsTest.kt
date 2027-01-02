package com.amjaad.pos

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import com.amjaad.pos.ui.theme.*
import org.junit.Assert.assertTrue
import org.junit.Test

/** Words must be readable in sunlight: 4.5 to 1 against what they lie on, in both modes. */
class ColorsTest {
    private fun contrast(a: Color, b: Color): Float {
        val (hi, lo) = listOf(a.luminance(), b.luminance()).sortedDescending()
        return (hi + 0.05f) / (lo + 0.05f)
    }

    @Test fun everyWordIsReadable() {
        val pairs = buildList {
            add(Triple("white on the orange", Color.White, Brand))
            for ((mode, backs, inks) in listOf(
                Triple("dark", listOf(NightBg, NightCard, NightField), listOf(NightText, NightMuted) + DarkTones.run { listOf(good, bad, warn, accent) }),
                Triple("light", listOf(DayBg, DayCard, DayField), listOf(DayText, DayMuted) + LightTones.run { listOf(good, bad, warn, accent) }),
            )) for (back in backs) inks.forEachIndexed { i, ink -> add(Triple("$mode ink $i", ink, back)) }
            // A coloured word on its own pale pill (StatusPill), on a card
            for ((mode, card, tones) in listOf(Triple("dark", NightCard, DarkTones), Triple("light", DayCard, LightTones))) {
                listOf(tones.good, tones.bad, tones.warn, tones.accent).forEachIndexed { i, ink -> add(Triple("$mode pill $i", ink, ink.copy(alpha = 0.14f).compositeOver(card))) }
            }
        }
        val bad = pairs.filter { (_, ink, back) -> contrast(ink, back) < 4.5f }
        assertTrue(bad.joinToString { "${it.first} ${contrast(it.second, it.third)}" }, bad.isEmpty())
    }
}
