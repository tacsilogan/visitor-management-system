package ph.edu.isatu.visitor.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.tooling.preview.PreviewParameterProvider
import androidx.compose.ui.unit.dp
import com.android.tools.screenshot.PreviewTest
import java.time.LocalDate
import ph.edu.isatu.visitor.data.AppointmentDto
import ph.edu.isatu.visitor.data.BookingDayDto
import ph.edu.isatu.visitor.data.BookingOptionsData
import ph.edu.isatu.visitor.data.DayTimeDto
import ph.edu.isatu.visitor.data.LaterTimeDto
import ph.edu.isatu.visitor.data.OfficeDto
import ph.edu.isatu.visitor.data.OfficeOpenDto
import ph.edu.isatu.visitor.data.OfficeOptionDto
import ph.edu.isatu.visitor.data.OfficePersonDto
import ph.edu.isatu.visitor.data.OfficePersonStatusDto
import ph.edu.isatu.visitor.data.OfficeSummaryDto
import ph.edu.isatu.visitor.data.PersonRequest
import ph.edu.isatu.visitor.data.QrPassDto
import ph.edu.isatu.visitor.data.RunningOfficeDto
import ph.edu.isatu.visitor.data.RunningVisitDto
import ph.edu.isatu.visitor.data.UserDto
import ph.edu.isatu.visitor.data.VisitorSummaryDto
import ph.edu.isatu.visitor.data.WalkInOfferDto
import ph.edu.isatu.visitor.data.WalkInStateDto
import ph.edu.isatu.visitor.data.WalkInTimeDto
import ph.edu.isatu.visitor.data.WhenChoiceDto
import ph.edu.isatu.visitor.data.WhenChoicesData

/*
 * Pictures of app 0.17.0: booking one question at a time with a person to visit and walk-in times
 * (PEOPLE_AND_WALKINS.md), and "Add an office" while on campus (ONE_VISIT.md). For looking at, not
 * checks: the days are built from today's date.
 */

private val bookDay: LocalDate = LocalDate.now(ManilaZone)
private fun onToday(time: String) = "$bookDay $time:00"

private fun person(id: Long, name: String, position: String, state: String, text: String) =
    OfficePersonDto(id, name, position, OfficePersonStatusDto(state, text), listOf(1, 2, 3, 4, 5, 6, 7))

private val itPeople = listOf(
    person(1, "Maria Santos", "Office Head", "in", "In today until 5:00 PM"),
    person(2, "Jose Ramirez", "Systems Administrator", "off", "Not in today, next Mon"),
    person(3, "Liza Fernandez", "Laboratory Assistant", "away", "Away, back Thu, Jan 7"),
)

private val sampleOffices = listOf(
    OfficeDto(code = "ADMIN", name = "Admin Office", acceptingVisitors = true, location = "Old Site, Admin Building", walkIn = WalkInStateDto("shut", "Opens 1:00 PM"), openStatus = OfficeOpenDto("closed", "Closed")),
    OfficeDto(code = "CASHIER", name = "Cashier Office", acceptingVisitors = true, location = "Old Site, Admin Building", openStatus = OfficeOpenDto("break", "Lunch break", onToday("13:00"))),
    OfficeDto(code = "IT", name = "CCI IT", acceptingVisitors = true, location = "CCI Building, 2nd floor, Room 201", people = itPeople),
    OfficeDto(code = "DEANS", name = "CCI Dean's Office", acceptingVisitors = true, location = "CCI Building, 3rd floor"),
    OfficeDto(code = "CEA", name = "CEA", location = "CEA Building", acceptingVisitors = false, unavailableReason = "Not accepting visitors this week", openStatus = OfficeOpenDto("not_accepting")),
    OfficeDto(code = "RESEARCH", name = "Research Hub", acceptingVisitors = true, location = "Research Building, ground floor"),
)

private fun dayTimes(day: LocalDate, vararg taken: String) = listOf("08:00", "08:30", "09:00", "09:30", "10:00", "10:30", "11:00", "13:00", "13:30", "14:00", "14:30", "15:00").map {
    val end = java.time.LocalTime.parse(it).plusMinutes(30)
    DayTimeDto("$day $it:00", "$day $end:00", it !in taken)
}

private val tomorrow = bookDay.plusDays(1)
private val sampleDays = (0L..40L).map { i ->
    val day = bookDay.plusDays(i)
    when {
        day.dayOfWeek.value == 7 -> BookingDayDto(day.toString(), 0, "Closed")
        i == 3L -> BookingDayDto(day.toString(), 0, "Full")
        else -> BookingDayDto(day.toString(), 6)
    }
}
private val withTime = BookingOptionsData("IT", WalkInOfferDto("next", "Full until 10:30 AM", start = onToday("10:30"), keptUntil = onToday("10:20")), days = sampleDays)
private val fullNow = BookingOptionsData("IT", WalkInOfferDto("next", "Full until 2:00 PM", why = "The office is full until 2:00 PM."), nextToday = onToday("14:00"), days = sampleDays)
private val personAway = BookingOptionsData("IT", WalkInOfferDto("off", "Not in today", blocked = "Jose Ramirez is not in today.", personBlocked = true), days = sampleDays)

private fun sampleFacts(options: BookingOptionsData = withTime, running: String? = null) = BookingFacts(
    offices = sampleOffices,
    options = listOf("IT|0", "IT|1", "IT|2", "DEANS|0").associateWith { options },
    times = listOf("IT|0", "IT|1", "IT|2", "DEANS|0").associate { "$it|$tomorrow" to dayTimes(tomorrow, "09:00", "10:30", "13:30") },
    visitRunning = running,
)

private val itAnswer = DraftOffice("IT", "Technical Support", "My portal account is locked", personId = 1, start = "$tomorrow 10:00:00", end = "$tomorrow 10:30:00")
private val sampleDraft = BookingDraft(offices = listOf(itAnswer), type = APPOINTMENT, date = tomorrow.toString())

/** Another booking of the visitor at the same time as [sampleDraft]. */
private val alsoAtTen = sampleFacts().copy(booked = listOf(AppointmentDto(id = 8, office = OfficeSummaryDto("CASHIER", "Cashier Office"), scheduledStartAt = "$tomorrow 10:00:00", scheduledEndAt = "$tomorrow 10:30:00", status = "approved")))

private class BookingShot(val draft: BookingDraft, val facts: BookingFacts = sampleFacts(), val onCampus: Boolean = false) 

/** Every step, in the order a visitor meets them. */
class BookingMoments : PreviewParameterProvider<Int> {
    override val values = shots.keys.indices.asSequence()
    override fun getDisplayName(index: Int) = shots.keys.elementAt(index)
}

private val shots: Map<String, BookingShot> = linkedMapOf(
    "01 office" to BookingShot(BookingDraft()),
    "02 office, searched" to BookingShot(BookingDraft(query = "ma").chooseOffice("IT", 1)),
    "03 office, on campus" to BookingShot(BookingDraft(), onCampus = true),
    "04 reason" to BookingShot(sampleDraft.open(BookingStep.REASON)),
    "05 reason, not answered" to BookingShot(BookingDraft(error = "Choose the closest reason first.").chooseOffice("IT").copy(step = BookingStep.REASON, error = "Choose the closest reason first.")),
    "06 person" to BookingShot(sampleDraft.open(BookingStep.PERSON)),
    "07 time, walk-in" to BookingShot(sampleDraft.copy(type = WALK_IN).open(BookingStep.TIME)),
    "08 time, walk-in, office full" to BookingShot(sampleDraft.copy(type = WALK_IN).open(BookingStep.TIME), sampleFacts(fullNow)),
    "09 time, booking" to BookingShot(sampleDraft.open(BookingStep.TIME)),
    "10 time, person not in" to BookingShot(sampleDraft.choosePerson(2).open(BookingStep.TIME, "Jose Ramirez is not free at 9:00 AM. Choose another time."), sampleFacts(personAway)),
    "11 check" to BookingShot(sampleDraft.copy(people = listOf(PersonRequest("Elena Dela Cruz", true), PersonRequest("Miguel Dela Cruz", false))).checked()),
    "12 check, walk-in" to BookingShot(sampleDraft.copy(type = WALK_IN).checked()),
    "13 check, two offices" to BookingShot(sampleDraft.copy(offices = listOf(itAnswer, DraftOffice("DEANS", "Document Request", "Certificate of enrollment", start = "$tomorrow 14:00:00", end = "$tomorrow 14:30:00"))).checked()),
    "14 second office" to BookingShot(sampleDraft.checked().addOffice()),
    "15 second office, time" to BookingShot(sampleDraft.checked().addOffice().chooseOffice("DEANS").open(BookingStep.TIME)),
    "16 change one answer" to BookingShot(sampleDraft.checked().edit(0, BookingStep.REASON)),
    "17 check, another booking then" to BookingShot(sampleDraft.checked(), alsoAtTen),
)

@Composable
private fun BookingPicture(shot: BookingShot) = ISATUVisitorTheme {
    BookingSteps(BookingState(open = true, draft = shot.draft), shot.facts, BookingActions(addToVisit = if (shot.onCampus) ({}) else null))
}

@PreviewTest
@Preview(name = "Booking", widthDp = 360, heightDp = 800)
@Composable
fun BookingMoment(@PreviewParameter(BookingMoments::class) index: Int) = BookingPicture(shots.values.elementAt(index))

@PreviewTest
@Preview(name = "Booking, time on a small phone", widthDp = 320, heightDp = 568)
@Composable
fun BookingTimeSmall() = BookingPicture(shots.values.elementAt(8))

@PreviewTest
@Preview(name = "Booking, another one at that time", widthDp = 360, heightDp = 1100)
@Composable
fun BookingSameTime() = BookingPicture(BookingShot(sampleDraft.open(BookingStep.TIME), alsoAtTen))

@PreviewTest
@Preview(name = "Booking, large text", widthDp = 360, heightDp = 800, fontScale = 1.3f)
@Composable
fun BookingLargeText() = BookingPicture(shots.values.elementAt(10))

/* ---- the pass and the request ---- */

private val walkInPass = QrPassDto(token = "sample-walk-in-pass", validFrom = onToday("10:05"), validUntil = onToday("11:05"), currentlyValid = true)

private fun walkIn(time: WalkInTimeDto) = AppointmentDto(
    id = 9,
    registrationCode = "V-2026-000200",
    office = OfficeSummaryDto(code = "IT", name = "CCI IT"),
    purpose = "Technical Support",
    subject = "My portal account is locked",
    visitType = "walk_in",
    walkInTime = time,
    scheduledStartAt = onToday("10:05"),
    scheduledEndAt = onToday("11:05"),
    status = "approved",
    qrPass = walkInPass,
    visitor = VisitorSummaryDto(fullName = "Juan Dela Cruz"),
)

@Composable
private fun WalkInPassPicture(time: WalkInTimeDto, justBooked: Boolean) = ISATUVisitorTheme {
    DetailScaffold(if (justBooked) "Your visit" else "Your pass", onBack = {}, bottomBar = { if (justBooked) StepButton("Done", ready = true, busy = false, error = "") {} }) { modifier ->
        LazyColumn(modifier.fillMaxSize(), contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            passItems(walkIn(time), walkInPass, busy = false, directions = null, onHowToFind = {}, onCancel = {}, justBooked = justBooked)
        }
    }
}

@PreviewTest
@Preview(name = "Walk-in pass, just made", widthDp = 360, heightDp = 900)
@Composable
fun WalkInJustMade() = WalkInPassPicture(WalkInTimeDto(start = onToday("10:30"), keptUntil = onToday("10:20")), justBooked = true)

@PreviewTest
@Preview(name = "Walk-in pass, time gone", widthDp = 360, heightDp = 800)
@Composable
fun WalkInTimeGone() = WalkInPassPicture(WalkInTimeDto(lost = onToday("10:30")), justBooked = false)

@PreviewTest
@Preview(name = "Request sent", widthDp = 360, heightDp = 800)
@Composable
fun RequestSent() = ISATUVisitorTheme {
    DetailScaffold("Your visit", onBack = {}, bottomBar = { StepButton("Done", ready = true, busy = false, error = "") {} }) { modifier ->
        Column(modifier.fillMaxSize().padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            ResultHeading("Request sent", "You'll get a notification when the CCI IT answers.", Icons.Rounded.Check, IsatuGreen)
            Slip {
                SlipRow("Office", "CCI IT", first = true)
                SlipRow("Person", "Maria Santos")
                SlipRow("Time", formatVisitTime("$tomorrow 10:00:00", "$tomorrow 10:30:00"))
                SlipRow("Reason", "Technical Support", "My portal account is locked")
            }
            NextSteps(sentAt = onToday("09:12"), offices = 1)
        }
    }
}

/* ---- on campus ---- */

private val itStop = RunningOfficeDto(1, OfficeSummaryDto("IT", "CCI IT"), "New Site", state = "here", line = "Since 9:35 AM")
private val csStop = RunningOfficeDto(2, OfficeSummaryDto("DEANS", "CCI Dean's Office"), "New Site", state = "way", line = "10:30 AM, kept until 10:45 AM", walkInTime = WalkInTimeDto(start = onToday("10:30"), keptUntil = onToday("10:45")), canRemove = true)
private val cashierStop = RunningOfficeDto(3, OfficeSummaryDto("CASHIER", "Cashier Office"), "Old Site", pastGate = true, visitType = "appointment", scheduledStartAt = onToday("14:00"), state = "booked", line = "2:00 PM", canRemove = true)
private val askedStop = RunningOfficeDto(4, OfficeSummaryDto("RESEARCH", "Research Hub"), "New Site", visitType = "appointment", scheduledStartAt = onToday("15:00"), state = "ask", line = "3:00 PM, waiting for the office", canRemove = true)
private val inside = RunningVisitDto(appointmentId = 1, visitId = 7, number = "V-2026-000188", checkedInAt = onToday("09:20"), hereId = 1, laterId = 3, canAdd = true, offices = listOf(itStop, cashierStop))

@Composable
private fun CampusHome(visit: RunningVisitDto?, unfinished: String? = null) = ISATUVisitorTheme {
    Scaffold(
        containerColor = AppBackground,
        topBar = { MainTopBar(unreadCount = 1, busy = false, goldEdge = false, onNotifications = {}, onProfile = {}) },
        bottomBar = { MainBottomBar(selected = 0) {} },
    ) { padding ->
        Box(Modifier.padding(padding)) {
            HomeScreen(UserDto(fullName = "Juan Dela Cruz"), listOf(walkIn(WalkInTimeDto()).copy(status = "completed")), {}, {}, {}, running = visit, unfinished = unfinished)
        }
    }
}

@PreviewTest
@Preview(name = "Home, at an office", widthDp = 360, heightDp = 800)
@Composable
fun HomeAtOffice() = CampusHome(inside)

@PreviewTest
@Preview(name = "Home, next office", widthDp = 360, heightDp = 800)
@Composable
fun HomeNextOffice() = CampusHome(inside.copy(hereId = null, nextId = 2, offices = listOf(itStop.copy(state = "done", line = "Done 10:12 AM"), csStop, cashierStop, askedStop)))

@PreviewTest
@Preview(name = "Home, out for now", widthDp = 360, heightDp = 800)
@Composable
fun HomeOutForNow() = CampusHome(inside.copy(hereId = null, pausedAt = onToday("11:00"), canAdd = false, offices = listOf(itStop.copy(state = "done", line = "Done 10:12 AM"), cashierStop.copy(canRemove = false))))

@PreviewTest
@Preview(name = "Home, booking not finished", widthDp = 360, heightDp = 800)
@Composable
fun HomeUnfinished() = CampusHome(null, "CCI IT, Technical Support")

@PreviewTest
@Preview(name = "Remove an office", widthDp = 360, heightDp = 800)
@Composable
fun RemoveOffice() = Box(Modifier.fillMaxSize()) {
    CampusHome(inside)
    ISATUVisitorTheme { RemoveOfficeSheet(cashierStop, {}, {}) }
}

private val toAdd = listOf(
    OfficeOptionDto("ADMIN", "Admin Office", "Old Site", true, "Opens 1:00 PM", true),
    OfficeOptionDto("DEANS", "CCI Dean's Office", "New Site", false, "Free now", true),
    OfficeOptionDto("CEA", "CEA", "New Site", false, "Not accepting visitors", false),
    OfficeOptionDto("RESEARCH", "Research Hub", "New Site", false, "Full until 10:30 AM", true),
)
private val whenChoices = WhenChoicesData(
    choices = listOf(
        WhenChoiceDto("go", "Next free time, 10:30 AM", "Kept for you until 10:45 AM."),
        WhenChoiceDto("wait", "Go now and wait", "You may wait, or be asked to come back."),
        WhenChoiceDto("later", "Later today", "The office approves the time first."),
    ),
    laterTimes = listOf("11:00", "13:00", "13:30", "14:00", "14:30", "15:00").map { LaterTimeDto(onToday(it), onToday(java.time.LocalTime.parse(it).plusMinutes(30).toString()), it != "13:30") },
    people = itPeople,
)
private val addingOffice = AddOfficeState(office = toAdd[3], offices = toAdd, reason = "Official Business", need = "Deliver a quotation", choices = whenChoices)

@PreviewTest
@Preview(name = "Add an office, which", widthDp = 360, heightDp = 800)
@Composable
fun AddWhich() = ISATUVisitorTheme { AddOfficeSteps(addingOffice, inside, AddOfficeActions()) }

@PreviewTest
@Preview(name = "Add an office, when", widthDp = 360, heightDp = 800)
@Composable
fun AddWhen() = ISATUVisitorTheme { AddOfficeSteps(addingOffice.copy(step = AddStep.TIME, how = "go"), inside, AddOfficeActions()) }

@PreviewTest
@Preview(name = "Add an office, later today", widthDp = 360, heightDp = 1000)
@Composable
fun AddLater() = ISATUVisitorTheme { AddOfficeSteps(addingOffice.copy(step = AddStep.TIME, how = "later", start = onToday("14:00")), inside, AddOfficeActions()) }

@PreviewTest
@Preview(name = "Add an office, added", widthDp = 360, heightDp = 800)
@Composable
fun AddDone() = ISATUVisitorTheme {
    AddOfficeSteps(addingOffice.copy(added = csStop), inside.copy(nextId = 2, offices = listOf(itStop, csStop, cashierStop)), AddOfficeActions())
}

@PreviewTest
@Preview(name = "Add an office, asked", widthDp = 360, heightDp = 800)
@Composable
fun AddAsked() = ISATUVisitorTheme {
    AddOfficeSteps(addingOffice.copy(added = askedStop.copy(pastGate = true, site = "Old Site")), inside.copy(offices = listOf(itStop, cashierStop, askedStop)), AddOfficeActions())
}
