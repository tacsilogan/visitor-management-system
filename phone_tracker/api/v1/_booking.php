<?php
declare(strict_types=1);

require_once __DIR__ . "/_appointments.php";
require_once dirname(__DIR__, 2) . "/one_visit_service.php";

/*
 * What the app's booking steps and "Add an office" ask for: the walk-in offer and the free days of
 * an office or a person (PEOPLE_AND_WALKINS.md), and the visit the visitor has on campus now
 * (ONE_VISIT.md).
 */

/** How far ahead a visit can be booked. */
const BOOKING_DAYS_AHEAD = 180;

/** What stops this visitor from a walk-in or a booking now; null when nothing does. */
function mobile_booking_limits(mysqli $conn, array $user, DateTimeImmutable $now): array
{
    $limits = walk_in_limits($conn, (int) $user["id"], walk_in_device_hash($user["installation_id"] ?? null), $now);
    return [
        "walk_in_blocked" => $limits["blocked"],
        // A walk-in is possible, but its time comes with the guard's scan.
        "walk_in_after_scan" => $limits["after_scan"],
        "booking_blocked" => booking_limit_reason($conn, (int) $user["id"]),
    ];
}

/**
 * The "When" step for an office, or one person there: the walk-in offer now, and every day that can
 * be booked with its number of free times.
 */
function mobile_booking_options(mysqli $conn, array $user, string $officeCode, ?array $person, DateTimeImmutable $now): array
{
    $limits = mobile_booking_limits($conn, $user, $now);
    $offer = walk_in_offer($conn, $officeCode, appointment_office_label($officeCode), $person, $now);
    $keeps = ($limits["walk_in_blocked"] ?? $offer["blocked"]) === null && walk_in_offer_is_soon($offer, $now) && !$limits["walk_in_after_scan"];

    $last = $now->modify("+" . BOOKING_DAYS_AHEAD . " days");
    $book = office_times_load($conn, $officeCode, $now, $last);
    $days = [];
    $nowSql = $now->format("Y-m-d H:i:s");
    $nextToday = null;
    for ($day = $now; $day <= $last; $day = $day->modify("+1 day")) {
        $date = $day->format("Y-m-d");
        $slots = array_filter(office_times_day($book, $date, $person), fn (array $slot): bool => $slot["start"] > $nowSql);
        $free = array_values(array_filter($slots, fn (array $slot): bool => $slot["free"]));
        if ($date === $now->format("Y-m-d")) {
            $nextToday = $free[0]["start"] ?? null;
        }
        $why = "";
        if (!$free) {
            $why = match (true) {
                !$slots => "Closed",
                $person !== null && office_person_is_away($person, $date) => "Away",
                $person !== null && !office_person_is_in($person, $date) => "Not in",
                default => "Full",
            };
        }
        $days[] = ["date" => $date, "free" => count($free), "why" => $why];
    }
    return [
        "office_code" => $officeCode,
        "person_id" => $person["id"] ?? null,
        "walk_in" => [
            "kind" => $offer["kind"],
            "line" => $offer["line"],
            // One sentence when no walk-in is possible at all.
            "blocked" => $limits["walk_in_blocked"] ?? $offer["blocked"],
            // The blocked person, when the office itself could still take a walk-in.
            "person_blocked" => $limits["walk_in_blocked"] === null && $offer["blocked"] !== null && $person !== null
                && walk_in_offer($conn, $officeCode, appointment_office_label($officeCode), null, $now)["blocked"] === null,
            // Why there is no sure time within the hour, or "".
            "why" => walk_in_offer_is_soon($offer, $now) ? "" : $offer["why"],
            // The time the pass keeps, and until when to be at the gate for it.
            "start" => $keeps ? $offer["start"] : null,
            "kept_until" => $keeps ? $now->modify("+" . WALK_IN_KEEP_MINUTES . " minutes")->format("Y-m-d H:i:s") : null,
            "after_scan" => $limits["walk_in_after_scan"],
        ],
        "booking_blocked" => $limits["booking_blocked"],
        // The first time today that can still be booked, for "Book 2:00 PM instead".
        "next_today" => $nextToday,
        "days" => $days,
    ];
}

/** The times of one day that have not started, free and taken, for the app. */
function mobile_day_times(array $book, string $date, ?array $person, DateTimeImmutable $now): array
{
    $times = [];
    foreach (office_times_day($book, $date, $person) as $slot) {
        // A person's own hours: times they never take aren't shown as taken.
        if ($slot["start"] > $now->format("Y-m-d H:i:s") && $slot["why"] !== "person_out") {
            $times[] = $slot;
        }
    }
    return $times;
}

/* ---------- The visit on campus now ---------- */

/**
 * The visit this visitor has on campus now, or null: its offices in order with where each stands,
 * and what can be done with it.
 */
function mobile_running_visit(mysqli $conn, int $visitorUserId, DateTimeImmutable $now): ?array
{
    $entry = one_visit_ready($conn) ? visit_running_for($conn, $visitorUserId) : null;
    if (!$entry) {
        return null;
    }
    $flow = visit_flow($entry["stops"], $now);
    $campus = presence_campus($conn);
    $site = visit_where($conn, $entry)["site"];
    $open = array_filter($flow["stops"], fn (array $stop): bool => $stop["state"] !== "gone");
    $token = (string) ($entry["visit"]["public_token"] ?? $entry["stops"][0]["public_token"]);
    return [
        "appointment_id" => $entry["id"],
        "visit_id" => $entry["visit_id"],
        "number" => $entry["number"],
        "checked_in_at" => $entry["checked_in_at"],
        "site" => $site,
        // Since when the visitor is out for now; the same pass brings them back in.
        "paused_at" => $entry["paused_at"],
        "qr_payload" => "isatu-visitor://pass?token=" . $token,
        "here_id" => $flow["here"] ? (int) $flow["here"]["id"] : null,
        "next_id" => $flow["next"] ? (int) $flow["next"]["id"] : null,
        "later_id" => $flow["later"] ? (int) $flow["later"]["id"] : null,
        "can_add" => $entry["paused_at"] === null && count($entry["stops"]) < VISIT_MAX_OFFICES,
        "offices" => array_map(function (array $stop) use ($flow, $campus, $site, $open, $now): array {
            $officeSite = campus_office_site($campus, (string) $stop["office_code"]);
            return [
                "appointment_id" => (int) $stop["id"],
                "office" => ["code" => (string) $stop["office_code"], "name" => appointment_office_label((string) $stop["office_code"])],
                "site" => $officeSite,
                "past_gate" => campus_sites_apart($site, $officeSite),
                "person" => office_person_for_row($stop),
                "visit_type" => (string) $stop["visit_type"],
                "scheduled_start_at" => $stop["scheduled_start_at"],
                "scheduled_end_at" => $stop["scheduled_end_at"],
                "state" => $stop["state"],
                "line" => visit_stop_line($stop, $flow, $now),
                "walk_in_time" => walk_in_time_payload($stop, $now),
                "added_by" => $stop["added_by"] ?? null,
                "can_remove" => in_array($stop["state"], ["way", "booked", "ask"], true) && count($open) > 1,
            ];
        }, array_values($open)),
    ];
}

/** Whether a new request of this visitor belongs in the visit they have on campus now: one for today. */
function mobile_joins_running_visit(?array $entry, bool $isWalkIn, ?DateTimeInterface $start, DateTimeInterface $now): bool
{
    return $entry !== null && ($isWalkIn || ($entry["paused_at"] === null && $start !== null && $start->format("Y-m-d") === $now->format("Y-m-d")));
}
