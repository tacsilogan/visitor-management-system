package ph.edu.isatu.visitor.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.HelpOutline
import androidx.compose.material.icons.rounded.Build
import androidx.compose.material.icons.rounded.Business
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.School
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Work
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ph.edu.isatu.visitor.data.OfficePersonDto

/*
 * The pieces of the step-by-step screens: Book a visit (BookingScreen.kt) and Add an office
 * (RunningVisit.kt). One question on each screen, and one button at the bottom.
 */

internal val AmberInk = Color(0xFF8A4B00)
private val AmberSurface = Color(0xFFFFF1DC)
private val GoldSurface = Color(0xFFFFF1C2)
private val GoldInk = Color(0xFF4A3A00)
private val GreenSurface = Color(0xFFDCFCE7)
private val OffSurface = Color(0xFFEDF0F4)
private val OffInk = Color(0xFF566174)

/** The step names on navy, under the title: gold under the ones done and the one now. */
@Composable
internal fun StepNames(names: List<String>, current: Int, onOpen: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth().background(IsatuBlueDark), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        names.forEachIndexed { index, name ->
            val done = index < current
            Column(
                Modifier
                    .weight(1f)
                    .selectable(selected = index == current, enabled = done, role = Role.Tab) { onOpen(index) }
                    .semantics { stateDescription = if (done) "Done" else if (index == current) "Now" else "Later" },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(Modifier.height(38.dp), contentAlignment = Alignment.Center) {
                    Text(
                        name,
                        color = if (index <= current) Color.White else OnNavyMuted,
                        fontWeight = if (index == current) FontWeight.Bold else FontWeight.Normal,
                        fontSize = 13.sp,
                        maxLines = 1,
                    )
                }
                Box(Modifier.fillMaxWidth().height(4.dp).background(if (index <= current) IsatuYellow else Color(0xFF2F619F)))
            }
        }
    }
}

/** The one button of a step, with what is missing above it. Grey until the question is answered. */
@Composable
internal fun StepButton(text: String, ready: Boolean, busy: Boolean, error: String, onClick: () -> Unit) {
    Surface(color = Color.White) {
        Column(Modifier.fillMaxWidth().imePadding().navigationBarsPadding()) {
            if (busy) LinearProgressIndicator(Modifier.fillMaxWidth(), color = IsatuYellow, trackColor = BorderSoft) else HorizontalDivider(color = BorderSoft)
            Column(Modifier.padding(horizontal = 18.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (error.isNotBlank()) {
                    Text(
                        error,
                        color = MaterialTheme.colorScheme.error,
                        fontWeight = FontWeight.SemiBold,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
                Button(
                    onClick = onClick,
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().height(52.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (ready) IsatuBlue else Color(0xFFD9E1EC),
                        contentColor = if (ready) Color.White else Color(0xFF44546A),
                    ),
                ) { Text(text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp) }
            }
        }
    }
}

enum class NoteTone { BLUE, GREEN, AMBER, GOLD }

/** A short note in a coloured box: [strong] first, then the rest. */
@Composable
internal fun Note(strong: String, rest: String = "", tone: NoteTone = NoteTone.BLUE, icon: ImageVector? = null, content: (@Composable ColumnScope.() -> Unit)? = null) {
    val (background, ink) = when (tone) {
        NoteTone.BLUE -> BlueSurface to IsatuBlueDark
        NoteTone.GREEN -> GreenSurface to Color(0xFF075C33)
        NoteTone.AMBER -> AmberSurface to AmberInk
        NoteTone.GOLD -> GoldSurface to GoldInk
    }
    Column(
        Modifier.fillMaxWidth().background(background, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 11.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            icon?.let { Icon(it, contentDescription = null, tint = ink, modifier = Modifier.size(20.dp)) }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (strong.isNotBlank()) Text(strong, color = ink, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                if (rest.isNotBlank()) Text(rest, color = ink, style = MaterialTheme.typography.bodyMedium)
            }
        }
        content?.invoke(this)
    }
}

/** The round mark at the end of a choice. */
@Composable
internal fun ChoiceMark(selected: Boolean) {
    Box(
        Modifier.size(24.dp).background(Color.White, CircleShape)
            .border(if (selected) 7.dp else 2.dp, if (selected) IsatuBlue else Color(0xFF94A2B5), CircleShape),
    )
}

/** One of a few choices as a card: a picture or initials (white behind them when chosen), a title, and a line under it. */
@Composable
internal fun OptionCard(
    title: String,
    selected: Boolean,
    onClick: () -> Unit,
    enabled: Boolean = true,
    line: String = "",
    lineColor: Color = MutedInk,
    second: String = "",
    secondColor: Color = MutedInk,
    leading: (@Composable (circle: Color) -> Unit)? = null,
) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(if (!enabled) OffSurface else if (selected) BlueSurface else Color.White)
            .border(if (selected) 2.dp else 1.5.dp, if (selected) IsatuBlue else BorderSoft, shape)
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .defaultMinSize(minHeight = 64.dp)
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        leading?.invoke(if (selected) Color.White else BlueSurface)
        Column(Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = if (enabled) Ink else OffInk)
            if (line.isNotBlank()) {
                Text(line, style = MaterialTheme.typography.bodySmall, color = if (enabled) lineColor else OffInk, fontWeight = weightOf(lineColor))
            }
            if (second.isNotBlank()) {
                Text(second, style = MaterialTheme.typography.bodySmall, color = if (enabled) secondColor else OffInk, fontWeight = weightOf(secondColor))
            }
        }
        if (enabled) ChoiceMark(selected) else Spacer(Modifier.size(24.dp))
    }
}

/** Coloured lines carry the news, so they are stronger. */
private fun weightOf(color: Color) = if (color == MutedInk) FontWeight.Normal else FontWeight.SemiBold

@Composable
internal fun RoundIcon(icon: ImageVector, circle: Color = BlueSurface) {
    Box(Modifier.size(42.dp).background(circle, CircleShape), contentAlignment = Alignment.Center) {
        Icon(icon, contentDescription = null, tint = IsatuBlue, modifier = Modifier.size(22.dp))
    }
}

/** A person to visit, in the person question and its sheet. [notIn] is why they can't be chosen, or "". */
@Composable
internal fun PersonChoice(person: OfficePersonDto, selected: Boolean, notIn: String, onClick: () -> Unit) {
    OptionCard(
        title = person.name,
        selected = selected,
        onClick = onClick,
        enabled = notIn.isBlank(),
        line = person.position,
        second = notIn.ifBlank { person.status.text },
        secondColor = when (person.status.state) {
            "in", "later" -> IsatuGreen
            "away" -> AmberInk
            else -> MutedInk
        },
        leading = { circle -> Initials(person.name, adult = true, circle) },
    )
}

@Composable
internal fun AnyoneChoice(selected: Boolean, onClick: () -> Unit) {
    OptionCard("Anyone in the office", selected, onClick, line = "Whoever is free will help you", leading = { circle -> RoundIcon(Icons.Rounded.Groups, circle) })
}

@Composable
internal fun SearchBox(label: String, value: String, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = value,
        onValueChange = { onChange(it.take(60)) },
        placeholder = { Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null, tint = MutedInk) },
        trailingIcon = if (value.isBlank()) null else ({ IconButton(onClick = { onChange("") }) { Icon(Icons.Rounded.Close, contentDescription = "Clear the search") } }),
        singleLine = true,
        shape = RoundedCornerShape(14.dp),
        colors = OutlinedTextFieldDefaults.colors(focusedContainerColor = Color.White, unfocusedContainerColor = Color.White, unfocusedBorderColor = BorderSoft),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
    )
}

/** An office in a list: its name, where it is, what to know, and [status] at the end. */
@Composable
internal fun OfficeRow(
    name: String,
    where: String,
    selected: Boolean,
    onClick: () -> Unit,
    problem: String = "",
    note: String = "",
    status: String = "",
    statusColor: Color = MutedInk,
) {
    val enabled = problem.isBlank()
    Row(
        Modifier
            .fillMaxWidth()
            .background(if (!enabled) OffSurface else if (selected) BlueSurface else Color.White)
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
            .defaultMinSize(minHeight = 60.dp)
            .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(name, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = if (enabled) Ink else OffInk)
            if (where.isNotBlank()) Text(where, style = MaterialTheme.typography.bodySmall, color = MutedInk)
            if (problem.isNotBlank()) {
                Text(problem, style = MaterialTheme.typography.bodySmall, color = OffInk)
            } else if (note.isNotBlank()) {
                Text(note, style = MaterialTheme.typography.bodySmall, color = AmberInk, fontWeight = FontWeight.SemiBold)
            }
        }
        if (status.isNotBlank() && enabled) Text(status, style = MaterialTheme.typography.bodySmall, color = statusColor, fontWeight = FontWeight.SemiBold)
        if (enabled) ChoiceMark(selected) else Spacer(Modifier.size(24.dp))
    }
}

/** Rows with one border around them all. */
internal fun Modifier.rowInGroup(index: Int, last: Int): Modifier {
    val top = if (index == 0) 14.dp else 0.dp
    val bottom = if (index == last) 14.dp else 0.dp
    val shape = RoundedCornerShape(topStart = top, topEnd = top, bottomStart = bottom, bottomEnd = bottom)
    return clip(shape).border(1.dp, BorderSoft, shape)
}

private val reasonIcons = listOf(
    Icons.Rounded.School, Icons.Rounded.Business, Icons.Rounded.Build, Icons.Rounded.Description, Icons.Rounded.Work, Icons.AutoMirrored.Rounded.HelpOutline,
)

/** "What do you need?": six reasons, and a few words about it. */
@Composable
internal fun ReasonQuestion(
    officeName: String,
    reason: String,
    need: String,
    onReason: (String) -> Unit,
    onNeed: (String) -> Unit,
    more: (@Composable () -> Unit)? = null,
) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        StepHeading("What do you need from ${theOffice(officeName)}?", "Pick the closest one.")
        Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
            visitReasons.withIndex().chunked(2).forEach { pair ->
                Row(horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                    pair.forEach { (index, item) ->
                        ReasonTile(item.first, reasonIcons[index], item.first == reason, Modifier.weight(1f)) { onReason(item.first) }
                    }
                }
            }
        }
        visitReasons.firstOrNull { it.first == reason }?.let { (_, example) ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Tell them in a few words", fontWeight = FontWeight.SemiBold, color = Ink)
                OutlinedTextField(
                    value = need,
                    onValueChange = { onNeed(it.take(150)) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    colors = OutlinedTextFieldDefaults.colors(focusedContainerColor = Color.White, unfocusedContainerColor = Color.White, unfocusedBorderColor = Color(0xFF94A2B5)),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Tell them in a few words" },
                )
                Text("Example: $example", style = MaterialTheme.typography.bodySmall, color = MutedInk)
            }
            more?.invoke()
        }
    }
}

@Composable
private fun ReasonTile(text: String, icon: ImageVector, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier
            .clip(shape)
            .background(if (selected) BlueSurface else Color.White)
            .border(if (selected) 2.dp else 1.5.dp, if (selected) IsatuBlue else BorderSoft, shape)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .height(62.dp)
            .padding(horizontal = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Icon(icon, contentDescription = null, tint = IsatuBlue, modifier = Modifier.size(22.dp))
        Text(text, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp, lineHeight = 17.sp, color = Ink)
    }
}

/** A time to tap, or a taken one. */
data class TimeChoice(val start: String, val free: Boolean)

/** Times under "Morning" and "Afternoon", four in a row. The taken ones stay, in grey. */
@Composable
internal fun TimeGrid(times: List<TimeChoice>, selected: String, onSelect: (TimeChoice) -> Unit) {
    val (morning, afternoon) = times.partition { (serverDateTime(it.start)?.hour ?: 0) < 12 }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        listOf("Morning" to morning, "Afternoon" to afternoon).forEach { (name, group) ->
            if (group.isEmpty()) return@forEach
            Text(name, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium, color = Ink)
            Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                group.chunked(4).forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        row.forEach { time -> TimeButton(time, time.start == selected && time.free, Modifier.weight(1f)) { onSelect(time) } }
                        repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun TimeButton(time: TimeChoice, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(11.dp)
    val full = formatTimeOfDay(time.start)
    Column(
        modifier
            .clip(shape)
            .background(if (!time.free) Color(0xFFE6EAF0) else if (selected) IsatuBlue else Color.White)
            .border(1.5.dp, if (selected) IsatuBlue else BorderSoft, shape)
            .selectable(selected = selected, enabled = time.free, role = Role.RadioButton, onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = if (time.free) full else "$full, taken" }
            .height(48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(full.dropLast(3), fontWeight = if (time.free) FontWeight.SemiBold else FontWeight.Normal, fontSize = 14.sp, lineHeight = 17.sp, color = if (!time.free) OffInk else if (selected) Color.White else Ink)
        if (!time.free) Text("Taken", fontSize = 11.5.sp, lineHeight = 14.sp, color = OffInk)
    }
}

/** A white card of answers. [title] names the office of a trip, with [onRemove] beside it. */
@Composable
internal fun Slip(title: String = "", onRemove: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    Surface(shape = RoundedCornerShape(16.dp), color = Color.White, border = BorderStroke(1.dp, BorderSoft)) {
        Column(Modifier.fillMaxWidth()) {
            if (title.isNotBlank()) {
                Row(
                    Modifier.fillMaxWidth().background(BlueSurface).defaultMinSize(minHeight = 46.dp).padding(start = 16.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(title, fontWeight = FontWeight.SemiBold, color = IsatuBlueDark, modifier = Modifier.weight(1f))
                    onRemove?.let { TextButton(onClick = it) { Text("Remove", fontWeight = FontWeight.SemiBold) } }
                }
            }
            content()
        }
    }
}

/** One answer: its name, what was chosen, a line about it, and [action] to change it. */
@Composable
internal fun SlipRow(
    label: String,
    value: String,
    line: String = "",
    first: Boolean = false,
    action: String = "",
    onAction: () -> Unit = {},
    lineColor: Color = MutedInk,
) {
    if (!first) HorizontalDivider(color = BorderSoft)
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, top = 9.dp, bottom = 9.dp, end = if (action.isBlank()) 16.dp else 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(Modifier.weight(1f)) {
            if (label.isNotBlank()) Text(label, style = MaterialTheme.typography.bodySmall, color = MutedInk)
            Text(value, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, color = Ink)
            if (line.isNotBlank()) Text(line, style = MaterialTheme.typography.bodySmall, color = lineColor, fontWeight = weightOf(lineColor))
        }
        if (action.isNotBlank()) {
            TextButton(onClick = onAction, modifier = Modifier.semantics { contentDescription = "$action ${label.lowercase()}" }) {
                Text(action, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}
