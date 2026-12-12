package ph.edu.isatu.visitor.ui

import android.app.Application
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.gson.JsonParseException
import com.google.gson.stream.MalformedJsonException
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ph.edu.isatu.visitor.BuildConfig
import ph.edu.isatu.visitor.VisitorApplication
import ph.edu.isatu.visitor.data.ApiException
import ph.edu.isatu.visitor.data.AppReleaseData
import ph.edu.isatu.visitor.data.AppointmentDto
import ph.edu.isatu.visitor.data.ArrivalRequest
import ph.edu.isatu.visitor.data.AvailabilityData
import ph.edu.isatu.visitor.data.CampusMapData
import ph.edu.isatu.visitor.data.CreateAppointmentRequest
import ph.edu.isatu.visitor.data.LocationConsentRequest
import ph.edu.isatu.visitor.data.NotificationDto
import ph.edu.isatu.visitor.data.OfficeDto
import ph.edu.isatu.visitor.data.PersonRequest
import ph.edu.isatu.visitor.data.RegisterRequest
import ph.edu.isatu.visitor.data.SignupCodeData
import ph.edu.isatu.visitor.data.TrackingData
import ph.edu.isatu.visitor.data.UserDto
import ph.edu.isatu.visitor.data.VisitDto
import ph.edu.isatu.visitor.data.VisitStopRequest
import ph.edu.isatu.visitor.data.VisitorRepository

/** Details carried into the booking form, so a visitor who rebooks has nothing to type again. */
data class BookingPrefill(
    val officeCode: String,
    val purpose: String,
    val subject: String,
    val details: String,
    val visitType: String = "appointment",
)

data class VisitorUiState(
    val signedIn: Boolean = false,
    val initializing: Boolean = true,
    val busy: Boolean = false,
    val user: UserDto? = null,
    /** This account hasn't agreed to the current Terms and Privacy Notice on this phone. */
    val noticeAgreementNeeded: Boolean = false,
    val offices: List<OfficeDto> = emptyList(),
    val appointments: List<AppointmentDto> = emptyList(),
    val notifications: List<NotificationDto> = emptyList(),
    val unreadCount: Int = 0,
    val selectedAppointment: AppointmentDto? = null,
    val selectedVisit: VisitDto? = null,
    val availability: AvailabilityData? = null,
    /** Availability for multi-stop booking, keyed by [stopAvailabilityKey]. */
    val stopAvailability: Map<String, AvailabilityData> = emptyMap(),
    val bookingPrefill: BookingPrefill? = null,
    val tracking: TrackingData? = null,
    /** The campus map for the visit on screen (boundary, gates, destination). */
    val campusMap: CampusMapData? = null,
    /** Set while the person types the code from their email. */
    val signup: SignupProgress? = null,
    /** "Forgot password?" sent a code, which is waiting to be entered with a new password. */
    val passwordReset: PasswordResetProgress? = null,
    /** A new password was just saved: Log in shows, with this email filled in. */
    val passwordChanged: PasswordChanged? = null,
    val error: String? = null,
    val message: String? = null,
    /** Profile → Delete my account is open: sending, or why it didn't work. */
    val accountDeletion: AccountDeletion? = null,
    /** A newer app on the website than this one (app_release.php): Home offers "Update". */
    val appUpdate: AppReleaseData? = null,
    /** Saving a changed list of the people coming with the visitor, and why it didn't work. */
    val savingPeople: Boolean = false,
    val peopleError: String? = null,
)

/**
 * Profile → Delete my account: refused while the visitor is inside the campus ([onCampus]), or the
 * sheet asking for the password, waiting for the server ([busy]) or saying what went wrong ([error]).
 */
data class AccountDeletion(val onCampus: Boolean = false, val busy: Boolean = false, val error: String? = null)

fun stopAvailabilityKey(officeCode: String, date: String): String = "$officeCode|$date"

/** A sign-up waiting for the 6-digit code that was emailed to [email]. */
data class SignupProgress(
    val requestId: Long,
    val email: String,
    /** When another code may be asked for (System.currentTimeMillis()). */
    val resendAt: Long,
)

data class PasswordResetProgress(
    val email: String,
    /** How long the code works. */
    val minutes: Int,
    /** When another code may be asked for (System.currentTimeMillis()). */
    val resendAt: Long,
)

/** [at] tells one saved password from the next, for the same email. */
data class PasswordChanged(val email: String, val at: Long)

class AppViewModel(application: Application) : AndroidViewModel(application) {
    private val repository: VisitorRepository = (application as VisitorApplication).repository
    private val _state = MutableStateFlow(VisitorUiState())
    val state: StateFlow<VisitorUiState> = _state.asStateFlow()

    /** Shown on the sign-in screen after the next sign-out, like "Your account was deleted." */
    private var signedOutMessage: String? = null

    init {
        viewModelScope.launch {
            repository.signedIn.collectLatest { signedIn ->
                if (signedIn) {
                    _state.update { it.copy(signedIn = true, initializing = true) }
                    refreshAll(initial = true)
                    syncFirebaseToken()
                } else {
                    _state.value = VisitorUiState(signedIn = false, initializing = false, message = signedOutMessage)
                    signedOutMessage = null
                }
            }
        }
    }

    private val _welcome = MutableStateFlow<Welcome?>(null)

    /** Set when an account has just been made, until its welcome has played. */
    val welcome: StateFlow<Welcome?> = _welcome.asStateFlow()

    fun welcomeShown() {
        _welcome.value = null
    }

    /** The email last signed in with on this phone, filled in on the sign-in screen. */
    val rememberedEmail: String get() = repository.lastEmail.orEmpty()

    /** Signed in right now, before the screen has caught up. */
    val signedInNow: Boolean get() = repository.signedIn.value

    /** What the opening animation says when the torch lights. */
    fun openingGreeting(): String =
        greetingFor(repository.signedIn.value, _state.value.user?.fullName ?: repository.savedName)

    /** "Agree and continue": ISATU keeps the agreement on the server (Data Privacy Act), then this phone does. */
    fun agreeToNotice() = launchTask {
        val user = _state.value.user ?: return@launchTask
        val saved = repository.recordNoticeAgreement(user.id)
        _state.update { it.copy(user = saved, noticeAgreementNeeded = false) }
    }

    /** Logging in plays the seal once more, with "Welcome back" and their first name. */
    fun login(email: String, password: String) = launchTask {
        // Ready before the app signs in, so the animation covers the change from its first frame.
        repository.login(email.trim(), password) { user ->
            _welcome.value = Welcome(firstNameOf(user.fullName), returning = true)
        }
    }

    /** A new visitor account: any email, and they agree to share their location on campus. */
    fun registerVisitor(email: String, name: String, contact: String, password: String) = launchTask {
        val sent = repository.register(
            RegisterRequest(
                email = email.trim(),
                fullName = name.trim(),
                contactNumber = contact.trim(),
                password = password,
                trackingConsent = true,
                consentVersion = BuildConfig.CONSENT_VERSION,
            ),
        )
        codeSent(sent)
    }

    private fun codeSent(sent: SignupCodeData) {
        _state.update {
            it.copy(
                signup = SignupProgress(
                    requestId = sent.requestId,
                    email = sent.email,
                    resendAt = System.currentTimeMillis() + sent.resendAfterSeconds * 1000L,
                ),
                // A server on a developer's computer sends the code back, so it can be tried without email.
                message = sent.developmentCode?.let { code -> "Local test code: $code" },
                error = null,
            )
        }
    }

    /** The code from the email: the account is made and signed in, and the welcome plays once. */
    fun confirmSignup(code: String) = launchTask {
        val signup = _state.value.signup ?: return@launchTask
        // Ready before the app signs in, so the welcome covers the change from its first frame.
        repository.confirmSignup(signup.requestId, code.trim()) { user ->
            _welcome.value = Welcome(firstNameOf(user.fullName))
        }
        _state.update { it.copy(signup = null, message = null) }
    }

    fun resendSignupCode() = launchTask {
        val signup = _state.value.signup ?: return@launchTask
        val sent = repository.resendCode(signup.requestId)
        codeSent(sent)
        _state.update { it.copy(message = it.message ?: "We sent a new code. The old one no longer works.") }
    }

    fun cancelSignup() = _state.update { it.copy(signup = null, error = null, message = null) }

    /** "Forgot password?": emails a 6-digit code. Asked again, it sends a new one and the old one stops working. */
    fun requestPasswordReset(email: String) = launchTask {
        val address = email.trim()
        val sent = repository.requestPasswordReset(address)
        val again = _state.value.passwordReset?.email.equals(address, ignoreCase = true)
        _state.update {
            it.copy(
                passwordReset = PasswordResetProgress(
                    email = address,
                    minutes = sent.codeMinutes,
                    resendAt = System.currentTimeMillis() + sent.resendAfterSeconds * 1000L,
                ),
                message = sent.developmentResetToken?.let { code -> "Local test code: $code" }
                    ?: if (again) "We sent a new code. The old one no longer works." else null,
            )
        }
    }

    /** The code from the email and a new password. Then Log in, with the email filled in. */
    fun resetPassword(email: String, code: String, password: String) = launchTask {
        repository.resetPassword(email.trim(), code.trim(), password)
        _state.update {
            it.copy(
                passwordReset = null,
                passwordChanged = PasswordChanged(email.trim(), System.currentTimeMillis()),
                message = "Password changed. Log in with your new password.",
            )
        }
    }

    /** Back to typing the email. */
    fun cancelPasswordReset() = _state.update { it.copy(passwordReset = null, error = null, message = null) }

    fun refreshAll(initial: Boolean = false) {
        viewModelScope.launch {
            if (!initial) _state.update { it.copy(busy = true, error = null) }
            try {
                val profile = async { repository.profile() }
                val offices = async { repository.offices() }
                val appointments = async { repository.appointments() }
                val notifications = async { repository.notifications() }
                val profileData = profile.await()
                val officeData = offices.await()
                val appointmentData = appointments.await()
                val notificationData = notifications.await()
                _state.update {
                    it.copy(
                        signedIn = true,
                        initializing = false,
                        busy = false,
                        user = profileData,
                        noticeAgreementNeeded = !repository.agreedToNotice(profileData),
                        offices = officeData,
                        appointments = appointmentData,
                        notifications = notificationData.notifications,
                        unreadCount = notificationData.unreadCount,
                        error = null,
                    )
                }
            } catch (error: Exception) {
                if (error is ApiException && error.statusCode == 401) return@launch
                _state.update {
                    it.copy(initializing = false, busy = false, error = readableError(error))
                }
            }
            checkAppUpdate()
        }
    }

    /**
     * Whether the website has a newer version of this app (GROUP_VISITS.md). Quiet: without a
     * connection, or on a server that doesn't publish the app yet, Home simply shows nothing.
     */
    private fun checkAppUpdate() {
        viewModelScope.launch {
            val release = runCatching { repository.appRelease() }.getOrNull() ?: return@launch
            _state.update {
                it.copy(appUpdate = release.takeIf { newest -> newest.versionCode > BuildConfig.VERSION_CODE && newest.pageUrl.isNotBlank() })
            }
        }
    }

    /**
     * Changes who comes with the visitor, until the guard checks them in: on a single appointment
     * ([appointmentId]) or a visit to several offices ([visitId]). The office sees the new list.
     */
    fun changePeople(appointmentId: Long?, visitId: Long?, people: List<PersonRequest>, onSaved: () -> Unit = {}) {
        if (_state.value.savingPeople) return
        _state.update { it.copy(savingPeople = true, peopleError = null, error = null, message = null) }
        viewModelScope.launch {
            try {
                val saved = repository.changePeople(appointmentId, visitId, people)
                _state.update { current ->
                    current.copy(
                        savingPeople = false,
                        message = if (saved.isEmpty()) "Saved: you're coming alone." else "Saved: ${peopleCountText(saved.size)} coming with you.",
                        selectedAppointment = current.selectedAppointment?.let { appointment ->
                            if (appointment.id == appointmentId) appointment.copy(people = saved) else appointment
                        },
                        selectedVisit = current.selectedVisit?.let { visit ->
                            if (visit.id == visitId) visit.copy(people = saved, stops = visit.stops.map { it.copy(people = saved) }) else visit
                        },
                    )
                }
                onSaved()
                refreshAppointments()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                _state.update { it.copy(savingPeople = false, peopleError = readableError(error)) }
            }
        }
    }

    fun clearPeopleError() = _state.update { it.copy(peopleError = null) }

    fun loadAvailability(officeCode: String, date: String) = launchTask {
        val result = repository.availability(officeCode, date)
        _state.update { it.copy(availability = result) }
    }

    fun clearAvailability() = _state.update { it.copy(availability = null) }

    fun createAppointment(
        visitType: String,
        officeCode: String,
        purpose: String,
        subject: String,
        details: String,
        start: String,
        end: String,
        people: List<PersonRequest> = emptyList(),
    ) = launchTask {
        val appointment = repository.createAppointment(
            CreateAppointmentRequest(
                visitType = visitType,
                officeCode = officeCode,
                purpose = purpose.trim(),
                subject = subject.trim(),
                additionalDetails = details.trim(),
                scheduledStartAt = start,
                scheduledEndAt = end,
                deviceName = repository.installationStore.deviceName,
                locationConsent = LocationConsentRequest(true, BuildConfig.CONSENT_VERSION),
                people = people,
            ),
        )
        _state.update {
            it.copy(
                selectedAppointment = appointment,
                availability = null,
                message = if (visitType == "walk_in") {
                    "Walk-in pass ready. Present it to Security with a valid ID."
                } else {
                    "Appointment request submitted for office review."
                },
            )
        }
        refreshAppointments()
    }

    fun openAppointment(id: Long) = launchTask {
        val appointment = repository.appointment(id)
        val visit = appointment.visit
        // A checked-in stop is part of an active campus visit; show the visit's map.
        if (visit != null && appointment.status == "checked_in") {
            loadVisit(visit.id)
            return@launchTask
        }
        val tracking = if (appointment.status == "checked_in") {
            runCatching { repository.tracking(id) }.getOrNull()
        } else null
        _state.update { it.copy(selectedAppointment = appointment, tracking = tracking) }
    }

    fun closeAppointment() = _state.update {
        val inVisit = it.selectedVisit != null
        it.copy(
            selectedAppointment = null,
            tracking = if (inVisit) it.tracking else null,
            campusMap = if (inVisit) it.campusMap else null,
        )
    }

    fun openVisit(id: Long) = launchTask { loadVisit(id) }

    fun closeVisit() = _state.update {
        it.copy(selectedVisit = null, selectedAppointment = null, tracking = null, campusMap = null)
    }

    /**
     * Loads the campus map without a spinner. Without a connection, the last copy saved
     * on the phone for this visit is used, so the map keeps its boundary and pins.
     */
    fun loadCampusMap(appointmentId: Long) {
        viewModelScope.launch {
            val map = runCatching { repository.campusMap(appointmentId) }.getOrNull()
                ?: repository.cachedCampusMap(appointmentId)
                ?: return@launch
            _state.update { it.copy(campusMap = map) }
            // Directions must work where the signal doesn't, so their photos are saved now.
            runCatching { repository.saveDirectionPhotos(map) }
        }
    }

    /** "I can't find it": tells the office which step the visitor stopped at. */
    suspend fun askOfficeForHelp(stopAppointmentId: Long, stepNumber: Int?): HelpResult = try {
        if (repository.requestDirectionHelp(stopAppointmentId, stepNumber).officeTold) HelpResult.TOLD else HelpResult.NO_STAFF
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        HelpResult.FAILED
    }

    private val arrivalReports = mutableMapOf<Long, Job>()

    /**
     * Reports an arrival at office stop [stopAppointmentId]. Without a connection it tries
     * again every 30 seconds (for about 10 minutes); a refusal from the server is final.
     * The campus map is then reloaded so the arrival shows as recorded.
     */
    fun reportArrival(campusMapAppointmentId: Long, stopAppointmentId: Long, method: String, distanceMeters: Double?, accuracyMeters: Double?) {
        if (arrivalReports[stopAppointmentId]?.isActive == true) return
        arrivalReports[stopAppointmentId] = viewModelScope.launch {
            val request = ArrivalRequest(stopAppointmentId, method, distanceMeters, accuracyMeters)
            repeat(ARRIVAL_REPORT_ATTEMPTS) {
                try {
                    repository.reportArrival(request)
                    loadCampusMap(campusMapAppointmentId)
                    return@launch
                } catch (error: ApiException) {
                    if (error.statusCode in 400..499) return@launch
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // No connection: keep the arrival and try again.
                }
                delay(ARRIVAL_RETRY_MILLIS)
            }
        }
    }

    private val meetingOverReports = mutableMapOf<Long, Job>()

    /**
     * "Is your meeting over?" Yes (NEXT_STOP.md): reminds the office of stop [stopAppointmentId]
     * to mark the meeting done. The visitor is guided on at once; without a connection this tries
     * again like an arrival, and a refusal from the server is final.
     */
    fun reportMeetingOver(stopAppointmentId: Long) {
        if (meetingOverReports[stopAppointmentId]?.isActive == true) return
        meetingOverReports[stopAppointmentId] = viewModelScope.launch {
            repeat(ARRIVAL_REPORT_ATTEMPTS) {
                try {
                    repository.reportMeetingOver(stopAppointmentId)
                    return@launch
                } catch (error: ApiException) {
                    if (error.statusCode in 400..499) return@launch
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // No connection: try again.
                }
                delay(ARRIVAL_RETRY_MILLIS)
            }
        }
    }

    /** Gives location consent again; [onConsentGranted] then restarts sharing on the phone. */
    fun resumeSharing(appointmentId: Long, onConsentGranted: () -> Unit) = launchTask(showBusy = false) {
        repository.grantConsent(appointmentId)
        onConsentGranted()
        _state.update { it.copy(message = "Location sharing is on again.") }
    }

    fun pollSelectedVisit(id: Long) {
        viewModelScope.launch {
            if (_state.value.selectedVisit?.id != id) return@launch
            val visit = runCatching { repository.visit(id) }.getOrNull() ?: return@launch
            val tracking = visitTracking(visit)
            if (_state.value.selectedVisit?.id != id) return@launch
            _state.update { it.copy(selectedVisit = visit, tracking = tracking) }
        }
    }

    private suspend fun loadVisit(id: Long) {
        val visit = repository.visit(id)
        val tracking = visitTracking(visit)
        _state.update { it.copy(selectedVisit = visit, selectedAppointment = null, tracking = tracking) }
    }

    private suspend fun visitTracking(visit: VisitDto): TrackingData? {
        val trackingId = visit.trackingAppointmentId
        return if (visit.status == "checked_in" && trackingId != null) {
            runCatching { repository.tracking(trackingId) }.getOrNull()
        } else null
    }

    fun loadStopAvailability(officeCode: String, date: String) = launchTask(showBusy = false) {
        val result = repository.availability(officeCode, date)
        _state.update { it.copy(stopAvailability = it.stopAvailability + (stopAvailabilityKey(officeCode, date) to result)) }
    }

    fun createVisit(visitType: String, stops: List<VisitStopRequest>, people: List<PersonRequest> = emptyList()) = launchTask {
        val visit = repository.createVisit(visitType, stops, people)
        _state.update {
            it.copy(
                selectedVisit = visit,
                stopAvailability = emptyMap(),
                message = if (visitType == "walk_in") {
                    "Walk-in pass ready for every office. Present it to Security with a valid ID."
                } else {
                    "Visit submitted. Each office reviews its own stop; your pass appears after the first approval."
                },
            )
        }
        refreshAppointments()
    }

    fun cancelVisit(id: Long, reason: String) = launchTask {
        repository.cancelVisit(id, reason.trim())
        _state.update { it.copy(message = "Visit cancelled.", selectedVisit = null, selectedAppointment = null) }
        refreshAppointments()
    }

    fun refreshSelectedAppointment() {
        _state.value.selectedAppointment?.id?.let(::openAppointment)
    }

    fun pollSelectedAppointment(id: Long) {
        viewModelScope.launch {
            if (_state.value.selectedAppointment?.id != id) return@launch
            val appointment = runCatching { repository.appointment(id) }.getOrNull() ?: return@launch
            if (_state.value.selectedAppointment?.id != id) return@launch
            val tracking = if (appointment.status == "checked_in") {
                runCatching { repository.tracking(id) }.getOrNull()
            } else null
            _state.update { it.copy(selectedAppointment = appointment, tracking = tracking) }
        }
    }

    fun refreshTrackingSilently(id: Long) {
        viewModelScope.launch {
            val tracking = runCatching { repository.tracking(id) }.getOrNull() ?: return@launch
            if (_state.value.selectedAppointment?.id == id) {
                _state.update { it.copy(tracking = tracking) }
            }
        }
    }

    fun cancelAppointment(id: Long, reason: String) = launchTask {
        repository.cancelAppointment(id, reason.trim())
        _state.update { it.copy(message = "Appointment cancelled.", selectedAppointment = null) }
        refreshAppointments()
    }

    fun acceptProposedTime(proposalId: Long, slotId: Long) = launchTask {
        val message = repository.respondToReschedule(proposalId, "accept", slotId)
        _state.update {
            it.copy(message = message ?: "Schedule accepted. Your visitor pass is ready.", selectedAppointment = null)
        }
        refreshAppointments()
        _state.value.selectedVisit?.id?.let(::pollSelectedVisit)
    }

    /**
     * Declines every proposed time and opens the booking form with this request's office,
     * purpose, and subject already filled in, so the visitor only picks a new time.
     */
    fun declineAndRebook(proposalId: Long, appointment: AppointmentDto) = launchTask {
        repository.respondToReschedule(proposalId, "decline", null)
        _state.update {
            it.copy(
                message = "Proposed times declined. Pick a new time below.",
                selectedAppointment = null,
                selectedVisit = null,
                tracking = null,
                bookingPrefill = BookingPrefill(
                    officeCode = appointment.office.code,
                    purpose = appointment.purpose,
                    subject = appointment.subject,
                    details = appointment.additionalDetails,
                ),
            )
        }
        refreshAppointments()
    }

    fun consumeBookingPrefill() = _state.update { it.copy(bookingPrefill = null) }

    fun refreshTracking(id: Long) = launchTask {
        _state.update { it.copy(tracking = repository.tracking(id)) }
    }

    fun withdrawConsent(id: Long) = launchTask {
        repository.withdrawConsent(id)
        _state.update { it.copy(message = "Location consent withdrawn and sharing stopped.") }
        val visitId = _state.value.selectedVisit?.id
        if (visitId != null) loadVisit(visitId) else openAppointment(id)
    }

    /**
     * Quietly reloads notifications. When a new one has arrived, the visit list is reloaded
     * too, because a notification means an office or Security changed a visit.
     */
    fun refreshNotifications() {
        viewModelScope.launch {
            if (!_state.value.signedIn) return@launch
            val data = runCatching { repository.notifications() }.getOrNull() ?: return@launch
            val previousNewest = _state.value.notifications.maxOfOrNull { it.id } ?: 0L
            _state.update { it.copy(notifications = data.notifications, unreadCount = data.unreadCount) }
            if ((data.notifications.maxOfOrNull { it.id } ?: 0L) > previousNewest) refreshAppointments()
        }
    }

    fun markNotificationRead(id: Long) = launchTask(showBusy = false) {
        repository.markNotificationRead(id)
        _state.update { current ->
            current.copy(
                notifications = current.notifications.map {
                    if (it.id == id) it.copy(readAt = "read") else it
                },
                unreadCount = (current.unreadCount - 1).coerceAtLeast(0),
            )
        }
    }

    fun markAllNotificationsRead() = launchTask(showBusy = false) {
        repository.markNotificationRead(all = true)
        _state.update { current ->
            current.copy(
                notifications = current.notifications.map { it.copy(readAt = it.readAt ?: "read") },
                unreadCount = 0,
            )
        }
    }

    fun updateProfile(name: String, contact: String) = launchTask {
        val user = repository.updateProfile(name.trim(), contact.trim())
        _state.update { it.copy(user = user, message = "Profile updated.") }
    }

    fun logout() = launchTask {
        repository.logout()
    }

    /** Fetches the visits again too, so the count of bookings, and being on campus, are current. */
    fun openAccountDeletion() {
        _state.update { it.copy(accountDeletion = AccountDeletion(onCampus = onCampusNow(it.appointments))) }
        refreshAppointments()
    }

    fun closeAccountDeletion() = _state.update {
        if (it.accountDeletion?.busy == true) it else it.copy(accountDeletion = null)
    }

    /**
     * Profile → Delete my account. The server checks [password] and deletes the account; this phone then
     * signs out and the sign-in screen says so. A wrong password, or being on campus, stays in the dialog.
     */
    fun deleteAccount(password: String) {
        if (_state.value.accountDeletion?.busy == true) return
        if (password.isBlank()) {
            _state.update { it.copy(accountDeletion = AccountDeletion(error = "Enter your password to confirm.")) }
            return
        }
        _state.update { it.copy(accountDeletion = AccountDeletion(busy = true)) }
        viewModelScope.launch {
            try {
                repository.deleteAccount(_state.value.user?.id, password)
                signedOutMessage = "Your account was deleted. Thank you for visiting ISATU."
                repository.forgetSession()
            } catch (error: Exception) {
                _state.update { it.copy(accountDeletion = AccountDeletion(error = readableError(error))) }
            }
        }
    }

    fun clearBanner() = _state.update { it.copy(error = null, message = null) }

    private fun refreshAppointments() {
        viewModelScope.launch {
            runCatching { repository.appointments() }.onSuccess { appointments ->
                _state.update { it.copy(appointments = appointments) }
            }
        }
    }

    private fun syncFirebaseToken() {
        val application = getApplication<Application>()
        if (FirebaseApp.getApps(application).isEmpty()) return
        FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
            viewModelScope.launch { runCatching { repository.registerDevice(token) } }
        }
    }

    private fun launchTask(showBusy: Boolean = true, block: suspend () -> Unit) {
        viewModelScope.launch {
            if (showBusy) _state.update { it.copy(busy = true, error = null, message = null) }
            try {
                block()
                if (showBusy) _state.update { it.copy(busy = false) }
            } catch (error: Exception) {
                _state.update { it.copy(busy = false, error = readableError(error)) }
            }
        }
    }

    /** What to tell the person when something fails: the server's words, never a Java error's. */
    private fun readableError(error: Exception): String {
        val apiError = error as? ApiException
        if (apiError != null) {
            return apiError.fieldErrors.values.firstOrNull { it.isNotBlank() } ?: apiError.message
        }
        Log.w(TAG, "Request failed", error)
        return when (error) {
            // A reply the app can't read. MalformedJsonException is an IOException, so it goes first.
            is JsonParseException, is MalformedJsonException ->
                "The app couldn't read the server's reply. Try again in a moment."
            is IOException -> "Can't reach ISATU Visits. Check your internet connection and try again."
            else -> error.message ?: "Something went wrong. Try again in a moment."
        }
    }

    private companion object {
        const val TAG = "ISATUVisits"
        const val ARRIVAL_REPORT_ATTEMPTS = 20
        const val ARRIVAL_RETRY_MILLIS = 30_000L
    }

    class Factory(private val application: Application) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T = AppViewModel(application) as T
    }
}
