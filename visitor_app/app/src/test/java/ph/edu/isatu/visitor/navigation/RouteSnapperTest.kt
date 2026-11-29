package ph.edu.isatu.visitor.navigation

import kotlin.math.PI
import kotlin.math.cos
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Keeping the arrow on the route line (RouteSnapper): the rules one by one on a simple line,
 * then the three walks of the route-snapping mockup's playback, with the numbers it showed.
 */
class RouteSnapperTest {
    private val start = GeoPoint(10.7177, 122.5559)

    /** A point [north] and [east] meters from [start], on the snapper's own projection. */
    private fun at(north: Double, east: Double = 0.0) = GeoPoint(
        start.latitude + north / 111_320.0,
        start.longitude + east / (111_320.0 * cos(start.latitude * PI / 180)),
    )

    /** 100 m north, then 50 m east. */
    private val line = listOf(at(0.0), at(100.0), at(100.0, 50.0))

    private fun steady(north: Double, east: Double, second: Long, accuracy: Double = 5.0, still: Boolean = false, quality: PositionQuality = PositionQuality.USED) =
        SteadyPosition(at(north, east), accuracy, quality, still, second * 1000)

    private fun RouteSnapper.step(north: Double, east: Double, second: Long, speed: Double? = 1.25, course: Double? = 0.0, accuracy: Double = 5.0, still: Boolean = false) =
        update(steady(north, east, second, accuracy, still), speed, course, second * 1000)

    /** Walks up the line from [fromNorth], one reading a second, [sideways] meters to the right of it. */
    private fun RouteSnapper.walkNorth(fromNorth: Double, seconds: Int, firstSecond: Long, sideways: Double = 0.0, accuracy: Double = 5.0): RouteSnapper.State {
        var state: RouteSnapper.State? = null
        for (i in 0 until seconds) state = step(fromNorth + 1.25 * i, sideways, firstSecond + i, accuracy = accuracy)
        return state!!
    }

    @Test
    fun onTheLineAfterTwoReadingsWithinTheSnapDistance() {
        val snapper = RouteSnapper(line)
        assertFalse("one reading is not enough", snapper.step(0.0, 4.0, 1).onLine)
        val second = snapper.step(1.25, 4.0, 2)
        assertTrue(second.onLine)
        assertEquals("the arrow is drawn on the line", 0.0, GeoMath.distanceMeters(second.point, at(1.25)), 0.2)
        assertFalse("too far: stays off", RouteSnapper(line).apply { step(0.0, 20.0, 1) }.step(1.25, 20.0, 2).onLine)
    }

    @Test
    fun besideABuildingTheArrowStaysOnTheLineWhileWalkingAlongIt() {
        val snapper = RouteSnapper(line)
        snapper.walkNorth(0.0, 3, 1)
        // GPS drifts 22 m to the right for 20 seconds, saying it is good to 14 m: past the band
        // (15 m), but the visitor keeps walking along the line.
        val state = snapper.walkNorth(3.75, 20, 4, sideways = 22.0, accuracy = 14.0)
        assertTrue(state.onLine)
        assertTrue("walking along", state.walkingAlong)
        assertEquals("the arrow kept walking up the line", 3.75 + 1.25 * 19, state.alongMeters, 3.0)
    }

    @Test
    fun walkingAwayAcrossTheLineLeavesItSoonerThanTheBand() {
        val snapper = RouteSnapper(line)
        snapper.walkNorth(0.0, 10, 1)
        var left: Int? = null
        for (i in 1..20) {
            val state = snapper.step(11.25, 1.25 * i, 10L + i, course = 90.0)
            if (!state.onLine && left == null) left = i
        }
        assertNotNull(left)
        assertTrue("left after ${left!! * 1.25} m: before the 15 m band", left * 1.25 <= 12.5)
    }

    @Test
    fun aStrayReadingOrTwoDoesNotTakeTheArrowOffTheLine() {
        val snapper = RouteSnapper(line)
        snapper.walkNorth(0.0, 5, 1)
        // Standing still, so walking along does not widen the band.
        assertTrue(snapper.step(6.25, 30.0, 6, speed = 0.0, course = null).onLine)
        assertTrue(snapper.step(6.25, 30.0, 7, speed = 0.0, course = null).onLine)
        assertFalse("the third reading in a row outside the band", snapper.step(6.25, 30.0, 8, speed = 0.0, course = null).onLine)
    }

    @Test
    fun theBandWidensWithThePhonesOwnErrorUpToTheWeakGpsDistance() {
        val snapper = RouteSnapper(line, snapMeters = 15.0, weakGpsMeters = 25.0)
        snapper.walkNorth(0.0, 3, 1)
        assertEquals(15.0, snapper.step(3.75, 0.0, 4, accuracy = 6.0).bandMeters, 1e-9)
        assertEquals(21.0, snapper.step(5.0, 0.0, 5, accuracy = 21.0).bandMeters, 1e-9)
        assertEquals(25.0, snapper.step(6.25, 0.0, 6, accuracy = 48.0).bandMeters, 1e-9)
    }

    @Test
    fun aJumpAroundTheCornerMovesTheArrowOnlyAFewMeters() {
        val snapper = RouteSnapper(line)
        snapper.walkNorth(80.0, 6, 1)
        val before = snapper.step(87.5, 0.0, 7).alongMeters
        // A reading pushed to the inside of the corner, nearer the leg after it.
        val after = snapper.step(98.0, 12.0, 8, accuracy = 10.0).alongMeters
        assertTrue("moved ${after - before} m", after - before <= 1.25 * 1.0 + 3.0 + 0.01)
        assertTrue("still before the corner", after < 100.0)
    }

    @Test
    fun standingStillTheArrowStaysPut() {
        val snapper = RouteSnapper(line)
        val walking = snapper.walkNorth(0.0, 8, 1)
        val held = snapper.step(15.0, 6.0, 9, speed = 0.1, course = null, still = true)
        assertEquals(walking.alongMeters, held.alongMeters, 1e-9)
        assertTrue(held.onLine)
    }

    @Test
    fun walkingBackMovesTheArrowBack() {
        val snapper = RouteSnapper(line)
        val walked = snapper.walkNorth(0.0, 20, 1)
        var state = walked
        for (i in 1..5) state = snapper.step(walked.alongMeters - 1.25 * i, 0.0, 20L + i, course = 180.0)
        assertEquals(walked.alongMeters - 6.25, state.alongMeters, 1.5)
    }

    @Test
    fun gpsWobbleBackwardsWithoutASpeedMovesTheArrowBackOneMeterAtMost() {
        val snapper = RouteSnapper(line)
        val walked = snapper.walkNorth(0.0, 20, 1)
        val wobble = snapper.step(walked.alongMeters - 6.0, 0.0, 21, speed = null, course = null)
        assertEquals(walked.alongMeters - 1.0, wobble.alongMeters, 1e-6)
    }

    @Test
    fun heldReadingsNeverCountTowardLeaving() {
        val snapper = RouteSnapper(line)
        snapper.walkNorth(0.0, 5, 1)
        repeat(5) { i ->
            val state = snapper.update(steady(6.25, 40.0, 5, quality = PositionQuality.HELD_JUMP), 0.0, null, (6L + i) * 1000)
            assertTrue("held reading ${i + 1}", state.onLine)
        }
    }

    @Test
    fun backOnTheLineOnlyWhenNotWalkingAway() {
        val snapper = RouteSnapper(line)
        snapper.walkNorth(0.0, 4, 1)
        for (i in 1..20) snapper.step(5.0, 1.25 * i, 4L + i, course = 90.0)
        // Coming back across: on the line again within the snap distance.
        var state: RouteSnapper.State? = null
        var second = 25L
        var east = 25.0
        while (east > 0) {
            state = snapper.step(5.0, east, second++, course = 270.0)
            if (state.onLine) break
            east -= 1.25
        }
        assertTrue(state!!.onLine)
        assertTrue("back on at ${east} m", east <= 15.0)
    }

    @Test
    fun theAdminsDistancesAreKeptInsideTheirLimits() {
        val snapper = RouteSnapper(line, snapMeters = 2.0, weakGpsMeters = 100.0)
        assertEquals(5.0, snapper.snapMeters, 1e-9)
        assertEquals(40.0, snapper.weakGpsMeters, 1e-9)
        snapper.use(20.0, 10.0)
        assertEquals(20.0, snapper.snapMeters, 1e-9)
        assertEquals("never below the snap distance", 20.0, snapper.weakGpsMeters, 1e-9)
        snapper.use(Double.NaN, Double.NaN)
        assertEquals(15.0, snapper.snapMeters, 1e-9)
        assertEquals(25.0, snapper.weakGpsMeters, 1e-9)
    }

    @Test
    fun aLongGapNeverThrowsTheArrowPastTheLine() {
        val snapper = RouteSnapper(line)
        // Walking the last leg east, near its end...
        for (i in 0 until 4) snapper.step(100.0, 42.0 + 1.25 * i, 1L + i, course = 90.0)
        // ...then nothing for two minutes, and a reading at the end of the line.
        val late = snapper.step(100.0, 50.0, 125, speed = 2.0, course = 90.0)
        assertEquals(150.0, snapper.lengthMeters, 0.01)
        assertTrue(late.onLine)
        assertTrue("at ${late.alongMeters} m", late.alongMeters <= snapper.lengthMeters)
    }

    // ------------------------------------------------------------ the mockup's three walks

    /** What one walk showed, as the playback counted it. */
    private class Result(
        val offWhileOn: Int,
        val goBackWhileOn: Int,
        val maxJump: Double,
        /** "Turn left now." said this far before the corner (negative: after it), or null if never. */
        val turnNowBefore: Double?,
        val offPathSaid: List<SimWalks.Reading>,
        /** The first second the arrow left the line while the visitor was really off it. */
        val leftWhenOff: SimWalks.Reading?,
    )

    private fun replay(walk: SimWalks.Walk, seed: Int, snap: Double = 15.0, weak: Double = 25.0): Result {
        val readings = SimWalks.readings(walk, seed)
        val target = GuidanceTarget("office:1:HUB", "Research Hub", TargetKind.OFFICE, SimWalks.route.last(), appointmentId = 1, officeCode = "HUB")
        val planner = WalkwayPlanner(listOf(Walkway(1, "HUB", "Main Gate to Research Hub", SimWalks.route)))
        val filter = PositionFilter()
        val engine = GuidanceEngine()
        var locked: LockedRoute? = null
        var offWhileOn = 0
        var goBackWhileOn = 0
        var maxJump = 0.0
        var previous: Pair<GeoPoint, Boolean>? = null
        var turnNowBefore: Double? = null
        val offPathSaid = ArrayList<SimWalks.Reading>()
        var leftWhenOff: SimWalks.Reading? = null
        for (reading in readings) {
            val steady = filter.update(PositionReading(reading.point, reading.accuracyMeters, reading.timeMillis, reading.speed)) ?: continue
            if (locked == null) {
                locked = LockedRoute.of(planner.plan(steady.point, target.point!!, targetOffice = "HUB"), planner, snap, weak)!!
            }
            val state = locked.update(steady, reading.speed, reading.course, reading.timeMillis)
            val path = locked.path(state, steady.point)
            val fix = LocationFix(steady.point, steady.accuracyMeters, reading.timeMillis, reading.speed, reading.course)
            val update = engine.update(fix, reading.compass, target, null, DistanceUnit.METERS, ArrivalRule(3.0, 8.0), path, fix)
            val onRoute = reading.realOff <= 4.0
            val going = SimWalks.lengthMeters - reading.realAlong > GuidanceEngine.AT_BUILDING_METERS
            if (onRoute && going) {
                if (!state.onLine) offWhileOn++
                if (routeInstruction(GuidanceEngine.routeGuidance(path), DistanceUnit.METERS).startsWith("Go back")) goBackWhileOn++
            }
            val shown = state.point
            if (previous != null && previous.second && onRoute && update.snapshot.phase != GuidancePhase.AT_BUILDING) {
                maxJump = maxOf(maxJump, GeoMath.distanceMeters(previous.first, shown))
            }
            previous = shown to onRoute
            if (!state.onLine && reading.realOff > 4.0 && leftWhenOff == null) leftWhenOff = reading
            for (prompt in update.prompts) {
                if (prompt.text == "Turn left now." && turnNowBefore == null) turnNowBefore = SimWalks.cornerMeters - reading.realAlong
                if (prompt.text.startsWith("You're off the path")) offPathSaid += reading
            }
        }
        return Result(offWhileOn, goBackWhileOn, maxJump, turnNowBefore, offPathSaid, leftWhenOff)
    }

    @Test
    fun walkingPastBuildingsTheArrowStaysOnTheLineAndTheTurnComesOnTime() {
        val result = replay(SimWalks.Walk.BUILDINGS, 3)
        assertTrue("off the line while on the path: ${result.offWhileOn} s (the playback: 1 s)", result.offWhileOn <= 2)
        assertEquals("\"Go back to the path\" while on it", 0, result.goBackWhileOn)
        assertTrue("biggest jump ${result.maxJump} m (the playback: 4 m)", result.maxJump <= 6.0)
        val before = result.turnNowBefore
        assertNotNull("\"Turn left now\" was said", before)
        assertTrue("said ${before} m before the corner (the playback: 7 m)", before!! in 2.0..12.0)
        assertTrue("never \"You're off the path\"", result.offPathSaid.isEmpty())
    }

    @Test
    fun eightOtherWalksPastBuildingsMostlyKeepTheArrowOnTheLine() {
        val offs = (1..8).map { seed -> replay(SimWalks.Walk.BUILDINGS, seed).offWhileOn }
        assertTrue("off the line while on the path, by walk: $offs (the playback: 1 s in 7 walks, 10 s in one)", offs.all { it <= 12 })
        assertTrue("1 or 2 s in at least 7 of 8: $offs", offs.count { it <= 2 } >= 7)
        val turns = (1..8).map { seed -> replay(SimWalks.Walk.BUILDINGS, seed).turnNowBefore }
        assertTrue("\"Turn left now\" 2 to 12 m before the corner each time: $turns", turns.all { it != null && it in 2.0..12.0 })
    }

    @Test
    fun aRealWrongTurnIsToldAndTheArrowLeavesTheLineEarly() {
        val result = replay(SimWalks.Walk.WRONG_TURN, 3)
        val left = result.leftWhenOff
        assertNotNull("the arrow left the line", left)
        assertTrue("left when the visitor was ${left!!.realOff} m away", left.realOff <= 15.0)
        assertEquals("\"You're off the path\", once", 1, result.offPathSaid.size)
        assertTrue("said when really off", result.offPathSaid.single().realOff > 10.0)
        assertTrue("on the path: ${result.offWhileOn} s off the line", result.offWhileOn <= 2)
    }

    @Test
    fun weakGpsAllTheWayKeepsTheArrowOnTheLine() {
        val result = replay(SimWalks.Walk.WEAK, 3)
        assertTrue("off the line while on the path: ${result.offWhileOn} s", result.offWhileOn <= 2)
        assertEquals(0, result.goBackWhileOn)
    }

    @Test
    fun aFiveMeterBandWouldLeaveTheLineBesideTheBuildings() {
        // The first idea, 5 m both ways, as the Admin could set it: the arrow leaves the line beside the buildings.
        val narrow = replay(SimWalks.Walk.BUILDINGS, 3, snap = 5.0, weak = 5.0)
        assertTrue("off the line for ${narrow.offWhileOn} s", narrow.offWhileOn >= 30)
    }
}
