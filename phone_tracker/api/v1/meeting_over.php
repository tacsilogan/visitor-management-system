<?php
declare(strict_types=1);
require_once __DIR__ . "/_bootstrap.php";
require_once dirname(__DIR__, 2) . "/presence_service.php";
require_once dirname(__DIR__, 2) . "/one_visit_service.php";

// "Is your meeting over?" (NEXT_STOP.md): the booked time of a stop has passed, its office has not
// pressed Mark meeting done, and the visitor has another office to go to. The visitor says the
// meeting is over; the office is reminded to mark it done. The stop itself does not change: only
// the office ends a meeting. The app guides the visitor on to their next office meanwhile, and a
// walk-in there keeps its time from now (ONE_VISIT.md).
// POST {appointment_id}. appointment_id is the stop whose meeting is over.
// data.office_told is false when the office has no active staff account to tell.

const MEETING_OVER_REPEAT_SECONDS = 600;

api_require_method("POST");
$user = api_require_visitor();
$input = api_body();
$appointmentId = (int) ($input["appointment_id"] ?? 0);
if ($appointmentId <= 0) {
    api_fail("Select a valid appointment", 422);
}

$load = $conn->prepare("SELECT status, office_code, visitor_full_name, visit_id FROM appointments WHERE id = ? AND visitor_user_id = ? LIMIT 1");
$visitorId = (int) $user["id"];
$load->bind_param("ii", $appointmentId, $visitorId);
$load->execute();
$stop = $load->get_result()->fetch_assoc();
$load->close();
if (!$stop) {
    api_fail("Appointment not found", 404);
}
if ($stop["status"] !== "checked_in") {
    api_fail("This meeting is not in progress", 409);
}

$officeCode = (string) $stop["office_code"];

// A second tap, or a retry after a lost reply, does not remind the office twice.
$recent = $conn->prepare(
    "SELECT COUNT(*) FROM app_notifications
     WHERE appointment_id = ? AND notification_type = 'visitor_meeting_over'
       AND created_at > NOW() - INTERVAL " . MEETING_OVER_REPEAT_SECONDS . " SECOND"
);
$recent->bind_param("i", $appointmentId);
$recent->execute();
$alreadyTold = (int) $recent->get_result()->fetch_row()[0] > 0;
$recent->close();
if ($alreadyTold) {
    api_success(["appointment_id" => $appointmentId, "office_told" => true, "already_told" => true]);
}

$staff = $conn->prepare("SELECT COUNT(*) FROM app_users WHERE role = 'offices' AND office_code = ? AND is_active = 1");
$staff->bind_param("s", $officeCode);
$staff->execute();
$hasStaff = (int) $staff->get_result()->fetch_row()[0] > 0;
$staff->close();

// Where the visitor goes next, for the office's reminder.
$nextLabel = "";
if ($stop["visit_id"] !== null) {
    $passed = false;
    foreach (visit_stops($conn, (int) $stop["visit_id"]) as $other) {
        if ((int) $other["id"] === $appointmentId) {
            $passed = true;
            continue;
        }
        if ($passed && in_array($other["status"], ["checked_in", "approved"], true)) {
            $nextLabel = appointment_office_label((string) $other["office_code"]);
            break;
        }
    }
}
$visitorName = trim((string) $stop["visitor_full_name"]) ?: "A visitor";

$conn->begin_transaction();
try {
    if ($stop["visit_id"] !== null && one_visit_ready($conn)) {
        $visitId = (int) $stop["visit_id"];
        office_times_lock($conn, array_column(visit_stops($conn, $visitId), "office_code"));
        visit_move_on($conn, $visitId, new DateTimeImmutable("now"), leaving: true);
    }
    if ($hasStaff) {
        visit_notify_office(
            $conn,
            $appointmentId,
            $officeCode,
            "visitor_meeting_over",
            "{$visitorName} says the meeting is over",
            "Please press Meeting done for them. "
                . ($nextLabel !== "" ? "They are going on to {$nextLabel}." : "They are going on to their next office.")
        );
    }
    presence_audit($conn, $visitorId, $appointmentId, "visit.meeting_over_reported", [
        "office_code" => $officeCode,
        "office_told" => $hasStaff,
    ]);
    $conn->commit();
} catch (Throwable $error) {
    $conn->rollback();
    api_fail("Could not reach the office. Please try again.", 500, [], $error);
}

api_success(["appointment_id" => $appointmentId, "office_told" => $hasStaff, "already_told" => false]);
