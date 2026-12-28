<?php
header("Content-Type: application/json; charset=utf-8");
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/db.php";
require_once __DIR__ . "/monitoring_service.php";
require_once __DIR__ . "/one_visit_service.php";

// Security confirmed a Let through or Let in offered by a later scan of a visitor pass
// (scan_appointment.php, GATE_TYPES.md): the visitor is going on to a stop at the other site.
// Only a note at the gate is written; the visit, its stops and the visitor's map go on.
// POST {"token": the pass code, "gate": the gate's name, "kind": "let_through" | "let_in"}

if ($_SERVER["REQUEST_METHOD"] !== "POST") {
    http_response_code(405);
    echo json_encode(["success" => false, "message" => "Method not allowed"]);
    exit;
}

require_permission_json("visits.scan");
$input = json_decode(file_get_contents("php://input"), true);
$token = is_array($input) ? strtolower((string) preg_replace("/[^a-f0-9]/i", "", (string) ($input["token"] ?? ""))) : "";
$kind = is_array($input) ? (string) ($input["kind"] ?? "") : "";
if (strlen($token) !== 64 || !in_array($kind, ["let_through", "let_in"], true)) {
    echo json_encode(["success" => false, "message" => "Scan the visitor pass again."]);
    exit;
}
if (!campus_gate_types_ready($conn)) {
    $conn->close();
    echo json_encode(["success" => false, "message" => CAMPUS_GATE_TYPES_MIGRATION_MESSAGE]);
    exit;
}
$gate = gate_pass_gate($conn, $input["gate"] ?? null);
if ($gate === null) {
    $conn->close();
    echo json_encode(["success" => false, "message" => "Choose the gate you're at, then scan the pass again."]);
    exit;
}

$stmt = $conn->prepare("SELECT id FROM appointments WHERE public_token = ? LIMIT 1");
$stmt->bind_param("s", $token);
$stmt->execute();
$appointmentId = (int) ($stmt->get_result()->fetch_assoc()["id"] ?? 0);
$stmt->close();
if ($appointmentId === 0 && visit_schema_ready($conn)) {
    $visit = visit_load_by_token($conn, $token);
    if ($visit) {
        $stops = visit_stops($conn, (int) $visit["id"]);
        $appointmentId = !empty($visit["tracking_appointment_id"])
            ? (int) $visit["tracking_appointment_id"]
            : (int) ($stops[0]["id"] ?? 0);
    }
}
$visitor = $appointmentId > 0 ? monitor_visitor($conn, $appointmentId) : null;
if (!$visitor || $visitor["status"] !== "checked_in") {
    $conn->close();
    echo json_encode(["success" => false, "message" => "This visitor is not on campus any more. Scan the pass again."]);
    exit;
}

$visitId = $visitor["visit_id"] ? (int) $visitor["visit_id"] : null;
$decision = visit_pass_gate($conn, (int) $visitor["id"], $visitId, $kind, $gate, (int) $_SESSION["user_id"]);
if ($decision === null) {
    $conn->close();
    echo json_encode(["success" => false, "message" => "Their visit changed since the scan. Scan the pass again."]);
    exit;
}
$conn->close();

echo json_encode([
    "success" => true,
    "action" => $kind === "let_in" ? "let_in" : "let_through",
    "message" => ($kind === "let_in" ? "Let in at the " : "Let through at the ") . $gate["name"] . ". Their visit and map go on.",
    "appointment_id" => (int) $visitor["id"],
    "visitor_full_name" => $visitor["visitor_full_name"],
    "gate" => $gate["name"],
    "at" => date("Y-m-d H:i:s"),
    "next_stop" => $decision["next_stop"],
]);
