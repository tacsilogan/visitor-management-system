<?php
/**
 * Checks ways in, ways out and the guards' gate passes (GATE_TYPES.md): where a visitor is from
 * their passes and stops, and what a later scan offers at each gate (Let through, Let in, or a
 * check-out as before). Uses a campus of its own and throwaway offices, accounts and visits that
 * it removes again; the saved campus map is not touched.
 *
 *   php phone_tracker/tools/gate_types_test.php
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
require_once dirname(__DIR__) . "/monitoring_service.php";

$checks = 0;
$failures = 0;

function check(bool $holds, string $what): void
{
    global $checks, $failures;
    $checks++;
    if (!$holds) {
        $failures++;
        fwrite(STDERR, "FAIL: {$what}\n");
    }
}

function same(mixed $actual, mixed $expected, string $what): void
{
    check($actual === $expected, $what . "\n      expected " . var_export($expected, true) . "\n      got      " . var_export($actual, true));
}

const ZZ_OLD = "ZZGTOLD";
const ZZ_NEW = "ZZGTNEW";

function zz_insert(mysqli $conn, string $table, array $row): int
{
    $columns = array_keys($row);
    $stmt = $conn->prepare("INSERT INTO {$table} (" . implode(", ", $columns) . ") VALUES (" . implode(", ", array_fill(0, count($columns), "?")) . ")");
    $types = implode("", array_map(fn ($value) => is_int($value) ? "i" : "s", $row));
    $values = array_values($row);
    $stmt->bind_param($types, ...$values);
    $stmt->execute();
    $id = (int) $conn->insert_id;
    $stmt->close();
    return $id;
}

function zz_forget(mysqli $conn): void
{
    $ids = [];
    foreach ($conn->query("SELECT id FROM appointments WHERE office_code IN ('" . ZZ_OLD . "', '" . ZZ_NEW . "')") as $row) {
        $ids[] = (int) $row["id"];
    }
    $users = [];
    foreach ($conn->query("SELECT id FROM app_users WHERE username LIKE 'zzgates.%'") as $row) {
        $users[] = (int) $row["id"];
    }
    $appointments = implode(",", $ids) ?: "0";
    $people = implode(",", $users) ?: "0";
    foreach ([
        "DELETE FROM gate_passes WHERE appointment_id IN ({$appointments})",
        "DELETE FROM appointment_status_history WHERE appointment_id IN ({$appointments})",
        "DELETE FROM audit_logs WHERE appointment_id IN ({$appointments}) OR actor_user_id IN ({$people})",
        "DELETE FROM appointments WHERE id IN ({$appointments})",
        "DELETE FROM visits WHERE visitor_user_id IN ({$people})",
        "DELETE FROM app_users WHERE id IN ({$people})",
        "DELETE FROM offices WHERE code IN ('" . ZZ_OLD . "', '" . ZZ_NEW . "')",
    ] as $sql) {
        try {
            $conn->query($sql);
        } catch (mysqli_sql_exception $ignored) {
            // A table from a later migration that this database doesn't have.
        }
    }
}

/** A pass at a gate, dated $minutesAgo minutes back. */
function zz_pass(mysqli $conn, int $trackingId, ?int $visitId, string $action, array $gate, int $guard, int $minutesAgo): void
{
    gate_pass_record($conn, $trackingId, $visitId, $action, $gate, $guard);
    $conn->query("UPDATE gate_passes SET created_at = NOW() - INTERVAL {$minutesAgo} MINUTE WHERE id = " . (int) $conn->insert_id);
}

/* ---------- Without the database ---------- */

same(campus_gate_use("in"), "in", "a way in only stays one");
same(campus_gate_use("sideways"), "both", "anything else is a gate for both ways");
same(campus_clean_site("  Old   Site "), "Old Site", "site names are trimmed and their spaces collapsed");
check(campus_same_site("Old Site", "old site"), "site names match whatever their letters' case");
check(!campus_same_site("", ""), "two unset sites are not the same site");
check(!campus_gate_allows("in", "out") && campus_gate_allows("both", "out") && campus_gate_allows("out", "out"),
    "only a way out or a gate for both lets visitors out");

// Where a visitor is: the latest of their gate passes and the stops an office marked done.
$campus = [
    "configured" => true,
    "boundary" => [],
    "offices" => [],
    "gates" => [
        ["name" => "ZZ Old Entrance", "latitude" => 10.7172, "longitude" => 122.5622, "use" => "in", "site" => "ZZ Old"],
        ["name" => "ZZ Old Exit", "latitude" => 10.7168, "longitude" => 122.5625, "use" => "out", "site" => "ZZ Old"],
        ["name" => "ZZ New Gate", "latitude" => 10.7160, "longitude" => 122.5630, "use" => "both", "site" => "ZZ New"],
        ["name" => "ZZ Side Gate", "latitude" => 10.7150, "longitude" => 122.5640, "use" => "both", "site" => ""],
    ],
    "office_sites" => [ZZ_OLD => "ZZ Old", ZZ_NEW => "ZZ New"],
    "sites" => ["ZZ Old", "ZZ New"],
];
[$oldEntrance, $oldExit, $newGate, $sideGate] = $campus["gates"];
$at = fn (string $time): string => "2026-12-12 " . $time;
$pass = fn (string $action, array $gate, string $time): array => [
    "action" => $action, "gate" => $gate["name"], "site" => $gate["site"], "use" => $gate["use"], "at" => $at($time), "by" => null,
];
$stop = fn (string $office, string $status, ?string $time, bool $staff, ?string $arrived = null): array => [
    "id" => 0, "office_code" => $office, "status" => $status, "completed_at" => $time ? $at($time) : null, "ended_by_staff" => $staff, "scheduled_start_at" => null,
    "arrived_at" => $arrived ? $at($arrived) : null,
];
same(gate_pass_where($campus, [], [])["site"], "", "no passes and no stops: nobody knows where they are");
$checkIn = $pass("check_in", $oldEntrance, "09:52:00");
same(gate_pass_where($campus, [$checkIn], [])["site"], "ZZ Old", "checked in at the Old Site Entrance: on the Old Site");
$where = gate_pass_where($campus, [$checkIn], [$stop(ZZ_NEW, "completed", "10:30:00", true)]);
same([$where["site"], $where["between"]], ["ZZ New", false], "a stop the New Site office marked done puts them on the New Site");
same(gate_pass_where($campus, [$checkIn], [$stop(ZZ_NEW, "completed", "10:30:00", false)])["site"], "ZZ Old",
    "a stop whose booked time ran out says nothing about where they are");
$where = gate_pass_where($campus, [$checkIn, $pass("let_through", $oldExit, "10:48:00")], [$stop(ZZ_OLD, "completed", "10:40:00", true)]);
same([$where["site"], $where["between"]], ["ZZ Old", true], "let through at the Old Site Exit: between the sites");
$where = gate_pass_where($campus, [$checkIn, $pass("let_through", $oldExit, "10:48:00"), $pass("let_in", $newGate, "10:51:00")], []);
same([$where["site"], $where["between"]], ["ZZ New", false], "let in at the New Site Gate: on the New Site");
$where = gate_pass_where($campus, [$pass("let_through", $oldExit, "10:40:00")], [$stop(ZZ_OLD, "completed", "10:40:00", true)]);
same($where["between"], true, "a pass in the same second as a stop came after it");
$where = gate_pass_where($campus, [$checkIn, $pass("let_through", $oldExit, "10:48:00")], [$stop(ZZ_NEW, "checked_in", null, false, "10:55:00")]);
same([$where["site"], $where["between"], $where["how"]], ["ZZ New", false, "arrived"], "reached the New Site office after the let through, with no let in: on the New Site");
$where = gate_pass_where($campus, [$checkIn, $pass("let_through", $oldExit, "10:48:00"), $pass("let_in", $newGate, "10:51:00")], [$stop(ZZ_OLD, "checked_in", null, false, "10:20:00")]);
same($where["site"], "ZZ New", "an arrival before the later let in says nothing new");

/* ---------- On the database ---------- */

if (!campus_gate_types_ready($conn)) {
    fwrite(STDERR, "FAIL: gate_types_migration.sql is not installed\n");
    exit(1);
}

zz_forget($conn);
try {
    zz_insert($conn, "offices", ["code" => ZZ_OLD, "name" => "Zzgates Registrar", "is_active" => 1, "sort_order" => 998]);
    zz_insert($conn, "offices", ["code" => ZZ_NEW, "name" => "Zzgates IT Office", "is_active" => 1, "sort_order" => 999]);
    appointment_office_directory(true);
    $guard = zz_insert($conn, "app_users", [
        "username" => "zzgates.guard", "email" => "zzgates.guard@example.com", "password_hash" => "not-a-password",
        "display_name" => "Zzgates Guard", "role" => "security", "office_code" => "", "is_active" => 1,
    ]);
    $visitor = zz_insert($conn, "app_users", [
        "username" => "zzgates.visitor", "email" => "zzgates.visitor@example.com", "password_hash" => "not-a-password",
        "display_name" => "Zzgates Maria", "role" => "visitor", "office_code" => "", "is_active" => 1,
    ]);
    $appointment = function (string $office, string $status, int $startMinutes, array $extra = []) use ($conn, $visitor): int {
        $start = (new DateTime())->modify(($startMinutes >= 0 ? "+" : "") . $startMinutes . " minutes");
        return zz_insert($conn, "appointments", array_merge([
            "public_token" => bin2hex(random_bytes(32)), "visitor_user_id" => $visitor, "office_code" => $office,
            "visitor_full_name" => "Zzgates Maria Santos", "device_name" => "Check phone",
            "appointment_at" => $start->format("Y-m-d H:i:s"), "scheduled_start_at" => $start->format("Y-m-d H:i:s"),
            "scheduled_end_at" => (clone $start)->modify("+30 minutes")->format("Y-m-d H:i:s"),
            "status" => $status, "purpose" => "Document Request", "checked_in_at" => date("Y-m-d H:i:s", time() - 3600),
        ], $extra));
    };

    // Maria: the Registrar at the Old Site, then the IT Office at the New Site, on one pass.
    $visitId = zz_insert($conn, "visits", [
        "visitor_user_id" => $visitor, "public_token" => bin2hex(random_bytes(32)), "visit_date" => date("Y-m-d"), "status" => "checked_in",
    ]);
    $first = $appointment(ZZ_OLD, "checked_in", -40, ["visit_id" => $visitId, "stop_number" => 1]);
    $second = $appointment(ZZ_NEW, "checked_in", 20, ["visit_id" => $visitId, "stop_number" => 2]);
    $conn->query("UPDATE visits SET tracking_appointment_id = {$first} WHERE id = {$visitId}");
    $maria = ["id" => $first, "visit_id" => $visitId];
    zz_pass($conn, $first, $visitId, "check_in", $oldEntrance, $guard, 60);

    same(gate_pass_decide($conn, $oldExit, $maria, $campus), null,
        "at the Old Site Exit before the Registrar is done: a check-out as before (it warns their stops will be cancelled)");
    same(gate_pass_decide($conn, $sideGate, $maria, $campus), null, "a gate with no site: scans work as before");

    $conn->query("UPDATE appointments SET status = 'completed', completed_at = NOW() - INTERVAL 5 MINUTE, completed_by_user_id = {$guard} WHERE id = {$first}");
    $decision = gate_pass_decide($conn, $oldExit, $maria, $campus);
    same($decision["kind"] ?? null, "let_through", "Registrar done, next stop at the New Site: let through at the Old Site Exit");
    same($decision["next_stop"]["office_code"] ?? null, ZZ_NEW, "the card names the next stop");
    same($decision["next_stop"]["way_in"] ?? null, ["ZZ New Gate"], "and how they come in at the New Site");
    same($decision["done_stops"] ?? null, ["Zzgates Registrar"], "and the stop that is done");
    same($decision["warning"] ?? null, "", "the right gate: no warning");
    same($decision["checked_in"]["gate"] ?? null, "ZZ Old Entrance", "and where they were checked in");

    $decision = gate_pass_decide($conn, $oldEntrance, $maria, $campus);
    same($decision["kind"] ?? null, "let_through", "leaving by the Old Site Entrance is still let through");
    same($decision["warning"] ?? null, "This gate is for coming in. Send them out by the ZZ Old Exit next time.",
        "with a word to the guard that it is a way in only");

    zz_pass($conn, $first, $visitId, "let_through", $oldExit, $guard, 3);
    $decision = gate_pass_decide($conn, $newGate, $maria, $campus);
    same($decision["kind"] ?? null, "let_in", "let through at the Old Site, then at the New Site Gate: let in");
    same($decision["left"]["gate"] ?? null, "ZZ Old Exit", "the card says where they left the Old Site");
    same(gate_pass_decide($conn, $oldExit, $maria, $campus)["kind"] ?? null, "let_through",
        "scanned again at the Old Site Exit minutes later: they are still let through, not checked out");

    zz_pass($conn, $first, $visitId, "let_in", $newGate, $guard, 0);
    same(gate_pass_decide($conn, $newGate, $maria, $campus)["kind"] ?? null, "already_passed",
        "the same gate again within 2 minutes: already let in");
    $passes = gate_pass_list($conn, $first);
    same(array_column($passes, "action"), ["check_in", "let_through", "let_in"], "the passes are kept in order");
    same($passes[0]["by"] ?? null, "Zzgates Guard", "with the guard who scanned");

    $conn->query("UPDATE appointments SET status = 'completed', completed_at = NOW(), completed_by_user_id = {$guard} WHERE id = {$second}");
    same(gate_pass_decide($conn, $newGate, $maria, $campus), null, "every stop done: the next scan checks them out as before");

    // Ana: checked in at the New Site Gate, but their office is at the Old Site.
    $ana = $appointment(ZZ_OLD, "checked_in", 10);
    zz_pass($conn, $ana, null, "check_in", $newGate, $guard, 5);
    $note = gate_pass_site_note($conn, $newGate, [ZZ_OLD], $campus);
    same([$note["office_site"] ?? null, $note["way_in"] ?? null], ["ZZ Old", ["ZZ Old Entrance"]],
        "the ID check at the New Site Gate says their office is at the Old Site, in by the Old Site Entrance");
    same(gate_pass_site_note($conn, $oldEntrance, [ZZ_OLD], $campus), null, "at the Old Site itself: nothing to say");
    same(gate_pass_site_note($conn, $sideGate, [ZZ_OLD], $campus), null, "at a gate with no site: nothing to say");
    $decision = gate_pass_decide($conn, $oldEntrance, ["id" => $ana, "visit_id" => null], $campus);
    same($decision["kind"] ?? null, "let_in", "at the Old Site Entrance after checking in at the New Site: let in");
    same([$decision["checked_in"]["gate"] ?? null, $decision["left"]], ["ZZ New Gate", null], "the card says where they were checked in");
    same(gate_pass_decide($conn, $newGate, ["id" => $ana, "visit_id" => null], $campus)["kind"] ?? null, "let_through",
        "going back out the New Site Gate towards the Old Site: let through");
    same(gate_pass_lists($conn, [$ana, $first, 0])[$ana][0]["gate"] ?? null, "ZZ New Gate", "passes are listed for several visits at once");
} finally {
    zz_forget($conn);
}

echo $failures === 0 ? "All {$checks} gate type checks passed.\n" : "{$failures} of {$checks} gate type checks failed.\n";
exit($failures === 0 ? 0 : 1);
