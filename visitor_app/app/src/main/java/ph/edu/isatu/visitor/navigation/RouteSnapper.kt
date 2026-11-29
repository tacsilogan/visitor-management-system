package ph.edu.isatu.visitor.navigation

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Keeps the visitor's arrow on their route line (VISITOR_NAVIGATION.md, "On the route line").
 * Beside a building GPS is often 10 to 30 m off for many seconds, and a reading pushed toward
 * the inside of a corner lies nearer the next leg than the one being walked. So the arrow is
 * not put on the line's nearest point; the snapper keeps "how far along" the line the visitor
 * is ([State.alongMeters]):
 *
 * - **On the line** once the steady position is within [snapMeters] of it for
 *   [JOIN_READINGS] readings in a row, and the visitor is not walking away from it.
 * - **Moving along.** While the phone's own course is within [ALONG_MAX_DEGREES] of the
 *   line's direction (or the opposite one, walking back), its speed moves the arrow along
 *   the line, and each reading corrects it by at most [MAX_CORRECTION_METERS], less the
 *   rougher it is. A reading is only looked for on the stretch around where the arrow should
 *   be by now ([BACK_WINDOW_METERS] behind, [AHEAD_WINDOW_METERS] ahead), so a jump can't
 *   move the arrow around a corner or back. Without a usable speed, GPS alone moves it,
 *   forward no faster than walking and back by [WOBBLE_BACK_METERS] only. Standing still,
 *   it stays put.
 * - **Off the line** after [LEAVE_READINGS] readings in a row outside the band: [snapMeters],
 *   or the reading's own error when that is bigger, up to [weakGpsMeters]; while the visitor
 *   walks along the line the band is [weakGpsMeters]. Walking away across the line
 *   ([AWAY_MIN_DEGREES] or more from it), past half the band and farther each reading,
 *   counts toward leaving too, so a real wrong turn shows sooner.
 *
 * The two distances are the Admin's (campus_map.php route_line). Positions are handled on a
 * flat local projection from the line's first point, exact enough for a campus, with the same
 * numbers as the route-snapping mockup's playback (sim.js), so the two agree.
 */
class RouteSnapper(line: List<GeoPoint>, snapMeters: Double = DEFAULT_SNAP_METERS, weakGpsMeters: Double = DEFAULT_WEAK_GPS_METERS) {
    /** Where the arrow is, after one reading. */
    data class State(
        /** The arrow is drawn on the line at [point]; otherwise at the visitor's own position. */
        val onLine: Boolean,
        /** How far along the line the arrow is, in meters from the line's start. */
        val alongMeters: Double,
        /** Where the arrow is drawn. */
        val point: GeoPoint,
        /** The line's point nearest the visitor (around [alongMeters] while on the line). */
        val nearest: GeoPoint,
        /** How far along the line [nearest] is. */
        val nearestAlongMeters: Double,
        /** How far the visitor's steady position is from [nearest]. */
        val offMeters: Double,
        /** The band this reading was judged by. */
        val bandMeters: Double,
        /** The phone moves along the line, the way it leads. */
        val walkingAlong: Boolean,
        /** The line's direction at [alongMeters], in degrees from north. */
        val lineBearing: Double,
    )

    private class Probe(val along: Double, val distance: Double, val x: Double, val y: Double)

    private val originLatitude = line.first().latitude
    private val originLongitude = line.first().longitude
    private val metersPerLongitude = METERS_PER_DEGREE * cos(originLatitude * PI / 180)
    private val xs: DoubleArray
    private val ys: DoubleArray
    private val cumulative: DoubleArray

    /** The line's length in meters. */
    val lengthMeters: Double

    var snapMeters: Double = DEFAULT_SNAP_METERS
        private set
    var weakGpsMeters: Double = DEFAULT_WEAK_GPS_METERS
        private set

    private var started = false
    private var onLine = false
    private var along = 0.0
    private var strikes = 0
    private var joins = 0
    private var lastTime: Long? = null
    private var lastSteadyTime: Long? = null
    private var lastDistance: Double? = null

    init {
        require(line.size >= 2) { "A route line needs at least two points" }
        xs = DoubleArray(line.size) { (line[it].longitude - originLongitude) * metersPerLongitude }
        ys = DoubleArray(line.size) { (line[it].latitude - originLatitude) * METERS_PER_DEGREE }
        cumulative = DoubleArray(line.size)
        for (index in 1 until line.size) {
            cumulative[index] = cumulative[index - 1] + hypot(xs[index] - xs[index - 1], ys[index] - ys[index - 1])
        }
        lengthMeters = cumulative.last()
        use(snapMeters, weakGpsMeters)
    }

    /** Takes the Admin's distances, kept inside their limits; the weak-GPS one never below the other. */
    fun use(snapMeters: Double, weakGpsMeters: Double) {
        this.snapMeters = snapMeters.takeIf { it.isFinite() }?.coerceIn(MIN_SNAP_METERS, MAX_SNAP_METERS) ?: DEFAULT_SNAP_METERS
        this.weakGpsMeters = (weakGpsMeters.takeIf { it.isFinite() } ?: DEFAULT_WEAK_GPS_METERS)
            .coerceIn(this.snapMeters, MAX_WEAK_GPS_METERS)
    }

    /**
     * One reading. [steady] is [PositionFilter]'s position; [speedMetersPerSecond] and
     * [courseDegrees] are the reading's own, when the phone gave them; [readingMillis] is the
     * reading's time on the clock that never jumps.
     */
    fun update(steady: SteadyPosition, speedMetersPerSecond: Double?, courseDegrees: Double?, readingMillis: Long): State {
        // After a gap (the screen was off), the arrow does not rush ahead: GPS finds the place again.
        val seconds = lastTime?.let { ((readingMillis - it) / 1000.0).coerceIn(MIN_STEP_SECONDS, MAX_STEP_SECONDS) } ?: 1.0
        lastTime = readingMillis
        // A reading the filter held back (a jump, or too rough) says nothing new about where the visitor is.
        val fresh = steady.elapsedMillis != lastSteadyTime
        lastSteadyTime = steady.elapsedMillis
        val used = steady.quality == PositionQuality.USED && fresh

        val px = (steady.point.longitude - originLongitude) * metersPerLongitude
        val py = (steady.point.latitude - originLatitude) * METERS_PER_DEGREE
        val lineBearing = bearingAt(along)
        val speed = speedMetersPerSecond?.takeIf { it.isFinite() && it >= 0 }
        val course = courseDegrees?.takeIf { it.isFinite() }
        val moving = speed != null && speed >= ALONG_MIN_SPEED
        val walkingAlong = moving && course != null && angleGap(course, lineBearing) <= ALONG_MAX_DEGREES
        val walkingBack = moving && course != null && angleGap(course, lineBearing + 180) <= ALONG_MAX_DEGREES
        val walkingAcross = moving && course != null && angleGap(course, lineBearing) >= AWAY_MIN_DEGREES &&
            angleGap(course, lineBearing + 180) >= AWAY_MIN_DEGREES
        val band = steady.accuracyMeters.coerceIn(snapMeters, weakGpsMeters)

        if (!started) {
            started = true
            along = project(px, py, 0.0, lengthMeters).along
        }
        val probe: Probe
        if (onLine) {
            // Where the arrow should be by now, going by the phone's own walking speed.
            val pace = if ((walkingAlong || walkingBack) && !steady.still) {
                min(speed ?: 0.0, MAX_ALONG_SPEED) * seconds * (if (walkingBack) -1 else 1)
            } else {
                0.0
            }
            val expected = along + pace
            val reach = if (pace == 0.0 && !steady.still) TOP_WALK_SPEED * seconds else 0.0
            probe = project(px, py, expected - BACK_WINDOW_METERS, expected + AHEAD_WINDOW_METERS + reach)
            val inside = probe.distance <= band || (walkingAlong && probe.distance <= weakGpsMeters + ALONG_EXTRA_METERS)
            // Walking away across the line, and already part of the way out: that is leaving too.
            val leaving = walkingAcross && probe.distance > band * AWAY_SHARE &&
                lastDistance?.let { probe.distance > it } == true
            if (used) strikes = if (inside && !leaving) 0 else strikes + 1
            if (strikes >= LEAVE_READINGS) {
                onLine = false
                joins = 0
            } else if (steady.still) {
                // Standing still: the arrow stays where it is.
            } else if (walkingAlong || walkingBack) {
                // The phone's own speed moves the arrow along the line; GPS corrects it gently.
                val gain = if (used) 1 / (1 + (steady.accuracyMeters / GAIN_METERS).let { it * it }) else 0.0
                val correction = (gain * (probe.along - expected)).coerceIn(-MAX_CORRECTION_METERS, MAX_CORRECTION_METERS)
                along = (expected + correction).coerceIn(0.0, lengthMeters)
            } else if (used) {
                // No usable speed: GPS alone, forward at walking pace at most, back by wobble only.
                val step = (probe.along - along).coerceIn(-WOBBLE_BACK_METERS, TOP_WALK_SPEED * seconds + 1)
                along = (along + step).coerceIn(0.0, lengthMeters)
            }
        } else {
            // Back on the line: within the snap distance twice in a row, and not walking away from it.
            probe = project(px, py, 0.0, lengthMeters)
            val away = walkingAcross && lastDistance?.let { probe.distance > it } == true
            if (used) joins = if (probe.distance <= snapMeters && !away) joins + 1 else 0
            if (joins >= JOIN_READINGS) {
                onLine = true
                strikes = 0
                along = probe.along
            }
        }
        if (used) lastDistance = probe.distance

        val nearest = toGeo(probe.x, probe.y)
        return State(
            onLine = onLine,
            alongMeters = along,
            point = if (onLine) pointAt(along) else steady.point,
            nearest = nearest,
            nearestAlongMeters = probe.along,
            offMeters = probe.distance,
            bandMeters = band,
            walkingAlong = walkingAlong,
            lineBearing = bearingAt(along),
        )
    }

    /** The point [meters] along the line, clamped to its ends. */
    fun pointAt(meters: Double): GeoPoint {
        if (meters <= 0) return toGeo(xs[0], ys[0])
        if (meters >= lengthMeters) return toGeo(xs.last(), ys.last())
        var index = 1
        while (cumulative[index] < meters) index++
        val length = cumulative[index] - cumulative[index - 1]
        val fraction = if (length > 0) (meters - cumulative[index - 1]) / length else 0.0
        return toGeo(xs[index - 1] + (xs[index] - xs[index - 1]) * fraction, ys[index - 1] + (ys[index] - ys[index - 1]) * fraction)
    }

    /** The line's direction at [meters] along it, in degrees from north. */
    fun bearingAt(meters: Double): Double {
        var index = 1
        while (index < xs.size - 1 && cumulative[index] <= meters) index++
        return bearing(xs[index - 1], ys[index - 1], xs[index], ys[index])
    }

    /** How far along the line each of its points is, from the start. */
    fun pointsAlong(): List<Double> = cumulative.toList()

    /** The nearest point of the line between [fromMeters] and [toMeters] along it. */
    private fun project(px: Double, py: Double, fromMeters: Double, toMeters: Double): Probe {
        var low = max(0.0, fromMeters)
        var high = min(lengthMeters, toMeters)
        if (low > high) {
            // The window lies past one end of the line: that end.
            low = if (fromMeters >= lengthMeters) lengthMeters else 0.0
            high = low
        }
        var best: Probe? = null
        for (index in 1 until xs.size) {
            val start = cumulative[index - 1]
            val end = cumulative[index]
            if (end < low || start > high) continue
            val length = end - start
            if (length <= 0) continue
            val dx = xs[index] - xs[index - 1]
            val dy = ys[index] - ys[index - 1]
            val t = (((px - xs[index - 1]) * dx + (py - ys[index - 1]) * dy) / (length * length))
                .coerceIn(0.0, 1.0)
                .coerceIn(max(0.0, (low - start) / length), min(1.0, (high - start) / length))
            val x = xs[index - 1] + dx * t
            val y = ys[index - 1] + dy * t
            val distance = hypot(px - x, py - y)
            if (best == null || distance < best.distance) best = Probe(start + t * length, distance, x, y)
        }
        // An empty window (the arrow at an end): the line's own end.
        return best ?: run {
            val at = if (high <= 0.0) 0 else xs.lastIndex
            Probe(cumulative[at], hypot(px - xs[at], py - ys[at]), xs[at], ys[at])
        }
    }

    private fun toGeo(x: Double, y: Double) = GeoPoint(originLatitude + y / METERS_PER_DEGREE, originLongitude + x / metersPerLongitude)

    companion object {
        /** The Admin's distances when the server sends none (an older server). */
        const val DEFAULT_SNAP_METERS = 15.0
        const val DEFAULT_WEAK_GPS_METERS = 25.0
        /** The limits the server keeps too (route_line_service.php). */
        const val MIN_SNAP_METERS = 5.0
        const val MAX_SNAP_METERS = 30.0
        const val MAX_WEAK_GPS_METERS = 40.0

        /** On the line after this many readings in a row within the snap distance... */
        const val JOIN_READINGS = 2
        /** ...and off it after this many outside the band. */
        const val LEAVE_READINGS = 3
        /** Walking along the line: at least this fast, within this angle of its direction. */
        const val ALONG_MIN_SPEED = 0.5
        const val ALONG_MAX_DEGREES = 40.0
        /** Walking along keeps the arrow on the line out to the weak-GPS distance plus this. */
        const val ALONG_EXTRA_METERS = 0.0
        /** Walking across the line: this far from its direction, either way... */
        const val AWAY_MIN_DEGREES = 60.0
        /** ...and beyond this share of the band, farther each reading. */
        const val AWAY_SHARE = 0.5
        /** A reading is looked for this far behind and ahead of where the arrow should be by now. */
        const val BACK_WINDOW_METERS = 10.0
        const val AHEAD_WINDOW_METERS = 6.0
        /** Without a usable speed, the fastest the arrow follows GPS forward, in meters per second. */
        const val TOP_WALK_SPEED = 2.5
        /** The phone's speed moves the arrow along the line, never faster than this. */
        const val MAX_ALONG_SPEED = 2.0
        /** A reading corrects the arrow by at most this much... */
        const val MAX_CORRECTION_METERS = 3.0
        /** ...by a share that falls with its error: half at this accuracy. */
        const val GAIN_METERS = 6.0
        /** Without a usable speed, GPS wobble may move the arrow back by this much only. */
        const val WOBBLE_BACK_METERS = 1.0
        private const val MIN_STEP_SECONDS = 0.2
        private const val MAX_STEP_SECONDS = 5.0
        /** The same as [PositionFilter] and the mockup's playback. */
        private const val METERS_PER_DEGREE = 111_320.0

        private fun bearing(fromX: Double, fromY: Double, toX: Double, toY: Double): Double =
            GeoMath.normalizeDegrees(atan2(toX - fromX, toY - fromY) * 180 / PI)

        /** How far apart two directions are, 0 to 180 degrees. */
        fun angleGap(a: Double, b: Double): Double = abs(GeoMath.signedDifference(a, b))
    }
}
