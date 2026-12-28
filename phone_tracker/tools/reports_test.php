<?php
/**
 * The numbers of the Reports page and its files (REPORTS.md, report_service.php): periods, visits
 * and people, how requests were answered, visits per day, busiest hours, reasons, and the walks.
 * The sample visits are in March 2031, so nothing else in the database can be counted with them.
 *
 *   ISATU_DATABASE_URL=mysql://root@127.0.0.1:3306/isatu_test php tools/reports_test.php
 */
declare(strict_types=1);

const ZZ = "ZZREP";
require __DIR__ . "/test_kit.php";
require_once dirname(__DIR__) . "/report_service.php";
require_once dirname(__DIR__) . "/activity_service.php";

zz_forget($conn);
$conn->query("DELETE FROM campus_closures WHERE reason = 'ZZ Holiday'");
$conn->query("DELETE FROM audit_logs WHERE created_at BETWEEN '2031-02-01' AND '2031-04-01'");

const IT = "ZZREPIT";
const DEAN = "ZZREPDEAN";
const HUB = "ZZREPHUB";
zz_office($conn, IT, "ZZ IT Office");
zz_office($conn, DEAN, "ZZ Dean's Office");
zz_office($conn, HUB, "ZZ Hub");
zz_office($conn, "ZZREPOLD", "ZZ Old Office");
$conn->query("UPDATE offices SET is_active = 0 WHERE code = 'ZZREPOLD'");
$staff = (int) zz_value($conn, "SELECT id FROM app_users WHERE username = 'zzrep.office.zzrepit'");
$visitor = zz_visitor($conn, "Ana Zz", "zzrep-phone-1");

// Tuesday, March 18, 2031, 5 PM.
$now = new DateTimeImmutable("2031-03-18 17:00:00");
$number = 0;
/** A row as the app or the guard makes it. Times are "11 09:30" in March. */
$row = function (string $office, string $status, array $more = []) use ($conn, $visitor, &$number): int {
    $number++;
    $at = fn (?string $time): ?string => $time === null ? null : "2031-03-{$time}:00";
    foreach (["created_at", "approved_at", "rejected_at", "unanswered_at", "window_closed_at", "checked_in_at", "completed_at", "arrived_at", "scheduled_start_at"] as $key) {
        if (isset($more[$key]) && strlen((string) $more[$key]) === 8) {
            $more[$key] = $at($more[$key]);
        }
    }
    $start = $more["scheduled_start_at"] ?? $more["checked_in_at"] ?? "2031-03-20 09:00:00";
    return zz_insert($conn, "appointments", $more + [
        "registration_code" => "ZZREP-{$number}", "public_token" => hash("sha256", "zzrep{$number}"), "office_code" => $office,
        "visitor_full_name" => "Visitor {$number}", "device_name" => "Phone", "purpose" => "Document Request", "appointment_at" => $start,
        "scheduled_start_at" => $start, "scheduled_end_at" => $start, "visitor_user_id" => $visitor["id"], "status" => $status, "created_at" => "2031-03-01 08:00:00",
    ]);
};
$report = fn (string $period, string $office = "", string $from = "", string $to = "", bool $names = false): array =>
    report_build($conn, report_period($period, $from, $to, $now), $office, $names);
/** Only the test's offices: the database can hold others. */
$offices = fn (array $report): array => array_column(array_filter($report["offices"], fn (array $o): bool => str_starts_with($o["code"], ZZ)), null, "code");

/* ---------- The periods ---------- */

$span = function (array $period): array {
    $short = fn (string $key): string => $period[$key]->format("M j H:i");
    return [$short("start") . " - " . $short("end"), $short("before_start") . " - " . $short("before_end"), $period["before_label"], $period["unit"]];
};
$period = fn (string $key, string $from = "", string $to = "", ?string $at = null): array => $span(report_period($key, $from, $to, $at ? new DateTimeImmutable($at) : $now));
same($period("today"), ["Mar 18 00:00 - Mar 18 17:00", "Mar 11 00:00 - Mar 11 17:00", "last Tuesday", "hour"], "today is compared with the same day last week");
same($period("week"), ["Mar 17 00:00 - Mar 18 17:00", "Mar 10 00:00 - Mar 11 17:00", "the same days last week", "day"], "this week");
same($period("month"), ["Mar 1 00:00 - Mar 18 17:00", "Feb 1 00:00 - Feb 18 17:00", "the same days of February", "day"], "this month");
same($period("last"), ["Feb 1 00:00 - Feb 28 23:59", "Jan 1 00:00 - Jan 31 23:59", "January", "day"], "last month is a whole month");
same($period("quarter"), ["Jan 1 00:00 - Mar 18 17:00", "Oct 1 00:00 - Dec 18 17:00", "the same weeks of last quarter", "week"], "this quarter");
same($period("dates", "2031-03-03", "2031-03-07"), ["Mar 3 00:00 - Mar 7 23:59", "Feb 26 00:00 - Mar 2 23:59", "the 5 days before", "day"], "chosen dates");
same($period("dates", "2031-03-05", "2031-03-05"), ["Mar 5 00:00 - Mar 5 23:59", "Mar 4 00:00 - Mar 4 23:59", "the day before", "hour"], "one chosen day");
same($period("dates", "2031-01-06", "2031-03-18")[3], "week", "more than a month goes by week");
same($period("dates", "2031-03-18", "2031-04-30")[0], "Mar 18 00:00 - Mar 18 17:00", "chosen dates stop now");
same($period("dates", "2031-03-07", "2031-03-03")[0], $period("month")[0], "dates the wrong way round mean this month");
same($period("month", "", "", "2031-03-31 12:00:00")[1], "Feb 1 00:00 - Feb 28 23:59", "the 31st is not compared with days of this month");
same([analytics_date("2031-02-30"), analytics_date("yesterday")], [null, null], "dates that don't exist");

/* ---------- Visits and people ---------- */

// Tuesday 11: booked, 30 minutes, with one adult and one child.
$group = $row(IT, "completed", ["checked_in_at" => "11 09:10", "completed_at" => "11 09:40"]);
foreach ([["Berto Zz", 1], ["Caloy Zz", 0]] as [$name, $adult]) {
    zz_insert($conn, "visit_people", ["appointment_id" => $group, "full_name" => $name, "is_adult" => $adult, "gate_status" => "in", "checked_in_at" => "2031-03-11 09:10:00"]);
}
zz_insert($conn, "visit_people", ["appointment_id" => $group, "full_name" => "Dodo Zz", "is_adult" => 1, "gate_status" => "absent"]);
// Tuesday 11: a walk-in, 20 minutes; one registered by the guard at 7 PM, never checked out properly.
$row(IT, "completed", ["checked_in_at" => "11 10:00", "completed_at" => "11 10:20", "visit_type" => "walk_in", "purpose" => "Technical Support"]);
$row(DEAN, "completed", ["checked_in_at" => "11 19:05", "completed_at" => "12 15:00", "registration_source" => "gate", "visitor_user_id" => null, "purpose" => ""]);
// Wednesday 12: one visit, two offices. In at 1 PM, IT done 1:20, out for now 1:30, back 3 PM, the Hub done 3:30, out at 3:40.
$visit = zz_insert($conn, "visits", ["visitor_user_id" => $visitor["id"], "public_token" => hash("sha256", "zzrepvisit"), "visit_date" => "2031-03-12", "status" => "completed",
    "checked_in_at" => "2031-03-12 13:00:00", "completed_at" => "2031-03-12 15:40:00"]);
$first = $row(IT, "completed", ["visit_id" => $visit, "checked_in_at" => "12 13:00", "completed_at" => "12 13:20", "arrived_at" => "12 13:05"]);
$second = $row(HUB, "completed", ["visit_id" => $visit, "checked_in_at" => "12 13:00", "completed_at" => "12 15:30", "arrived_at" => "12 15:04", "added_by" => "visitor", "visit_type" => "walk_in", "purpose" => "Other"]);
zz_insert($conn, "audit_logs", ["appointment_id" => $first, "action" => "gate.back_in", "entity_type" => "visit", "entity_id" => $visit,
    "details_json" => json_encode(["gate" => "ZZ Gate", "out_since" => "2031-03-12 13:30:00"]), "created_at" => "2031-03-12 15:00:00"]);
// Not a visit: an office taken out of the visit again.
$row(DEAN, "cancelled", ["visit_id" => $visit, "checked_in_at" => "12 13:00"]);
// Today: still inside.
$row(IT, "checked_in", ["checked_in_at" => "18 16:30"]);
// February, for the comparison.
$row(IT, "completed", ["checked_in_at" => "2031-02-11 09:00:00", "completed_at" => "2031-02-11 09:30:00"]);

$march = $report("month");
$now_ = $march["current"];
same($now_["visits"], 6, "each office visited is a visit");
same([$now_["people"], $now_["with_visitors"], $now_["under_18"], $now_["groups"]], [7, 2, 1, 1], "a visitor of two offices is one person, and the people with them count");
same([$now_["booked"], $now_["walkin"], $now_["gate"], $now_["added"]], [3, 1, 1, 1], "how each visit began");
same($now_["average"], 40, "the average of 30, 20 and 70 minutes: without the time out for now, or a visit nobody ended");
same($march["before"]["visits"], 1, "February's visits up to the same day");
$its = $offices($march);
same(array_map(fn (array $o): int => $o["visits"], $its), [IT => 4, DEAN => 1, HUB => 1], "visits of each office, most first, without the office no longer in use");
same([$its[IT]["average"], $its[HUB]["average"], $its[DEAN]["average"]], [23, 30, null], "the time at each office: 30, 20 and 20 minutes, and 30 since they came back");
same($its[HUB]["people"], 1, "people of one office");

$onlyIt = $report("month", strtolower(IT));
same([$onlyIt["office"], $onlyIt["current"]["visits"], $onlyIt["current"]["people"], $onlyIt["current"]["average"], count($onlyIt["offices"])], [IT, 4, 6, 23, 1], "the report of one office");
same($report("month", "NOPE")["office"], "", "an unknown office means all of them");

/* ---------- Requests ---------- */

$row(IT, "approved", ["created_at" => "13 09:00", "approved_at" => "13 09:30", "approved_by_user_id" => $staff]);
// Asked on Friday 14 at 4:30 PM, answered on Monday 17 at 8:30 AM: one working hour.
$row(IT, "rejected", ["created_at" => "14 16:30", "rejected_at" => "17 08:30", "rejected_by_user_id" => $staff]);
$row(DEAN, "unanswered", ["created_at" => "13 09:00", "unanswered_at" => "14 09:00"]);
$row(IT, "window_closed", ["created_at" => "03 09:00", "approved_at" => "03 09:15", "approved_by_user_id" => $staff, "window_closed_at" => "14 11:00"]);
$march = $report("month");
$now_ = $march["current"];
same([$now_["answered"], $now_["expired"], $now_["in_time"], $now_["answer_minutes"]], [3, 1, 75, 35], "answers of 30, 60 and 15 working minutes, and one that expired");
same([$now_["no_show"], $now_["approved"]], [1, 2], "approved, and one of them didn't come");
$its = $offices($march);
same([$its[IT]["in_time"], $its[DEAN]["in_time"], $its[DEAN]["answer_minutes"], $its[HUB]["in_time"]], [100, 0, null, null], "each office's own answers");
$week = $report("week")["current"];
same([$week["answered"], $week["no_show"], $week["approved"]], [1, 0, 0], "only what happened in the period counts");
$closed = $report("dates", "", "2031-03-14", "2031-03-14")["current"];
same([$closed["no_show"], $closed["approved"], $closed["expired"]], [1, 1, 1], "someone approved earlier who didn't come is part of those approved");

/* ---------- Visits per day, busiest hours and reasons ---------- */

zz_insert($conn, "campus_closures", ["starts_at" => "2031-03-13 00:00:00", "ends_at" => "2031-03-13 23:59:59", "all_day" => 1, "reason" => "ZZ Holiday", "message" => ""]);
zz_insert($conn, "campus_closures", ["starts_at" => "2031-03-14 13:00:00", "ends_at" => "2031-03-14 23:59:59", "all_day" => 0, "reason" => "ZZ Holiday", "message" => ""]);
$march = $report("month");
$days = array_column($march["buckets"], null, "label");
same(count($days), 18, "a bar for each day up to today");
same([$days["11"]["visits"], $days["11"]["people"], $days["11"]["booked"], $days["11"]["walkin"], $days["11"]["gate"], $days["11"]["average"]], [3, 5, 1, 1, 1, 25], "the numbers of one day");
same([$days["12"]["visits"], $days["12"]["people"], $days["12"]["added"], $days["12"]["average"]], [2, 1, 1, 70], "a day with one visitor and two offices");
same([$days["13"]["off"], $days["13"]["why"], $days["14"]["off"], $days["15"]["off"], $days["17"]["off"]], [true, "ZZ Holiday", false, true, false], "closed days and weekends, not a half day");
same(array_sum(array_column($march["buckets"], "visits")), $march["current"]["visits"], "the days add up");
$hours = $report("dates", "", "2031-03-11", "2031-03-11")["buckets"];
same([$hours[0]["label"], $hours[count($hours) - 1]["label"], $hours[2]["full"], $hours[2]["visits"]], ["7 AM", "7 PM", "9 AM to 10 AM", 1], "one day goes by hour, up to the last visit");
$weeks = $report("quarter")["buckets"];
same([$weeks[0]["full"], count($weeks), array_sum(array_column($weeks, "visits"))], ["Week of Dec 30", 12, 7], "a quarter goes by week");

$heat = $march["heat"];
same([$heat["first_hour"], count($heat["values"][0]), $heat["values"][1][1], $heat["values"][1][11], $heat["values"][2][5]], [8, 12, 1, 1, 2], "the busiest hours reach 7 PM when somebody came then");
same(array_sum(array_map("array_sum", $heat["values"])), $march["current"]["visits"], "the hours add up");
same([$report("week")["heat"]["first_hour"], count($report("week")["heat"]["values"][0])], [8, 9], "and are 8 AM to 5 PM otherwise");

same(array_map(fn (array $r): array => [$r["name"], $r["visits"]], $march["reasons"]), [["Document Request", 3], ["Technical Support", 1], ["Other", 2]], "reasons, with Other last and an empty one in it");
same((array) $march["reasons"][0]["by"], [IT => 3], "the offices of a reason");
$many = [];
foreach (["A" => 5, "B" => 4, "C" => 3, "D" => 2, "E" => 2, "F" => 1, "G" => 1, "Other" => 1] as $name => $times) {
    $many = array_merge($many, array_fill(0, $times, ["reason" => $name, "office" => IT]));
}
same(array_map(fn (array $r): string => $r["name"] . $r["visits"], report_reasons($many)), ["A5", "B4", "C3", "D2", "E2", "Other3"], "more than six reasons are put together");

/* ---------- Names ---------- */

same(isset($march["list"]), false, "names are not sent unless asked");
$list = $report("month", "", "", "", true)["list"];
same([count($list), $list[0]["visitor"], $list[0]["with"], $list[0]["minutes"], $list[2]["how"], $list[2]["minutes"], $list[5]["out"]], [6, "Visitor 1", 2, 30, "gate", null, null], "the list of visits");
// What a reader checks by hand: the time in plus the length is the time out.
$apart = array_filter($list, fn (array $r): bool => $r["minutes"] !== null && abs((strtotime($r["out"]) - strtotime($r["in"])) / 60 - $r["minutes"]) > 1);
same([count(array_filter(array_column($list, "minutes"), "is_int")), $apart], [4, []], "In and Length lead to Out in every row");
// The second office of the visitor who went out for now started when they came back, at 3 PM.
same(array_column($march["latest"], "in"), ["2031-03-18 16:30:00", "2031-03-12 15:00:00", "2031-03-12 13:00:00", "2031-03-11 19:05:00", "2031-03-11 10:00:00"], "the last five on the page, newest first");
$text = activity_describe(["action" => "report.visit_list", "entity_type" => "report", "entity_id" => "", "details_json" => json_encode(["rows" => 6, "from" => "2031-03-01", "to" => "2031-03-18", "office_code" => IT])]);
same($text[1] ?? "", "Opened the names of 6 visits in Reports (2031-03-01 to 2031-03-18), ZZ IT Office", "Activity keeps who opened the names");

/* ---------- The walks ---------- */

$campus = campus_map_load($conn);
$spot = $campus["gates"] ? [$campus["gates"][0]["latitude"], $campus["gates"][0]["longitude"]] : [10.7161, 122.5667];
$inside = !$campus["configured"] || campus_contains($campus["boundary"], $spot[0], $spot[1]);
if ($inside) {
    $consent = zz_insert($conn, "visitor_consents", ["appointment_id" => $first, "visitor_user_id" => $visitor["id"], "consent_version" => "check", "device_info" => ""]);
    $session = zz_insert($conn, "location_tracking_sessions", ["appointment_id" => $first, "visitor_user_id" => $visitor["id"], "consent_id" => $consent, "client_session_id" => "zzrep-session", "started_at" => "2031-03-12 13:00:00"]);
    foreach (["13:01", "13:03", "13:10", "15:02", "15:05"] as $i => $time) {
        zz_insert($conn, "locations", ["appointment_id" => $first, "tracking_session_id" => $session, "client_event_id" => "zzrep-{$i}", "device_name" => "Phone",
            "latitude" => $spot[0] + $i * 0.000004, "longitude" => $spot[1], "accuracy" => 6, "captured_at" => "2031-03-12 {$time}:00", "recorded_at" => "2031-03-12 {$time}:00"]);
    }
    $map = $report("month")["map"];
    same([$map["summary"]["visits"], $map["summary"]["reached"], $map["summary"]["median_minutes"]], [1, 1, 5.0], "one walk, five minutes from the gate to the first office");
    same([$map["walks"][0]["offices"], $map["walks"][0]["readings"], $map["walks"][0]["accuracy"]], [[IT, HUB], 5, 6], "with every office of the visit, and the readings after coming back");
    same(array_map(fn (array $d): array => [$d["code"], $d["visits"], $d["reached"], $d["median_minutes"]], $map["destinations"]), [[HUB, 1, 1, null], [IT, 1, 1, 5.0]], "the second office has no time from the gate");
    $hub = $report("month", HUB)["map"];
    same([$hub["summary"]["visits"], $hub["summary"]["reached"], $hub["summary"]["median_minutes"]], [1, 1, null], "the walk is on the map of the second office too");
    same($report("month", DEAN)["map"]["summary"]["visits"], 0, "but not on another office's");
}

// The medians of a busy quarter are counted, not kept number by number (WALKS_BATCH).
$numbers = [4, 9.5, 4, 12, 3, 9.5, 20, 7];
$tally = [];
foreach ($numbers as $number) {
    $tally[(string) $number] = ($tally[(string) $number] ?? 0) + 1;
}
same([walks_tally_median($tally), walks_median($numbers)], [8.25, 8.25], "the median of counted numbers");
unset($tally["20"]);
same([walks_tally_median($tally), walks_tally_median(["5" => 1]), walks_tally_median([])], [7.0, 5.0, null], "of an odd number of them, one, and none");

$conn->query("DELETE FROM campus_closures WHERE reason = 'ZZ Holiday'");
zz_finish($conn, "Reports");
