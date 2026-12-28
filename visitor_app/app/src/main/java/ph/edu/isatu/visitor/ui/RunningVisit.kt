package ph.edu.isatu.visitor.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import ph.edu.isatu.visitor.data.LaterTimeDto
import ph.edu.isatu.visitor.data.RunningOfficeDto
import ph.edu.isatu.visitor.data.RunningVisitDto

/*
 * The visit on campus now (ONE_VISIT.md): its card on Home, "Your visit today" with every office,
 * and "Add an office", three questions and the result.
 */

/** What the Home card says about the visit on campus. */
internal data class RunningCard(
    val chip: String,
    val title: String,
    val text: String,
    /** "add" (Add an office), "way" (Show the way) or "pass" (Show pass). */
    val action: String,
)

internal fun runningCard(visit: RunningVisitDto): RunningCard {
    val here = visit.here
    val next = visit.next
    val later = visit.later
    val add = if (visit.canAdd) "add" else "way"
    val noGate = "No need to go back to the gate."
    return when {
        visit.pausedAt != null -> RunningCard(
            "Out for now",
            later?.let { "Your ${officeClock(it)} visit is kept" } ?: "Your visit is kept",
            listOfNotNull(later?.let { "${it.office.name}." }, "Show this same pass when you come back.").joinToString(" "),
            "pass",
        )
        next != null -> RunningCard(
            "Next office",
            next.office.name,
            if (next.walkInTime?.lost != null) "The kept time has passed. You can still go, but you may wait." else sentence(next.line),
            "way",
        )
        here != null -> RunningCard("On campus", "You're at ${theOffice(here.office.name)}", if (visit.canAdd) "Need another office after this? $noGate" else "", add)
        later != null -> RunningCard("On campus", "Next: ${later.office.name}, ${officeClock(later)}", if (visit.canAdd) "You can visit others before that. $noGate" else "", add)
        visit.canAdd -> RunningCard("On campus", "Need another office?", "Add it to this visit, or go home. $noGate", add)
        else -> RunningCard("On campus", "Your visit", "Show your pass at the gate when you leave.", add)
    }
}

private fun officeClock(office: RunningOfficeDto): String = formatTimeOfDay(office.scheduledStartAt)
private fun sentence(line: String): String = if (line.isBlank() || line.endsWith(".")) line else "$line."

/** What a stop's tag says, and its colour. */
internal fun stopTag(state: String): Pair<String, Color> = when (state) {
    "here" -> "Here" to IsatuGreen
    "way" -> "Next" to IsatuBlue
    "ask" -> "Waiting" to AmberInk
    "booked" -> "Approved" to IsatuGreen
    "done" -> "Done" to MutedInk
    else -> "" to MutedInk
}

/** The card on Home while the visitor is on campus, or out for now. */
@Composable
internal fun RunningVisitCard(visit: RunningVisitDto, onOpen: () -> Unit, onAdd: () -> Unit) {
    val card = runningCard(visit)
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 6.dp),
        shape = RoundedCornerShape(22.dp),
    ) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val amber = card.chip != "On campus"
            Box(Modifier.background(if (amber) Color(0xFFFFF4CC) else BlueSurface, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp)) {
                Text(card.chip, color = if (amber) Color(0xFF8A5A00) else IsatuBlueDark, style = MaterialTheme.typography.labelLarge)
            }
            Text(card.title, style = MaterialTheme.typography.titleLarge, color = Ink)
            if (card.text.isNotBlank()) Text(card.text, color = MutedInk, style = MaterialTheme.typography.bodyMedium)
            when (card.action) {
                "pass" -> PrimaryButton("Show my pass", onOpen, Modifier.fillMaxWidth(), icon = Icons.Rounded.QrCode2)
                "way" -> {
                    PrimaryButton(if (visit.next != null) "Show the way" else "Open map", onOpen, Modifier.fillMaxWidth(), icon = Icons.Rounded.Map)
                    if (visit.canAdd) SecondButton("Add an office", Icons.Rounded.Add, onAdd)
                }
                else -> {
                    PrimaryButton("Add an office", onAdd, Modifier.fillMaxWidth(), icon = Icons.Rounded.Add)
                    SecondButton("Open map", Icons.Rounded.Map, onOpen)
                }
            }
        }
    }
}

@Composable
private fun SecondButton(text: String, icon: ImageVector, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, colors = blueOutline(), modifier = Modifier.fillMaxWidth().height(50.dp), shape = RoundedCornerShape(14.dp), border = BorderStroke(1.5.dp, BorderSoft)) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(20.dp))
        Text(text, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp))
    }
}

/** "Your visit today": every office, where each stands, and Remove for the ones not started. */
@Composable
internal fun VisitTodayCard(offices: List<RunningOfficeDto>, onRemove: ((RunningOfficeDto) -> Unit)?) {
    Slip("Your visit today") {
        offices.forEachIndexed { index, office ->
            if (index > 0) HorizontalDivider(color = BorderSoft)
            val removable = onRemove != null && office.canRemove
            Row(
                Modifier.fillMaxWidth().padding(start = 16.dp, top = 9.dp, bottom = 9.dp, end = if (removable) 4.dp else 16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(office.office.name, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = Ink)
                    office.person?.let { Text(it.name, style = MaterialTheme.typography.bodySmall, color = Ink) }
                    if (office.line.isNotBlank()) Text(office.line, style = MaterialTheme.typography.bodySmall, color = MutedInk)
                }
                val (tag, color) = stopTag(office.state)
                Text(tag, color = color, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodySmall)
                if (removable) {
                    TextButton(onClick = { onRemove?.invoke(office) }, modifier = Modifier.semantics { contentDescription = "Remove ${office.office.name}" }) {
                        Text("Remove", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

/** "Remove the CCI CS Office?" */
@Composable
internal fun androidx.compose.foundation.layout.BoxScope.RemoveOfficeSheet(office: RunningOfficeDto, onRemove: () -> Unit, onDismiss: () -> Unit) {
    BottomSheetFrame("Remove ${theOffice(office.office.name)}?", onDismiss) {
        Text("Its time opens to others. The rest of your visit stays.", color = MutedInk)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(onClick = onDismiss, colors = blueOutline(), modifier = Modifier.weight(1f).height(50.dp), shape = RoundedCornerShape(14.dp)) { Text("Keep it", fontWeight = FontWeight.SemiBold) }
            androidx.compose.material3.Button(
                onClick = onRemove,
                modifier = Modifier.weight(1f).height(50.dp),
                shape = RoundedCornerShape(14.dp),
                colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
            ) { Text("Remove", fontWeight = FontWeight.SemiBold) }
        }
    }
}

class AddOfficeActions(
    val answer: ((AddOfficeState) -> AddOfficeState) -> Unit = {},
    val choosePerson: (Long?) -> Unit = {},
    val goTo: (AddStep) -> Unit = {},
    val next: () -> Unit = {},
    val back: () -> Unit = {},
    val close: () -> Unit = {},
    /** "Show the way", after adding the office to go to now. */
    val showWay: () -> Unit = {},
)

/** "Add an office", over Home or the map. */
@Composable
internal fun AddOfficeScreen(adding: AddOfficeState, visit: RunningVisitDto?, flow: AddOfficeFlow, onShowWay: () -> Unit) {
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            flow.load()
        }
    }
    AddOfficeSteps(
        adding,
        visit,
        AddOfficeActions(flow::answer, flow::choosePerson, flow::goTo, flow::next, flow::back, flow::close, onShowWay),
    )
}

@Composable
internal fun AddOfficeSteps(adding: AddOfficeState, visit: RunningVisitDto?, actions: AddOfficeActions) {
    BackHandler(onBack = actions.back)
    var choosingPerson by remember { mutableStateOf(false) }
    val added = adding.added
    if (added != null) {
        AddedScreen(added, visit, actions)
        return
    }
    val people = adding.choices?.people.orEmpty()
    Box(Modifier.fillMaxSize()) {
        Scaffold(
            modifier = if (choosingPerson) Modifier.clearAndSetSemantics {} else Modifier,
            containerColor = AppBackground,
            topBar = {
                Column {
                    NavyTopBar(
                        title = { Text("Add an office", fontWeight = FontWeight.SemiBold) },
                        onBack = actions.back,
                        actions = { IconButton(onClick = actions.close) { Icon(Icons.Rounded.Close, contentDescription = "Close") } },
                        goldEdge = false,
                    )
                    StepNames(AddStep.entries.map { it.label }, adding.step.ordinal) { actions.goTo(AddStep.entries[it]) }
                }
            },
            bottomBar = {
                StepButton(
                    text = if (adding.step != AddStep.TIME) "Next" else if (adding.how == "later") "Ask the office" else "Add to my visit",
                    ready = adding.problem().isBlank(),
                    busy = adding.busy,
                    error = adding.error,
                    onClick = actions.next,
                )
            },
        ) { padding ->
            LazyColumn(Modifier.fillMaxSize().padding(padding), contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                when (adding.step) {
                    AddStep.OFFICE -> {
                        item { StepHeading("Which office is next?") }
                        val offices = adding.offices
                        if (offices == null) {
                            if (adding.error.isBlank()) item { LoadingBlock("Checking the offices…") }
                        } else {
                            if (offices.size > 6) item { SearchBox("Search an office", adding.query) { text -> actions.answer { it.copy(query = text) } } }
                            val shown = offices.filter { it.name.contains(adding.query.trim(), ignoreCase = true) }.sortedBy { it.name.lowercase() }
                            item {
                                Column {
                                    shown.forEachIndexed { index, office ->
                                        if (index > 0) HorizontalDivider(color = BorderSoft)
                                        Box(Modifier.rowInGroup(index, shown.lastIndex)) {
                                            OfficeRow(
                                                name = office.name,
                                                where = if (office.pastGate) "${office.site}, past the gate" else office.site,
                                                selected = adding.office?.code == office.code,
                                                onClick = { actions.answer { if (it.office?.code == office.code) it else it.copy(office = office, personId = null, choices = null, how = "", start = "") } },
                                                problem = if (office.canAdd) "" else office.line,
                                                status = if (office.canAdd) office.line else "",
                                                statusColor = if (office.line == "Free now") IsatuGreen else AmberInk,
                                            )
                                        }
                                    }
                                }
                            }
                            if (shown.isEmpty()) item { Text(if (offices.isEmpty()) "No other office can take you today." else "No office found.", color = MutedInk) }
                        }
                    }
                    AddStep.REASON -> item {
                        ReasonQuestion(
                            officeName = adding.office?.name.orEmpty(),
                            reason = adding.reason,
                            need = adding.need,
                            onReason = { reason -> actions.answer { it.copy(reason = reason) } },
                            onNeed = { need -> actions.answer { it.copy(need = need) } },
                        )
                    }
                    AddStep.TIME -> item { WhenToGo(adding, visit, actions) { choosingPerson = true } }
                }
            }
        }
        if (choosingPerson) {
            BottomSheetFrame("Who do you want to see?", onDismiss = { choosingPerson = false }) {
                val pick = { id: Long? ->
                    choosingPerson = false
                    actions.choosePerson(id)
                }
                AnyoneChoice(adding.personId == null) { pick(null) }
                people.forEach { person -> PersonChoice(person, adding.personId == person.id, if (person.isInToday) "" else person.status.text.ifBlank { "Not in today" }) { pick(person.id) } }
            }
        }
    }
}

@Composable
private fun WhenToGo(adding: AddOfficeState, visit: RunningVisitDto?, actions: AddOfficeActions, onPerson: () -> Unit) {
    val name = adding.office?.name.orEmpty()
    val choices = adding.choices
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        StepHeading("When will you go to ${theOffice(name)}?")
        if (choices == null) {
            if (adding.error.isBlank()) LoadingBlock("Checking the times…")
            return@Column
        }
        choices.blocked?.let { Note(it, tone = NoteTone.AMBER) }
        // Only a later time is possible: why not now.
        if (choices.blocked == null && choices.why.isNotBlank() && choices.choices.none { it.how == "go" }) Note(choices.why, tone = NoteTone.AMBER)
        choices.choices.forEach { choice ->
            OptionCard(
                title = choice.title,
                selected = adding.how == choice.how,
                onClick = { actions.answer { it.copy(how = choice.how, start = "") } },
                line = choice.note,
                lineColor = if (choice.how == "wait") AmberInk else MutedInk,
            )
        }
        if (adding.how == "later") {
            TimeGrid(choices.laterTimes.map { TimeChoice(it.start, it.free) }, adding.start) { time -> actions.answer { it.copy(start = time.start) } }
            sameTime(adding.start, choices.laterTimes, visit)?.let { other ->
                Note("You also have ${theOffice(other.office.name)} at ${officeClock(other)}.", "You can still add this one.", NoteTone.AMBER)
            }
        }
        if (choices.people.isNotEmpty()) {
            val person = choices.people.firstOrNull { it.id == adding.personId }
            Slip { SlipRow("Who you want to see", person?.name ?: "Anyone in the office", person?.position.orEmpty(), first = true, action = "Change", onAction = onPerson) }
        }
    }
}

/** Another office of the visit booked over the same time: only a warning, the visitor decides. */
internal fun sameTime(start: String, times: List<LaterTimeDto>, visit: RunningVisitDto?): RunningOfficeDto? {
    val end = times.firstOrNull { it.start == start }?.end ?: return null
    return visit?.offices?.firstOrNull { it.state in setOf("booked", "ask") && it.visitType == "appointment" && timesMeet(start, end, it.scheduledStartAt, it.scheduledEndAt) }
}

/** The result of "Add an office". */
@Composable
private fun AddedScreen(added: RunningOfficeDto, visit: RunningVisitDto?, actions: AddOfficeActions) {
    val asked = added.state == "ask"
    val goNow = added.state == "way" && visit?.nextId == added.appointmentId
    Scaffold(
        containerColor = AppBackground,
        topBar = { NavyTopBar(title = { Text("Your visit", fontWeight = FontWeight.SemiBold) }, onBack = actions.close) },
        bottomBar = { StepButton(if (goNow) "Show the way" else "Done", ready = true, busy = false, error = "", onClick = if (goNow) actions.showWay else actions.close) },
    ) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding), contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            item {
                ResultHeading(
                    if (asked) "Request sent" else "Added to your visit",
                    addedText(added, visit),
                    if (asked) Icons.Rounded.Schedule else Icons.Rounded.Check,
                    if (asked) IsatuBlueDark else IsatuGreen,
                )
            }
            item {
                Note(
                    if (added.pastGate) "This office is at the ${added.site}. The guards let you through with the same pass." else "No new pass, and no need to go back to the gate.",
                    tone = NoteTone.GREEN,
                )
            }
            visit?.let { item { VisitTodayCard(it.offices, onRemove = null) } }
        }
    }
}

internal fun addedText(added: RunningOfficeDto, visit: RunningVisitDto?): String {
    val time = added.walkInTime
    return when {
        added.state == "ask" -> "You asked for ${officeClock(added)}. You'll be notified when ${theOffice(added.office.name)} answers."
        time?.start != null && time.keptUntil != null -> "Your time is ${formatTimeOfDay(time.start)}, kept until ${formatTimeOfDay(time.keptUntil)}."
        visit?.nextId != null && visit.nextId != added.appointmentId -> "It comes after your next office."
        else -> "You have no sure time, so you may wait."
    }
}

/** The mark, the news and a line about it, at the top of a result. */
@Composable
internal fun ResultHeading(title: String, text: String, icon: ImageVector, color: Color) {
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.size(66.dp).background(color, CircleShape), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = Color.White, modifier = Modifier.size(38.dp))
        }
        Text(title, style = MaterialTheme.typography.headlineMedium.copy(fontSize = 22.sp, lineHeight = 28.sp), color = IsatuBlueDark, textAlign = TextAlign.Center)
        if (text.isNotBlank()) Text(text, color = MutedInk, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
    }
}
