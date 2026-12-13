package ph.edu.isatu.visitor.navigation

import kotlin.math.cos
import kotlin.math.hypot
import ph.edu.isatu.visitor.data.CampusGateDto

/*
 * Ways in and ways out (GATE_TYPES.md). A gate is for both ways, for coming in only ("in") or
 * for going out only ("out"), and opens onto one site of the campus, like the Old Site or the New
 * Site. Leaving a site, for another site or for good, a visitor never goes through its ways in
 * only; coming in to another site, never through its ways out only. A site the app doesn't know
 * adds no rule, so a campus whose gates have no types is guided as before.
 *
 * The Admin's Try a trip (phone_tracker/campus_trip.js, gatesToAvoid) follows the same rules:
 * change both together.
 */

const val GATE_WAY_IN_ONLY = "in"
const val GATE_WAY_OUT_ONLY = "out"

/** A gate this close to the walk counts as passed through (campus_trip.js PASSES_GATE_METERS). */
const val GATE_ON_PATH_METERS = 12.0

/** The visitor is this close to a gate they mustn't use for this walk: the app says so. */
const val WRONG_GATE_METERS = 20.0

/** Both name the same site, case aside. An empty site is the same as none. */
fun sameSite(a: String?, b: String?): Boolean =
    !a.isNullOrBlank() && !b.isNullOrBlank() && a.trim().equals(b.trim(), ignoreCase = true)

/** Where the visitor is, for the gate rules: on [site] (empty when unknown), or between two sites. */
data class VisitorSite(val site: String, val between: Boolean = false)

/**
 * Where the visitor is: the server's word (campus_map.php current_site and between_sites, from
 * their last gate pass, the office they last reached, or a meeting an office marked done), or,
 * when it knows nothing, [fallback]: the site of the office they're at or just left.
 */
fun visitorSite(currentSite: String, betweenSites: Boolean, fallback: String): VisitorSite = when {
    betweenSites -> VisitorSite(currentSite.trim(), between = true)
    currentSite.isNotBlank() -> VisitorSite(currentSite.trim())
    else -> VisitorSite(fallback.trim())
}

/**
 * The gates a walk from [from] must not pass through: to an office on [toSite], or out of the
 * campus when [leavingCampus]. Leaving a site: its ways in only. Coming in to another site (or
 * from between the sites): that site's ways out only.
 */
fun gatesToAvoid(gates: List<CampusGateDto>, from: VisitorSite, toSite: String, leavingCampus: Boolean): List<CampusGateDto> {
    val leaving = !from.between && from.site.isNotBlank() &&
        (leavingCampus || (toSite.isNotBlank() && !sameSite(from.site, toSite)))
    val entering = !leavingCampus && toSite.isNotBlank() &&
        (from.between || (from.site.isNotBlank() && !sameSite(from.site, toSite)))
    return gates.filter { gate ->
        (leaving && gate.use == GATE_WAY_IN_ONLY && sameSite(gate.site, from.site)) ||
            (entering && gate.use == GATE_WAY_OUT_ONLY && sameSite(gate.site, toSite))
    }
}

/** The gates Guide me out may lead to: all but the ways in only, or every gate when all of them are. */
fun exitGates(gates: List<CampusGateDto>): List<CampusGateDto> = gates.filter { it.use != GATE_WAY_IN_ONLY }.ifEmpty { gates }

fun CampusGateDto.point(): GeoPoint = GeoPoint(latitude, longitude)

/** "the Old Site Exit": a gate named in a sentence. */
fun theGate(name: String): String = if (name.trim().startsWith("the ", ignoreCase = true)) name.trim() else "the ${name.trim()}"

/** A gate a walk goes through, [alongMeters] from the walk's start. */
data class GateOnPath(val gate: CampusGateDto, val alongMeters: Double)

/** The gates within [GATE_ON_PATH_METERS] of the walk along [path], in the order it reaches them. */
fun gatesOnPath(path: List<GeoPoint>, gates: List<CampusGateDto>): List<GateOnPath> {
    if (path.size < 2) return emptyList()
    return gates.mapNotNull { gate ->
        val point = gate.point()
        var travelled = 0.0
        for (index in 1 until path.size) {
            val a = path[index - 1]
            val b = path[index]
            val length = GeoMath.distanceMeters(a, b)
            val (away, fraction) = nearestOnSegment(point, a, b)
            if (away <= GATE_ON_PATH_METERS) return@mapNotNull GateOnPath(gate, travelled + length * fraction)
            travelled += length
        }
        null
    }.sortedBy { it.alongMeters }
}

/** How far [point] is from the stretch [a]–[b], and how far along it (0 to 1) its nearest point lies. */
private fun nearestOnSegment(point: GeoPoint, a: GeoPoint, b: GeoPoint): Pair<Double, Double> {
    val metersPerLongitude = METERS_PER_DEGREE * cos(point.latitude * Math.PI / 180)
    val ax = (a.longitude - point.longitude) * metersPerLongitude
    val ay = (a.latitude - point.latitude) * METERS_PER_DEGREE
    val bx = (b.longitude - point.longitude) * metersPerLongitude
    val by = (b.latitude - point.latitude) * METERS_PER_DEGREE
    val dx = bx - ax
    val dy = by - ay
    val lengthSquared = dx * dx + dy * dy
    val t = if (lengthSquared > 0) (-(ax * dx + ay * dy) / lengthSquared).coerceIn(0.0, 1.0) else 0.0
    return hypot(ax + t * dx, ay + t * dy) to t
}

private const val METERS_PER_DEGREE = 111_194.93

/** A gate the visitor stands within [WRONG_GATE_METERS] of and mustn't use for this walk, the nearest; or null. */
fun wrongGateNear(here: GeoPoint, avoid: List<CampusGateDto>): CampusGateDto? =
    avoid.map { it to GeoMath.distanceMeters(here, it.point()) }
        .filter { it.second <= WRONG_GATE_METERS }
        .minByOrNull { it.second }?.first

/** "way in only", "way out only", or empty for a gate used both ways. */
fun gateUseText(gate: CampusGateDto): String = when (gate.use) {
    GATE_WAY_IN_ONLY -> "way in only"
    GATE_WAY_OUT_ONLY -> "way out only"
    else -> ""
}

/** "The Old Site Entrance is for coming in only." for a gate the walk keeps away from. */
fun gateRuleLine(gate: CampusGateDto): String {
    val name = theGate(gate.name).replaceFirstChar { it.uppercase() }
    return when (gate.use) {
        GATE_WAY_IN_ONLY -> "$name is for coming in only."
        GATE_WAY_OUT_ONLY -> "$name is for going out only."
        else -> ""
    }
}

/** One line of "Your way" on the Next stop screen. */
enum class WayStepKind { OUT, CROSS, IN, ARRIVE }

data class WayStep(val kind: WayStepKind, val title: String, val detail: String, val meters: Double? = null)

/**
 * "Your way" for a walk from one site to another: out by the gate the walk leaves [from]'s site
 * by, across, in at [toSite]'s gate, then the office. Empty when the walk stays on one site, the
 * sites aren't known, or it passes no gate of either site: there's nothing to explain then.
 */
fun yourWay(passed: List<GateOnPath>, from: VisitorSite, toSite: String, office: String, building: String): List<WayStep> {
    if (toSite.isBlank()) return emptyList()
    if (!from.between && (from.site.isBlank() || sameSite(from.site, toSite))) return emptyList()
    // A walk can pass close to a gate it doesn't go through: the sidewalk in front of a way out
    // only, to the way in beside it. So the gate named is one meant for the step, when one is passed.
    fun pick(list: List<GateOnPath>, wrongUse: String) = list.firstOrNull { it.gate.use != wrongUse } ?: list.firstOrNull()
    val out = if (from.between) null else pick(passed.filter { sameSite(it.gate.site, from.site) }, GATE_WAY_IN_ONLY)
    val inAt = pick(passed.filter { sameSite(it.gate.site, toSite) && (out == null || it.alongMeters >= out.alongMeters) }, GATE_WAY_OUT_ONLY)
    if (out == null && inAt == null) return emptyList()
    return buildList {
        out?.let {
            add(
                WayStep(
                    WayStepKind.OUT,
                    "Leave by ${theGate(it.gate.name)}",
                    if (it.gate.use == GATE_WAY_OUT_ONLY) "The gate for going out" else "",
                    it.alongMeters,
                ),
            )
        }
        add(WayStep(WayStepKind.CROSS, "Cross to the ${toSite.trim()}", "Outside the campus: watch for traffic"))
        inAt?.let { add(WayStep(WayStepKind.IN, "Come in at ${theGate(it.gate.name)}", "Show your pass if the guard asks", it.alongMeters)) }
        add(
            WayStep(
                WayStepKind.ARRIVE,
                building.trim().ifBlank { office },
                if (building.isBlank()) "Your next stop" else "$office, your next stop",
            ),
        )
    }
}
