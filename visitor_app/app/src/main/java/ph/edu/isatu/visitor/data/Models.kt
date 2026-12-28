package ph.edu.isatu.visitor.data

data class ApiMeta(
    val apiVersion: String = "",
    val requestId: String = "",
)

data class ApiEnvelope<T>(
    val success: Boolean = false,
    val data: T? = null,
    val message: String? = null,
    val errors: Map<String, Any?>? = null,
    val meta: ApiMeta? = null,
)

data class UserDto(
    val id: Long = 0,
    val email: String = "",
    val username: String = "",
    val fullName: String = "",
    val contactNumber: String = "",
    val emailVerified: Boolean = false,
    val role: String = "visitor",
    /** The Terms and Privacy Notice version this account last agreed to, as the server recorded it. */
    val noticeVersion: String = "",
)

data class LoginRequest(
    val identifier: String,
    val password: String,
    val installationId: String,
    val deviceName: String,
)

data class LoginData(
    val accessToken: String = "",
    val tokenType: String = "Bearer",
    val expiresAt: String = "",
    val user: UserDto = UserDto(),
)

/**
 * Starts a visitor account. Nothing exists until the code emailed to [email] is entered
 * ([ConfirmSignupRequest]).
 */
data class RegisterRequest(
    val email: String,
    val fullName: String,
    val contactNumber: String,
    val password: String,
    /** A visitor agrees to share their location while on campus. */
    val trackingConsent: Boolean,
    val consentVersion: String,
)

/** The code is on its way. [developmentCode] is only sent by a server in development mode. */
data class SignupCodeData(
    val verificationRequired: Boolean = true,
    val requestId: Long = 0,
    val email: String = "",
    val expiresAt: String = "",
    val resendAfterSeconds: Int = 60,
    val developmentCode: String? = null,
)

data class ConfirmSignupRequest(
    val requestId: Long,
    val code: String,
    val installationId: String,
    val deviceName: String,
)

data class ResendCodeRequest(val requestId: Long)

data class PasswordResetRequest(val email: String)
/** "Forgot password?" sent its 6-digit code. The reply is the same whether or not the email has an account. */
data class PasswordResetData(
    val codeMinutes: Int = 15,
    val resendAfterSeconds: Int = 60,
    /** Only from a server on a developer's computer, so it can be tried without email. */
    val developmentResetToken: String? = null,
)
data class ResetPasswordRequest(val email: String, val token: String, val newPassword: String)
data class ProfileData(val user: UserDto = UserDto())
data class ProfileUpdateRequest(val fullName: String, val contactNumber: String)

/** "I agree" on the notice's agree-again screen, kept on the server (api/v1/notice_agreement.php). */
data class NoticeAgreementRequest(val version: String)

/** Profile → Delete my account (api/v1/account_delete.php). */
data class AccountDeleteRequest(val password: String)
data class AccountDeleteData(val deleted: Boolean = false, val cancelledVisits: Int = 0)

data class OfficeRuleDto(
    val dayOfWeek: Int = 1,
    val startTime: String = "",
    val endTime: String = "",
    val capacity: Int? = null,
)

/** Right now: [state] "open", "break", "closed", "paused" or "not_accepting", with its name and end. */
data class OfficeOpenDto(
    val state: String = "open",
    val label: String = "",
    val until: String? = null,
)

/** What someone who comes now finds there: [line] is "Free now", "Full until 10:30 AM", "Opens 1:00 PM"… */
data class WalkInStateDto(
    val kind: String = "free",
    val line: String = "",
    /** One sentence when no walk-in is possible, or null. */
    val blocked: String? = null,
    val opensAt: String? = null,
)

/** [state] "in", "later" today, "away" or "off"; [text] is "In today until 5:00 PM". */
data class OfficePersonStatusDto(val state: String = "", val text: String = "")

/** Someone in an office a visitor can ask for (PEOPLE_AND_WALKINS.md). [days] counts from Monday, 1. */
data class OfficePersonDto(
    val id: Long = 0,
    val name: String = "",
    val position: String = "",
    val status: OfficePersonStatusDto = OfficePersonStatusDto(),
    val days: List<Int> = emptyList(),
)

data class OfficeDto(
    val code: String = "",
    val name: String = "",
    /** Where the office is, e.g. "CCI Building, 2nd floor, Room 201". */
    val location: String = "",
    /** The part of the campus it is in, like "Old Site"; empty when not set. */
    val site: String = "",
    val people: List<OfficePersonDto> = emptyList(),
    val walkIn: WalkInStateDto = WalkInStateDto(),
    val openStatus: OfficeOpenDto = OfficeOpenDto(),
    val acceptingVisitors: Boolean = false,
    val unavailableReason: String = "",
    val availableAgainAt: String? = null,
    val slotDurationMinutes: Int = 30,
    val maximumVisitorsPerSlot: Int = 1,
    val weeklyHours: List<OfficeRuleDto> = emptyList(),
)

/** What stops this visitor from a walk-in or a booking now: one sentence, or null. */
data class BookingLimitsDto(
    val walkInBlocked: String? = null,
    val bookingBlocked: String? = null,
)

data class OfficesData(
    val offices: List<OfficeDto> = emptyList(),
    val limits: BookingLimitsDto = BookingLimitsDto(),
    val timezone: String = "Asia/Manila",
)

/** One time of a day, [free] or taken. */
data class DayTimeDto(
    val scheduledStartAt: String = "",
    val scheduledEndAt: String = "",
    val free: Boolean = false,
)

data class AvailabilityData(
    val officeCode: String = "",
    val officeName: String = "",
    val date: String = "",
    val timezone: String = "Asia/Manila",
    val slotDurationMinutes: Int = 30,
    val acceptingVisitors: Boolean = false,
    val message: String? = null,
    /** The free times and the taken ones, in order. */
    val times: List<DayTimeDto> = emptyList(),
)

/** The walk-in offer of an office, or of one person there (booking_options.php). */
data class WalkInOfferDto(
    /** "free", "next", "shut", "full" or "off". */
    val kind: String = "free",
    val line: String = "",
    /** Why no walk-in is possible, or null. */
    val blocked: String? = null,
    /** Only the chosen person can't be seen: anyone in the office still can. */
    val personBlocked: Boolean = false,
    /** Why there is no sure time within the hour, or empty. */
    val why: String = "",
    /** The time the pass keeps, when there is one, and until when to be at the gate for it. */
    val start: String? = null,
    val keptUntil: String? = null,
    /** The time comes with the guard's scan. */
    val afterScan: Boolean = false,
)

/** A day that can be booked: [free] times left, or [why] none ("Full", "Closed", "Away", "Not in"). */
data class BookingDayDto(val date: String = "", val free: Int = 0, val why: String = "")

/** GET booking_options.php: "When do you want to come?" */
data class BookingOptionsData(
    val officeCode: String = "",
    val walkIn: WalkInOfferDto = WalkInOfferDto(),
    val bookingBlocked: String? = null,
    /** The first time today that can still be booked. */
    val nextToday: String? = null,
    val days: List<BookingDayDto> = emptyList(),
)

/** Who a visit is for. [before] is the name it was changed from, when the office changed it. */
data class BookedPersonDto(val id: Long? = null, val name: String = "", val before: String? = null)

/**
 * The time of a walk-in. [start] is null when it has none; [lost] is the time it had. It is kept
 * until [keptUntil], or [sure] once the visitor is at the office.
 */
data class WalkInTimeDto(
    val start: String? = null,
    val end: String? = null,
    val keptUntil: String? = null,
    val sure: Boolean = false,
    val lost: String? = null,
    val afterScan: Boolean = false,
)

data class OfficeSummaryDto(val code: String = "", val name: String = "")

data class QrPassDto(
    val payload: String = "",
    val token: String = "",
    val validFrom: String = "",
    val validUntil: String = "",
    val currentlyValid: Boolean = false,
)

data class VisitorSummaryDto(
    val fullName: String = "",
    val email: String = "",
    val contactNumber: String = "",
)

data class RescheduleSlotDto(
    val id: Long = 0,
    val scheduledStartAt: String = "",
    val scheduledEndAt: String = "",
    val selected: Boolean = false,
)

data class RescheduleProposalDto(
    val id: Long = 0,
    val reason: String = "",
    val message: String = "",
    val status: String = "",
    val responseDeadline: String? = null,
    val respondedAt: String? = null,
    val createdAt: String = "",
    val slots: List<RescheduleSlotDto> = emptyList(),
)

/** The multi-stop visit an appointment belongs to; null for a single appointment. */
data class VisitSummaryDto(
    val id: Long = 0,
    val visitCode: String = "",
    val visitDate: String = "",
    val status: String = "open",
    val stopNumber: Int = 0,
    val stopCount: Int = 0,
)

/**
 * Someone who comes with the visitor (GROUP_VISITS.md): named by the visitor when booking, and
 * checked at the gate. [gateStatus]: "expected" before the gate, then "in", "absent" (didn't come)
 * or "refused" (the name on their ID didn't match). They have no account and are never tracked.
 */
data class PersonDto(
    val id: Long = 0,
    val fullName: String = "",
    val isAdult: Boolean = true,
    val addedAtGate: Boolean = false,
    /** The name as booked, when the guard fixed it to match the ID. */
    val bookedName: String? = null,
    val gateStatus: String = "expected",
    val idTypeShown: String = "",
    val noIdReason: String = "",
    val checkedInAt: String? = null,
    /** Set when they left before the rest of the group. */
    val leftAt: String? = null,
)

/** One person the visitor adds when booking: the name as on their ID, and 18 or older or not. */
data class PersonRequest(val fullName: String, val isAdult: Boolean)

data class ChangePeopleRequest(
    val appointmentId: Long? = null,
    val visitId: Long? = null,
    val people: List<PersonRequest>,
)

data class PeopleData(val people: List<PersonDto> = emptyList())

/** The newest visitor app on the website (app_release.php); versionCode 0 when none is published. */
data class AppReleaseData(
    val versionName: String? = null,
    val versionCode: Int = 0,
    val whatsNew: String = "",
    val publishedAt: String? = null,
    val pageUrl: String = "",
)

data class AppointmentDto(
    val id: Long = 0,
    val registrationCode: String? = null,
    val visitType: String = "appointment",
    val office: OfficeSummaryDto = OfficeSummaryDto(),
    val purpose: String = "",
    val subject: String = "",
    /** Who in the office the visit is for; null for anyone there. */
    val person: BookedPersonDto? = null,
    /** The time of a walk-in; null for a booking. */
    val walkInTime: WalkInTimeDto? = null,
    val scheduledStartAt: String = "",
    val scheduledEndAt: String = "",
    val status: String = "pending_approval",
    val statusUpdatedAt: String? = null,
    val rejectionReason: String = "",
    val checkedInAt: String? = null,
    val completedAt: String? = null,
    /** How a finished visit ended: "scan", "guard", "left_campus", or "end_of_day". */
    val checkoutMethod: String? = null,
    val createdAt: String = "",
    val qrPass: QrPassDto? = null,
    val visit: VisitSummaryDto? = null,
    val visitor: VisitorSummaryDto? = null,
    val additionalDetails: String = "",
    val rescheduleProposal: RescheduleProposalDto? = null,
    /** The people coming with the visitor. A stop of a multi-stop visit shows the visit's list. */
    val people: List<PersonDto> = emptyList(),
    /** Whether the visitor can still change [people] here (until the guard checks them in). */
    val peopleEditable: Boolean = false,
    /**
     * On campus, where this office stands in the visit (ONE_VISIT.md): "way", "here", "done",
     * "booked", "ask" or "gone", and a line like "10:30 AM, kept until 10:45 AM".
     */
    val state: String? = null,
    val line: String? = null,
)

/** An office of the visit on campus now ([RunningVisitDto]). */
data class RunningOfficeDto(
    val appointmentId: Long = 0,
    val office: OfficeSummaryDto = OfficeSummaryDto(),
    val site: String = "",
    /** At the other site: past a gate. */
    val pastGate: Boolean = false,
    val person: BookedPersonDto? = null,
    val visitType: String = "walk_in",
    val scheduledStartAt: String = "",
    val scheduledEndAt: String = "",
    val state: String = "",
    val line: String = "",
    val walkInTime: WalkInTimeDto? = null,
    val canRemove: Boolean = false,
)

/** The visit on campus now (ONE_VISIT.md): one gate scan, and offices can be added to it. */
data class RunningVisitDto(
    val appointmentId: Long = 0,
    /** Null while it is still a visit to one office. */
    val visitId: Long? = null,
    val number: String = "",
    val checkedInAt: String = "",
    /** Out for now since then; the same pass brings the visitor back in. */
    val pausedAt: String? = null,
    val qrPayload: String = "",
    val hereId: Long? = null,
    val nextId: Long? = null,
    val laterId: Long? = null,
    val canAdd: Boolean = false,
    val offices: List<RunningOfficeDto> = emptyList(),
) {
    val here: RunningOfficeDto? get() = offices.firstOrNull { it.appointmentId == hereId }
    val next: RunningOfficeDto? get() = offices.firstOrNull { it.appointmentId == nextId }
    val later: RunningOfficeDto? get() = offices.firstOrNull { it.appointmentId == laterId }
}

data class RunningVisitData(val visit: RunningVisitDto? = null)

/** An office that can be added to the visit now. */
data class OfficeOptionDto(
    val code: String = "",
    val name: String = "",
    val site: String = "",
    val pastGate: Boolean = false,
    val line: String = "",
    val canAdd: Boolean = false,
)

data class OfficeOptionsData(val offices: List<OfficeOptionDto> = emptyList())

/** [how]: "go" (a time is kept), "wait" (no sure time) or "later" (a time today the office approves). */
data class WhenChoiceDto(val how: String = "", val title: String = "", val note: String = "")

data class LaterTimeDto(val start: String = "", val end: String = "", val free: Boolean = false)

/** When the visitor can go to an office from inside (running_visit.php?office_code=). */
data class WhenChoicesData(
    val office: OfficeOptionDto = OfficeOptionDto(),
    val blocked: String? = null,
    val why: String = "",
    val choices: List<WhenChoiceDto> = emptyList(),
    val laterTimes: List<LaterTimeDto> = emptyList(),
    /** "Old Site" when the office is past the gate. */
    val otherSite: String = "",
    val people: List<OfficePersonDto> = emptyList(),
)

/** POST running_visit.php: [action] "add" an office, or "remove" the one with [appointmentId]. */
data class ChangeVisitRequest(
    val action: String,
    val appointmentId: Long? = null,
    val officeCode: String? = null,
    val how: String? = null,
    val start: String? = null,
    val personId: Long? = null,
    val purpose: String? = null,
    val subject: String? = null,
)

data class ChangeVisitData(val addedId: Long = 0, val visit: RunningVisitDto? = null)

/**
 * One campus trip with several office stops on the same day. Each stop is approved
 * by its own office; the visit has a single QR pass and a single tracking session.
 */
data class VisitDto(
    val id: Long = 0,
    val visitCode: String = "",
    val visitDate: String = "",
    val status: String = "open",
    val checkedInAt: String? = null,
    val completedAt: String? = null,
    /** How a finished visit ended: "scan", "guard", "left_campus", or "end_of_day". */
    val checkoutMethod: String? = null,
    val trackingAppointmentId: Long? = null,
    val currentStopId: Long? = null,
    /** Out for now since then (ONE_VISIT.md). */
    val pausedAt: String? = null,
    /** On campus: another office can be added. */
    val canAdd: Boolean = false,
    val qrPass: QrPassDto? = null,
    val stops: List<AppointmentDto> = emptyList(),
    /** The people coming with the visitor, on the visit's one pass. */
    val people: List<PersonDto> = emptyList(),
    val peopleEditable: Boolean = false,
)

data class VisitData(val visit: VisitDto = VisitDto())

data class VisitStopRequest(
    val officeCode: String,
    val purpose: String,
    val subject: String,
    val additionalDetails: String,
    val scheduledStartAt: String,
    val scheduledEndAt: String,
    val personId: Long? = null,
)

data class CreateVisitRequest(
    /** "appointment" (scheduled stops) or "walk_in" (immediate pass, no times). */
    val visitType: String,
    val stops: List<VisitStopRequest>,
    val deviceName: String,
    val locationConsent: LocationConsentRequest,
    val people: List<PersonRequest> = emptyList(),
)

data class CancelVisitRequest(val visitId: Long, val reason: String)
data class VisitActionData(val visitId: Long = 0, val status: String = "", val cancelledStops: Int = 0)

data class AppointmentsData(
    val appointments: List<AppointmentDto> = emptyList(),
    val runningVisit: RunningVisitDto? = null,
    val pagination: PaginationDto = PaginationDto(),
)

data class AppointmentData(val appointment: AppointmentDto = AppointmentDto())
data class PaginationDto(val hasMore: Boolean = false, val nextBeforeId: Long? = null)

data class LocationConsentRequest(val granted: Boolean, val version: String)

data class CreateAppointmentRequest(
    val visitType: String,
    val officeCode: String,
    val purpose: String,
    val subject: String,
    val additionalDetails: String,
    val scheduledStartAt: String,
    val scheduledEndAt: String,
    val deviceName: String,
    val locationConsent: LocationConsentRequest,
    val people: List<PersonRequest> = emptyList(),
    val personId: Long? = null,
)

data class CancelAppointmentRequest(val appointmentId: Long, val reason: String)
data class AppointmentActionData(val appointmentId: Long = 0, val status: String = "")
data class RescheduleResponseRequest(
    val proposalId: Long,
    val action: String,
    val selectedSlotId: Long? = null,
)

data class NotificationDto(
    val id: Long = 0,
    val appointmentId: Long? = null,
    val type: String = "",
    val title: String = "",
    val message: String = "",
    val data: Map<String, Any?>? = null,
    val readAt: String? = null,
    val createdAt: String = "",
)

data class NotificationsData(
    val notifications: List<NotificationDto> = emptyList(),
    val unreadCount: Int = 0,
    val pagination: PaginationDto = PaginationDto(),
)

data class NotificationReadRequest(val notificationId: Long? = null, val markAll: Boolean = false)
data class UpdatedData(val updated: Int = 0)

data class DeviceRegistrationRequest(
    val installationId: String,
    val fcmToken: String,
    val appVersion: String,
    val deviceModel: String,
)

data class DeviceUnregisterRequest(val installationId: String)
data class DeviceData(val deviceId: Long = 0, val queuedNotifications: Int = 0)

data class ConsentDto(
    val id: Long = 0,
    val version: String = "",
    val consentedAt: String? = null,
    val withdrawnAt: String? = null,
    val active: Boolean = false,
)

data class ConsentData(
    val consent: ConsentDto? = null,
    val consentId: Long? = null,
    val active: Boolean? = null,
    val withdrawnRecords: Int? = null,
)

data class ConsentActionRequest(
    val appointmentId: Long,
    val action: String,
    val consentVersion: String? = null,
)

data class TrackingPolicyDto(
    val uploadIntervalSeconds: Int = 15,
    val offlineUploadGraceHours: Int = 24,
    val maximumBatchPoints: Int = 100,
    val retentionDays: Int = 90,
)

data class TrackingSessionDto(
    val id: Long = 0,
    val clientSessionId: String = "",
    val installationId: String = "",
    val startedAt: String = "",
    val lastUploadAt: String? = null,
    val endedAt: String? = null,
    val endedReason: String? = null,
    val active: Boolean = false,
)

data class TrackingData(
    val appointmentId: Long = 0,
    val appointmentStatus: String = "",
    val trackingAllowed: Boolean = false,
    val session: TrackingSessionDto? = null,
    val policy: TrackingPolicyDto = TrackingPolicyDto(),
    val serverTime: String? = null,
)

data class TrackingActionRequest(
    val appointmentId: Long,
    val action: String,
    val clientSessionId: String? = null,
)

data class LocationPointRequest(
    val clientEventId: String,
    val latitude: Double,
    val longitude: Double,
    val accuracy: Double?,
    val capturedAt: String,
)

data class LocationBatchRequest(
    val trackingSessionId: Long,
    val points: List<LocationPointRequest>,
)

data class LocationBatchData(
    val trackingSessionId: Long = 0,
    val accepted: Int = 0,
    val duplicates: Int = 0,
    val serverTime: String = "",
)

data class CampusPointDto(val latitude: Double = 0.0, val longitude: Double = 0.0)

/**
 * A campus gate. [use] is "both", "in" (way in only) or "out" (way out only); [site] names the
 * part of the campus it opens onto, like "Old Site", or is empty on a campus with one site. An
 * older server sends neither, and every gate counts as both ways on one site.
 */
data class CampusGateDto(
    val name: String = "",
    val latitude: Double = 0.0,
    val longitude: Double = 0.0,
    val use: String = "both",
    val site: String = "",
)

/** One step from the building door to the office door (Campus Map > Inside). */
data class DirectionStepDto(
    val text: String = "",
    /** Relative to the site, like uploads/directions/abc.jpg; empty when the step has no photo. */
    val photo: String = "",
)

/** One office stop on the campus map. Coordinates are null until an admin places the pin. */
data class CampusStopDto(
    /** On campus, where it stands in the visit, and its time in one line ([AppointmentDto.state]). */
    val state: String? = null,
    val line: String = "",
    val appointmentId: Long = 0,
    val officeCode: String = "",
    val label: String = "",
    /** Where the office is, from the Office Directory, e.g. "CCI building, room 201". */
    val location: String = "",
    val description: String = "",
    /** Where the office is inside its building, and how to get there from the door. */
    val building: String = "",
    val floor: String = "",
    val room: String = "",
    val visitorMessage: String = "",
    val directionSteps: List<DirectionStepDto> = emptyList(),
    val latitude: Double? = null,
    val longitude: Double? = null,
    val status: String = "",
    val visitType: String = "appointment",
    val scheduledStartAt: String? = null,
    val scheduledEndAt: String? = null,
    /** Set once the visitor's arrival at this office was confirmed (arrival.php). */
    val arrivedAt: String? = null,
    /** "gps" or "visitor". */
    val arrivalMethod: String? = null,
    /** When the meeting ended; null before that, or from an older server. */
    val completedAt: String? = null,
    /**
     * "staff" when the office pressed Mark meeting done, "schedule" when its booked time ran out
     * first; null while it goes on, or from an older server.
     */
    val completedBy: String? = null,
    /** The part of the campus the office is on, like "New Site"; empty when the campus has one. */
    val site: String = "",
)

/**
 * A walking route an administrator recorded in Campus Map → Routes. [points] are
 * [latitude, longitude] pairs from the route's start (usually a gate) to the office.
 */
data class WalkingRouteDto(
    val id: Long = 0,
    /** Empty for a crossing: a walk from one site's gate to another's, for no office. */
    val officeCode: String = "",
    val name: String = "",
    val startLabel: String = "",
    val distanceMeters: Double = 0.0,
    val points: List<List<Double>> = emptyList(),
    /** "office" or "crossing". */
    val kind: String = "office",
    /** A crossing's end gate. */
    val endLabel: String = "",
)

/**
 * How far from the route line the arrow stays on it (Campus map › Routes in the Admin): within
 * [snapMeters], up to [weakGpsMeters] with weak GPS or while the visitor walks along it. An
 * older server sends nothing, and these defaults apply (RouteSnapper).
 */
data class RouteLineDto(
    val snapMeters: Double = 15.0,
    val weakGpsMeters: Double = 25.0,
)

/** The server's rules for confirming that a visitor left the campus. */
data class ExitPolicyDto(
    val minimumAccuracyMeters: Double = 50.0,
    val outsideConfirmationPoints: Int = 3,
    val outsideConfirmationSeconds: Int = 300,
    val boundaryBufferMeters: Double = 25.0,
    /** An office later today: staying outside then keeps the visit instead of ending it (ONE_VISIT.md). */
    val laterVisitAt: String? = null,
)

/**
 * GET campus_map.php: the boundary, gates, and where the visitor is going. [destination]
 * is null once every office stop is done, when the visitor should head back to a gate.
 */
data class CampusMapData(
    val appointmentId: Long = 0,
    val campusConfigured: Boolean = false,
    val campusUpdatedAt: String? = null,
    val campusBoundary: List<CampusPointDto> = emptyList(),
    val gates: List<CampusGateDto> = emptyList(),
    val destination: CampusStopDto? = null,
    val stops: List<CampusStopDto> = emptyList(),
    /** Every recorded walking route; the app guides along them (WalkwayPlanner). */
    val walkingRoutes: List<WalkingRouteDto> = emptyList(),
    val exitPolicy: ExitPolicyDto = ExitPolicyDto(),
    /** GPS must place the visitor this close to the office pin to count as arrived. */
    val arrivalDistanceMeters: Double = 3.0,
    /** ...from a reading at least this accurate. */
    val arrivalMaxAccuracyMeters: Double = 8.0,
    /** Keeping the arrow on the route line: the Admin's two distances. */
    val routeLine: RouteLineDto = RouteLineDto(),
    /**
     * The site the guards last saw the visitor on (a gate pass or a finished meeting), or empty
     * when the server cannot tell or the campus has one site.
     */
    val currentSite: String = "",
    /** True after a guard let the visitor through toward another site and before the next gate. */
    val betweenSites: Boolean = false,
    val serverTime: String? = null,
)

/** POST arrival.php: the visitor reached an office stop. */
data class ArrivalRequest(
    val appointmentId: Long,
    /** "gps" or "visitor". */
    val method: String,
    val distanceMeters: Double?,
    val accuracyMeters: Double?,
)

data class ArrivalData(
    val appointmentId: Long = 0,
    val arrivedAt: String? = null,
    val arrivalMethod: String? = null,
    val alreadyRecorded: Boolean = false,
)

/** POST direction_help.php: "I can't find it". [stepNumber] counts from 1. */
data class DirectionHelpRequest(val appointmentId: Long, val stepNumber: Int?)

/** POST meeting_over.php: the visitor says the meeting at this stop is over (NEXT_STOP.md). */
data class MeetingOverRequest(val appointmentId: Long)

data class DirectionHelpData(
    val appointmentId: Long = 0,
    /** False when the office has no active staff account to tell. */
    val officeTold: Boolean = false,
    val alreadyTold: Boolean = false,
)
