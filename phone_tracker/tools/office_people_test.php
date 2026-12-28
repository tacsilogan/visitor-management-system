<?php
/**
 * Checks the people to visit (office_people_service.php, PEOPLE_AND_WALKINS.md): what a person's
 * form must have, their days and hours, being away, giving a visit to someone else, and what
 * happens to visits when a person leaves the list. It uses throwaway offices and accounts that
 * it removes again.
 *
 *   php phone_tracker/tools/office_people_test.php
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
require_once dirname(__DIR__) . "/activity_service.php";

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

function refuses(callable $do, string $message, string $what): void
{
    try {
        $do();
        same("accepted", $message, $what);
    } catch (DomainException $error) {
        same($error->getMessage(), $message, $what);
    }
}

function zz_run(mysqli $conn, string $sql, string ...$values): int
{
    $stmt = $conn->prepare($sql);
    if ($values) {
        $stmt->bind_param(str_repeat("s", count($values)), ...$values);
    }
    $stmt->execute();
    $id = (int) $conn->insert_id;
    $stmt->close();
    return $id;
}

function zz_forget(mysqli $conn): void
{
    $conn->query("DELETE FROM app_notifications WHERE appointment_id IN (SELECT id FROM appointments WHERE office_code LIKE 'ZZPPL%')");
    $conn->query("DELETE FROM audit_logs WHERE details_json LIKE '%ZZPPL%'");
    $conn->query("DELETE FROM appointments WHERE office_code LIKE 'ZZPPL%'");
    $conn->query("DELETE FROM office_availability_settings WHERE office_code LIKE 'ZZPPL%'");
    $conn->query("DELETE FROM offices WHERE code LIKE 'ZZPPL%'");
    $conn->query("DELETE FROM app_users WHERE username = 'zz_ppl_visitor'");
}

function zz_visit(mysqli $conn, string $office, int $visitorId, string $start, array $more = []): int
{
    $row = $more + [
        "public_token" => bin2hex(random_bytes(32)), "office_code" => $office, "visitor_full_name" => "ZZ Ana", "device_name" => "test",
        "visit_type" => "appointment", "appointment_at" => $start, "scheduled_start_at" => $start, "visitor_user_id" => $visitorId,
        "scheduled_end_at" => date("Y-m-d H:i:s", strtotime($start) + 1800), "status" => "pending_approval",
    ];
    return zz_run(
        $conn,
        "INSERT INTO appointments (" . implode(", ", array_keys($row)) . ") VALUES (" . implode(", ", array_fill(0, count($row), "?")) . ")",
        ...array_map("strval", array_values($row))
    );
}

function zz_row(mysqli $conn, int $id): array
{
    return $conn->query("SELECT * FROM appointments WHERE id = {$id}")->fetch_assoc();
}

zz_forget($conn);
try {
    zz_run($conn, "INSERT INTO offices (code, name, is_active) VALUES ('ZZPPLA', 'ZZ Office A', 1), ('ZZPPLB', 'ZZ Office B', 1)");
    $staff = (int) $conn->query("SELECT id FROM app_users ORDER BY id LIMIT 1")->fetch_row()[0];
    $visitor = zz_run($conn, "INSERT INTO app_users (username, email, password_hash, role) VALUES ('zz_ppl_visitor', 'zz_ppl@example.com', 'x', 'visitor')");
    $form = ["name" => "ZZ  Maria Santos ", "position" => "Office Head", "days" => [5, 1, 1, 9, 3], "start_time" => "08:00", "end_time" => "12:00", "shown" => true, "agreed" => true];
    $save = fn (array $change, int $id = 0, string $office = "ZZPPLA"): int => office_person_save($conn, $office, $id, $change + $form, $staff);

    // 1. The form.
    refuses(fn () => $save(["name" => " "]), "Enter the full name.", "a name is needed");
    refuses(fn () => $save(["position" => ""]), "Enter the position.", "a position is needed");
    refuses(fn () => $save(["days" => []]), "Choose at least one day.", "a day is needed");
    refuses(fn () => $save(["start_time" => "13:00"]), "The end time must be later than the start time.", "the end comes after the start");
    refuses(fn () => $save(["agreed" => false]), "Ask the person first, then tick the agreement box.", "they must agree first");
    $maria = $save([]);
    $person = office_person_load($conn, $maria);
    same([$person["name"], $person["days"], $person["from"], $person["to"]], ["ZZ Maria Santos", [1, 3, 5], 480, 720], "saved clean");
    refuses(fn () => $save(["name" => "zz maria santos"]), "ZZ Maria Santos is already on the list.", "no one twice");
    $sameName = $save([], 0, "ZZPPLB");
    refuses(fn () => $save([], $sameName), "This person is not on the list any more. Refresh the page.", "another office's person can't be changed");
    $jose = $save(["name" => "ZZ Jose Ramirez", "days" => [1, 2, 3, 4, 5], "end_time" => "17:00", "shown" => false]);
    same(array_column(office_people_list($conn, "ZZPPLA"), "name"), ["ZZ Jose Ramirez", "ZZ Maria Santos"], "by name");
    same(array_column(office_people_list($conn, "ZZPPLA", true), "name"), ["ZZ Maria Santos"], "hidden people aren't shown to visitors");

    // 2. Days and hours, on Monday, January 4, 2027.
    $at = fn (string $time): DateTimeImmutable => new DateTimeImmutable($time);
    same(office_person_hours_text($person), "Mon, Wed, Fri, 8 AM to 12 PM", "hours in words");
    same(office_person_hours_text(office_person_load($conn, $jose)), "Mon to Fri, 8 AM to 5 PM", "days in a row");
    same(office_person_state($person, $at("2027-01-04 07:00")), ["state" => "later", "text" => "In today from 8 AM"], "before they start");
    same(office_person_state($person, $at("2027-01-04 09:00")), ["state" => "in", "text" => "In today until 12 PM"], "in now");
    same(office_person_state($person, $at("2027-01-04 12:00")), ["state" => "off", "text" => "Done for today, next Wed, Jan 6"], "after their hours");
    same(office_person_state($person, $at("2027-01-05 09:00")), ["state" => "off", "text" => "Not in today, in tomorrow"], "not in on Tuesdays");
    $away = ["away_from" => "2027-01-04", "away_through" => "2027-01-07"] + $person;
    same(office_person_state($away, $at("2027-01-04 09:00")), ["state" => "away", "text" => "Away, back Fri, Jan 8"], "away");
    same(office_person_block_reason($away, $at("2027-01-06 09:00"), $at("2027-01-06 09:30")), "ZZ Maria Santos is away and back on Fri, Jan 8.", "no time while away");
    same(office_person_block_reason($person, $at("2027-01-05 09:00"), $at("2027-01-05 09:30")), "ZZ Maria Santos is not in on Tuesdays.", "no time on other days");
    same(office_person_block_reason($person, $at("2027-01-04 11:45"), $at("2027-01-04 12:15")), "ZZ Maria Santos meets visitors from 8:00 AM to 12:00 PM.", "no time past their hours");
    same(office_person_block_reason($person, $at("2027-01-04 11:30"), $at("2027-01-04 12:00")), null, "their last time");

    // 3. Away: booked visits stay, and the page can name them.
    $monday = (new DateTimeImmutable("next monday"))->modify("+7 days")->format("Y-m-d");
    $visit = zz_visit($conn, "ZZPPLA", $visitor, "{$monday} 09:00:00", ["person_id" => $maria, "person_name" => "ZZ Maria Santos"]);
    same(array_column(office_person_visits($conn, $maria, $monday), "id"), [$visit], "visits while away");
    refuses(fn () => office_person_set_away($conn, "ZZPPLA", $maria, "2020-01-01", $staff), "Choose today or a later day.", "not away in the past");
    refuses(fn () => office_person_set_away($conn, "ZZPPLB", $maria, $monday, $staff), "This person is not on the list any more. Refresh the page.", "not another office's person");
    same(office_person_is_away(office_person_set_away($conn, "ZZPPLA", $maria, $monday, $staff), $monday), true, "away through that day");
    same(zz_row($conn, $visit)["person_name"], "ZZ Maria Santos", "the visit stays booked");

    // 4. Giving the visit to someone else.
    $options = array_column(office_people_for_visit($conn, zz_row($conn, $visit)), null, "name");
    same([$options["ZZ Maria Santos"]["why"], $options["ZZ Jose Ramirez"]["why"]], ["Not in at that time", "Free at that time"], "who can take it");
    $other = zz_visit($conn, "ZZPPLA", $visitor, "{$monday} 09:15:00", ["person_id" => $jose, "person_name" => "ZZ Jose Ramirez"]);
    refuses(fn () => office_person_change_visit($conn, zz_row($conn, $visit), $jose, $staff), "ZZ Jose Ramirez: has a visitor at that time. Choose someone else.", "one visitor at a time");
    zz_run($conn, "UPDATE appointments SET status = 'cancelled' WHERE id = {$other}");
    same(office_person_change_visit($conn, zz_row($conn, $visit), $jose, $staff), ["id" => $jose, "name" => "ZZ Jose Ramirez", "before" => "ZZ Maria Santos"], "given to Jose in place of Maria");
    $told = $conn->query("SELECT message FROM app_notifications WHERE appointment_id = {$visit} ORDER BY id DESC LIMIT 1")->fetch_row()[0];
    same($told, "ZZ Jose Ramirez will meet you at ZZ Office A in place of ZZ Maria Santos. Your time stays the same.", "the visitor is told");
    refuses(fn () => office_person_change_visit($conn, zz_row($conn, $visit), $sameName, $staff), "This person is not on the list any more. Refresh the page.", "not to another office's person");
    refuses(fn () => office_person_change_visit($conn, zz_row($conn, $other), null, $staff), "This visit is already over.", "not a visit that is over");
    office_person_change_visit($conn, zz_row($conn, $visit), null, $staff);
    same([zz_row($conn, $visit)["person_id"], zz_row($conn, $visit)["person_before"]], [null, null], "back to anyone in the office");
    office_person_change_visit($conn, zz_row($conn, $visit), $jose, $staff);

    // 5. A new name goes to visits still to come; removing leaves past visits alone.
    $past = zz_visit($conn, "ZZPPLA", $visitor, "2026-01-05 09:00:00", ["status" => "completed", "person_id" => $jose, "person_name" => "ZZ Jose Ramirez"]);
    $save(["name" => "ZZ Jose R. Ramirez", "days" => [1], "end_time" => "17:00"], $jose);
    same([zz_row($conn, $visit)["person_name"], zz_row($conn, $past)["person_name"]], ["ZZ Jose R. Ramirez", "ZZ Jose Ramirez"], "the new name on coming visits only");
    same(office_person_remove($conn, "ZZPPLA", $jose, $staff), 1, "one visit goes to anyone in the office");
    same([zz_row($conn, $visit)["person_name"], zz_row($conn, $visit)["status"], zz_row($conn, $past)["person_name"]], [null, "pending_approval", "ZZ Jose Ramirez"], "visits after the removal");
    same(office_person_load($conn, $jose), null, "off the list");
    refuses(fn () => $save([], $jose), "This person is not on the list any more. Refresh the page.", "a removed person can't be changed");

    // 6. The activity log says it in words.
    $words = [];
    foreach ($conn->query("SELECT g.*, a.visitor_full_name, a.office_code AS appointment_office_code, a.scheduled_start_at FROM audit_logs g
        LEFT JOIN appointments a ON g.entity_type = 'appointment' AND a.id = CAST(g.entity_id AS UNSIGNED)
        WHERE g.details_json LIKE '%ZZPPLA%' ORDER BY g.id") as $row) {
        $words[(string) $row["action"]] = activity_describe($row)["text"] ?? activity_describe($row)[1];
    }
    same($words["office_person.removed"] ?? null, "Took ZZ Jose R. Ramirez off the people to visit at ZZ Office A. 1 visit is now for anyone in the office", "removed, in words");
    same(str_starts_with($words["office_person.away"] ?? "", "Set ZZ Maria Santos at ZZ Office A away through Mon, "), true, "away, in words");
    same([activity_category("office_person.away", 1), activity_category("office_person.visit_given", 1)], ["schedules", "decisions"], "where they are filed");
} finally {
    zz_forget($conn);
}

if ($failures > 0) {
    fwrite(STDERR, "{$failures} of {$checks} checks failed.\n");
    exit(1);
}
echo "People to visit: all {$checks} checks passed.\n";
