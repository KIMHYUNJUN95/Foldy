package com.harutokyo.checkin.kiosk.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.height
import androidx.compose.ui.unit.Dp
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** 숫자 칸(등록 코드 · 직원 PIN). 숫자만 받아 시스템 키보드를 띄우지 않는다. */
@Composable
fun Digits(value: String, length: Int, masked: Boolean = false, compact: Boolean = false) {
    Row(Modifier.widthIn(max = (length * 66 - 10).dp), horizontalArrangement = Arrangement.spacedBy(if (compact) 4.dp else 10.dp)) {
        repeat(length) { index ->
            val char = value.getOrNull(index)
            Box(
                Modifier.weight(1f).sizeIn(minHeight = if (compact) 48.dp else 72.dp).background(if (char != null) G.Surface else G.Bg, Radius),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    when {
                        char == null -> "·"
                        masked -> "●"
                        else -> char.toString()
                    },
                    color = if (char == null) G.LineStrong else G.Text,
                    fontSize = if (masked) 20.sp else if (compact) 24.sp else 34.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }
    }
}

/** 3×4 숫자판. ⌫ 은 한 글자 지우기. */
@Composable
fun Keypad(keyHeight: Dp = 84.dp, onDigit: (Char) -> Unit, onDelete: () -> Unit) {
    val rows = listOf("123", "456", "789", " 0<")
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        for (row in rows) {
            Row(Modifier.widthIn(max = 384.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                for (key in row) {
                    if (key == ' ') {
                        Box(Modifier.weight(1f).height(keyHeight))
                        continue
                    }
                    Box(
                        Modifier.weight(1f).height(keyHeight).background(G.Surface, Radius)
                            .clickable(role = Role.Button) { if (key == '<') onDelete() else onDigit(key) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(if (key == '<') "⌫" else key.toString(), color = G.Text, fontSize = 30.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
        }
    }
}
