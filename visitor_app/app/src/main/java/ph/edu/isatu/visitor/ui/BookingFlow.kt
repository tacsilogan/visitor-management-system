package ph.edu.isatu.visitor.ui

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ph.edu.isatu.visitor.BuildConfig
import ph.edu.isatu.visitor.data.ApiException
import ph.edu.isatu.visitor.data.AppointmentDto
import ph.edu.isatu.visitor.data.BookingOptionsData
import ph.edu.isatu.visitor.data.CreateAppointmentRequest
import ph.edu.isatu.visitor.data.DayTimeDto
import ph.edu.isatu.visitor.data.LocationConsentRequest
import ph.edu.isatu.visitor.data.PersonRequest
import ph.edu.isatu.visitor.data.VisitorRepository

/** Book a visit: the answers so far, and what the server said about the times. */
data class BookingState(
    /** The steps are on screen. Closed, the answers are kept and Home offers to finish them. */
    val open: Boolean = false,
    val draft: BookingDraft = BookingDraft(),
    val options: Map<String, BookingOptionsData> = emptyMap(),
    val times: Map<String, List<DayTimeDto>> = emptyMap(),
    /** Loading the times, checking the answers, or sending. */
    val busy: Boolean = false,
    /** Why the times couldn't be loaded, or null. */
    val failed: String? = null,
)

fun VisitorUiState.bookingFacts(): BookingFacts = BookingFacts(
    offices = offices,
    options = booking.options,
    times = booking.times,
    visitRunning = runningVisit?.let {
        if (it.pausedAt == null) "You're on campus now. Add the office to your visit instead." else "You're out for now. Show your pass at the gate first."
    },
    booked = appointments.filter { it.visitType == APPOINTMENT && it.status in activeAppointmentStatuses },
)

/**
 * Moves the visitor through the steps of [BookingDraft] and talks to the server for them: the
 * walk-in offer, the free days and times, one more check before the Check page and before sending.
 * [onBooked] runs after a visit is made.
 */
class BookingFlow(
    private val scope: CoroutineScope,
    private val repository: VisitorRepository,
    private val state: MutableStateFlow<VisitorUiState>,
    private val explain: (Exception) -> String,
    private val onBooked: () -> Unit,
) {
    private var job: Job? = null
    private val booking get() = state.value.booking
    private val facts get() = state.value.bookingFacts()

    private fun put(change: (BookingState) -> BookingState) = state.update { it.copy(booking = change(it.booking)) }
    private fun put(draft: BookingDraft) = put { it.copy(draft = draft) }

    fun open() {
        put { it.copy(open = true, failed = null) }
        refresh()
    }

    /** Leaves the steps. The answers stay for "Finish your booking" on Home. */
    fun close() {
        job?.cancel()
        put { it.copy(open = false, busy = false, failed = null) }
    }

    /** "Start over", on Home. */
    fun clear() {
        job?.cancel()
        put { BookingState() }
    }

    /** One answer. */
    fun answer(change: (BookingDraft) -> BookingDraft) {
        val before = booking.draft
        put(change(before))
        val now = booking.draft
        // The times of the day or kind just chosen.
        if (now.step == BookingStep.TIME && (now.date != before.date || now.type != before.type)) loadTimeStep(prepare = now.type != before.type)
    }

    fun back() {
        job?.cancel()
        val before = booking.draft.back(facts)
        if (before == null) close() else put { it.copy(draft = before, busy = false, failed = null) }
    }

    /** Opens a step that was answered before, from the step names or a Change button. */
    fun goTo(change: (BookingDraft) -> BookingDraft) {
        job?.cancel()
        put { it.copy(draft = change(it.draft), busy = false, failed = null) }
        if (booking.draft.step == BookingStep.TIME) loadTimeStep(prepare = true)
    }

    /** The one button at the bottom. */
    fun next() {
        if (booking.busy) return
        val draft = booking.draft
        val problem = draft.problem()
        when {
            draft.step == BookingStep.CHECK -> send()
            problem.isNotBlank() -> put(draft.copy(error = problem))
            else -> {
                val answered = if (draft.step == BookingStep.PERSON) draft.change { it.copy(askPersonAgain = false) } else draft
                val step = answered.nextStep(facts)
                if (step != BookingStep.CHECK && !answered.editing) goTo { answered.open(step) } else check(answered)
            }
        }
    }

    /** Every answer against the server's times of this moment, then the Check page or what is open. */
    private fun check(answered: BookingDraft) = work {
        put(answered)
        loadAll(answered)
        land(booking.draft.fixed(facts))
    }

    private suspend fun land(draft: BookingDraft): Boolean {
        val open = draft.firstOpen(facts)
        put(open ?: draft.checked())
        if (open?.step == BookingStep.TIME) loadTimes(prepare = true)
        return open == null
    }

    private fun send() = work {
        loadAll(booking.draft)
        val draft = booking.draft.fixed(facts)
        if (!land(draft)) return@work
        try {
            val offices = draft.inOrder().map { it.value.toStop(draft.walkIn) }
            if (offices.size == 1) {
                val stop = offices.first()
                val appointment = repository.createAppointment(
                    CreateAppointmentRequest(
                        visitType = draft.type,
                        officeCode = stop.officeCode,
                        purpose = stop.purpose,
                        subject = stop.subject,
                        additionalDetails = stop.additionalDetails,
                        scheduledStartAt = stop.scheduledStartAt,
                        scheduledEndAt = stop.scheduledEndAt,
                        deviceName = repository.installationStore.deviceName,
                        locationConsent = LocationConsentRequest(true, BuildConfig.CONSENT_VERSION),
                        people = draft.people,
                        personId = stop.personId,
                    ),
                )
                state.update { it.copy(booking = BookingState(), selectedAppointment = appointment, justBooked = true, error = null, message = null) }
            } else {
                val visit = repository.createVisit(draft.type, offices, draft.people)
                state.update { it.copy(booking = BookingState(), selectedVisit = visit, justBooked = true, error = null, message = null) }
            }
            onBooked()
        } catch (error: ApiException) {
            // Someone took the time a moment ago, or a limit was reached: say it where it can be fixed.
            val reason = explain(error)
            if (error.statusCode == 401) throw error
            loadAll(booking.draft)
            if (land(booking.draft.fixed(facts))) {
                put(booking.draft.copy(error = reason))
            } else if (booking.draft.notice.isBlank()) {
                put(booking.draft.copy(notice = reason))
            }
        }
    }

    /** Every 30 seconds while the steps are open: what is free changes by the minute. */
    fun refresh() {
        val draft = booking.draft
        if (!booking.open || booking.busy) return
        scope.launch {
            runCatching {
                when (draft.step) {
                    BookingStep.OFFICE, BookingStep.PERSON -> loadOffices()
                    BookingStep.TIME, BookingStep.CHECK -> loadAll(draft)
                    BookingStep.REASON -> Unit
                }
            }
        }
    }

    /** "None of these work", or "Choose another time" on a declined request: the same answers, a new time. */
    fun startFrom(appointment: AppointmentDto) {
        val listed = appointment.person?.id?.takeIf { id -> facts.office(appointment.office.code)?.people.orEmpty().any { it.id == id } }
        val answer = DraftOffice(
            officeCode = appointment.office.code,
            reason = appointment.purpose,
            need = appointment.subject,
            more = appointment.additionalDetails,
            personId = listed,
        )
        val people = appointment.people.filter { it.gateStatus == "expected" }.map { PersonRequest(it.fullName, it.isAdult) }
        put { BookingState(open = true, draft = BookingDraft(offices = listOf(answer), type = APPOINTMENT, people = people, step = BookingStep.TIME)) }
        loadTimeStep(prepare = true)
    }

    fun retry() = loadTimeStep(prepare = true)

    private fun loadTimeStep(prepare: Boolean) = work { loadTimes(prepare) }

    private suspend fun loadTimes(prepare: Boolean) {
        val answer = booking.draft.current
        loadOptions(answer)
        if (prepare && booking.draft.step == BookingStep.TIME) put(booking.draft.prepared(facts))
        val draft = booking.draft
        if (draft.type == APPOINTMENT && draft.date.isNotBlank()) loadDay(draft.current, draft.date)
    }

    private suspend fun loadAll(draft: BookingDraft) = coroutineScope {
        draft.offices.filter { it.officeCode.isNotBlank() }.flatMap { answer ->
            listOfNotNull(
                async { loadOptions(answer) },
                if (draft.type == APPOINTMENT && draft.date.isNotBlank()) async { loadDay(answer, draft.date) } else null,
            )
        }.awaitAll()
    }

    private suspend fun loadOffices() {
        val data = repository.offices()
        state.update { it.copy(offices = data.offices) }
    }

    private suspend fun loadOptions(answer: DraftOffice) {
        val data = repository.bookingOptions(answer.officeCode, answer.personId)
        put { it.copy(options = it.options + (whoKey(answer) to data)) }
    }

    private suspend fun loadDay(answer: DraftOffice, date: String) {
        val data = repository.availability(answer.officeCode, date, answer.personId)
        put { it.copy(times = it.times + (dayKey(answer, date) to data.times)) }
    }

    /** One thing at a time, with the busy line on and a plain sentence when it fails. */
    private fun work(block: suspend () -> Unit) {
        job?.cancel()
        put { it.copy(busy = true, failed = null) }
        job = scope.launch {
            try {
                block()
                put { it.copy(busy = false) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                put { it.copy(busy = false, failed = explain(error)) }
            }
        }
    }
}
