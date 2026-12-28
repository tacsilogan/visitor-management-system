<?php
/*
 * The numbers of the Reports page and of its files (REPORTS.md): one report per part (summary,
 * visits per day, offices, reasons, busiest hours, walking routes, list of visits), for a period
 * and, optionally, one office. admin_report.php sends them; reports.js draws them.
 *
 * A "visit" here is one office visited, as everywhere on the Admin dashboard. "People" counts each
 * person who came in by the gate once, however many offices they went to (ONE_VISIT.md).
 */

require_once __DIR__ . "/appointment_offices.php";
require_once __DIR__ . "/analytics_period.php";
require_once __DIR__ . "/admin_service.php";
require_once __DIR__ . "/visit_people_service.php";
require_once __DIR__ . "/one_visit_service.php";
require_once __DIR__ . "/route_walks_service.php";

// A visit longer than this was never checked out properly, so its length isn't used.
const REPORT_LONGEST_MINUTES = 600;
// The busiest hours always show 8 AM to 5 PM, and more when somebody came earlier or later.
const REPORT_FIRST_HOUR = 8;
const REPORT_LAST_HOUR = 16;
// More reasons than this are put together as "Other".
const REPORT_REASONS = 6;
// The visits shown on the page itself; the file has them all.
const REPORT_LATEST = 5;

/**
 * The period of a report and the one it is compared with.
 *
 * @return array{key: string, title: string, unit: string, start: DateTimeImmutable, end: DateTimeImmutable,
 *     before_start: DateTimeImmutable, before_end: DateTimeImmutable, before_label: string}
 */
function report_period(string $requested, string $from, string $to, DateTimeImmutable $now): array
{
    [$key, $start, $end] = analytics_period_range($requested, $from, $to, $now);
    $title = "Monthly Visitor Report";
    $unit = "day";
    switch ($key) {
        case "today":
            $title = "Daily Visitor Report";
            $unit = "hour";
            $before = [$start->modify("-7 days"), $end->modify("-7 days")];
            $label = "last " . $now->format("l");
            break;
        case "week":
            $title = "Weekly Visitor Report";
            $before = [$start->modify("-7 days"), $end->modify("-7 days")];
            $label = "the same days last week";
            break;
        case "last":
            $previous = $start->modify("first day of last month");
            $before = [$previous, $start->modify("-1 second")];
            $label = $previous->format("F");
            break;
        case "quarter":
            $title = "Quarterly Visitor Report";
            $unit = "week";
            $previous = $start->modify("-3 months");
            $before = [$previous, min($previous->add($start->diff($end)), $start->modify("-1 second"))];
            $label = "the same weeks of last quarter";
            break;
        case "dates":
            $title = "Visitor Report";
            $days = (int) $start->diff($end->setTime(0, 0))->days + 1;
            $unit = $days === 1 ? "hour" : ($days > 31 ? "week" : "day");
            $before = [$start->modify("-{$days} days"), $end->modify("-{$days} days")];
            $label = $days === 1 ? "the day before" : "the {$days} days before";
            break;
        default:
            // The same days of last month, never running into this one.
            $previous = $start->modify("first day of last month");
            $before = [$previous, min($previous->add($start->diff($end)), $start->modify("-1 second"))];
            $label = "the same days of " . $previous->format("F");
    }
    return ["key" => $key, "title" => $title, "unit" => $unit, "start" => $start, "end" => $end,
        "before_start" => $before[0], "before_end" => $before[1], "before_label" => $label];
}

/** The minutes from $start to $end, or null when nobody ended the visit properly. */
function report_minutes(?int $start, ?int $end): ?float
{
    $minutes = $start !== null && $end !== null ? ($end - $start) / 60 : null;
    return $minutes !== null && $minutes > 0 && $minutes <= REPORT_LONGEST_MINUTES ? $minutes : null;
}

/**
 * Every office visited by the visitors who came in from $start to $end, in the order they came.
 * "key" is the same for the offices of one visitor's visit; "since" is when they started at that
 * office, "stay" the time there, and "length" the whole visit, without the time out for now.
 *
 * @return array<int, array<string, mixed>>
 */
function report_visits(mysqli $conn, DateTimeImmutable $start, DateTimeImmutable $end): array
{
    $ready = one_visit_ready($conn);
    $fromSql = $start->format("Y-m-d H:i:s");
    $toSql = $end->format("Y-m-d H:i:s");
    $stmt = $conn->prepare(
        "SELECT a.id, a.visit_id, a.office_code, a.visitor_full_name, a.visit_type, a.registration_source, a.purpose,
                a.checked_in_at, a.completed_at, v.checked_in_at AS visit_in, v.completed_at AS visit_out, "
            . ($ready ? "a.added_by" : "NULL AS added_by") . "
         FROM appointments a LEFT JOIN visits v ON v.id = a.visit_id
         WHERE a.status IN ('checked_in', 'completed') AND a.checked_in_at BETWEEN ? AND ?
         ORDER BY a.checked_in_at, a.id"
    );
    $stmt->bind_param("ss", $fromSql, $toSql);
    $stmt->execute();
    $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
    $stmt->close();

    // When each visitor went out for now and came back (ONE_VISIT.md).
    $away = visit_times_out($conn, $fromSql);

    $time = fn (?string $value): ?int => $value === null || $value === "" ? null : (int) strtotime($value);
    $visits = [];
    foreach ($rows as $row) {
        $visitId = $row["visit_id"] === null ? null : (int) $row["visit_id"];
        $visits[] = [
            "id" => (int) $row["id"],
            "visit_id" => $visitId,
            "key" => $visitId === null ? "a" . $row["id"] : "v" . $visitId,
            "office" => (string) $row["office_code"],
            "visitor" => (string) $row["visitor_full_name"],
            // How this office visit began: at the guard's desk, added while inside, as a walk-in or booked ahead.
            "how" => $row["registration_source"] === "gate" && $row["added_by"] === null ? "gate"
                : ($row["added_by"] !== null ? "added" : ($row["visit_type"] === "walk_in" ? "walkin" : "booked")),
            "reason" => trim((string) $row["purpose"]) ?: "Other",
            "in" => (int) strtotime((string) $row["checked_in_at"]),
            "out" => $time($row["completed_at"]),
            "since" => (int) strtotime((string) $row["checked_in_at"]),
            "stay" => null,
            "length" => report_minutes($time($row["visit_in"] ?? $row["checked_in_at"]), $time($visitId === null ? $row["completed_at"] : $row["visit_out"])),
        ];
    }
    $byKey = [];
    foreach ($visits as $index => $visit) {
        $byKey[$visit["key"]][] = $index;
    }
    foreach ($byKey as $indexes) {
        $breaks = $away[$visits[$indexes[0]]["visit_id"] ?? 0] ?? [];
        usort($indexes, fn (int $a, int $b): int => ($visits[$a]["out"] ?? PHP_INT_MAX) <=> ($visits[$b]["out"] ?? PHP_INT_MAX) ?: $a <=> $b);
        $previous = null;
        foreach ($indexes as $index) {
            // At the office since the gate, since the office before was done, or since they came back.
            $since = max($visits[$index]["in"], $previous ?? 0);
            foreach ($breaks as [, $back]) {
                if ($visits[$index]["out"] === null || $back <= $visits[$index]["out"]) {
                    $since = max($since, $back);
                }
            }
            $visits[$index]["since"] = $since;
            $visits[$index]["stay"] = report_minutes($since, $visits[$index]["out"]);
            $previous = $visits[$index]["out"] ?? $previous;
            foreach ($breaks as [$out, $back]) {
                if ($visits[$index]["length"] !== null) {
                    $visits[$index]["length"] = max(0, $visits[$index]["length"] - ($back - $out) / 60);
                }
            }
        }
    }
    usort($visits, fn (array $a, array $b): int => $a["since"] <=> $b["since"] ?: $a["id"] <=> $b["id"]);
    return $visits;
}

/**
 * The people who came in with the visitors, by visit key ("a12" or "v7").
 *
 * @return array<string, array{people: int, under_18: int}>
 */
function report_companions(mysqli $conn, DateTimeImmutable $start, DateTimeImmutable $end): array
{
    if (!visit_people_schema_ready($conn)) {
        return [];
    }
    $fromSql = $start->format("Y-m-d H:i:s");
    $toSql = $end->format("Y-m-d H:i:s");
    $stmt = $conn->prepare(
        "SELECT IF(visit_id IS NULL, CONCAT('a', appointment_id), CONCAT('v', visit_id)) AS visit_key, COUNT(*) AS people, SUM(is_adult = 0) AS under_18
         FROM visit_people WHERE gate_status = 'in' AND checked_in_at BETWEEN ? AND ? GROUP BY visit_key"
    );
    $stmt->bind_param("ss", $fromSql, $toSql);
    $stmt->execute();
    $companions = [];
    foreach ($stmt->get_result()->fetch_all(MYSQLI_ASSOC) as $row) {
        $companions[(string) $row["visit_key"]] = ["people" => (int) $row["people"], "under_18" => (int) $row["under_18"]];
    }
    $stmt->close();
    return $companions;
}

/**
 * The booking requests something happened to from $start to $end: the office answered (with the
 * working minutes it took), the request expired, the visitor was approved, or never came.
 *
 * @return array<int, array{office: string, answered: ?int, expired: bool, approved: bool, no_show: bool}>
 */
function report_requests(mysqli $conn, DateTimeImmutable $start, DateTimeImmutable $end): array
{
    $from = $start->format("Y-m-d H:i:s");
    $to = $end->format("Y-m-d H:i:s");
    $stmt = $conn->prepare(
        "SELECT a.office_code, a.status, a.created_at, a.approved_at, a.unanswered_at, a.window_closed_at,
                LEAST(
                    COALESCE(CASE WHEN a.approved_by_user_id IS NOT NULL THEN a.approved_at END, '9999-12-31'),
                    COALESCE(CASE WHEN a.rejected_by_user_id IS NOT NULL THEN a.rejected_at END, '9999-12-31'),
                    COALESCE((SELECT MIN(p.created_at) FROM appointment_reschedule_proposals p WHERE p.appointment_id = a.id), '9999-12-31')
                ) AS answered_at
         FROM appointments a
         WHERE a.approved_at BETWEEN ? AND ? OR a.rejected_at BETWEEN ? AND ? OR a.unanswered_at BETWEEN ? AND ? OR a.window_closed_at BETWEEN ? AND ?
            OR EXISTS (SELECT 1 FROM appointment_reschedule_proposals p WHERE p.appointment_id = a.id AND p.created_at BETWEEN ? AND ?)"
    );
    $stmt->bind_param("ssssssssss", $from, $to, $from, $to, $from, $to, $from, $to, $from, $to);
    $stmt->execute();
    $in = fn (?string $time): bool => $time !== null && $time >= $from && $time <= $to;
    $requests = [];
    foreach ($stmt->get_result()->fetch_all(MYSQLI_ASSOC) as $row) {
        $requests[] = [
            "office" => (string) $row["office_code"],
            "answered" => $in((string) $row["answered_at"])
                ? admin_working_minutes((int) strtotime((string) $row["created_at"]), (int) strtotime((string) $row["answered_at"])) : null,
            "expired" => $row["status"] === "unanswered" && $in($row["unanswered_at"]),
            "approved" => $in($row["approved_at"]),
            "no_show" => $row["status"] === "window_closed" && $in($row["window_closed_at"]),
        ];
    }
    $stmt->close();
    return $requests;
}

/** The average, rounded, or null for an empty list. Missing values are left out. */
function report_average(array $values): ?int
{
    $values = array_filter($values, fn ($value): bool => $value !== null);
    return $values ? (int) round(array_sum($values) / count($values)) : null;
}

/**
 * The numbers of some visits. $office is "" for all offices: then the average is of whole visits,
 * from the gate to the gate; for one office it is the time at that office.
 */
function report_count(array $visits, array $companions, string $office): array
{
    $count = ["visits" => count($visits), "people" => 0, "with_visitors" => 0, "under_18" => 0, "groups" => 0, "booked" => 0, "walkin" => 0, "gate" => 0, "added" => 0];
    $lengths = [];
    foreach ($visits as $visit) {
        $count[$visit["how"]]++;
        if (array_key_exists($visit["key"], $lengths)) {
            continue;
        }
        $lengths[$visit["key"]] = $visit["length"];
        $with = $companions[$visit["key"]] ?? null;
        $count["people"] += 1 + ($with["people"] ?? 0);
        $count["with_visitors"] += $with["people"] ?? 0;
        $count["under_18"] += $with["under_18"] ?? 0;
        $count["groups"] += $with ? 1 : 0;
    }
    $count["average"] = report_average($office === "" ? $lengths : array_column($visits, "stay"));
    return $count;
}

/** How the requests were answered. */
function report_answers(array $requests): array
{
    $minutes = array_values(array_filter(array_column($requests, "answered"), fn ($value): bool => $value !== null));
    $sum = fn (string $key): int => count(array_filter(array_column($requests, $key)));
    $answered = count($minutes);
    $expired = $sum("expired");
    $noShow = $sum("no_show");
    return [
        "answered" => $answered,
        "expired" => $expired,
        "in_time" => $answered + $expired > 0 ? (int) round($answered * 100 / ($answered + $expired)) : null,
        "answer_minutes" => report_average($minutes),
        "no_show" => $noShow,
        // Somebody approved earlier can miss a visit in this period, so it is never less than those.
        "approved" => max($sum("approved"), $noShow),
    ];
}

/** The rows of one office, or all of them for "". */
function report_only(array $rows, string $office): array
{
    return $office === "" ? $rows : array_values(array_filter($rows, fn (array $row): bool => $row["office"] === $office));
}

/**
 * The days the campus was closed for the whole working day, with the reason: "2026-12-08" => "Holiday".
 *
 * @return array<string, string>
 */
function report_closed_days(mysqli $conn, DateTimeImmutable $start, DateTimeImmutable $end): array
{
    if (!admin_table_ready($conn, "campus_closures")) {
        return [];
    }
    $from = $start->format("Y-m-d 00:00:00");
    $to = $end->format("Y-m-d 23:59:59");
    $stmt = $conn->prepare("SELECT starts_at, LEAST(ends_at, COALESCE(reopened_at, ends_at)) AS ends_at, reason FROM campus_closures WHERE starts_at <= ? AND ends_at >= ?");
    $stmt->bind_param("ss", $to, $from);
    $stmt->execute();
    $closed = [];
    foreach ($stmt->get_result()->fetch_all(MYSQLI_ASSOC) as $row) {
        for ($day = new DateTimeImmutable(substr((string) $row["starts_at"], 0, 10)); $day->format("Y-m-d 08:00:00") < $row["ends_at"]; $day = $day->modify("+1 day")) {
            if ($day->format("Y-m-d 08:00:00") >= $row["starts_at"] && $day->format("Y-m-d 17:00:00") <= $row["ends_at"]) {
                $closed[$day->format("Y-m-d")] = trim((string) $row["reason"]) ?: "closed";
            }
        }
    }
    $stmt->close();
    return $closed;
}

/**
 * Visits per hour (one day), per day, or per week (a quarter, or more than a month).
 *
 * @return array<int, array<string, mixed>> label, day ("Mon"), full, off (a weekend or closed), why, and the numbers
 */
function report_buckets(mysqli $conn, array $period, array $visits, array $companions, string $office): array
{
    $buckets = [];
    if ($period["unit"] === "hour") {
        $hours = array_map(fn (array $visit): int => (int) date("G", $visit["in"]), $visits);
        for ($hour = min([7, ...$hours]); $hour <= max([17, ...$hours]); $hour++) {
            $moment = $period["start"]->setTime($hour, 0);
            $buckets[(string) $hour] = ["label" => $moment->format("g A"), "full" => $moment->format("g A") . " to " . $moment->modify("+1 hour")->format("g A")];
        }
        $keyOf = fn (int $time): string => date("G", $time);
    } elseif ($period["unit"] === "week") {
        for ($week = $period["start"]->modify("monday this week"); $week <= $period["end"]; $week = $week->modify("+7 days")) {
            $buckets[$week->format("o-W")] = ["label" => $week->format("M j"), "full" => "Week of " . $week->format("M j")];
        }
        $keyOf = fn (int $time): string => date("o-W", $time);
    } else {
        $closed = report_closed_days($conn, $period["start"], $period["end"]);
        for ($day = $period["start"]; $day <= $period["end"]; $day = $day->modify("+1 day")) {
            $why = $closed[$day->format("Y-m-d")] ?? "";
            $buckets[$day->format("Y-m-d")] = ["label" => $day->format("j"), "day" => $day->format("D"), "full" => $day->format("D, M j"),
                "off" => $why !== "" || (int) $day->format("N") >= 6, "why" => $why];
        }
        $keyOf = fn (int $time): string => date("Y-m-d", $time);
    }
    $inBucket = [];
    foreach ($visits as $visit) {
        $inBucket[$keyOf($visit["in"])][] = $visit;
    }
    $list = [];
    foreach ($buckets as $key => $bucket) {
        $list[] = $bucket + ["day" => "", "off" => false, "why" => ""] + report_count($inBucket[$key] ?? [], $companions, $office);
    }
    return $list;
}

/** Visits that started in each hour of the week: Monday first. */
function report_heat(array $visits): array
{
    $hours = array_map(fn (array $visit): int => (int) date("G", $visit["in"]), $visits);
    $first = min([REPORT_FIRST_HOUR, ...$hours]);
    $last = max([REPORT_LAST_HOUR, ...$hours]);
    $values = array_fill(0, 7, array_fill(0, $last - $first + 1, 0));
    foreach ($visits as $visit) {
        $values[(int) date("N", $visit["in"]) - 1][(int) date("G", $visit["in"]) - $first]++;
    }
    return ["first_hour" => $first, "values" => $values];
}

/**
 * Why people came, most common first and "Other" last, with the number for each office.
 *
 * @return array<int, array{name: string, visits: int, by: array<string, int>}>
 */
function report_reasons(array $visits): array
{
    $counts = array_count_values(array_column($visits, "reason"));
    arsort($counts);
    unset($counts["Other"]);
    $named = array_slice(array_keys($counts), 0, count($counts) > REPORT_REASONS ? REPORT_REASONS - 1 : REPORT_REASONS);
    $reasons = [];
    foreach ([...$named, "Other"] as $name) {
        $reasons[(string) $name] = ["name" => (string) $name, "visits" => 0, "by" => []];
    }
    foreach ($visits as $visit) {
        $reason = &$reasons[isset($reasons[$visit["reason"]]) ? $visit["reason"] : "Other"];
        $reason["visits"]++;
        $reason["by"][$visit["office"]] = ($reason["by"][$visit["office"]] ?? 0) + 1;
        unset($reason);
    }
    // An empty list goes to the browser as {}, not [].
    return array_values(array_map(fn (array $reason): array => ["by" => (object) $reason["by"]] + $reason, array_filter($reasons, fn (array $reason): bool => $reason["visits"] > 0)));
}

/** The visits as rows, with the visitors' names. */
function report_list(array $visits, array $companions): array
{
    return array_map(fn (array $visit): array => [
        "in" => date("Y-m-d H:i:s", $visit["since"]),
        "out" => $visit["out"] === null ? null : date("Y-m-d H:i:s", $visit["out"]),
        "visitor" => $visit["visitor"],
        "with" => $companions[$visit["key"]]["people"] ?? 0,
        "office" => $visit["office"],
        "reason" => $visit["reason"],
        "how" => $visit["how"],
        "minutes" => $visit["stay"] === null ? null : (int) round($visit["stay"]),
    ], $visits);
}

/** The offices of a report: the ones in use, and any other that had visits or requests. */
function report_offices(mysqli $conn, array $visits, array $requests, array $companions, string $office): array
{
    $offices = [];
    foreach ($conn->query("SELECT code, name, is_active FROM offices ORDER BY name")->fetch_all(MYSQLI_ASSOC) as $row) {
        $code = (string) $row["code"];
        if ($office !== "" && $code !== $office) {
            continue;
        }
        $itsVisits = report_only($visits, $code);
        $answers = report_answers(report_only($requests, $code));
        if ((int) $row["is_active"] !== 1 && !$itsVisits && !$answers["answered"] && !$answers["expired"]) {
            continue;
        }
        $offices[] = ["code" => $code, "name" => (string) $row["name"]] + report_count($itsVisits, $companions, $code) + $answers;
    }
    usort($offices, fn (array $a, array $b): int => $b["visits"] <=> $a["visits"] ?: strcasecmp($a["name"], $b["name"]));
    return $offices;
}

/** People turned away at the gate because their name didn't match their ID (GROUP_VISITS.md). */
function report_turned_away(mysqli $conn, DateTimeImmutable $start, DateTimeImmutable $end): int
{
    $from = $start->format("Y-m-d H:i:s");
    $to = $end->format("Y-m-d H:i:s");
    $stmt = $conn->prepare("SELECT COUNT(*) FROM audit_logs WHERE action IN ('visit_person.refused', 'appointment.pass_refused') AND created_at BETWEEN ? AND ?");
    $stmt->bind_param("ss", $from, $to);
    $stmt->execute();
    $count = (int) $stmt->get_result()->fetch_row()[0];
    $stmt->close();
    return $count;
}

/**
 * Everything the Reports page shows and its files hold. The names of visitors are only in "latest"
 * and, with $names, in "list".
 */
function report_build(mysqli $conn, array $period, string $office, bool $names = false): array
{
    $code = strtoupper(trim($office));
    $office = isset(appointment_office_map()[$code]) ? $code : "";
    $everyVisit = report_visits($conn, $period["start"], $period["end"]);
    $companions = report_companions($conn, $period["start"], $period["end"]);
    $everyRequest = report_requests($conn, $period["start"], $period["end"]);
    $visits = report_only($everyVisit, $office);
    $before = report_only(report_visits($conn, $period["before_start"], $period["before_end"]), $office);
    $current = report_count($visits, $companions, $office) + report_answers(report_only($everyRequest, $office));
    $current["turned_away"] = $office === "" ? report_turned_away($conn, $period["start"], $period["end"]) : 0;

    $campus = campus_map_load($conn);
    $walks = walks_between($conn, $period["start"], $period["end"], $office);
    $report = [
        "period" => $period["key"],
        "title" => $period["title"],
        "unit" => $period["unit"],
        "range" => ["start" => $period["start"]->format("Y-m-d H:i:s"), "end" => $period["end"]->format("Y-m-d H:i:s")],
        "before_label" => $period["before_label"],
        "office" => $office,
        "office_names" => appointment_office_active_map(),
        "current" => $current,
        "before" => report_count($before, report_companions($conn, $period["before_start"], $period["before_end"]), $office)
            + report_answers(report_only(report_requests($conn, $period["before_start"], $period["before_end"]), $office)),
        "buckets" => report_buckets($conn, $period, $visits, $companions, $office),
        "heat" => report_heat($visits),
        "offices" => report_offices($conn, $everyVisit, $everyRequest, $companions, $office),
        "reasons" => report_reasons($visits),
        "latest" => array_reverse(report_list(array_slice($visits, -REPORT_LATEST), $companions)),
        "map" => [
            "configured" => $campus["configured"],
            "boundary" => $campus["boundary"],
            "offices" => array_map(fn (array $pin): array => ["code" => $pin["code"], "name" => $pin["label"], "at" => [$pin["latitude"], $pin["longitude"]]], $campus["offices"]),
            "gates" => array_map(fn (array $gate, array $used): array => ["name" => $gate["name"], "use" => $gate["use"], "at" => [$gate["latitude"], $gate["longitude"]],
                "in" => $used["entries"], "out" => $used["exits"]], $campus["gates"], $walks["gates"]),
            "routes" => $walks["campus_routes"],
            "summary" => $walks["summary"],
            "walks" => $walks["walks"],
            "destinations" => $walks["destinations"],
        ],
    ];
    if ($names) {
        $report["list"] = report_list($visits, $companions);
    }
    return $report;
}
