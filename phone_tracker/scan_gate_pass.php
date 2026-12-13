<?php
header("Content-Type: application/json; charset=utf-8");
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/db.php";
require_once __DIR__ . "/monitoring_service.php";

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

// Decided again here, so a card left open while things changed can't note the wrong thing.
$decision = gate_pass_decide($conn, $gate, $visitor);
if ($decision === null || $decision["kind"] !== $kind) {
    $conn->close();
    echo json_encode(["success" => false, "message" => "Their visit changed since the scan. Scan the pass again."]);
    exit;
}

$userId = (int) $_SESSION["user_id"];
$visitId = $visitor["visit_id"] ? (int) $visitor["visit_id"] : null;
gate_pass_record($conn, (int) $visitor["id"], $visitId, $kind, $gate, $userId);
auth_audit($conn, $userId, $kind === "let_in" ? "gate.let_in" : "gate.let_through", $visitId ? "visit" : "appointment",
    (string) ($visitId ?: $visitor["id"]), [
        "gate" => $gate["name"],
        "site" => $gate["site"],
        "next_office_code" => $decision["next_stop"]["office_code"],
    ]);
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
