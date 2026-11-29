package ph.edu.isatu.visitor.navigation

import kotlin.math.PI
import kotlin.math.cos
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** The way to walk, kept for the walk (LockedRoute), and when the map turns with the line (LineHeading). */
class LockedRouteTest {
    private val gate = GeoPoint(10.7177, 122.5559)

    private fun at(north: Double, east: Double = 0.0) = GeoPoint(
        gate.latitude + north / 111_320.0,
        gate.longitude + east / (111_320.0 * cos(gate.latitude * PI / 180)),
    )

    /** From the gate 60 m north, then 40 m east to the office, as RouteGuidanceTest's walkway. */
    private val office = at(60.0, 40.0)
    private val planner = WalkwayPlanner(listOf(Walkway(1, "IT", "Main Gate → IT Department", listOf(at(0.0), at(60.0), office))))

    private fun locked(from: GeoPoint = at(0.0, 3.0)) =
        LockedRoute.of(planner.plan(from, office, targetOffice = "IT"), planner, 15.0, 25.0)!!

    private fun steady(north: Double, east: Double, second: Long, accuracy: Double = 5.0) =
        SteadyPosition(at(north, east), accuracy, PositionQuality.USED, false, second * 1000)

    private fun LockedRoute.walk(north: Double, east: Double, second: Long, course: Double? = 0.0, accuracy: Double = 5.0) =
        update(steady(north, east, second, accuracy), 1.25, course, second * 1000)

    @Test
    fun theLineRunsFromWhereTheVisitorSteppedOnToTheOffice() {
        val route = locked()
        assertEquals(0.0, GeoMath.distanceMeters(route.line.first(), at(0.0)), 0.3)
        assertSame("the office itself, so the guidance takes the path", office, route.line.last())
        assertEquals(100.0, route.snapper.lengthMeters, 0.5)
    }

    @Test
    fun onTheLineThePathStartsAtTheArrow() {
        val route = locked()
        route.walk(0.0, 3.0, 1)
        val state = route.walk(1.25, 3.0, 2)
        assertTrue(state.onLine)
        val path = route.path(state, at(1.25, 3.0))
        assertEquals(state.point, path.points.first())
        assertSame(office, path.target)
        assertEquals(0.0, path.joinMeters, 1e-9)
        assertEquals(100.0 - state.alongMeters, path.lengthMeters, 0.5)
        val turn = path.turns.first { it.atMeters > GuidanceEngine.TURN_PASSED_METERS }
        assertEquals(TurnDirection.RIGHT, turn.direction)
        assertEquals("the corner, measured from the arrow", 60.0 - state.alongMeters, turn.atMeters, 1.0)
        val guidance = GuidanceEngine.routeGuidance(path)
        assertEquals(0.0, guidance.offPathMeters, 1e-9)
    }

    @Test
    fun offTheLineThePathGoesBackOntoItFirst() {
        val route = locked()
        route.walk(0.0, 3.0, 1)
        route.walk(1.25, 3.0, 2)
        var state = route.walk(2.5, 3.0, 3)
        for (i in 1..12) state = route.walk(3.0, 3.0 + 3.0 * i, 3L + i, course = 90.0)
        assertFalse(state.onLine)
        val visitor = at(3.0, 39.0)
        val path = route.path(state, visitor)
        assertEquals(visitor, path.points.first())
        assertEquals(state.nearest, path.points[1])
        assertEquals(1, path.walkwayStart)
        assertEquals(state.offMeters, path.joinMeters, 1e-9)
        assertEquals(state.offMeters + (100.0 - state.nearestAlongMeters), path.lengthMeters, 0.5)
        assertSame(office, path.target)
        assertTrue("\"Go back to the path\"", routeInstruction(GuidanceEngine.routeGuidance(path), DistanceUnit.METERS).startsWith("Go back to the path"))
    }

    @Test
    fun atTheEndThePathStillLeadsToTheOffice() {
        val route = locked()
        var state = route.walk(60.0, 0.0, 1, course = 90.0)
        for (i in 1..40) state = route.walk(60.0, i.toDouble(), 1L + i, course = 90.0)
        val path = route.path(state, at(60.0, 40.0))
        assertSame(office, path.target)
    }

    @Test
    fun theCornersPassedAreListedInWalkingOrder() {
        val route = locked()
        val corner = route.pointsBetween(50.0, 70.0)
        assertEquals(1, corner.size)
        assertEquals(0.0, GeoMath.distanceMeters(corner.single(), at(60.0)), 0.3)
        assertEquals(corner, route.pointsBetween(70.0, 50.0))
        assertTrue(route.pointsBetween(10.0, 20.0).isEmpty())
    }

    @Test
    fun clearlyOffTheLineForFifteenSecondsAsksForANewWay() {
        val route = locked()
        route.walk(0.0, 3.0, 1)
        route.walk(1.25, 3.0, 2)
        // Walking away east, past the weak-GPS distance, then standing there.
        for (i in 1..12) route.walk(3.0, 3.0 + 3.0 * i, 2L + i, course = 90.0)
        for (i in 1..30) {
            route.update(steady(3.0, 40.0, 14L + i), 0.0, null, (14L + i) * 1000)
            if (route.needsNewPlan) {
                assertTrue("after about 15 s off the line (asked after $i s more)", i >= 4)
                return
            }
        }
        throw AssertionError("never asked for a new way")
    }

    @Test
    fun roughGpsNeverAsksForANewWay() {
        val route = locked()
        route.walk(0.0, 3.0, 1)
        route.walk(1.25, 3.0, 2)
        for (i in 1..40) route.update(steady(3.0, 45.0, 2L + i, accuracy = 35.0), 0.0, null, (2L + i) * 1000)
        assertFalse(route.needsNewPlan)
    }

    @Test
    fun noLineWhenThereIsNothingToFollow() {
        assertNull(LockedRoute.of(null, planner, 15.0, 25.0))
        val standingAtTheOffice = planner.plan(office, office, targetOffice = "IT")
        assertNull("already there", LockedRoute.of(standingAtTheOffice, planner, 15.0, 25.0))
        assertNotNull(LockedRoute.of(planner.plan(at(0.0), office, targetOffice = "IT"), planner, 15.0, 25.0))
    }

    @Test
    fun theMapTurnsWithTheLineOnlyWhileWalkingAlongIt() {
        val heading = LineHeading()
        val walking = RouteSnapper.State(true, 10.0, at(10.0), at(10.0), 10.0, 0.0, 15.0, true, 0.0)
        assertNull("one reading is not enough", heading.update(walking, still = false))
        assertEquals(0.0, heading.update(walking, still = false)!!, 1e-9)
        val corner = walking.copy(walkingAlong = false, lineBearing = 90.0)
        repeat(3) { assertEquals("a corner takes a moment", 90.0, heading.update(corner, still = false)!!, 1e-9) }
        assertNull("not walking along it for 4 readings", heading.update(corner, still = false))
        heading.update(walking, still = false)
        heading.update(walking, still = false)
        assertNull("standing still: the compass", heading.update(walking, still = true))
        assertNull("off the line: the compass", heading.update(walking.copy(onLine = false), still = false))
        assertNull(heading.update(null, still = false))
    }
}
