<?php
/**
 * Shared by walk_in_test.php and one_visit_test.php: small checks, throwaway offices and
 * visitors, and a clock. The test says how its codes start (const ZZ, such as "ZZWALK"), and
 * zz_forget() removes only those, so tests can run side by side.
 */
declare(strict_types=1);

// It writes to the database: never from a browser (tools/.htaccess also blocks the folder).
if (PHP_SAPI !== "cli") {
    http_response_code(404);
    exit;
}

require_once dirname(__DIR__) . "/api/v1/_bootstrap.php";
require_once dirname(__DIR__) . "/api/v1/_visits.php";
require_once dirname(__DIR__) . "/auth_security.php";
require_once dirname(__DIR__) . "/gate_service.php";
require_once dirname(__DIR__) . "/monitoring_service.php";

// The rules look at today's office hours, so the test runs in a time zone where it is ten
// o'clock in the morning now, whatever the time is here.
(function (mysqli $conn): void {
    $offset = 10 - (int) gmdate("G");
    $offset += $offset > 12 ? -24 : ($offset < -11 ? 24 : 0);
    // "Etc/GMT-8" is eight hours ahead of Greenwich.
    date_default_timezone_set($offset === 0 ? "UTC" : "Etc/GMT" . ($offset > 0 ? "-" : "+") . abs($offset));
    $conn->query(sprintf("SET time_zone = '%s%02d:00'", $offset < 0 ? "-" : "+", abs($offset)));
})($conn);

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

/** The message of what [$run] throws, or null when it throws nothing. */
function zz_throws(callable $run): ?string
{
    try {
        $run();
    } catch (InvalidArgumentException | DomainException $error) {
        return $error->getMessage();
    } catch (Throwable $error) {
        return get_class($error) . ": " . $error->getMessage() . " at " . basename($error->getFile()) . ":" . $error->getLine();
    }
    return null;
}

function zz_insert(mysqli $conn, string $table, array $row): int
{
    $stmt = $conn->prepare("INSERT INTO {$table} (" . implode(", ", array_keys($row)) . ") VALUES (" . implode(", ", array_fill(0, count($row), "?")) . ")");
    $values = array_values($row);
    $stmt->bind_param(str_repeat("s", count($values)), ...$values);
    $stmt->execute();
    $id = (int) $conn->insert_id;
    $stmt->close();
    return $id;
}

function zz_row(mysqli $conn, string $sql): ?array
{
    return $conn->query($sql)->fetch_assoc() ?: null;
}

function zz_value(mysqli $conn, string $sql): mixed
{
    $row = $conn->query($sql)->fetch_row();
    return $row ? $row[0] : null;
}

/** An office open every day from 12 AM to 11:30 PM with 30-minute times. */
function zz_office(mysqli $conn, string $code, string $name, string $site = "", int $places = 1): void
{
    zz_insert($conn, "offices", ["code" => $code, "name" => $name]);
    zz_insert($conn, "office_availability_settings", [
        "office_code" => $code, "accepting_visitors" => 1, "slot_duration_minutes" => 30, "maximum_visitors_per_slot" => $places,
    ]);
    for ($day = 1; $day <= 7; $day++) {
        zz_insert($conn, "office_availability_rules", ["office_code" => $code, "day_of_week" => $day, "start_time" => "00:00:00", "end_time" => "23:30:00"]);
    }
    zz_insert($conn, "app_users", ["username" => strtolower(ZZ) . ".office." . strtolower($code), "password_hash" => "x", "role" => "offices", "office_code" => $code, "display_name" => "Staff {$name}"]);
    if ($site !== "") {
        zz_insert($conn, "campus_office_sites", ["office_code" => $code, "site" => $site]);
    }
}

/** A visitor as api_require_visitor() gives them. */
function zz_visitor(mysqli $conn, string $name, string $phone): array
{
    $key = strtolower(str_replace(" ", "", $name));
    $id = zz_insert($conn, "app_users", [
        "username" => strtolower(ZZ) . ".{$key}", "password_hash" => "x", "role" => "visitor", "display_name" => $name, "email" => strtolower(ZZ) . ".{$key}@zz.example",
    ]);
    return ["id" => $id, "display_name" => $name, "email" => strtolower(ZZ) . ".{$key}@zz.example", "contact_number" => "0917", "device_name" => "Phone", "installation_id" => $phone];
}

function zz_forget(mysqli $conn): void
{
    $users = implode(",", array_column($conn->query("SELECT id FROM app_users WHERE username LIKE '" . strtolower(ZZ) . ".%'")->fetch_all(MYSQLI_ASSOC), "id")) ?: "0";
    $ids = implode(",", array_column($conn->query("SELECT id FROM appointments WHERE office_code LIKE '" . ZZ . "%' OR visitor_user_id IN ({$users})")->fetch_all(MYSQLI_ASSOC), "id")) ?: "0";
    foreach ([
        "DELETE FROM gate_passes WHERE appointment_id IN ({$ids})",
        "DELETE FROM visit_undo WHERE visit_id IN (SELECT visit_id FROM appointments WHERE id IN ({$ids}))",
        "DELETE FROM visit_people WHERE appointment_id IN ({$ids}) OR visit_id IN (SELECT visit_id FROM appointments WHERE id IN ({$ids}))",
        "DELETE FROM locations WHERE appointment_id IN ({$ids})",
        "DELETE FROM location_tracking_sessions WHERE appointment_id IN ({$ids})",
        "DELETE FROM visitor_consents WHERE appointment_id IN ({$ids})",
        "DELETE FROM appointment_status_history WHERE appointment_id IN ({$ids})",
        "DELETE FROM app_notifications WHERE appointment_id IN ({$ids}) OR recipient_user_id IN ({$users})",
        "DELETE FROM audit_logs WHERE appointment_id IN ({$ids}) OR actor_user_id IN ({$users})",
        "CREATE TEMPORARY TABLE IF NOT EXISTS zz_visits SELECT DISTINCT visit_id AS id FROM appointments WHERE id IN ({$ids}) AND visit_id IS NOT NULL",
        "DELETE FROM appointments WHERE id IN ({$ids})",
        "DELETE FROM visits WHERE id IN (SELECT id FROM zz_visits) OR visitor_user_id IN ({$users})",
        "DROP TEMPORARY TABLE IF EXISTS zz_visits",
        "DELETE FROM app_users WHERE id IN ({$users})",
        "DELETE FROM office_availability_rules WHERE office_code LIKE '" . ZZ . "%'",
        "DELETE FROM office_availability_exceptions WHERE office_code LIKE '" . ZZ . "%'",
        "DELETE FROM office_availability_settings WHERE office_code LIKE '" . ZZ . "%'",
        "DELETE FROM office_people WHERE office_code LIKE '" . ZZ . "%'",
        "DELETE FROM offices WHERE code LIKE '" . ZZ . "%'",
    ] as $sql) {
        try {
            $conn->query($sql);
        } catch (mysqli_sql_exception $error) {
            if (!str_contains($error->getMessage(), "doesn't exist")) {
                fwrite(STDERR, "Clean-up: " . $error->getMessage() . "\n");
            }
        }
    }
}

function zz_finish(mysqli $conn, string $title): never
{
    global $checks, $failures;
    zz_forget($conn);
    if ($failures > 0) {
        fwrite(STDERR, "{$failures} of {$checks} checks failed.\n");
        exit(1);
    }
    echo "{$title}: all {$checks} checks passed.\n";
    exit(0);
}
