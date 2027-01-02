package com.amjaad.pos.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.amjaad.pos.ui.theme.Brand
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/** Dark glass on the orange card, for the boxes and round buttons that lie on it. */
val HeroGlass = Color(0xFF460E00).copy(alpha = 0.5f)

/** The orange card at the top of a page: the one number that matters there, over the wheel of the shop's logo. */
@Composable
fun HeroCard(
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(30.dp),
    wheel: Dp = 142.dp,
    content: @Composable BoxScope.() -> Unit,
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .drawBehind {
                drawRect(Brand)
                drawWheel(Offset(38.dp.toPx(), wheel.toPx() * 0.79f), wheel.toPx())
            },
    ) {
        CompositionLocalProvider(LocalContentColor provides Color.White) { content() }
    }
}

private fun DrawScope.drawWheel(at: Offset, radius: Float) {
    drawCircle(Color.Black.copy(alpha = 0.09f), radius * 1.31f, at)
    drawCircle(Color.Black.copy(alpha = 0.12f), radius, at)
    drawCircle(Brand, radius * 0.48f, at)
    drawCircle(Color.Black.copy(alpha = 0.16f), radius * 0.18f, at)
    repeat(12) { i ->
        val angle = i * PI / 6
        drawCircle(Brand, radius * 0.056f, Offset(at.x + radius * 0.74f * cos(angle).toFloat(), at.y + radius * 0.74f * sin(angle).toFloat()))
    }
}
