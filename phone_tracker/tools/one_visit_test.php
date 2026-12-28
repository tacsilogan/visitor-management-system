<?php
/**
 * Checks "one visit, many offices" (ONE_VISIT.md) on the database: going on to other offices with
 * no new pass, Receive, Undo, Meeting done, the other site, out for now, and what offices and the
 * guard see. It uses throwaway offices and visitors that it removes again.
 *
 *   php phone_tracker/tools/one_visit_test.php
 *
 * Exits with 1 and lists what failed when a check does not hold.
 */
declare(strict_types=1);

const ZZ = "ZZONEV";
require __DIR__ . "/test_kit.php";
require_once dirname(__DIR__) . "/account_removal_service.php";
require_once dirname(__DIR__) . "/activity_service.php";

zz_forget($conn);

const IT = "ZZONEVIT";
const DEAN = "ZZONEVDEAN";
const HUB = "ZZONEVHUB";
const CASH = "ZZONEVCASH";
zz_office($conn, IT, "ZZ IT Office", "ZZ New");
zz_office($conn, DEAN, "ZZ Dean's Office", "ZZ New");
zz_office($conn, HUB, "ZZ Hub", "ZZ New", 3);
zz_office($conn, CASH, "ZZ Cashier Office", "ZZ Old");
$guard = zz_insert($conn, "app_users", ["username" => "zzonev.guard", "password_hash" => "x", "role" => "security", "display_name" => "ZZ Guard"]);
$staff = fn (string $office): int => (int) zz_value($conn, "SELECT id FROM app_users WHERE username = 'zzonev.office." . strtolower($office) . "'");
$newGate = ["name" => "ZZ New Gate", "site" => "ZZ New", "use" => "both"];
$oldGate = ["name" => "ZZ Old Gate", "site" => "ZZ Old", "use" => "both"];
$sql = fn (int $time): string => date("Y-m-d H:i:s", $time);
$clock = fn (int $time): string => date("g:i A", $time);
$slotNow = intdiv(time(), 1800) * 1800;
$first = time() - $slotNow <= 900 ? $slotNow : $slotNow + 1800;
$now = fn (int $minutes = 0): DateTimeImmutable => new DateTimeImmutable($minutes === 0 ? "now" : "+{$minutes} minutes");

$walkIn = fn (array $user, string $office): int => mobile_create_appointment($conn, $user, [
    "visit_type" => "walk_in", "office_code" => $office, "purpose" => "Technical Support", "subject" => "Papers",
    "location_consent" => ["granted" => true, "version" => "7"],
])["id"];
$booking = fn (array $user, string $office, int $start): int => mobile_create_appointment($conn, $user, [
    "visit_type" => "appointment", "office_code" => $office, "purpose" => "Academic Concern", "subject" => "Grades",
    "scheduled_start_at" => $sql($start), "location_consent" => ["granted" => true, "version" => "7"],
])["id"];
/** The guard's scan of a single pass, as in scan_appointment.php. */
$scan = function (int $id, ?array $gate = null) use ($conn, $guard, $newGate): array {
    $code = (string) zz_value($conn, "SELECT office_code FROM appointments WHERE id = {$id}");
    $conn->begin_transaction();
    office_times_lock($conn, [$code]);
    $conn->query("UPDATE appointments SET status = 'checked_in', checked_in_at = NOW(), checked_in_by_user_id = {$guard},
        scheduled_end_at = IF(visit_type = 'walk_in', DATE_ADD(NOW(), INTERVAL 4 HOUR), scheduled_end_at) WHERE id = {$id}");
    walk_in_checked_in($conn, [$id], new DateTimeImmutable("now"), false);
    $conn->commit();
    gate_pass_record($conn, $id, null, "check_in", $gate ?? $newGate, $guard);
    return visit_join_today($conn, $id, $guard, new DateTimeImmutable("now"));
};
$flow = fn (int $id): array => visit_flow(visit_inside($conn, $id)["stops"], new DateTimeImmutable("now"));
/** "IT here, DEAN way" */
$where = function (int $id) use ($conn): string {
    $entry = visit_inside($conn, $id);
    $stops = $entry ? visit_flow($entry["stops"], new DateTimeImmutable("now"))["stops"] : [];
    return implode(", ", array_map(fn (array $s): string => substr($s["office_code"], 6) . " " . $s["state"], $stops));
};
$line = function (int $id, string $office) use ($flow): string {
    $all = $flow($id);
    foreach ($all["stops"] as $stop) {
        if ($stop["office_code"] === $office) {
            return visit_stop_line($stop, $all, new DateTimeImmutable("now"));
        }
    }
    return "";
};
$told = fn (int $user, string $type): int => (int) zz_value($conn, "SELECT COUNT(*) FROM app_notifications WHERE recipient_user_id = {$user} AND notification_type = '{$type}'");
$visitor = fn (int $n): array => zz_visitor($conn, "Visitor{$n} Zz", "zzonev-{$n}");

/* ---------- With the app: another office, no new pass ---------- */

$juan = $visitor(1);
$it = $walkIn($juan, IT);
$token = (string) zz_value($conn, "SELECT public_token FROM appointments WHERE id = {$it}");
$number = (string) zz_value($conn, "SELECT registration_code FROM appointments WHERE id = {$it}");
$scan($it);
same($where($it), "IT way", "after the gate: on the way to the first office");
$received = visit_receive($conn, $it, IT, $staff(IT));
same([$where($it), $received["done"]], ["IT here", null], "the office receives them");
same($line($it, IT), "Since " . $clock(time()), "since when");
$choices = visit_choices($conn, visit_inside($conn, $it), DEAN, null, $now(), true);
same(array_column($choices["choices"], "how"), $first === $slotNow ? ["go", "later"] : ["go", "wait", "later"], "the choices for a free office");
if ($first === $slotNow) {
    same($choices["choices"][0]["title"], "Go now", "free now");
    same($choices["choices"][0]["note"], "Free now. Kept for you until " . $clock(time() + 900) . ".", "for how long the time is kept");
}
$add = visit_add_office($conn, $it, ["office_code" => DEAN, "how" => "go", "purpose" => "Academic Concern"], ["by" => "visitor", "user_id" => $juan["id"]]);
same($where($it), "IT here, DEAN way", "the next office joins the same visit");
same((int) zz_value($conn, "SELECT COUNT(*) FROM visits WHERE visitor_user_id = {$juan["id"]}"), 1, "one visit");
same(zz_value($conn, "SELECT visit_code FROM visits WHERE visitor_user_id = {$juan["id"]}"), $number, "with the number it had");
same(visit_for_appointment($conn, (int) zz_value($conn, "SELECT id FROM appointments WHERE public_token = '{$token}'"))["status"], "checked_in", "the QR code they showed still opens it");
same($told($staff(DEAN), "walk_in_created"), 1, "the next office knows they are coming");
same(walk_in_offer($conn, DEAN, "x", null, $now())["start"], $sql($first + 1800), "and their time there is taken");
same(zz_throws(fn () => visit_add_office($conn, $it, ["office_code" => DEAN, "how" => "go"], ["by" => "visitor", "user_id" => $juan["id"]])), "ZZ Dean's Office is already in this visit.", "the same office twice");
$third = visit_add_office($conn, $it, ["office_code" => HUB, "how" => "go", "purpose" => "Other"], ["by" => "visitor", "user_id" => $juan["id"]]);
same([$where($it), $third["line"]], ["IT here, DEAN way, HUB way", "After the ZZ Dean's Office"], "a third office waits for the one before it");
same(zz_value($conn, "SELECT time_start_at FROM appointments WHERE id = {$third["appointment_id"]}"), null, "and keeps no time yet");
arrival_record($conn, $add["appointment_id"], $juan["id"], "visitor", null, null, 8);
same($where($it), "IT done, DEAN here, HUB way", "I'm here at the next office ends the one before it");
same(zz_value($conn, "SELECT done_how FROM appointments WHERE id = {$it}"), "next:" . DEAN, "and says why");
$done = visit_meeting_done($conn, $add["appointment_id"], DEAN, $staff(DEAN));
same($where($it), "IT done, DEAN done, HUB way", "Meeting done");
same(zz_value($conn, "SELECT time_start_at FROM appointments WHERE id = {$third["appointment_id"]}"), $sql($first), "now the third office keeps a time");
same($told($juan["id"], "visit.next_time"), 1, "and the visitor is told");
visit_remove_office($conn, $third["appointment_id"], $juan["id"]);
same([$where($it), walk_in_offer($conn, HUB, "x", null, $now())["start"]], ["IT done, DEAN done, HUB gone", $sql($first)], "an office can be taken out, and its time opens");
$free = array_values(array_filter(visit_inside_for_guard($conn, $newGate, $now()), fn (array $e): bool => $e["id"] === $it))[0];
same([$free["group"], $free["line"]], ["free", "Last at the ZZ Dean's Office, " . $clock(time())], "no office left: the guard sees them in their own group");
gate_checkout($conn, $it, $guard, "guard");
same([visit_inside($conn, $it), zz_value($conn, "SELECT status FROM visits WHERE visitor_user_id = {$juan["id"]}")], [null, "completed"], "the visit ends at the gate");

/* ---------- No phone: the staff do every tap ---------- */

$lola = gate_register_visitor($conn, $guard, [
    "full_name" => "Lola Zz", "office_code" => IT, "purpose" => "Technical Support", "id_type" => "Senior Citizen ID", "consent" => true,
    "people" => [["full_name" => "Paolo Zz", "is_adult" => false]],
], null, $newGate)["appointment_id"];
gate_pass_record($conn, $lola, null, "check_in", $newGate, $guard);
visit_receive($conn, $lola, IT, $staff(IT));
$sent = visit_add_office($conn, $lola, ["office_code" => CASH, "how" => "go", "subject" => ""], ["by" => "office", "user_id" => $staff(IT), "office_code" => IT]);
$row = zz_row($conn, "SELECT * FROM appointments WHERE id = {$sent["appointment_id"]}");
same([$row["subject"], $row["purpose"], $row["registration_source"], $row["added_by"], $row["added_by_office"]], ["Sent by the ZZ IT Office", "Technical Support", "gate", "office", IT], "the office sends her on, for the reason she came");
same(strtotime($row["time_kept_until"]) - max(time(), $first) > 29 * 60, true, "30 minutes for the other site");
$inside = array_values(array_filter(visit_inside_for_office($conn, CASH, $now()), fn (array $e): bool => $e["id"] === $lola))[0];
same([$inside["name"], $inside["people_count"], $inside["expected"], $inside["here"]], ["Lola Zz", 2, true, false], "the other office sees her name and that they are two");
same(array_intersect(["latitude", "longitude", "contact_number", "stops"], array_keys($inside)), [], "but not where she is or how to call her");
$list = fn (array $gate, int $id): array => array_values(array_filter(visit_inside_for_guard($conn, $gate, new DateTimeImmutable("now")), fn (array $e): bool => $e["id"] === $id))[0];
same([$list($newGate, $lola)["group"], $list($newGate, $lola)["line"], $list($newGate, $lola)["with"][0]["name"]], ["crossing", "To the ZZ Cashier Office", "Paolo Zz"], "the guard sees she goes to the other site");
$campus = presence_campus($conn);
gate_pass_record($conn, $lola, visit_inside($conn, $lola)["visit_id"], "let_through", $newGate, $guard);
visit_left_site($conn, $lola, $now());
same([$where($lola), zz_value($conn, "SELECT done_how FROM appointments WHERE id = {$lola}")], ["IT done, CASH way", "gate"], "let through: the office she left is done");
same($list($oldGate, $lola)["group"], "coming", "the other gate expects her");
gate_pass_record($conn, $lola, visit_inside($conn, $lola)["visit_id"], "let_in", $oldGate, $guard);
visit_receive($conn, $lola, CASH, $staff(CASH));
same($where($lola), "IT done, CASH here", "received at the other site");
same(monitor_visitor($conn, $lola)["location_state"], "not_tracked", "a visitor without the app is never tracked, also with more offices");
$cash = $sent["appointment_id"];
visit_meeting_done($conn, $cash, CASH, $staff(CASH));
gate_checkout($conn, $lola, $guard, "guard");

/* ---------- Just shows up, and the wrong person ---------- */

$ben = $visitor(2);
$benId = $walkIn($ben, IT);
$scan($benId);
visit_receive($conn, $benId, IT, $staff(IT));
$wrong = visit_receive($conn, $benId, HUB, $staff(HUB));
same([$where($benId), $wrong["done"]], ["IT done, HUB here", "ZZ IT Office"], "someone who walks in from inside is received by name");
same(zz_throws(fn () => visit_receive($conn, $benId, HUB, $staff(HUB))), "Visitor2 is already here.", "twice");
same(zz_throws(fn () => visit_undo($conn, $wrong["undo_id"], $staff(IT))), "It is too late to undo this.", "only the one who tapped can undo");
visit_undo($conn, $wrong["undo_id"], $staff(HUB));
same($where($benId), "IT here", "Undo puts everything back");
same(zz_throws(fn () => visit_undo($conn, $wrong["undo_id"], $staff(HUB))), "It is too late to undo this.", "once");
$doneIt = visit_meeting_done($conn, $benId, IT, $staff(IT));
visit_undo($conn, $doneIt["undo_id"], $staff(IT));
same($where($benId), "IT here", "Meeting done can be taken back too");
$sentBen = visit_add_office($conn, $benId, ["office_code" => DEAN, "how" => "go"], ["by" => "office", "user_id" => $staff(IT), "office_code" => IT]);
visit_receive($conn, $benId, DEAN, $staff(DEAN));
same(zz_throws(fn () => visit_undo($conn, $sentBen["undo_id"], $staff(IT))), "The visit has changed since, so this can't be undone.", "not after something else happened");
same((int) zz_value($conn, "SELECT COUNT(*) FROM audit_logs WHERE action = 'visit.undone' AND actor_user_id IN ({$staff(IT)}, {$staff(HUB)})"), 2, "every undo is in Activity");
$stranger = $visitor(3);
same(visit_running_for($conn, $stranger["id"]), null, "someone who never passed the gate isn't on any list");
$waiting = $walkIn($stranger, HUB);
same(zz_throws(fn () => visit_receive($conn, $waiting, HUB, $staff(HUB))), "This visitor is not inside any more. Refresh the page.", "and can't be received");
gate_checkout($conn, $benId, $guard, "guard");

/* ---------- Full, later today ---------- */

$mia = $visitor(4);
$miaId = $walkIn($mia, HUB);
$scan($miaId);
visit_receive($conn, $miaId, HUB, $staff(HUB));
$other = $visitor(5);
$otherId = $walkIn($other, IT);
$full = visit_choices($conn, visit_inside($conn, $miaId), IT, null, $now(), true);
same([$full["choices"][0]["title"], array_column($full["choices"], "how")], ["Next free time, " . $clock($first + 1800), ["go", "wait", "later"]], "a full office");
visit_add_office($conn, $miaId, ["office_code" => IT, "how" => "wait"], ["by" => "visitor", "user_id" => $mia["id"]]);
same($line($miaId, IT), "No set time", "go now and wait");
$laterStart = $first + 4 * 3600;
$later = visit_add_office($conn, $miaId, ["office_code" => DEAN, "how" => "later", "start" => $sql($laterStart)], ["by" => "visitor", "user_id" => $mia["id"]]);
same([$later["state"], $later["line"]], ["ask", $clock($laterStart) . ", waiting for the office"], "later today needs the office's yes");
same(visit_status_for_approval($conn, $later["appointment_id"]), "checked_in", "once approved it is in the same visit, with no other scan");
$conn->query("UPDATE appointments SET status = 'checked_in', checked_in_at = NOW() WHERE id = {$later["appointment_id"]}");
same($where($miaId), "HUB here, IT way, DEAN booked", "approved");
same(zz_throws(fn () => visit_add_office($conn, $miaId, ["office_code" => CASH, "how" => "later", "start" => $sql(time() - 60)], ["by" => "visitor", "user_id" => $mia["id"]])), "That time was just taken. Choose another one.", "a time that isn't free");

/* ---------- Out for lunch ---------- */

$out = visit_out_for_now($conn, $miaId, $newGate, $guard);
same([$out["later_label"], $where($miaId)], ["ZZ Dean's Office", "HUB done, IT way, DEAN booked"], "out for now");
$row = $list($newGate, $miaId);
same([$row["group"], $row["line"]], ["out", "Back for " . $clock($laterStart)], "the guard sees when they come back");
same(array_filter(visit_inside_for_office($conn, DEAN, $now()), fn (array $e): bool => $e["id"] === $miaId), [], "offices don't see them as inside");
same(zz_throws(fn () => visit_receive($conn, $miaId, DEAN, $staff(DEAN))), "Visitor4 is out for now. The guard lets them in first.", "they pass the guard first");
$refused = (string) zz_throws(fn () => account_remove_own($conn, $mia["id"]));
same(str_contains($refused, "Your visit today is still open, because you have an office to go back to. Cancel that office,"), true, "deleting their account waits for that office: " . $refused);
$scanAgain = gate_scan_on_campus($conn, $miaId, [], $newGate);
same($scanAgain["action"], "already_checked_in", "a scan right after the first one is a repeat");
$conn->query("UPDATE visits SET checked_in_at = NOW() - INTERVAL 2 HOUR WHERE id = {$later["visit_id"]}");
$scanAgain = gate_scan_on_campus($conn, $miaId, [], $newGate);
same([$scanAgain["action"], $scanAgain["later"]["office_label"]], ["welcome_back", "ZZ Dean's Office"], "the scan on the way back");
visit_back_in($conn, $miaId, $newGate, $guard);
same([visit_inside($conn, $miaId)["paused_at"], $where($miaId)], [null, "HUB done, IT way, DEAN booked"], "the same visit goes on");
$timesOut = visit_times_out($conn, $sql(time() - 3600), $miaId);
same([array_keys($timesOut), count($timesOut[$later["visit_id"]] ?? [])], [[$later["visit_id"]], 1], "the time they were out is known, so what the phone sends about it later isn't stored");
$leaving = gate_scan_on_campus($conn, $miaId, [], $newGate);
same([$leaving["action"], $leaving["checkout"]["later"]["at"]], ["checkout_ready", $sql($laterStart)], "going out again: out for now is offered");
$conn->query("INSERT INTO visitor_presence (appointment_id, state, outside_since, outside_readings) VALUES ({$miaId}, 'outside', NOW() - INTERVAL 10 MINUTE, 9)");
refresh_presence_exits($conn);
same(visit_inside($conn, $miaId)["paused_at"] !== null, true, "leaving with no scan keeps the visit for the later office");
refresh_presence_exits($conn);
same(visit_inside($conn, $miaId) !== null, true, "and it stays");
same([visit_left_campus($conn, $miaId, $sql(time() - 600)), visit_inside($conn, $miaId) !== null], [false, true], "also when the phone reports it once more");
$conn->query("UPDATE appointments SET scheduled_start_at = NOW() - INTERVAL 2 HOUR, scheduled_end_at = NOW() - INTERVAL 1 HOUR WHERE id = {$later["appointment_id"]}");
refresh_appointment_stop_time_states($conn);
same(zz_value($conn, "SELECT status FROM appointments WHERE id = {$later["appointment_id"]}"), "window_closed", "not back in time: that visit was missed, not completed");
$pausedAt = (string) zz_value($conn, "SELECT paused_at FROM visits WHERE id = {$later["visit_id"]}");
refresh_paused_visits($conn);
same(zz_value($conn, "SELECT completed_at FROM visits WHERE id = {$later["visit_id"]}"), $pausedAt, "the visit ended when they went out");
same(zz_value($conn, "SELECT status FROM appointments WHERE visit_id = {$later["visit_id"]} AND office_code = '" . IT . "'"), "cancelled", "an office added inside and never reached isn't counted as visited");

/* ---------- Two bookings on one day: one scan ---------- */

$nina = $visitor(6);
$soon = $slotNow + 1800;
$one = $booking($nina, HUB, $soon);
$two = $booking($nina, CASH, $soon + 3 * 3600);
$three = $booking($nina, DEAN, $soon + 4 * 3600);
$conn->query("UPDATE appointments SET status = 'approved' WHERE id IN ({$one}, {$two})");
$tomorrow = $booking($nina, HUB, strtotime("tomorrow 9:00"));
$conn->query("UPDATE appointments SET status = 'approved' WHERE id = {$tomorrow}");
$joined = $scan($one);
same($joined, [$clock($soon + 3 * 3600) . ", ZZ Cashier Office", $clock($soon + 4 * 3600) . ", ZZ Dean's Office"], "today's other bookings join the visit at the first scan");
same([$where($one), zz_value($conn, "SELECT visit_id FROM appointments WHERE id = {$tomorrow}")], ["HUB way, CASH booked, DEAN ask", null], "one approved, one still waiting, and tomorrow's stays apart");
gate_checkout($conn, $one, $guard, "scan");
same(array_column($conn->query("SELECT status FROM appointments WHERE id IN ({$one}, {$two}, {$three}) ORDER BY id")->fetch_all(MYSQLI_ASSOC), "status"), ["completed", "cancelled", "cancelled"], "going home cancels what was for later");

/* ---------- Leaving without a scan, with nothing left today ---------- */

$omar = $visitor(7);
$only = $booking($omar, HUB, $soon);
$conn->query("UPDATE appointments SET status = 'approved' WHERE id = {$only}");
$scan($only);
visit_receive($conn, $only, HUB, $staff(HUB));
same([visit_left_campus($conn, $only, $sql(time() - 600)), visit_inside($conn, $only)], [true, null], "someone who has been to their only office has left: the visit ends");

/* ---------- In words, for the Admin's Activity ---------- */

$words = function (string $action, int $appointmentId, ?int $visitId, array $details) use ($conn, $guard): array {
    visit_audit($conn, $guard, $appointmentId, $action, $visitId, $details);
    $entry = zz_row($conn, "SELECT g.*, a.visitor_full_name FROM audit_logs g JOIN appointments a ON a.id = g.appointment_id WHERE g.id = {$conn->insert_id}");
    return [activity_describe($entry)[1], $entry["entity_type"], activity_category($action, $guard)];
};
$pass = ["gate" => "ZZ Old Gate", "site" => "ZZ Old", "next_office_code" => HUB];
same($words("gate.let_through", $one, 7, $pass), ["Let Visitor6 Zz through at the ZZ Old Gate, on the way to ZZ Hub", "visit", "gate"], "let through, in Activity");
same($words("gate.let_in", $one, null, $pass), ["Let Visitor6 Zz in at the ZZ Old Gate, on the way to ZZ Hub", "appointment", "gate"], "let in, also for a visit to one office");

zz_finish($conn, "One visit, many offices");
