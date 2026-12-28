<?php
header("Content-Type: application/json; charset=utf-8");
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/db.php";
require_once __DIR__ . "/appointment_offices.php";
require_once __DIR__ . "/visit_service.php";
require_once __DIR__ . "/monitoring_service.php";
require_once __DIR__ . "/gate_service.php";
require_once __DIR__ . "/visit_people_service.php";
require_once __DIR__ . "/gate_pass_service.php";
require_once __DIR__ . "/walk_in_service.php";

// A first scan of a pass shows whose it is and everyone on it; the guard checks each adult's ID,
// then checks them in (GROUP_VISITS.md). "step" says which part this request is:
//   "check" (the default): look the pass up and return the people on it. Nothing changes.
//   "confirm": check in, with the guard's answers ("holder" and "people", visit_people_clean_check()).
//   "refuse": the pass holder's name didn't match their ID. Nobody is checked in, the pass stays
//             valid, and the activity log says so.
// A later scan of a pass that is checked in offers a one-tap check-out (scan_checkout.php),
// except within GATE_RESCAN_GRACE_SECONDS of check-in, when it is treated as an accidental repeat.
//
// {"appointment_id": n} instead of {"token": …} checks a booked visitor in without their QR
// code (GATE_REGISTRATION.md): the guard found the booking on the Security dashboard by name
// or reference and checked the visitor's ID. Every other rule is the same as a scan.
//
// "gate": the gate the guard stands at, picked on the Scan page (GATE_TYPES.md). The check-in is
// noted at that gate; a later scan of a visitor going on to a stop at the other site offers Let
// through or Let in (scan_gate_pass.php) instead of a check-out.

if ($_SERVER["REQUEST_METHOD"] !== "POST") {
    http_response_code(405);
    echo json_encode(["success" => false, "message" => "Method not allowed"]);
    exit;
}

require_permission_json("visits.scan");
$input = json_decode(file_get_contents("php://input"), true);
if (!is_array($input)) {
    echo json_encode(["success" => false, "message" => "Invalid request body"]);
    exit;
}

/** Other bookings of the visitor for today join this check-in, so they need no scan of their own (ONE_VISIT.md). */
function scan_join_today(mysqli $conn, int $appointmentId, int $guardUserId): array
{
    $conn->begin_transaction();
    try {
        $joined = visit_join_today($conn, $appointmentId, $guardUserId, new DateTimeImmutable("now"));
        $conn->commit();
        return $joined;
    } catch (Throwable $error) {
        $conn->rollback();
        error_log("Joining today's bookings of appointment {$appointmentId}: " . $error->getMessage());
        return [];
    }
}

$token = isset($input["token"]) ? preg_replace("/[^a-f0-9]/i", "", (string) $input["token"]) : "";
$withoutQr = false;
if ($token === "" && isset($input["appointment_id"])) {
    $token = (string) (gate_token_for_appointment($conn, (int) $input["appointment_id"]) ?? "");
    $withoutQr = true;
}
if (strlen($token) !== 64) {
    echo json_encode(["success" => false, "message" => "Invalid QR code"]);
    exit;
}
$step = (string) ($input["step"] ?? "check");
if (!in_array($step, ["check", "confirm", "refuse"], true)) {
    $step = "check";
}

$securityUserId = (int) $_SESSION["user_id"];
$gate = gate_pass_gate($conn, $input["gate"] ?? null);
$visitColumns = visit_appointment_columns($conn);
$stmt = $conn->prepare(
    "SELECT id, registration_code, status, visitor_full_name, device_name, office_code, visit_type,
            scheduled_start_at, scheduled_end_at, checked_in_at, completed_at{$visitColumns}
     FROM appointments WHERE public_token = ? LIMIT 1"
);
if (!$stmt) {
    echo json_encode(["success" => false, "message" => "Database update required. Run phase1_workflow_migration.sql."]);
    exit;
}
$stmt->bind_param("s", $token);
$stmt->execute();
$appt = $stmt->get_result()->fetch_assoc();
$stmt->close();

// A multi-stop visit pass checks in every approved stop at once. A stop's own token
// is never shown to the visitor, but it is handled as the visit if presented.
$visitId = 0;
if ($appt && !empty($appt["visit_id"])) {
    $visitId = (int) $appt["visit_id"];
} elseif (!$appt && visit_schema_ready($conn)) {
    $visit = visit_load_by_token($conn, $token);
    $visitId = $visit ? (int) $visit["id"] : 0;
}
if ($visitId > 0) {
    $visit = visit_load($conn, $visitId);
    if ($visit && in_array($visit["status"], ["checked_in", "completed"], true)) {
        $details = visit_scan_details($visit, visit_stops($conn, $visitId));
        $trackingId = (int) $details["appointment_id"];
        $response = $visit["status"] === "checked_in"
            ? gate_scan_on_campus($conn, $trackingId, $details, $gate)
            : gate_scan_completed($conn, $trackingId, $details);
    } elseif ($step === "refuse" && $visit) {
        $details = visit_scan_details($visit, visit_stops($conn, $visitId));
        $response = visit_people_refuse_pass($conn, $securityUserId, (int) $details["appointment_id"], $visitId, $withoutQr, $details);
    } else {
        $answer = null;
        if ($step === "confirm") {
            try {
                $answer = visit_people_clean_check($input, visit_people_list($conn, ["appointment_id" => null, "visit_id" => $visitId]));
            } catch (InvalidArgumentException $error) {
                $conn->close();
                echo json_encode(["success" => false, "message" => $error->getMessage()]);
                exit;
            }
        }
        $response = visit_handle_scan($conn, $visitId, $securityUserId, $step, $answer, $gate);
        if ($withoutQr && !empty($response["success"]) && ($response["action"] ?? "") === "checked_in" && gate_schema_ready($conn)) {
            $mark = $conn->prepare("UPDATE appointments SET checked_in_without_qr = 1 WHERE visit_id = ? AND status = 'checked_in'");
            $mark->bind_param("i", $visitId);
            $mark->execute();
            $mark->close();
        }
        if (($response["action"] ?? "") === "checked_in") {
            $response["people"] = visit_people_payloads(visit_people_list($conn, ["appointment_id" => null, "visit_id" => $visitId]));
            gate_pass_record($conn, (int) $response["appointment_id"], $visitId, "check_in", $gate, $securityUserId);
            $response["joined"] = scan_join_today($conn, (int) $response["appointment_id"], $securityUserId);
        }
        if (($response["action"] ?? "") === "check_ids") {
            // Their first office is at the other site: the guard points them there.
            $approved = array_values(array_filter(visit_stops($conn, $visitId), fn (array $stop): bool => $stop["status"] === "approved"));
            $response["site_note"] = gate_pass_site_note($conn, $gate, array_column($approved, "office_code"));
            $response["walk_in_time"] = walk_in_scan_preview($conn, (int) $approved[0]["id"], new DateTimeImmutable("now"),
                presence_far_from($conn, $gate, (string) $approved[0]["office_code"]));
        }
    }
    $conn->close();
    echo json_encode($response);
    exit;
}

if (!$appt) {
    $conn->close();
    echo json_encode(["success" => false, "message" => "No appointment found for this QR code"]);
    exit;
}

$appointmentId = (int) $appt["id"];
$officeMap = appointment_office_map();
$officeLabel = $officeMap[$appt["office_code"]] ?? $appt["office_code"];
$details = [
    "appointment_id" => $appointmentId,
    "registration_code" => $appt["registration_code"],
    "device_name" => $appt["device_name"],
    "visitor_full_name" => $appt["visitor_full_name"],
    "visit_type" => $appt["visit_type"],
    "office_label" => $officeLabel,
    "scheduled_start_at" => $appt["scheduled_start_at"],
    "scheduled_end_at" => $appt["scheduled_end_at"],
    "status" => $appt["status"],
    "checked_in_at" => $appt["checked_in_at"],
    "completed_at" => $appt["completed_at"],
    "can_override" => false,
];

if ($appt["status"] === "checked_in") {
    $response = gate_scan_on_campus($conn, $appointmentId, $details, $gate);
    $conn->close();
    echo json_encode($response);
    exit;
}
if ($appt["status"] === "completed") {
    $response = gate_scan_completed($conn, $appointmentId, $details);
    $conn->close();
    echo json_encode($response);
    exit;
}

$blockedMessages = [
    "pending_approval" => "This appointment is still waiting for office approval.",
    "reschedule_proposed" => "The visitor must respond to the proposed new schedule first.",
    "rejected" => "This appointment was declined by the office.",
    "cancelled" => "This appointment was cancelled.",
    "unanswered" => "The office did not respond to this appointment request.",
];
if (isset($blockedMessages[$appt["status"]])) {
    $conn->close();
    echo json_encode(array_merge($details, ["success" => false, "message" => $blockedMessages[$appt["status"]]]));
    exit;
}
if ($appt["status"] === "window_closed") {
    $conn->close();
    echo json_encode(array_merge($details, [
        "success" => false,
        "message" => "Appointment Done. The scheduled check-in window has ended.",
        "can_override" => true,
        "window_state" => "closed",
    ]));
    exit;
}
if ($appt["status"] !== "approved") {
    $conn->close();
    echo json_encode(array_merge($details, ["success" => false, "message" => "This QR pass is not valid for check-in."]));
    exit;
}

$now = new DateTime("now");
$scheduledStart = new DateTime($appt["scheduled_start_at"]);
$scheduledEnd = new DateTime($appt["scheduled_end_at"]);
$validFrom = clone $scheduledStart;
$validFrom->modify("-30 minutes");
$hasOverride = false;
$overrideId = 0;
$overrideValidUntil = null;

$override = $conn->prepare(
    "SELECT id, override_valid_until FROM appointment_qr_overrides
     WHERE appointment_id = ? AND used_at IS NULL AND override_valid_until >= NOW()
     ORDER BY id DESC LIMIT 1"
);
if ($override) {
    $override->bind_param("i", $appointmentId);
    $override->execute();
    $overrideRow = $override->get_result()->fetch_assoc();
    $override->close();
    if ($overrideRow) {
        $hasOverride = true;
        $overrideId = (int) $overrideRow["id"];
        $overrideValidUntil = (string) $overrideRow["override_valid_until"];
    }
}

if (!$hasOverride && $now < $validFrom) {
    $conn->close();
    echo json_encode(array_merge($details, [
        "success" => false,
        "message" => "Too early. This QR pass becomes valid at " . $validFrom->format("M j, Y g:i A") . ".",
        "can_override" => true,
        "window_state" => "too_early",
        "qr_valid_from" => $validFrom->format("Y-m-d H:i:s"),
        "qr_valid_until" => $scheduledEnd->format("Y-m-d H:i:s"),
    ]));
    exit;
}

if (!$hasOverride && $now > $scheduledEnd) {
    $conn->begin_transaction();
    try {
        $close = $conn->prepare(
            "UPDATE appointments SET status = 'window_closed', status_updated_at = NOW(), window_closed_at = NOW()
             WHERE id = ? AND status = 'approved'"
        );
        $close->bind_param("i", $appointmentId);
        $close->execute();
        $changed = $close->affected_rows;
        $close->close();
        if ($changed > 0) {
            $history = $conn->prepare(
                "INSERT INTO appointment_status_history
                 (appointment_id, from_status, to_status, changed_by_user_id, note)
                 VALUES (?, 'approved', 'window_closed', NULL, 'Appointment window ended before check-in')"
            );
            $history->bind_param("i", $appointmentId);
            $history->execute();
            $history->close();
        }
        $conn->commit();
    } catch (Throwable $e) {
        $conn->rollback();
    }
    $conn->close();
    echo json_encode(array_merge($details, [
        "success" => false,
        "message" => "Appointment Done. The scheduled check-in window has ended.",
        "can_override" => true,
        "window_state" => "closed",
        "status" => "window_closed",
        "qr_valid_from" => $validFrom->format("Y-m-d H:i:s"),
        "qr_valid_until" => $scheduledEnd->format("Y-m-d H:i:s"),
    ]));
    exit;
}

// The pass can be checked in now. First the guard checks the IDs (GROUP_VISITS.md).
$pass = ["appointment_id" => $appointmentId, "visit_id" => null];
if ($step === "check") {
    $response = visit_people_check_response($conn, $details, $pass);
    $response["site_note"] = gate_pass_site_note($conn, $gate, [(string) $appt["office_code"]]);
    $response["walk_in_time"] = walk_in_scan_preview($conn, $appointmentId, new DateTimeImmutable("now"),
        presence_far_from($conn, $gate, (string) $appt["office_code"]));
    $conn->close();
    echo json_encode($response);
    exit;
}
if ($step === "refuse") {
    $response = visit_people_refuse_pass($conn, $securityUserId, $appointmentId, null, $withoutQr, $details);
    $conn->close();
    echo json_encode($response);
    exit;
}
try {
    $answer = visit_people_clean_check($input, visit_people_list($conn, $pass));
} catch (InvalidArgumentException $error) {
    $conn->close();
    echo json_encode(["success" => false, "message" => $error->getMessage()]);
    exit;
}

$far = presence_far_from($conn, $gate, (string) $appt["office_code"]);
$conn->begin_transaction();
try {
    office_times_lock($conn, [(string) $appt["office_code"]]);
    $updateSql =
        "UPDATE appointments
         SET status = 'checked_in', status_updated_at = NOW(), checked_in_at = NOW(), checked_in_by_user_id = ?";
    if ($hasOverride && $overrideValidUntil) {
        $updateSql .= ", scheduled_end_at = GREATEST(scheduled_end_at, ?)";
    } elseif ($appt["visit_type"] === "walk_in") {
        $updateSql .= ", scheduled_end_at = GREATEST(scheduled_end_at, DATE_ADD(NOW(), INTERVAL 4 HOUR))";
    }
    if ($withoutQr && gate_schema_ready($conn)) {
        $updateSql .= ", checked_in_without_qr = 1";
    }
    $updateSql .= " WHERE id = ? AND status = 'approved'";
    $update = $conn->prepare($updateSql);
    if (!$update) {
        throw new RuntimeException("Could not prepare check-in");
    }
    if ($hasOverride && $overrideValidUntil) {
        $update->bind_param("isi", $securityUserId, $overrideValidUntil, $appointmentId);
    } else {
        $update->bind_param("ii", $securityUserId, $appointmentId);
    }
    $update->execute();
    if ($update->affected_rows < 1) {
        throw new RuntimeException("Appointment status changed before check-in");
    }
    $update->close();

    if ($withoutQr) {
        $historyNote = $hasOverride
            ? "Checked in without the QR code after an ID check, with an authorized time override"
            : "Checked in without the QR code after an ID check";
    } else {
        $historyNote = $hasOverride ? "Checked in using an authorized QR time override" : "Checked in by security scan";
    }
    $history = $conn->prepare(
        "INSERT INTO appointment_status_history
         (appointment_id, from_status, to_status, changed_by_user_id, note)
         VALUES (?, 'approved', 'checked_in', ?, ?)"
    );
    $history->bind_param("iis", $appointmentId, $securityUserId, $historyNote);
    $history->execute();
    $history->close();

    if ($overrideId > 0) {
        $used = $conn->prepare("UPDATE appointment_qr_overrides SET used_at = NOW() WHERE id = ?");
        $used->bind_param("i", $overrideId);
        $used->execute();
        $used->close();
    }

    // A walk-in keeps its time for the walk to the office, or gets the next free one now.
    $walkInTime = walk_in_checked_in($conn, [$appointmentId], new DateTimeImmutable("now"), $far);

    // The visitor's ID and each person's result, written with the check-in.
    $recorded = visit_people_record_check($conn, $pass, [$appointmentId], $answer, $securityUserId);

    $audit = $conn->prepare(
        "INSERT INTO audit_logs
         (actor_user_id, appointment_id, action, entity_type, entity_id, details_json, ip_address)
         VALUES (?, ?, 'appointment.checked_in', 'appointment', ?, ?, ?)"
    );
    if ($audit) {
        $entityId = (string) $appointmentId;
        $auditDetails = json_encode([
            "used_time_override" => $hasOverride,
            "override_id" => $overrideId ?: null,
            "effective_visit_end" => $hasOverride ? $overrideValidUntil : $appt["scheduled_end_at"],
            "without_qr" => $withoutQr,
        ] + $recorded);
        $ipAddress = isset($_SERVER["REMOTE_ADDR"]) ? substr((string) $_SERVER["REMOTE_ADDR"], 0, 45) : "";
        $audit->bind_param("iisss", $securityUserId, $appointmentId, $entityId, $auditDetails, $ipAddress);
        $audit->execute();
        $audit->close();
    }
    $conn->commit();
} catch (Throwable $e) {
    $conn->rollback();
    $conn->close();
    echo json_encode(["success" => false, "message" => "Could not check in this visitor."]);
    exit;
}

// Noted at the gate the guard stands at (GATE_TYPES.md).
gate_pass_record($conn, $appointmentId, null, "check_in", $gate, $securityUserId);
$joined = scan_join_today($conn, $appointmentId, $securityUserId);
$pass = visit_people_pass_for_row(["id" => $appointmentId, "visit_id" => visit_for_appointment($conn, $appointmentId)["id"] ?? null]);
$people = visit_people_payloads(visit_people_list($conn, $pass));
$conn->close();
echo json_encode(array_merge($details, [
    "success" => true,
    "action" => "checked_in",
    "message" => "Check-in recorded. Visitor GPS can start.",
    "status" => "checked_in",
    "checked_in_at" => date("Y-m-d H:i:s"),
    "used_time_override" => $hasOverride,
    "walk_in_time" => $walkInTime,
    "joined" => $joined,
    "people" => $people,
]));
