package ph.edu.isatu.visitor.ui

import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import ph.edu.isatu.visitor.data.AppointmentDto
import ph.edu.isatu.visitor.data.BookingDayDto
import ph.edu.isatu.visitor.data.BookingOptionsData
import ph.edu.isatu.visitor.data.DayTimeDto
import ph.edu.isatu.visitor.data.OfficeDto
import ph.edu.isatu.visitor.data.OfficePersonDto
import ph.edu.isatu.visitor.data.PersonRequest
import ph.edu.isatu.visitor.data.VisitStopRequest

/*
 * Booking a visit, one question at a time (PEOPLE_AND_WALKINS.md): the office, the reason, a person
 * when one is needed, the time, then a page to check everything. Only the rules are here, without a
 * screen, so they can be tested. BookingScreen.kt draws them.
 */

/** Up to this many offices in one trip (the server's rule). */
const val TRIP_MAX_OFFICES = 3

/** Minutes to walk from one office of a trip to the next (the server's VISIT_STOP_GAP_MINUTES). */
private const val STOP_GAP_MINUTES = 10L

const val WALK_IN = "walk_in"
const val APPOINTMENT = "appointment"
const val DOCUMENT_REQUEST = "Document Request"

/** The reasons to visit, each with an example of what to write. */
val visitReasons: List<Pair<String, String>> = listOf(
    "Academic Concern" to "Question about my grades",
    "Office Transaction" to "Submit my clearance form",
    "Technical Support" to "My portal account is locked",
    DOCUMENT_REQUEST to "Copy of my class schedule",
    "Official Business" to "Deliver a quotation",
    "Other" to "Look for a lost ID",
)

enum class BookingStep(val label: String) {
    OFFICE("Office"), REASON("Reason"), PERSON("Person"), TIME("Time"), CHECK("Check")
}

/** The answers for one office of the trip. */
data class DraftOffice(
    val officeCode: String = "",
    val reason: String = "",
    /** "Tell them in a few words". */
    val need: String = "",
    val more: String = "",
    val moreOpen: Boolean = false,
    /** Who to see; null for anyone in the office. */
    val personId: Long? = null,
    /** A document doesn't need a certain person, but the visitor asked for the question. */
    val wantsPerson: Boolean = false,
    /** The office changed, so the person has to be chosen again. */
    val askPersonAgain: Boolean = false,
    /** The chosen time, for a booking. */
    val start: String = "",
    val end: String = "",
)

data class BookingDraft(
    val offices: List<DraftOffice> = listOf(DraftOffice()),
    /** The office being answered. */
    val index: Int = 0,
    /** [WALK_IN] or [APPOINTMENT], for the whole trip; empty until chosen. */
    val type: String = "",
    /** The day of the trip, for a booking. */
    val date: String = "",
    val step: BookingStep = BookingStep.OFFICE,
    /** Who comes with the visitor (GROUP_VISITS.md). */
    val people: List<PersonRequest> = emptyList(),
    /** Set while an answer is changed, or an office added, from the Check page: what Back returns to. */
    val before: BookingDraft? = null,
    /** Another office is being added: its questions come one after the other. */
    val adding: Boolean = false,
    val error: String = "",
    /** Why a step opened again, like "The CCI IT has no free place at 10:00 AM. Choose another time." */
    val notice: String = "",
    val query: String = "",
) {
    val current: DraftOffice get() = offices[index]
    val walkIn: Boolean get() = type == WALK_IN

    /** Only one answer is being changed: Save goes back to the Check page. */
    val editing: Boolean get() = before != null && !adding

    /** Something was answered already, so leaving keeps it and Home offers to finish it. */
    val started: Boolean get() = offices.any { it.officeCode.isNotBlank() }
}

/** What the server said about the offices, the walk-in and the times, for the rules below. */
data class BookingFacts(
    val offices: List<OfficeDto> = emptyList(),
    /** The walk-in offer and the free days, by [whoKey]. */
    val options: Map<String, BookingOptionsData> = emptyMap(),
    /** The times of a day, by [dayKey]. */
    val times: Map<String, List<DayTimeDto>> = emptyMap(),
    /** Why there is no new walk-in while a visit is running, or null. */
    val visitRunning: String? = null,
    /** The visitor's other bookings that can still happen. */
    val booked: List<AppointmentDto> = emptyList(),
) {
    fun office(code: String): OfficeDto? = offices.firstOrNull { it.code == code }
    fun officeName(code: String): String = office(code)?.name ?: "office"
    fun person(answer: DraftOffice): OfficePersonDto? =
        answer.personId?.let { id -> office(answer.officeCode)?.people?.firstOrNull { it.id == id } }
    fun options(answer: DraftOffice): BookingOptionsData? = options[whoKey(answer)]
}

fun whoKey(officeCode: String, personId: Long?): String = "$officeCode|${personId ?: 0}"
fun whoKey(answer: DraftOffice): String = whoKey(answer.officeCode, answer.personId)
fun dayKey(answer: DraftOffice, date: String): String = "${whoKey(answer)}|$date"

/** The person question: only when the office lists people, and for a document only when asked for. */
fun DraftOffice.asksPerson(facts: BookingFacts): Boolean =
    facts.office(officeCode)?.people.orEmpty().isNotEmpty() && (reason != DOCUMENT_REQUEST || wantsPerson || personId != null)

/** The steps of the office being answered. The second office of a walk-in has no time to choose. */
fun BookingDraft.steps(facts: BookingFacts): List<BookingStep> = buildList {
    add(BookingStep.OFFICE)
    add(BookingStep.REASON)
    if (current.officeCode.isBlank() || current.asksPerson(facts)) add(BookingStep.PERSON)
    if (!(index > 0 && walkIn)) add(BookingStep.TIME)
    add(BookingStep.CHECK)
}

/** What is still missing on [step], in one sentence, or "". */
fun BookingDraft.problem(step: BookingStep = this.step): String = when {
    step == BookingStep.OFFICE && current.officeCode.isBlank() -> "Choose an office first."
    step == BookingStep.REASON && current.reason.isBlank() -> "Choose the closest reason first."
    step == BookingStep.REASON && current.need.trim().length < 3 -> "Write what you need, so the office can prepare."
    step == BookingStep.TIME && type.isBlank() -> "Choose one first."
    step == BookingStep.TIME && !walkIn && current.start.isBlank() -> "Choose a time first."
    else -> ""
}

fun BookingDraft.change(answer: (DraftOffice) -> DraftOffice): BookingDraft =
    copy(offices = offices.mapIndexed { i, office -> if (i == index) answer(office) else office }, error = "")

/** Another office: the person and the time belonged to the one before. */
fun BookingDraft.chooseOffice(code: String, personId: Long? = null): BookingDraft = change {
    when {
        it.officeCode == code && personId == null -> it
        it.officeCode == code -> it.copy(personId = personId, askPersonAgain = false)
        else -> it.copy(officeCode = code, personId = personId, wantsPerson = false, askPersonAgain = personId == null)
    }
}

fun BookingDraft.choosePerson(personId: Long?): BookingDraft = change { it.copy(personId = personId, askPersonAgain = false) }

/** Another day keeps the time of day of the other offices; whether they are free is checked again. */
fun BookingDraft.chooseDay(day: String): BookingDraft = if (day == date) this else copy(
    date = day,
    error = "",
    notice = "",
    offices = offices.mapIndexed { i, office ->
        when {
            office.start.isBlank() -> office
            i == index -> office.copy(start = "", end = "")
            else -> office.copy(start = day + office.start.drop(10), end = day + office.end.drop(10))
        }
    },
)

fun BookingDraft.chooseTime(time: DayTimeDto): BookingDraft =
    change { it.copy(start = time.scheduledStartAt, end = time.scheduledEndAt) }.copy(notice = "")

/** Whether two times of the server ("2027-03-04 09:00:00") share a moment. */
internal fun timesMeet(start: String, end: String, otherStart: String, otherEnd: String): Boolean =
    start.isNotBlank() && otherStart < end && otherEnd > start

/** The visitor's other booking at the time chosen for [answer], or null. Only a warning: they decide. */
fun BookingFacts.alsoBooked(answer: DraftOffice): AppointmentDto? =
    booked.firstOrNull { timesMeet(answer.start, answer.end, it.scheduledStartAt, it.scheduledEndAt) }

fun alsoBookedText(other: AppointmentDto): String =
    "You also have ${theOffice(other.office.name)} at ${formatTimeOfDay(other.scheduledStartAt)}."

/** Whether [time] leaves the walk to and from the other offices of the trip. */
private fun BookingDraft.leavesTheWalk(time: DayTimeDto, index: Int): Boolean {
    val start = serverDateTime(time.scheduledStartAt) ?: return false
    val end = serverDateTime(time.scheduledEndAt) ?: return false
    return offices.withIndex().all { (i, other) ->
        val from = serverDateTime(other.start)
        val until = serverDateTime(other.end)
        i == index || from == null || until == null ||
            !start.isBefore(until.plusMinutes(STOP_GAP_MINUTES)) || !end.isAfter(from.minusMinutes(STOP_GAP_MINUTES))
    }
}

/** The times to show for an office of the trip on its day; null while they aren't loaded. */
fun BookingDraft.times(facts: BookingFacts, index: Int = this.index): List<DayTimeDto>? =
    facts.times[dayKey(offices[index], date)]?.filter { leavesTheWalk(it, index) }

/** Why a walk-in isn't possible at all, or null. The other offices of the trip must be open too. */
fun BookingDraft.walkInBlocked(facts: BookingFacts): String? {
    facts.visitRunning?.let { return it }
    offices.forEachIndexed { i, answer ->
        if (answer.officeCode.isBlank()) return@forEachIndexed
        if (i == 0) {
            facts.options(answer)?.walkIn?.blocked?.let { return it }
        } else {
            facts.office(answer.officeCode)?.walkIn?.blocked?.let { return it }
            facts.person(answer)?.takeIf { !it.isInToday }?.let { return "${it.name} is not in today." }
        }
    }
    return null
}

val OfficePersonDto.isInToday: Boolean get() = status.state == "in" || status.state == "later"

/** The days shown first: the next eight the office is open, and the chosen one. */
fun stripDays(options: BookingOptionsData, chosen: String): List<BookingDayDto> {
    val open = options.days.filter { it.why != "Closed" }
    val first = open.take(8)
    return if (chosen.isBlank() || first.any { it.date == chosen }) first else first + open.filter { it.date == chosen }
}

/** Opens a step, with nothing left over from the one before. */
fun BookingDraft.open(step: BookingStep, notice: String = ""): BookingDraft =
    copy(step = step, error = "", notice = notice, query = "")

/**
 * The time step's first answers, once its facts are there: booking when a walk-in isn't possible,
 * and the first day with a free time.
 */
fun BookingDraft.prepared(facts: BookingFacts): BookingDraft {
    if (index > 0) return this
    val options = facts.options(current) ?: return this
    val kind = when {
        type == APPOINTMENT || walkInBlocked(facts) == null -> type
        options.bookingBlocked == null -> APPOINTMENT
        else -> ""
    }
    val draft = copy(type = kind)
    if (kind != APPOINTMENT || options.days.any { it.date == date && it.free > 0 }) return draft
    val first = options.days.firstOrNull { it.free > 0 }?.date.orEmpty()
    return draft.chooseDay(first).change { it.copy(start = "", end = "") }.copy(error = error, notice = notice)
}

/** After a change, only the answers that no longer fit are dropped. The notice says why. */
fun BookingDraft.fixed(facts: BookingFacts): BookingDraft {
    if (walkIn) {
        val blocked = walkInBlocked(facts) ?: return this
        return copy(type = "", notice = "$blocked Choose another time.")
    }
    var why = ""
    val checked = offices.mapIndexed { i, answer ->
        if (answer.start.isBlank() || answer.officeCode.isBlank()) return@mapIndexed answer
        val times = times(facts, i) ?: return@mapIndexed answer
        val same = times.firstOrNull { it.free && it.scheduledStartAt == answer.start }
        if (same != null) return@mapIndexed answer.copy(end = same.scheduledEndAt)
        val clock = formatTimeOfDay(answer.start)
        val person = facts.person(answer)
        val day = facts.options(answer)?.days?.firstOrNull { it.date == date }
        why = when {
            person == null -> "${theOffice(facts.officeName(answer.officeCode)).replaceFirstChar(Char::uppercase)} has no free place at $clock"
            day?.why == "Away" || day?.why == "Not in" -> "${person.name} is not in ${onDay(date)}"
            else -> "${person.name} is not free at $clock"
        } + ". Choose another time."
        answer.copy(start = "", end = "")
    }
    return copy(offices = checked, notice = why.ifBlank { notice })
}

/** The first question still open, as the draft standing on it; null when all is answered. */
fun BookingDraft.firstOpen(facts: BookingFacts): BookingDraft? {
    offices.indices.forEach { i ->
        val at = copy(index = i)
        val open = listOf(BookingStep.OFFICE, BookingStep.REASON, BookingStep.PERSON, BookingStep.TIME).firstOrNull { step ->
            when (step) {
                BookingStep.PERSON -> at.current.askPersonAgain && at.current.asksPerson(facts)
                BookingStep.TIME -> !(i > 0 && walkIn) && at.problem(step).isNotBlank()
                else -> at.problem(step).isNotBlank()
            }
        }
        if (open != null) return at.open(open, if (open == BookingStep.TIME) notice else "")
    }
    return null
}

/** The step after this one, for the office being answered. */
fun BookingDraft.nextStep(facts: BookingFacts): BookingStep {
    val steps = steps(facts)
    return steps.getOrElse(steps.indexOf(step) + 1) { BookingStep.CHECK }
}

/** Where Back goes: the step before, the Check page an answer was changed from, or null to leave. */
fun BookingDraft.back(facts: BookingFacts): BookingDraft? {
    if (editing) return before
    val steps = steps(facts)
    return steps.getOrNull(steps.indexOf(step) - 1)?.let { open(it) } ?: before
}

/** Everything is answered: the Check page, which belongs to the whole trip. */
fun BookingDraft.checked(): BookingDraft = copy(index = 0, before = null, adding = false).open(BookingStep.CHECK)

/** "Change" beside an answer on the Check page. */
fun BookingDraft.edit(index: Int, step: BookingStep): BookingDraft {
    val from = copy(error = "", notice = "")
    val draft = from.copy(index = index, before = from, adding = false)
    return (if (step == BookingStep.PERSON) draft.change { it.copy(wantsPerson = true) } else draft).open(step)
}

/** "Another office on this trip": its questions start, and Back returns to the Check page. */
fun BookingDraft.addOffice(): BookingDraft {
    if (offices.size >= TRIP_MAX_OFFICES) return this
    val from = copy(error = "", notice = "")
    return from.copy(offices = offices + DraftOffice(), index = offices.size, before = from, adding = true).open(BookingStep.OFFICE)
}

fun BookingDraft.removeOffice(index: Int): BookingDraft {
    if (offices.size < 2) return this
    return copy(offices = offices.filterIndexed { i, _ -> i != index }, index = 0, error = "", notice = "")
}

/** The offices in the order they are visited. A walk-in goes in the order they were added. */
fun BookingDraft.inOrder(): List<IndexedValue<DraftOffice>> =
    offices.withIndex().toList().let { all -> if (walkIn) all else all.sortedBy { it.value.start } }

/** Why this office can't be chosen now, or "". */
fun BookingDraft.officeProblem(office: OfficeDto): String = when {
    offices.withIndex().any { (i, other) -> i != index && other.officeCode == office.code } -> "Already in this trip"
    !office.acceptingVisitors -> office.unavailableReason.ifBlank { "Not accepting visitors now" }
    index > 0 && walkIn -> office.walkIn.blocked.orEmpty()
    else -> ""
}

fun DraftOffice.toStop(walkIn: Boolean): VisitStopRequest = VisitStopRequest(
    officeCode = officeCode,
    purpose = reason,
    subject = need.trim(),
    additionalDetails = more.trim(),
    scheduledStartAt = if (walkIn) "" else start,
    scheduledEndAt = if (walkIn) "" else end,
    personId = personId,
)

/** An office and what opens with it in the search: its name, its place and its people. */
fun officeMatches(office: OfficeDto, query: String): Boolean =
    office.name.contains(query, ignoreCase = true) || office.location.contains(query, ignoreCase = true)

fun peopleMatching(offices: List<OfficeDto>, query: String): List<Pair<OfficeDto, OfficePersonDto>> = offices.flatMap { office ->
    office.people.filter { it.name.contains(query, ignoreCase = true) || it.position.contains(query, ignoreCase = true) }.map { office to it }
}

/** The offices from A to Z, under their first letter. */
fun officesByLetter(offices: List<OfficeDto>): Map<Char, List<OfficeDto>> =
    offices.sortedBy { it.name.lowercase() }.groupBy { it.name.trim().firstOrNull()?.uppercaseChar() ?: '#' }

/** "today", "tomorrow" or "on Thursday, Jan 7". */
fun onDay(date: String): String {
    val day = runCatching { LocalDate.parse(date) }.getOrNull() ?: return "that day"
    return when (val label = formatDayLabel(day)) {
        "Today" -> "today"
        "Tomorrow" -> "tomorrow"
        else -> "on " + day.dayOfWeek.getDisplayName(TextStyle.FULL, Locale.US) + label.drop(3)
    }
}

/** A walk-in's time on the Check page, and what to do for it. */
fun walkInLines(options: BookingOptionsData?): Pair<String, String> {
    val offer = options?.walkIn ?: return "Walk-in" to ""
    val start = offer.start
    return when {
        start != null -> "Walk-in, ${formatTimeOfDay(start)}" to "Be at the gate by ${formatTimeOfDay(offer.keptUntil.orEmpty())} to keep it."
        offer.why.isNotBlank() -> "Walk-in, no set time" to "${offer.why} You're not sure to be seen."
        else -> "Walk-in, no set time yet" to "You get one when the guard scans your pass."
    }
}

private val DayFormat = DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.US)

/** "Thursday, January 7". */
fun fullDay(date: String): String = runCatching { LocalDate.parse(date).format(DayFormat) }.getOrDefault(date)

/** Morning ends at noon. */
fun isMorning(time: DayTimeDto): Boolean = (serverDateTime(time.scheduledStartAt) ?: LocalDateTime.MIN).hour < 12
