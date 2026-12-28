package ph.edu.isatu.visitor.ui

import android.content.Intent
import android.content.pm.PackageManager
import android.Manifest
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material.icons.rounded.LocationOn
import androidx.compose.material.icons.rounded.Map
import androidx.compose.material.icons.rounded.MarkEmailRead
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Security
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import java.text.SimpleDateFormat
import java.time.format.DateTimeFormatter
import java.time.LocalDateTime
import java.util.Locale
import kotlinx.coroutines.delay
import ph.edu.isatu.visitor.BuildConfig
import ph.edu.isatu.visitor.data.AppointmentDto
import ph.edu.isatu.visitor.data.AppReleaseData
import ph.edu.isatu.visitor.data.NotificationDto
import ph.edu.isatu.visitor.data.RunningOfficeDto
import ph.edu.isatu.visitor.data.RunningVisitDto
import ph.edu.isatu.visitor.data.UserDto
import ph.edu.isatu.visitor.data.VisitSummaryDto

private data class MainTab(val label: String, val icon: ImageVector)

private val tabs = listOf(
    MainTab("Home", Icons.Rounded.Home),
    MainTab("Visits", Icons.Rounded.CalendarMonth),
    MainTab("Book", Icons.Rounded.Add),
)

private const val BOOK_TAB = 2

private enum class HeaderScreen { Notifications, Profile }

/** The signed-in app, with "Add an office" over it, so a map underneath keeps its place. */
@Composable
fun MainShell(state: VisitorUiState, viewModel: AppViewModel) {
    val adding = state.adding
    Box(Modifier.fillMaxSize()) {
        Box(if (adding != null) Modifier.clearAndSetSemantics {} else Modifier) { SignedInScreens(state, viewModel) }
        if (adding != null) {
            AddOfficeScreen(adding, state.runningVisit, viewModel.addOffice, onShowWay = {
                viewModel.addOffice.close()
                viewModel.openRunningVisit()
            })
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SignedInScreens(state: VisitorUiState, viewModel: AppViewModel) {
    var selectedTab by remember { mutableIntStateOf(0) }
    var headerScreen by remember { mutableStateOf<HeaderScreen?>(null) }
    var noticeOpen by remember { mutableStateOf(false) }
    // Home › Your visit today › Remove.
    var removing by remember { mutableStateOf<RunningOfficeDto?>(null) }
    // Office decisions and suggested times arrive as notifications. Check whenever the
    // app returns to the foreground and every 30 seconds while it stays open.
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(lifecycleOwner) {
        lifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                viewModel.refreshNotifications()
                delay(30_000)
            }
        }
    }
    val openAddOffice = if (state.runningVisit?.canAdd == true) viewModel.addOffice::open else null
    state.selectedAppointment?.let { appointment ->
        AppointmentDetailScreen(appointment, state.tracking, state.busy, viewModel, state.campusMap, state.error ?: state.message, state.savingPeople, state.peopleError, state.justBooked, openAddOffice)
        return
    }
    state.selectedVisit?.let { visit ->
        VisitDetailScreen(visit, state.tracking, state.busy, viewModel, state.campusMap, state.error ?: state.message, state.savingPeople, state.peopleError, state.justBooked, openAddOffice)
        return
    }
    if (state.booking.open) {
        BookingScreen(state, viewModel.booking, onAddToVisit = {
            viewModel.booking.close()
            viewModel.addOffice.open()
        })
        return
    }
    if (noticeOpen) {
        TermsNoticeScreen("Back to profile") { noticeOpen = false }
        return
    }

    val deletion = state.accountDeletion
    Box(Modifier.fillMaxSize()) {
        Scaffold(
            // While a sheet is over the screen, TalkBack reads only that.
            modifier = if (deletion != null || removing != null) Modifier.clearAndSetSemantics {} else Modifier,
            containerColor = AppBackground,
            topBar = {
                MainTopBar(
                    unreadCount = state.unreadCount,
                    busy = state.busy,
                    // On Home the navy goes on into the greeting, and the gold edge comes under that.
                    goldEdge = !(headerScreen == null && selectedTab == 0),
                    onNotifications = {
                        headerScreen = HeaderScreen.Notifications
                        viewModel.refreshNotifications()
                    },
                    onProfile = { headerScreen = HeaderScreen.Profile },
                )
            },
            bottomBar = {
                MainBottomBar(selected = if (headerScreen == null) selectedTab else null) { index ->
                    // Book opens its steps over the whole screen; closing them comes back here.
                    if (index == BOOK_TAB) {
                        viewModel.booking.open()
                    } else {
                        selectedTab = index
                        headerScreen = null
                    }
                }
            },
        ) { innerPadding ->
            Column(Modifier.fillMaxSize().padding(innerPadding)) {
                if (state.error != null || state.message != null) {
                    Box(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                        MessageCard(
                            message = state.error ?: state.message.orEmpty(),
                            error = state.error != null,
                            onDismiss = viewModel::clearBanner,
                        )
                    }
                }
                when (headerScreen) {
                    HeaderScreen.Notifications -> NotificationsScreen(state.notifications, state.unreadCount, viewModel)
                    HeaderScreen.Profile -> ProfileScreen(state, viewModel, onOpenNotice = { noticeOpen = true })
                    null -> when (selectedTab) {
                        0 -> HomeScreen(
                            user = state.user,
                            appointments = state.appointments,
                            onOpenAppointment = viewModel::openAppointment,
                            onOpenVisit = viewModel::openVisit,
                            onBook = viewModel.booking::open,
                            appUpdate = state.appUpdate,
                            running = state.runningVisit,
                            onOpenRunning = viewModel::openRunningVisit,
                            onAddOffice = viewModel.addOffice::open,
                            onRemoveOffice = { removing = it },
                            unfinished = unfinishedBooking(state),
                            onStartOver = viewModel.booking::clear,
                        )
                        else -> AppointmentsScreen(state.appointments, viewModel::openAppointment, viewModel::openVisit, viewModel::refreshAll)
                    }
                }
            }
        }
        removing?.let { office ->
            RemoveOfficeSheet(
                office,
                onRemove = {
                    viewModel.addOffice.remove(office.appointmentId)
                    removing = null
                },
                onDismiss = { removing = null },
            )
        }
        when {
            deletion == null -> Unit
            deletion.onCampus -> OnCampusDeleteNotice(onDismiss = viewModel::closeAccountDeletion)
            else -> DeleteAccountSheet(
                upcoming = upcomingBookings(state.appointments),
                busy = deletion.busy,
                error = deletion.error,
                onDelete = viewModel::deleteAccount,
                onDismiss = viewModel::closeAccountDeletion,
            )
        }
    }
}

/** The bar over the tabs: the seal and the app's name, notifications, and the profile. */
@Composable
internal fun MainTopBar(
    unreadCount: Int,
    busy: Boolean,
    goldEdge: Boolean,
    onNotifications: () -> Unit,
    onProfile: () -> Unit,
) {
    Column {
        NavyTopBar(
            title = { PortalBrand(onNavy = true) },
            actions = {
                IconButton(onClick = onNotifications) {
                    BadgedBox(
                        badge = {
                            if (unreadCount > 0) {
                                Badge(containerColor = IsatuYellow, contentColor = IsatuBlueDark) {
                                    Text(unreadCount.coerceAtMost(99).toString(), fontWeight = FontWeight.Bold)
                                }
                            }
                        },
                    ) {
                        Icon(Icons.Rounded.Notifications, contentDescription = "Notifications")
                    }
                }
                IconButton(onClick = onProfile) {
                    Icon(Icons.Rounded.Person, contentDescription = "Profile")
                }
            },
            goldEdge = goldEdge,
        )
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth(), color = IsatuYellow, trackColor = IsatuBlueDark)
    }
}

/** Home, Visits and Book. The chosen tab sits on a gold pill. */
@Composable
internal fun MainBottomBar(selected: Int?, onSelect: (Int) -> Unit) {
    Column {
        HorizontalDivider(color = BorderSoft)
        NavigationBar(containerColor = Color.White, tonalElevation = 0.dp) {
            tabs.forEachIndexed { index, tab ->
                NavigationBarItem(
                    selected = selected == index,
                    onClick = { onSelect(index) },
                    icon = { Icon(tab.icon, contentDescription = tab.label) },
                    label = { Text(tab.label, fontWeight = if (selected == index) FontWeight.SemiBold else FontWeight.Normal) },
                    colors = NavigationBarItemDefaults.colors(
                        selectedIconColor = IsatuBlueDark,
                        selectedTextColor = IsatuBlueDark,
                        indicatorColor = IsatuYellow,
                        unselectedIconColor = MutedInk,
                        unselectedTextColor = MutedInk,
                    ),
                )
            }
        }
    }
}

@Composable
internal fun HomeScreen(
    user: UserDto?,
    appointments: List<AppointmentDto>,
    onOpenAppointment: (Long) -> Unit,
    onOpenVisit: (Long) -> Unit,
    onBook: () -> Unit,
    appUpdate: AppReleaseData? = null,
    /** The visit on campus now (ONE_VISIT.md), and what can be done with it. */
    running: RunningVisitDto? = null,
    onOpenRunning: () -> Unit = {},
    onAddOffice: () -> Unit = {},
    onRemoveOffice: (RunningOfficeDto) -> Unit = {},
    /** A booking left halfway, like "CCI IT Office, Technical Support". */
    unfinished: String? = null,
    onStartOver: () -> Unit = {},
) {
    val context = LocalContext.current
    var notificationsAllowed by remember {
        mutableStateOf(
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED,
        )
    }
    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted -> notificationsAllowed = granted }
    var showSteps by remember { mutableStateOf(false) }

    val upcoming = groupVisits(appointments).filter { it.isActive && !it.isIn(running) }.minByOrNull { it.startsAt }
    val firstName = user?.fullName?.trim()?.substringBefore(' ')?.ifBlank { "Visitor" } ?: "Visitor"

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // The greeting on navy, and the visit that matters now lifted over it, with the one thing
        // to do next. Booking is the Book tab.
        item {
            Column {
                NavyBand(bottomSpace = 62.dp) { Greeting(firstName) }
                Box(Modifier.padding(horizontal = 16.dp).liftedOver(46.dp)) {
                    when {
                        running != null -> RunningVisitCard(running, onOpenRunning, onAddOffice)
                        upcoming is VisitListItem.Single -> NextVisitCard(homeCard(upcoming)) { onOpenAppointment(upcoming.appointment.id) }
                        upcoming is VisitListItem.MultiStop -> NextVisitCard(homeCard(upcoming)) { onOpenVisit(upcoming.summary.id) }
                        unfinished != null -> UnfinishedCard(unfinished, lifted = true, onContinue = onBook, onStartOver = onStartOver)
                        else -> NoVisitCard(onBook)
                    }
                }
            }
        }
        running?.let { visit ->
            item { Box(Modifier.padding(horizontal = 16.dp)) { VisitTodayCard(visit.offices, onRemoveOffice) } }
        }
        if (unfinished != null && (running != null || upcoming != null)) {
            item { Box(Modifier.padding(horizontal = 16.dp)) { UnfinishedCard(unfinished, lifted = false, onContinue = onBook, onStartOver = onStartOver) } }
        }
        // The Admin published a newer app on the website (GROUP_VISITS.md): Update opens its page.
        appUpdate?.let { release ->
            item {
                Box(Modifier.padding(horizontal = 16.dp)) {
                    UpdateCard(release) {
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(release.pageUrl))) }
                    }
                }
            }
        }
        if (!notificationsAllowed) {
            item {
                Box(Modifier.padding(horizontal = 16.dp)) {
                    NotificationsPrompt {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                        }
                    }
                }
            }
        }
        // Until a visitor's first booking the steps show in full; after that, behind a link.
        item {
            if (appointments.isEmpty()) {
                Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "How a visit works",
                        modifier = Modifier.padding(start = 4.dp),
                        style = MaterialTheme.typography.labelLarge,
                        color = MutedInk,
                    )
                    VisitStepsCard()
                }
            } else {
                TextButton(onClick = { showSteps = true }, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Rounded.Info, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.size(6.dp))
                    Text("How a visit works")
                }
            }
        }
    }
    if (showSteps) {
        AlertDialog(
            onDismissRequest = { showSteps = false },
            title = { Text("How a visit works") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { VisitSteps() } },
            confirmButton = { TextButton(onClick = { showSteps = false }) { Text("Got it") } },
        )
    }
}

@Composable
private fun Greeting(firstName: String) {
    val now = remember { LocalDateTime.now(ManilaZone) }
    val greeting = when (now.hour) {
        in 5..11 -> "Good morning"
        in 12..17 -> "Good afternoon"
        else -> "Good evening"
    }
    Column {
        Text(
            "$greeting, $firstName",
            style = MaterialTheme.typography.headlineMedium.copy(fontSize = 24.sp, lineHeight = 30.sp),
            color = Color.White,
        )
        Text(
            now.format(DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.US)),
            style = MaterialTheme.typography.bodyMedium,
            color = OnNavyMuted,
        )
    }
}

private enum class Tone(val background: Color, val content: Color) {
    Green(Color(0xFFDCFCE7), IsatuGreen),
    Yellow(Color(0xFFFFF4CC), Color(0xFF9A6700)),
    Blue(BlueSurface, IsatuBlueDark),
    Grey(Color(0xFFE8EEF7), Color(0xFF475569)),
}

/** What the Home card says about a visit: where it stands, when it is, and the one thing to do. */
private data class HomeCard(
    val state: String,
    val tone: Tone,
    val title: String,
    val timeIcon: ImageVector,
    val time: String,
    val note: String,
    val action: String? = null,
    val actionIcon: ImageVector? = null,
    /** How many people come with the visitor (GROUP_VISITS.md). */
    val withYou: Int = 0,
)

private fun homeCard(item: VisitListItem): HomeCard {
    val people = when (item) {
        is VisitListItem.Single -> item.appointment.people
        is VisitListItem.MultiStop -> item.stops.firstOrNull()?.people.orEmpty()
    }
    return homeCardFor(item).copy(withYou = peopleWithVisitor(people).size)
}

private fun homeCardFor(item: VisitListItem): HomeCard = when (item) {
    is VisitListItem.Single -> {
        val appointment = item.appointment
        val office = appointment.office.name
        val time = visitTimeText(appointment)
        when (appointment.status) {
            // The visit list does not carry the suggested times; the visit screen shows them.
            "reschedule_proposed" -> HomeCard(
                "New time suggested", Tone.Yellow, office, Icons.Rounded.Schedule, "Requested: $time",
                "The office suggested another time. Accept it or pick a new one.", "Respond",
            )
            "checked_in" -> HomeCard(
                "On campus", Tone.Blue, office, Icons.Rounded.LocationOn,
                appointment.checkedInAt?.let { "Checked in at ${formatTimeOfDay(it)}" } ?: time,
                "Directions and your pass are on the map.", "Open map", Icons.Rounded.Map,
            )
            "approved" -> HomeCard(
                "Approved · pass ready", Tone.Green, office, Icons.Rounded.Schedule, time, appointment.subject,
                "Show pass", Icons.Rounded.QrCode2,
            )
            else -> HomeCard(
                "Waiting for approval", Tone.Grey, office, Icons.Rounded.Schedule, time,
                "You'll get a notification when the office decides.",
            )
        }
    }
    is VisitListItem.MultiStop -> {
        val stops = item.stops
        val title = "${stops.size} offices"
        val first = stops.firstOrNull()
        val time = when {
            first == null -> ""
            first.visitType == "walk_in" -> visitTimeText(first)
            else -> formatVisitStart(first.scheduledStartAt)
        }
        when {
            stops.any { it.status == "reschedule_proposed" } -> HomeCard(
                "New time suggested", Tone.Yellow, title, Icons.Rounded.Schedule, time,
                "An office suggested another time.", "Respond",
            )
            item.summary.status == "checked_in" -> HomeCard(
                "On campus", Tone.Blue, title, Icons.Rounded.LocationOn,
                stops.firstNotNullOfOrNull { it.checkedInAt }?.let { "Checked in at ${formatTimeOfDay(it)}" } ?: time,
                "Directions and your pass are on the map.", "Open map", Icons.Rounded.Map,
            )
            // One pass covers the visit as soon as one office approves its stop.
            stops.any { it.status == "approved" } -> HomeCard(
                "Pass ready", Tone.Green, title, Icons.Rounded.Schedule, time,
                stops.joinToString(" → ") { it.office.name }, "Show pass", Icons.Rounded.QrCode2,
            )
            else -> HomeCard(
                "Waiting for approval", Tone.Grey, title, Icons.Rounded.Schedule, time,
                "Each office answers on its own. You'll get a notification.",
            )
        }
    }
}

@Composable
private fun NextVisitCard(card: HomeCard, onOpen: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onOpen),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 6.dp),
        shape = RoundedCornerShape(22.dp),
    ) {
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.background(card.tone.background, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp),
                ) {
                    Text(card.state, color = card.tone.content, style = MaterialTheme.typography.labelLarge)
                }
                Spacer(Modifier.weight(1f))
                Icon(Icons.Rounded.ChevronRight, contentDescription = "Open visit", tint = MutedInk)
            }
            Text(card.title, style = MaterialTheme.typography.titleLarge, color = Ink)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(card.timeIcon, contentDescription = null, tint = MutedInk, modifier = Modifier.size(18.dp))
                Text(card.time)
            }
            // The note, then "You + 2" for the people coming with the visitor (GROUP_VISITS.md).
            if (card.note.isNotBlank() || card.withYou > 0) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (card.note.isNotBlank()) {
                        Text(
                            card.note,
                            color = MutedInk,
                            style = MaterialTheme.typography.bodyMedium,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                    }
                    if (card.withYou > 0) {
                        Text(
                            "You + ${card.withYou}",
                            color = IsatuBlueDark,
                            fontWeight = FontWeight.SemiBold,
                            style = MaterialTheme.typography.bodyMedium,
                            maxLines = 1,
                        )
                    }
                }
            }
            card.action?.let { action ->
                PrimaryButton(action, onOpen, Modifier.fillMaxWidth().padding(top = 4.dp), icon = card.actionIcon)
            }
        }
    }
}

/** "A new version is ready": the version the Admin published, and Update, which opens the website. */
@Composable
internal fun UpdateCard(release: AppReleaseData, onUpdate: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = YellowSurface),
        border = BorderStroke(1.dp, Color(0xFFF2D98A)),
        shape = RoundedCornerShape(18.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.size(42.dp).background(IsatuYellow, RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.Download, contentDescription = null, tint = IsatuBlueDark)
            }
            Column(Modifier.weight(1f)) {
                Text("A new version is ready", fontWeight = FontWeight.SemiBold, color = Ink)
                // Only the version: what's new is on the download page that Update opens.
                Text(
                    "ISATU Visits ${release.versionName.orEmpty()}",
                    color = Color(0xFF6B5A1E),
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Button(
                onClick = onUpdate,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = IsatuBlueDark),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
            ) {
                Text("Update", fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

/** What Home says about a booking left halfway, or null when nothing was started. */
private fun unfinishedBooking(state: VisitorUiState): String? {
    val first = state.booking.draft.offices.firstOrNull { it.officeCode.isNotBlank() } ?: return null
    val office = state.offices.firstOrNull { it.code == first.officeCode }?.name ?: return null
    return if (first.reason.isBlank()) office else "$office, ${first.reason}"
}

@Composable
private fun UnfinishedCard(what: String, lifted: Boolean, onContinue: () -> Unit, onStartOver: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = if (lifted) 6.dp else 0.dp),
        border = if (lifted) null else BorderStroke(1.dp, BorderSoft),
        shape = RoundedCornerShape(22.dp),
    ) {
        Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.background(Tone.Yellow.background, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp)) {
                Text("Not sent yet", color = Tone.Yellow.content, style = MaterialTheme.typography.labelLarge)
            }
            Text("Finish your booking", style = MaterialTheme.typography.titleLarge, color = Ink)
            Text("$what. Your answers are kept.", color = MutedInk, style = MaterialTheme.typography.bodyMedium)
            PrimaryButton("Continue", onContinue, Modifier.fillMaxWidth().padding(top = 4.dp))
            TextButton(onClick = onStartOver, modifier = Modifier.fillMaxWidth()) { Text("Start over", fontWeight = FontWeight.SemiBold) }
        }
    }
}

@Composable
private fun NoVisitCard(onBook: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        elevation = CardDefaults.cardElevation(defaultElevation = 6.dp),
        shape = RoundedCornerShape(22.dp),
    ) {
        Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("No upcoming visits", style = MaterialTheme.typography.titleLarge, color = Ink)
            Text("Book a walk-in or an appointment.", color = MutedInk, style = MaterialTheme.typography.bodyMedium)
            PrimaryButton("Book a visit", onBook, Modifier.fillMaxWidth().padding(top = 4.dp), icon = Icons.Rounded.Add)
        }
    }
}

@Composable
private fun NotificationsPrompt(onEnable: () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = YellowSurface),
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(1.dp, Color(0xFFF4D86C)),
    ) {
        Row(Modifier.padding(18.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(Icons.Rounded.Notifications, contentDescription = null, tint = Color(0xFF9A6700))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Turn on appointment updates", style = MaterialTheme.typography.titleMedium)
                Text(
                    "Get notified when an office approves, declines, or suggests another schedule.",
                    color = MutedInk,
                )
                TextButton(onClick = onEnable) { Text("Enable notifications") }
            }
        }
    }
}

@Composable
private fun VisitStepsCard() {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color.White),
        border = BorderStroke(1.dp, BorderSoft),
        shape = RoundedCornerShape(18.dp),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
            VisitSteps(divided = true)
        }
    }
}

/** The four steps of a visit, short enough to read at a glance. */
@Composable
private fun VisitSteps(divided: Boolean = false) {
    val steps = listOf(
        "Book a visit" to "A walk-in or an appointment, to an ISATU office.",
        "Get your pass" to "Walk-ins get it at once. Appointments get it once the office approves.",
        "Show it at the gate" to "Security scans it when you arrive.",
        "Share your location" to "Only from check-in until your visit ends.",
    )
    steps.forEachIndexed { index, (title, body) ->
        if (divided && index > 0) HorizontalDivider(color = Color(0xFFEDF1F6))
        VisitStep(index + 1, title, body, if (divided) Modifier.padding(vertical = 12.dp) else Modifier)
    }
}

@Composable
private fun VisitStep(number: Int, title: String, body: String, modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Top) {
        Box(Modifier.size(28.dp).clip(CircleShape).background(IsatuYellow), contentAlignment = Alignment.Center) {
            Text(number.toString(), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = IsatuBlueDark)
        }
        Column(Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.SemiBold, color = Ink)
            Text(body, color = MutedInk, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** An entry in the visits list: a single appointment, or every stop of a multi-stop visit. */
private sealed interface VisitListItem {
    val key: String
    val startsAt: String
    val isActive: Boolean

    data class Single(val appointment: AppointmentDto) : VisitListItem {
        override val key = "appointment-${appointment.id}"
        override val startsAt = appointment.scheduledStartAt
        override val isActive = appointment.status in activeAppointmentStatuses
    }

    data class MultiStop(val summary: VisitSummaryDto, val stops: List<AppointmentDto>) : VisitListItem {
        override val key = "visit-${summary.id}"
        override val startsAt = stops.minOfOrNull { it.scheduledStartAt }.orEmpty()
        override val isActive = summary.status in setOf("open", "checked_in")
    }
}

/** The visit on campus has its own card, so its bookings aren't "the next visit". */
private fun VisitListItem.isIn(running: RunningVisitDto?): Boolean = running != null && when (this) {
    is VisitListItem.Single -> appointment.id == running.appointmentId
    is VisitListItem.MultiStop -> summary.id == running.visitId
}

internal val activeAppointmentStatuses = setOf("pending_approval", "approved", "reschedule_proposed", "checked_in")

/** Keeps the server's order while folding each visit's stops into one entry. */
private fun groupVisits(appointments: List<AppointmentDto>): List<VisitListItem> {
    val stopsByVisit = appointments.filter { it.visit != null }.groupBy { it.visit!!.id }
    val seen = mutableSetOf<Long>()
    return appointments.mapNotNull { appointment ->
        val visit = appointment.visit
        when {
            visit == null -> VisitListItem.Single(appointment)
            seen.add(visit.id) -> VisitListItem.MultiStop(
                visit,
                stopsByVisit[visit.id].orEmpty().sortedBy { it.scheduledStartAt },
            )
            else -> null
        }
    }
}

@Composable
private fun VisitListCard(item: VisitListItem, onOpenAppointment: (Long) -> Unit, onOpenVisit: (Long) -> Unit) {
    when (item) {
        is VisitListItem.Single -> AppointmentCard(item.appointment) { onOpenAppointment(item.appointment.id) }
        is VisitListItem.MultiStop -> MultiStopVisitCard(item) { onOpenVisit(item.summary.id) }
    }
}

@Composable
private fun MultiStopVisitCard(item: VisitListItem.MultiStop, onClick: () -> Unit) {
    val needsAction = item.stops.any { it.status == "reschedule_proposed" }
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        border = BorderStroke(1.dp, if (needsAction) Color(0xFFF4D86C) else BorderSoft),
        shape = RoundedCornerShape(18.dp),
    ) {
        Column(Modifier.padding(17.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(42.dp).clip(RoundedCornerShape(12.dp)).background(BlueSurface), contentAlignment = Alignment.Center) {
                    Icon(Icons.Rounded.LocationOn, contentDescription = null, tint = IsatuBlue)
                }
                Spacer(Modifier.size(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("${item.stops.size} offices", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "${if (item.stops.firstOrNull()?.visitType == "walk_in") "Walk-in visit" else "Multi-stop visit"} • " +
                            formatDateTime(item.startsAt),
                        color = MutedInk,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                Icon(Icons.Rounded.ChevronRight, contentDescription = "Open visit", tint = MutedInk)
            }
            Text(
                item.stops.joinToString(" → ") { it.office.name },
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    if (needsAction) "An office suggested a new time" else "Reference ${item.summary.visitCode}",
                    color = if (needsAction) Color(0xFF9A6700) else IsatuBlue,
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                Box(
                    modifier = Modifier.background(BlueSurface, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 5.dp),
                ) {
                    Text(visitStatusLabel(item.summary.status), color = IsatuBlueDark, style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

@Composable
private fun AppointmentsScreen(
    appointments: List<AppointmentDto>,
    onOpen: (Long) -> Unit,
    onOpenVisit: (Long) -> Unit,
    onRefresh: () -> Unit,
) {
    var selectedFilter by remember { mutableStateOf("All") }
    val filters = listOf("All", "Active", "History")
    val visible = groupVisits(appointments).filter {
        when (selectedFilter) {
            "Active" -> it.isActive
            "History" -> !it.isActive
            else -> true
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "My visits",
                    modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.headlineMedium.copy(fontSize = 24.sp),
                    color = IsatuBlueDark,
                )
                IconButton(onClick = onRefresh) { Icon(Icons.Rounded.Refresh, "Refresh", tint = IsatuBlueDark) }
            }
        }
        item {
            ChoiceChips(filters.map { it to it }, selectedFilter, { selectedFilter = it })
        }
        if (visible.isEmpty()) {
            item { EmptyState("Nothing here yet", "Visits matching this filter will appear here.") }
        } else {
            items(visible, key = { it.key }) { VisitListCard(it, onOpen, onOpenVisit) }
        }
    }
}

@Composable
fun AppointmentCard(appointment: AppointmentDto, onClick: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        colors = CardDefaults.cardColors(containerColor = Color.White),
        border = BorderStroke(1.dp, BorderSoft),
        shape = RoundedCornerShape(18.dp),
    ) {
        Column(Modifier.padding(17.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(42.dp).clip(RoundedCornerShape(12.dp)).background(BlueSurface), contentAlignment = Alignment.Center) {
                    Icon(
                        if (appointment.qrPass != null) Icons.Rounded.QrCode2 else Icons.Rounded.CalendarMonth,
                        contentDescription = null,
                        tint = IsatuBlue,
                    )
                }
                Spacer(Modifier.size(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(appointment.office.name, style = MaterialTheme.typography.titleMedium)
                    Text(
                        "${if (appointment.visitType == "walk_in") "Walk-in" else "Appointment"} • ${formatDateTime(appointment.scheduledStartAt)}",
                        color = MutedInk,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                Icon(Icons.Rounded.ChevronRight, contentDescription = "Open visit", tint = MutedInk)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(appointment.subject, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Spacer(Modifier.size(8.dp))
                StatusPill(appointment.status)
            }
            appointment.registrationCode?.let {
                Text("Reference $it", color = IsatuBlue, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun NotificationsScreen(
    notifications: List<NotificationDto>,
    unreadCount: Int,
    viewModel: AppViewModel,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Notifications", style = MaterialTheme.typography.headlineMedium.copy(fontSize = 24.sp), color = IsatuBlueDark)
                    Text(if (unreadCount == 0) "You are all caught up" else "$unreadCount unread notification(s)", color = MutedInk)
                }
                if (unreadCount > 0) TextButton(onClick = viewModel::markAllNotificationsRead) { Text("Mark all read") }
            }
        }
        if (notifications.isEmpty()) {
            item { EmptyState("No notifications yet", "Office decisions, schedule changes, and visit reminders will appear here.") }
        } else {
            items(notifications, key = { it.id }) { notification ->
                NotificationCard(notification) {
                    if (notification.readAt == null) viewModel.markNotificationRead(notification.id)
                    val visitId = (notification.data?.get("visit_id") as? Number)?.toLong()
                    when {
                        visitId != null -> viewModel.openVisit(visitId)
                        else -> notification.appointmentId?.let(viewModel::openAppointment)
                    }
                }
            }
        }
    }
}

@Composable
private fun NotificationCard(notification: NotificationDto, onClick: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        colors = CardDefaults.cardColors(containerColor = if (notification.readAt == null) BlueSurface else Color.White),
        border = BorderStroke(1.dp, if (notification.readAt == null) Color(0xFFB9D4FF) else BorderSoft),
        shape = RoundedCornerShape(16.dp),
    ) {
        Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(
                Modifier.size(40.dp).clip(CircleShape).background(if (notification.readAt == null) IsatuBlue else Color(0xFFE8EEF7)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.Rounded.MarkEmailRead,
                    contentDescription = null,
                    tint = if (notification.readAt == null) Color.White else MutedInk,
                    modifier = Modifier.size(21.dp),
                )
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(notification.title, fontWeight = FontWeight.SemiBold)
                Text(notification.message, color = MutedInk)
                Text(formatDateTime(notification.createdAt), style = MaterialTheme.typography.bodySmall, color = MutedInk)
            }
            if (notification.readAt == null) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(IsatuBlue))
            }
        }
    }
}

@Composable
private fun ProfileScreen(state: VisitorUiState, viewModel: AppViewModel, onOpenNotice: () -> Unit) {
    var showEdit by remember { mutableStateOf(false) }
    val user = state.user
    ProfileContent(
        user = user,
        busy = state.busy,
        onEdit = { showEdit = true },
        onOpenNotice = onOpenNotice,
        onSignOut = viewModel::logout,
        onDeleteAccount = viewModel::openAccountDeletion,
    )
    if (showEdit && user != null) {
        EditProfileDialog(user.fullName, user.contactNumber, { showEdit = false }) { name, contact ->
            viewModel.updateProfile(name, contact)
            showEdit = false
        }
    }
}

/** Profile as it is drawn, apart from the view model, so it can be pictured with a sample visitor. */
@Composable
internal fun ProfileContent(
    user: UserDto?,
    busy: Boolean,
    onEdit: () -> Unit,
    onOpenNotice: () -> Unit,
    onSignOut: () -> Unit,
    onDeleteAccount: () -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        item {
            Text("My profile", style = MaterialTheme.typography.headlineMedium.copy(fontSize = 24.sp), color = IsatuBlueDark)
        }
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BorderSoft),
                shape = RoundedCornerShape(20.dp),
            ) {
                Column(Modifier.fillMaxWidth().padding(22.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(
                        Modifier.size(78.dp).clip(CircleShape).background(BlueSurface),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            user?.fullName?.trim()?.firstOrNull()?.uppercase() ?: "V",
                            style = MaterialTheme.typography.headlineLarge,
                            color = IsatuBlue,
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                    Text(user?.fullName.orEmpty(), style = MaterialTheme.typography.titleLarge)
                    Text(user?.email.orEmpty(), color = MutedInk)
                    Text(user?.contactNumber?.ifBlank { "No contact number" }.orEmpty(), color = MutedInk)
                    Spacer(Modifier.height(14.dp))
                    FilledTonalButton(onClick = onEdit) {
                        Icon(Icons.Rounded.Edit, contentDescription = null)
                        Spacer(Modifier.size(8.dp))
                        Text("Edit profile")
                    }
                }
            }
        }
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color.White),
                border = BorderStroke(1.dp, BorderSoft),
                shape = RoundedCornerShape(18.dp),
            ) {
                Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Rounded.Security, contentDescription = null, tint = IsatuBlue)
                        Spacer(Modifier.size(10.dp))
                        Text("Privacy and location", style = MaterialTheme.typography.titleMedium)
                    }
                    Text(
                        "Location is collected only after Security checks you in and while the tracking notification is visible. You can withdraw consent from the active visit.",
                        color = MutedInk,
                    )
                    NoticeLink(onOpenNotice)
                }
            }
        }
        item {
            OutlinedButton(
                onClick = onSignOut,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                enabled = !busy,
            ) {
                Icon(Icons.AutoMirrored.Rounded.Logout, contentDescription = null)
                Spacer(Modifier.size(8.dp))
                Text("Sign out")
            }
        }
        item {
            DeleteAccountCard(enabled = !busy, onDelete = onDeleteAccount)
        }
        item {
            Text(
                "App version ${BuildConfig.VERSION_NAME}",
                modifier = Modifier.fillMaxWidth(),
                color = MutedInk,
                style = MaterialTheme.typography.bodySmall,
                textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
    }
}

@Composable
private fun EditProfileDialog(
    currentName: String,
    currentContact: String,
    onDismiss: () -> Unit,
    onSave: (String, String) -> Unit,
) {
    var name by remember { mutableStateOf(currentName) }
    var contact by remember { mutableStateOf(currentContact) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit profile") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(name, { name = it }, label = { Text("Full name") }, singleLine = true)
                OutlinedTextField(contact, { contact = it }, label = { Text("Contact number") }, singleLine = true)
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(name, contact) }, enabled = name.trim().length >= 2) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

fun formatDateTime(value: String): String {
    if (value.isBlank()) return "Schedule not available"
    return runCatching {
        val source = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)
        val target = SimpleDateFormat("MMM d, yyyy • h:mm a", Locale.US)
        target.format(requireNotNull(source.parse(value)))
    }.getOrDefault(value)
}

/** The way back to the notice from Profile. */
@Composable
internal fun NoticeLink(onClick: () -> Unit) {
    TextButton(onClick = onClick, contentPadding = PaddingValues(0.dp)) {
        Text(TermsNotice.TITLE)
        Icon(Icons.Rounded.ChevronRight, contentDescription = null)
    }
}
