package com.harutokyo.checkin.kiosk

import com.harutokyo.checkin.kiosk.ui.StaffStep
import com.harutokyo.checkin.kiosk.ui.staffExitStep
import org.junit.Assert.assertEquals
import org.junit.Test

class StaffExitTest {
    @Test fun managedDeviceRequiresConfirmedLock() {
        assertEquals(StaffStep.Pin, staffExitStep(owner = true, locked = false))
        assertEquals(StaffStep.Closed, staffExitStep(owner = true, locked = true))
        assertEquals(StaffStep.Closed, staffExitStep(owner = false, locked = false))
    }
}
