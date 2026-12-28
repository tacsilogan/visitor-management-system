<?php
/*
 * The visitors who are inside now (one_visit_service.php, ONE_VISIT.md), for Office Personnel and
 * Security.
 *
 *   GET                                   an office: names, visit numbers, when they came in
 *                                         (Security's list is in security_dashboard.php)
 *   GET  ?id=12                           the offices this visitor can go to next
 *   GET  ?id=12&office_code=IT            how they can go there now, and the times left today
 *   POST {action: "send", id, office_code, how: "go" | "wait" | "later", start, note}
 *   POST {action: "undo", undo_id}
 *   Office Personnel: POST {action: "receive", id} | {action: "free", appointment_id}
 *   Security:         POST {action: "let_through" | "let_in" | "out_for_now" | "end", id, gate}
 */
require_once __DIR__ . "/db.php";
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/auth_security.php";
require_once __DIR__ . "/appointment_maintenance.php";
require_once __DIR__ . "/monitoring_service.php";
require_once __DIR__ . "/one_visit_service.php";

auth_json_exception_guard();
auth_require_method("GET", "POST");
$isOffice = ($_SESSION["role"] ?? "") === "offices";
require_permission_json($isOffice ? "office.appointments" : "visits.scan");
if (!one_visit_ready($conn)) {
    auth_json_error(503, "database_update_required", ONE_VISIT_MIGRATION_MESSAGE);
}

$userId = (int) $_SESSION["user_id"];
$officeCode = $isOffice ? strtoupper(trim((string) ($_SESSION["office_code"] ?? ""))) : "";
$now = new DateTimeImmutable("now");
$isPost = $_SERVER["REQUEST_METHOD"] === "POST";
$input = $isPost ? auth_json_body() : $_GET;
$id = (int) ($input["id"] ?? 0);
$gate = $isOffice ? null : gate_pass_gate($conn, $input["gate"] ?? null);

function inside_answer(array $answer): never
{
    auth_json(["success" => true] + $answer);
}

/** Someone inside, or an answer that they aren't. */
function inside_entry(mysqli $conn, int $id): array
{
    $entry = $id > 0 ? visit_inside($conn, $id) : null;
    if (!$entry) {
        auth_json_error(409, "not_inside", "This visitor is not inside any more. Refresh the page.");
    }
    return $entry;
}

if (!$isPost) {
    refresh_appointment_time_states($conn);
    if ($id <= 0 && $isOffice) {
        inside_answer(["visitors" => visit_inside_for_office($conn, $officeCode, $now)]);
    }
    $entry = inside_entry($conn, $id);
    $target = strtoupper(trim((string) ($input["office_code"] ?? "")));
    if ($target === "") {
        inside_answer(["name" => $entry["name"], "offices" => visit_office_options($conn, $entry, $now, $officeCode)]);
    }
    if (!isset(appointment_office_bookable_map()[$target])) {
        auth_json_error(422, "office_unknown", "Choose an office from the list.");
    }
    inside_answer(["name" => $entry["name"]] + visit_choices($conn, $entry, $target, null, $now, false));
}

$action = (string) ($input["action"] ?? "");
$officeOnly = ["receive", "free"];
$guardOnly = ["let_through", "let_in", "out_for_now", "end"];
if (in_array($action, $isOffice ? $guardOnly : $officeOnly, true) || !in_array($action, [...$officeOnly, ...$guardOnly, "send", "undo"], true)) {
    auth_json_error(422, "action_unknown", "Choose what to do.");
}

try {
    switch ($action) {
        case "receive":
            $entry = inside_entry($conn, $id);
            $got = visit_receive($conn, $id, $officeCode, $userId);
            $answer = [
                "message" => visit_first_name($got["name"]) . " is here." . ($got["done"] ? " " . $got["done"] . " is done." : ""),
                "appointment_id" => $got["appointment_id"],
                "undo_id" => $got["undo_id"],
            ];
            break;
        case "free":
            visit_free_time($conn, (int) ($input["appointment_id"] ?? 0), $officeCode, $userId);
            $answer = ["message" => "The time is open to others again."];
            break;
        case "send":
            $entry = inside_entry($conn, $id);
            $target = strtoupper(trim((string) ($input["office_code"] ?? "")));
            $added = visit_add_office($conn, $id, [
                "office_code" => $target,
                "how" => (string) ($input["how"] ?? ""),
                "start" => (string) ($input["start"] ?? ""),
                "subject" => mb_substr(trim((string) ($input["note"] ?? "")), 0, 150),
            ], ["by" => $isOffice ? "office" : "guard", "user_id" => $userId, "office_code" => $isOffice ? $officeCode : null]);
            $answer = [
                "message" => $added["state"] === "ask" ? ucfirst(walk_in_the_office($target)) . " will answer."
                    : visit_first_name($entry["name"]) . " is on " . walk_in_the_office($target) . "'s list.",
                "undo_id" => $added["undo_id"],
                "line" => $added["line"],
            ];
            break;
        case "undo":
            $answer = ["message" => "Taken back. " . visit_first_name(visit_undo($conn, (int) ($input["undo_id"] ?? 0), $userId)) . "'s visit is as it was."];
            break;
        case "let_through":
        case "let_in":
            $entry = inside_entry($conn, $id);
            if ($entry["paused_at"] !== null) {
                visit_back_in($conn, $id, $gate, $userId);
                $answer = ["message" => visit_first_name($entry["name"]) . " is in. Same visit."];
                break;
            }
            if ($gate === null) {
                throw new DomainException("Choose the gate you're at first.");
            }
            $passed = visit_pass_gate($conn, $entry["id"], $entry["visit_id"], $action, $gate, $userId);
            if ($passed === null) {
                throw new DomainException("This visit has changed. Refresh the page.");
            }
            $answer = ["message" => visit_first_name($entry["name"]) . ($action === "let_in" ? " is in. Same visit."
                : " is on the way to the " . $passed["next_stop"]["site"] . ".")];
            break;
        case "out_for_now":
            $out = visit_out_for_now($conn, $id, $gate, $userId);
            $answer = ["message" => "Out for now. The " . date("g:i A", (int) strtotime($out["later_at"])) . " visit is kept."];
            break;
        case "end":
            require_permission_json("visits.complete");
            $entry = inside_entry($conn, $id);
            if (!gate_checkout($conn, $id, $userId, "guard")) {
                throw new DomainException("This visit has already ended.");
            }
            gate_pass_record($conn, $entry["id"], $entry["visit_id"], "check_out", $gate, $userId);
            $answer = ["message" => "The visit of " . visit_first_name($entry["name"]) . " has ended."];
            break;
    }
} catch (DomainException $error) {
    auth_json_error(409, "not_possible", $error->getMessage());
}
inside_answer($answer);
