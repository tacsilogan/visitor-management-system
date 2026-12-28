package ph.edu.isatu.visitor.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.delay
import ph.edu.isatu.visitor.data.AppointmentDto
import ph.edu.isatu.visitor.data.CampusMapData
import ph.edu.isatu.visitor.data.QrPassDto
import ph.edu.isatu.visitor.data.TrackingData
import ph.edu.isatu.visitor.data.WalkInTimeDto
import ph.edu.isatu.visitor.navigation.OfficeDirections
import ph.edu.isatu.visitor.navigation.toDirections
import ph.edu.isatu.visitor.service.VisitorTrackingService

@Composable
fun AppointmentDetailScreen(
    appointment: AppointmentDto,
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
    BackHandler(onBack = viewModel::closeAppointment)
    val context = LocalContext.current
    var showCancel by remember { mutableStateOf(false) }
    // Who's coming, until the guard checks the visitor in (GROUP_VISITS.md).
    var changingPeople by remember(appointment.id) { mutableStateOf(false) }
    val openChangePeople = {
        viewModel.clearPeopleError()
        changingPeople = true
    }
    var showDeclineProposal by remember { mutableStateOf(false) }
    val pendingProposal = appointment.rescheduleProposal?.takeIf { it.status == "pending" }
    // With a single suggested time there is nothing to choose: accept is one tap.
    var selectedSlotId by remember(pendingProposal?.id) {
        mutableLongStateOf(pendingProposal?.slots?.singleOrNull()?.id ?: 0L)
    }
    var locationPermissionMissing by remember(appointment.id) { mutableStateOf(false) }
    var resumingShare by remember(appointment.id) { mutableStateOf(false) }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { permissions ->
        if (permissions[Manifest.permission.ACCESS_FINE_LOCATION] == true) {
            VisitorTrackingService.start(context, appointment.id)
            locationPermissionMissing = false
        } else {
            locationPermissionMissing = true
        }
    }
    val requestTrackingPermissions = {
        val permissions = buildList {
            add(Manifest.permission.ACCESS_FINE_LOCATION)
            add(Manifest.permission.ACCESS_COARSE_LOCATION)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }.toTypedArray()
        permissionLauncher.launch(permissions)
    }

    LaunchedEffect(appointment.id, appointment.status) {
        if (appointment.status == "approved" && appointment.qrPass != null) {
            while (true) {
                delay(3_000)
                viewModel.pollSelectedAppointment(appointment.id)
            }
        }
        // The office may answer while the visitor is looking.
        if (appointment.status == "pending_approval") {
            while (true) {
                delay(15_000)
                viewModel.pollSelectedAppointment(appointment.id)
            }
        }

        if (appointment.status == "checked_in") {
            val preciseLocationGranted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_FINE_LOCATION,
            ) == PackageManager.PERMISSION_GRANTED
            if (preciseLocationGranted) {
                VisitorTrackingService.start(context, appointment.id)
                delay(1_500)
                viewModel.refreshTrackingSilently(appointment.id)
            } else {
                locationPermissionMissing = true
                val permissions = buildList {
                    add(Manifest.permission.ACCESS_FINE_LOCATION)
                    add(Manifest.permission.ACCESS_COARSE_LOCATION)
                    if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
                }.toTypedArray()
                permissionLauncher.launch(permissions)
            }
            while (true) {
                delay(10_000)
                viewModel.pollSelectedAppointment(appointment.id)
            }
        }
    }

    // The campus map: on opening, then every minute (an admin may move a pin). With a pass it is
    // loaded once ahead of the visit, for the directions and to keep them on the phone.
    LaunchedEffect(appointment.id, appointment.status == "checked_in", appointment.qrPass != null) {
        if (appointment.status != "checked_in") {
            if (appointment.qrPass != null) viewModel.loadCampusMap(appointment.id)
            return@LaunchedEffect
        }
        while (true) {
            viewModel.loadCampusMap(appointment.id)
            delay(60_000)
        }
    }
    LaunchedEffect(resumingShare) {
        if (resumingShare) {
            delay(2_000)
            viewModel.refreshTrackingSilently(appointment.id)
            delay(28_000)
            resumingShare = false
        }
    }

    if (appointment.status == "checked_in") {
        TrackingMapScreen(
            visit = CampusVisit(
                trackingAppointmentId = appointment.id,
                visitorName = appointment.visitor?.fullName.orEmpty().ifBlank { "Registered visitor" },
                reference = appointment.registrationCode,
                passPayload = appointment.qrPass?.let { pass -> pass.token.ifBlank { pass.payload } },
                checkedInAt = appointment.checkedInAt,
                appointment = appointment,
            ),
            campusMap = campusMap?.takeIf { it.appointmentId == appointment.id },
            sharing = sharingState(locationPermissionMissing, tracking, resumingShare),
            notice = notice,
            onDismissNotice = viewModel::clearBanner,
            onBack = viewModel::closeAppointment,
            onRequestLocationPermission = requestTrackingPermissions,
            onRefreshCampusMap = { viewModel.loadCampusMap(appointment.id) },
            onStopSharing = {
                resumingShare = false
                VisitorTrackingService.stop(context, appointment.id)
                viewModel.withdrawConsent(appointment.id)
            },
            onShareAgain = {
                viewModel.resumeSharing(appointment.id) {
                    VisitorTrackingService.start(context, appointment.id)
                    resumingShare = true
                }
            },
            onArrival = { stopId, method, distance, accuracy ->
                viewModel.reportArrival(appointment.id, stopId, method, distance, accuracy)
            },
            onAskForHelp = viewModel::askOfficeForHelp,
            onAddOffice = onAddOffice,
        )
        return
    }

    val directions = campusMap?.stops.orEmpty().firstOrNull { it.appointmentId == appointment.id }?.toDirections()
    var showDirections by remember(appointment.id) { mutableStateOf(false) }
    if (showDirections && directions != null) {
        DirectionsPreview(directions) { showDirections = false }
        return
    }

    val pass = appointment.qrPass
    val canCancel = appointment.status in listOf("pending_approval", "approved", "reschedule_proposed")
    Box(Modifier.fillMaxSize()) {
    val waiting = appointment.status == "pending_approval"
    DetailScaffold(
        if (justBooked || waiting) "Your visit" else if (pass != null) "Your pass" else "Visit details",
        viewModel::closeAppointment,
        bottomBar = {
            when {
                justBooked -> StepButton("Done", ready = true, busy = false, error = "", onClick = viewModel::closeAppointment)
                appointment.status == "rejected" -> StepButton("Choose another time", ready = true, busy = busy, error = "") { viewModel.bookAgain(appointment) }
            }
        },
    ) { outerModifier ->
        LazyColumn(
            modifier = outerModifier.fillMaxSize(),
            contentPadding = PaddingValues(18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // With a pass the screen is for the gate: the QR code first, everything else once.
            // It needs no refresh button, since it checks for the check-in scan every 3 seconds.
            if (pass != null) {
                passItems(
                    appointment, pass, busy, directions, { showDirections = true },
                    onCancel = if (canCancel) ({ showCancel = true }) else null,
                    onChangePeople = if (appointment.peopleEditable) openChangePeople else null,
                    justBooked = justBooked,
                )
                return@LazyColumn
            }
            if (waiting) {
                item { ResultHeading("Request sent", "You'll get a notification when ${theOffice(appointment.office.name)} answers.", Icons.Rounded.Check, IsatuGreen) }
            } else if (appointment.status == "rejected") {
                item { ResultHeading("The office declined", appointment.rejectionReason.ifBlank { "They can't meet you at that time." }, Icons.Rounded.Close, MaterialTheme.colorScheme.error) }
            } else {
                item {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(appointment.office.name, style = MaterialTheme.typography.headlineMedium)
                            appointment.registrationCode?.let { Text(it, color = MutedInk) }
                        }
                        IconButton(onClick = viewModel::refreshSelectedAppointment, enabled = !busy) {
                            Icon(Icons.Rounded.Refresh, "Refresh")
                        }
                    }
                }
                item { StatusPill(appointment.status) }
            }
            changedPersonNote(appointment)?.let { (name, rest) -> item { Note(name, rest, NoteTone.AMBER) } }
            if (appointment.status == "completed" && appointment.checkedInAt != null && appointment.visit == null) {
                item {
                    VisitSummaryCard(appointment.checkedInAt, appointment.completedAt, appointment.checkoutMethod)
                }
            }
            appointment.visit?.let { visit ->
                item {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = BlueSurface),
                        border = BorderStroke(1.dp, Color(0xFFBED6FA)),
                        shape = RoundedCornerShape(18.dp),
                    ) {
                        Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Stop ${visit.stopNumber} of ${visit.stopCount} in your visit", style = MaterialTheme.typography.titleMedium)
                            Text(
                                "One visitor pass covers every approved stop of visit ${visit.visitCode}.",
                                color = MutedInk,
                            )
                            PrimaryButton("Open visit pass", { viewModel.openVisit(visit.id) }, Modifier.fillMaxWidth(), !busy)
                        }
                    }
                }
            }
            item {
                Slip {
                    SlipRow("Office", appointment.office.name, first = true)
                    SlipRow("Person", appointment.person?.name ?: "Anyone in the office")
                    SlipRow("Time", visitTimeText(appointment))
                    SlipRow("Reason", appointment.purpose, appointment.subject)
                    if (appointment.additionalDetails.isNotBlank()) SlipRow("More details", appointment.additionalDetails)
                }
            }
            if (waiting) item { NextSteps(sentAt = appointment.createdAt, offices = 1) }
            if (appointment.people.isNotEmpty() || appointment.peopleEditable) {
                item { PeopleDetailsCard(appointment.people, appointment.peopleEditable, openChangePeople) }
            }
            if (appointment.rejectionReason.isNotBlank() && appointment.status != "rejected") {
                item {
                    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFFE8E6)), shape = RoundedCornerShape(16.dp)) {
                        Column(Modifier.padding(16.dp)) {
                            Text("Office response", fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.error)
                            Text(appointment.rejectionReason)
                        }
                    }
                }
            }
            pendingProposal?.let { proposal ->
                val singleSlot = proposal.slots.size == 1
                item {
                    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFFFFF8DB)), shape = RoundedCornerShape(18.dp)) {
                        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(
                                if (singleSlot) "The office suggested another time" else "The office suggested other times",
                                style = MaterialTheme.typography.titleLarge,
                            )
                            Text(proposal.reason, fontWeight = FontWeight.SemiBold)
                            if (proposal.message.isNotBlank()) Text(proposal.message, color = MutedInk)
                            proposal.responseDeadline?.let { Text("Respond by ${formatDateTime(it)}", color = MutedInk) }
                        }
                    }
                }
                items(proposal.slots, key = { it.id }) { slot ->
                    val selected = selectedSlotId == slot.id
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = if (selected) Color(0xFFDCEBFF) else Color.White),
                        border = BorderStroke(1.dp, if (selected) IsatuBlue else BorderSoft),
                    ) {
                        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            if (!singleSlot) RadioButton(selected, { selectedSlotId = slot.id })
                            Column(Modifier.padding(start = if (singleSlot) 6.dp else 0.dp)) {
                                Text(formatVisitDate(slot.scheduledStartAt), fontWeight = FontWeight.SemiBold)
                                Text(formatTimeSpan(slot.scheduledStartAt, slot.scheduledEndAt), color = MutedInk)
                            }
                        }
                    }
                }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        PrimaryButton(
                            if (singleSlot) "Accept suggested time" else "Accept selected time",
                            { viewModel.acceptProposedTime(proposal.id, selectedSlotId) },
                            Modifier.fillMaxWidth(),
                            !busy && selectedSlotId > 0,
                        )
                        OutlinedButton(
                            onClick = { showDeclineProposal = true },
                            modifier = Modifier.fillMaxWidth().height(52.dp),
                            enabled = !busy,
                        ) { Text(if (singleSlot) "This time doesn't work" else "None of these work") }
                    }
                }
            }
            if (canCancel) {
                item {
                    OutlinedButton(
                        onClick = { showCancel = true },
                        modifier = Modifier.fillMaxWidth().height(52.dp),
                        enabled = !busy,
                    ) {
                        Text(
                            if (appointment.visit != null) "Cancel this stop" else "Cancel visit",
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
            }
            item { Spacer(Modifier.height(18.dp)) }
        }
    }
    if (changingPeople) {
        ChangePeopleSheet(
            initial = appointment.people,
            saving = savingPeople,
            error = peopleError,
            onSave = { people -> viewModel.changePeople(appointment.id, null, people) { changingPeople = false } },
            onDismiss = { changingPeople = false },
        )
    }
    }

    if (showCancel) {
        CancelAppointmentDialog(
            stop = appointment.visit != null,
            walkIn = appointment.visitType == "walk_in",
            onDismiss = { showCancel = false },
            onConfirm = { reason ->
                viewModel.cancelAppointment(appointment.id, reason)
                showCancel = false
            },
        )
    }

    if (showDeclineProposal && pendingProposal != null) {
        AlertDialog(
            onDismissRequest = { showDeclineProposal = false },
            title = { Text("Choose your own time instead?") },
            text = {
                Text(
                    "This declines the suggested time${if (pendingProposal.slots.size == 1) "" else "s"}. " +
                        "Your other answers are kept, so you only choose a new time.",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    showDeclineProposal = false
                    viewModel.declineAndRebook(pendingProposal.id, appointment)
                }) { Text("Pick a new time") }
            },
            dismissButton = { TextButton(onClick = { showDeclineProposal = false }) { Text("Go back") } },
        )
    }
}

/** The pass screen of a single visit: the QR code first, the visit in one line, the rest folded. */
internal fun LazyListScope.passItems(
    appointment: AppointmentDto,
    pass: QrPassDto,
    busy: Boolean,
    directions: OfficeDirections?,
    onHowToFind: () -> Unit,
    onCancel: (() -> Unit)?,
    onChangePeople: (() -> Unit)? = null,
    justBooked: Boolean = false,
) {
    if (justBooked) {
        item { ResultHeading("Your pass is ready", "Show it with your valid ID at the gate before ${formatTimeOfDay(pass.validUntil)}.", Icons.Rounded.Check, IsatuGreen) }
    }
    if (appointment.visitType == "walk_in") item { WalkInTimeNote(appointment.walkInTime) }
    changedPersonNote(appointment)?.let { (name, rest) -> item { Note(name, rest, NoteTone.AMBER) } }
    item {
        PassCard(
            payload = pass.token.ifBlank { pass.payload },
            visitorName = appointment.visitor?.fullName.orEmpty().ifBlank { "Registered visitor" },
            reference = appointment.registrationCode,
            pass = pass,
            people = appointment.people,
            onChangePeople = onChangePeople,
        )
    }
    item { PassSummaryCard(appointment.office.name, visitTimeText(appointment), directions?.where.orEmpty(), onHowToFind.takeIf { directions?.hasSteps == true || directions?.message?.isNotBlank() == true }) }
    item {
        PassDetails(
            lines = buildList {
                add("Person" to (appointment.person?.name ?: "Anyone in the office"))
                add("Reason" to listOf(appointment.purpose, appointment.subject).filter(String::isNotBlank).joinToString(": "))
                if (appointment.additionalDetails.isNotBlank()) add("More details" to appointment.additionalDetails)
                add("The guard can scan it" to formatVisitTime(pass.validFrom, pass.validUntil))
            },
            note = "Keep your pass private: don't share screenshots.",
        )
    }
    onCancel?.let { cancel -> item { QuietCancelButton(if (appointment.visitType == "walk_in") "Cancel this walk-in" else "Cancel visit", !busy, cancel) } }
    item { Spacer(Modifier.height(18.dp)) }
}

private fun formatVisitDate(value: String): String = runCatching {
    val source = java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.US)
    val target = java.text.SimpleDateFormat("EEEE, MMM d, yyyy", java.util.Locale.US)
    target.format(requireNotNull(source.parse(value)))
}.getOrDefault(value)

/** The office gave the visit to someone else: "Maria Santos will meet you in place of Jose Ramirez." */
internal fun changedPersonNote(appointment: AppointmentDto): Pair<String, String>? {
    val person = appointment.person ?: return null
    val before = person.before?.takeIf { it.isNotBlank() } ?: return null
    return "${person.name.ifBlank { "Someone in the office" }} will meet you in place of $before." to "Your time stays the same."
}

/** The time of a walk-in on its pass: kept for a while, sure, or open to others again. */
@Composable
internal fun WalkInTimeNote(time: WalkInTimeDto?) {
    val start = time?.start
    val lost = time?.lost
    val later = "You can still come. You get the next free time at the gate, if there is one."
    when {
        start != null && time.sure -> Note("Your time is ${formatTimeOfDay(start)}.", tone = NoteTone.GOLD, icon = Icons.Rounded.Schedule)
        start != null -> Note(
            "Be at the gate by ${formatTimeOfDay(time.keptUntil.orEmpty())} to keep ${formatTimeOfDay(start)}.",
            "After that, others can take it.",
            NoteTone.GOLD,
            Icons.Rounded.Schedule,
        )
        lost != null -> Note("${formatTimeOfDay(lost)} is open to others again.", later, NoteTone.AMBER)
        else -> Note("You have no set time yet.", later, NoteTone.AMBER)
    }
}

/** After a request: what was done, what happens now, and what comes after. */
@Composable
internal fun NextSteps(sentAt: String, offices: Int) {
    val steps = listOf(
        "You sent the request" to formatDateTime(sentAt),
        (if (offices > 1) "Each office answers" else "The office answers") to "If the time doesn't work, they can suggest another.",
        "You get your pass" to "Show it at the gate with a valid ID.",
    )
    Column(Modifier.fillMaxWidth().padding(horizontal = 6.dp)) {
        steps.forEachIndexed { index, (title, line) ->
            Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(
                        Modifier.padding(top = 3.dp).size(18.dp)
                            .background(when (index) { 0 -> IsatuGreen; 1 -> IsatuYellow; else -> AppBackground }, CircleShape)
                            .border(2.5.dp, when (index) { 0 -> IsatuGreen; 1 -> IsatuYellow; else -> Color(0xFFA9B6C7) }, CircleShape),
                    )
                    if (index < steps.lastIndex) Box(Modifier.width(2.5.dp).weight(1f).background(Color(0xFFCFD8E4)))
                }
                Column(Modifier.padding(bottom = 14.dp)) {
                    Text(title, fontWeight = FontWeight.SemiBold, color = Ink)
                    if (line.isNotBlank()) Text(line, style = MaterialTheme.typography.bodyMedium, color = MutedInk)
                }
            }
        }
    }
}

/** Cancels a single visit, or one [stop] of a visit to several offices. */
@Composable
private fun CancelAppointmentDialog(stop: Boolean, walkIn: Boolean, onDismiss: () -> Unit, onConfirm: (String) -> Unit) {
    var reason by remember { mutableStateOf("") }
    val what = if (stop) "stop" else if (walkIn) "walk-in" else "visit"
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Cancel this $what?") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("The office is told, and the time opens to others.")
                OutlinedTextField(reason, { reason = it.take(500) }, label = { Text("Reason (optional)") }, minLines = 2)
            }
        },
        confirmButton = { TextButton(onClick = { onConfirm(reason) }) { Text("Cancel $what", color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Keep $what") } },
    )
}
