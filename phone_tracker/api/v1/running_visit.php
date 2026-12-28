<?php
declare(strict_types=1);
require_once __DIR__ . "/_bootstrap.php";
require_once __DIR__ . "/_booking.php";

// The visit the visitor has on campus now, and adding or removing an office (ONE_VISIT.md).
// GET                                  the visit, or null
// GET ?offices=1                       the offices that can be added, with what each offers now
// GET ?office_code=&person_id=         when they can go to that office
// POST {action: "add", office_code, how: "go"|"wait"|"later", start, person_id, purpose, subject, additional_details}
// POST {action: "remove", appointment_id}

api_require_method("GET", "POST");
$user = api_require_visitor();
$visitorUserId = (int) $user["id"];
if (!one_visit_ready($conn)) {
    api_fail("Adding an office requires one_visit_migration.sql", 503);
}
refresh_appointment_time_states($conn);
$now = new DateTimeImmutable("now");

/** The visit the visitor is inside with, or an answer that says why nothing can be added. */
$inside = function () use ($conn, $visitorUserId): array {
    $entry = visit_running_for($conn, $visitorUserId);
    if (!$entry) {
        api_fail("You're not on campus now. Book a visit instead.", 409);
    }
    if ($entry["paused_at"] !== null) {
        api_fail("You're out for now. Show your pass at the gate first.", 409);
    }
    return $entry;
};

try {
    if ($_SERVER["REQUEST_METHOD"] === "GET") {
        $officeCode = strtoupper(trim((string) ($_GET["office_code"] ?? "")));
        if ($officeCode !== "") {
            if (!isset(appointment_office_bookable_map()[$officeCode])) {
                api_fail("Select a valid office", 422);
            }
            $person = mobile_booking_person($conn, $_GET["person_id"] ?? null, $officeCode);
            $people = array_map(fn (array $listed): array => office_person_visitor_payload($listed, $now), office_people_list($conn, $officeCode, true));
            api_success(visit_choices($conn, $inside(), $officeCode, $person, $now, true) + ["people" => $people]);
        }
        if (!empty($_GET["offices"])) {
            api_success(["offices" => visit_office_options($conn, $inside(), $now)]);
        }
        api_success(["visit" => mobile_running_visit($conn, $visitorUserId, $now)]);
    }

    $input = api_body();
    $action = api_text($input, "action", 16);
    api_rate_limit($conn, "running_visit", (string) $visitorUserId, 40, 3600);
    $entry = $inside();
    if ($action === "remove") {
        $appointmentId = (int) ($input["appointment_id"] ?? 0);
        if (!in_array($appointmentId, array_map(fn (array $stop): int => (int) $stop["id"], $entry["stops"]), true)) {
            api_fail("This office is not in your visit any more.", 404);
        }
        visit_remove_office($conn, $appointmentId, $visitorUserId, $now);
        api_success(["visit" => mobile_running_visit($conn, $visitorUserId, $now)], 200, "Office removed");
    }
    if ($action !== "add") {
        api_fail("Choose what to do", 422);
    }
    $officeCode = strtoupper(api_text($input, "office_code", 16));
    $purpose = api_text($input, "purpose", 100);
    if ($purpose === "") {
        api_fail("Choose the closest reason first.", 422, ["purpose" => "Choose the closest reason first."]);
    }
    $added = visit_add_office($conn, $entry["id"], [
        "office_code" => $officeCode,
        "how" => api_text($input, "how", 8),
        "start" => api_text($input, "start", 32),
        "person" => mobile_booking_person($conn, $input["person_id"] ?? null, $officeCode),
        "purpose" => $purpose,
        "subject" => api_text($input, "subject", 150),
        "additional_details" => api_text($input, "additional_details", 3000),
    ], ["by" => "visitor", "user_id" => $visitorUserId], $now);
    api_success([
        "added_id" => $added["appointment_id"],
        "visit" => mobile_running_visit($conn, $visitorUserId, $now),
    ], 201, $added["state"] === "ask" ? "Request sent" : "Added to your visit");
} catch (InvalidArgumentException $error) {
    api_fail($error->getMessage(), 422);
} catch (DomainException $error) {
    api_fail($error->getMessage(), 409);
} catch (Throwable $error) {
    api_fail("Could not change your visit. Try again.", 500, [], $error);
}
