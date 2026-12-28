<?php
header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store, max-age=0");
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/db.php";
require_once __DIR__ . "/appointment_offices.php";
require_once __DIR__ . "/appointment_maintenance.php";
require_once __DIR__ . "/arrival_service.php";
require_once __DIR__ . "/gate_service.php";
require_once __DIR__ . "/visit_people_service.php";
require_once __DIR__ . "/office_people_service.php";
require_once __DIR__ . "/one_visit_service.php";

require_permission_json("appointments.list");
refresh_appointment_time_states($conn);

$visitColumns = visit_list_columns($conn, "a");
// For the Office "Today" page (OFFICE_MOBILE.md): who has reached the office, how a visit
// ended, and visitors registered at the gate.
if (arrival_schema_ready($conn)) {
    $visitColumns .= ", a.arrived_at, a.arrival_method, a.arrival_accuracy_meters";
}
if (gate_schema_ready($conn)) {
    $visitColumns .= ", a.registration_source";
}
// Who each visit is for, and the time a walk-in has (PEOPLE_AND_WALKINS.md).
$visitColumns .= office_people_columns($conn, "a");
if (office_walk_in_times_ready($conn)) {
    $visitColumns .= ", a.time_start_at, a.time_end_at, a.time_kept_until, a.time_lost_at, a.time_after_scan";
}
// More offices in one visit (ONE_VISIT.md): who added this one, and how it ended.
if (one_visit_ready($conn)) {
    $visitColumns .= ", a.added_by, a.added_by_office, a.done_how";
}
$checkoutColumn = $conn->query("SHOW COLUMNS FROM appointments LIKE 'checkout_method'");
if ($checkoutColumn && $checkoutColumn->num_rows > 0) {
    $visitColumns .= ", a.checkout_method";
}
$sql =
    "SELECT a.id, a.registration_code, a.public_token, a.office_code,
            a.visitor_full_name, a.visitor_email, a.contact_number, a.device_name,
            a.visit_type, a.purpose, a.destination, a.subject, a.additional_details,
            a.appointment_at, a.scheduled_start_at, a.scheduled_end_at, a.status,
            a.approved_at, a.rejected_at, a.rejection_reason,
            a.checked_in_at, a.completed_at, a.cancelled_at, a.status_updated_at, a.created_at,
            u.username AS visitor_username,
            CASE
                WHEN a.status = 'approved' THEN COALESCE(NULLIF(approved_user.display_name, ''), approved_user.username, '')
                WHEN a.status = 'rejected' THEN COALESCE(NULLIF(rejected_user.display_name, ''), rejected_user.username, '')
                WHEN a.status = 'completed' THEN COALESCE(NULLIF(completed_user.display_name, ''), completed_user.username, 'System')
                WHEN a.status = 'cancelled' THEN COALESCE(NULLIF(cancelled_user.display_name, ''), cancelled_user.username, '')
                ELSE ''
            END AS processed_by,
            CASE
                WHEN a.status = 'approved' THEN a.approved_at
                WHEN a.status = 'rejected' THEN a.rejected_at
                WHEN a.status = 'completed' THEN a.completed_at
                WHEN a.status = 'cancelled' THEN a.cancelled_at
                ELSE a.status_updated_at
            END AS processed_at{$visitColumns}
     FROM appointments a
     LEFT JOIN app_users u ON u.id = a.visitor_user_id
     LEFT JOIN app_users approved_user ON approved_user.id = a.approved_by_user_id
     LEFT JOIN app_users rejected_user ON rejected_user.id = a.rejected_by_user_id
     LEFT JOIN app_users completed_user ON completed_user.id = a.completed_by_user_id
     LEFT JOIN app_users cancelled_user ON cancelled_user.id = a.cancelled_by_user_id";

$isOfficeUser = $_SESSION["role"] === "offices";
$officeCode = isset($_SESSION["office_code"]) ? (string) $_SESSION["office_code"] : "";
if ($isOfficeUser) {
    $sql .= " WHERE a.office_code = ?";
}
$sql .= " ORDER BY a.scheduled_start_at DESC, a.id DESC";

$stmt = $conn->prepare($sql);
if (!$stmt) {
    $conn->close();
    echo json_encode(["success" => false, "message" => "Database update required. Run phase1_workflow_migration.sql."]);
    exit;
}
if ($isOfficeUser) {
    if ($officeCode === "") {
        $stmt->close();
        $conn->close();
        echo json_encode(["success" => false, "message" => "This office account has no assigned office"]);
        exit;
    }
    $stmt->bind_param("s", $officeCode);
}
$stmt->execute();
$result = $stmt->get_result();
$rows = [];
$map = appointment_office_map();
while ($row = $result->fetch_assoc()) {
    // A walk-in that gets its time at the gate (PEOPLE_AND_WALKINS.md): the office hears of it then.
    if ($isOfficeUser && $row["status"] === "approved" && !empty($row["time_after_scan"])) {
        continue;
    }
    $code = (string) $row["office_code"];
    $row["id"] = (int) $row["id"];
    $row["office_label"] = $map[$code] ?? $code;
    $row["visit_id"] = $row["visit_id"] !== null ? (int) $row["visit_id"] : null;
    $row["stop_number"] = $row["stop_number"] !== null ? (int) $row["stop_number"] : null;
    $row["visit_stop_count"] = $row["visit_stop_count"] !== null ? (int) $row["visit_stop_count"] : null;
    $row["person"] = office_person_for_row($row);
    $row["done_note"] = visit_done_note($row["done_how"] ?? null);
    $row["added_by_office"] = !empty($row["added_by_office"]) ? walk_in_the_office((string) $row["added_by_office"]) : null;
    unset($row["person_id"], $row["person_name"], $row["person_before"]);
    $rows[] = $row;
}
$stmt->close();

// "Waiting for visitor": the times this office offered, when, and until when the visitor can choose.
if ($isOfficeUser) {
    $waiting = [];
    foreach ($rows as $index => $row) {
        if ($row["status"] === "reschedule_proposed") {
            $waiting[(int) $row["id"]] = $index;
        }
    }
    if ($waiting) {
        $ids = implode(",", array_keys($waiting));
        $offers = $conn->query(
            "SELECT p.id AS proposal_id, p.appointment_id, p.created_at, p.response_deadline, s.scheduled_start_at
             FROM appointment_reschedule_proposals p
             JOIN appointment_reschedule_slots s ON s.proposal_id = p.id
             WHERE p.appointment_id IN ({$ids}) AND p.status = 'pending'
             ORDER BY p.id DESC, s.scheduled_start_at ASC"
        );
        $latest = [];
        while ($offers && ($offer = $offers->fetch_assoc())) {
            $appointmentId = (int) $offer["appointment_id"];
            $latest[$appointmentId] = $latest[$appointmentId] ?? (int) $offer["proposal_id"];
            if ($latest[$appointmentId] !== (int) $offer["proposal_id"]) {
                continue;
            }
            $index = $waiting[$appointmentId];
            $rows[$index]["offer"] = $rows[$index]["offer"] ?? [
                "sent_at" => $offer["created_at"],
                "response_deadline" => $offer["response_deadline"],
                "times" => [],
            ];
            $rows[$index]["offer"]["times"][] = $offer["scheduled_start_at"];
        }
    }
}
// Where today's visitors are in their visit: at the office, on the way, or coming back later.
if ($isOfficeUser) {
    $flows = visit_office_flows($conn, $rows, new DateTimeImmutable("now"));
    foreach ($rows as $index => $row) {
        $rows[$index]["flow"] = $flows[$row["id"]] ?? null;
    }
}
// The people coming with each visitor (GROUP_VISITS.md).
$peopleByAppointment = visit_people_for_rows($conn, $rows);
foreach ($rows as $index => $row) {
    $rows[$index]["people"] = visit_people_payloads($peopleByAppointment[$row["id"]] ?? []);
}
// The office's own people: the filter on Requests and "Who is in" on Today.
$officePeople = [];
if ($isOfficeUser) {
    $now = new DateTimeImmutable("now");
    $officePeople = array_map(
        fn (array $person): array => office_person_staff_payload($person, $now),
        office_people_list($conn, $officeCode)
    );
}
$conn->close();

echo json_encode(["success" => true, "data" => $rows, "office_people" => $officePeople]);
