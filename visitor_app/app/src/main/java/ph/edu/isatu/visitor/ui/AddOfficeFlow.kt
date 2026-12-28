package ph.edu.isatu.visitor.ui

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import ph.edu.isatu.visitor.data.ChangeVisitRequest
import ph.edu.isatu.visitor.data.OfficeOptionDto
import ph.edu.isatu.visitor.data.RunningOfficeDto
import ph.edu.isatu.visitor.data.VisitorRepository
import ph.edu.isatu.visitor.data.WhenChoicesData

/*
 * "Add an office" (ONE_VISIT.md): someone on campus goes to one more office with the same pass, and
 * without going back to the gate. Three short questions: the office, the reason, and when.
 */

enum class AddStep(val label: String) { OFFICE("Office"), REASON("Reason"), TIME("Time") }

data class AddOfficeState(
    val step: AddStep = AddStep.OFFICE,
    val query: String = "",
    val office: OfficeOptionDto? = null,
    val reason: String = "",
    val need: String = "",
    val personId: Long? = null,
    /** "go", "wait" or "later"; empty until chosen. */
    val how: String = "",
    /** The time asked for, with "later". */
    val start: String = "",
    /** The offices that can be added; null while loading. */
    val offices: List<OfficeOptionDto>? = null,
    /** When the visitor can go there; null while loading. */
    val choices: WhenChoicesData? = null,
    val busy: Boolean = false,
    val error: String = "",
    /** The office just added: the result shows. */
    val added: RunningOfficeDto? = null,
) {
    fun problem(): String = when {
        step == AddStep.OFFICE && office == null -> "Choose an office first."
        step == AddStep.REASON && reason.isBlank() -> "Choose the closest reason first."
        step == AddStep.REASON && need.trim().length < 3 -> "Write what you need, so the office can prepare."
        step == AddStep.TIME && how.isBlank() -> "Choose one first."
        step == AddStep.TIME && how == "later" && start.isBlank() -> "Choose a time first."
        else -> ""
    }

    /** An answer that is no longer offered is dropped, and the only one offered is chosen. */
    fun with(fresh: WhenChoicesData): AddOfficeState {
        val hows = fresh.choices.map { it.how }
        val kept = how.takeIf { it in hows } ?: hows.singleOrNull().orEmpty()
        val time = start.takeIf { chosen -> kept == "later" && fresh.laterTimes.any { it.free && it.start == chosen } }.orEmpty()
        return copy(
            choices = fresh,
            how = kept,
            start = time,
            error = if (start.isNotBlank() && time.isBlank() && kept == "later") "${formatTimeOfDay(start)} was just taken. Choose another time." else error,
        )
    }
}

class AddOfficeFlow(
    private val scope: CoroutineScope,
    private val repository: VisitorRepository,
    private val state: MutableStateFlow<VisitorUiState>,
    private val explain: (Exception) -> String,
    private val onChanged: () -> Unit,
) {
    private var job: Job? = null
    private val adding get() = state.value.adding

    private fun put(change: (AddOfficeState) -> AddOfficeState) = state.update { it.copy(adding = it.adding?.let(change)) }

    fun open() {
        state.update { it.copy(adding = AddOfficeState()) }
        load()
    }

    fun close() {
        job?.cancel()
        state.update { it.copy(adding = null) }
    }

    fun answer(change: (AddOfficeState) -> AddOfficeState) = put { change(it).copy(error = "") }

    /** Who to see changes the times, so they are asked for again. */
    fun choosePerson(personId: Long?) {
        put { it.copy(personId = personId, choices = null, error = "") }
        load()
    }

    fun goTo(step: AddStep) {
        put { it.copy(step = step, error = "", query = "") }
        load()
    }

    fun back() {
        val now = adding ?: return
        if (now.added != null || now.step == AddStep.OFFICE) close() else goTo(AddStep.entries[now.step.ordinal - 1])
    }

    fun next() {
        val now = adding ?: return
        val problem = now.problem()
        when {
            now.busy -> Unit
            problem.isNotBlank() -> put { it.copy(error = problem) }
            now.step == AddStep.TIME -> send(now)
            else -> goTo(AddStep.entries[now.step.ordinal + 1])
        }
    }

    /** What the step needs from the server, on opening it and every 30 seconds while it is open. */
    fun load() {
        val now = adding ?: return
        if (now.busy || now.added != null || now.step == AddStep.REASON) return
        job?.cancel()
        job = scope.launch {
            try {
                if (now.step == AddStep.OFFICE) {
                    val offices = repository.officesToAdd()
                    put { it.copy(offices = offices, error = "") }
                } else {
                    val fresh = repository.whenToGo(now.office?.code.orEmpty(), now.personId)
                    put { it.with(fresh) }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                put { it.copy(error = explain(error)) }
            }
        }
    }

    private fun send(now: AddOfficeState) = change {
        val result = repository.changeVisit(
            ChangeVisitRequest(
                action = "add",
                officeCode = now.office?.code,
                how = now.how,
                start = now.start.takeIf { now.how == "later" },
                personId = now.personId,
                purpose = now.reason,
                subject = now.need.trim(),
            ),
        )
        state.update { current ->
            current.copy(
                runningVisit = result.visit ?: current.runningVisit,
                adding = current.adding?.copy(busy = false, added = result.visit?.offices?.firstOrNull { it.appointmentId == result.addedId } ?: RunningOfficeDto()),
            )
        }
        // One office became a visit: the map on screen changes to the whole visit.
        val visitId = result.visit?.visitId
        if (visitId != null && (current.selectedAppointment != null || current.selectedVisit != null)) {
            runCatching { repository.visit(visitId) }.getOrNull()?.let { visit -> state.update { it.copy(selectedVisit = visit, selectedAppointment = null) } }
        }
    }

    private val current get() = state.value

    /** "Remove": its time opens to others, the rest of the visit stays. */
    fun remove(appointmentId: Long) {
        state.update { it.copy(busy = true, error = null, message = null) }
        scope.launch {
            try {
                val result = repository.changeVisit(ChangeVisitRequest(action = "remove", appointmentId = appointmentId))
                state.update { it.copy(busy = false, runningVisit = result.visit ?: it.runningVisit) }
                onChanged()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                state.update { it.copy(busy = false, error = explain(error)) }
                onChanged()
            }
        }
    }

    private fun change(block: suspend () -> Unit) {
        job?.cancel()
        put { it.copy(busy = true, error = "") }
        job = scope.launch {
            try {
                block()
                onChanged()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                put { it.copy(busy = false, error = explain(error)) }
                // The time may have been taken a moment ago: show what is free now, and keep the reason.
                val said = adding?.error.orEmpty()
                adding?.office?.let { office ->
                    runCatching { repository.whenToGo(office.code, adding?.personId) }.getOrNull()?.let { fresh -> put { it.with(fresh).copy(error = said) } }
                }
            }
        }
    }
}
