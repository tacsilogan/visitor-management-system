package ph.edu.isatu.visitor.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.DirectionsWalk
import androidx.compose.material.icons.automirrored.rounded.ExitToApp
import androidx.compose.material.icons.rounded.Apartment
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.Place
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import ph.edu.isatu.visitor.navigation.GeoPoint
import ph.edu.isatu.visitor.navigation.OfficeDirections
import ph.edu.isatu.visitor.navigation.WayStep
import ph.edu.isatu.visitor.navigation.WayStepKind

/*
 * Going on from one office to the next (NEXT_STOP.md): the Next stop screen when a meeting is done
 * (one version for another building, one for the same building), and "Is your meeting over?" for
 * when the booked time ran out first, or the meeting ended before the office marked it done.
 */

/** How the meeting at the office just left ended. */
internal enum class MeetingEnd {
    /** The office pressed Mark meeting done. */
    OFFICE,
    /** The visitor said it was over; the office is reminded to mark it done. */
    VISITOR,
    /** Its booked time ran out, and the visitor said the meeting was over. */
    BOOKED_TIME,

    /** The visitor went on to the next office or site, which ended it by itself (ONE_VISIT.md). */
    MOVED,
}

/** What the Next stop screen shows. Distances come from the walkway planner, like the map's. */
internal data class NextStopInfo(
    /** The office whose meeting just ended. */
    val finishedOffice: String,
    val ended: MeetingEnd,
    /** "10:42 AM": when the office marked it done, or when its booked time ended; null when unknown. */
    val doneAt: String?,
    val next: OfficeDirections,
    /** Its time in one line, like "10:30 AM, kept until 10:45 AM"; null when it has none. */
    val time: String? = null,
    /** "Stop 2 of 3". */
    val stopLabel: String,
    /** Both offices are in one building: no walk outside. */
    val sameBuilding: Boolean,
    /** The building to come out of first, or null when there's no need (or it isn't known). */
    val leaveBuilding: String?,
    /** Along the walkways, or straight when [alongPaths] is false; null when either end has no pin. */
    val meters: Double?,
    val minutes: Int?,
    val alongPaths: Boolean,
    val sketch: TripSketchModel?,
    /** The site the next office is on, when it isn't the one the visitor is on (GATE_TYPES.md). */
    val otherSite: String? = null,
    /** "Your way" to the other site: out, across, in, the office (GateRules.yourWay). */
    val way: List<WayStep> = emptyList(),
    /** Why the way doesn't go by a nearer gate: "The Old Site Entrance is for coming in only." */
    val gateNote: String? = null,
)

/** A small drawing of the trip: the campus outline, the walkways, and the way (or a straight line). */
internal data class TripSketchModel(
    val boundary: List<GeoPoint>,
    val walkways: List<List<GeoPoint>>,
    val path: List<GeoPoint>?,
    val from: GeoPoint,
    val to: GeoPoint,
    val gates: List<GeoPoint>,
)

/** The sentence the screen says aloud when it opens, and again with Hear it again. */
internal fun NextStopInfo.spokenLine(distance: (Double) -> String): String = buildList {
    add(if (ended == MeetingEnd.OFFICE || ended == MeetingEnd.MOVED) "Meeting done. Next stop" else "Your next stop")
    add(": ${next.office}")
    val where = next.where
    if (where.isNotBlank()) add(", ${where.trimEnd('.')}")
    add(". ")
    when {
        sameBuilding -> add("It's in this building, so there's no need to go outside. ")
        meters != null && minutes != null && alongPaths -> add("About $minutes minutes on foot, ${distance(meters)}. ")
    }
    otherSite?.let { add("It's at the $it. ") }
    val out = way.firstOrNull { it.kind == WayStepKind.OUT }
    val comeIn = way.firstOrNull { it.kind == WayStepKind.IN }
    when {
        out != null && comeIn != null -> add("${out.title}, then ${comeIn.title.replaceFirstChar { it.lowercase() }}. ")
        out != null -> add("${out.title}. ")
        comeIn != null -> add("${comeIn.title}. ")
    }
    leaveBuilding?.let { add("First, go back out the main door of $it.") }
}.joinToString("").trim()

@Composable
internal fun NextStopScreen(
    info: NextStopInfo,
    distanceText: (Double) -> String,
    voiceOn: Boolean,
    onToggleVoice: () -> Unit,
    onHear: () -> Unit,
    onBack: () -> Unit,
    onStart: () -> Unit,
    onShowSteps: () -> Unit,
    onHere: () -> Unit,
) {
    val next = info.next
    Column(Modifier.fillMaxSize().background(AppBackground).navigationBarsPadding()) {
        InsideTopBar("Your visit", voiceOn, onToggleVoice, onBack)
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(start = 18.dp, end = 18.dp, top = 16.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // What just ended.
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(44.dp).background(IsatuGreen, CircleShape), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(26.dp))
                }
                Column {
                    Text(
                        if (info.ended == MeetingEnd.OFFICE || info.ended == MeetingEnd.MOVED) "MEETING DONE" else "MEETING OVER",
                        color = IsatuGreen,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.8.sp,
                    )
                    Text(info.finishedOffice, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = Ink)
                    Text(
                        when (info.ended) {
                            MeetingEnd.VISITOR -> "They'll be reminded to mark it done."
                            MeetingEnd.BOOKED_TIME ->
                                if (info.doneAt != null) "Its booked time ended at ${info.doneAt}." else "Its booked time ended."
                            MeetingEnd.MOVED -> if (info.doneAt != null) "Done at ${info.doneAt}." else "Done."
                            MeetingEnd.OFFICE ->
                                if (info.doneAt != null) "The office marked it done at ${info.doneAt}." else "The office marked it done."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MutedInk,
                    )
                }
            }

            // Where to go next.
            Surface(shape = RoundedCornerShape(20.dp), color = Color.White, shadowElevation = 2.dp, modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.border(1.dp, BorderSoft, RoundedCornerShape(20.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "NEXT STOP",
                            color = Color(0xFF6B4A00),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.6.sp,
                            modifier = Modifier.background(YellowSurface, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 3.dp),
                        )
                        Text(info.stopLabel, style = MaterialTheme.typography.bodySmall, color = MutedInk)
                        info.time?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = IsatuBlueDark, fontWeight = FontWeight.SemiBold) }
                    }
                    Column {
                        Text(next.office, fontSize = 24.sp, lineHeight = 30.sp, fontWeight = FontWeight.Bold, color = Ink)
                        next.where.takeIf { it.isNotBlank() }?.let {
                            Text(it, style = MaterialTheme.typography.bodyMedium, color = MutedInk)
                        }
                    }
                    info.otherSite?.let { site ->
                        Row(
                            Modifier.fillMaxWidth().background(BlueSurface, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 9.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Rounded.LocationOn, contentDescription = null, tint = IsatuBlueDark, modifier = Modifier.size(20.dp))
                            Text("At the $site", color = IsatuBlueDark, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, lineHeight = 19.sp)
                        }
                    }
                    if (info.sameBuilding) {
                        Row(
                            Modifier.fillMaxWidth().background(BlueSurface, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 9.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Rounded.Apartment, contentDescription = null, tint = IsatuBlueDark, modifier = Modifier.size(20.dp))
                            Text("In this building. No need to go outside.", color = IsatuBlueDark, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, lineHeight = 19.sp)
                        }
                    } else if (info.meters != null && info.minutes != null) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Figure(distanceText(info.meters), if (info.alongPaths) "walk along the paths" else "in a straight line", Modifier.weight(1f))
                            Figure("${info.minutes} min", "about, on foot", Modifier.weight(1f))
                        }
                    }
                    if (!info.sameBuilding) {
                        info.sketch?.let { TripSketch(it, next.office, Modifier.fillMaxWidth().height(170.dp)) }
                    }
                    if (info.way.isNotEmpty()) YourWay(info.way, distanceText)
                    if (next.message.isNotBlank() && info.sameBuilding) {
                        Text(
                            next.message,
                            style = MaterialTheme.typography.bodyMedium,
                            color = Color(0xFF4A3B0B),
                            modifier = Modifier.fillMaxWidth().background(YellowSurface, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 12.dp),
                        )
                    }
                }
            }

            // The first thing to do.
            val first = when {
                info.sameBuilding && next.hasSteps -> "The steps start from the building's main door. If you know the way from here, tap I'm here when you reach ${next.office}."
                info.sameBuilding -> "Tap I'm here when you reach ${next.office}, so they know."
                info.leaveBuilding != null -> "First, go back out the main door of ${info.leaveBuilding}. The map starts once you're outside."
                else -> null
            }
            first?.let {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top, modifier = Modifier.padding(horizontal = 2.dp)) {
                    Icon(Icons.AutoMirrored.Rounded.ExitToApp, contentDescription = null, tint = IsatuBlue, modifier = Modifier.size(20.dp).padding(top = 2.dp))
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = Color(0xFF334155))
                }
            }
            info.gateNote?.takeIf { !info.sameBuilding }?.let {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top, modifier = Modifier.padding(horizontal = 2.dp)) {
                    Icon(Icons.Rounded.Info, contentDescription = null, tint = IsatuBlue, modifier = Modifier.size(20.dp).padding(top = 2.dp))
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = Color(0xFF334155))
                }
            }
        }
        Column(
            Modifier.fillMaxWidth().background(Color.White).padding(start = 18.dp, end = 18.dp, top = 12.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            when {
                info.sameBuilding && next.hasSteps -> {
                    PrimaryButton("Show the steps", onShowSteps, Modifier.fillMaxWidth())
                    OutlinedButton(
                        onClick = onHere,
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                        shape = RoundedCornerShape(14.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = IsatuBlue),
                    ) { Text("I'm here", fontWeight = FontWeight.SemiBold) }
                }
                info.sameBuilding -> PrimaryButton("I'm here", onHere, Modifier.fillMaxWidth())
                else -> PrimaryButton("Start directions", onStart, Modifier.fillMaxWidth())
            }
            HearAgain(onHear, label = "Hear it again", modifier = Modifier.align(Alignment.CenterHorizontally))
        }
    }
}

/** "Your way": out of one site, across, into the other, then the office, one line each. */
@Composable
private fun YourWay(steps: List<WayStep>, distanceText: (Double) -> String) {
    Column {
        Text("YOUR WAY", color = MutedInk, fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp, modifier = Modifier.padding(bottom = 8.dp))
        steps.forEachIndexed { index, step ->
            val (background, tint) = when (step.kind) {
                WayStepKind.OUT -> Color(0xFFB54708) to Color.White
                WayStepKind.CROSS -> YellowSurface to Color(0xFF9A6700)
                WayStepKind.IN -> Color(0xFF0E7C66) to Color.White
                WayStepKind.ARRIVE -> IsatuBlue to Color.White
            }
            val icon = when (step.kind) {
                WayStepKind.OUT -> Icons.Rounded.ArrowUpward
                WayStepKind.CROSS -> Icons.AutoMirrored.Rounded.DirectionsWalk
                WayStepKind.IN -> Icons.Rounded.ArrowDownward
                WayStepKind.ARRIVE -> Icons.Rounded.Place
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.size(28.dp).background(background, CircleShape), contentAlignment = Alignment.Center) {
                        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(17.dp))
                    }
                    if (index < steps.lastIndex) Box(Modifier.width(2.dp).height(22.dp).background(BorderSoft))
                }
                Column(Modifier.weight(1f).padding(top = 3.dp)) {
                    Text(step.title, fontWeight = FontWeight.SemiBold, color = Ink, fontSize = 15.sp, lineHeight = 19.sp)
                    val detail = listOfNotNull(step.detail.takeIf { it.isNotBlank() }, step.meters?.let(distanceText)).joinToString(" · ")
                    if (detail.isNotBlank()) Text(detail, style = MaterialTheme.typography.bodySmall, color = MutedInk)
                }
            }
        }
    }
}

@Composable
private fun Figure(value: String, label: String, modifier: Modifier = Modifier) {
    Column(modifier.background(AppBackground, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 8.dp)) {
        Text(value, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Ink)
        Text(label, style = MaterialTheme.typography.bodySmall, color = MutedInk)
    }
}

/** The trip drawn small: north up, fitted around the way, with the campus outline and walkways behind it. */
@Composable
internal fun TripSketch(model: TripSketchModel, toName: String, modifier: Modifier = Modifier) {
    val description = if (model.path != null) "Small map of the way to $toName along the paths" else "Small map: $toName, in a straight line"
    Canvas(modifier.clip(RoundedCornerShape(14.dp)).background(Color(0xFFEEF0EB)).semantics { contentDescription = description }) {
        val focus = (model.path ?: listOf(model.from, model.to)) + listOf(model.from, model.to)
        val minLat = focus.minOf { it.latitude }
        val maxLat = focus.maxOf { it.latitude }
        val minLng = focus.minOf { it.longitude }
        val maxLng = focus.maxOf { it.longitude }
        val xScale = cos((minLat + maxLat) / 2 * PI / 180)
        val pad = 22.dp.toPx()
        // At least 60 m across, so a short trip isn't drawn huge.
        val minimumSpan = 60.0 / 111_195.0
        val spanX = max((maxLng - minLng) * xScale, minimumSpan)
        val spanY = max(maxLat - minLat, minimumSpan)
        val scale = min((size.width - 2 * pad) / spanX, (size.height - 2 * pad) / spanY)
        val centerLng = (minLng + maxLng) / 2
        val centerLat = (minLat + maxLat) / 2
        fun at(point: GeoPoint) = Offset(
            (size.width / 2 + (point.longitude - centerLng) * xScale * scale).toFloat(),
            (size.height / 2 - (point.latitude - centerLat) * scale).toFloat(),
        )
        fun line(points: List<GeoPoint>): Path = Path().apply {
            points.forEachIndexed { index, point -> at(point).let { if (index == 0) moveTo(it.x, it.y) else lineTo(it.x, it.y) } }
        }
        if (model.boundary.size >= 3) {
            val outline = line(model.boundary).apply { close() }
            drawPath(outline, Color(0xFFE6EBF2))
            drawPath(outline, IsatuBlue.copy(alpha = 0.7f), style = Stroke(width = 2.dp.toPx()))
        }
        model.walkways.forEach { walkway ->
            if (walkway.size >= 2) drawPath(line(walkway), Color(0xFFC9D2DE), style = Stroke(width = 3.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        val path = model.path
        if (path != null && path.size >= 2) {
            val way = line(path)
            drawPath(way, Color.White, style = Stroke(width = 9.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            drawPath(way, IsatuBlue, style = Stroke(width = 5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        } else {
            drawLine(
                Color(0xFF475467),
                at(model.from),
                at(model.to),
                strokeWidth = 3.dp.toPx(),
                cap = StrokeCap.Round,
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(2.dp.toPx(), 7.dp.toPx())),
            )
        }
        model.gates.forEach { gate -> dot(at(gate), 5.dp.toPx(), IsatuGreen) }
        dot(at(model.from), 7.dp.toPx(), IsatuBlue)
        dot(at(model.to), 8.dp.toPx(), Color(0xFFD92D20))
        drawCircle(Color.White, radius = 2.5.dp.toPx(), center = at(model.to))
    }
}

private fun DrawScope.dot(center: Offset, radius: Float, color: Color) {
    drawCircle(Color.White, radius = radius + 2.5.dp.toPx(), center = center)
    drawCircle(color, radius = radius, center = center)
}

/**
 * The line under "Is your meeting over?". [timeRanOut]: the server ended the stop at its booked
 * time; otherwise it is still going on there, before or after [bookedUntil] ([pastEnd]).
 * [bookedUntil] is null for a walk-in, which has no booked time to name.
 */
internal fun meetingOverReason(office: String, bookedUntil: String?, timeRanOut: Boolean, pastEnd: Boolean): String = when {
    timeRanOut && bookedUntil != null -> "Your booked time at $office ended at $bookedUntil."
    timeRanOut -> "The time set for your visit to $office has ended."
    bookedUntil != null && pastEnd -> "It was booked until $bookedUntil. $office hasn't marked it done yet."
    bookedUntil != null -> "It's booked until $bookedUntil. $office hasn't marked it done yet."
    else -> "$office hasn't marked it done yet."
}

/**
 * "Is your meeting over?" (NEXT_STOP.md): asked when the booked time is over, or when the visitor
 * taps Meeting over. Yes guides them on, and reminds the office when [remindsOffice] (the meeting
 * still goes on at the server); Not yet asks again a little later.
 */
@Composable
internal fun MeetingOverCard(
    office: String,
    reason: String,
    remindsOffice: Boolean,
    nextOffice: String,
    nextLine: String,
    nextNumber: Int,
    onYes: () -> Unit,
    onNotYet: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp),
        color = Color.White,
        shadowElevation = 14.dp,
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding()
                .padding(start = 18.dp, end = 18.dp, top = 20.dp, bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
                Box(Modifier.size(44.dp).background(YellowSurface, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.Schedule, contentDescription = null, tint = Color(0xFF9A6700))
                }
                Column(Modifier.weight(1f)) {
                    Text("Is your meeting over?", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, color = Ink)
                    Text(reason, style = MaterialTheme.typography.bodyMedium, color = MutedInk)
                }
            }
            Row(
                Modifier.fillMaxWidth().background(AppBackground, RoundedCornerShape(14.dp)).padding(horizontal = 12.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(28.dp).background(IsatuBlue, CircleShape), contentAlignment = Alignment.Center) {
                    Text("$nextNumber", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
                Column(Modifier.weight(1f)) {
                    Text(nextOffice, fontWeight = FontWeight.SemiBold, color = Ink)
                    if (nextLine.isNotBlank()) Text(nextLine, style = MaterialTheme.typography.bodySmall, color = MutedInk)
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                PrimaryButton("Yes, show the way to my next stop", onYes, Modifier.fillMaxWidth())
                TextButton(onClick = onNotYet, modifier = Modifier.fillMaxWidth()) {
                    Text("Not yet, I'm still in the meeting", fontWeight = FontWeight.SemiBold)
                }
            }
            if (remindsOffice) {
                Text(
                    "$office will be reminded to mark your meeting done.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MutedInk,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}
