<?php
// The free times an office can offer with "Other time" (OFFICE_MOBILE.md): the next few days
// with bookable slots, starting an hour from now (office_propose_reschedule.php refuses
// anything sooner), without the times that clash with the visitor's other visits, or when the
// person the visit is for isn't in or has someone.
header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store, max-age=0");
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/db.php";
require_once __DIR__ . "/office_availability_service.php";
require_once __DIR__ . "/visit_service.php";
require_once __DIR__ . "/office_people_service.php";

require_permission_json("office.appointments");

const FREE_TIMES_DAYS = 3;
const FREE_TIMES_LOOK_AHEAD_DAYS = 21;

$officeCode = strtoupper(trim((string) ($_SESSION["office_code"] ?? "")));
$appointmentId = (int) ($_GET["appointment_id"] ?? 0);
if ($officeCode === "" || $appointmentId <= 0) {
    http_response_code(422);
    echo json_encode(["success" => false, "message" => "Choose an appointment first."]);
    exit;
}

$lookup = $conn->prepare(
    "SELECT id, visitor_user_id, visit_type, visit_id, scheduled_start_at" . office_people_columns($conn) . "
     FROM appointments WHERE id = ? AND office_code = ? LIMIT 1"
);
$lookup->bind_param("is", $appointmentId, $officeCode);
$lookup->execute();
$appointment = $lookup->get_result()->fetch_assoc();
$lookup->close();
if (!$appointment) {
    $conn->close();
    http_response_code(404);
    echo json_encode(["success" => false, "message" => "Appointment not found for this office."]);
    exit;
}

try {
    $settings = office_availability_get_settings($conn, $officeCode);
    $visitorUserId = (int) ($appointment["visitor_user_id"] ?? 0);
    $earliest = new DateTimeImmutable("+1 hour");
    $today = new DateTimeImmutable("today");
    $days = [];
    $person = office_person_load($conn, (int) ($appointment["person_id"] ?? 0));
    $book = office_times_load($conn, $officeCode, $today, $today->modify("+" . FREE_TIMES_LOOK_AHEAD_DAYS . " days"), $appointmentId);
    for ($offset = 0; $offset < FREE_TIMES_LOOK_AHEAD_DAYS && count($days) < FREE_TIMES_DAYS; $offset++) {
        $date = $today->modify("+{$offset} day");
        $times = [];
        foreach (office_times_day($book, $date->format("Y-m-d"), $person) as $slot) {
            if (!$slot["free"] || $slot["start"] < $earliest->format("Y-m-d H:i:s")) {
                continue;
            }
            $clash = $visitorUserId > 0 ? visit_find_schedule_clash(
                $conn,
                $visitorUserId,
                new DateTime($slot["start"]),
                new DateTime($slot["end"]),
                $appointmentId
            ) : null;
            if (!$clash) {
                $times[] = ["start" => $slot["start"], "end" => $slot["end"]];
            }
        }
        if ($times) {
            $days[] = ["date" => $date->format("Y-m-d"), "times" => $times];
        }
    }
    $conn->close();
    echo json_encode([
        "success" => true,
        "accepting_visitors" => (bool) (int) $settings["accepting_visitors"],
        "slot_duration_minutes" => max(15, (int) $settings["slot_duration_minutes"]),
        "days" => $days,
        "person" => $person["name"] ?? null,
    ]);
} catch (Throwable $error) {
    $conn->close();
    error_log("office_free_times: " . $error->getMessage());
    echo json_encode(["success" => false, "message" => "Could not list the free times. Pick a date and time instead."]);
}
