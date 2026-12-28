package ph.edu.isatu.visitor.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.HourglassTop
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.delay
import ph.edu.isatu.visitor.data.AppointmentDto
import ph.edu.isatu.visitor.data.CampusMapData
import ph.edu.isatu.visitor.data.TrackingData
import ph.edu.isatu.visitor.data.VisitDto
import ph.edu.isatu.visitor.navigation.toDirections
import ph.edu.isatu.visitor.service.VisitorTrackingService

/**
 * A multi-stop visit: one pass for the gate, and each office stop with its own status.
 * After check-in it becomes the campus map, tracking the whole visit.
 */
@Composable
fun VisitDetailScreen(
    visit: VisitDto,
    tracking: TrackingData?,
    busy: Boolean,
    viewModel: AppViewModel,
    campusMap: CampusMapData? = null,
    notice: String? = null,
    savingPeople: Boolean = false,
    peopleError: String? = null,
    /** Sent a moment ago: the screen says what happens next, with Done at the bottom. */
    justBooked: Boolean = false,
    /** Another office can be added to the visit on campus (ONE_VISIT.md). */
    onAddOffice: (() -> Unit)? = null,
) {
    BackHandler(onBack = viewModel::closeVisit)
    // Out for now: the pass, no map, and nothing is shared until the guard scans it again.
    val paused = visit.status == "checked_in" && visit.pausedAt != null
    val onCampus = visit.status == "checked_in" && !paused
    val context = LocalContext.current
    var showCancel by remember { mutableStateOf(false) }
    // Who's coming, on the visit's one pass, until the guard checks the visitor in (GROUP_VISITS.md).
    var changingPeople by remember(visit.id) { mutableStateOf(false) }
    val openChangePeople = {
        viewModel.clearPeopleError()
        changingPeople = true
    }
    val trackingAppointmentId = visit.trackingAppointmentId
    var resumingShare by remember(visit.id) { mutableStateOf(false) }
    var locationPermissionMissing by remember(visit.id) { mutableStateOf(false) }
    val permissions = remember {
        buildList {
            add(Manifest.permission.ACCESS_FINE_LOCATION)
            add(Manifest.permission.ACCESS_COARSE_LOCATION)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }.toTypedArray()
    }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        if (result[Manifest.permission.ACCESS_FINE_LOCATION] == true && trackingAppointmentId != null) {
            VisitorTrackingService.start(context, trackingAppointmentId)
            locationPermissionMissing = false
        } else {
            locationPermissionMissing = true
        }
    }

    LaunchedEffect(paused) {
        if (paused && trackingAppointmentId != null) VisitorTrackingService.pause(context)
    }
    LaunchedEffect(visit.id, visit.status, paused, visit.qrPass != null) {
        when (if (paused) "open" else visit.status) {
            "open" -> while (true) {
                // Poll quickly while the pass may be scanned at the gate; otherwise just
                // pick up office decisions.
                delay(if (visit.qrPass != null) 3_000 else 15_000)
                viewModel.pollSelectedVisit(visit.id)
            }
            "checked_in" -> {
                if (trackingAppointmentId != null) {
                    val granted = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.ACCESS_FINE_LOCATION,
                    ) == PackageManager.PERMISSION_GRANTED
                    if (granted) {
                        VisitorTrackingService.start(context, trackingAppointmentId)
                    } else {
                        locationPermissionMissing = true
                        permissionLauncher.launch(permissions)
                    }
                }
                while (true) {
                    delay(10_000)
                    viewModel.pollSelectedVisit(visit.id)
                }
            }
        }
    }

    // The campus map: on opening, whenever the current stop changes (an office marked its
    // meeting done), and every minute. With a pass it is loaded once ahead of the visit, for the
    // directions and to keep them on the phone.
    LaunchedEffect(trackingAppointmentId, onCampus, visit.currentStopId, visit.stops.size, visit.qrPass != null) {
        if (!onCampus || trackingAppointmentId == null) {
            if (visit.status == "open" && visit.qrPass != null) visit.stops.firstOrNull()?.let { viewModel.loadCampusMap(it.id) }
            return@LaunchedEffect
        }
        while (true) {
            viewModel.loadCampusMap(trackingAppointmentId)
            delay(60_000)
        }
    }
    LaunchedEffect(resumingShare) {
        if (resumingShare) {
            delay(2_000)
            viewModel.pollSelectedVisit(visit.id)
            delay(28_000)
            resumingShare = false
        }
    }

    if (onCampus && trackingAppointmentId != null) {
        val firstStop = visit.stops.firstOrNull()
        TrackingMapScreen(
            visit = CampusVisit(
                trackingAppointmentId = trackingAppointmentId,
                visitorName = firstStop?.visitor?.fullName.orEmpty().ifBlank { "Registered visitor" },
                reference = visit.visitCode,
                passPayload = visit.qrPass?.let { pass -> pass.token.ifBlank { pass.payload } },
                checkedInAt = visit.checkedInAt,
                stops = visit.stops,
                currentStopId = visit.currentStopId,
            ),
            campusMap = campusMap?.takeIf { it.appointmentId == trackingAppointmentId },
            sharing = sharingState(locationPermissionMissing, tracking, resumingShare),
            notice = notice,
            onDismissNotice = viewModel::clearBanner,
            onBack = viewModel::closeVisit,
            onRequestLocationPermission = { permissionLauncher.launch(permissions) },
            onRefreshCampusMap = { viewModel.loadCampusMap(trackingAppointmentId) },
            onStopSharing = {
                resumingShare = false
                VisitorTrackingService.stop(context, trackingAppointmentId)
                viewModel.withdrawConsent(trackingAppointmentId)
            },
            onShareAgain = {
                viewModel.resumeSharing(trackingAppointmentId) {
                    VisitorTrackingService.start(context, trackingAppointmentId)
                    resumingShare = true
                }
            },
            onArrival = { stopId, method, distance, accuracy ->
                viewModel.reportArrival(trackingAppointmentId, stopId, method, distance, accuracy)
            },
            onAskForHelp = viewModel::askOfficeForHelp,
            onMeetingOver = viewModel::reportMeetingOver,
            onAddOffice = onAddOffice,
        )
        return
    }

    val places = campusMap?.stops.orEmpty()
    var directionsFor by remember(visit.id) { mutableLongStateOf(0L) }
    places.firstOrNull { it.appointmentId == directionsFor }?.toDirections()?.let { directions ->
        DirectionsPreview(directions) { directionsFor = 0L }
        return
    }

    val pass = visit.qrPass
    Box(Modifier.fillMaxSize()) {
    val waiting = visit.status == "open" && pass == null && visit.stops.any { it.status == "pending_approval" }
    DetailScaffold(
        if (justBooked || waiting) "Your visit" else if (pass != null) "Your pass" else "Visit details",
        viewModel::closeVisit,
        bottomBar = { if (justBooked) StepButton("Done", ready = true, busy = false, error = "", onClick = viewModel::closeVisit) },
    ) { outerModifier ->
        LazyColumn(
            modifier = outerModifier.fillMaxSize(),
            contentPadding = PaddingValues(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            val firstStop = visit.stops.firstOrNull()
            if (paused) {
                val later = visit.stops.firstOrNull { it.state in setOf("booked", "ask") }
                item {
                    Note(
                        "Out for now. " + (later?.let { "Your ${formatTimeOfDay(it.scheduledStartAt)} visit is kept." } ?: "Your visit is kept."),
                        listOfNotNull(later?.let { "${it.office.name}." }, "Show this same pass when you come back.").joinToString(" "),
                        NoteTone.GOLD,
                        Icons.Rounded.Schedule,
                    )
                }
            } else if (pass != null && firstStop?.visitType == "walk_in") {
                if (justBooked) item { ResultHeading("Your pass is ready", "Show it with your valid ID at the gate before ${formatTimeOfDay(pass.validUntil)}.", Icons.Rounded.Check, IsatuGreen) }
                item { WalkInTimeNote(firstStop.walkInTime) }
            }
            visit.stops.mapNotNull(::changedPersonNote).forEach { (name, rest) -> item { Note(name, rest, NoteTone.AMBER) } }
            if (pass != null) {
                // One pass for every office, QR code first. The screen checks for the check-in
                // scan every 3 seconds, so it needs no refresh button.
                item {
                    PassCard(
                        payload = pass.token.ifBlank { pass.payload },
                        visitorName = visit.stops.firstOrNull()?.visitor?.fullName.orEmpty().ifBlank { "Registered visitor" },
                        reference = visit.visitCode,
                        pass = pass,
                        people = visit.people,
                        onChangePeople = if (visit.peopleEditable) openChangePeople else null,
                    )
                }
            } else if (waiting) {
                item { ResultHeading("Request sent", "You'll get a notification when each office answers.", Icons.Rounded.Check, IsatuGreen) }
            } else {
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Your visit", style = MaterialTheme.typography.headlineMedium)
                            Text("${visit.visitCode} • ${formatVisitDay(visit.visitDate)}", color = MutedInk)
                        }
                        IconButton(onClick = { viewModel.openVisit(visit.id) }, enabled = !busy) {
                            Icon(Icons.Rounded.Refresh, "Refresh")
                        }
                    }
                }
                item { VisitStatusPill(visit.status) }
                if (visit.status == "completed" && visit.checkedInAt != null) {
                    item { VisitSummaryCard(visit.checkedInAt, visit.completedAt, visit.checkoutMethod) }
                }
            }
            val actionStops = visit.stops.count { it.status == "reschedule_proposed" }
            if (visit.status == "open" && actionStops > 0) {
                item {
                    NoticeCard(
                        title = "An office suggested a different time",
                        body = "Open the highlighted stop to accept the suggested time or choose another one.",
                    )
                }
            }
            if (pass == null && (visit.people.isNotEmpty() || visit.peopleEditable)) {
                item { PeopleDetailsCard(visit.people, visit.peopleEditable, openChangePeople) }
            }
            item { Text(if (paused) "Your visit today" else "Your offices", style = MaterialTheme.typography.titleLarge, color = IsatuBlueDark) }
            itemsIndexed(visit.stops, key = { _, stop -> stop.id }) { index, stop ->
                val place = places.firstOrNull { it.appointmentId == stop.id }?.toDirections()
                VisitStopCard(
                    number = index + 1,
                    stop = stop,
                    where = place?.where.orEmpty(),
                    onHowToFind = if (place?.hasSteps == true || place?.message?.isNotBlank() == true) ({ directionsFor = stop.id }) else null,
                ) { viewModel.openAppointment(stop.id) }
            }
            if (pass != null) {
                item {
                    PassDetails(
                        lines = listOf("The guard can scan it" to formatVisitTime(pass.validFrom, pass.validUntil)),
                        note = "One scan is enough for every office. Keep your pass private: don't share screenshots.",
                    )
                }
            }
            if (waiting) item { NextSteps(sentAt = firstStop?.createdAt.orEmpty(), offices = visit.stops.size) }
            if (visit.status == "open") {
                item {
                    if (pass != null) {
                        QuietCancelButton("Cancel whole visit", !busy) { showCancel = true }
                    } else {
                        OutlinedButton(
                            onClick = { showCancel = true },
                            modifier = Modifier.fillMaxWidth().height(52.dp),
                            enabled = !busy,
                        ) { Text("Cancel whole visit", color = MaterialTheme.colorScheme.error) }
                    }
                }
            }
            item { Spacer(Modifier.height(18.dp)) }
        }
    }
    if (changingPeople) {
        ChangePeopleSheet(
            initial = visit.people,
            saving = savingPeople,
            error = peopleError,
            onSave = { people -> viewModel.changePeople(null, visit.id, people) { changingPeople = false } },
            onDismiss = { changingPeople = false },
        )
    }
    }

    if (showCancel) {
        var reason by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showCancel = false },
            title = { Text("Cancel this visit?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Every office on this visit will be notified and your times will be released.")
                    OutlinedTextField(reason, { reason = it.take(500) }, label = { Text("Reason (optional)") }, minLines = 2)
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    showCancel = false
                    viewModel.cancelVisit(visit.id, reason)
                }) { Text("Cancel visit", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { showCancel = false }) { Text("Keep visit") } },
        )
    }
}

@Composable
private fun VisitStatusPill(status: String) {
    val (background, foreground) = when (status) {
        "open", "checked_in" -> Color(0xFFDCFCE7) to IsatuGreen
        "closed" -> Color(0xFFFEE2E2) to Color(0xFFB42318)
        else -> Color(0xFFE8EEF7) to Color(0xFF475569)
    }
    Box(Modifier.background(background, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp)) {
        Text(visitStatusLabel(status), color = foreground, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
private fun NoticeCard(title: String, body: String) {
    Card(
        colors = CardDefaults.cardColors(containerColor = YellowSurface),
        border = BorderStroke(1.dp, Color(0xFFF4D86C)),
        shape = RoundedCornerShape(18.dp),
    ) {
        Row(Modifier.padding(18.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(Icons.Rounded.HourglassTop, contentDescription = null, tint = Color(0xFF9A6700))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium)
                Text(body, color = MutedInk)
            }
        }
    }
}

@Composable
private fun VisitStopCard(number: Int, stop: AppointmentDto, where: String, onHowToFind: (() -> Unit)?, onClick: () -> Unit) {
    val needsAction = stop.status == "reschedule_proposed"
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        colors = CardDefaults.cardColors(containerColor = if (needsAction) YellowSurface else Color.White),
        border = BorderStroke(1.dp, if (needsAction) Color(0xFFF4D86C) else BorderSoft),
        shape = RoundedCornerShape(16.dp),
    ) {
        Row(Modifier.padding(15.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(34.dp).clip(CircleShape).background(BlueSurface), contentAlignment = Alignment.Center) {
                Text("$number", color = IsatuBlue, fontWeight = FontWeight.SemiBold)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(stop.office.name, style = MaterialTheme.typography.titleMedium)
                Text(
                    when {
                        !stop.line.isNullOrBlank() -> stop.line
                        stop.visitType != "walk_in" -> formatTimeSpan(stop.scheduledStartAt, stop.scheduledEndAt)
                        number == 1 -> visitTimeText(stop)
                        else -> "Walk-in, after the first office"
                    },
                    color = MutedInk,
                    style = MaterialTheme.typography.bodyMedium,
                )
                stop.person?.let { Text(it.name, style = MaterialTheme.typography.bodyMedium, color = Ink) }
                Text(stop.subject, style = MaterialTheme.typography.bodySmall, color = MutedInk, maxLines = 1)
                if (where.isNotBlank()) Text(where, style = MaterialTheme.typography.bodySmall, color = MutedInk)
                StatusPill(stop.status)
                onHowToFind?.let { TextButton(onClick = it) { Text("How to find it", fontWeight = FontWeight.SemiBold) } }
            }
            Icon(Icons.Rounded.ChevronRight, contentDescription = "Open stop", tint = MutedInk)
        }
    }
}

private fun formatVisitDay(value: String): String = runCatching {
    java.time.LocalDate.parse(value).format(java.time.format.DateTimeFormatter.ofPattern("EEE, MMM d, yyyy", java.util.Locale.US))
}.getOrDefault(value)
