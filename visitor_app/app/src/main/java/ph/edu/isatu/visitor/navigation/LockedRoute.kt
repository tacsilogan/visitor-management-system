package ph.edu.isatu.visitor.navigation

/**
 * The way to walk, planned once and kept (VISITOR_NAVIGATION.md, "On the route line"). Planned
 * again every second, a GPS jump beside a building could pick another walkway; kept, the line
 * stays where it is and [RouteSnapper] keeps the arrow on it. [plan] is [WalkwayPlanner]'s path
 * from where the visitor was then; its line runs from where they stepped onto the walkways to
 * the target. Each reading gives [path]: the way from the arrow on, for the voice and the blue
 * line. The screen plans again for another target, other routes, or when [needsNewPlan]: the
 * visitor has been clearly off the line for [REPLAN_AFTER_MILLIS].
 */
class LockedRoute(
    plan: WalkingPath,
    /** The planner it came from: new routes from the server mean planning again. */
    val planner: WalkwayPlanner?,
    snapMeters: Double = RouteSnapper.DEFAULT_SNAP_METERS,
    weakGpsMeters: Double = RouteSnapper.DEFAULT_WEAK_GPS_METERS,
) {
    val target: GeoPoint = plan.target
    /** From where the visitor stepped onto the walkways, to the target. */
    val line: List<GeoPoint> = plan.points.subList(plan.walkwayStart, plan.points.size).toList()
    private val exitIndex = plan.walkwayEnd - plan.walkwayStart
    /** The turns, measured from the line's start. */
    private val turns = plan.turns.map { it.copy(atMeters = it.atMeters - plan.joinMeters) }
    private val nodes = plan.nodes
    val snapper = RouteSnapper(line, snapMeters, weakGpsMeters)
    private val along = snapper.pointsAlong()
    /** The line's points where it bends; the planner also splits straight stretches into short pieces. */
    private val corners = (1 until line.size - 1).filter { index ->
        val incoming = GeoMath.bearingDegrees(line[index - 1], line[index])
        val outgoing = GeoMath.bearingDegrees(line[index], line[index + 1])
        along[index] > along[index - 1] && along[index + 1] > along[index] &&
            RouteSnapper.angleGap(incoming, outgoing) >= MIN_CORNER_DEGREES
    }
    private var offSince: Long? = null

    /** The visitor has been clearly off the line for a while, with good GPS: plan a new way. */
    var needsNewPlan = false
        private set

    fun update(steady: SteadyPosition, speedMetersPerSecond: Double?, courseDegrees: Double?, readingMillis: Long): RouteSnapper.State {
        val state = snapper.update(steady, speedMetersPerSecond, courseDegrees, readingMillis)
        if (state.onLine) {
            offSince = null
        } else if (offSince == null) {
            offSince = readingMillis
        }
        needsNewPlan = !state.onLine && offSince?.let { readingMillis - it >= REPLAN_AFTER_MILLIS } == true &&
            state.offMeters > snapper.weakGpsMeters && steady.accuracyMeters <= REPLAN_MAX_ACCURACY_METERS
        return state
    }

    /**
     * The way from here: from the arrow along the line, or, off the line, from the [visitor]
     * straight back onto it and then along it. Turns and distances are measured from there.
     */
    fun path(state: RouteSnapper.State, visitor: GeoPoint): WalkingPath =
        if (state.onLine) {
            build(listOf(state.point), state.alongMeters, joinMeters = 0.0)
        } else {
            build(listOf(visitor, state.nearest), state.nearestAlongMeters, joinMeters = state.offMeters)
        }

    /** The line's bends passed between two places along it, in walking order. */
    fun pointsBetween(fromMeters: Double, toMeters: Double): List<GeoPoint> =
        if (toMeters >= fromMeters) {
            corners.filter { along[it] > fromMeters && along[it] < toMeters }.map { line[it] }
        } else {
            corners.filter { along[it] < fromMeters && along[it] > toMeters }.reversed().map { line[it] }
        }

    private fun build(head: List<GeoPoint>, from: Double, joinMeters: Double): WalkingPath {
        val length = snapper.lengthMeters
        val points = ArrayList(head)
        val next = along.indexOfFirst { it > from }
        if (next == -1) {
            // At the end: the target itself, so the path still leads there.
            points += line.last()
        } else {
            for (index in next until line.size) points += line[index]
        }
        val walkwayStart = head.size - 1
        val walkwayEnd = if (next != -1 && exitIndex >= next) head.size + (exitIndex - next) else walkwayStart
        return WalkingPath(
            points = points,
            lengthMeters = joinMeters + (length - from),
            joinMeters = joinMeters,
            finishMeters = length - maxOf(from, along[exitIndex]),
            walkwayStart = walkwayStart,
            walkwayEnd = walkwayEnd.coerceIn(walkwayStart, points.size - 1),
            turns = turns.map { it.copy(atMeters = it.atMeters - from + joinMeters) },
            nodes = nodes,
        )
    }

    companion object {
        /** Off the line this long... */
        const val REPLAN_AFTER_MILLIS = 15_000L
        /** ...from readings at least this accurate, farther than the weak-GPS distance: a new way. */
        const val REPLAN_MAX_ACCURACY_METERS = 20.0
        /** A line shorter than this (the visitor already at the target) is not worth keeping. */
        const val MIN_LINE_METERS = 1.0
        /** A bend at least this sharp is a corner the arrow glides around. */
        const val MIN_CORNER_DEGREES = 5.0

        /** The plan kept as the way to walk, or null when it has no line to follow. */
        fun of(plan: WalkingPath?, planner: WalkwayPlanner?, snapMeters: Double, weakGpsMeters: Double): LockedRoute? {
            if (plan == null || plan.points.size - plan.walkwayStart < 2) return null
            if (plan.lengthMeters - plan.joinMeters < MIN_LINE_METERS) return null
            return LockedRoute(plan, planner, snapMeters, weakGpsMeters)
        }
    }
}

/**
 * Whether the map turns with the line instead of the phone's compass, which goes wrong beside
 * concrete and steel: once the visitor walks along the line for [ENTER_READINGS] readings.
 * Standing still or off the line, the compass again; walking but not along it (a corner takes
 * a moment), after [LEAVE_READINGS] readings.
 */
class LineHeading {
    private var on = false
    private var alongReadings = 0
    private var otherReadings = 0

    /** The direction to turn the map to, or null for the compass. */
    fun update(state: RouteSnapper.State?, still: Boolean): Double? {
        if (state == null || !state.onLine || still) {
            on = false
            alongReadings = 0
            otherReadings = 0
            return null
        }
        if (state.walkingAlong) {
            alongReadings += 1
            otherReadings = 0
        } else {
            otherReadings += 1
            alongReadings = 0
        }
        if (!on && alongReadings >= ENTER_READINGS) on = true
        if (on && otherReadings >= LEAVE_READINGS) on = false
        return if (on) state.lineBearing else null
    }

    companion object {
        const val ENTER_READINGS = 2
        const val LEAVE_READINGS = 4
    }
}
