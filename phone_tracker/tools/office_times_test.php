<?php
/**
 * Checks the office's list of times (office_times_day, PEOPLE_AND_WALKINS.md) against the rule
 * that has the last word (office_availability_check), over many days, office hours, posted
 * changes and visits, and that a walk-in takes only the time it was given. It uses throwaway
 * offices that it removes again.
 *
 *   php phone_tracker/tools/office_times_test.php
 *
 * Exits with 1 and lists what failed when a check does not hold.
 */
declare(strict_types=1);

// It writes to the database: never from a browser (tools/.htaccess also blocks the folder).
if (PHP_SAPI !== "cli") {
    http_response_code(404);
    exit;
}

require dirname(__DIR__) . "/db.php";
require_once dirname(__DIR__) . "/auth_security.php";
require_once dirname(__DIR__) . "/office_people_service.php";

$checks = 0;
$failures = 0;

function same(mixed $actual, mixed $expected, string $what): void
{
    global $checks, $failures;
    $checks++;
    if ($actual !== $expected) {
        $failures++;
        fwrite(STDERR, "FAIL: {$what}\n      expected " . var_export($expected, true) . "\n      got      " . var_export($actual, true) . "\n");
    }
}

const ZZ_OFFICES = ["ZZTIMEA", "ZZTIMEB", "ZZTIMEC"];

function zz_run(mysqli $conn, string $sql, string $types = "", mixed ...$values): int
{
    $stmt = $conn->prepare($sql);
    if ($types !== "") {
        $stmt->bind_param($types, ...$values);
    }
    $stmt->execute();
    $id = (int) $conn->insert_id;
    $stmt->close();
    return $id;
}

function zz_forget(mysqli $conn): void
{
    $in = "'" . implode("','", ZZ_OFFICES) . "'";
    $conn->query("DELETE p FROM appointment_reschedule_proposals p JOIN appointments a ON a.id = p.appointment_id WHERE a.office_code IN ({$in})");
    $conn->query("DELETE FROM appointments WHERE office_code IN ({$in})");
    foreach (["office_availability_rules", "office_availability_exceptions", "office_availability_settings"] as $table) {
        $conn->query("DELETE FROM {$table} WHERE office_code IN ({$in})");
    }
    $conn->query("DELETE FROM offices WHERE code IN ({$in})");
}

function zz_visit(mysqli $conn, string $office, string $start, string $end, string $status = "approved", array $more = []): int
{
    $row = $more + [
        "public_token" => bin2hex(random_bytes(32)), "office_code" => $office, "visitor_full_name" => "ZZ Times", "device_name" => "test",
        "visit_type" => "appointment", "appointment_at" => $start, "scheduled_start_at" => $start, "scheduled_end_at" => $end, "status" => $status,
    ];
    return zz_run(
        $conn,
        "INSERT INTO appointments (" . implode(", ", array_keys($row)) . ") VALUES (" . implode(", ", array_fill(0, count($row), "?")) . ")",
        str_repeat("s", count($row)),
        ...array_map(fn ($value) => $value === null ? null : (string) $value, array_values($row))
    );
}

/** Every time of a day by office_availability_check(), tried at every 10 and 15 minutes. */
function zz_slow_day(mysqli $conn, string $office, string $date, int $minutes): array
{
    $free = [];
    for ($minute = 300; $minute + $minutes < 1200; $minute += 5) {
        if ($minute % 10 !== 0 && $minute % 15 !== 0) {
            continue;
        }
        $start = (new DateTimeImmutable($date))->modify("+{$minute} minutes");
        $check = office_availability_check($conn, $office, $start, $start->modify("+{$minutes} minutes"));
        if ($check["available"]) {
            $free[$start->format("H:i")] = $check["remaining"];
        }
    }
    return $free;
}

function zz_fast_day(mysqli $conn, string $office, string $date, ?array $person = null): array
{
    $day = new DateTimeImmutable($date);
    $free = [];
    foreach (office_times_day(office_times_load($conn, $office, $day, $day), $date, $person) as $slot) {
        if ($slot["free"]) {
            $free[substr($slot["start"], 11, 5)] = $slot["remaining"];
        }
    }
    return $free;
}

zz_forget($conn);
try {
    foreach (ZZ_OFFICES as $index => $code) {
        zz_run($conn, "INSERT INTO offices (code, name, is_active) VALUES (?, ?, 1)", "ss", $code, "ZZ Times " . $index);
    }
    $monday = new DateTimeImmutable("next monday");
    $day = fn (int $offset): string => $monday->modify("+{$offset} days")->format("Y-m-d");
    $user = (int) $conn->query("SELECT id FROM app_users ORDER BY id LIMIT 1")->fetch_row()[0];

    // Office A: 30 minutes, one visitor, a lunch break, one busier morning, closed on Friday.
    zz_run($conn, "INSERT INTO office_availability_settings (office_code, accepting_visitors, slot_duration_minutes, maximum_visitors_per_slot) VALUES ('ZZTIMEA', 1, 30, 1), ('ZZTIMEB', 1, 45, 2)");
    foreach ([[1, "08:00", "12:00", null], [1, "13:00", "17:00", null], [2, "08:30", "12:00", 3], [2, "13:00", "16:45", null], [3, "08:00", "17:00", null]] as [$weekday, $from, $to, $places]) {
        zz_run($conn, "INSERT INTO office_availability_rules (office_code, day_of_week, start_time, end_time, capacity_override, is_active) VALUES ('ZZTIMEA', ?, ?, ?, ?, 1)", "issi", $weekday, $from, $to, $places);
        zz_run($conn, "INSERT INTO office_availability_rules (office_code, day_of_week, start_time, end_time, capacity_override, is_active) VALUES ('ZZTIMEB', ?, ?, ?, NULL, 1)", "iss", $weekday, $from, $to);
    }
    $change = fn (string $from, string $to, int $open, ?int $places = null): int => zz_run(
        $conn,
        "INSERT INTO office_availability_exceptions (office_code, starts_at, ends_at, is_available, capacity_override, reason, created_by_user_id) VALUES ('ZZTIMEA', ?, ?, ?, ?, 'ZZ', ?)",
        "ssiii", $from, $to, $open, $places, $user
    );
    $change($day(0) . " 09:15:00", $day(0) . " 10:00:00", 0);
    $change($day(3) . " 10:00:00", $day(3) . " 12:00:00", 1, 2);
    $change($day(2) . " 13:10:00", $day(2) . " 15:10:00", 1);
    $change($day(2) . " 14:10:00", $day(2) . " 14:40:00", 0);

    zz_visit($conn, "ZZTIMEA", $day(0) . " 08:30:00", $day(0) . " 09:00:00");
    zz_visit($conn, "ZZTIMEA", $day(1) . " 08:30:00", $day(1) . " 09:00:00", "pending_approval");
    zz_visit($conn, "ZZTIMEA", $day(1) . " 09:00:00", $day(1) . " 09:30:00", "cancelled");
    zz_visit($conn, "ZZTIMEA", $day(3) . " 10:30:00", $day(3) . " 11:00:00", "checked_in");
    zz_visit($conn, "ZZTIMEB", $day(0) . " 08:00:00", $day(0) . " 08:45:00");
    zz_visit($conn, "ZZTIMEB", $day(0) . " 08:00:00", $day(0) . " 08:45:00");
    $moved = zz_visit($conn, "ZZTIMEA", $day(9) . " 08:30:00", $day(9) . " 09:00:00", "reschedule_proposed");
    $proposal = zz_run($conn, "INSERT INTO appointment_reschedule_proposals (appointment_id, proposed_by_user_id, reason, message, response_deadline) VALUES (?, ?, 'ZZ', '', ?)", "iis", $moved, $user, $day(0) . " 08:00:00");
    zz_run($conn, "INSERT INTO appointment_reschedule_slots (proposal_id, scheduled_start_at, scheduled_end_at) VALUES (?, ?, ?)", "iss", $proposal, $day(1) . " 13:00:00", $day(1) . " 13:30:00");

    // 1. The quick list and the slow rule give the same free times.
    for ($offset = 0; $offset < 7; $offset++) {
        same(zz_fast_day($conn, "ZZTIMEA", $day($offset)), zz_slow_day($conn, "ZZTIMEA", $day($offset), 30), "office A on " . $day($offset));
        same(zz_fast_day($conn, "ZZTIMEB", $day($offset)), zz_slow_day($conn, "ZZTIMEB", $day($offset), 45), "office B on " . $day($offset));
    }
    same(isset(zz_fast_day($conn, "ZZTIMEA", $day(0))["08:30"]), false, "a booked time is not free");
    same(count(zz_fast_day($conn, "ZZTIMEC", $day(5))), 18, "an office without saved hours offers 8:00 to 5:00");

    // 2. A walk-in takes the time it was given, not its pass window.
    $walk = fn (array $more, string $status = "approved"): int => zz_visit($conn, "ZZTIMEA", $day(2) . " 08:00:00", $day(2) . " 17:00:00", $status, ["visit_type" => "walk_in"] + $more);
    $before = zz_fast_day($conn, "ZZTIMEA", $day(2));
    $loose = $walk([]);
    same(zz_fast_day($conn, "ZZTIMEA", $day(2)), $before, "a walk-in without a time takes nothing");
    $time = ["time_start_at" => $day(2) . " 09:00:00", "time_end_at" => $day(2) . " 09:30:00"];
    $kept = $walk($time + ["time_kept_until" => date("Y-m-d H:i:s", time() + 600)]);
    $expected = $before;
    unset($expected["09:00"]);
    same(zz_fast_day($conn, "ZZTIMEA", $day(2)), $expected, "a kept walk-in time is taken");
    same(zz_slow_day($conn, "ZZTIMEA", $day(2), 30), $expected, "and the last word agrees");
    zz_run($conn, "UPDATE appointments SET time_kept_until = ? WHERE id = ?", "si", date("Y-m-d H:i:s", time() - 5), $kept);
    same(zz_fast_day($conn, "ZZTIMEA", $day(2)), $before, "a time kept until a moment ago is free again");
    zz_run($conn, "UPDATE appointments SET time_kept_until = NULL, status = 'checked_in' WHERE id = ?", "i", $kept);
    same(zz_fast_day($conn, "ZZTIMEA", $day(2)), $expected, "a visitor who is at the office has the time for sure");
    zz_run($conn, "UPDATE appointments SET time_lost_at = NOW() WHERE id = ?", "i", $kept);
    same(zz_fast_day($conn, "ZZTIMEA", $day(2)), $before, "a time given back is free");
    $booked = zz_visit($conn, "ZZTIMEA", $day(2) . " 10:00:00", $day(2) . " 10:30:00");
    same(isset(zz_fast_day($conn, "ZZTIMEA", $day(2))["10:00"]), false, "a booking takes its time");
    zz_run($conn, "UPDATE appointments SET time_lost_at = NOW() WHERE id = ?", "i", $booked);
    same(isset(zz_fast_day($conn, "ZZTIMEA", $day(2))["10:00"]), true, "a booking the office freed gives the time back");

    // 3. With a person, a time needs a place at the office and the person.
    $who = fn (string $name, array $more = []): array => office_person_load($conn, office_person_save($conn, "ZZTIMEA", 0, $more + [
        "name" => $name, "position" => "Tester", "days" => [1, 2, 4], "start_time" => "09:00", "end_time" => "12:00", "shown" => true, "agreed" => true,
    ], $user));
    $ana = $who("ZZ Ana");
    $tuesday = $day(1);
    same(array_keys(zz_fast_day($conn, "ZZTIMEA", $tuesday, $ana)), ["09:00", "09:30", "10:00", "10:30", "11:00", "11:30"], "only the person's own hours");
    same(zz_fast_day($conn, "ZZTIMEA", $day(2), $ana), [], "not on a day they are out");
    zz_visit($conn, "ZZTIMEA", $tuesday . " 10:00:00", $tuesday . " 10:30:00", "approved", ["person_id" => $ana["id"], "person_name" => "ZZ Ana"]);
    same(isset(zz_fast_day($conn, "ZZTIMEA", $tuesday, $ana)["10:00"]), false, "one visitor at a time for a person");
    same(zz_fast_day($conn, "ZZTIMEA", $tuesday)["10:00"], 2, "the office still has places at that time");
    same(office_person_busy($conn, $ana["id"], new DateTimeImmutable($tuesday . " 10:15:00"), new DateTimeImmutable($tuesday . " 10:45:00")), true, "office_person_busy agrees");
    same(office_person_busy($conn, $ana["id"], new DateTimeImmutable($tuesday . " 10:30:00"), new DateTimeImmutable($tuesday . " 11:00:00")), false, "and is free right after");

    // 4. The office's "Other time" list uses the same times.
    same(
        array_map(fn (array $slot): string => substr($slot["scheduled_start_at"], 11, 5), office_free_slots($conn, "ZZTIMEA", new DateTimeImmutable($day(0)), new DateTimeImmutable($day(0) . " 14:00:00"))),
        ["14:00", "14:30", "15:00", "15:30", "16:00", "16:30"],
        "free times after 2:00 PM"
    );
} finally {
    zz_forget($conn);
    $conn->query("DELETE FROM audit_logs WHERE action LIKE 'office_person.%' AND details_json LIKE '%ZZTIME%'");
}

if ($failures > 0) {
    fwrite(STDERR, "{$failures} of {$checks} checks failed.\n");
    exit(1);
}
echo "Office times: all {$checks} checks passed.\n";
