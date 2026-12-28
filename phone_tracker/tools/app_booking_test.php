<?php
/**
 * Checks what the visitor app gets for its booking steps and for "Add an office"
 * (PEOPLE_AND_WALKINS.md, ONE_VISIT.md): the walk-in offer, the free days and times, the visit on
 * campus now, and requests made while inside. It uses throwaway offices and visitors that it
 * removes again.
 *
 *   php phone_tracker/tools/app_booking_test.php
 *
 * Exits with 1 and lists what failed when a check does not hold.
 */
declare(strict_types=1);

const ZZ = "ZZAPPB";
require __DIR__ . "/test_kit.php";
require_once dirname(__DIR__) . "/arrival_service.php";
require_once dirname(__DIR__) . "/gate_pass_service.php";

zz_forget($conn);

const IT = "ZZAPPBIT";
const DEAN = "ZZAPPBDEAN";
const CASH = "ZZAPPBCASH";
zz_office($conn, IT, "ZB IT Office", "ZZ New");
zz_office($conn, DEAN, "ZB Dean's Office", "ZZ New");
zz_office($conn, CASH, "ZB Cashier Office", "ZZ Old", 3);
$guard = zz_insert($conn, "app_users", ["username" => "zzappb.guard", "password_hash" => "x", "role" => "security", "display_name" => "ZZ Guard"]);
$staff = fn (string $office): int => (int) zz_value($conn, "SELECT id FROM app_users WHERE username = 'zzappb.office." . strtolower($office) . "'");
$gate = ["name" => "ZZ New Gate", "site" => "ZZ New", "use" => "both"];
$sql = fn (int $time): string => date("Y-m-d H:i:s", $time);
$clock = fn (int $time): string => date("g:i A", $time);
$slotNow = intdiv(time(), 1800) * 1800;
// With less than half of the current time left, the first time is the next one.
$first = time() - $slotNow <= 900 ? $slotNow : $slotNow + 1800;
$now = fn (): DateTimeImmutable => new DateTimeImmutable("now");
$consent = ["location_consent" => ["granted" => true, "version" => "7"]];
$ask = fn (array $user, string $office, string $type, ?int $start = null, array $more = []): array => mobile_create_appointment($conn, $user, $more + $consent + [
    "visit_type" => $type, "office_code" => $office, "purpose" => "Office Transaction", "subject" => "Papers", "scheduled_start_at" => $start ? $sql($start) : "",
]);
$trip = fn (array $user, string $type, array $stops): array => mobile_create_visit($conn, $user, $consent + ["visit_type" => $type, "stops" => array_map(
    fn (array $stop): array => ["office_code" => $stop[0], "purpose" => "Office Transaction", "subject" => "Papers", "scheduled_start_at" => isset($stop[1]) ? $sql($stop[1]) : ""], $stops
)]);
/** The guard's scan of a single pass, as in scan_appointment.php. */
$scan = function (int $id) use ($conn, $guard, $gate): array {
    $code = (string) zz_value($conn, "SELECT office_code FROM appointments WHERE id = {$id}");
    $conn->begin_transaction();
    office_times_lock($conn, [$code]);
    $conn->query("UPDATE appointments SET status = 'checked_in', checked_in_at = NOW(), checked_in_by_user_id = {$guard},
        scheduled_end_at = IF(visit_type = 'walk_in', DATE_ADD(NOW(), INTERVAL 4 HOUR), scheduled_end_at) WHERE id = {$id}");
    walk_in_checked_in($conn, [$id], new DateTimeImmutable("now"), false);
    $conn->commit();
    gate_pass_record($conn, $id, null, "check_in", $gate, $guard);
    return visit_join_today($conn, $id, $guard, new DateTimeImmutable("now"));
};
$options = fn (array $user, string $office, ?array $person = null): array => mobile_booking_options($conn, $user, $office, $person, $now());
$running = fn (array $user): ?array => mobile_running_visit($conn, $user["id"], $now());
$states = fn (?array $visit): string => $visit ? implode(", ", array_map(fn (array $o): string => substr($o["office"]["code"], 6) . " " . $o["state"], $visit["offices"])) : "none";

/* ---------- The "When" step ---------- */

$juan = zz_visitor($conn, "Juan Zz", "zzappb-1");
$ana = zz_visitor($conn, "Ana Zz", "zzappb-2");
$today = $options($juan, IT);
same([$today["walk_in"]["start"], $today["walk_in"]["blocked"], $today["walk_in"]["why"]], [$sql($first), null, ""], "a walk-in gets the next free time");
same(abs(strtotime($today["walk_in"]["kept_until"]) - time() - 900) < 5, true, "and has 15 minutes to reach the gate");
same([count($today["days"]), $today["days"][0]["date"], $today["next_today"]], [181, date("Y-m-d"), $sql($slotNow + 1800)], "the days that can be booked, from today");
same($today["booking_blocked"], null, "nothing stops a booking");
$free = $today["days"][0]["free"];
$anaPass = $ask($ana, IT, "walk_in");
$after = $options($juan, IT);
same($after["walk_in"]["start"], $sql($first + 1800), "Ana's walk-in took that time, so Juan gets the one after it");
same($after["days"][0]["free"], $free - ($first > time() ? 1 : 0), "and it is not free for a booking either");
same([$options($ana, IT)["walk_in"]["blocked"], $options($ana, DEAN)["walk_in"]["start"]], ["You already have a walk-in at the ZB IT Office. Use it or cancel it first.", null], "one walk-in at a time");
mobile_cancel_appointment($conn, $anaPass["id"], $ana["id"], "");
$again = $options($ana, IT)["walk_in"];
same([$again["blocked"], $again["after_scan"], $again["start"]], [null, true, null], "after an unused one: a time only at the gate");

$zeny = office_person_save($conn, IT, 0, ["name" => "Zeny Zz", "position" => "Head", "days" => [1, 2, 3, 4, 5, 6, 7], "start_time" => "00:00", "end_time" => "23:30", "shown" => true, "agreed" => true], $staff(IT));
$person = office_person_load($conn, $zeny);
$tomorrow = date("Y-m-d", strtotime("tomorrow"));
$conn->query("UPDATE office_people SET days = '" . date("N", strtotime("tomorrow")) . "' WHERE id = {$zeny}");
$oneDay = office_person_load($conn, $zeny);
$with = $options($juan, IT, $oneDay);
same([$with["days"][0]["why"], $with["days"][1]["why"], $with["days"][1]["free"] > 0], ["Not in", "", true], "the days of a person");
same([$with["walk_in"]["blocked"] !== null, $with["walk_in"]["person_blocked"]], [true, true], "not in today: only the person is the reason");
$conn->query("UPDATE office_people SET days = '1,2,3,4,5,6,7' WHERE id = {$zeny}");
$person = office_person_load($conn, $zeny);
$ask($ana, IT, "appointment", strtotime("{$tomorrow} 09:00"), ["person_id" => $zeny]);
$times = fn (?array $who): array => array_column(mobile_day_times(office_times_load($conn, IT, $now()->modify("+1 day"), $now()->modify("+1 day")), $tomorrow, $who, $now()), "free", "start");
same([$times($person)["{$tomorrow} 09:00:00"], $times($person)["{$tomorrow} 09:30:00"], count($times($person))], [false, true, 47], "a taken time is still in the list, marked taken");
same(zz_throws(fn () => $ask($juan, IT, "appointment", strtotime("{$tomorrow} 09:00"))) !== null, true, "and can't be booked again");

/* ---------- Two trips on one day ---------- */

$ben = zz_visitor($conn, "Ben Zz", "zzappb-3");
$trip($ben, "appointment", [[DEAN, strtotime("{$tomorrow} 09:00")], [CASH, strtotime("{$tomorrow} 10:00")]]);
same(zz_throws(fn () => $trip($ben, "appointment", [[IT, strtotime("{$tomorrow} 13:00")], [CASH, strtotime("{$tomorrow} 14:00")]])), null, "a second trip on the same day");
$ask($ben, DEAN, "appointment", strtotime("{$tomorrow} 15:00"));
same($options($ben, IT)["booking_blocked"], "You have 3 bookings waiting for an answer. Wait for one, or cancel one first.", "three waiting requests are the limit");

/* ---------- On campus ---------- */

same($running($juan), null, "nobody is inside yet");
$it = $ask($juan, IT, "walk_in")["id"];
$scan($it);
$visit = $running($juan);
same([$states($visit), $visit["appointment_id"], $visit["visit_id"], $visit["can_add"], $visit["next_id"]], ["IT way", $it, null, true, $it], "after the gate");
same($visit["offices"][0]["can_remove"], false, "the only office can't be removed");
visit_receive($conn, $it, IT, $staff(IT));
same([$states($running($juan)), $running($juan)["here_id"]], ["IT here", $it], "at the office");

// The app of today (0.16.0) books a walk-in or a time while inside: it joins the visit.
$dean = $ask($juan, DEAN, "walk_in");
$visit = $running($juan);
same([$dean["status"], $states($visit), $dean["qr_pass"]], ["checked_in", "IT here, DEAN way", null], "a walk-in made inside is one more office, with no new pass");
same([$visit["offices"][1]["can_remove"], $visit["offices"][1]["past_gate"], $visit["visit_id"] > 0], [true, false, true], "what can be done with it");
$later = $ask($juan, CASH, "appointment", $slotNow + 3 * 3600);
$visit = $running($juan);
same([$later["status"], $states($visit), $visit["later_id"]], ["pending_approval", "IT here, DEAN way, CASH ask", $later["id"]], "a time for later today joins too, and waits for the office");
same([$visit["offices"][2]["site"], $visit["offices"][2]["past_gate"]], ["ZZ Old", true], "it is past the gate");
$other = $ask($juan, IT, "appointment", strtotime("{$tomorrow} 11:00"));
same([$other["visit"], $states($running($juan))], [null, "IT here, DEAN way, CASH ask"], "a booking for another day stays on its own");
same(zz_throws(fn () => $trip($juan, "walk_in", [[IT], [DEAN]])), "You're on campus now. Add one office at a time, and it joins this visit.", "a whole trip while inside");

$payload = mobile_visit_payload($conn, mobile_owned_visit($conn, $visit["visit_id"], $juan["id"]));
same([$payload["current_stop_id"], $payload["here_stop_id"], $payload["next_stop_id"], $payload["can_add"], $payload["paused_at"]], [$it, $it, $dean["id"], true, null], "the visit's own screen");
same(array_column($payload["stops"], "state"), ["here", "way", "ask"], "with each office's state");

// "Is your meeting over?" Yes: the next office keeps its time from now.
$conn->begin_transaction();
$conn->query("UPDATE appointments SET time_start_at = NULL, time_end_at = NULL, time_kept_until = NULL, time_lost_at = NULL WHERE id = {$dean["id"]}");
visit_move_on($conn, $visit["visit_id"], $now());
same($running($juan)["offices"][1]["walk_in_time"]["start"], null, "no time while they are still at the office");
visit_move_on($conn, $visit["visit_id"], $now(), leaving: true);
$conn->commit();
same([$running($juan)["offices"][1]["walk_in_time"]["start"], $states($running($juan))], [$sql($first), "IT here, DEAN way, CASH ask"], "a time once the visitor says the meeting is over; the office still ends it");

/* ---------- Out for now ---------- */

visit_out_for_now($conn, $it, $gate, $guard);
$visit = $running($juan);
same([$visit["paused_at"] !== null, $visit["can_add"], str_contains($visit["qr_payload"], "token=")], [true, false, true], "out for now: the same pass, and nothing to add");
same(zz_throws(fn () => $ask($juan, IT, "walk_in")), "You're out for now. Show your pass at the gate first.", "no walk-in before the gate");
$extra = $ask($juan, IT, "appointment", $slotNow + 4 * 3600);
same($extra["visit"], null, "a booking made outside is on its own");
visit_back_in($conn, $it, $gate, $guard);
same($states($running($juan)), "IT done, DEAN way, CASH ask, IT ask", "and joins at the scan on the way back in");

zz_finish($conn, "The app's booking steps and running visit");
