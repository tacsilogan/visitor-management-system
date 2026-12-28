<?php
/**
 * Checks walk-ins and booking limits (PEOPLE_AND_WALKINS.md) on the database: the time a walk-in
 * takes, how long it is kept, the guard's scan, the limits against walk-ins made only to block an
 * office, and bookings for a person. It uses throwaway offices and visitors that it removes again.
 *
 *   php phone_tracker/tools/walk_in_test.php
 *
 * Exits with 1 and lists what failed when a check does not hold.
 */
declare(strict_types=1);

const ZZ = "ZZWALK";
require __DIR__ . "/test_kit.php";
require_once dirname(__DIR__) . "/arrival_service.php";

zz_forget($conn);

const A = "ZZWALKA";
const B = "ZZWALKB";
const C = "ZZWALKC";
zz_office($conn, A, "ZZ Records Office", "ZZ New");
zz_office($conn, B, "ZZ Library", "ZZ Old");
zz_office($conn, C, "ZZ Clinic", "ZZ New", 2);
$guard = zz_insert($conn, "app_users", ["username" => "zzwalk.guard", "password_hash" => "x", "role" => "security", "display_name" => "ZZ Guard"]);
$juan = zz_visitor($conn, "Juan Zz", "phone-1");
$ana = zz_visitor($conn, "Ana Zz", "phone-2");
$ben = zz_visitor($conn, "Ben Zz", "phone-3");

$sql = fn (int $time): string => date("Y-m-d H:i:s", $time);
$clock = fn (string $at): string => date("g:i A", strtotime($at));
$row = fn (int $id): array => zz_row($conn, "SELECT * FROM appointments WHERE id = {$id}");
$told = fn (int $id, string $type): int => (int) zz_value($conn, "SELECT COUNT(*) FROM app_notifications WHERE appointment_id = {$id} AND notification_type = '{$type}'");
$walkIn = fn (array $user, string $office, array $more = []): array => mobile_create_appointment($conn, $user, $more + [
    "visit_type" => "walk_in", "office_code" => $office, "purpose" => "Office Transaction", "subject" => "Papers",
    "location_consent" => ["granted" => true, "version" => "7"],
]);
$booking = fn (array $user, string $office, int $start, array $more = []): array => mobile_create_appointment($conn, $user, $more + [
    "visit_type" => "appointment", "office_code" => $office, "purpose" => "Office Transaction", "subject" => "Papers",
    "scheduled_start_at" => date("Y-m-d H:i:s", $start), "location_consent" => ["granted" => true, "version" => "7"],
]);
$state = fn (string $office, ?array $person = null): array => walk_in_offer($conn, $office, appointment_office_label($office), $person, new DateTimeImmutable("now"));
/** The guard's scan: the same steps as scan_appointment.php. */
$scan = function (int $id, bool $far = false) use ($conn, $guard): ?array {
    $code = (string) zz_value($conn, "SELECT office_code FROM appointments WHERE id = {$id}");
    $conn->begin_transaction();
    office_times_lock($conn, [$code]);
    $conn->query("UPDATE appointments SET status = 'checked_in', checked_in_at = NOW(), checked_in_by_user_id = {$guard},
        scheduled_end_at = DATE_ADD(NOW(), INTERVAL 4 HOUR) WHERE id = {$id}");
    $line = walk_in_checked_in($conn, [$id], new DateTimeImmutable("now"), $far);
    $conn->commit();
    return $line;
};
$pass = fn (int $id) => $conn->query("UPDATE appointments SET time_kept_until = NOW() - INTERVAL 1 MINUTE WHERE id = {$id}");
$expire = fn (int $id, string $ago = "1 MINUTE") => $conn->query("UPDATE appointments SET status = 'window_closed', window_closed_at = NOW() - INTERVAL {$ago},
    time_lost_at = COALESCE(time_lost_at, time_kept_until, NOW()), created_at = NOW() - INTERVAL {$ago} - INTERVAL 1 HOUR WHERE id = {$id}");
$halfHour = 1800;
$slotNow = intdiv(time(), $halfHour) * $halfHour;
// With less than half of the current time left, the first time is the next one.
$firstSlot = time() - $slotNow <= $halfHour / 2 ? $slotNow : $slotNow + $halfHour;

/* ---------- The time a walk-in takes ---------- */

$free = $state(A);
same([$free["blocked"], $free["start"]], [null, $sql($firstSlot)], "the first free time of an open office");
same($free["kind"], $firstSlot === $slotNow ? "free" : "next", "free now, or from the next time");

$first = $walkIn($juan, A);
same($first["status"], "approved", "a walk-in needs no answer from the office");
same([$first["walk_in_time"]["start"], $first["walk_in_time"]["sure"], $first["walk_in_time"]["after_scan"]], [$sql($firstSlot), false, false], "it takes the first free time");
$kept = strtotime($first["walk_in_time"]["kept_until"]) - time();
same($kept > 14 * 60 && $kept <= 15 * 60, true, "kept for 15 minutes for the guard's scan");
same($told($first["id"], "walk_in_created"), 1, "the office knows");
$next = $state(A);
same([$next["start"], $next["kind"], $next["line"]], [$sql($firstSlot + $halfHour), "next", "Full until " . $clock($sql($firstSlot + $halfHour))], "the next visitor sees that time as taken");
same(office_availability_check($conn, A, new DateTime($sql($firstSlot)), new DateTime($sql($firstSlot + $halfHour)))["available"], false, "nobody can book that time");
same(zz_throws(fn () => $walkIn($juan, B)), "You already have a walk-in at the ZZ Records Office. Use it or cancel it first.", "one walk-in at a time");

$second = $walkIn($ana, A);
same($second["walk_in_time"]["start"], $sql($firstSlot + $halfHour), "the second walk-in gets the time after it");
$third = $walkIn($ben, A);
$soon = $firstSlot + 2 * $halfHour < time() + 3600;
same($third["walk_in_time"]["start"], $soon ? $sql($firstSlot + 2 * $halfHour) : null, "a time starting later than an hour from now isn't kept");

$pass($first["id"]);
same($state(A)["start"], $sql($firstSlot), "a kept time that passed is open to others at once");
walk_in_refresh_times($conn);
$late = walk_in_time_payload($row($first["id"]), new DateTimeImmutable("now"));
same([$late["start"], $late["lost"]], [null, $sql($firstSlot)], "the visitor sees which time opened again");
same($row($first["id"])["status"], "approved", "the pass still works");

/* ---------- The guard's scan, the walk and the office ---------- */

$line = $scan($first["id"]);
same($line["start"], $sql($firstSlot), "a late visitor gets the next free time at the gate");
$until = strtotime($line["kept_until"]) - max(time(), $firstSlot);
same($until > 14 * 60 && $until <= 15 * 60 + 2, true, "kept for 15 minutes for the walk");
$far = $scan($second["id"], true);
$until = strtotime($far["kept_until"]) - ($firstSlot + $halfHour);
same([$far["start"], $until], [$sql($firstSlot + $halfHour), 1800], "30 minutes when the office is at the other site");
arrival_record($conn, $second["id"], $ana["id"], "visitor", null, null, 8);
$sure = walk_in_time_payload($row($second["id"]), new DateTimeImmutable("now"));
same([$sure["start"], $sure["sure"], $sure["kept_until"]], [$sql($firstSlot + $halfHour), true, null], "at the office, their time is sure");
$conn->query("UPDATE appointments SET status = 'completed', completed_at = NOW() WHERE id IN ({$first["id"]}, {$second["id"]})");
same($state(A)["start"], $sql($firstSlot), "a finished visit gives its time back");
mobile_cancel_appointment($conn, $third["id"], $ben["id"], "");
same($told($third["id"], "appointment.cancelled"), 1, "the office hears that a walk-in was cancelled");

/* ---------- Limits ---------- */

$again = $walkIn($ben, A);
same([$again["walk_in_time"]["start"], $again["walk_in_time"]["after_scan"]], [null, true], "after a cancelled walk-in, no time before the scan");
same($told($again["id"], "walk_in_created"), 0, "and the office isn't told before the scan");
same($state(A)["start"], $sql($firstSlot), "so it blocks nobody");
$line = $scan($again["id"]);
same([$line["start"], $told($again["id"], "walk_in_created")], [$sql($firstSlot), 1], "the scan gives the time and tells the office");
$conn->query("UPDATE appointments SET status = 'completed', completed_at = NOW() WHERE id = {$again["id"]}");
$fresh = $walkIn($ben, A);
same($fresh["walk_in_time"]["after_scan"], false, "a scan at the gate starts the count again");
mobile_cancel_appointment($conn, $fresh["id"], $ben["id"], "");

// Another account on the same phone.
$carl = zz_visitor($conn, "Carl Zz", "phone-3");
$conn->query("UPDATE appointments SET checked_in_at = checked_in_at - INTERVAL 1 HOUR WHERE id = {$again["id"]}");
$other = $walkIn($carl, B);
same($other["walk_in_time"]["after_scan"], true, "a second account on the same phone doesn't get around it");
mobile_cancel_appointment($conn, $other["id"], $carl["id"], "");
same(strlen((string) $row($other["id"])["walk_in_device"]), 64, "the phone is stored as a hash");

$dina = zz_visitor($conn, "Dina Zz", "phone-4");
foreach (["50 HOUR", "30 HOUR", "3 HOUR"] as $ago) {
    $conn->query("UPDATE appointments SET created_at = created_at WHERE 0");
    $id = $walkIn($dina, C)["id"];
    $expire($id, $ago);
}
$limits = walk_in_limits($conn, $dina["id"], walk_in_device_hash("phone-4"), new DateTimeImmutable("now"));
$offUntil = strtotime("+7 days", time() - 3 * 3600);
same(abs(strtotime((string) $limits["off_until"]) - $offUntil) < 5, true, "three walk-ins never scanned: off for seven days");
same(zz_throws(fn () => $walkIn($dina, C)), "3 of your walk-ins weren't used, so walk-in is off until " . date("D, M j", $offUntil) . ". You can still book.", "with a plain reason");
$tomorrow = strtotime("tomorrow 9:00");
same($booking($dina, C, $tomorrow)["status"], "pending_approval", "booking still works");

$booking($dina, B, $tomorrow);
$last = $booking($dina, A, $tomorrow);
same(zz_throws(fn () => $booking($dina, C, $tomorrow + 3600)), "You have 3 bookings waiting for an answer. Wait for one, or cancel one first.", "three bookings waiting at most");
$conn->query("UPDATE appointments SET status = 'approved' WHERE id = {$last["id"]}");
$overlap = $booking($dina, C, $tomorrow);
same($overlap["status"], "pending_approval", "bookings at the same time are allowed");

/* ---------- A person ---------- */

$person = zz_insert($conn, "office_people", [
    "office_code" => C, "full_name" => "Maria Zz", "position" => "Nurse", "days" => "1,2,3,4,5,6,7", "start_time" => "00:00", "end_time" => "23:30", "agreed_at" => $sql(time()),
]);
$away = zz_insert($conn, "office_people", [
    "office_code" => C, "full_name" => "Leo Zz", "position" => "Doctor", "days" => "1,2,3,4,5,6,7", "start_time" => "00:00", "end_time" => "23:30", "agreed_at" => $sql(time()),
    "away_from" => date("Y-m-d"), "away_through" => date("Y-m-d", strtotime("+2 days")),
]);
$eva = zz_visitor($conn, "Eva Zz", "phone-5");
$fe = zz_visitor($conn, "Fe Zz", "phone-6");
$with = $walkIn($eva, C, ["person_id" => $person]);
same([$with["person"]["name"], $with["walk_in_time"]["start"]], ["Maria Zz", $sql($firstSlot)], "a walk-in to a person");
$maria = office_person_load($conn, $person);
same($state(C)["start"], $sql($firstSlot), "the office still has a place for others");
same([$state(C, $maria)["start"], str_starts_with($state(C, $maria)["line"], "Busy until")], [$sql($firstSlot + $halfHour), true], "the person takes one visitor at a time");
same(zz_throws(fn () => $walkIn($fe, C, ["person_id" => $away])), "Leo Zz is away, back " . date("D, M j", strtotime("+3 days")) . ".", "nobody can walk in to someone who is away");
same(zz_throws(fn () => $booking($fe, C, $tomorrow, ["person_id" => $away])) !== null, true, "or book them");
$booking($fe, C, $tomorrow + 7200, ["person_id" => $person]);
same(zz_throws(fn () => $booking($eva, C, $tomorrow + 7200, ["person_id" => $person])), "Maria Zz already has a visitor at " . date("g:i A", $tomorrow + 7200) . ".", "two bookings for one person at the same time");
$conn->query("UPDATE office_people SET is_shown = 0 WHERE id = {$person}");
same(str_contains((string) zz_throws(fn () => $booking($fe, C, $tomorrow + 9000, ["person_id" => $person])), "can't be chosen any more"), true, "a hidden person can't be chosen");
$conn->query("UPDATE office_people SET is_shown = 1 WHERE id = {$person}");

/* ---------- Full, paused and closed offices ---------- */

$gil = zz_visitor($conn, "Gil Zz", "phone-7");
$pause = zz_insert($conn, "office_availability_exceptions", [
    "office_code" => B, "starts_at" => $sql($slotNow - 60), "ends_at" => $sql($slotNow + 3 * 3600), "is_available" => 0, "reason" => "Staff meeting",
]);
$paused = $state(B);
same([$paused["kind"], $paused["blocked"], $paused["start"]], ["shut", null, $sql($slotNow + 3 * 3600)], "a paused office tells the first time after the pause");
$waiting = $walkIn($gil, B);
same([$waiting["status"], $waiting["walk_in_time"]["start"]], ["approved", null], "a walk-in is still possible, with no set time");
same($scan($waiting["id"])["start"], $sql($slotNow + 3 * 3600), "at the gate it gets the first time after the pause");
$conn->query("DELETE FROM office_availability_exceptions WHERE id = {$pause}");
$conn->query("UPDATE office_availability_settings SET accepting_visitors = 0, unavailable_reason = 'Moving to another room' WHERE office_code = '" . B . "'");
same([$state(B)["kind"], $state(B)["line"]], ["off", "Not accepting visitors"], "an office that takes no visitors");
$hana = zz_visitor($conn, "Hana Zz", "phone-8");
same(zz_throws(fn () => $walkIn($hana, B)) !== null, true, "nobody can walk in there");
$conn->query("UPDATE office_availability_settings SET accepting_visitors = 1, unavailable_reason = '' WHERE office_code = '" . B . "'");
$day = date("N");
$conn->query("UPDATE office_availability_rules SET start_time = '14:00' WHERE office_code = '" . B . "' AND day_of_week = {$day}");
same([$state(B)["blocked"] !== null, $state(B)["line"]], [true, "Opens 2:00 PM"], "an office that opens in more than an hour");

/* ---------- A trip to several offices, and the gate ---------- */

$conn->query("UPDATE office_availability_rules SET start_time = '00:00' WHERE office_code = '" . B . "' AND day_of_week = {$day}");
$conn->query("UPDATE appointments SET status = 'completed', completed_at = NOW() WHERE id = {$waiting["id"]}");
$trip = mobile_create_visit($conn, $hana, [
    "visit_type" => "walk_in", "location_consent" => ["granted" => true, "version" => "7"],
    "stops" => [["office_code" => B, "purpose" => "Other", "subject" => "x"], ["office_code" => A, "purpose" => "Other", "subject" => "y"]],
]);
same([$trip["stops"][0]["walk_in_time"]["start"], $trip["stops"][1]["walk_in_time"]["start"]], [$sql($firstSlot), null], "only the first office of a trip keeps a time");
$gate = ["name" => "ZZ Gate", "site" => "ZZ New", "use" => "both"];
$scanned = visit_handle_scan($conn, $trip["id"], $guard, "confirm", null, $gate);
same([$scanned["success"], $scanned["walk_in_time"]["start"]], [true, $sql($firstSlot)], "the scan of a trip keeps the first office's time");
same(zz_value($conn, "SELECT COUNT(*) FROM appointments WHERE visit_id = {$trip["id"]} AND time_start_at IS NOT NULL"), "1", "and nobody else's");

$registered = gate_register_visitor($conn, $guard, [
    "full_name" => "Rosa Zz", "office_code" => A, "purpose" => "Office Transaction", "id_type" => GATE_ID_TYPES[0], "consent" => true,
], null, $gate);
same($registered["time"]["start"] ?? null, $sql($firstSlot), "a visitor the guard registers takes the next free time too");
same($state(A)["start"], $sql($firstSlot + $halfHour), "and others see it as taken");
$office = array_values(array_filter(gate_office_states($conn, null, "ZZ Old"), fn (array $o): bool => $o["code"] === A))[0];
same([$office["can_register"], $office["time_start_at"], strtotime($office["kept_until"]) - ($firstSlot + $halfHour)], [true, $sql($firstSlot + $halfHour), 1800], "the guard sees the time, and 30 minutes for the other site");

zz_finish($conn, "Walk-ins");
