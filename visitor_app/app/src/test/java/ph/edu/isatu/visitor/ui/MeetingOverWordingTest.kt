package ph.edu.isatu.visitor.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** The line under "Is your meeting over?" says why it is asked (NEXT_STOP.md). */
class MeetingOverWordingTest {
    @Test
    fun saysWhyItAsks() {
        assertEquals(
            "Your booked time at CCI IT Office ended at 10:30 AM.",
            meetingOverReason("CCI IT Office", "10:30 AM", timeRanOut = true, pastEnd = true),
        )
        assertEquals(
            "The time set for your visit to CCI IT Office has ended.",
            meetingOverReason("CCI IT Office", null, timeRanOut = true, pastEnd = true),
        )
        assertEquals(
            "It was booked until 10:30 AM. CCI IT Office hasn't marked it done yet.",
            meetingOverReason("CCI IT Office", "10:30 AM", timeRanOut = false, pastEnd = true),
        )
        assertEquals(
            "It's booked until 10:30 AM. CCI IT Office hasn't marked it done yet.",
            meetingOverReason("CCI IT Office", "10:30 AM", timeRanOut = false, pastEnd = false),
        )
        assertEquals(
            "CCI IT Office hasn't marked it done yet.",
            meetingOverReason("CCI IT Office", null, timeRanOut = false, pastEnd = false),
        )
    }
}
