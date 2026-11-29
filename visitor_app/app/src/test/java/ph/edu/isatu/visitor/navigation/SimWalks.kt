package ph.edu.isatu.visitor.navigation

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The three walks of the route-snapping mockup's playback (isatu-mockups/route-snapping, sim.js
 * and scenarios.js), written again here so the app's rules are checked on the very same walks:
 * the sample route on the campus road from the Main Gate to the Research Hub, a visitor at
 * 1.25 m/s, and GPS readings with the same made-up errors from the same seeds (the same random
 * numbers, in the same order).
 */
internal object SimWalks {
    /** The sample route: the campus road from Burgos Street, one corner at the Research Hub, its north door. */
    val route = listOf(
        GeoPoint(10.7157624, 122.5664037),
        GeoPoint(10.7158193, 122.5664684),
        GeoPoint(10.7160168, 122.5666927),
        GeoPoint(10.7160898, 122.5667786),
        GeoPoint(10.716879, 122.567656),
        GeoPoint(10.7171, 122.56754),
        GeoPoint(10.71704, 122.5675),
    )

    /** How far along [route] its corner at the Research Hub is (the spoken left turn). */
    val cornerMeters: Double get() = along[4]

    enum class Walk { BUILDINGS, WRONG_TURN, WEAK }

    /** One second of a walk: the GPS reading, and where the visitor really was. */
    data class Reading(
        val second: Int,
        val timeMillis: Long,
        val point: GeoPoint,
        val accuracyMeters: Double,
        val speed: Double,
        val course: Double?,
        val compass: Double,
        /** Where the visitor really was: along the route, and how far off it. */
        val realAlong: Double,
        val realOff: Double,
    )

    private const val METERS_PER_DEGREE = 111_320.0
    private val origin = route.first()
    private val kx = METERS_PER_DEGREE * cos(origin.latitude * PI / 180)
    private val xs = route.map { (it.longitude - origin.longitude) * kx }
    private val ys = route.map { (it.latitude - origin.latitude) * METERS_PER_DEGREE }
    private val along: List<Double> = buildList {
        add(0.0)
        for (i in 1 until route.size) add(last() + hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]))
    }
    val lengthMeters: Double get() = along.last()

    private fun norm(degrees: Double) = ((degrees % 360) + 360) % 360

    private fun at(s: Double): Pair<Double, Double> {
        if (s <= 0) return xs[0] to ys[0]
        if (s >= lengthMeters) return xs.last() to ys.last()
        var i = 1
        while (along[i] < s) i++
        val f = (s - along[i - 1]) / ((along[i] - along[i - 1]).takeIf { it != 0.0 } ?: 1.0)
        return (xs[i - 1] + (xs[i] - xs[i - 1]) * f) to (ys[i - 1] + (ys[i] - ys[i - 1]) * f)
    }

    private fun bearingAt(s: Double): Double {
        var i = 1
        while (i < route.size - 1 && along[i] <= s) i++
        return norm(kotlin.math.atan2(xs[i] - xs[i - 1], ys[i] - ys[i - 1]) * 180 / PI)
    }

    /** The nearest point of the route: how far along it, and how far away. */
    fun project(x: Double, y: Double): Pair<Double, Double> {
        var best: Pair<Double, Double>? = null
        for (i in 1 until route.size) {
            val length = along[i] - along[i - 1]
            if (length <= 0) continue
            val dx = xs[i] - xs[i - 1]
            val dy = ys[i] - ys[i - 1]
            val t = (((x - xs[i - 1]) * dx + (y - ys[i - 1]) * dy) / (length * length)).coerceIn(0.0, 1.0)
            val d = hypot(x - (xs[i - 1] + t * dx), y - (ys[i - 1] + t * dy))
            if (best == null || d < best.second) best = (along[i - 1] + t * length) to d
        }
        return best!!
    }

    fun toGeo(x: Double, y: Double) = GeoPoint(origin.latitude + y / METERS_PER_DEGREE, origin.longitude + x / kx)
    fun toXY(point: GeoPoint) = ((point.longitude - origin.longitude) * kx) to ((point.latitude - origin.latitude) * METERS_PER_DEGREE)

    /** The mockup's random numbers (mulberry32), bit for bit. */
    private class Random(seed: Int) {
        private var a = seed
        fun next(): Double {
            a += 0x6D2B79F5
            var t = a
            t = (t xor (t ushr 15)) * (t or 1)
            t = t xor (t + (t xor (t ushr 7)) * (t or 61))
            return ((t xor (t ushr 14)).toLong() and 0xffffffffL).toDouble() / 4294967296.0
        }

        fun gauss(): Double {
            var u = 0.0
            while (u == 0.0) u = next()
            return sqrt(-2 * ln(u)) * cos(2 * PI * next())
        }
    }

    private class Truth(val t: Double, val x: Double, val y: Double, val speed: Double, val heading: Double)

    private sealed interface Step {
        data class Pause(val seconds: Double) : Step
        data class WalkTo(val meters: Double) : Step
        data class Detour(val turn: Double, val meters: Double, val pause: Double) : Step
    }

    private fun plan(walk: Walk): List<Step> = when (walk) {
        Walk.WRONG_TURN -> listOf(Step.Pause(4.0), Step.WalkTo(112.0), Step.Detour(90.0, 28.0, 4.0), Step.WalkTo(lengthMeters))
        else -> listOf(Step.Pause(4.0), Step.WalkTo(lengthMeters))
    }

    private fun ramp(s: Double, a: Double, b: Double, c: Double, d: Double): Double = when {
        s <= a || s >= d -> 0.0
        s < b -> (s - a) / (b - a)
        s > c -> (d - s) / (d - c)
        else -> 1.0
    }

    private class Gps(
        val push: Double,
        val pushAlong: Double,
        val accuracy: Double,
        val sigma: Double,
        val slow: Double = 0.0,
        val jump: Triple<Double, Double, Double>? = null,
    )

    /** scenarios.js: GPS pushed sideways beside the buildings, a jump twice; or weak all the way. */
    private fun gps(walk: Walk, s: Double, second: Int): Gps {
        if (walk == Walk.WEAK) return Gps(0.0, 0.0, 18.0, 5.0, slow = 6.0)
        var push = 0.0
        var pushAlong = 0.0
        var accuracy = 4.5
        var sigma = 2.5
        val cea = ramp(s, 16.0, 32.0, 78.0, 96.0)
        if (cea > 0) {
            push = 20 * cea
            pushAlong = 4 * cea
            accuracy = 6 + 0.42 * push
            sigma = 3.5
        }
        val hub = ramp(s, 158.0, 170.0, 196.0, 206.0)
        if (hub > 0) {
            push = -15 * hub
            pushAlong = 5 * hub
            accuracy = 6 + 0.35 * 15 * hub
            sigma = 3.0
        }
        val jump = if (walk == Walk.BUILDINGS && (second == 47 || second == 48)) Triple(31.0, -30.0, 30.0) else null
        return Gps(push, pushAlong, accuracy, sigma, jump = jump)
    }

    private fun truth(walk: Walk): List<Truth> {
        val out = ArrayList<Truth>()
        val step = 0.1
        var t = 0.0
        var s = 0.0
        fun onRoute(sv: Double): Triple<Double, Double, Double> {
            val (x, y) = at(sv)
            val heading = bearingAt(sv)
            val b = heading * PI / 180
            val off = 1.0 + 0.35 * sin(sv / 9)
            return Triple(x + cos(b) * off, y - sin(b) * off, heading)
        }
        fun push(x: Double, y: Double, speed: Double, heading: Double) {
            out += Truth((t * 10).roundToLong() / 10.0, x, y, speed, heading)
            t += step
        }
        for (part in plan(walk)) {
            when (part) {
                is Step.Pause -> {
                    val here = out.lastOrNull()?.let { Triple(it.x, it.y, it.heading) } ?: onRoute(s)
                    var k = 0
                    while (k < part.seconds / step) {
                        push(here.first, here.second, 0.0, here.third)
                        k++
                    }
                }
                is Step.WalkTo -> while (s < part.meters) {
                    val v = 1.25 * (1 + 0.06 * sin(t / 5))
                    s = min(part.meters, s + v * step)
                    val p = onRoute(s)
                    push(p.first, p.second, v, p.third)
                }
                is Step.Detour -> {
                    val start = onRoute(s)
                    val heading = norm(bearingAt(s) + part.turn)
                    val rad = heading * PI / 180
                    val v = 1.25
                    var d = 0.0
                    while (d < part.meters) {
                        push(start.first + sin(rad) * d, start.second + cos(rad) * d, v, heading)
                        d += v * step
                    }
                    val farX = start.first + sin(rad) * part.meters
                    val farY = start.second + cos(rad) * part.meters
                    var k = 0
                    while (k < part.pause / step) {
                        push(farX, farY, 0.0, heading)
                        k++
                    }
                    val back = norm(heading + 180)
                    d = part.meters
                    while (d > 0) {
                        push(start.first + sin(rad) * d, start.second + cos(rad) * d, v, back)
                        d -= v * step
                    }
                }
            }
        }
        val last = out.last()
        repeat(40) { push(last.x, last.y, 0.0, last.heading) }
        return out
    }

    /** One GPS reading a second of [walk], from [seed]: what the phone would report. */
    fun readings(walk: Walk, seed: Int): List<Reading> {
        val random = Random(seed)
        val truth = truth(walk)
        val out = ArrayList<Reading>()
        var ex = 0.0
        var ey = 0.0
        var slowX = 0.0
        var slowY = 0.0
        val rho = 0.8
        var i = 0
        while (i < truth.size) {
            val p = truth[i]
            val second = Math.round(p.t).toInt()
            val (nearAlong, nearOff) = project(p.x, p.y)
            val zone = gps(walk, nearAlong, second)
            ex = rho * ex + random.gauss() * zone.sigma * sqrt(1 - rho * rho)
            ey = rho * ey + random.gauss() * zone.sigma * sqrt(1 - rho * rho)
            if (zone.slow != 0.0) {
                slowX = 0.97 * slowX + random.gauss() * zone.slow * 0.25
                slowY = 0.97 * slowY + random.gauss() * zone.slow * 0.25
            }
            val b = bearingAt(nearAlong) * PI / 180
            var bx = cos(b) * zone.push + sin(b) * zone.pushAlong
            var by = -sin(b) * zone.push + cos(b) * zone.pushAlong
            var accuracy = zone.accuracy + abs(random.gauss()) * 1.2
            zone.jump?.let { (jx, jy, jumpAccuracy) ->
                bx += jx
                by += jy
                accuracy = jumpAccuracy
            }
            val moving = p.speed >= 0.3
            val speedNoise = max(0.0, p.speed + random.gauss() * 0.12)
            val speed = if (moving) Math.round(speedNoise * 100) / 100.0 else Math.round(abs(random.gauss()) * 0.06 * 100) / 100.0
            val course = if (moving && speedNoise >= 0.5) norm(p.heading + random.gauss() * 7) else null
            val compass = norm(p.heading + random.gauss() * 10)
            out += Reading(
                second = second,
                timeMillis = 1000L + second * 1000L,
                point = toGeo(p.x + ex + slowX + bx, p.y + ey + slowY + by),
                accuracyMeters = Math.round(max(3.0, accuracy) * 10) / 10.0,
                speed = speed,
                course = course,
                compass = compass,
                realAlong = nearAlong,
                realOff = nearOff,
            )
            i += 10
        }
        return out
    }
}
