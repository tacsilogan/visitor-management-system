package ph.edu.isatu.visitor.navigation

import ph.edu.isatu.visitor.data.CampusStopDto

/*
 * Going on from one office to the next (NEXT_STOP.md). The office ends a meeting with Mark meeting
 * done. When it doesn't, the server ends the stop once its booked time runs out; the visitor may
 * still be in the meeting then, so the app stays at that office and asks first. When the meeting
 * ends early and the office forgets, the visitor can say it is over, and the office is reminded.
 * The stops the visitor said were over are kept on the phone: one still "checked in" on the server
 * stays so until the office marks it.
 */

private val STILL_TO_VISIT = setOf("checked_in", "approved")

/** The stop ended only because its booked time ran out: nobody pressed Mark meeting done. */
fun endedBySchedule(stop: CampusStopDto): Boolean = stop.status == "completed" && stop.completedBy == "schedule"

/**
 * The visitor reached [stop] and its booked time ran out before the office marked it done: the
 * app stays there until the visitor says the meeting is over, unless they have reached a later
 * stop already, or there is none to go on to.
 */
fun waitsForVisitor(stops: List<CampusStopDto>, stop: CampusStopDto, saidOver: Set<Long>): Boolean {
    if (!endedBySchedule(stop) || stop.arrivedAt == null || stop.appointmentId in saidOver) return false
    val later = stops.dropWhile { it.appointmentId != stop.appointmentId }.drop(1)
    return later.any { it.status in STILL_TO_VISIT } && later.none { it.arrivedAt != null || it.status == "completed" }
}

/**
 * The stop to guide the visitor to: the first one still to visit, leaving out the ones they said
 * were over, or one whose time ran out while they were there ([waitsForVisitor]).
 * [serverDestination] (campus_map.php's own choice) is used when the list says nothing.
 */
fun currentStop(stops: List<CampusStopDto>, saidOver: Set<Long>, serverDestination: CampusStopDto?): CampusStopDto? {
    if (stops.isEmpty()) return serverDestination
    return stops.firstOrNull { (it.status in STILL_TO_VISIT && it.appointmentId !in saidOver) || waitsForVisitor(stops, it, saidOver) }
        ?: serverDestination?.takeIf { it.appointmentId !in saidOver && stops.none { stop -> stop.appointmentId == it.appointmentId } }
}

/** The stop still to visit after [stop], or null when [stop] is the last one. */
fun stopAfter(stops: List<CampusStopDto>, stop: CampusStopDto, saidOver: Set<Long> = emptySet()): CampusStopDto? =
    stops.dropWhile { it.appointmentId != stop.appointmentId }.drop(1)
        .firstOrNull { it.status in STILL_TO_VISIT && it.appointmentId !in saidOver }

/** The stop finished just before [destination]: marked done by its office, or said over by the visitor. */
fun stopBefore(stops: List<CampusStopDto>, destination: CampusStopDto, saidOver: Set<Long>): CampusStopDto? =
    stops.takeWhile { it.appointmentId != destination.appointmentId }
        .lastOrNull { it.status == "completed" || it.appointmentId in saidOver }

/** The Next stop screen comes once for each finished stop, until the visitor starts walking on. */
fun showsNextStop(destination: CampusStopDto?, finished: CampusStopDto?, seenFor: Long): Boolean =
    destination != null && finished != null && destination.arrivedAt == null && finished.appointmentId != seenFor

/**
 * Whether to ask "Is your meeting over?" by itself: the visitor is at [stop] (it knows they
 * arrived), another office is next, and its booked time is over: ended by the server
 * ([waitsForVisitor]), or past [endMillis] with the office not yet marking it done.
 * "Not yet" puts the question off until [askAgainAt].
 */
fun asksIfMeetingOver(
    stops: List<CampusStopDto>,
    stop: CampusStopDto?,
    saidOver: Set<Long>,
    nowMillis: Long,
    endMillis: Long?,
    askAgainAt: Long,
): Boolean {
    if (stop == null || nowMillis < askAgainAt) return false
    if (waitsForVisitor(stops, stop, saidOver)) return true
    return canSayMeetingOver(stops, stop, saidOver) && endMillis != null && nowMillis >= endMillis
}

/**
 * Whether the visitor can say the meeting at [stop] is over before its office marks it done: they
 * reached it, it is still going on at the server, and another office is next.
 */
fun canSayMeetingOver(stops: List<CampusStopDto>, stop: CampusStopDto?, saidOver: Set<Long>): Boolean =
    stop != null && stop.status == "checked_in" && stop.arrivedAt != null && stop.appointmentId !in saidOver &&
        stopAfter(stops, stop, saidOver) != null

/** Both offices are in one building, by the names written for them in Campus map › Inside. */
fun sameBuilding(first: String, second: String): Boolean =
    first.isNotBlank() && first.trim().equals(second.trim(), ignoreCase = true)
