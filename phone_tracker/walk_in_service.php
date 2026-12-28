<?php
/*
 * Walk-ins and the office's time (PEOPLE_AND_WALKINS.md).
 *
 * A walk-in takes the office's next free time within the hour, so everyone else sees that time as
 * taken. The visitor can't pick it. It is kept for 15 minutes for the guard's scan; with no scan
 * it opens to others again by itself. After the gate it is kept for the walk to the office, and
 * once the visitor is at the office it is sure.
 *
 * Against walk-ins made only to block an office's times:
 *   - one walk-in at a time;
 *   - after a kept time that wasn't used, the next walk-ins that day get a time only when the
 *     guard scans the pass, and the office isn't told about them before that;
 *   - three walk-ins never scanned within seven days switch walk-in off for seven days. Booking
 *     still works. These are counted for the account and for the phone, and a scan at the gate
 *     starts the count again.
 *
 * A walk-in is still possible when the office is full, paused or on a break: the visitor is told
 * they have no set time.
 */

require_once __DIR__ . "/appointment_offices.php";
require_once __DIR__ . "/office_availability_service.php";
require_once __DIR__ . "/office_people_service.php";
require_once __DIR__ . "/visit_service.php";

const WALK_IN_MIGRATION_MESSAGE = "Database update required: import phone_tracker/walk_in_times_migration.sql into phone_tracker.";
/** How long a time is kept for the guard's scan, and then for the walk to an office on the same site. */
const WALK_IN_KEEP_MINUTES = 15;
/** Kept for the walk to an office at the other site, past two gates. */
const WALK_IN_KEEP_FAR_MINUTES = 30;
/** Before the gate a walk-in gets only a time that starts within this many minutes. */
const WALK_IN_WITHIN_MINUTES = 60;
const WALK_IN_MISS_LIMIT = 3;
const WALK_IN_MISS_DAYS = 7;
/** Booking requests a visitor can have waiting for an answer. A trip to several offices is one. */
const BOOKING_WAITING_LIMIT = 3;

/* ---------- An office's next free time ---------- */

/** Serializes time-taking at these offices. Call it first in a transaction, before any other read. */
function office_times_lock(mysqli $conn, array $officeCodes): void
{
    $codes = array_values(array_unique($officeCodes));
    sort($codes);
    $stmt = $conn->prepare("SELECT code FROM offices WHERE code = ? FOR UPDATE");
    foreach ($codes as $code) {
        $stmt->bind_param("s", $code);
        $stmt->execute();
        $stmt->get_result()->fetch_all();
    }
    $stmt->close();
}

/**
 * What an office, or one [$person] there, can offer someone who comes now.
 *
 * kind: "free" (now), "next" (a later time today), "shut" (on a break, paused or not open yet, with
 * a time after it), "full" (no free time left today) or "off" (no walk-in at all: see blocked).
 * start and end are the first free time today. The current time counts only while at least half of
 * it is left.
 *
 * @return array{kind:string, blocked:?string, start:?string, end:?string, opens_at:?string, line:string, why:string}
 */
function walk_in_offer(
    mysqli $conn,
    string $officeCode,
    string $officeName,
    ?array $person,
    DateTimeImmutable $now,
    int $excludeAppointmentId = 0
): array {
    $state = office_open_state($conn, $officeCode, $now);
    $offer = ["kind" => "off", "blocked" => null, "start" => null, "end" => null, "opens_at" => null, "line" => "Closed today", "why" => ""];
    $blocked = office_walk_in_block_reason_for($state, $officeName, $now);
    if ($blocked === null && $person !== null) {
        $blocked = walk_in_person_block_reason($person, $now);
    }
    if ($blocked !== null) {
        $offer["blocked"] = $blocked;
        $offer["line"] = match (true) {
            $state["state"] === "not_accepting" => "Not accepting visitors",
            $state["state"] !== "open" && $state["opens_at"] !== null => "Opens " . walk_in_when_short($state["opens_at"], $now),
            $person !== null && $state["state"] === "open" => office_person_state($person, $now)["text"],
            default => "Closed today",
        };
        return $offer;
    }

    $book = office_times_load($conn, $officeCode, $now, $now, $excludeAppointmentId);
    $nowSql = $now->format("Y-m-d H:i:s");
    $free = null;
    // Whether a time before the first free one is taken. If not, nobody is in the way: the current
    // time is nearly over, or the office's first time today is still to come.
    $taken = false;
    foreach (office_times_day($book, $now->format("Y-m-d"), $person) as $slot) {
        if ($slot["end"] <= $nowSql) {
            continue;
        }
        if (!$slot["free"]) {
            $taken = true;
            continue;
        }
        $length = strtotime($slot["end"]) - strtotime($slot["start"]);
        if (strtotime($slot["end"]) - $now->getTimestamp() < $length / 2) {
            continue;
        }
        $free = $slot;
        break;
    }
    $who = $person !== null ? $person["name"] : "The office";
    $open = $state["state"] === "open";
    if (!$open) {
        $offer["opens_at"] = $state["opens_at"];
    }
    if ($free === null) {
        return ["kind" => "full", "line" => "Full today", "why" => "{$who} has no free time left today."] + $offer;
    }
    $offer["start"] = $free["start"];
    $offer["end"] = $free["end"];
    $clock = date("g:i A", (int) strtotime($free["start"]));
    if ($free["start"] <= $nowSql) {
        return ["kind" => "free", "line" => "Free now"] + $offer;
    }
    if (!$open) {
        $opens = $state["opens_at"] !== null ? date("g:i A", (int) strtotime($state["opens_at"])) : $clock;
        $why = $state["state"] === "paused" ? "The office is paused until {$opens}."
            : ($state["state"] === "break" ? "The office is on a break until {$opens}." : "The office opens at {$opens}.");
        return ["kind" => "shut", "line" => "Opens {$opens}", "why" => $why] + $offer;
    }
    if (!$taken) {
        return ["kind" => "next", "line" => "Free at {$clock}", "why" => ""] + $offer;
    }
    $personLater = $person !== null && office_person_state($person, $now)["state"] === "later";
    return [
        "kind" => "next",
        "line" => ($person !== null ? "Busy until " : "Full until ") . $clock,
        "why" => $personLater ? "{$who} is in from " . office_minutes_clock($person["from"]) . "."
            : "{$who} is " . ($person !== null ? "busy" : "full") . " until {$clock}.",
    ] + $offer;
}

/** Why the person can't take a walk-in at all today, or null. */
function walk_in_person_block_reason(array $person, DateTimeImmutable $now): ?string
{
    $state = office_person_state($person, $now)["state"];
    if ($state === "away") {
        $next = office_person_next_day($person, $now->modify("+1 day")->format("Y-m-d"));
        return $person["name"] . " is away" . ($next ? ", back " . office_day_words($next, $now) : "") . ".";
    }
    if ($state !== "off") {
        return null;
    }
    return office_person_is_in($person, $now->format("Y-m-d"))
        ? $person["name"] . " is done for today."
        : $person["name"] . " is not in on " . OFFICE_DAY_NAMES[(int) $now->format("N")] . "s.";
}

/** "1:00 PM" today, "tomorrow", "Mon, Jan 4". */
function walk_in_when_short(string $dateTime, DateTimeImmutable $now): string
{
    $words = office_day_words(substr($dateTime, 0, 10), $now);
    return $words === "today" ? date("g:i A", (int) strtotime($dateTime)) : $words;
}

/** Whether an offer's time can be kept before the gate: it starts within the hour. */
function walk_in_offer_is_soon(array $offer, DateTimeImmutable $now): bool
{
    return $offer["start"] !== null && strtotime($offer["start"]) < $now->getTimestamp() + WALK_IN_WITHIN_MINUTES * 60;
}

/* ---------- Keeping, losing and sure times ---------- */

/** Until when a time is kept after the gate: 15 minutes past the later of now and its start, 30 for the other site. */
function walk_in_kept_until(string $start, DateTimeImmutable $now, bool $far): string
{
    $from = max($now->getTimestamp(), (int) strtotime($start));
    return date("Y-m-d H:i:s", $from + 60 * ($far ? WALK_IN_KEEP_FAR_MINUTES : WALK_IN_KEEP_MINUTES));
}

/** Gives a walk-in this time. null for [$keptUntil] = sure. */
function walk_in_set_time(mysqli $conn, int $appointmentId, string $start, string $end, ?string $keptUntil): void
{
    $stmt = $conn->prepare(
        "UPDATE appointments SET time_start_at = ?, time_end_at = ?, time_kept_until = ?, time_lost_at = NULL, time_after_scan = 0 WHERE id = ?"
    );
    $stmt->bind_param("sssi", $start, $end, $keptUntil, $appointmentId);
    $stmt->execute();
    $stmt->close();
}

/**
 * Notes every kept time that has passed, so pages can say which time opened again. The time is
 * already free for others the moment it passes (office_time_used_sql()).
 */
function walk_in_refresh_times(mysqli $conn): void
{
    if (!office_walk_in_times_ready($conn)) {
        return;
    }
    $conn->query(
        "UPDATE appointments SET time_lost_at = time_kept_until
         WHERE time_kept_until IS NOT NULL AND time_kept_until <= NOW() AND time_lost_at IS NULL AND visit_type = 'walk_in'"
    );
}

/** Whether a walk-in row still has its time: kept or sure. */
function walk_in_has_time(array $row, DateTimeImmutable $now): bool
{
    return !empty($row["time_start_at"]) && empty($row["time_lost_at"])
        && (empty($row["time_kept_until"]) || $row["time_kept_until"] > $now->format("Y-m-d H:i:s"));
}

/**
 * The guard let a walk-in in, or its turn has come after another office: keeps the time it has for
 * the walk to the office, or gives it the next free time today. Without a free time it stays
 * without one. Lock the office first (office_times_lock()).
 *
 * @return ?array{start:string, end:string, kept_until:string} null when it has no set time
 */
function walk_in_keep_time(mysqli $conn, int $appointmentId, DateTimeImmutable $now, bool $far): ?array
{
    if (!office_walk_in_times_ready($conn)) {
        return null;
    }
    $row = walk_in_row($conn, $appointmentId);
    if (!$row || $row["visit_type"] !== "walk_in") {
        return null;
    }
    if (walk_in_has_time($row, $now)) {
        $start = (string) $row["time_start_at"];
        $end = (string) $row["time_end_at"];
    } else {
        $offer = walk_in_offer(
            $conn, (string) $row["office_code"], appointment_office_label((string) $row["office_code"]),
            office_person_load($conn, (int) ($row["person_id"] ?? 0)), $now, $appointmentId
        );
        if ($offer["start"] === null) {
            $stmt = $conn->prepare("UPDATE appointments SET time_after_scan = 0 WHERE id = ?");
            $stmt->bind_param("i", $appointmentId);
            $stmt->execute();
            $stmt->close();
            return null;
        }
        [$start, $end] = [$offer["start"], $offer["end"]];
    }
    $keptUntil = walk_in_kept_until($start, $now, $far);
    walk_in_set_time($conn, $appointmentId, $start, $end, $keptUntil);
    return ["start" => $start, "end" => $end, "kept_until" => $keptUntil];
}

/**
 * What the guard reads about a walk-in's time before letting it in: the time it has or would get.
 *
 * @return ?array{start:?string, kept_until:?string, line:string} null for a booking
 */
function walk_in_scan_preview(mysqli $conn, int $appointmentId, DateTimeImmutable $now, bool $far): ?array
{
    $row = office_walk_in_times_ready($conn) ? walk_in_row($conn, $appointmentId) : null;
    if (!$row || $row["visit_type"] !== "walk_in") {
        return null;
    }
    $start = walk_in_has_time($row, $now) ? (string) $row["time_start_at"] : walk_in_offer(
        $conn, (string) $row["office_code"], appointment_office_label((string) $row["office_code"]),
        office_person_load($conn, (int) ($row["person_id"] ?? 0)), $now, $appointmentId
    )["start"];
    return walk_in_time_line($start, $start !== null ? walk_in_kept_until($start, $now, $far) : null, $now);
}

/** @return array{start:?string, kept_until:?string, line:string} */
function walk_in_time_line(?string $start, ?string $keptUntil, DateTimeImmutable $now): array
{
    if ($start === null) {
        return ["start" => null, "kept_until" => null, "line" => "No set time. They may wait at the office."];
    }
    $clock = fn (string $at): string => date("g:i A", (int) strtotime($at));
    return [
        "start" => $start,
        "kept_until" => $keptUntil,
        "line" => ($start <= $now->format("Y-m-d H:i:s") ? "Free now" : $clock($start))
            . ($keptUntil !== null ? ". Kept until " . $clock($keptUntil) . "." : "."),
    ];
}

/**
 * The guard's scan let these walk-ins in. The first one keeps or gets its time; the others get
 * theirs when the office before them is done. Offices that weren't told before the scan are told
 * now. Call it in the check-in's transaction, with the offices locked.
 *
 * @param int[] $appointmentIds in the order they will be visited
 * @return ?array{start:?string, kept_until:?string, line:string} for the first one, null when it is a booking
 */
function walk_in_checked_in(mysqli $conn, array $appointmentIds, DateTimeImmutable $now, bool $far): ?array
{
    if (!office_walk_in_times_ready($conn)) {
        return null;
    }
    $line = null;
    foreach (array_values($appointmentIds) as $position => $id) {
        $row = walk_in_row($conn, $id);
        if (!$row || $row["visit_type"] !== "walk_in") {
            continue;
        }
        if ($position === 0) {
            $time = walk_in_keep_time($conn, $id, $now, $far);
            $line = walk_in_time_line($time["start"] ?? null, $time["kept_until"] ?? null, $now);
        }
        if ((int) $row["time_after_scan"] === 1) {
            $clear = $conn->prepare("UPDATE appointments SET time_after_scan = 0 WHERE id = ?");
            $clear->bind_param("i", $id);
            $clear->execute();
            $clear->close();
            $name = $conn->query("SELECT visitor_full_name FROM appointments WHERE id = " . (int) $id)->fetch_row()[0];
            visit_notify_office($conn, $id, (string) $row["office_code"], "walk_in_created", "Walk-in visitor arriving",
                "{$name} is in and on the way to " . appointment_office_label((string) $row["office_code"]) . ".");
        }
    }
    return $line;
}

/**
 * The visitor is at the office. The time they had is sure now. Without one they take the time
 * that is running now, when it is free or the office itself received them ([$received]).
 */
function walk_in_at_office(mysqli $conn, int $appointmentId, DateTimeImmutable $now, bool $received): void
{
    if (!office_walk_in_times_ready($conn)) {
        return;
    }
    $row = walk_in_row($conn, $appointmentId);
    if (!$row || $row["visit_type"] !== "walk_in") {
        return;
    }
    if (walk_in_has_time($row, $now) && (!$received || $row["time_start_at"] <= $now->format("Y-m-d H:i:s"))) {
        walk_in_set_time($conn, $appointmentId, (string) $row["time_start_at"], (string) $row["time_end_at"], null);
        return;
    }
    $nowSql = $now->format("Y-m-d H:i:s");
    $book = office_times_load($conn, (string) $row["office_code"], $now, $now, $appointmentId);
    foreach (office_times_day($book, $now->format("Y-m-d")) as $slot) {
        if ($slot["start"] <= $nowSql && $nowSql < $slot["end"] && ($received || $slot["free"])) {
            walk_in_set_time($conn, $appointmentId, $slot["start"], $slot["end"], null);
            return;
        }
    }
    if (walk_in_has_time($row, $now)) {
        // Received early, outside the office's own times: the later time is not needed any more.
        walk_in_free_time($conn, $appointmentId);
    }
}

/** Gives a visit's time back to everyone: "Free this time" on the office page, or a cancelled walk-in. */
function walk_in_free_time(mysqli $conn, int $appointmentId): void
{
    if (!office_walk_in_times_ready($conn)) {
        return;
    }
    $stmt = $conn->prepare("UPDATE appointments SET time_lost_at = NOW() WHERE id = ? AND time_lost_at IS NULL");
    $stmt->bind_param("i", $appointmentId);
    $stmt->execute();
    $stmt->close();
}

function walk_in_row(mysqli $conn, int $appointmentId): ?array
{
    $person = office_people_columns($conn);
    $stmt = $conn->prepare(
        "SELECT id, office_code, visit_type, status, time_start_at, time_end_at, time_kept_until, time_lost_at, time_after_scan{$person}
         FROM appointments WHERE id = ? LIMIT 1"
    );
    $stmt->bind_param("i", $appointmentId);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    return $row ?: null;
}

/* ---------- Limits ---------- */

/** What is stored of the phone a walk-in was made on: a hash, so the phone's own number isn't kept. */
function walk_in_device_hash(?string $installationId): ?string
{
    $id = trim((string) $installationId);
    return $id !== "" ? hash("sha256", "isatu-walk-in|" . $id) : null;
}

/**
 * What the limits say about a new walk-in of this account on this phone.
 *
 * blocked is one sentence when no walk-in is possible. after_scan is true when it is possible but
 * gets its time only at the guard's scan.
 *
 * @return array{blocked:?string, off_until:?string, active_id:?int, after_scan:bool}
 */
function walk_in_limits(mysqli $conn, int $visitorUserId, ?string $deviceHash, DateTimeImmutable $now): array
{
    $answer = ["blocked" => null, "off_until" => null, "active_id" => null, "after_scan" => false];
    if (!office_walk_in_times_ready($conn)) {
        return $answer;
    }
    $device = $deviceHash ?? "-";
    $nowSql = $now->format("Y-m-d H:i:s");
    $since = $now->modify("-" . WALK_IN_MISS_DAYS . " days")->format("Y-m-d H:i:s");

    // A scan at the gate, of this account or of a walk-in made on this phone, starts the count again.
    $scan = $conn->prepare("SELECT MAX(checked_in_at) FROM appointments WHERE (visitor_user_id = ? OR walk_in_device = ?) AND checked_in_at >= ?");
    $scan->bind_param("iss", $visitorUserId, $device, $since);
    $scan->execute();
    $since = max($since, (string) $scan->get_result()->fetch_row()[0]);
    $scan->close();

    $stmt = $conn->prepare(
        "SELECT id, visit_id, visitor_user_id, office_code, status, created_at, scheduled_end_at, window_closed_at, time_lost_at, time_kept_until
         FROM appointments
         WHERE (visitor_user_id = ? OR walk_in_device = ?) AND visit_type = 'walk_in' AND checked_in_at IS NULL AND created_at > ?
           AND status IN ('approved', 'cancelled', 'window_closed')
         ORDER BY created_at ASC, id ASC"
    );
    $stmt->bind_param("iss", $visitorUserId, $device, $since);
    $stmt->execute();
    $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
    $stmt->close();

    $missed = [];
    $today = $now->format("Y-m-d");
    foreach ($rows as $row) {
        $mine = (int) $row["visitor_user_id"] === $visitorUserId;
        $over = $row["status"] === "window_closed" || ($row["status"] === "approved" && $row["scheduled_end_at"] < $nowSql);
        if ($over) {
            $missed[$row["visit_id"] !== null ? "v" . $row["visit_id"] : "a" . $row["id"]] = (string) ($row["window_closed_at"] ?? $row["scheduled_end_at"]);
        } elseif ($row["status"] === "approved") {
            if ($mine) {
                $answer["active_id"] = $answer["active_id"] ?? (int) $row["id"];
                $answer["blocked"] = $answer["blocked"]
                    ?? "You already have a walk-in at " . walk_in_the_office((string) $row["office_code"]) . ". Use it or cancel it first.";
            } else {
                // Another account on this phone has one waiting.
                $answer["after_scan"] = true;
            }
        }
        if (substr((string) $row["created_at"], 0, 10) === $today && ($over || $row["status"] === "cancelled")) {
            $answer["after_scan"] = true;
        }
    }
    if (count($missed) >= WALK_IN_MISS_LIMIT) {
        $until = (new DateTimeImmutable(max($missed)))->modify("+" . WALK_IN_MISS_DAYS . " days");
        if ($until > $now) {
            $answer["off_until"] = $until->format("Y-m-d H:i:s");
            $answer["blocked"] = WALK_IN_MISS_LIMIT . " of your walk-ins weren't used, so walk-in is off until " . $until->format("D, M j") . ". You can still book.";
        }
    }
    return $answer;
}

/** "the CCI IT Office", "CEA". */
function walk_in_the_office(string $officeCode): string
{
    $name = appointment_office_label($officeCode);
    return preg_match('/\b(office|hub|center|centre|library)$/i', $name) ? "the {$name}" : $name;
}

/** Why another booking request can't be sent now, or null. Requests made inside the campus don't count. */
function booking_limit_reason(mysqli $conn, int $visitorUserId): ?string
{
    $stmt = $conn->prepare(
        "SELECT COUNT(DISTINCT IFNULL(CONCAT('v', a.visit_id), a.id)) FROM appointments a
         LEFT JOIN visits v ON v.id = a.visit_id
         WHERE a.visitor_user_id = ? AND a.status = 'pending_approval' AND a.scheduled_end_at > NOW()
           AND (v.id IS NULL OR v.status = 'open')"
    );
    $stmt->bind_param("i", $visitorUserId);
    $stmt->execute();
    $waiting = (int) $stmt->get_result()->fetch_row()[0];
    $stmt->close();
    return $waiting >= BOOKING_WAITING_LIMIT
        ? "You have " . BOOKING_WAITING_LIMIT . " bookings waiting for an answer. Wait for one, or cancel one first."
        : null;
}

/* ---------- What pages and the app get ---------- */

/** The time of a walk-in row for pages and the app, or null for a booking. */
function walk_in_time_payload(array $row, DateTimeImmutable $now): ?array
{
    if (($row["visit_type"] ?? "") !== "walk_in" || !array_key_exists("time_start_at", $row)) {
        return null;
    }
    $has = walk_in_has_time($row, $now);
    return [
        "start" => $has ? $row["time_start_at"] : null,
        "end" => $has ? $row["time_end_at"] : null,
        // null while the time is sure, or when there is none.
        "kept_until" => $has ? ($row["time_kept_until"] ?: null) : null,
        "sure" => $has && empty($row["time_kept_until"]),
        "lost" => !$has && !empty($row["time_start_at"]) ? $row["time_start_at"] : null,
        "after_scan" => !empty($row["time_after_scan"]),
    ];
}
