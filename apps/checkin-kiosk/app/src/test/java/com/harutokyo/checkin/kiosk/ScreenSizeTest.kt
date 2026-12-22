package com.harutokyo.checkin.kiosk

import com.harutokyo.checkin.kiosk.ui.useWideLayout
import com.harutokyo.checkin.kiosk.ui.enrollKeyHeight
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenSizeTest {
    @Test fun registrationKeepsFourRowsAndTouchTargets() {
        for (height in listOf(520f, 600f, 800f, 1280f)) {
            val key = enrollKeyHeight(height)
            assertTrue(key in 48f..84f)
            assertTrue(4 * key + 320f <= height)
        }
    }

    @Test fun tabletRotationAndNarrowWindows() {
        assertFalse(useWideLayout(800f, 1280f))
        assertTrue(useWideLayout(1280f, 800f))
        assertTrue(useWideLayout(720f, 480f))
        assertFalse(useWideLayout(640f, 480f))
        assertFalse(useWideLayout(800f, 800f))
    }
}
