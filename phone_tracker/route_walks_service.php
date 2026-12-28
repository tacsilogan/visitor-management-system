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
// The most walks one answer draws, and the most points in them: the latest ones. The numbers still
// count every visit.
const WALKS_DRAW_LIMIT = 400;
const WALKS_DRAW_POINTS = 120000;
// Visits whose readings are read at a time. A busy quarter has hundreds of thousands of readings,
// more than the server's memory holds.
const WALKS_BATCH = 50;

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

/** walks_median() of numbers counted as number => how many times, for when there are too many to keep. */
function walks_tally_median(array $tally): ?float
{
    if (!$tally) {
        return null;
    }
    ksort($tally, SORT_NUMERIC);
    $count = array_sum($tally);
    $seen = 0;
    $lower = null;
    foreach ($tally as $value => $times) {
        $seen += $times;
        if ($lower === null && $seen > intdiv($count - 1, 2)) {
            $lower = (float) $value;
        }
        if ($seen > intdiv($count, 2)) {
            return ($lower + (float) $value) / 2;
        }
    }
    return $lower;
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
 * The offices of each visit with more than one, in the order the visitor went to them (ONE_VISIT.md).
 *
 * @param int[] $visitIds
 * @return array<int, array<int, array{code: string, arrived: ?int}>> visit id => offices
 */
function walks_visit_offices(mysqli $conn, array $visitIds): array
{
    if (!$visitIds) {
        return [];
    }
    $offices = [];
    $rows = $conn->query(
        "SELECT visit_id, office_code, arrived_at FROM appointments
         WHERE visit_id IN (" . implode(",", array_map("intval", $visitIds)) . ") AND status IN ('checked_in', 'completed')
         ORDER BY visit_id, arrived_at IS NULL, arrived_at, id"
    );
    while ($rows && ($row = $rows->fetch_assoc())) {
        $offices[(int) $row["visit_id"]][] = [
            "code" => (string) $row["office_code"],
            "arrived" => $row["arrived_at"] === null ? null : (int) strtotime((string) $row["arrived_at"]),
        ];
    }
    return $offices;
}

/**
 * The readings of these visits inside the campus, each visit's in order: [latitude, longitude,
 * seconds since the check-in, accuracy]. The walk to and from the campus is left out.
 *
 * @param int[] $appointmentIds
 * @param array<string, mixed> $campus from campus_map_load()
 * @param int $outside counts the readings left out
 * @return array<int, array<int, array{0: float, 1: float, 2: int, 3: ?float}>> appointment id => readings
 */
function walks_readings(mysqli $conn, array $appointmentIds, array $campus, int &$outside): array
{
    $readings = [];
    $last = null;
    $inside = true;
    $result = $conn->query(
        "SELECT l.appointment_id, l.latitude, l.longitude, l.accuracy, TIMESTAMPDIFF(SECOND, a.checked_in_at, l.recorded_at) AS seconds
         FROM locations l
         INNER JOIN appointments a ON a.id = l.appointment_id
         LEFT JOIN visits v ON v.id = a.visit_id
         WHERE l.appointment_id IN (" . implode(",", array_map("intval", $appointmentIds)) . ")
           AND l.recorded_at >= a.checked_in_at
           AND (a.completed_at IS NULL OR a.visit_id IS NOT NULL OR l.recorded_at <= a.completed_at)
           AND (v.completed_at IS NULL OR l.recorded_at <= v.completed_at)
           AND (l.accuracy IS NULL OR l.accuracy <= " . WALKS_MAX_ACCURACY_METERS . ")
         ORDER BY l.appointment_id, l.recorded_at, l.id"
    );
    while ($row = $result->fetch_assoc()) {
        $latitude = (float) $row["latitude"];
        $longitude = (float) $row["longitude"];
        // A phone standing still repeats its position: no need to look at it again.
        if ($campus["configured"] && $last !== [$latitude, $longitude]) {
            $inside = campus_contains($campus["boundary"], $latitude, $longitude);
            $last = [$latitude, $longitude];
        }
        if (!$inside) {
            $outside++;
            continue;
        }
        $readings[(int) $row["appointment_id"]][] = [
            $latitude,
            $longitude,
            (int) $row["seconds"],
            $row["accuracy"] === null ? null : (float) $row["accuracy"],
        ];
    }
    return $readings;
}

/**
 * The Walking routes report for a period (analytics_period_range()) and, optionally, one office.
 * Set the time zone before calling.
 *
 * @return array<string, mixed> the answer of admin_route_analytics.php
 */
function walks_report(mysqli $conn, string $period, string $office, string $from = "", string $to = ""): array
{
    [$period, $start, $end] = analytics_period_range($period, $from, $to);
    return ["success" => true, "period" => $period] + walks_between($conn, $start, $end, $office);
}

/** The walks of the visitors who came in from $start to $end. A visitor who went to two offices is on the map of both. */
function walks_between(mysqli $conn, DateTimeImmutable $start, DateTimeImmutable $end, string $officeRequested): array
{
    $startSql = $start->format("Y-m-d H:i:s");
    $endSql = $end->format("Y-m-d H:i:s");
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
        "SELECT a.id, a.visit_id, a.office_code, a.checked_in_at, a.arrived_at
         FROM appointments a
         WHERE a.checked_in_at BETWEEN ? AND ?
           AND EXISTS (SELECT 1 FROM locations l WHERE l.appointment_id = a.id)
         ORDER BY a.checked_in_at, a.id"
    );
    $stmt->bind_param("ss", $startSql, $endSql);
    $stmt->execute();
    $visits = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
    $stmt->close();
    // The phone's readings are kept with the visit's first office; the others are looked up.
    $visitOffices = walks_visit_offices($conn, array_values(array_filter(array_column($visits, "visit_id"))));

    $destinations = [];
    // The walks to draw: the latest ones. $walkCount and $pointCount say how many there are in all, and here.
    $walks = [];
    $walkCount = 0;
    $pointCount = 0;
    $outside = 0;
    $gateEntries = array_fill(0, count($gates), 0);
    $gateExits = array_fill(0, count($gates), 0);
    $minutes = [];
    $accuracies = [];
    $intervals = [];
    $reached = 0;
    $readingsUsed = 0;
    $gapCount = 0;
    foreach ($visits as $number => $visit) {
        if ($number % WALKS_BATCH === 0) {
            $batch = walks_readings($conn, array_column(array_slice($visits, $number, WALKS_BATCH), "id"), $campus, $outside);
        }
        $readings = $batch[(int) $visit["id"]] ?? [];
        if (count($readings) < 2) {
            continue;
        }
        $checkedIn = (int) strtotime((string) $visit["checked_in_at"]);
        $offices = $visitOffices[(int) ($visit["visit_id"] ?? 0)] ?? [[
            "code" => (string) ($visit["office_code"] ?? ""),
            "arrived" => $visit["arrived_at"] === null ? null : (int) strtotime((string) $visit["arrived_at"]),
        ]];
        $first = $offices[0];
        // From the gate scan to "I'm here" (or the GPS seeing them arrive) at the first office.
        $toOffice = $first["arrived"] !== null && $first["arrived"] >= $checkedIn ? ($first["arrived"] - $checkedIn) / 60 : null;
        // Offices are listed for the whole period, so the list can switch between them.
        $atOffice = false;
        foreach ($offices as $index => $stop) {
            $code = $stop["code"];
            $destinations[$code] = $destinations[$code] ?? ["visits" => 0, "reached" => 0, "minutes" => []];
            $destinations[$code]["visits"]++;
            $destinations[$code]["reached"] += $stop["arrived"] !== null ? 1 : 0;
            if ($index === 0 && $toOffice !== null) {
                $destinations[$code]["minutes"][] = $toOffice;
            }
            $atOffice = $atOffice || ($code === $office && $stop["arrived"] !== null);
        }
        if ($office !== "" && !in_array($office, array_column($offices, "code"), true)) {
            continue;
        }
        $walkReached = $office === "" ? $first["arrived"] !== null : $atOffice;
        // The time from the gate is only known for the first office.
        $walkMinutes = $office === "" || $first["code"] === $office ? $toOffice : null;
        $code = $first["code"];

        $points = [];
        $gaps = [];
        $itsAccuracies = [];
        $previous = null;
        foreach ($readings as $index => $reading) {
            $seconds = $index > 0 ? $reading[2] - $readings[$index - 1][2] : 0;
            if ($index > 0) {
                $intervals[$seconds] = ($intervals[$seconds] ?? 0) + 1;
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
                $accuracies[(string) $reading[3]] = ($accuracies[(string) $reading[3]] ?? 0) + 1;
                $itsAccuracies[] = $reading[3];
            }
            $points[] = [round($reading[0], 7), round($reading[1], 7)];
            $previous = $reading;
        }

        $readingsUsed += count($readings);
        $gapCount += count($gaps);
        $reached += $walkReached ? 1 : 0;
        if ($walkMinutes !== null) {
            $minutes[] = $walkMinutes;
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
            "offices" => array_values(array_unique(array_column($offices, "code"))),
            "at" => date("Y-m-d H:i:s", $checkedIn),
            "gate_in" => $entry,
            "gate_out" => $exit,
            "points" => $points,
            "gaps" => $gaps,
            "readings" => count($readings),
            "accuracy" => $itsAccuracies ? (int) round(walks_median($itsAccuracies)) : null,
            "reached" => $walkReached,
            "minutes_on_campus" => (int) round(($readings[count($readings) - 1][2] - $readings[0][2]) / 60),
            "minutes_to_office" => walks_minutes($walkMinutes),
        ];
        $walkCount++;
        $pointCount += count($points);
        while (count($walks) > WALKS_DRAW_LIMIT || ($pointCount > WALKS_DRAW_POINTS && count($walks) > 1)) {
            $pointCount -= count(array_shift($walks)["points"]);
        }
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
                "office_code" => (string) $route["office_code"],
                "points" => array_map(function ($point): array {
                    return [(float) $point[0], (float) $point[1]];
                }, $route["points"]),
            ];
        }
    }

    return [
        "office" => $office,
        "range" => ["start" => $startSql, "end" => $endSql],
        "campus_configured" => $campus["configured"],
        "summary" => [
            "visits" => $walkCount,
            "walks_drawn" => count($walks),
            "reached" => $reached,
            "median_minutes" => walks_minutes(walks_median($minutes)),
            "fastest_minutes" => $minutes ? walks_minutes(min($minutes)) : null,
            "slowest_minutes" => $minutes ? walks_minutes(max($minutes)) : null,
            "accuracy_meters" => $accuracies ? (int) round(walks_tally_median($accuracies)) : null,
            "reading_seconds" => $intervals ? (int) round(walks_tally_median($intervals)) : null,
            "readings" => $readingsUsed,
            "readings_outside_campus" => $outside,
            "gaps" => $gapCount,
            "accuracy_limit_meters" => WALKS_MAX_ACCURACY_METERS,
        ],
        // The latest walks when there are more than the map draws.
        "walks" => $walks,
        "destinations" => $destinationRows,
        "quiet_offices" => $quiet,
        "gates" => $gateRows,
        "campus_routes" => $routeLines,
    ];
}
