package ph.edu.isatu.visitor.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.DirectionsWalk
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import ph.edu.isatu.visitor.data.BookingDayDto
import ph.edu.isatu.visitor.data.BookingOptionsData
import ph.edu.isatu.visitor.data.DayTimeDto
import ph.edu.isatu.visitor.data.OfficeDto
import ph.edu.isatu.visitor.data.PersonDto

/** What the steps can ask for. The screen itself changes nothing. */
class BookingActions(
    val answer: ((BookingDraft) -> BookingDraft) -> Unit = {},
    val goTo: ((BookingDraft) -> BookingDraft) -> Unit = {},
    val next: () -> Unit = {},
    val back: () -> Unit = {},
    val leave: () -> Unit = {},
    val retry: () -> Unit = {},
    /** "Add an office" to the visit on campus, in place of a new booking. */
    val addToVisit: (() -> Unit)? = null,
)

/** Book a visit, one question at a time. What was answered stays when the visitor leaves. */
@Composable
fun BookingScreen(state: VisitorUiState, flow: BookingFlow, onAddToVisit: () -> Unit) {
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            flow.refresh()
        }
    }
    BookingSteps(
        booking = state.booking,
        facts = state.bookingFacts(),
        actions = BookingActions(
            flow::answer, flow::goTo, flow::next, flow::back, flow::close, flow::retry,
            addToVisit = if (state.runningVisit?.canAdd == true) onAddToVisit else null,
        ),
    )
}

@Composable
internal fun BookingSteps(booking: BookingState, facts: BookingFacts, actions: BookingActions) {
    val draft = booking.draft
    BackHandler(onBack = actions.back)
    var choosingPeople by remember { mutableStateOf(false) }
    val steps = draft.steps(facts)
    val now = steps.indexOf(draft.step)
    Box(Modifier.fillMaxSize()) {
        Scaffold(
            modifier = if (choosingPeople) Modifier.clearAndSetSemantics {} else Modifier,
            containerColor = AppBackground,
            topBar = {
                Column {
                    NavyTopBar(
                        title = {
                            Text(
                                when {
                                    draft.editing -> "Change your answer"
                                    draft.adding && draft.step != BookingStep.CHECK -> "Add another office"
                                    else -> "Book a visit"
                                },
                                fontWeight = FontWeight.SemiBold,
                            )
                        },
                        onBack = actions.back,
                        actions = { IconButton(onClick = actions.leave) { Icon(Icons.Rounded.Close, contentDescription = "Close. Your answers are kept") } },
                        goldEdge = draft.editing,
                    )
                    if (!draft.editing) {
                        StepNames(steps.map { it.label }, now) { index -> actions.goTo { it.open(steps[index]) } }
                    }
                }
            },
            bottomBar = {
                StepButton(
                    text = when {
                        draft.step == BookingStep.CHECK -> if (draft.walkIn) "Get my pass" else "Send request"
                        draft.editing -> "Save"
                        else -> "Next"
                    },
                    ready = draft.problem().isBlank(),
                    busy = booking.busy,
                    error = draft.error,
                    onClick = actions.next,
                )
            },
        ) { padding ->
            AnimatedContent(
                targetState = draft.step to draft.index,
                transitionSpec = {
                    val forward = targetState.first.ordinal + targetState.second * 10 >= initialState.first.ordinal + initialState.second * 10
                    (slideInHorizontally { if (forward) it / 8 else -it / 8 } + fadeIn()) togetherWith fadeOut()
                },
                label = "step",
                modifier = Modifier.padding(padding),
            ) { (step, index) ->
                // The step sliding out keeps showing its own office.
                val shown = if (index in draft.offices.indices) draft.copy(step = step, index = index) else draft
                when (step) {
                    BookingStep.OFFICE -> OfficeStep(shown, facts, actions)
                    BookingStep.REASON -> StepPage(shown.notice) { item { ReasonStep(shown, facts, actions) } }
                    BookingStep.PERSON -> PersonStep(shown, facts, actions)
                    BookingStep.TIME -> StepPage(shown.notice) { item { TimeStep(shown, booking, facts, actions) } }
                    BookingStep.CHECK -> StepPage(shown.notice) { item { CheckStep(shown, facts, actions) { choosingPeople = true } } }
                }
            }
        }
        if (choosingPeople) {
            ChangePeopleSheet(
                initial = remember { draft.people.map { PersonDto(fullName = it.fullName, isAdult = it.isAdult, gateStatus = "expected") } },
                saving = false,
                error = null,
                note = "Add each person by the name on their ID. Only you need the app.",
                onSave = { people ->
                    actions.answer { it.copy(people = people) }
                    choosingPeople = false
                },
                onDismiss = { choosingPeople = false },
            )
        }
    }
}

@Composable
private fun StepPage(notice: String, content: LazyListScope.() -> Unit) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (notice.isNotBlank()) item { Note(notice, tone = NoteTone.AMBER) }
        content()
    }
}

/* ---- Office ---- */

/** Every office from A to Z. The search looks at offices, buildings and the people to visit. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun OfficeStep(draft: BookingDraft, facts: BookingFacts, actions: BookingActions) {
    val query = draft.query.trim()
    val letters = remember(facts.offices) { officesByLetter(facts.offices) }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var headerHeight by remember { mutableIntStateOf(0) }
    val banner = actions.addToVisit
    // Where each letter starts in the list: after the title, the note when there is one, and the search.
    val before = 2 + (if (banner != null) 1 else 0)
    val starts = remember(letters, before) { letters.values.runningFold(before) { sum, offices -> sum + offices.size + 1 } }
    LazyColumn(state = list, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 18.dp)) {
        item {
            Box(Modifier.padding(start = 18.dp, end = 18.dp, top = 18.dp)) {
                StepHeading(
                    if (draft.index > 0) "Which office is next?" else "Which office are you visiting?",
                    when {
                        draft.index == 0 -> null
                        draft.walkIn -> "You can walk in at these offices now."
                        else -> "On the same day as your first office, ${fullDay(draft.date)}."
                    },
                )
            }
        }
        if (banner != null) {
            item {
                Box(Modifier.padding(start = 18.dp, end = 18.dp, top = 12.dp)) {
                    Note("You're on campus now.", "Need another office today? Add it to this visit.") {
                        OutlinedButton(onClick = banner, colors = blueOutline(), modifier = Modifier.fillMaxWidth()) { Text("Add an office to this visit", fontWeight = FontWeight.SemiBold) }
                    }
                }
            }
        }
        stickyHeader {
            Column(
                Modifier.fillMaxWidth().background(AppBackground).onSizeChanged { headerHeight = it.height }.padding(start = 18.dp, end = 18.dp, top = 12.dp, bottom = 4.dp),
            ) {
                SearchBox("Search an office or a person", draft.query) { text -> actions.answer { it.copy(query = text) } }
                if (query.isBlank() && letters.size > 1) {
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = 4.dp)) {
                        letters.keys.forEachIndexed { i, letter ->
                            Box(
                                Modifier.width(44.dp).height(44.dp).clip(RoundedCornerShape(10.dp))
                                    .clickable(role = Role.Button, onClickLabel = "Go to $letter") { scope.launch { list.animateScrollToItem(starts[i], -headerHeight) } },
                                contentAlignment = Alignment.Center,
                            ) { Text(letter.toString(), color = IsatuBlue, fontWeight = FontWeight.Bold) }
                        }
                    }
                }
            }
        }
        if (query.isBlank()) {
            letters.forEach { (letter, offices) ->
                item { ListLabel(letter.toString()) }
                officeRows(offices, draft, actions)
            }
        } else {
            val offices = facts.offices.filter { officeMatches(it, query) }.sortedBy { it.name.lowercase() }
            val people = peopleMatching(facts.offices, query)
            if (offices.isNotEmpty()) {
                item { ListLabel("Offices") }
                officeRows(offices, draft, actions)
            }
            if (people.isNotEmpty()) {
                item { ListLabel("People") }
                itemsIndexed(people, key = { _, hit -> "person-${hit.second.id}" }) { index, (office, person) ->
                    Box(Modifier.padding(horizontal = 18.dp).rowInGroup(index, people.lastIndex)) {
                        OfficeRow(
                            name = person.name,
                            where = "${person.position}, ${office.name}",
                            selected = draft.current.personId == person.id,
                            onClick = { actions.answer { it.chooseOffice(office.code, person.id) } },
                            problem = draft.officeProblem(office),
                            status = when (person.status.state) { "in", "later" -> "In today"; "away" -> "Away"; else -> "Not in" },
                            statusColor = when (person.status.state) { "in", "later" -> IsatuGreen; "away" -> AmberInk; else -> MutedInk },
                        )
                    }
                }
            }
            if (offices.isEmpty() && people.isEmpty()) {
                item { Text("Nothing found. Try another word.", color = MutedInk, modifier = Modifier.padding(horizontal = 18.dp, vertical = 14.dp)) }
            }
        }
    }
}

@Composable
private fun ListLabel(text: String) {
    Text(
        text,
        color = IsatuBlueDark,
        fontWeight = FontWeight.Bold,
        style = MaterialTheme.typography.bodyMedium,
        modifier = Modifier.padding(start = 20.dp, top = 12.dp, bottom = 5.dp).semantics { heading() },
    )
}

private fun LazyListScope.officeRows(offices: List<OfficeDto>, draft: BookingDraft, actions: BookingActions) {
    itemsIndexed(offices, key = { _, office -> office.code }) { index, office ->
        val (status, color) = officeStatus(office)
        Box(Modifier.padding(horizontal = 18.dp).rowInGroup(index, offices.lastIndex)) {
            OfficeRow(
                name = office.name,
                where = office.location,
                selected = draft.current.officeCode == office.code,
                onClick = { actions.answer { it.chooseOffice(office.code) } },
                problem = draft.officeProblem(office),
                note = officeNote(office),
                status = status,
                statusColor = color,
            )
        }
    }
}

private fun officeStatus(office: OfficeDto): Pair<String, Color> = when (office.openStatus.state) {
    "open" -> "Open" to IsatuGreen
    "break", "paused" -> "Paused" to AmberInk
    "closed" -> "Closed" to MutedInk
    else -> "" to MutedInk
}

/** "Until 1:00 PM, Lunch break", or when a closed office opens. */
internal fun officeNote(office: OfficeDto): String = when (office.openStatus.state) {
    "break", "paused" -> listOfNotNull(office.openStatus.until?.let { "Until ${untilText(it)}" }, office.openStatus.label.ifBlank { null }).joinToString(", ")
    "closed" -> office.walkIn.line.takeIf { it.startsWith("Opens") }.orEmpty()
    else -> ""
}

private fun untilText(until: String): String {
    val end = serverDateTime(until) ?: return until
    return if (end.toLocalDate() == LocalDate.now(ManilaZone)) clockTime(end) else formatDayLabel(end.toLocalDate())
}

/* ---- Reason and person ---- */

@Composable
private fun ReasonStep(draft: BookingDraft, facts: BookingFacts, actions: BookingActions) {
    val answer = draft.current
    ReasonQuestion(
        officeName = facts.officeName(answer.officeCode),
        reason = answer.reason,
        need = answer.need,
        onReason = { reason -> actions.answer { draft -> draft.change { it.copy(reason = reason) } } },
        onNeed = { need -> actions.answer { draft -> draft.change { it.copy(need = need) } } },
    ) {
        if (answer.moreOpen || answer.more.isNotBlank()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("More details (optional)", fontWeight = FontWeight.SemiBold, color = Ink)
                OutlinedTextField(
                    value = answer.more,
                    onValueChange = { text -> actions.answer { draft -> draft.change { it.copy(more = text.take(3000)) } } },
                    minLines = 3,
                    shape = RoundedCornerShape(12.dp),
                    colors = OutlinedTextFieldDefaults.colors(focusedContainerColor = Color.White, unfocusedContainerColor = Color.White),
                    modifier = Modifier.fillMaxWidth().semantics { contentDescription = "More details, optional" },
                )
            }
        } else {
            TextButton(onClick = { actions.answer { draft -> draft.change { it.copy(moreOpen = true) } } }, contentPadding = PaddingValues(0.dp)) {
                Text("Add more details (optional)", fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/** Why a person can't be chosen for the day of the trip, or "". Without a day yet, anyone can. */
private fun notInOn(draft: BookingDraft, days: List<Int>, inToday: Boolean): String {
    if (draft.index == 0) return ""
    if (draft.walkIn) return if (inToday) "" else "Not in today"
    val day = runCatching { LocalDate.parse(draft.date) }.getOrNull() ?: return ""
    return if (day.dayOfWeek.value in days) "" else "Not in ${onDay(draft.date)}"
}

@Composable
private fun PersonStep(draft: BookingDraft, facts: BookingFacts, actions: BookingActions) {
    val people = facts.office(draft.current.officeCode)?.people.orEmpty()
    val query = draft.query.trim()
    StepPage(draft.notice) {
        item { StepHeading("Do you need to see a certain person?", "Optional. If not, just tap Next.") }
        if (people.size > 6) item { SearchBox("Search a name or position", draft.query) { text -> actions.answer { it.copy(query = text) } } }
        if (query.isBlank()) item { AnyoneChoice(draft.current.personId == null) { actions.answer { it.choosePerson(null) } } }
        val shown = people.filter { query.isBlank() || it.name.contains(query, true) || it.position.contains(query, true) }
        itemsIndexed(shown, key = { _, person -> person.id }) { _, person ->
            PersonChoice(person, draft.current.personId == person.id, notInOn(draft, person.days, person.isInToday)) { actions.answer { it.choosePerson(person.id) } }
        }
        if (shown.isEmpty() && query.isNotBlank()) item { Text("Nothing found. Try another word.", color = MutedInk) }
    }
}

/* ---- Time ---- */

private const val NOT_A_BOOKING = "A walk-in is not a booking. The office may be busy or closed when you arrive."

@Composable
private fun TimeStep(draft: BookingDraft, booking: BookingState, facts: BookingFacts, actions: BookingActions) {
    val answer = draft.current
    val options = facts.options(answer)
    val person = facts.person(answer)
    val office = facts.officeName(answer.officeCode)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (draft.index > 0) {
            StepHeading("What time at ${theOffice(office)}?", "${fullDay(draft.date)}, the same day as your first office. These times leave 10 minutes to walk between offices.")
        } else {
            StepHeading(if (person != null) "When do you want to see ${person.name}?" else "When do you want to come?")
        }
        booking.failed?.let { reason ->
            Note(reason, tone = NoteTone.AMBER) { OutlinedButton(onClick = actions.retry, colors = blueOutline(), modifier = Modifier.fillMaxWidth()) { Text("Try again", fontWeight = FontWeight.SemiBold) } }
        }
        if (options == null) {
            if (booking.failed == null) LoadingBlock("Checking free times…")
            return@Column
        }
        if (draft.index == 0) {
            WalkInChoice(draft, facts, options, actions)
            OptionCard(
                title = "Book a day and time",
                selected = draft.type == APPOINTMENT,
                onClick = { actions.answer { it.copy(type = APPOINTMENT, error = "") } },
                enabled = options.bookingBlocked == null,
                line = options.bookingBlocked ?: "A sure time, once the office approves it.",
                leading = { circle -> RoundIcon(Icons.Rounded.CalendarMonth, circle) },
            )
            if (draft.type == APPOINTMENT) DayChoice(draft, options, actions)
        }
        if (draft.type == APPOINTMENT) DayTimes(draft, facts, booking.failed != null, actions)
    }
}

/** "Now, as a walk-in": the next free time, or why there is none, and what that means. */
@Composable
private fun WalkInChoice(draft: BookingDraft, facts: BookingFacts, options: BookingOptionsData, actions: BookingActions) {
    val offer = options.walkIn
    val blocked = draft.walkInBlocked(facts)
    val start = offer.start
    OptionCard(
        title = "Now, as a walk-in",
        selected = draft.walkIn,
        onClick = { actions.answer { it.copy(type = WALK_IN, error = "") } },
        enabled = blocked == null,
        line = when {
            blocked != null -> "Not possible now. $blocked"
            start != null -> "Next free time: ${formatTimeOfDay(start)}"
            offer.why.isNotBlank() -> offer.why
            else -> "You get a time when the guard scans your pass."
        },
        lineColor = when {
            blocked != null -> MutedInk
            start != null -> IsatuGreen
            offer.why.isNotBlank() -> AmberInk
            else -> MutedInk
        },
        leading = { circle -> RoundIcon(Icons.AutoMirrored.Rounded.DirectionsWalk, circle) },
    )
    when {
        blocked != null -> {
            if (facts.visitRunning == null && offer.personBlocked) {
                TextButton(onClick = { actions.goTo { draft -> draft.choosePerson(null).copy(type = WALK_IN) } }, contentPadding = PaddingValues(0.dp)) {
                    Text("See anyone in the office now instead", fontWeight = FontWeight.SemiBold)
                }
            }
            actions.addToVisit?.let { add -> TextButton(onClick = add, contentPadding = PaddingValues(0.dp)) { Text("Add an office to this visit", fontWeight = FontWeight.SemiBold) } }
        }
        !draft.walkIn -> Unit
        start != null -> Note("Be at the gate by ${formatTimeOfDay(offer.keptUntil.orEmpty())} to keep ${formatTimeOfDay(start)}.", NOT_A_BOOKING)
        offer.why.isNotBlank() -> Note("You can still come, but you're not sure to be seen.", "You may wait, or the office may ask you to come back.", NoteTone.AMBER) {
            options.nextToday?.takeIf { options.bookingBlocked == null }?.let { later ->
                OutlinedButton(
                    onClick = { actions.answer { it.copy(type = APPOINTMENT).chooseDay(later.take(10)).change { answer -> answer.copy(start = later) } } },
                    colors = blueOutline(),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Book ${formatTimeOfDay(later)} instead", fontWeight = FontWeight.SemiBold) }
            }
        }
        else -> Note("Your last walk-in wasn't used, so no time is kept yet.", NOT_A_BOOKING)
    }
}

/** The next days with their free times, and the whole month behind a link. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DayChoice(draft: BookingDraft, options: BookingOptionsData, actions: BookingActions) {
    var month by remember { mutableStateOf(false) }
    val days = stripDays(options, draft.date)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        Text(monthName(draft.date.ifBlank { days.firstOrNull()?.date.orEmpty() }), fontWeight = FontWeight.SemiBold, color = Ink)
        TextButton(onClick = { month = true }) { Text("See the whole month", fontWeight = FontWeight.SemiBold) }
    }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        days.forEach { day -> DayButton(day, day.date == draft.date) { actions.answer { it.chooseDay(day.date) } } }
    }
    if (month) {
        val free = remember(options) { options.days.filter { it.free > 0 }.map { it.date }.toSet() }
        val picker = rememberDatePickerState(
            initialSelectedDateMillis = utcMillis(draft.date),
            selectableDates = remember(free) {
                object : SelectableDates {
                    override fun isSelectableDate(utcTimeMillis: Long) = utcDate(utcTimeMillis) in free
                    override fun isSelectableYear(year: Int) = free.any { it.startsWith("$year-") }
                }
            },
        )
        DatePickerDialog(
            onDismissRequest = { month = false },
            confirmButton = {
                TextButton(enabled = picker.selectedDateMillis != null, onClick = {
                    picker.selectedDateMillis?.let { millis -> actions.answer { it.chooseDay(utcDate(millis)) } }
                    month = false
                }) { Text("Use this day") }
            },
            dismissButton = { TextButton(onClick = { month = false }) { Text("Cancel") } },
        ) {
            DatePicker(
                picker,
                title = { Text("Only days with a free time can be chosen.", modifier = Modifier.padding(start = 24.dp, end = 12.dp, top = 16.dp), color = MutedInk) },
                showModeToggle = false,
            )
        }
    }
}

private fun utcMillis(date: String): Long? = runCatching { LocalDate.parse(date).atStartOfDay(ZoneId.of("UTC")).toInstant().toEpochMilli() }.getOrNull()
private fun utcDate(millis: Long): String = Instant.ofEpochMilli(millis).atZone(ZoneId.of("UTC")).toLocalDate().toString()
private fun monthName(date: String): String = runCatching { LocalDate.parse(date).format(DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US)) }.getOrDefault("")

@Composable
private fun DayButton(day: BookingDayDto, selected: Boolean, onClick: () -> Unit) {
    val date = LocalDate.parse(day.date)
    val open = day.free > 0
    val shape = RoundedCornerShape(13.dp)
    val ink = if (selected && open) Color.White else if (open) Ink else MutedInk
    val name = if (date == LocalDate.now(ManilaZone)) "Today" else date.format(DateTimeFormatter.ofPattern("EEE", Locale.US))
    Column(
        Modifier
            .clip(shape)
            .background(if (selected && open) IsatuBlueDark else if (open) Color.White else Color(0xFFEDF0F4))
            .border(1.5.dp, if (selected && open) IsatuBlueDark else BorderSoft, shape)
            .selectable(selected = selected, enabled = open, role = Role.RadioButton, onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = fullDay(day.date) + if (open) "" else ", ${day.why}" }
            .size(width = 60.dp, height = 72.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(name, fontSize = 12.5.sp, lineHeight = 16.sp, color = if (selected && open) Color.White else MutedInk)
        Text(date.dayOfMonth.toString(), fontSize = if (open) 18.sp else 15.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, color = ink)
        if (!open) Text(day.why, fontSize = 12.sp, lineHeight = 14.sp, color = MutedInk)
    }
}

@Composable
private fun DayTimes(draft: BookingDraft, facts: BookingFacts, failed: Boolean, actions: BookingActions) {
    val times = draft.times(facts)
    val person = facts.person(draft.current)
    when {
        draft.date.isBlank() -> Note("No free time in the next 6 months.", if (person != null) "Go back and choose another person." else "", NoteTone.AMBER)
        times == null -> if (!failed) LoadingBlock("Checking free times…")
        times.none { it.free } -> Note("No free time ${onDay(draft.date)}.", if (draft.index == 0) "Choose another day." else "", NoteTone.AMBER) {
            if (draft.index > 0) {
                TextButton(onClick = { actions.goTo { it.edit(0, BookingStep.TIME) } }, contentPadding = PaddingValues(0.dp)) { Text("Change the day of the trip", fontWeight = FontWeight.SemiBold) }
            }
        }
        else -> {
            TimeGrid(times.map { TimeChoice(it.scheduledStartAt, it.free) }, draft.current.start) { picked ->
                times.firstOrNull { it.scheduledStartAt == picked.start }?.let { time: DayTimeDto -> actions.answer { it.chooseTime(time) } }
            }
            facts.alsoBooked(draft.current)?.let { Note(alsoBookedText(it), "You can still book this one.", NoteTone.AMBER) }
        }
    }
}

/* ---- Check ---- */

/** "First office", "Second office", "Third office". */
internal fun officeNumber(position: Int): String = listOf("First", "Second", "Third").getOrElse(position) { "Next" } + " office"

@Composable
private fun CheckStep(draft: BookingDraft, facts: BookingFacts, actions: BookingActions, onPeople: () -> Unit) {
    val many = draft.offices.size > 1
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        StepHeading("Check your visit", "Nothing is sent yet. You can still change anything.")
        draft.inOrder().forEachIndexed { position, (index, answer) ->
            val office = facts.office(answer.officeCode)
            val person = facts.person(answer)
            val change = { step: BookingStep -> { actions.goTo { it.edit(index, step) } } }
            Slip(
                title = if (many) officeNumber(position) else "",
                onRemove = if (many) ({ actions.answer { it.removeOffice(index) } }) else null,
            ) {
                SlipRow("Office", office?.name.orEmpty(), office?.location.orEmpty(), first = true, action = "Change", onAction = change(BookingStep.OFFICE))
                SlipRow("Reason", answer.reason, answer.need.trim(), action = "Change", onAction = change(BookingStep.REASON))
                SlipRow(
                    "Person",
                    person?.name ?: "Anyone in the office",
                    person?.position ?: if (answer.reason == DOCUMENT_REQUEST) "You don't need a certain person for a document" else "",
                    action = if (office?.people.isNullOrEmpty()) "" else "Change",
                    onAction = change(BookingStep.PERSON),
                )
                val (time, line) = when {
                    draft.walkIn && index > 0 -> "Walk-in, after the first office" to ""
                    draft.walkIn -> walkInLines(facts.options(answer))
                    else -> "${fullDay(draft.date)}, ${timeSpan(answer.start, answer.end)}" to facts.alsoBooked(answer)?.let(::alsoBookedText).orEmpty()
                }
                SlipRow(
                    "Time",
                    time,
                    line,
                    action = if (draft.walkIn && index > 0) "" else "Change",
                    onAction = change(BookingStep.TIME),
                    lineColor = if (draft.walkIn) MutedInk else AmberInk,
                )
            }
        }
        Slip {
            SlipRow(
                "Coming with you",
                if (draft.people.isEmpty()) "Just you" else peopleNamesText(draft.people.map { it.fullName to it.isAdult }),
                first = true,
                action = if (draft.people.isEmpty()) "Add" else "Change",
                onAction = onPeople,
            )
            if (draft.offices.size < TRIP_MAX_OFFICES) {
                SlipRow("Another office on this trip", if (many) "Up to $TRIP_MAX_OFFICES offices" else "Only this office", action = "Add", onAction = { actions.goTo { it.addOffice() } })
            }
        }
    }
}

/** "10:00 – 10:30 AM". */
internal fun timeSpan(start: String, end: String): String = formatVisitTime(start, end).substringAfterLast(", ")
