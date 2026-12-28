<?php
/*
 * People to visit (office_people_service.php): the list visitors choose from when they book, and
 * who a visit is for. Office Personnel work on their own office; the Admin names the office.
 *
 *   GET  ?office_code=IT              the people of an office (the code only for the Admin)
 *   GET  ?appointment_id=12           who could take this visit (Office Personnel only)
 *   POST {action: "save", id, name, position, days, start_time, end_time, shown, agreed}
 *   POST {action: "away", id, through} | {action: "back", id} | {action: "remove", id}
 *   POST {action: "give_visit", appointment_id, person_id | null}
 */
require_once __DIR__ . "/db.php";
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/auth_security.php";
require_once __DIR__ . "/office_people_service.php";

auth_json_exception_guard();
auth_require_method("GET", "POST");
require_permission_json("office.people");
if (!office_people_ready($conn)) {
    auth_json_error(503, "database_update_required", OFFICE_PEOPLE_MIGRATION_MESSAGE);
}

$actorId = (int) $_SESSION["user_id"];
$isOffice = $_SESSION["role"] === "offices";
$input = $_SERVER["REQUEST_METHOD"] === "POST" ? auth_json_body() : $_GET;
$officeCode = strtoupper(trim((string) ($isOffice ? ($_SESSION["office_code"] ?? "") : ($input["office_code"] ?? ""))));
if ($officeCode === "" || !isset(appointment_office_map()[$officeCode])) {
    auth_json_error(422, "office_unknown", "Choose an office first.");
}

/** Who last changed the list, for the line under it. */
function office_people_last_change(mysqli $conn, string $officeCode): ?array
{
    $stmt = $conn->prepare(
        "SELECT g.action, g.details_json, g.created_at, u.role
         FROM audit_logs g
         INNER JOIN office_people p ON p.id = CAST(g.entity_id AS UNSIGNED) AND p.office_code = ?
         LEFT JOIN app_users u ON u.id = g.actor_user_id
         WHERE g.entity_type = 'office_person' ORDER BY g.id DESC LIMIT 1"
    );
    $stmt->bind_param("s", $officeCode);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$row) {
        return null;
    }
    $details = json_decode((string) $row["details_json"], true) ?: [];
    $name = (string) ($details["name"] ?? "someone");
    $did = match ((string) $row["action"]) {
        "office_person.added" => "added {$name}",
        "office_person.removed" => "removed {$name}",
        "office_person.away" => "set {$name} away through " . date("D, M j", (int) strtotime((string) ($details["through"] ?? "now"))),
        "office_person.back" => "marked {$name} as back",
        default => "changed {$name}",
    };
    return [
        "text" => ($row["role"] === "admin" ? "Admin" : "Office Personnel") . " " . $did,
        "at" => (string) $row["created_at"],
    ];
}

function office_people_answer(mysqli $conn, string $officeCode, string $message = "", array $more = []): never
{
    $now = new DateTimeImmutable("now");
    auth_json([
        "success" => true,
        "message" => $message,
        "office_code" => $officeCode,
        "today" => $now->format("Y-m-d"),
        "people" => array_map(
            fn (array $person): array => office_person_staff_payload($person, $now)
                + ["visits" => office_person_visits($conn, $person["id"])],
            office_people_list($conn, $officeCode)
        ),
        "last_change" => office_people_last_change($conn, $officeCode),
    ] + $more);
}

/** A visit of this office, with what the person functions need. */
function office_people_visit(mysqli $conn, string $officeCode, int $appointmentId, bool $lock = false): array
{
    $times = office_walk_in_times_ready($conn) ? ", time_start_at, time_end_at" : "";
    $stmt = $conn->prepare(
        "SELECT id, office_code, visitor_user_id, visitor_full_name, visit_type, status, scheduled_start_at, scheduled_end_at,
                person_id, person_name, person_before{$times}
         FROM appointments WHERE id = ? AND office_code = ?" . ($lock ? " FOR UPDATE" : "")
    );
    $stmt->bind_param("is", $appointmentId, $officeCode);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$row) {
        auth_json_error(404, "not_found", "This visit isn't at your office.");
    }
    return $row;
}

if ($_SERVER["REQUEST_METHOD"] === "GET") {
    $appointmentId = (int) ($_GET["appointment_id"] ?? 0);
    if ($appointmentId > 0) {
        $visit = office_people_visit($conn, $officeCode, $appointmentId);
        auth_json([
            "success" => true,
            "visitor" => $visit["visitor_full_name"],
            "visit_type" => $visit["visit_type"],
            "scheduled_start_at" => $visit["time_start_at"] ?? null ?: $visit["scheduled_start_at"],
            "person" => office_person_for_row($visit),
            "options" => office_people_for_visit($conn, $visit),
        ]);
    }
    office_people_answer($conn, $officeCode);
}

$action = (string) ($input["action"] ?? "");
$personId = (int) ($input["id"] ?? 0);
try {
    switch ($action) {
        case "save":
            $savedId = office_person_save($conn, $officeCode, $personId, $input, $actorId);
            $name = office_person_load($conn, $savedId)["name"] ?? "The person";
            office_people_answer($conn, $officeCode, $personId > 0 ? "Changes saved." : "{$name} is on the list.");
            // no break: office_people_answer() ends the request.
        case "away":
            $person = office_person_set_away($conn, $officeCode, $personId, (string) ($input["through"] ?? ""), $actorId);
            office_people_answer($conn, $officeCode, $person["name"] . " is away through " . date("D, M j", (int) strtotime((string) $person["away_through"])) . ".");
            // no break
        case "back":
            $person = office_person_set_away($conn, $officeCode, $personId, null, $actorId);
            office_people_answer($conn, $officeCode, $person["name"] . " is back.");
            // no break
        case "remove":
            $person = office_person_load($conn, $personId);
            $moved = office_person_remove($conn, $officeCode, $personId, $actorId);
            office_people_answer($conn, $officeCode, ($person["name"] ?? "The person") . " is off the list."
                . ($moved > 0 ? " {$moved} " . ($moved === 1 ? "visit is" : "visits are") . " now for anyone in the office." : ""));
            // no break
        case "give_visit":
            if (!$isOffice) {
                auth_json_error(403, "forbidden", "Only the office itself can change who meets a visitor.");
            }
            $conn->begin_transaction();
            $visit = office_people_visit($conn, $officeCode, (int) ($input["appointment_id"] ?? 0), true);
            $to = $input["person_id"] ?? null;
            $person = office_person_change_visit($conn, $visit, $to === null ? null : (int) $to, $actorId);
            $conn->commit();
            office_people_answer($conn, $officeCode, $person
                ? "{$person["name"]} will meet {$visit["visitor_full_name"]}."
                : "Anyone in the office can meet {$visit["visitor_full_name"]}.", ["person" => $person]);
            // no break
        default:
            auth_json_error(422, "invalid_action", "Choose what to do first.");
    }
} catch (DomainException $error) {
    try {
        $conn->rollback();
    } catch (Throwable $ignored) {
        // Nothing was open.
    }
    auth_json_error(422, "invalid", $error->getMessage());
}
