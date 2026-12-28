<?php
declare(strict_types=1);
require_once __DIR__ . "/_bootstrap.php";
require_once __DIR__ . "/_appointments.php";
require_once dirname(__DIR__, 2) . "/presence_service.php";
require_once dirname(__DIR__, 2) . "/arrival_service.php";
require_once dirname(__DIR__, 2) . "/office_directions_service.php";
require_once dirname(__DIR__, 2) . "/route_line_service.php";
require_once dirname(__DIR__, 2) . "/gate_pass_service.php";

// The visitor app's campus map and walking guidance (VISITOR_NAVIGATION.md): the campus
// boundary and gates, where the visitor is going, and the rules the server uses to confirm
// a campus exit. The values live on the server so moving a pin, a gate, or the boundary
// needs no app update.
// GET ?appointment_id= any of the visitor's own appointments (any stop of a visit).

/**
 * Where each department is, as written in the Department Directory. Empty until
 * personnel_directory_migration.sql is imported.
 *
 * @return array<string, array{location: string, description: string}>
 */
function campus_map_office_details(mysqli $conn): array
{
    $details = [];
    try {
        $result = $conn->query("SELECT code, location, description FROM offices");
        while ($result && ($office = $result->fetch_assoc())) {
            $details[(string) $office["code"]] = [
                "location" => trim((string) ($office["location"] ?? "")),
                "description" => trim((string) ($office["description"] ?? "")),
            ];
        }
    } catch (mysqli_sql_exception $ignored) {
        // The offices table is not installed yet.
    }
    return $details;
}

/**
 * Who ended each stop: the account that pressed Mark meeting done (or checked the visitor out),
 * or null when nobody did, as when its booked time ran out.
 *
 * @param int[] $appointmentIds
 * @return array<int, int|null>
 */
function campus_map_ended_by(mysqli $conn, array $appointmentIds): array
{
    $ids = array_values(array_filter(array_map("intval", $appointmentIds), fn (int $id): bool => $id > 0));
    if (!$ids) {
        return [];
    }
    $endedBy = [];
    $result = $conn->query("SELECT id, completed_by_user_id FROM appointments WHERE id IN (" . implode(",", $ids) . ")");
    while ($result && ($row = $result->fetch_assoc())) {
        $endedBy[(int) $row["id"]] = $row["completed_by_user_id"] !== null ? (int) $row["completed_by_user_id"] : null;
    }
    return $endedBy;
}

api_require_method("GET");
$user = api_require_visitor();
$appointmentId = max(0, (int) ($_GET["appointment_id"] ?? 0));
if ($appointmentId <= 0) {
    api_fail("Select a valid appointment", 422);
}
$row = mobile_owned_appointment($conn, $appointmentId, (int) $user["id"]);
if (!$row) {
    api_fail("Appointment not found", 404);
}

$arrivalDistance = (float) api_setting($conn, "arrival_distance_meters", ARRIVAL_DEFAULT_DISTANCE_METERS, 1, 30);
$campus = presence_campus($conn);
$pins = [];
foreach ($campus["offices"] as $pin) {
    $pins[$pin["code"]] = $pin;
}
$offices = campus_map_office_details($conn);
// What to do past the building door (INDOOR_DIRECTIONS.md). Empty until
// indoor_directions_migration.sql is imported.
$directions = office_directions_load($conn);
$visit = visit_for_appointment($conn, $appointmentId);
$stopRows = $visit ? visit_stops($conn, (int) $visit["id"]) : [$row];
$arrivals = arrival_lookup($conn, array_column($stopRows, "id"));
$endedBy = campus_map_ended_by($conn, array_column($stopRows, "id"));
// Walking routes recorded in Campus Map → Routes (CAMPUS_ROUTES.md). Empty until
// campus_routes_migration.sql is imported.
$routes = campus_routes_load($conn);
// An office with a recorded route but no pin is found where its route ends (its door), so
// a route alone is enough to guide visitors there.
$routeEnds = campus_route_ends($routes);
$place = function (array $stop) use ($pins, $offices, $directions, $arrivals, $routeEnds, $endedBy, $campus): array {
    $code = (string) $stop["office_code"];
    $pin = $pins[$code] ?? null;
    $point = $pin ? [(float) $pin["latitude"], (float) $pin["longitude"]] : ($routeEnds[$code] ?? null);
    $arrival = $arrivals[(int) $stop["id"]] ?? arrival_public(null);
    $inside = $directions[$code] ?? office_directions_blank();
    return [
        "appointment_id" => (int) $stop["id"],
        "office_code" => $code,
        "label" => appointment_office_label($code),
        "location" => $offices[$code]["location"] ?? "",
        "description" => $offices[$code]["description"] ?? "",
        // Where the office is inside its building, and how to get there from the door.
        "building" => $inside["building"],
        "floor" => $inside["floor"],
        "room" => $inside["room"],
        "visitor_message" => $inside["visitor_message"],
        // [{text, photo}, ...] in walking order; photo is relative to phone_tracker, or "".
        "direction_steps" => $inside["steps"],
        "latitude" => $point ? $point[0] : null,
        "longitude" => $point ? $point[1] : null,
        // Where the coordinates come from: "pin", "route" (the end of a recorded route), or null.
        "location_source" => $pin ? "pin" : ($point ? "route" : null),
        // The site the office is on ("Old Site"), or "" when not set (GATE_TYPES.md, from app 0.16.0).
        "site" => campus_office_site($campus, $code),
        "status" => (string) $stop["status"],
        "visit_type" => (string) ($stop["visit_type"] ?? "appointment"),
        "scheduled_start_at" => $stop["scheduled_start_at"],
        "scheduled_end_at" => $stop["scheduled_end_at"],
        // Set once the visitor's arrival at this office was confirmed (arrival.php).
        "arrived_at" => $arrival["arrived_at"],
        "arrival_method" => $arrival["arrival_method"],
        // When the office pressed Mark meeting done, so the app can say so with the next stop.
        "completed_at" => $stop["completed_at"] ?? null,
        // Who ended it: "staff" when someone pressed it, "schedule" when its booked time ran out
        // first (appointment_maintenance.php), "moved" when the visitor went on to the next office
        // or site (ONE_VISIT.md), null while it goes on. After "schedule" the app asks the visitor
        // whether the meeting is really over before guiding them on (NEXT_STOP.md).
        "completed_by" => match (true) {
            ($stop["status"] ?? "") !== "completed" => null,
            !empty($stop["done_how"]) => "moved",
            default => ($endedBy[(int) $stop["id"]] ?? null) !== null ? "staff" : "schedule",
        },
    ];
};

$stops = array_map($place, $stopRows);
// Where each office stands in the visit on campus ("way", "here", "booked"…) and its time in one
// line, like "10:30 AM, kept until 10:45 AM" (ONE_VISIT.md, from app 0.17.0).
$moment = new DateTimeImmutable("now");
$flow = visit_flow($stopRows, $moment);
foreach ($flow["stops"] as $index => $stop) {
    $stops[$index]["state"] = $stop["state"];
    $stops[$index]["line"] = visit_stop_line($stop, $flow, $moment);
}
// The app joins the routes into one walkway network, so it can guide along walkways to any
// office or gate instead of in a straight line.
$walkingRoutes = array_map(function (array $route): array {
    return [
        "id" => $route["id"],
        // "" for a crossing between two gates (kind "crossing", GATE_TYPES.md): it joins the
        // walkways of the two sites and leads to no office.
        "office_code" => $route["office_code"],
        "kind" => $route["kind"],
        "name" => $route["name"],
        "start_label" => $route["start_label"],
        "end_label" => $route["end_label"],
        "distance_meters" => $route["distance_meters"],
        // [[latitude, longitude], ...] from the route's start (usually a gate) to the office.
        "points" => $route["points"],
    ];
}, $routes);
// Gate pins, plus the named starts of routes no gate pin marks ("Main Gate"), so "Guide me
// out" can lead back along a route to where it began.
$gates = array_map(function (array $gate): array {
    return [
        "name" => (string) $gate["name"],
        "latitude" => (float) $gate["latitude"],
        "longitude" => (float) $gate["longitude"],
        // From app 0.16.0 (GATE_TYPES.md): "both", "in" (a way in only) or "out" (a way out
        // only), and the site the gate is on. The app never guides a visitor out through a way
        // in, nor in through a way out.
        "use" => (string) $gate["use"],
        "site" => (string) $gate["site"],
    ];
}, $campus["gates"]);
$gates = array_merge($gates, array_map(
    fn (array $gate): array => $gate + ["use" => "both", "site" => ""],
    campus_route_start_gates($routes, $gates)
));
// Where the visitor is now, from the guards' gate passes and the stops an office marked done:
// on a site, between the sites (let through, not yet let in), or unknown ("").
$trackingId = $visit && !empty($visit["tracking_appointment_id"]) ? (int) $visit["tracking_appointment_id"] : (int) ($stopRows[0]["id"] ?? $appointmentId);
$where = campus_gate_types_ready($conn)
    ? gate_pass_where($campus, gate_pass_list($conn, $trackingId), gate_pass_stops($conn, $trackingId, $visit ? (int) $visit["id"] : null))
    : ["site" => "", "between" => false];
// The destination is the first stop still to visit. Once every stop is done it is null,
// and the app guides the visitor back to a gate.
$destination = null;
foreach ($stops as $stop) {
    if (in_array($stop["status"], ["checked_in", "approved"], true)) {
        $destination = $stop;
        break;
    }
}

api_success([
    "appointment_id" => $appointmentId,
    "campus_configured" => (bool) $campus["configured"],
    "campus_updated_at" => $campus["updated_at"],
    "campus_boundary" => array_map(function (array $point): array {
        return ["latitude" => $point[0], "longitude" => $point[1]];
    }, $campus["boundary"]),
    "gates" => $gates,
    "destination" => $destination,
    "stops" => $stops,
    "walking_routes" => $walkingRoutes,
    "current_site" => $where["site"],
    "between_sites" => $where["between"],
    "exit_policy" => [
        "minimum_accuracy_meters" => PRESENCE_MAX_ACCURACY_METERS,
        "outside_confirmation_points" => PRESENCE_EXIT_MIN_READINGS,
        "outside_confirmation_seconds" => PRESENCE_EXIT_CONFIRM_SECONDS,
        "boundary_buffer_meters" => PRESENCE_EDGE_TOLERANCE_METERS,
        // An office later today: staying outside then keeps the visit instead of ending it
        // (ONE_VISIT.md, from app 0.17.0).
        "later_visit_at" => one_visit_ready($conn) ? ($flow["later"]["scheduled_start_at"] ?? null) : null,
    ],
    // Arrival: GPS must place the visitor within arrival_distance_meters of the office pin,
    // from a reading accurate to arrival_max_accuracy_meters, for several readings in a row.
    "arrival_distance_meters" => $arrivalDistance,
    "arrival_max_accuracy_meters" => ARRIVAL_MAX_ACCURACY_METERS,
    // Older app versions read this name; it now carries the same strict distance.
    "arrival_radius_meters" => $arrivalDistance,
    // On the route line (from app 0.14.0): the arrow is drawn on the visitor's route while GPS
    // puts them within snap_meters of it, up to weak_gps_meters with weak GPS or while they
    // walk along it. Set by the Admin in Campus map › Routes; older apps ignore it.
    "route_line" => route_line_settings($conn),
    "server_time" => date("Y-m-d H:i:s"),
]);
