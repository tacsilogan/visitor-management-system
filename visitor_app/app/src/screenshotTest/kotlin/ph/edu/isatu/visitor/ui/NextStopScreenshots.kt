package ph.edu.isatu.visitor.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.tooling.preview.Preview
import com.android.tools.screenshot.PreviewTest
import ph.edu.isatu.visitor.data.CampusGateDto
import ph.edu.isatu.visitor.navigation.GeoPoint
import ph.edu.isatu.visitor.navigation.InsideStep
import ph.edu.isatu.visitor.navigation.OfficeDirections
import ph.edu.isatu.visitor.navigation.Walkway
import ph.edu.isatu.visitor.navigation.VisitorSite
import ph.edu.isatu.visitor.navigation.WalkwayPlanner
import ph.edu.isatu.visitor.navigation.gateRuleLine
import ph.edu.isatu.visitor.navigation.gatesOnPath
import ph.edu.isatu.visitor.navigation.gatesToAvoid
import ph.edu.isatu.visitor.navigation.point
import ph.edu.isatu.visitor.navigation.walkingMinutesAlongPath
import ph.edu.isatu.visitor.navigation.yourWay

/*
 * Pictures of app 0.15.0's next stop (NEXT_STOP.md): the Next stop screen for another building and
 * for the same building, and "Is your meeting over?" after the booked time ran out, and when the
 * visitor taps Meeting over before it.
 *
 *   ./gradlew :app:updateDebugScreenshotTest
 *
 * The campus is made up: a New Site gate, a street, and an office across it.
 */

private val gate = GeoPoint(10.68503, 122.51255)
private val itOffice = GeoPoint(10.6860772, 122.5125749)
private val registrar = GeoPoint(10.68410, 122.51290)

private val sampleRoutes = listOf(
    Walkway(1, "IT", "New Site → IT", listOf(gate, GeoPoint(10.68535, 122.51256), GeoPoint(10.68570, 122.51257), itOffice)),
    Walkway(2, "CS", "New Site → CS", listOf(GeoPoint(10.68504, 122.51257), GeoPoint(10.68535, 122.51258), GeoPoint(10.68560, 122.51280), GeoPoint(10.68590, 122.51290))),
    Walkway(3, "REG", "New Site → Registrar", listOf(gate, GeoPoint(10.68470, 122.51256), GeoPoint(10.68440, 122.51290), registrar)),
)

private val sampleBoundary = listOf(
    GeoPoint(10.686219, 122.5120426),
    GeoPoint(10.6864615, 122.513207),
    GeoPoint(10.6838, 122.51335),
    GeoPoint(10.6836, 122.51185),
)

private val registrarDirections = OfficeDirections(
    appointmentId = 2,
    office = "Registrar's Office",
    building = "Administration Building",
    floor = "Ground floor",
    room = "Room 101",
    steps = listOf(InsideStep("Go in through the main door.")),
)

private fun otherBuilding(): NextStopInfo {
    val plan = WalkwayPlanner(sampleRoutes).plan(itOffice, registrar, null, "REG")
    return NextStopInfo(
        finishedOffice = "CCI IT Office",
        ended = MeetingEnd.OFFICE,
        doneAt = "10:42 AM",
        next = registrarDirections,
        stopLabel = "Stop 2 of 2",
        sameBuilding = false,
        leaveBuilding = "CCI Building",
        meters = plan?.lengthMeters,
        minutes = plan?.lengthMeters?.let { walkingMinutesAlongPath(it) },
        alongPaths = plan != null,
        sketch = TripSketchModel(sampleBoundary, sampleRoutes.map { it.points }, plan?.points, itOffice, registrar, listOf(gate)),
    )
}

private val sameBuildingInfo = NextStopInfo(
    finishedOffice = "CCI IT Office",
    ended = MeetingEnd.BOOKED_TIME,
    doneAt = "10:30 AM",
    next = OfficeDirections(
        appointmentId = 3,
        office = "CCI Dean's Office",
        building = "CCI Building",
        floor = "Ground floor",
        room = "Room 103",
        message = "Turn right after the stairs. It's the glass door.",
        steps = listOf(InsideStep("Enter the main door."), InsideStep("Turn right after the stairs.")),
    ),
    stopLabel = "Stop 2 of 3",
    sameBuilding = true,
    leaveBuilding = null,
    meters = null,
    minutes = null,
    alongPaths = false,
    sketch = null,
)

@Composable
private fun NextStopFrame(info: NextStopInfo) {
    ISATUVisitorTheme {
        NextStopScreen(
            info = info,
            distanceText = { "${Math.round(it)} m" },
            voiceOn = true,
            onToggleVoice = {},
            onHear = {},
            onBack = {},
            onStart = {},
            onShowSteps = {},
            onHere = {},
        )
    }
}

@PreviewTest
@Preview(name = "Next stop, another building", widthDp = 390, heightDp = 844)
@Composable
fun NextStopOtherBuilding() = NextStopFrame(otherBuilding())

@PreviewTest
@Preview(name = "Next stop, same building", widthDp = 390, heightDp = 844)
@Composable
fun NextStopSameBuilding() = NextStopFrame(sameBuildingInfo)

/*
 * App 0.16.0, ways in and ways out (GATE_TYPES.md): the Old Site's entrance (way in only) and exit
 * (way out only), the New Site gate (both ways), and two crossings, as in GateRulesTest.
 */
private val oldEntrance = CampusGateDto("Old Site Entrance", 10.68520, 122.51210, use = "in", site = "Old Site")
private val oldExit = CampusGateDto("Old Site Exit", 10.68560, 122.51195, use = "out", site = "Old Site")
private val newGate = CampusGateDto("New Site Gate", 10.68510, 122.51300, use = "both", site = "New Site")
private val siteGates = listOf(oldEntrance, oldExit, newGate)
private val deansOffice = GeoPoint(10.68548, 122.51215)
private val itOnNewSite = GeoPoint(10.6860772, 122.5125749)

private fun line(vararg points: Pair<Double, Double>) = points.map { (lat, lng) -> GeoPoint(lat, lng) }

private val siteRoutes = listOf(
    Walkway(1, "DEANS", "Old Site Entrance → Dean's Office", line(10.6852 to 122.5121, 10.6854 to 122.5121, 10.68548 to 122.51215)),
    Walkway(2, "DEANS", "Old Site Exit → Dean's Office", line(10.6856 to 122.51195, 10.68555 to 122.5121, 10.68548 to 122.51215)),
    Walkway(3, "IT", "New Site Gate → IT", line(10.6851 to 122.513, 10.6855 to 122.5129, 10.6858 to 122.5127, 10.6860772 to 122.5125749)),
    Walkway(5, "", "Old Site Exit → New Site Gate", line(10.6856 to 122.51195, 10.6850 to 122.5119, 10.68495 to 122.5125, 10.68505 to 122.5130, 10.6851 to 122.513)),
    Walkway(6, "", "New Site Gate → Old Site Entrance", line(10.6851 to 122.513, 10.68500 to 122.5126, 10.68505 to 122.5121, 10.6852 to 122.5121)),
)

private val twoSites = listOf(
    GeoPoint(10.6864, 122.5116),
    GeoPoint(10.6864, 122.5134),
    GeoPoint(10.6846, 122.5134),
    GeoPoint(10.6846, 122.5116),
)

private fun otherSite(): NextStopInfo {
    val planner = WalkwayPlanner(siteRoutes)
    val from = VisitorSite("Old Site")
    val avoid = gatesToAvoid(siteGates, from, "New Site", leavingCampus = false)
    val shortest = planner.plan(deansOffice, itOnNewSite, null, "IT")
    val plan = planner.plan(deansOffice, itOnNewSite, null, "IT", avoid.map { it.point() })
    return NextStopInfo(
        finishedOffice = "CCI Dean's Office",
        ended = MeetingEnd.OFFICE,
        doneAt = "10:42 AM",
        next = OfficeDirections(appointmentId = 2, office = "CCI IT Office", building = "CCI Building", floor = "2nd floor", room = "Room 201"),
        stopLabel = "Stop 2 of 2",
        sameBuilding = false,
        leaveBuilding = null,
        meters = plan?.lengthMeters,
        minutes = plan?.lengthMeters?.let { walkingMinutesAlongPath(it) },
        alongPaths = plan != null,
        sketch = TripSketchModel(twoSites, siteRoutes.map { it.points }, plan?.points, deansOffice, itOnNewSite, siteGates.map { it.point() }),
        otherSite = "New Site",
        way = plan?.let { yourWay(gatesOnPath(it.points, siteGates), from, "New Site", "CCI IT Office", "CCI Building") }.orEmpty(),
        gateNote = shortest?.let { gatesOnPath(it.points, avoid) }?.firstOrNull()?.let { gateRuleLine(it.gate) },
    )
}

@PreviewTest
// Taller than a phone, to show the whole of "Your way" and the note under it (the screen scrolls).
@Preview(name = "Next stop, at the other site", widthDp = 390, heightDp = 1180)
@Composable
fun NextStopOtherSite() = NextStopFrame(otherSite())

@PreviewTest
@Preview(name = "Wrong gate, a way in only", widthDp = 390, heightDp = 844)
@Composable
fun WrongGate() {
    ISATUVisitorTheme {
        // The map can't be drawn here; a plain colour stands in for it.
        Box(Modifier.fillMaxSize().background(Color(0xFFDDE5DA))) {
            WrongGateCard(
                warning = WrongGateWarning(
                    gate = oldEntrance,
                    title = "This gate is for coming in only",
                    detail = "To leave, use the Old Site Exit, 170 m along the path.",
                    button = "Show the way to the exit",
                ),
                onShowWay = {},
                onHear = {},
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }
    }
}

@Composable
private fun MeetingOverFrame(timeRanOut: Boolean) {
    ISATUVisitorTheme {
        // The map can't be drawn here; a plain colour stands in for it.
        Box(Modifier.fillMaxSize().background(Color(0xFFDDE5DA))) {
            MeetingOverCard(
                office = "CCI IT Office",
                reason = meetingOverReason("CCI IT Office", "10:30 AM", timeRanOut = timeRanOut, pastEnd = timeRanOut),
                remindsOffice = !timeRanOut,
                nextOffice = "Registrar's Office",
                nextLine = "11:00 AM • Administration Building",
                nextNumber = 2,
                onYes = {},
                onNotYet = {},
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }
    }
}

@PreviewTest
@Preview(name = "Is your meeting over, time ran out", widthDp = 390, heightDp = 844)
@Composable
fun MeetingOver() = MeetingOverFrame(timeRanOut = true)

@PreviewTest
@Preview(name = "Is your meeting over, tapped early", widthDp = 390, heightDp = 844)
@Composable
fun MeetingOverEarly() = MeetingOverFrame(timeRanOut = false)
