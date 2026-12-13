package ph.edu.isatu.visitor.navigation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import ph.edu.isatu.visitor.data.CampusGateDto

/**
 * Ways in and ways out (GATE_TYPES.md) on a made-up campus like ISATU's: an Old Site with a
 * separate entrance and exit, a New Site with one gate used both ways, and two crossings between
 * them. The same campus as phone_tracker/tools/gate_types_test.php and the Admin's e2e test.
 */
class GateRulesTest {
    private val entrance = CampusGateDto("Old Site Entrance", 10.68520, 122.51210, use = "in", site = "Old Site")
    private val exit = CampusGateDto("Old Site Exit", 10.68560, 122.51195, use = "out", site = "Old Site")
    private val newGate = CampusGateDto("New Site Gate", 10.68510, 122.51300, use = "both", site = "New Site")
    private val gates = listOf(entrance, exit, newGate)

    private val deans = GeoPoint(10.68548, 122.51215)
    private val itOffice = GeoPoint(10.6860772, 122.5125749)

    private fun line(vararg points: Pair<Double, Double>) = points.map { (lat, lng) -> GeoPoint(lat, lng) }

    // In the order campus_map.php sends them: offices first, then the crossings (office code "").
    private val routes = listOf(
        Walkway(1, "DEANS", "Old Site Entrance → Dean's Office", line(10.6852 to 122.5121, 10.6854 to 122.5121, 10.68548 to 122.51215)),
        Walkway(2, "DEANS", "Old Site Exit → Dean's Office", line(10.6856 to 122.51195, 10.68555 to 122.5121, 10.68548 to 122.51215)),
        Walkway(3, "IT", "New Site Gate → IT Department", line(10.6851 to 122.513, 10.6855 to 122.5129, 10.6858 to 122.5127, 10.6860772 to 122.5125749)),
        Walkway(4, "CS", "New Site Gate → CCI CS Office", line(10.6851 to 122.513, 10.6855 to 122.51295, 10.6859 to 122.5129)),
        Walkway(5, "", "Old Site Exit → New Site Gate", line(10.6856 to 122.51195, 10.6850 to 122.5119, 10.68495 to 122.5125, 10.68505 to 122.5130, 10.6851 to 122.513)),
        Walkway(6, "", "New Site Gate → Old Site Entrance", line(10.6851 to 122.513, 10.68500 to 122.5126, 10.68505 to 122.5121, 10.6852 to 122.5121)),
    )
    private val planner = WalkwayPlanner(routes)

    private fun names(list: List<CampusGateDto>) = list.map { it.name }

    @Test
    fun leavingASiteForAnotherKeepsAwayFromItsWayInOnly() {
        val oldSite = VisitorSite("Old Site")
        assertEquals(listOf("Old Site Entrance"), names(gatesToAvoid(gates, oldSite, "New Site", leavingCampus = false)))
        assertEquals("leaving for good", listOf("Old Site Entrance"), names(gatesToAvoid(gates, oldSite, "", leavingCampus = true)))
        assertEquals("staying on the site: no rule", emptyList<String>(), names(gatesToAvoid(gates, oldSite, "old site", leavingCampus = false)))
    }

    @Test
    fun comingInToASiteKeepsAwayFromItsWayOutOnly() {
        assertEquals(listOf("Old Site Exit"), names(gatesToAvoid(gates, VisitorSite("New Site"), "Old Site", leavingCampus = false)))
        assertEquals("let through, between the sites", listOf("Old Site Exit"), names(gatesToAvoid(gates, VisitorSite("New Site", between = true), "Old Site", leavingCampus = false)))
        assertEquals("the New Site gate is both ways", emptyList<String>(), names(gatesToAvoid(gates, VisitorSite("Old Site", between = true), "New Site", leavingCampus = false)))
    }

    @Test
    fun aSiteNobodyKnowsAddsNoRule() {
        assertEquals(emptyList<String>(), names(gatesToAvoid(gates, VisitorSite(""), "New Site", leavingCampus = false)))
        assertEquals(emptyList<String>(), names(gatesToAvoid(gates, VisitorSite(""), "", leavingCampus = true)))
        val untyped = gates.map { it.copy(use = "both", site = "") }
        assertEquals("an older server: no types", emptyList<String>(), names(gatesToAvoid(untyped, VisitorSite("Old Site"), "New Site", leavingCampus = false)))
    }

    @Test
    fun theServersWordComesFirst() {
        assertEquals(VisitorSite("New Site"), visitorSite("New Site", false, "Old Site"))
        assertEquals(VisitorSite("Old Site", between = true), visitorSite("Old Site", true, "New Site"))
        assertEquals("the server can't tell: the office's site", VisitorSite("Old Site"), visitorSite("", false, " Old Site "))
    }

    @Test
    fun guideMeOutNeverPicksAWayInOnly() {
        assertEquals(listOf("Old Site Exit", "New Site Gate"), names(exitGates(gates)))
        val onlyWaysIn = listOf(entrance, entrance.copy(name = "Side Entrance"))
        assertEquals("every gate a way in only: all of them", onlyWaysIn, exitGates(onlyWaysIn))
    }

    /**
     * The Admin's Try a trip (phone_tracker/campus_trip.js) on this campus gives these lengths
     * (node, 2026-12-12): if one side changes, change the other.
     */
    @Test
    fun plansAroundTheGatesToAvoidLikeTheAdminsTryATrip() {
        val toIt = gatesToAvoid(gates, VisitorSite("Old Site"), "New Site", leavingCampus = false).map { it.point() }
        assertEquals("the shortest way, out by the entrance", 268.770, planner.plan(deans, itOffice, targetOffice = "IT")!!.lengthMeters, 0.01)
        val around = planner.plan(deans, itOffice, targetOffice = "IT", avoid = toIt)
        assertNotNull(around)
        assertEquals("out by the exit instead", 340.264, around!!.lengthMeters, 0.01)
        assertEquals(listOf("Old Site Exit", "New Site Gate"), gatesOnPath(around.points, gates).map { it.gate.name })

        val out = gatesToAvoid(gates, VisitorSite("Old Site"), "", leavingCampus = true).map { it.point() }
        assertEquals(26.817, planner.plan(deans, exit.point(), avoid = out)!!.lengthMeters, 0.01)
        assertEquals(220.866, planner.plan(deans, newGate.point(), avoid = out)!!.lengthMeters, 0.01)

        val toDeans = gatesToAvoid(gates, VisitorSite("New Site"), "Old Site", leavingCampus = false).map { it.point() }
        assertEquals("in by the entrance, the way it went anyway", 268.770, planner.plan(itOffice, deans, targetOffice = "DEANS", avoid = toDeans)!!.lengthMeters, 0.01)
        assertEquals("let through at the exit", 295.587, planner.plan(exit.point(), itOffice, targetOffice = "IT")!!.lengthMeters, 0.01)
    }

    @Test
    fun aVisitorStandingAtAGateToAvoidCanStillWalkAway() {
        val avoid = listOf(entrance.point())
        val plan = planner.plan(entrance.point(), itOffice, targetOffice = "IT", avoid = avoid)
        assertNotNull("the zone shrinks to leave them outside it", plan)
        assertEquals(236.092, plan!!.lengthMeters, 0.01)
    }

    @Test
    fun yourWayGoesOutAcrossAndIn() {
        val plan = planner.plan(deans, itOffice, targetOffice = "IT", avoid = listOf(entrance.point()))!!
        val way = yourWay(gatesOnPath(plan.points, gates), VisitorSite("Old Site"), "New Site", "CCI IT Office", "CCI Building")
        assertEquals(
            listOf("Leave by the Old Site Exit", "Cross to the New Site", "Come in at the New Site Gate", "CCI Building"),
            way.map { it.title },
        )
        assertEquals("The gate for going out", way[0].detail)
        assertTrue("the exit comes before the New Site gate", way[0].meters!! < way[2].meters!!)
        assertEquals("CCI IT Office, your next stop", way[3].detail)
        assertEquals("same site: nothing to explain", emptyList<WayStep>(), yourWay(gatesOnPath(plan.points, gates), VisitorSite("New Site"), "New Site", "CCI IT Office", ""))
        assertEquals("sites unknown", emptyList<WayStep>(), yourWay(gatesOnPath(plan.points, gates), VisitorSite(""), "New Site", "CCI IT Office", ""))
    }

    @Test
    fun saysSoNearAGateToAvoid() {
        val avoid = listOf(entrance)
        assertEquals(entrance, wrongGateNear(GeoPoint(10.68525, 122.51210), avoid))
        assertNull("40 m away", wrongGateNear(GeoPoint(10.68556, 122.51210), avoid))
        assertEquals("The Old Site Entrance is for coming in only.", gateRuleLine(entrance))
        assertEquals("The Old Site Exit is for going out only.", gateRuleLine(exit))
        assertEquals("way in only", gateUseText(entrance))
        assertEquals("", gateUseText(newGate))
        assertEquals("the Main Gate", theGate("Main Gate"))
        assertEquals("The Main Gate", theGate("The Main Gate"))
    }
}
