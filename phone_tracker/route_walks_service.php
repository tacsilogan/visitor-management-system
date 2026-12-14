<?php
/*
 * The administrator's Walking routes map (Reports › Walking routes, admin_route_analytics.php):
 * each tracked visit's walk inside the campus, drawn through the GPS readings its phone sent.
 * Nothing is moved onto a path or a grid; a reading the phone repeated while the visitor stood
 * still is kept once. Beside it: how many reached their office and how long that took, the
 * gates they came in and went out by, and each office's route length on the Campus map.
 */

require_once __DIR__ . "/appointment_offices.php";
require_once __DIR__ . "/analytics_period.php";
require_once __DIR__ . "/campus_map_service.php";
require_once __DIR__ . "/office_directions_service.php";

// Readings less accurate than this are too vague to show.
const WALKS_MAX_ACCURACY_METERS = 50;
// No reading for this long while the visitor moved this far: nobody knows the walk in between,
// so the map draws that part dotted. A step longer than WALKS_LOST_SIGNAL_METERS always is one.
const WALKS_GAP_SECONDS = 120;
const WALKS_GAP_METERS = 15;
const WALKS_LOST_SIGNAL_METERS = 120;
// A walk's first or last reading this close to a gate counts as coming in or going out by it.
const WALKS_GATE_RADIUS_METERS = 60;
// A Campus map route whose first point is this close to a gate starts at that gate.
const WALKS_ROUTE_START_METERS = 40;
// The most walks one answer draws: the latest ones. The numbers still count every visit.
const WALKS_DRAW_LIMIT = 400;

/** The median of a list of numbers, or null for an empty list. */
function walks_median(array $values): ?float
{
    if (!$values) {
        return null;
    }
    sort($values);
    $count = count($values);
    $middle = intdiv($count, 2);
    return $count % 2 === 1 ? (float) $values[$middle] : ($values[$middle - 1] + $values[$middle]) / 2;
}

/** Minutes to one decimal, or null. */
function walks_minutes(?float $minutes): ?float
{
    return $minutes === null ? null : round($minutes, 1);
}

/**
 * The gate nearest a reading, within WALKS_GATE_RADIUS_METERS, among the gates visitors may use
 * that way ("in" or "out", GATE_TYPES.md); null when none is that close.
 *
 * @param array<int, array<string, mixed>> $gates the campus map's gate pins
 * @param array{0: float, 1: float} $point
 */
function walks_nearest_gate(array $gates, array $point, string $direction): ?int
{
    $nearest = null;
    $best = WALKS_GATE_RADIUS_METERS;
    foreach ($gates as $index => $gate) {
        if (!campus_gate_allows((string) $gate["use"], $direction)) {
            continue;
        }
        $distance = campus_distance_meters($point[0], $point[1], (float) $gate["latitude"], (float) $gate["longitude"]);
        if ($distance <= $best) {
            $nearest = $index;
            $best = $distance;
        }
    }
    return $nearest;
}

/**
 * Each office's route on the Campus map that visitors follow on the way in: the shortest of its
 * routes that starts at a gate they may come in by, else its shortest route.
 *
 * @param array<int, array<string, mixed>> $routes from campus_routes_load()
 * @param array<int, array<string, mixed>> $gates the campus map's gate pins
 * @return array<string, array{meters: int, from: string}> office code => length and start
 */
function walks_office_routes(array $routes, array $gates): array
{
    $best = [];
    foreach ($routes as $route) {
        $code = (string) $route["office_code"];
        $points = $route["points"];
        if ($code === "" || count($points) < 2) {
            continue;
        }
        $from = trim((string) $route["start_label"]);
        $wayIn = false;
        $nearest = WALKS_ROUTE_START_METERS;
        foreach ($gates as $gate) {
            $distance = campus_distance_meters((float) $points[0][0], (float) $points[0][1], (float) $gate["latitude"], (float) $gate["longitude"]);
            if ($distance <= $nearest) {
                $nearest = $distance;
                $from = (string) $gate["name"];
                $wayIn = campus_gate_allows((string) $gate["use"], "in");
            }
        }
        $meters = (float) $route["distance_meters"] > 0 ? (float) $route["distance_meters"] : campus_path_length_meters($points);
        $current = $best[$code] ?? null;
        if ($current === null || ($wayIn && !$current["way_in"]) || ($wayIn === $current["way_in"] && $meters < $current["meters"])) {
            $best[$code] = ["meters" => $meters, "from" => $from, "way_in" => $wayIn];
        }
    }
    return array_map(function (array $route): array {
        return ["meters" => (int) round($route["meters"]), "from" => $route["from"]];
    }, $best);
}

/**
 * The Walking routes report for a period ("today", "week", "month", "quarter") and, optionally,
 * one office. Set the time zone before calling, as analytics_period_range() expects.
 *
 * @return array<string, mixed> the answer of admin_route_analytics.php
 */
function walks_report(mysqli $conn, string $periodRequested, string $officeRequested): array
{
    [$period, $start, $now] = analytics_period_range($periodRequested);
    $startSql = $start->format("Y-m-d H:i:s");
    $endSql = $now->format("Y-m-d H:i:s");
    $office = strtoupper(trim($officeRequested));
    if ($office !== "" && !isset(appointment_office_map()[$office])) {
        $office = "";
    }

    $campus = campus_map_load($conn);
    $gates = $campus["gates"];
    $routes = campus_routes_load($conn);
    $buildings = array_map(function (array $directions): string {
        return $directions["building"];
    }, office_directions_load($conn));

    $stmt = $conn->prepare(
        "SELECT l.appointment_id, a.office_code, a.checked_in_at, a.arrived_at,
                l.latitude, l.longitude, l.accuracy, l.recorded_at
         FROM locations l
         INNER JOIN appointments a ON a.id = l.appointment_id
         WHERE a.checked_in_at BETWEEN ? AND ?
           AND l.recorded_at >= a.checked_in_at
           AND (a.completed_at IS NULL OR l.recorded_at <= a.completed_at)
           AND (l.accuracy IS NULL OR l.accuracy <= ?)
         ORDER BY a.checked_in_at ASC, l.appointment_id ASC, l.recorded_at ASC, l.id ASC"
    );
    $maxAccuracy = WALKS_MAX_ACCURACY_METERS;
    $stmt->bind_param("ssi", $startSql, $endSql, $maxAccuracy);
    $stmt->execute();
    $result = $stmt->get_result();

    $visits = [];
    $outside = 0;
    while ($row = $result->fetch_assoc()) {
        $latitude = (float) $row["latitude"];
        $longitude = (float) $row["longitude"];
        // Only the campus: the walk to and from it is left out.
        if ($campus["configured"] && !campus_contains($campus["boundary"], $latitude, $longitude)) {
            $outside++;
            continue;
        }
        $id = (int) $row["appointment_id"];
        if (!isset($visits[$id])) {
            $checkedIn = strtotime((string) $row["checked_in_at"]);
            $arrived = $row["arrived_at"] === null ? false : strtotime((string) $row["arrived_at"]);
            $visits[$id] = [
                "office_code" => (string) ($row["office_code"] ?? ""),
                "reached" => $arrived !== false,
                // From the gate scan to "I'm here" (or the GPS seeing them arrive).
                "minutes_to_office" => $arrived !== false && $checkedIn !== false && $arrived >= $checkedIn ? ($arrived - $checkedIn) / 60 : null,
                "readings" => [],
            ];
        }
        $visits[$id]["readings"][] = [
            $latitude,
            $longitude,
            (int) strtotime((string) $row["recorded_at"]),
            $row["accuracy"] === null ? null : (float) $row["accuracy"],
        ];
    }
    $stmt->close();

    $destinations = [];
    $walks = [];
    $gateEntries = array_fill(0, count($gates), 0);
    $gateExits = array_fill(0, count($gates), 0);
    $minutes = [];
    $accuracies = [];
    $intervals = [];
    $reached = 0;
    $readingsUsed = 0;
    $gapCount = 0;
    foreach ($visits as $visit) {
        $readings = $visit["readings"];
        if (count($readings) < 2) {
            continue;
        }
        $code = $visit["office_code"];
        // Offices are listed for the whole period, so the list can switch between them.
        $destinations[$code] = $destinations[$code] ?? ["visits" => 0, "reached" => 0, "minutes" => []];
        $destinations[$code]["visits"]++;
        $destinations[$code]["reached"] += $visit["reached"] ? 1 : 0;
        if ($visit["minutes_to_office"] !== null) {
            $destinations[$code]["minutes"][] = $visit["minutes_to_office"];
        }
        if ($office !== "" && $code !== $office) {
            continue;
        }

        $points = [];
        $gaps = [];
        $previous = null;
        foreach ($readings as $index => $reading) {
            $seconds = $index > 0 ? $reading[2] - $readings[$index - 1][2] : 0;
            if ($index > 0) {
                $intervals[] = $seconds;
            }
            // The phone repeats its last reading while the visitor stands still: draw it once.
            if ($previous !== null && $reading[0] === $previous[0] && $reading[1] === $previous[1]) {
                continue;
            }
            if ($previous !== null) {
                $step = campus_distance_meters($previous[0], $previous[1], $reading[0], $reading[1]);
                if ($step > WALKS_LOST_SIGNAL_METERS || ($seconds > WALKS_GAP_SECONDS && $step > WALKS_GAP_METERS)) {
                    // The point index after which the walk is unknown.
                    $gaps[] = count($points);
                }
            }
            if ($reading[3] !== null) {
                $accuracies[] = $reading[3];
            }
            $points[] = [round($reading[0], 7), round($reading[1], 7)];
            $previous = $reading;
        }

        $readingsUsed += count($readings);
        $gapCount += count($gaps);
        $reached += $visit["reached"] ? 1 : 0;
        if ($visit["minutes_to_office"] !== null) {
            $minutes[] = $visit["minutes_to_office"];
        }
        $entry = walks_nearest_gate($gates, $readings[0], "in");
        if ($entry !== null) {
            $gateEntries[$entry]++;
        }
        $exit = walks_nearest_gate($gates, $readings[count($readings) - 1], "out");
        if ($exit !== null) {
            $gateExits[$exit]++;
        }
        $walks[] = [
            "office_code" => $code,
            "points" => $points,
            "gaps" => $gaps,
            "readings" => count($readings),
            "reached" => $visit["reached"],
            "minutes_on_campus" => (int) round(($readings[count($readings) - 1][2] - $readings[0][2]) / 60),
            "minutes_to_office" => walks_minutes($visit["minutes_to_office"]),
        ];
    }

    $officeRoutes = walks_office_routes($routes, $gates);
    $destinationRows = [];
    foreach ($destinations as $code => $stats) {
        $destinationRows[] = [
            "code" => (string) $code,
            "label" => appointment_office_label((string) $code),
            "building" => $buildings[$code] ?? "",
            "visits" => $stats["visits"],
            "reached" => $stats["reached"],
            "median_minutes" => walks_minutes(walks_median($stats["minutes"])),
            "fastest_minutes" => $stats["minutes"] ? walks_minutes(min($stats["minutes"])) : null,
            "slowest_minutes" => $stats["minutes"] ? walks_minutes(max($stats["minutes"])) : null,
            "route" => $officeRoutes[$code] ?? null,
        ];
    }
    usort($destinationRows, function (array $a, array $b): int {
        return [$b["visits"], $a["label"]] <=> [$a["visits"], $b["label"]];
    });
    $quiet = [];
    foreach (appointment_office_active_map() as $code => $label) {
        if (!isset($destinations[$code])) {
            $quiet[] = (string) $label;
        }
    }
    sort($quiet);

    $gateRows = [];
    foreach ($gates as $index => $gate) {
        $gateRows[] = ["name" => $gate["name"], "use" => $gate["use"], "entries" => $gateEntries[$index], "exits" => $gateExits[$index]];
    }
    $routeLines = [];
    foreach ($routes as $route) {
        if (count($route["points"]) >= 2) {
            $routeLines[] = [
                "name" => $route["name"],
                "points" => array_map(function ($point): array {
                    return [(float) $point[0], (float) $point[1]];
                }, $route["points"]),
            ];
        }
    }

    return [
        "success" => true,
        "period" => $period,
        "office" => $office,
        "range" => ["start" => $startSql, "end" => $endSql],
        "campus_configured" => $campus["configured"],
        "summary" => [
            "visits" => count($walks),
            "walks_drawn" => min(count($walks), WALKS_DRAW_LIMIT),
            "reached" => $reached,
            "median_minutes" => walks_minutes(walks_median($minutes)),
            "fastest_minutes" => $minutes ? walks_minutes(min($minutes)) : null,
            "slowest_minutes" => $minutes ? walks_minutes(max($minutes)) : null,
            "accuracy_meters" => $accuracies ? (int) round(walks_median($accuracies)) : null,
            "reading_seconds" => $intervals ? (int) round(walks_median($intervals)) : null,
            "readings" => $readingsUsed,
            "readings_outside_campus" => $outside,
            "gaps" => $gapCount,
            "accuracy_limit_meters" => WALKS_MAX_ACCURACY_METERS,
        ],
        // The latest walks when there are more than the map draws.
        "walks" => array_slice($walks, -WALKS_DRAW_LIMIT),
        "destinations" => $destinationRows,
        "quiet_offices" => $quiet,
        "gates" => $gateRows,
        "campus_routes" => $routeLines,
    ];
}
