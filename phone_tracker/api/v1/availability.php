<?php
declare(strict_types=1);
require_once __DIR__ . "/_bootstrap.php";
require_once dirname(__DIR__, 2) . "/appointment_offices.php";
require_once dirname(__DIR__, 2) . "/office_availability_service.php";
require_once __DIR__ . "/_booking.php";

api_require_method("GET");
api_require_visitor();
$officeCode = strtoupper(trim((string) ($_GET["office_code"] ?? "")));
$dateText = trim((string) ($_GET["date"] ?? ""));
$officeMap = appointment_office_bookable_map();
if (!isset($officeMap[$officeCode])) {
    api_fail("Select a valid office", 422);
}
$date = DateTimeImmutable::createFromFormat("!Y-m-d", $dateText);
$errors = DateTimeImmutable::getLastErrors();
if (!$date || ($errors !== false && ((int) $errors["warning_count"] > 0 || (int) $errors["error_count"] > 0))) {
    api_fail("Date must use YYYY-MM-DD", 422);
}
$today = new DateTimeImmutable("today");
if ($date < $today || $date > $today->modify("+180 days")) {
    api_fail("Choose a date within the next 180 days", 422);
}

try {
    $settings = office_availability_get_settings($conn, $officeCode);
} catch (Throwable $error) {
    api_fail("Office availability database migration is required", 503, [], $error);
}
if (!(int) $settings["accepting_visitors"]) {
    api_success([
        "office_code" => $officeCode,
        "date" => $dateText,
        "slots" => [],
        "times" => [],
        "accepting_visitors" => false,
        "message" => (string) ($settings["unavailable_reason"] ?: "This office is not accepting visitors right now."),
    ]);
}
$duration = max(15, (int) $settings["slot_duration_minutes"]);
// With a person, a time is free only when they can take it too.
try {
    $person = mobile_booking_person($conn, $_GET["person_id"] ?? null, $officeCode);
} catch (InvalidArgumentException $error) {
    api_fail($error->getMessage(), 422);
}
$day = (int) $date->format("N");
$hasWeeklyHoursToday = isset(office_windows_by_day(office_load_rule_rows($conn, $officeCode))[$day]);

$times = [];
$slots = [];
$now = new DateTimeImmutable("now");
foreach (mobile_day_times(office_times_load($conn, $officeCode, $date, $date), $dateText, $person, $now) as $time) {
    $times[] = ["scheduled_start_at" => $time["start"], "scheduled_end_at" => $time["end"], "free" => $time["free"]];
    if ($time["free"]) {
        $slots[] = ["scheduled_start_at" => $time["start"], "scheduled_end_at" => $time["end"], "remaining_capacity" => $time["remaining"]];
    }
}

// Why the day has gaps: the office's named breaks and its posted "Office unavailable" changes.
$unavailable = [];
if ($hasWeeklyHoursToday) {
    foreach (office_breaks_by_day(office_load_break_rows($conn, $officeCode))[$day] ?? [] as $break) {
        $unavailable[] = [
            "starts_at" => $dateText . " " . office_minutes_sql($break["start"]),
            "ends_at" => $dateText . " " . office_minutes_sql($break["end"]),
            "label" => $break["label"],
            "kind" => "break",
        ];
    }
}
$dayStart = new DateTimeImmutable($dateText . " 00:00:00");
$dayEnd = $dayStart->modify("+1 day");
foreach (office_load_exceptions_between($conn, $officeCode, $dayStart, $dayEnd) as $closure) {
    if ((int) $closure["is_available"]) {
        continue;
    }
    $unavailable[] = [
        "starts_at" => max((string) $closure["starts_at"], $dayStart->format("Y-m-d H:i:s")),
        "ends_at" => min((string) $closure["ends_at"], $dayEnd->format("Y-m-d H:i:s")),
        "label" => trim((string) $closure["reason"]) ?: "Office unavailable",
        "kind" => "closure",
    ];
}
usort($unavailable, fn(array $a, array $b): int => strcmp($a["starts_at"], $b["starts_at"]));

api_success([
    "office_code" => $officeCode,
    "office_name" => $officeMap[$officeCode],
    "date" => $dateText,
    "timezone" => "Asia/Manila",
    "slot_duration_minutes" => $duration,
    "accepting_visitors" => true,
    "slots" => $slots,
    // The free times and the taken ones, in order.
    "times" => $times,
    "unavailable_periods" => $unavailable,
]);
