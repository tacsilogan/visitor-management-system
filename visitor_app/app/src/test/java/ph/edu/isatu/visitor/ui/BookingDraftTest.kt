package ph.edu.isatu.visitor.ui

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import ph.edu.isatu.visitor.data.AppointmentDto
import ph.edu.isatu.visitor.data.BookingDayDto
import ph.edu.isatu.visitor.data.BookingOptionsData
import ph.edu.isatu.visitor.data.DayTimeDto
import ph.edu.isatu.visitor.data.LaterTimeDto
import ph.edu.isatu.visitor.data.OfficeDto
import ph.edu.isatu.visitor.data.OfficePersonDto
import ph.edu.isatu.visitor.data.OfficePersonStatusDto
import ph.edu.isatu.visitor.data.OfficeSummaryDto
import ph.edu.isatu.visitor.data.RunningOfficeDto
import ph.edu.isatu.visitor.data.RunningVisitDto
import ph.edu.isatu.visitor.data.WalkInOfferDto
import ph.edu.isatu.visitor.data.WalkInStateDto
import ph.edu.isatu.visitor.data.WalkInTimeDto
import ph.edu.isatu.visitor.data.WhenChoiceDto
import ph.edu.isatu.visitor.data.WhenChoicesData

/** The rules of the booking steps and of "Add an office". */
class BookingDraftTest {
    private val day1 = LocalDate.of(2027, 3, 4).toString() // a Thursday
    private val day2 = LocalDate.of(2027, 3, 5).toString()

    private val maria = OfficePersonDto(1, "Maria Santos", "Office Head", OfficePersonStatusDto("in", "In today until 5:00 PM"), listOf(1, 2, 3, 4, 5))
    private val jose = OfficePersonDto(2, "Jose Ramirez", "Systems Administrator", OfficePersonStatusDto("off", "Not in today"), listOf(1, 2, 3))
    private val it = OfficeDto(code = "IT", name = "CCI IT Office", acceptingVisitors = true, location = "CCI Building, 2nd floor", people = listOf(maria, jose))
    private val cashier = OfficeDto(code = "CASHIER", name = "Cashier Office", acceptingVisitors = true)
    private val admin = OfficeDto(code = "ADMIN", name = "Admin Office", acceptingVisitors = false, unavailableReason = "Closed for inventory")

    private fun times(day: String, vararg free: String) = listOf("09:00", "09:30", "10:00", "10:30", "13:00").map { at ->
        val end = if (at.endsWith("30")) "${(at.take(2).toInt() + 1).toString().padStart(2, '0')}:00" else at.take(3) + "30"
        DayTimeDto("$day $at:00", "$day $end:00", at in free)
    }

    private fun options(blocked: String? = null, vararg days: BookingDayDto) = BookingOptionsData(
        walkIn = WalkInOfferDto(blocked = blocked, start = "$day1 09:30:00", keptUntil = "$day1 09:25:00"),
        days = days.toList().ifEmpty { listOf(BookingDayDto(day1, 0, "Full"), BookingDayDto(day2, 3)) },
    )

    private val facts = BookingFacts(
        offices = listOf(it, cashier, admin),
        options = mapOf("IT|0" to options(), "IT|1" to options(), "IT|2" to options(null, BookingDayDto(day1, 0, "Not in"), BookingDayDto(day2, 0, "Not in")), "CASHIER|0" to options()),
        times = mapOf(
            "IT|0|$day1" to times(day1, "09:00", "10:00"),
            "IT|0|$day2" to times(day2, "09:00", "09:30", "10:00"),
            "IT|1|$day2" to times(day2, "09:00"),
            "IT|2|$day2" to emptyList(),
            "CASHIER|0|$day1" to times(day1, "09:00", "09:30", "10:00", "10:30", "13:00"),
            "CASHIER|0|$day2" to times(day2, "09:00", "09:30", "10:00", "10:30", "13:00"),
        ),
    )

    private val filled = DraftOffice("IT", "Technical Support", "My portal account is locked")
    private fun booked(at: String, day: String = day1) = BookingDraft(offices = listOf(filled.copy(start = "$day $at:00", end = "")), type = APPOINTMENT, date = day)

    @Test
    fun eachStepSaysWhatIsMissing() {
        var draft = BookingDraft()
        assertEquals("Choose an office first.", draft.problem())
        assertFalse(draft.started)
        draft = draft.chooseOffice("IT")
        assertTrue(draft.started)
        assertEquals("", draft.problem())
        draft = draft.open(BookingStep.REASON)
        assertEquals("Choose the closest reason first.", draft.problem())
        draft = draft.change { answer -> answer.copy(reason = "Other", need = " a ") }
        assertEquals("Write what you need, so the office can prepare.", draft.problem())
        draft = draft.change { answer -> answer.copy(need = "Look for a lost ID") }
        assertEquals("", draft.problem())
        draft = draft.open(BookingStep.TIME)
        assertEquals("Choose one first.", draft.problem())
        assertEquals("Choose a time first.", draft.copy(type = APPOINTMENT).problem())
        assertEquals("", draft.copy(type = WALK_IN).problem())
    }

    @Test
    fun thePersonIsAskedOnlyWhenItHelps() {
        val it = BookingDraft(offices = listOf(filled))
        assertTrue(BookingStep.PERSON in it.steps(facts))
        // An office that lists nobody, and a document, need no certain person.
        assertFalse(BookingStep.PERSON in it.change { answer -> answer.copy(officeCode = "CASHIER") }.steps(facts))
        val document = it.change { answer -> answer.copy(reason = DOCUMENT_REQUEST) }
        assertFalse(BookingStep.PERSON in document.steps(facts))
        // Unless the visitor asks for the question on the Check page, or chose someone already.
        assertTrue(BookingStep.PERSON in document.edit(0, BookingStep.PERSON).steps(facts))
        assertTrue(BookingStep.PERSON in document.choosePerson(1).steps(facts))
    }

    @Test
    fun anotherOfficeForgetsThePersonButNotTheReason() {
        val draft = BookingDraft(offices = listOf(filled.copy(personId = 1))).chooseOffice("CASHIER")
        assertNull(draft.current.personId)
        assertTrue(draft.current.askPersonAgain)
        assertEquals("Technical Support", draft.current.reason)
        // Tapping the same office again changes nothing.
        assertEquals(1L, BookingDraft(offices = listOf(filled.copy(personId = 1))).chooseOffice("IT").current.personId)
        // A person found in the search chooses their office too.
        val found = BookingDraft().chooseOffice("IT", 2)
        assertEquals("IT", found.current.officeCode)
        assertEquals(2L, found.current.personId)
        assertFalse(found.current.askPersonAgain)
    }

    @Test
    fun theTimeStepStartsOnTheFirstFreeDay() {
        val opened = BookingDraft(offices = listOf(filled), type = APPOINTMENT, step = BookingStep.TIME, notice = "Kept").prepared(facts)
        assertEquals(day2, opened.date)
        assertEquals("Kept", opened.notice)
        // A walk-in that isn't possible opens on the booking; with both possible, the visitor chooses.
        val blocked = facts.copy(options = mapOf("IT|0" to options("The office is closed.")))
        assertEquals(APPOINTMENT, BookingDraft(offices = listOf(filled)).prepared(blocked).type)
        assertEquals(APPOINTMENT, BookingDraft(offices = listOf(filled), type = WALK_IN).prepared(blocked).type)
        assertEquals("", BookingDraft(offices = listOf(filled)).prepared(facts).type)
    }

    @Test
    fun aTimeStillFreeIsKept() {
        val draft = booked("10:00").fixed(facts)
        assertEquals("$day1 10:00:00", draft.current.start)
        assertEquals("$day1 10:30:00", draft.current.end)
        assertNull(draft.firstOpen(facts))
        assertEquals("10:00 – 10:30 AM", timeSpan(draft.current.start, draft.current.end))
    }

    @Test
    fun aTakenTimeIsDroppedWithTheReason() {
        val draft = booked("09:30").fixed(facts)
        assertEquals("", draft.current.start)
        assertEquals("The CCI IT Office has no free place at 9:30 AM. Choose another time.", draft.notice)
        val open = draft.firstOpen(facts)
        assertEquals(BookingStep.TIME, open?.step)
        assertEquals(draft.notice, open?.notice)
        // Everything else stays.
        assertEquals("My portal account is locked", open?.current?.need)
    }

    @Test
    fun anotherPersonMayNotBeFreeOrIn() {
        val busy = booked("10:00", day2).choosePerson(1).fixed(facts)
        assertEquals("Maria Santos is not free at 10:00 AM. Choose another time.", busy.notice)
        val out = booked("10:00", day2).choosePerson(2).fixed(facts)
        assertEquals("Jose Ramirez is not in on Friday, Mar 5. Choose another time.", out.notice)
    }

    @Test
    fun aWalkInThatIsNoLongerPossibleAsksForTheTimeAgain() {
        val closed = facts.copy(options = mapOf("IT|0" to options("The CCI IT Office is closed.")))
        val draft = BookingDraft(offices = listOf(filled), type = WALK_IN).fixed(closed)
        assertEquals("", draft.type)
        assertEquals("The CCI IT Office is closed. Choose another time.", draft.notice)
        assertEquals(BookingStep.TIME, draft.firstOpen(closed)?.step)
        // On campus there is no new walk-in: the office joins the visit.
        val inside = facts.copy(visitRunning = "You're on campus now. Add the office to your visit instead.")
        assertEquals("You're on campus now. Add the office to your visit instead.", BookingDraft(offices = listOf(filled)).walkInBlocked(inside))
    }

    @Test
    fun theSecondOfficeLeavesTenMinutesToWalk() {
        val trip = booked("09:30").fixed(facts.copy(times = facts.times + ("IT|0|$day1" to times(day1, "09:30"))))
            .addOffice().chooseOffice("CASHIER")
        assertTrue(trip.adding)
        assertFalse(trip.editing)
        // 9:30 to 10:00 is taken by the first office, and 9:00 and 10:00 touch it.
        assertEquals(listOf("10:30", "13:00"), trip.times(facts)?.map { time -> time.scheduledStartAt.substring(11, 16) })
        assertEquals("Already in this trip", trip.officeProblem(it))
        assertEquals("Closed for inventory", trip.officeProblem(admin))
    }

    @Test
    fun theSecondOfficeOfAWalkInHasNoTime() {
        val trip = BookingDraft(offices = listOf(filled), type = WALK_IN, step = BookingStep.CHECK).addOffice().chooseOffice("CASHIER")
        assertEquals(listOf(BookingStep.OFFICE, BookingStep.REASON, BookingStep.CHECK), trip.steps(facts))
        assertEquals(BookingStep.REASON, trip.firstOpen(facts)?.step)
        val shut = cashier.copy(walkIn = WalkInStateDto(blocked = "The Cashier Office is closed."))
        assertEquals("The Cashier Office is closed.", trip.change { answer -> answer.copy(officeCode = "") }.officeProblem(shut))
    }

    @Test
    fun anotherDayKeepsTheOtherOfficesTimeOfDay() {
        val trip = booked("09:00").copy(offices = listOf(filled.copy(start = "$day1 09:00:00", end = "$day1 09:30:00"), DraftOffice("CASHIER", "Other", "Pay a fee", start = "$day1 10:30:00", end = "$day1 11:00:00")))
        val moved = trip.chooseDay(day2)
        assertEquals("", moved.offices[0].start)
        assertEquals("$day2 10:30:00", moved.offices[1].start)
        val open = moved.fixed(facts).firstOpen(facts)
        assertEquals(0, open?.index)
        assertEquals(BookingStep.TIME, open?.step)
        // The same day again keeps the time.
        assertEquals("$day1 09:00:00", trip.chooseDay(day1).offices[0].start)
    }

    @Test
    fun backGoesOneStepAndChangeReturnsToTheCheckPage() {
        val check = booked("10:00").fixed(facts).checked()
        assertEquals(BookingStep.TIME, check.back(facts)?.step)
        val change = check.edit(0, BookingStep.REASON)
        assertTrue(change.editing)
        assertEquals(check, change.change { answer -> answer.copy(need = "Something else") }.back(facts))
        // While another office is added, Back goes through its questions, then to the Check page.
        val adding = check.addOffice().chooseOffice("CASHIER").open(BookingStep.REASON)
        assertEquals(BookingStep.OFFICE, adding.back(facts)?.step)
        assertEquals(check, adding.back(facts)?.back(facts))
        assertNull(BookingDraft().back(facts))
    }

    @Test
    fun theTripIsSentInTheOrderOfItsTimes() {
        val trip = booked("10:00").copy(offices = listOf(filled.copy(start = "$day1 10:00:00"), DraftOffice("CASHIER", "Other", "Pay a fee ", start = "$day1 09:00:00")))
        assertEquals(listOf("CASHIER", "IT"), trip.inOrder().map { office -> office.value.officeCode })
        assertEquals(listOf("IT", "CASHIER"), trip.copy(type = WALK_IN).inOrder().map { office -> office.value.officeCode })
        val stop = trip.offices[1].toStop(walkIn = false)
        assertEquals("Pay a fee", stop.subject)
        assertEquals("", trip.offices[1].toStop(walkIn = true).scheduledStartAt)
        assertEquals(1, trip.removeOffice(1).offices.size)
        assertEquals(1, trip.removeOffice(1).removeOffice(0).offices.size)
    }

    @Test
    fun officesAreListedFromAToZAndFoundByAnything() {
        assertEquals(listOf('A', 'C'), officesByLetter(facts.offices).keys.toList())
        assertEquals(listOf("Cashier Office", "CCI IT Office"), officesByLetter(facts.offices)['C']?.map { office -> office.name })
        assertTrue(officeMatches(it, "2nd FLOOR"))
        assertFalse(officeMatches(cashier, "2nd floor"))
        assertEquals(listOf("Maria Santos"), peopleMatching(facts.offices, "head").map { hit -> hit.second.name })
    }

    @Test
    fun theDayStripLeavesClosedDaysOut() {
        val days = (0..13).map { i ->
            val date = LocalDate.of(2027, 3, 1).plusDays(i.toLong())
            if (date.dayOfWeek.value > 5) BookingDayDto(date.toString(), 0, "Closed") else BookingDayDto(date.toString(), 2)
        }
        val shown = stripDays(BookingOptionsData(days = days), "")
        assertEquals(8, shown.size)
        assertTrue(shown.none { day -> day.why == "Closed" })
        assertEquals(9, stripDays(BookingOptionsData(days = days), "2027-03-12").size)
    }

    @Test
    fun theCheckPageSaysWhatAWalkInGets() {
        assertEquals("Walk-in, 9:30 AM" to "Be at the gate by 9:25 AM to keep it.", walkInLines(options()))
        val full = BookingOptionsData(walkIn = WalkInOfferDto(why = "The office is full until 2:00 PM."))
        assertEquals("Walk-in, no set time" to "The office is full until 2:00 PM. You're not sure to be seen.", walkInLines(full))
        assertEquals("Walk-in, no set time yet", walkInLines(BookingOptionsData(walkIn = WalkInOfferDto(afterScan = true))).first)
    }

    /* ---- Add an office ---- */

    @Test
    fun anotherBookingAtTheSameTimeIsOnlyAWarning() {
        val other = AppointmentDto(id = 7, office = OfficeSummaryDto("CASHIER", "Cashier Office"), scheduledStartAt = "$day1 10:15:00", scheduledEndAt = "$day1 10:45:00", status = "approved")
        val busy = facts.copy(booked = listOf(other))
        val at10 = booked("10:00").change { answer -> answer.copy(end = "$day1 10:30:00") }
        assertEquals("You also have the Cashier Office at 10:15 AM.", alsoBookedText(busy.alsoBooked(at10.current)!!))
        // It stops nothing: the time stays and the Check page opens.
        assertEquals("$day1 10:00:00", at10.fixed(busy).current.start)
        assertNull(at10.fixed(busy).firstOpen(busy))
        // The time before it, the same time on another day, and no time chosen yet.
        assertNull(busy.alsoBooked(DraftOffice(start = "$day1 09:45:00", end = "$day1 10:15:00")))
        assertNull(busy.alsoBooked(DraftOffice(start = "$day2 10:15:00", end = "$day2 10:45:00")))
        assertNull(busy.alsoBooked(filled))
    }

    private val later = listOf(LaterTimeDto("$day1 14:00:00", "$day1 14:30:00", true), LaterTimeDto("$day1 14:30:00", "$day1 15:00:00", false))
    private val go = WhenChoiceDto("go", "Go now")
    private val ask = WhenChoiceDto("later", "Later today")

    @Test
    fun anAnswerNoLongerOfferedIsDropped() {
        val state = AddOfficeState(step = AddStep.TIME, how = "go")
        assertEquals("go", state.with(WhenChoicesData(choices = listOf(go, ask))).how)
        assertEquals("later", state.with(WhenChoicesData(choices = listOf(ask))).how)
        val timed = AddOfficeState(step = AddStep.TIME, how = "later", start = "$day1 14:30:00").with(WhenChoicesData(choices = listOf(go, ask), laterTimes = later))
        assertEquals("", timed.start)
        assertEquals("2:30 PM was just taken. Choose another time.", timed.error)
        assertEquals("Choose a time first.", timed.problem())
    }

    @Test
    fun homeSaysWhereTheVisitorIs() {
        val here = RunningOfficeDto(1, OfficeSummaryDto("IT", "CCI IT Office"), state = "here", visitType = "appointment", scheduledStartAt = "$day1 09:00:00")
        val next = RunningOfficeDto(2, OfficeSummaryDto("CS", "CCI CS Office"), state = "way", line = "10:30 AM, kept until 10:45 AM")
        val booked = RunningOfficeDto(3, OfficeSummaryDto("CASHIER", "Cashier Office"), state = "booked", visitType = "appointment", scheduledStartAt = "$day1 14:00:00", scheduledEndAt = "$day1 14:30:00")
        val visit = RunningVisitDto(appointmentId = 1, canAdd = true, offices = listOf(here, next, booked))
        assertEquals("You're at the CCI IT Office", runningCard(visit.copy(hereId = 1)).title)
        assertEquals("add", runningCard(visit.copy(hereId = 1)).action)
        assertEquals("10:30 AM, kept until 10:45 AM.", runningCard(visit.copy(nextId = 2)).text)
        assertEquals("Next: Cashier Office, 2:00 PM", runningCard(visit.copy(laterId = 3)).title)
        assertEquals("Need another office?", runningCard(visit).title)
        val out = runningCard(visit.copy(laterId = 3, pausedAt = "$day1 11:00:00", canAdd = false))
        assertEquals("Your 2:00 PM visit is kept", out.title)
        assertEquals("Cashier Office. Show this same pass when you come back.", out.text)
        val lost = next.copy(walkInTime = WalkInTimeDto(lost = "$day1 10:30:00"))
        assertTrue(runningCard(visit.copy(nextId = 2, offices = listOf(lost))).text.startsWith("The kept time has passed."))
        // Two offices at the same time: a warning, nothing more.
        assertNotNull(sameTime("$day1 14:00:00", later, visit))
        assertNull(sameTime("$day1 14:30:00", later, visit))
    }

    @Test
    fun theResultSaysWhatTimeTheOfficeKeeps() {
        val office = OfficeSummaryDto("CS", "CCI CS Office")
        val asked = RunningOfficeDto(5, office, state = "ask", scheduledStartAt = "$day1 14:00:00")
        assertEquals("You asked for 2:00 PM. You'll be notified when the CCI CS Office answers.", addedText(asked, null))
        val timed = RunningOfficeDto(5, office, state = "way", walkInTime = WalkInTimeDto(start = "$day1 10:30:00", keptUntil = "$day1 10:45:00"))
        assertEquals("Your time is 10:30 AM, kept until 10:45 AM.", addedText(timed, null))
        val wait = RunningOfficeDto(5, office, state = "way")
        assertEquals("You have no sure time, so you may wait.", addedText(wait, RunningVisitDto(nextId = 5)))
        assertEquals("It comes after your next office.", addedText(wait, RunningVisitDto(nextId = 4)))
    }
}
