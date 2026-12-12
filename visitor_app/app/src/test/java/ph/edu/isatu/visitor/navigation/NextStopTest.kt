package ph.edu.isatu.visitor.navigation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import ph.edu.isatu.visitor.data.CampusStopDto

class NextStopTest {
    private fun stop(id: Long, status: String = "checked_in", building: String = "", arrived: Boolean = false) =
        CampusStopDto(appointmentId = id, label = "Office $id", status = status, building = building, arrivedAt = if (arrived) "2026-12-12 10:05:00" else null)

    @Test
    fun guidesToTheFirstStopStillToVisit() {
        val stops = listOf(stop(1, "completed"), stop(2), stop(3))
        assertEquals(2L, currentStop(stops, emptySet(), null)?.appointmentId)
    }

    @Test
    fun skipsAStopTheVisitorSaidWasOver() {
        val stops = listOf(stop(1, arrived = true), stop(2), stop(3))
        assertEquals(2L, currentStop(stops, setOf(1L), stops[0])?.appointmentId)
        assertEquals("every stop over or done", null, currentStop(listOf(stop(1, "completed"), stop(2)), setOf(2L), null))
    }

    @Test
    fun aSingleAppointmentUsesTheServersChoice() {
        val only = stop(7)
        assertEquals(7L, currentStop(emptyList(), emptySet(), only)?.appointmentId)
    }

    @Test
    fun theStopJustFinishedIsTheLastDoneOrOverBeforeTheNextOne() {
        val stops = listOf(stop(1, "completed"), stop(2, arrived = true), stop(3))
        assertEquals(1L, stopBefore(stops, stops[1], emptySet())?.appointmentId)
        assertEquals(2L, stopBefore(stops, stops[2], setOf(2L))?.appointmentId)
        assertNull("the first stop has none", stopBefore(stops, stops[0], emptySet()))
    }

    @Test
    fun theNextStopScreenComesOnceUntilTheVisitorWalksOn() {
        val finished = stop(1, "completed", arrived = true)
        val next = stop(2)
        assertTrue(showsNextStop(next, finished, seenFor = 0L))
        assertFalse("already moved on", showsNextStop(next, finished, seenFor = 1L))
        assertFalse("already at the next office", showsNextStop(next.copy(arrivedAt = "2026-12-12 10:40:00"), finished, seenFor = 0L))
        assertFalse("nothing finished yet", showsNextStop(next, null, seenFor = 0L))
        assertFalse("no next stop", showsNextStop(null, finished, seenFor = 0L))
    }

    @Test
    fun asksIfTheMeetingIsOverOnlyAfterItsTimeWithAnotherOfficeNext() {
        val here = stop(1, arrived = true)
        val stops = listOf(here, stop(2))
        val end = 1_000_000L
        assertTrue(asksIfMeetingOver(stops, here, emptySet(), nowMillis = end, endMillis = end, askAgainAt = 0L))
        assertFalse("before the booked end", asksIfMeetingOver(stops, here, emptySet(), nowMillis = end - 1, endMillis = end, askAgainAt = 0L))
        assertFalse("Not yet, a moment ago", asksIfMeetingOver(stops, here, emptySet(), nowMillis = end + 5, endMillis = end, askAgainAt = end + 60_000))
        assertFalse("not there yet", asksIfMeetingOver(stops, stop(1), emptySet(), nowMillis = end, endMillis = end, askAgainAt = 0L))
        assertFalse("the last office", asksIfMeetingOver(listOf(stop(9, "completed"), here), here, emptySet(), nowMillis = end, endMillis = end, askAgainAt = 0L))
        assertFalse("already said over", asksIfMeetingOver(stops, here, setOf(1L), nowMillis = end, endMillis = end, askAgainAt = 0L))
        assertFalse("no booked end", asksIfMeetingOver(stops, here, emptySet(), nowMillis = end, endMillis = null, askAgainAt = 0L))
    }

    @Test
    fun staysAtAStopWhoseTimeRanOutUntilTheVisitorSaysItIsOver() {
        // The server ended stop 1 at its booked time while the visitor was there.
        val ranOut = stop(1, arrived = true).copy(status = "completed", completedBy = "schedule")
        val stops = listOf(ranOut, stop(2))
        assertTrue(waitsForVisitor(stops, ranOut, emptySet()))
        assertEquals("the app stays there", 1L, currentStop(stops, emptySet(), stops[1])?.appointmentId)
        assertTrue("and asks at once", asksIfMeetingOver(stops, ranOut, emptySet(), nowMillis = 5L, endMillis = null, askAgainAt = 0L))
        assertFalse("Not yet, a moment ago", asksIfMeetingOver(stops, ranOut, emptySet(), nowMillis = 5L, endMillis = null, askAgainAt = 60_000L))
        // Yes: on to the next office, and the Next stop screen comes for stop 1.
        assertEquals(2L, currentStop(stops, setOf(1L), stops[1])?.appointmentId)
        assertEquals(1L, stopBefore(stops, stops[1], setOf(1L))?.appointmentId)

        val pressed = ranOut.copy(completedBy = "staff")
        assertFalse("the office pressed Meeting done", waitsForVisitor(listOf(pressed, stop(2)), pressed, emptySet()))
        val neverThere = ranOut.copy(arrivedAt = null)
        assertFalse("the visitor never reached it", waitsForVisitor(listOf(neverThere, stop(2)), neverThere, emptySet()))
        assertFalse("already at the next office", waitsForVisitor(listOf(ranOut, stop(2, arrived = true)), ranOut, emptySet()))
        assertFalse("the last office", waitsForVisitor(listOf(stop(9, "completed"), ranOut), ranOut, emptySet()))
    }

    @Test
    fun theVisitorCanSayAMeetingIsOverBeforeItsTime() {
        val here = stop(1, arrived = true)
        val stops = listOf(here, stop(2))
        assertTrue(canSayMeetingOver(stops, here, emptySet()))
        assertFalse("not there yet", canSayMeetingOver(stops, stop(1), emptySet()))
        assertFalse("the last office", canSayMeetingOver(listOf(stop(9, "completed"), here), here, emptySet()))
        assertFalse("already said over", canSayMeetingOver(stops, here, setOf(1L)))
        val ranOut = here.copy(status = "completed", completedBy = "schedule")
        assertFalse("the server ended it: the question comes by itself", canSayMeetingOver(listOf(ranOut, stop(2)), ranOut, emptySet()))
    }

    @Test
    fun theNextOfficeAfterAStopSkipsOnesSaidOver() {
        val stops = listOf(stop(1), stop(2), stop(3, "cancelled"), stop(4))
        assertEquals(2L, stopAfter(stops, stops[0])?.appointmentId)
        assertEquals(4L, stopAfter(stops, stops[0], setOf(2L))?.appointmentId)
        assertNull(stopAfter(stops, stops[3]))
    }

    @Test
    fun sameBuildingByTheNamesWritten() {
        assertTrue(sameBuilding("CCI Building", "cci building "))
        assertFalse(sameBuilding("CCI Building", "Administration Building"))
        assertFalse("a building not written is never the same", sameBuilding("", ""))
        assertFalse("leaving: same building", mustLeaveBuilding("CCI Building", " CCI building"))
    }

    /**
     * The Admin's Try a trip (phone_tracker/campus_trip.js) is this planner rewritten in JavaScript.
     * These are the lengths it gives for the same routes (node, 2026-12-12): if one side changes,
     * change the other.
     */
    @Test
    fun plansTheSameTripsAsTheAdminsTryATrip() {
        val gate = GeoPoint(10.68503, 122.51255)
        val it = GeoPoint(10.6860772, 122.5125749)
        val cs = GeoPoint(10.68590, 122.51290)
        val deans = GeoPoint(10.68548, 122.51200)
        val routes = listOf(
            Walkway(1, "IT", "New Site → IT", listOf(gate, GeoPoint(10.68535, 122.51256), GeoPoint(10.68570, 122.51257), it)),
            Walkway(2, "CS", "New Site → CS", listOf(GeoPoint(10.68504, 122.51257), GeoPoint(10.68535, 122.51258), GeoPoint(10.68560, 122.51280), cs)),
            Walkway(3, "DEANS", "Old Site → Deans", listOf(GeoPoint(10.68530, 122.51235), GeoPoint(10.68545, 122.51205), deans)),
        )
        val planner = WalkwayPlanner(routes)
        assertEquals(154.918, planner.plan(it, cs, targetOffice = "CS")!!.lengthMeters, 0.01)
        assertEquals(154.918, planner.plan(cs, it, targetOffice = "IT")!!.lengthMeters, 0.01)
        assertEquals(116.479, planner.plan(gate, it, targetOffice = "IT")!!.lengthMeters, 0.01)
        assertNull("Dean's route starts 23 m away: not joined", planner.plan(it, deans, targetOffice = "DEANS"))
        val fixed = WalkwayPlanner(
            routes + Walkway(
                4,
                "DEANS",
                "New Site → Deans",
                listOf(gate, GeoPoint(10.68510, 122.51230), GeoPoint(10.68530, 122.51235), GeoPoint(10.68545, 122.51205), deans),
            ),
        )
        val joined = fixed.plan(it, deans, targetOffice = "DEANS")
        assertNotNull("recorded again from the gate: joined", joined)
        assertEquals(210.964, joined!!.lengthMeters, 0.01)
    }
}
