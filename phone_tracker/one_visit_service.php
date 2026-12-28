<?php
/*
 * One visit, many offices (ONE_VISIT.md).
 *
 * A visitor passes the gate once. While they are inside, more offices can join the same visit:
 * the visitor adds one in the app, an office sends them on or finds their name, or the guard adds
 * one. No new pass, no new form, no other scan.
 *
 *   - A visit to one office becomes a visit that can grow (visit_grow()) the first time that is
 *     needed. Its number, its QR code and its location sharing stay the same.
 *   - An office that receives a visitor ends the office before it. An office can still tap
 *     Meeting done.
 *   - Only the next office keeps a time for the visitor. The ones after it get theirs when the
 *     office before them is done (visit_move_on()).
 *   - A visitor with an office to visit later today can go out for a while. The guard lets them
 *     in again after a look at their ID.
 *
 * Offices see names, the visit number, the time someone came in and how many people are with
 * them. Never where a visitor is, or a contact number.
 */

require_once __DIR__ . "/visit_service.php";
require_once __DIR__ . "/walk_in_service.php";
require_once __DIR__ . "/presence_service.php";
require_once __DIR__ . "/arrival_service.php";
require_once __DIR__ . "/gate_pass_service.php";
require_once __DIR__ . "/gate_service.php";
require_once __DIR__ . "/visit_people_service.php";

const ONE_VISIT_MIGRATION_MESSAGE = "Database update required: import phone_tracker/one_visit_migration.sql into phone_tracker.";
/** The most offices in one visit. */
const VISIT_MAX_OFFICES = 12;
/** A booking that starts later than this is "later today"; before it, the visitor is on the way. */
const VISIT_DUE_MINUTES = 30;
const VISIT_UNDO_MINUTES = 5;
const VISIT_LIVE_STOP_STATUSES = ["pending_approval", "reschedule_proposed", "approved", "checked_in"];
/** What an undo puts back on an office of the visit. */
const VISIT_UNDO_COLUMNS = [
    "status", "approved_at", "approved_by_user_id", "checked_in_at", "scheduled_end_at", "completed_at", "completed_by_user_id",
    "done_how", "arrived_at", "arrival_method", "time_start_at", "time_end_at", "time_kept_until", "time_lost_at",
];

function one_visit_ready(mysqli $conn): bool
{
    static $ready = null;
    if ($ready === null) {
        $table = $conn->query("SHOW TABLES LIKE 'visit_undo'");
        $ready = $table && $table->num_rows > 0 && visit_schema_ready($conn) && office_walk_in_times_ready($conn)
            && office_people_ready($conn) && arrival_schema_ready($conn) && campus_gate_types_ready($conn);
    }
    return $ready;
}

/** @throws DomainException before the migration */
function one_visit_require(mysqli $conn): void
{
    if (!one_visit_ready($conn)) {
        throw new DomainException(ONE_VISIT_MIGRATION_MESSAGE);
    }
}

/* ---------- Reading a visit ---------- */

/**
 * Where a stop stands: "way" (on the way, or its turn comes), "here", "done", "booked" (approved
 * for later today), "ask" (waits for the office's answer) or "gone" (cancelled, declined).
 */
function visit_stop_state(array $stop, DateTimeImmutable $now): string
{
    if ($stop["status"] === "completed") {
        return "done";
    }
    if (in_array($stop["status"], ["pending_approval", "reschedule_proposed"], true)) {
        return "ask";
    }
    if (!in_array($stop["status"], ["checked_in", "approved"], true)) {
        return "gone";
    }
    if ($stop["status"] === "checked_in" && !empty($stop["arrived_at"])) {
        return "here";
    }
    return $stop["visit_type"] !== "walk_in" && strtotime((string) $stop["scheduled_start_at"]) > $now->getTimestamp() + VISIT_DUE_MINUTES * 60
        ? "booked" : "way";
}

/**
 * The stops with their state, and which one is where: "here" the office they are at, "next" the
 * office they go to now, "later" the first one with a time later today.
 *
 * @return array{stops:array<int, array>, here:?array, next:?array, later:?array}
 */
function visit_flow(array $stops, DateTimeImmutable $now): array
{
    $flow = ["stops" => [], "here" => null, "next" => null, "later" => null];
    foreach ($stops as $stop) {
        $stop["state"] = visit_stop_state($stop, $now);
        $flow["stops"][] = $stop;
        if ($stop["state"] === "here") {
            $flow["here"] = $stop;
        } elseif ($stop["state"] === "way") {
            $flow["next"] = $flow["next"] ?? $stop;
        }
        // Something to come back for: a time that hasn't started, approved or asked for.
        if ($flow["later"] === null && $stop["visit_type"] !== "walk_in" && in_array($stop["state"], ["booked", "ask", "way"], true)
            && strtotime((string) $stop["scheduled_end_at"]) > $now->getTimestamp()
            && substr((string) $stop["scheduled_start_at"], 0, 10) === $now->format("Y-m-d")) {
            $flow["later"] = $stop;
        }
    }
    return $flow;
}

/** One line about a stop of visit_flow(), for the visitor, the offices and the guard. */
function visit_stop_line(array $stop, array $flow, DateTimeImmutable $now): string
{
    $clock = fn (?string $at): string => $at ? date("g:i A", (int) strtotime($at)) : "";
    $nowSql = $now->format("Y-m-d H:i:s");
    switch ($stop["state"]) {
        case "done":
            return "Done " . $clock($stop["completed_at"]);
        case "here":
            return "Since " . $clock($stop["arrived_at"]);
        case "booked":
            return $clock($stop["scheduled_start_at"]);
        case "ask":
            return $clock($stop["scheduled_start_at"]) . ", waiting for " . ($stop["status"] === "pending_approval" ? "the office" : "the visitor");
        case "gone":
            return ["rejected" => "Declined", "unanswered" => "No answer"][$stop["status"]] ?? "Cancelled";
    }
    if ($stop["visit_type"] !== "walk_in") {
        return $clock($stop["scheduled_start_at"]);
    }
    if (walk_in_has_time($stop, $now)) {
        $kept = $stop["time_kept_until"] ? $clock($stop["time_kept_until"]) : "";
        if ($stop["time_start_at"] > $nowSql) {
            return $clock($stop["time_start_at"]) . ($kept !== "" ? ", kept until {$kept}" : "");
        }
        return $kept !== "" ? "Time kept until {$kept}" : "On the way";
    }
    if (!empty($stop["time_start_at"])) {
        return "Time no longer kept";
    }
    if (!empty($stop["time_lost_at"])) {
        return "No set time";
    }
    // Its turn comes after the office before it.
    $before = null;
    foreach ($flow["stops"] as $other) {
        if ((int) $other["id"] === (int) $stop["id"]) {
            break;
        }
        if (in_array($other["state"], ["here", "way"], true)) {
            $before = $other;
        }
    }
    return $before ? "After " . walk_in_the_office((string) $before["office_code"]) : "On the way";
}

/**
 * Someone who is inside, by any appointment of theirs: a visit, or an appointment that hasn't
 * become one yet.
 *
 * @return ?array{id:int, visit_id:?int, visit:?array, stops:array, name:string, number:string, user_id:int,
 *     checked_in_at:string, paused_at:?string}
 */
function visit_inside(mysqli $conn, int $appointmentId): ?array
{
    $visit = visit_for_appointment($conn, $appointmentId);
    $stops = $visit ? visit_stops($conn, (int) $visit["id"]) : visit_stop_rows($conn, "id", $appointmentId);
    if (!$stops || ($visit ? $visit["status"] : $stops[0]["status"]) !== "checked_in") {
        return null;
    }
    return visit_inside_entry($visit, $stops);
}

function visit_inside_entry(?array $visit, array $stops): array
{
    $first = $stops[0];
    return [
        "id" => $visit && !empty($visit["tracking_appointment_id"]) ? (int) $visit["tracking_appointment_id"] : (int) $first["id"],
        "visit_id" => $visit ? (int) $visit["id"] : null,
        "visit" => $visit,
        "stops" => $stops,
        "name" => trim((string) $first["visitor_full_name"]) ?: "Visitor",
        "number" => (string) ($visit["visit_code"] ?? $first["registration_code"]),
        "user_id" => (int) $first["visitor_user_id"],
        "checked_in_at" => (string) ($visit["checked_in_at"] ?? $first["checked_in_at"]),
        "paused_at" => $visit["paused_at"] ?? null,
    ];
}

/** Everyone inside now, or out for now, by name. @return list<array> visit_inside() entries */
function visit_everyone_inside(mysqli $conn): array
{
    $list = [];
    $singles = $conn->query("SELECT id FROM appointments WHERE status = 'checked_in' AND visit_id IS NULL ORDER BY id LIMIT 500");
    foreach ($singles->fetch_all(MYSQLI_ASSOC) as $row) {
        $list[] = visit_inside_entry(null, visit_stop_rows($conn, "id", (int) $row["id"]));
    }
    $visits = $conn->query("SELECT * FROM visits WHERE status = 'checked_in' ORDER BY id LIMIT 500");
    foreach ($visits->fetch_all(MYSQLI_ASSOC) as $visit) {
        $stops = visit_stops($conn, (int) $visit["id"]);
        if ($stops) {
            $list[] = visit_inside_entry($visit, $stops);
        }
    }
    usort($list, fn (array $a, array $b): int => strcasecmp($a["name"], $b["name"]) ?: strcmp($a["checked_in_at"], $b["checked_in_at"]));
    return $list;
}

/** The visit a visitor account has on campus now, or null. */
function visit_running_for(mysqli $conn, int $visitorUserId): ?array
{
    $stmt = $conn->prepare(
        "SELECT a.id FROM appointments a LEFT JOIN visits v ON v.id = a.visit_id
         WHERE a.visitor_user_id = ? AND ((a.visit_id IS NULL AND a.status = 'checked_in') OR v.status = 'checked_in')
         ORDER BY COALESCE(v.checked_in_at, a.checked_in_at) DESC, a.id ASC LIMIT 1"
    );
    $stmt->bind_param("i", $visitorUserId);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_row();
    $stmt->close();
    return $row ? visit_inside($conn, (int) $row[0]) : null;
}

/** Where the visitor is now (gate_pass_where()): a site, or between two. */
function visit_where(mysqli $conn, array $entry): array
{
    return gate_pass_where(
        presence_campus($conn),
        gate_pass_list($conn, $entry["id"]),
        gate_pass_stops($conn, $entry["id"], $entry["visit_id"])
    );
}

function visit_first_name(string $name): string
{
    return explode(" ", trim($name))[0] ?: "The visitor";
}

/* ---------- Changing a visit ---------- */

/**
 * Runs [$work] on a visit of someone inside, in one transaction, with the times of [$codes] and of
 * the visit's own offices locked. A visit to one office becomes one that can grow first.
 *
 * [$work] gets the visit row and must return its answer.
 *
 * @throws DomainException when the visitor is not inside any more, or is out for now
 */
function visit_change(mysqli $conn, int $appointmentId, array $codes, callable $work, bool $mayBePaused = false): mixed
{
    one_visit_require($conn);
    $entry = visit_inside($conn, $appointmentId);
    if (!$entry) {
        throw new DomainException("This visitor is not inside any more. Refresh the page.");
    }
    $conn->begin_transaction();
    try {
        office_times_lock($conn, array_merge($codes, array_column($entry["stops"], "office_code")));
        $visitId = visit_grow($conn, $entry["id"]);
        $visit = visit_load($conn, $visitId, true);
        if (!$visit || $visit["status"] !== "checked_in") {
            throw new DomainException("This visitor is not inside any more. Refresh the page.");
        }
        if (!$mayBePaused && $visit["paused_at"] !== null) {
            throw new DomainException(visit_first_name($entry["name"]) . " is out for now. The guard lets them in first.");
        }
        $answer = $work($visit);
        $conn->commit();
        return $answer;
    } catch (Throwable $error) {
        $conn->rollback();
        throw $error;
    }
}

/**
 * Makes a checked-in visit to one office into a visit that more offices can join. The number, the
 * QR code, the people and the location sharing stay the same. Call it in a transaction.
 *
 * @return int the visit's id
 */
function visit_grow(mysqli $conn, int $appointmentId): int
{
    $stmt = $conn->prepare(
        "SELECT id, visit_id, visitor_user_id, registration_code, status, checked_in_at, checked_in_by_user_id
         FROM appointments WHERE id = ? LIMIT 1 FOR UPDATE"
    );
    $stmt->bind_param("i", $appointmentId);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if ($row && $row["visit_id"] !== null) {
        return (int) $row["visit_id"];
    }
    if (!$row || $row["status"] !== "checked_in") {
        throw new DomainException("This visitor is not inside any more. Refresh the page.");
    }
    $token = bin2hex(random_bytes(32));
    $insert = $conn->prepare(
        "INSERT INTO visits (visit_code, visitor_user_id, public_token, visit_date, status, tracking_appointment_id, checked_in_at, checked_in_by_user_id)
         VALUES (?, ?, ?, DATE(?), 'checked_in', ?, ?, ?)"
    );
    $insert->bind_param("sissisi", $row["registration_code"], $row["visitor_user_id"], $token, $row["checked_in_at"],
        $appointmentId, $row["checked_in_at"], $row["checked_in_by_user_id"]);
    $insert->execute();
    $visitId = (int) $conn->insert_id;
    $insert->close();
    if ($row["registration_code"] === null) {
        $conn->query("UPDATE visits SET visit_code = CONCAT('MV-', YEAR(visit_date), '-', LPAD(id, 6, '0')) WHERE id = {$visitId}");
    }
    $conn->query("UPDATE appointments SET visit_id = {$visitId}, stop_number = 1 WHERE id = {$appointmentId}");
    $conn->query("UPDATE gate_passes SET visit_id = {$visitId} WHERE appointment_id = {$appointmentId}");
    if (visit_people_schema_ready($conn)) {
        $conn->query("UPDATE visit_people SET visit_id = {$visitId}, appointment_id = NULL WHERE appointment_id = {$appointmentId}");
    }
    return $visitId;
}

/** Ends one office of a visit; the visit goes on. [$how] is null when the office itself ended it. */
function visit_end_stop(mysqli $conn, array $stop, ?int $actorUserId, ?string $how, string $note, DateTimeImmutable $now): void
{
    $id = (int) $stop["id"];
    $at = $now->format("Y-m-d H:i:s");
    $stmt = $conn->prepare(
        "UPDATE appointments SET status = 'completed', status_updated_at = NOW(), completed_at = ?, completed_by_user_id = ?, done_how = ?
         WHERE id = ? AND status = 'checked_in'"
    );
    $stmt->bind_param("sisi", $at, $actorUserId, $how, $id);
    $stmt->execute();
    $changed = $stmt->affected_rows;
    $stmt->close();
    if ($changed > 0) {
        visit_history($conn, $id, "checked_in", "completed", $actorUserId, $note);
    }
}

/**
 * The turn of the next office has come: a walk-in there keeps its time from now, or gets the next
 * free one. Nothing happens while the visitor is at an office, or when they chose to go and wait.
 * [$again] gives a new time to one whose kept time has passed. [$leaving]: the visitor said their
 * meeting is over, before the office did. Lock the offices first.
 */
function visit_move_on(mysqli $conn, int $visitId, DateTimeImmutable $now, bool $again = false, bool $leaving = false): void
{
    $visit = visit_load($conn, $visitId);
    if (!$visit || $visit["status"] !== "checked_in" || !empty($visit["paused_at"])) {
        return;
    }
    $flow = visit_flow(visit_stops($conn, $visitId), $now);
    $next = $flow["next"];
    if (($flow["here"] && !$leaving) || !$next || $next["visit_type"] !== "walk_in") {
        return;
    }
    if (!empty($next["time_start_at"]) || !empty($next["time_lost_at"])) {
        if (!$again || walk_in_has_time($next, $now)) {
            return;
        }
    }
    $where = visit_where($conn, visit_inside_entry($visit, $flow["stops"]));
    $time = walk_in_keep_time($conn, (int) $next["id"], $now, campus_sites_apart($where["site"], campus_office_site(presence_campus($conn), (string) $next["office_code"])));
    if ($time) {
        visit_notify_visitor($conn, (int) $next["visitor_user_id"], (int) $next["id"], "visit.next_time",
            "Next: " . appointment_office_label((string) $next["office_code"]),
            walk_in_time_line($time["start"], $time["kept_until"], $now)["line"], ["visit_id" => $visitId]);
    }
}

/* ---------- Adding an office ---------- */

/**
 * How someone inside can go to an office now: the choices for the visitor, an office or the guard.
 *
 * how: "go" (a time is kept), "wait" (go there with no set time) or "later" (ask for a time today).
 *
 * @param array $entry visit_inside()
 * @return array{office:array, blocked:?string, choices:list<array>, later_times:list<array>, other_site:string}
 */
function visit_choices(mysqli $conn, array $entry, string $officeCode, ?array $person, DateTimeImmutable $now, bool $forVisitor): array
{
    $label = appointment_office_label($officeCode);
    $offer = walk_in_offer($conn, $officeCode, $label, $person, $now);
    $flow = visit_flow($entry["stops"], $now);
    $campus = presence_campus($conn);
    $site = campus_office_site($campus, $officeCode);
    $where = visit_where($conn, $entry);
    $far = campus_sites_apart($where["site"], $site);
    $who = $forVisitor ? "you" : "them";
    $clock = fn (string $at): string => date("g:i A", (int) strtotime($at));

    $choices = [];
    if ($offer["blocked"] === null && $flow["next"]) {
        $choices[] = [
            "how" => "go", "title" => "After " . walk_in_the_office((string) $flow["next"]["office_code"]),
            "note" => "The time is kept once that office is done.", "start" => null, "kept_until" => null,
        ];
    } elseif ($offer["blocked"] === null) {
        if ($offer["start"] !== null) {
            $until = walk_in_kept_until($offer["start"], $now, $far);
            $kept = "Kept for {$who} until " . $clock($until) . ".";
            $choices[] = match ($offer["kind"]) {
                "free" => ["how" => "go", "title" => "Go now", "note" => "Free now. {$kept}"],
                "shut" => ["how" => "go", "title" => "When it opens, " . $clock($offer["start"]), "note" => $kept],
                default => ["how" => "go", "title" => "Next free time, " . $clock($offer["start"]), "note" => $kept],
            } + ["start" => $offer["start"], "kept_until" => $until];
        }
        if ($offer["start"] === null || $offer["kind"] === "next") {
            $choices[] = [
                "how" => "wait", "title" => "Go now and wait",
                "note" => ($forVisitor ? "You" : "They") . " may wait, or be asked to come back.", "start" => null, "kept_until" => null,
            ];
        }
    }
    $times = [];
    foreach (office_times_day(office_times_load($conn, $officeCode, $now, $now), $now->format("Y-m-d"), $person) as $slot) {
        if ($slot["start"] > $now->format("Y-m-d H:i:s")) {
            $times[] = ["start" => $slot["start"], "end" => $slot["end"], "free" => $slot["free"], "why" => $slot["why"]];
        }
    }
    if (array_filter($times, fn (array $slot): bool => $slot["free"])) {
        $choices[] = ["how" => "later", "title" => "Later today", "note" => "The office approves the time first.", "start" => null, "kept_until" => null];
    }
    return [
        "office" => ["code" => $officeCode, "name" => $label, "site" => $site],
        "blocked" => $choices ? null : ($offer["blocked"] ?? "The office has no time left today."),
        // Why "go" isn't there, when only a later time is possible.
        "why" => $offer["blocked"] ?? $offer["why"],
        "choices" => $choices,
        "later_times" => $times,
        "other_site" => $far ? $site : "",
    ];
}

/**
 * The offices someone inside can go to next, with what each can offer now. Offices already in the
 * visit and not done yet are left out.
 *
 * @return list<array{code:string, name:string, site:string, past_gate:bool, kind:string, line:string, can_add:bool}>
 */
function visit_office_options(mysqli $conn, array $entry, DateTimeImmutable $now, string $exceptOffice = ""): array
{
    $taken = [$exceptOffice => true];
    foreach ($entry["stops"] as $stop) {
        if (in_array(visit_stop_state($stop, $now), ["way", "here", "booked", "ask"], true)) {
            $taken[(string) $stop["office_code"]] = true;
        }
    }
    $campus = presence_campus($conn);
    $where = visit_where($conn, $entry);
    $list = [];
    foreach (appointment_office_bookable_map() as $code => $name) {
        if (isset($taken[(string) $code])) {
            continue;
        }
        $offer = walk_in_offer($conn, (string) $code, (string) $name, null, $now);
        $site = campus_office_site($campus, (string) $code);
        $list[] = [
            "code" => (string) $code,
            "name" => (string) $name,
            "site" => $site,
            "past_gate" => campus_sites_apart($where["site"], $site),
            "kind" => $offer["kind"],
            "line" => $offer["line"],
            // Closed for the next hour, but a later time today can still be asked for.
            "can_add" => $offer["blocked"] === null || $offer["kind"] === "shut" || str_starts_with($offer["line"], "Opens ") && str_contains($offer["line"], ":"),
        ];
    }
    usort($list, fn (array $a, array $b): int => strcasecmp($a["name"], $b["name"]));
    return $list;
}

/**
 * Adds an office to the visit of someone inside.
 *
 * @param array{office_code:string, how:string, start?:?string, person?:?array, purpose?:string, subject?:string,
 *     additional_details?:string} $add
 * @param array{by:string, user_id:?int, office_code?:?string} $actor by: visitor, office or guard
 * @return array{appointment_id:int, visit_id:int, state:string, line:string, undo_id:?int}
 * @throws DomainException when it can't be added
 */
function visit_add_office(mysqli $conn, int $appointmentId, array $add, array $actor, ?DateTimeImmutable $now = null): array
{
    $now = $now ?: new DateTimeImmutable("now");
    $code = strtoupper(trim((string) $add["office_code"]));
    $offices = appointment_office_bookable_map();
    if (!isset($offices[$code])) {
        throw new DomainException("Choose an office from the list.");
    }
    $how = (string) $add["how"];
    if (!in_array($how, ["go", "wait", "later"], true)) {
        throw new DomainException("Choose when to go.");
    }
    return visit_change($conn, $appointmentId, [$code], function (array $visit) use ($conn, $add, $actor, $now, $code, $offices, $how): array {
        $visitId = (int) $visit["id"];
        $stops = visit_stops($conn, $visitId, true);
        $flow = visit_flow($stops, $now);
        foreach ($flow["stops"] as $stop) {
            if ($stop["office_code"] === $code && in_array($stop["state"], ["way", "here", "booked", "ask"], true)) {
                throw new DomainException("{$offices[$code]} is already in this visit.");
            }
        }
        if (count($stops) >= VISIT_MAX_OFFICES) {
            throw new DomainException("This visit already has " . VISIT_MAX_OFFICES . " offices.");
        }
        $before = visit_snapshot($conn, $visitId);
        $person = $add["person"] ?? null;
        $first = $stops[0];
        $start = $now;
        $end = $now->modify("+" . GATE_VISIT_HOURS . " hours");
        $offer = null;
        if ($how === "later") {
            [$start, $end] = visit_later_time($conn, $code, $person, (string) ($add["start"] ?? ""), $now);
        } else {
            $offer = walk_in_offer($conn, $code, $offices[$code], $person, $now);
            if ($offer["blocked"] !== null) {
                throw new DomainException($offer["blocked"]);
            }
        }
        $by = (string) $actor["by"];
        $from = $by === "office" ? (string) $actor["office_code"] : null;
        $sentBy = $by === "office" ? "Sent by " . walk_in_the_office((string) $from) : ($by === "guard" ? "Sent by the guard" : "");
        $subject = trim((string) ($add["subject"] ?? "")) ?: ($sentBy ?: "Added during the visit");
        $id = visit_insert_stop($conn, $visitId, $first, [
            "office_code" => $code,
            "visit_type" => $how === "later" ? "appointment" : "walk_in",
            // Staff send someone on for the reason they came.
            "purpose" => trim((string) ($add["purpose"] ?? "")) ?: (string) (($flow["here"] ?? $first)["purpose"]),
            "subject" => $subject,
            "additional_details" => (string) ($add["additional_details"] ?? ""),
            "start" => $start,
            "end" => $end,
            "status" => $how === "later" ? "pending_approval" : "checked_in",
            "person" => $person,
            "added_by" => $by,
            "added_by_office" => $from,
            "note" => $by === "visitor" ? "Added by the visitor while inside" : $sentBy . " while the visitor was inside",
        ], $actor["user_id"], $now);

        if ($how === "wait" || ($how === "go" && !$flow["next"] && $offer["start"] === null)) {
            // No set time: marked, so it doesn't get one when its turn comes.
            $conn->query("UPDATE appointments SET time_lost_at = NOW() WHERE id = {$id}");
        } elseif ($how === "go" && !$flow["next"]) {
            $where = visit_where($conn, visit_inside_entry($visit, $stops));
            $far = campus_sites_apart($where["site"], campus_office_site(presence_campus($conn), $code));
            walk_in_set_time($conn, $id, $offer["start"], $offer["end"], walk_in_kept_until($offer["start"], $now, $far));
        }

        $flow = visit_flow(visit_stops($conn, $visitId), $now);
        $stop = array_values(array_filter($flow["stops"], fn (array $s): bool => (int) $s["id"] === $id))[0];
        $line = visit_stop_line($stop, $flow, $now);
        $name = (string) $first["visitor_full_name"];
        visit_notify_office($conn, $id, $code,
            $how === "later" ? "appointment_request" : "walk_in_created",
            $how === "later" ? "New appointment request" : "Visitor on the way",
            $how === "later" ? "{$name} is inside now and asks for " . $start->format("g:i A") . " today."
                : "{$name} is inside and coming to " . ($person["name"] ?? $offices[$code]) . ". {$line}.");
        if ($by !== "visitor") {
            visit_notify_visitor($conn, (int) $first["visitor_user_id"], $id, "visit.office_added", "{$offices[$code]} added to your visit",
                ($how === "later" ? "The office answers first. " : "") . "{$line}. No new pass is needed.", ["visit_id" => $visitId]);
        }
        visit_audit($conn, $actor["user_id"], $id, "visit.office_added", $visitId, [
            "office_code" => $code, "how" => $how, "by" => $by, "from_office_code" => $from, "line" => $line,
        ]);
        return [
            "appointment_id" => $id,
            "visit_id" => $visitId,
            "state" => $stop["state"],
            "line" => $line,
            "undo_id" => $by === "visitor" ? null : visit_undo_save($conn, $visitId, "sent", $actor["user_id"], $before),
        ];
    });
}

/** The chosen later time today, checked again. @return array{0:DateTimeImmutable, 1:DateTimeImmutable} */
function visit_later_time(mysqli $conn, string $officeCode, ?array $person, string $startText, DateTimeImmutable $now): array
{
    foreach (office_times_day(office_times_load($conn, $officeCode, $now, $now), $now->format("Y-m-d"), $person) as $slot) {
        if ($slot["start"] === $startText && $slot["start"] > $now->format("Y-m-d H:i:s")) {
            if (!$slot["free"]) {
                break;
            }
            return [new DateTimeImmutable($slot["start"]), new DateTimeImmutable($slot["end"])];
        }
    }
    throw new DomainException("That time was just taken. Choose another one.");
}

/** Inserts one more office for the visitor of [$first], and puts the stops in order. */
function visit_insert_stop(mysqli $conn, int $visitId, array $first, array $stop, ?int $actorUserId, DateTimeImmutable $now): int
{
    $token = bin2hex(random_bytes(32));
    $start = $stop["start"]->format("Y-m-d H:i:s");
    $end = $stop["end"]->format("Y-m-d H:i:s");
    $inside = $stop["status"] === "checked_in";
    $at = $inside ? $now->format("Y-m-d H:i:s") : null;
    $row = [
        "public_token" => $token,
        "office_code" => $stop["office_code"],
        "visitor_full_name" => $first["visitor_full_name"],
        "visitor_email" => $first["visitor_email"],
        "contact_number" => $first["contact_number"],
        "device_name" => $first["device_name"],
        "visit_type" => $stop["visit_type"],
        "purpose" => mb_substr($stop["purpose"], 0, 100),
        "destination" => appointment_office_label($stop["office_code"]),
        "subject" => mb_substr($stop["subject"], 0, 150),
        "additional_details" => $stop["additional_details"] ?? "",
        "appointment_at" => $start,
        "scheduled_start_at" => $start,
        "scheduled_end_at" => $end,
        "visitor_user_id" => $first["visitor_user_id"],
        "visit_id" => $visitId,
        "status" => $stop["status"],
        "approved_at" => $at,
        "checked_in_at" => $at,
        "added_by" => $stop["added_by"],
        "added_by_office" => $stop["added_by_office"],
        "person_id" => $stop["person"]["id"] ?? null,
        "person_name" => $stop["person"]["name"] ?? null,
    ];
    if (gate_schema_ready($conn)) {
        $row["registration_source"] = $first["registration_source"] ?? "app";
    }
    $stmt = $conn->prepare(
        "INSERT INTO appointments (" . implode(", ", array_keys($row)) . ") VALUES (" . implode(", ", array_fill(0, count($row), "?")) . ")"
    );
    $values = array_values($row);
    $stmt->bind_param(str_repeat("s", count($values)), ...$values);
    $stmt->execute();
    $id = (int) $conn->insert_id;
    $stmt->close();
    $number = "V-" . $now->format("Y") . "-" . str_pad((string) $id, 6, "0", STR_PAD_LEFT);
    $conn->query("UPDATE appointments SET registration_code = '{$number}' WHERE id = {$id}");
    $history = $conn->prepare(
        "INSERT INTO appointment_status_history (appointment_id, from_status, to_status, changed_by_user_id, note) VALUES (?, NULL, ?, ?, ?)"
    );
    $history->bind_param("isis", $id, $stop["status"], $actorUserId, $stop["note"]);
    $history->execute();
    $history->close();
    visit_renumber_stops($conn, $visitId);
    return $id;
}

/**
 * Takes an office the visitor hasn't reached out of their visit. Its time opens to others.
 *
 * @throws DomainException when they are there, it is done, or it is the only one
 */
function visit_remove_office(mysqli $conn, int $appointmentId, int $visitorUserId, ?DateTimeImmutable $now = null): void
{
    $now = $now ?: new DateTimeImmutable("now");
    visit_change($conn, $appointmentId, [], function (array $visit) use ($conn, $appointmentId, $visitorUserId, $now): void {
        $visitId = (int) $visit["id"];
        $stops = visit_flow(visit_stops($conn, $visitId, true), $now)["stops"];
        $stop = array_values(array_filter($stops, fn (array $s): bool => (int) $s["id"] === $appointmentId))[0];
        if (!in_array($stop["state"], ["way", "booked", "ask"], true)) {
            throw new DomainException($stop["state"] === "here" ? "You're at this office now." : "This office is not waiting for you any more.");
        }
        if (count(array_filter($stops, fn (array $s): bool => $s["state"] !== "gone")) < 2) {
            throw new DomainException("This is your only office. Show your pass at the gate when you leave.");
        }
        $stmt = $conn->prepare(
            "UPDATE appointments SET status = 'cancelled', status_updated_at = NOW(), cancelled_at = NOW(), cancelled_by_user_id = ? WHERE id = ?"
        );
        $stmt->bind_param("ii", $visitorUserId, $appointmentId);
        $stmt->execute();
        $stmt->close();
        visit_withdraw_open_proposals($conn, $appointmentId);
        visit_history($conn, $appointmentId, (string) $stop["status"], "cancelled", $visitorUserId, "Removed by the visitor during the visit");
        visit_notify_office($conn, $appointmentId, (string) $stop["office_code"], "appointment.cancelled", "Visitor not coming",
            $stop["visitor_full_name"] . " took your office out of today's visit.");
        visit_audit($conn, $visitorUserId, $appointmentId, "visit.office_removed", $visitId, ["office_code" => (string) $stop["office_code"]]);
        visit_move_on($conn, $visitId, $now);
    });
}

/* ---------- At an office ---------- */

/**
 * The visitor is at the office now. The office before it is done by itself. Someone inside who
 * isn't on the office's list is added.
 *
 * @return array{name:string, done:?string, appointment_id:int, undo_id:int}
 */
function visit_receive(mysqli $conn, int $appointmentId, string $officeCode, int $userId, ?DateTimeImmutable $now = null): array
{
    $now = $now ?: new DateTimeImmutable("now");
    return visit_change($conn, $appointmentId, [$officeCode], function (array $visit) use ($conn, $officeCode, $userId, $now): array {
        $visitId = (int) $visit["id"];
        $before = visit_snapshot($conn, $visitId);
        $stops = visit_flow(visit_stops($conn, $visitId, true), $now)["stops"];
        $mine = null;
        foreach ($stops as $stop) {
            if ($stop["office_code"] === $officeCode && $stop["state"] === "here") {
                throw new DomainException(visit_first_name((string) $stop["visitor_full_name"]) . " is already here.");
            }
            if ($mine === null && $stop["office_code"] === $officeCode && in_array($stop["state"], ["way", "booked", "ask"], true)) {
                $mine = $stop;
            }
        }
        $at = $now->format("Y-m-d H:i:s");
        if ($mine) {
            $id = (int) $mine["id"];
            if ($mine["status"] !== "checked_in") {
                $approve = $conn->prepare(
                    "UPDATE appointments SET status = 'checked_in', status_updated_at = NOW(), checked_in_at = ?,
                            approved_at = COALESCE(approved_at, ?), approved_by_user_id = COALESCE(approved_by_user_id, ?) WHERE id = ?"
                );
                $approve->bind_param("ssii", $at, $at, $userId, $id);
                $approve->execute();
                $approve->close();
                visit_withdraw_open_proposals($conn, $id);
                visit_history($conn, $id, (string) $mine["status"], "checked_in", $userId, "Received at the office");
            }
        } else {
            $id = visit_insert_stop($conn, $visitId, $stops[0], [
                "office_code" => $officeCode, "visit_type" => "walk_in", "purpose" => (string) $stops[0]["purpose"], "subject" => "Walked in from inside the campus",
                "start" => $now, "end" => $now->modify("+" . GATE_VISIT_HOURS . " hours"), "status" => "checked_in", "person" => null,
                "added_by" => "office", "added_by_office" => $officeCode, "note" => "Received at the office; the visitor was inside",
            ], $userId, $now);
        }
        $done = visit_leave_office($conn, $stops, $id, $officeCode, $now);
        $arrive = $conn->prepare("UPDATE appointments SET arrived_at = ?, arrival_method = 'office' WHERE id = ?");
        $arrive->bind_param("si", $at, $id);
        $arrive->execute();
        $arrive->close();
        walk_in_at_office($conn, $id, $now, true);
        visit_audit($conn, $userId, $id, "visit.received", $visitId, ["office_code" => $officeCode, "done_office" => $done, "found" => !$mine]);
        return [
            "name" => (string) $stops[0]["visitor_full_name"],
            "done" => $done,
            "appointment_id" => $id,
            "undo_id" => visit_undo_save($conn, $visitId, "received", $userId, $before),
        ];
    });
}

/**
 * Ends every office the visitor was at, because [$officeCode] has them now.
 *
 * @param array $stops visit_flow() stops
 * @return ?string the name of the office that was done by itself
 */
function visit_leave_office(mysqli $conn, array $stops, int $exceptId, string $officeCode, DateTimeImmutable $now): ?string
{
    $done = null;
    foreach ($stops as $stop) {
        if ($stop["state"] === "here" && (int) $stop["id"] !== $exceptId) {
            visit_end_stop($conn, $stop, null, "next:" . $officeCode,
                "Done by itself: the visitor is at " . walk_in_the_office($officeCode) . " now", $now);
            $done = appointment_office_label((string) $stop["office_code"]);
        }
    }
    return $done;
}

/**
 * An office's own appointment of a visit is over (Meeting done). The visit goes on.
 *
 * @return array{name:string, undo_id:int}
 */
function visit_meeting_done(mysqli $conn, int $appointmentId, string $officeCode, int $userId, ?DateTimeImmutable $now = null): array
{
    $now = $now ?: new DateTimeImmutable("now");
    return visit_change($conn, $appointmentId, [], function (array $visit) use ($conn, $appointmentId, $officeCode, $userId, $now): array {
        $visitId = (int) $visit["id"];
        $before = visit_snapshot($conn, $visitId);
        $stop = visit_stop_of($conn, $visitId, $appointmentId, $officeCode);
        if ($stop["status"] !== "checked_in") {
            throw new DomainException("This meeting is already over.");
        }
        visit_end_stop($conn, $stop, $userId, null, "Meeting marked done by office personnel", $now);
        visit_notify_visitor($conn, (int) $stop["visitor_user_id"], $appointmentId, "appointment.stop_completed", "Office stop completed",
            appointment_office_label($officeCode) . " marked your meeting as done.", ["visit_id" => $visitId]);
        visit_audit($conn, $userId, $appointmentId, "appointment.stop_completed", $visitId, ["office_code" => $officeCode]);
        visit_move_on($conn, $visitId, $now);
        return ["name" => (string) $stop["visitor_full_name"], "undo_id" => visit_undo_save($conn, $visitId, "done", $userId, $before)];
    });
}

/** The office gives back the time it keeps for someone on the way. They can still come. */
function visit_free_time(mysqli $conn, int $appointmentId, string $officeCode, int $userId): string
{
    return visit_change($conn, $appointmentId, [], function (array $visit) use ($conn, $appointmentId, $officeCode, $userId): string {
        $stop = visit_stop_of($conn, (int) $visit["id"], $appointmentId, $officeCode);
        if (!empty($stop["arrived_at"]) || $stop["status"] !== "checked_in") {
            throw new DomainException("No time is kept for this visitor any more.");
        }
        walk_in_free_time($conn, $appointmentId);
        visit_notify_visitor($conn, (int) $stop["visitor_user_id"], $appointmentId, "visit.time_freed", "Your time is open to others",
            appointment_office_label($officeCode) . " no longer keeps your time. You can still go, and may wait.", ["visit_id" => (int) $visit["id"]]);
        visit_audit($conn, $userId, $appointmentId, "visit.time_freed", (int) $visit["id"], ["office_code" => $officeCode]);
        return (string) $stop["visitor_full_name"];
    });
}

/** @throws DomainException when the appointment isn't this office's part of the visit */
function visit_stop_of(mysqli $conn, int $visitId, int $appointmentId, string $officeCode): array
{
    foreach (visit_stops($conn, $visitId, true) as $stop) {
        if ((int) $stop["id"] === $appointmentId && $stop["office_code"] === $officeCode) {
            return $stop;
        }
    }
    throw new DomainException("This visitor is not on your list any more. Refresh the page.");
}

/* ---------- Undo ---------- */

/** @return array<int, array<string, ?string>> what an undo puts back, by appointment */
function visit_snapshot(mysqli $conn, int $visitId): array
{
    $rows = [];
    $result = $conn->query("SELECT id, " . implode(", ", VISIT_UNDO_COLUMNS) . " FROM appointments WHERE visit_id = {$visitId} ORDER BY id");
    foreach ($result->fetch_all(MYSQLI_ASSOC) as $row) {
        $id = (int) $row["id"];
        unset($row["id"]);
        $rows[$id] = array_map(fn ($value): ?string => $value === null ? null : (string) $value, $row);
    }
    return $rows;
}

function visit_undo_save(mysqli $conn, int $visitId, string $action, ?int $userId, array $before): int
{
    $beforeJson = json_encode($before);
    $afterJson = json_encode(visit_snapshot($conn, $visitId));
    $stmt = $conn->prepare("INSERT INTO visit_undo (visit_id, action, user_id, before_json, after_json) VALUES (?, ?, ?, ?, ?)");
    $stmt->bind_param("isiss", $visitId, $action, $userId, $beforeJson, $afterJson);
    $stmt->execute();
    $id = (int) $conn->insert_id;
    $stmt->close();
    return $id;
}

/**
 * Takes back a Receive, Meeting done or Send of the same person, for a few minutes and only while
 * nothing else has happened to the visit.
 *
 * @return string the visitor's name
 */
function visit_undo(mysqli $conn, int $undoId, int $userId): string
{
    one_visit_require($conn);
    $conn->begin_transaction();
    try {
        $stmt = $conn->prepare(
            "SELECT * FROM visit_undo WHERE id = ? AND user_id = ? AND undone_at IS NULL
               AND created_at > NOW() - INTERVAL " . VISIT_UNDO_MINUTES . " MINUTE LIMIT 1 FOR UPDATE"
        );
        $stmt->bind_param("ii", $undoId, $userId);
        $stmt->execute();
        $undo = $stmt->get_result()->fetch_assoc();
        $stmt->close();
        $visit = $undo ? visit_load($conn, (int) $undo["visit_id"], true) : null;
        if (!$visit || $visit["status"] !== "checked_in") {
            throw new DomainException("It is too late to undo this.");
        }
        $visitId = (int) $visit["id"];
        $before = json_decode((string) $undo["before_json"], true);
        $after = json_decode((string) $undo["after_json"], true);
        $seen = fn (array $rows): array => array_map(fn (array $row): array => [$row["status"], $row["arrived_at"], $row["completed_at"]], $rows);
        if ($seen(visit_snapshot($conn, $visitId)) != $seen($after)) {
            throw new DomainException("The visit has changed since, so this can't be undone.");
        }
        $name = (string) (visit_stops($conn, $visitId)[0]["visitor_full_name"] ?? "Visitor");
        $set = implode(", ", array_map(fn (string $column): string => "{$column} = ?", VISIT_UNDO_COLUMNS));
        $restore = $conn->prepare("UPDATE appointments SET {$set}, status_updated_at = NOW() WHERE id = ? AND visit_id = ?");
        foreach ($after as $id => $row) {
            $id = (int) $id;
            if (!isset($before[$id])) {
                // The office was added by the tap that is taken back.
                $conn->query("DELETE FROM appointments WHERE id = {$id} AND visit_id = {$visitId}");
                continue;
            }
            if ($before[$id] === $row) {
                continue;
            }
            $values = array_map(fn (string $column): ?string => $before[$id][$column], VISIT_UNDO_COLUMNS);
            $restore->bind_param(str_repeat("s", count($values)) . "ii", ...[...$values, $id, $visitId]);
            $restore->execute();
            if ($before[$id]["status"] !== $row["status"]) {
                visit_history($conn, $id, (string) $row["status"], (string) $before[$id]["status"], $userId, "Undone by staff");
            }
        }
        $restore->close();
        visit_renumber_stops($conn, $visitId);
        $conn->query("UPDATE visit_undo SET undone_at = NOW() WHERE id = " . (int) $undoId);
        visit_audit($conn, $userId, (int) $visit["tracking_appointment_id"] ?: null, "visit.undone", $visitId, ["action" => (string) $undo["action"]]);
        $conn->commit();
        return $name;
    } catch (Throwable $error) {
        $conn->rollback();
        throw $error;
    }
}

/* ---------- At the gate ---------- */

/**
 * The visitor leaves the site at the gate, for an office at the other one. The office they were at
 * is done by itself; the next one keeps their time longer (visit_move_on()).
 */
function visit_left_site(mysqli $conn, int $appointmentId, DateTimeImmutable $now): void
{
    if (!one_visit_ready($conn)) {
        return;
    }
    $entry = visit_inside($conn, $appointmentId);
    // One office only: they leave it for nothing else, so there is nothing to move on to.
    if (!$entry || count($entry["stops"]) < 2) {
        return;
    }
    visit_change($conn, $appointmentId, [], function (array $visit) use ($conn, $now): void {
        visit_leave_for_gate($conn, (int) $visit["id"], $now);
        visit_move_on($conn, (int) $visit["id"], $now);
    }, true);
}

/**
 * Security lets a visitor through to the other site, or in from it: from a scan of the pass
 * (scan_gate_pass.php) or from the Visitors page (inside_visits.php). Decided again here, so a page
 * left open while things changed can't note the wrong thing.
 *
 * @param string $kind "let_through" or "let_in"
 * @return ?array gate_pass_decide(), or null when that isn't the next thing at this gate any more
 */
function visit_pass_gate(mysqli $conn, int $trackingId, ?int $visitId, string $kind, array $gate, int $userId): ?array
{
    $decision = gate_pass_decide($conn, $gate, ["id" => $trackingId, "visit_id" => $visitId]);
    if ($decision === null || $decision["kind"] !== $kind) {
        return null;
    }
    gate_pass_record($conn, $trackingId, $visitId, $kind, $gate, $userId);
    if ($kind === "let_through") {
        // The office they were at is done by itself, and the next one keeps their time longer.
        visit_left_site($conn, $trackingId, new DateTimeImmutable("now"));
    }
    visit_audit($conn, $userId, $trackingId, $kind === "let_in" ? "gate.let_in" : "gate.let_through", $visitId ?: null, [
        "gate" => $gate["name"],
        "site" => $gate["site"],
        "next_office_code" => $decision["next_stop"]["office_code"],
    ]);
    return $decision;
}

function visit_leave_for_gate(mysqli $conn, int $visitId, DateTimeImmutable $now): void
{
    foreach (visit_flow(visit_stops($conn, $visitId, true), $now)["stops"] as $stop) {
        if ($stop["state"] === "here") {
            visit_end_stop($conn, $stop, null, "gate", "Done by itself: the visitor left this site", $now);
        }
    }
}

/**
 * The visitor goes out and comes back today for a later office. The visit is kept.
 *
 * @return array{name:string, later_label:string, later_at:string}
 * @throws DomainException when nothing is left to come back for
 */
function visit_out_for_now(mysqli $conn, int $appointmentId, ?array $gate, ?int $userId, ?DateTimeImmutable $now = null): array
{
    $now = $now ?: new DateTimeImmutable("now");
    return visit_change($conn, $appointmentId, [], function (array $visit) use ($conn, $gate, $userId, $now): array {
        $visitId = (int) $visit["id"];
        $flow = visit_flow(visit_stops($conn, $visitId, true), $now);
        if (!$flow["later"]) {
            throw new DomainException("No visit is left later today. End the visit instead.");
        }
        visit_leave_for_gate($conn, $visitId, $now);
        foreach ($flow["stops"] as $stop) {
            if ($stop["state"] === "way" && $stop["visit_type"] === "walk_in") {
                walk_in_free_time($conn, (int) $stop["id"]);
            }
        }
        $at = $now->format("Y-m-d H:i:s");
        $pause = $conn->prepare("UPDATE visits SET paused_at = ? WHERE id = ?");
        $pause->bind_param("si", $at, $visitId);
        $pause->execute();
        $pause->close();
        $trackingId = (int) ($visit["tracking_appointment_id"] ?: $flow["stops"][0]["id"]);
        gate_pass_record($conn, $trackingId, $visitId, "out_for_now", $gate, $userId);
        $label = appointment_office_label((string) $flow["later"]["office_code"]);
        $time = date("g:i A", (int) strtotime((string) $flow["later"]["scheduled_start_at"]));
        visit_notify_visitor($conn, (int) $visit["visitor_user_id"], $trackingId, "visit.out_for_now", "Out for now",
            "Your {$time} visit at {$label} is kept. Show the same pass at the gate when you come back.", ["visit_id" => $visitId]);
        visit_audit($conn, $userId, $trackingId, "gate.out_for_now", $visitId, ["gate" => $gate["name"] ?? null, "office_code" => (string) $flow["later"]["office_code"], "at" => $at]);
        return ["name" => (string) $flow["stops"][0]["visitor_full_name"], "later_label" => $label, "later_at" => (string) $flow["later"]["scheduled_start_at"]];
    });
}

/** The visitor is back at the gate; the guard looked at their ID. The same visit goes on. @return string their name */
function visit_back_in(mysqli $conn, int $appointmentId, ?array $gate, int $userId, ?DateTimeImmutable $now = null): string
{
    $now = $now ?: new DateTimeImmutable("now");
    return visit_change($conn, $appointmentId, [], function (array $visit) use ($conn, $gate, $userId, $now): string {
        if ($visit["paused_at"] === null) {
            throw new DomainException("This visitor is inside already.");
        }
        $visitId = (int) $visit["id"];
        $stops = visit_stops($conn, $visitId, true);
        $trackingId = (int) ($visit["tracking_appointment_id"] ?: $stops[0]["id"]);
        $conn->query("UPDATE visits SET paused_at = NULL WHERE id = {$visitId}");
        if (presence_schema_ready($conn)) {
            // The way out is over: the phone's next readings start the count again.
            $conn->query("UPDATE visitor_presence SET state = 'inside', outside_since = NULL, outside_readings = 0 WHERE appointment_id = {$trackingId}");
        }
        gate_pass_record($conn, $trackingId, $visitId, "back", $gate, $userId);
        // What they booked for today while they were out joins as well.
        visit_join_today($conn, $trackingId, $userId, $now);
        visit_move_on($conn, $visitId, $now, true);
        visit_audit($conn, $userId, $trackingId, "gate.back_in", $visitId, ["gate" => $gate["name"] ?? null, "out_since" => (string) $visit["paused_at"]]);
        return (string) $stops[0]["visitor_full_name"];
    }, true);
}

/**
 * The guard's scan covers the whole day: other bookings of the same visitor for today join the
 * visit that was just checked in, so they need no scan of their own. Call it in the check-in's
 * transaction.
 *
 * @return list<string> "2:00 PM, CCI CS Office"
 */
function visit_join_today(mysqli $conn, int $appointmentId, int $guardUserId, DateTimeImmutable $now): array
{
    if (!one_visit_ready($conn)) {
        return [];
    }
    $row = $conn->query("SELECT visit_id, visitor_user_id FROM appointments WHERE id = {$appointmentId}")->fetch_assoc();
    $userId = (int) ($row["visitor_user_id"] ?? 0);
    if ($userId <= 0) {
        return [];
    }
    $visitId = (int) ($row["visit_id"] ?? 0);
    $people = visit_people_schema_ready($conn)
        ? "AND NOT EXISTS (SELECT 1 FROM visit_people p WHERE p.appointment_id = a.id OR (a.visit_id IS NOT NULL AND p.visit_id = a.visit_id))" : "";
    $result = $conn->query(
        "SELECT a.id, a.visit_id, a.status, a.office_code, a.scheduled_start_at FROM appointments a
         LEFT JOIN visits v ON v.id = a.visit_id
         WHERE a.visitor_user_id = {$userId} AND a.id <> {$appointmentId} AND a.visit_type <> 'walk_in'
           AND a.status IN ('approved', 'pending_approval', 'reschedule_proposed')
           AND DATE(a.scheduled_start_at) = '" . $now->format("Y-m-d") . "' AND a.scheduled_end_at > NOW()
           AND (a.visit_id IS NULL OR (v.status = 'open' AND a.visit_id <> {$visitId})) {$people}
         ORDER BY a.scheduled_start_at, a.id FOR UPDATE"
    );
    $joined = [];
    foreach ($result->fetch_all(MYSQLI_ASSOC) as $other) {
        if ($visitId === 0) {
            $visitId = visit_grow($conn, $appointmentId);
        }
        $id = (int) $other["id"];
        $conn->query("UPDATE appointments SET visit_id = {$visitId} WHERE id = {$id}");
        if ($other["visit_id"] !== null) {
            $conn->query("UPDATE visits SET status = 'closed', closed_at = NOW() WHERE id = " . (int) $other["visit_id"] . " AND status = 'open'
                AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.visit_id = visits.id)");
        }
        if ($other["status"] === "approved") {
            $conn->query("UPDATE appointments SET status = 'checked_in', status_updated_at = NOW(), checked_in_at = NOW(), checked_in_by_user_id = {$guardUserId} WHERE id = {$id}");
            visit_history($conn, $id, "approved", "checked_in", $guardUserId, "Joined the visit the guard checked in");
        }
        $joined[] = date("g:i A", (int) strtotime((string) $other["scheduled_start_at"])) . ", " . appointment_office_label((string) $other["office_code"]);
    }
    if ($joined) {
        visit_renumber_stops($conn, $visitId);
        visit_audit($conn, $guardUserId, $appointmentId, "visit.joined", $visitId, ["offices" => $joined]);
    }
    return $joined;
}

/**
 * Someone confirmed outside the campus, with no scan on the way out: a visitor with an office
 * later today is out for now; for anyone else the visit ends (presence_service.php and
 * api/v1/locations.php).
 *
 * @return bool whether the visit ended
 */
function visit_left_campus(mysqli $conn, int $appointmentId, string $since): bool
{
    if (one_visit_ready($conn)) {
        $entry = visit_inside($conn, $appointmentId);
        if ($entry && $entry["paused_at"] !== null) {
            return false;
        }
        if ($entry && visit_flow($entry["stops"], new DateTimeImmutable("now"))["later"]) {
            visit_out_for_now($conn, $appointmentId, null, null, new DateTimeImmutable($since));
            return false;
        }
    }
    return gate_checkout($conn, $appointmentId, null, "left_campus", $since) !== null;
}

/**
 * When visitors were out for now, by visit: [went out, came back] in seconds. From Activity, which
 * has every way back with the time they went out, also when no guard scanned the way out.
 *
 * @param string $since who came back since then
 * @param ?int $trackingId only this visitor, by the appointment their location is shared for
 * @return array<int, list<array{0:int, 1:int}>>
 */
function visit_times_out(mysqli $conn, string $since, ?int $trackingId = null): array
{
    if (!one_visit_ready($conn)) {
        return [];
    }
    $stmt = $conn->prepare(
        "SELECT entity_id, details_json, created_at FROM audit_logs
         WHERE action = 'gate.back_in' AND created_at >= ?" . ($trackingId !== null ? " AND appointment_id = " . $trackingId : "") . " ORDER BY id"
    );
    $stmt->bind_param("s", $since);
    $stmt->execute();
    $times = [];
    foreach ($stmt->get_result()->fetch_all(MYSQLI_ASSOC) as $row) {
        $out = strtotime((string) (json_decode((string) $row["details_json"], true)["out_since"] ?? ""));
        if ($out) {
            $times[(int) $row["entity_id"]][] = [$out, (int) strtotime((string) $row["created_at"])];
        }
    }
    $stmt->close();
    return $times;
}

/* ---------- What pages get ---------- */

/** The stops for the guard, with a line and a state each. */
function visit_stop_payloads(array $flow, DateTimeImmutable $now): array
{
    return array_map(fn (array $stop): array => [
        "appointment_id" => (int) $stop["id"],
        "office_code" => (string) $stop["office_code"],
        "office_label" => appointment_office_label((string) $stop["office_code"]),
        "state" => $stop["state"],
        "line" => visit_stop_line($stop, $flow, $now),
        "person" => $stop["person_name"] ?? null,
    ], array_values(array_filter($flow["stops"], fn (array $stop): bool => $stop["state"] !== "gone")));
}

/**
 * What an office page shows about its own appointments of today: where each visitor stands in
 * their visit. Rows without a running visit are left out.
 *
 * @param list<array> $rows appointments with id, visit_id, status and scheduled_start_at
 * @return array<int, array{state:string, line:string, inside:bool, paused:bool, from:?string, next:?string, kept:bool}>
 *     by appointment id; from and next as "the CCI IT Office"
 */
function visit_office_flows(mysqli $conn, array $rows, DateTimeImmutable $now): array
{
    if (!one_visit_ready($conn)) {
        return [];
    }
    $flows = [];
    $visits = [];
    $today = $now->format("Y-m-d");
    foreach ($rows as $row) {
        $visitId = (int) ($row["visit_id"] ?? 0);
        if ($row["status"] !== "checked_in" && ($visitId === 0 || substr((string) $row["scheduled_start_at"], 0, 10) !== $today)) {
            continue;
        }
        $key = $visitId ?: "a" . (int) $row["id"];
        if (!array_key_exists($key, $visits)) {
            $entry = visit_inside($conn, (int) $row["id"]);
            $visits[$key] = $entry ? visit_flow($entry["stops"], $now) + ["paused" => $entry["paused_at"] !== null] : null;
        }
        $flow = $visits[$key];
        if (!$flow) {
            continue;
        }
        $last = $flow["here"];
        foreach ($flow["stops"] as $stop) {
            if ($stop["state"] === "done" && !$flow["here"] && (!$last || $stop["completed_at"] >= $last["completed_at"])) {
                $last = $stop;
            }
        }
        foreach ($flow["stops"] as $stop) {
            if ((int) $stop["id"] !== (int) $row["id"]) {
                continue;
            }
            $flows[(int) $row["id"]] = [
                "state" => $stop["state"],
                "line" => visit_stop_line($stop, $flow, $now),
                "inside" => !$flow["paused"],
                "paused" => $flow["paused"],
                "from" => $last && (int) $last["id"] !== (int) $row["id"] ? walk_in_the_office((string) $last["office_code"]) : null,
                "next" => $flow["next"] && (int) $flow["next"]["id"] !== (int) $row["id"] ? walk_in_the_office((string) $flow["next"]["office_code"]) : null,
                // A kept time the office can open to others again (Free this time).
                "kept" => $stop["state"] === "way" && $stop["visit_type"] === "walk_in" && walk_in_has_time($stop, $now),
            ];
        }
    }
    return $flows;
}

/** How an office ended by itself, or "" when someone tapped Meeting done. */
function visit_done_note(?string $doneHow): string
{
    if ($doneHow === "gate") {
        return "when they left this site";
    }
    return $doneHow !== null && str_starts_with($doneHow, "next:")
        ? "when " . walk_in_the_office(substr($doneHow, 5)) . " received them" : "";
}

/** People with each visitor who are inside now. @return array<int, list<array>> by entry id */
function visit_people_inside(mysqli $conn, array $entries): array
{
    $lists = [];
    if (!$entries || !visit_people_schema_ready($conn)) {
        return $lists;
    }
    foreach ($entries as $entry) {
        $people = visit_people_list($conn, visit_people_pass_for_row(["id" => $entry["id"], "visit_id" => $entry["visit_id"]]));
        $lists[$entry["id"]] = array_values(array_filter($people, fn (array $p): bool => $p["gate_status"] === "in" && $p["left_at"] === null));
    }
    return $lists;
}

/**
 * Inside campus now, for an office: names, the visit number, when they came in and how many people.
 * Not where they are, not a contact number.
 */
function visit_inside_for_office(mysqli $conn, string $officeCode, DateTimeImmutable $now): array
{
    $entries = array_values(array_filter(visit_everyone_inside($conn), fn (array $entry): bool => $entry["paused_at"] === null));
    $people = visit_people_inside($conn, $entries);
    return array_map(function (array $entry) use ($officeCode, $now, $people): array {
        $state = "";
        foreach ($entry["stops"] as $stop) {
            if ($stop["office_code"] === $officeCode) {
                $one = visit_stop_state($stop, $now);
                $state = $state === "here" || in_array($one, ["done", "gone"], true) ? $state : $one;
            }
        }
        return [
            "id" => $entry["id"],
            "name" => $entry["name"],
            "number" => $entry["number"],
            "checked_in_at" => $entry["checked_in_at"],
            "people_count" => 1 + count($people[$entry["id"]] ?? []),
            "here" => $state === "here",
            "expected" => in_array($state, ["way", "booked", "ask"], true),
        ];
    }, $entries);
}

/**
 * Everyone inside for the guard at [$gate], in groups: crossing (going to the other site through
 * this gate), coming (on the way to this gate), out (out for now), free (no office left) and
 * inside.
 */
function visit_inside_for_guard(mysqli $conn, ?array $gate, DateTimeImmutable $now): array
{
    $campus = presence_campus($conn);
    $gateSite = trim((string) ($gate["site"] ?? ""));
    $entries = visit_everyone_inside($conn);
    $people = visit_people_inside($conn, $entries);
    return array_map(function (array $entry) use ($conn, $campus, $gateSite, $now, $people): array {
        $flow = visit_flow($entry["stops"], $now);
        $where = visit_where($conn, $entry);
        $to = $flow["next"] ?? null;
        $toSite = $to ? campus_office_site($campus, (string) $to["office_code"]) : "";
        $left = array_filter($flow["stops"], fn (array $s): bool => in_array($s["state"], ["way", "here", "booked", "ask"], true));
        $group = "inside";
        if ($entry["paused_at"] !== null) {
            $group = "out";
        } elseif ($where["between"]) {
            $group = $gateSite === "" || $toSite === "" || campus_same_site($toSite, $gateSite) ? "coming" : "inside";
        } elseif ($to && campus_sites_apart($where["site"], $toSite)) {
            // At the gate they come to, also when nobody noted them at the other one.
            $group = $gateSite === "" || campus_same_site($where["site"], $gateSite) ? "crossing"
                : (campus_same_site($toSite, $gateSite) ? "coming" : "inside");
        } elseif (!$left) {
            $group = "free";
        }
        $now2 = $flow["here"] ?? $flow["next"] ?? $flow["later"] ?? null;
        $done = array_filter($flow["stops"], fn (array $s): bool => $s["state"] === "done");
        $last = $done ? end($done) : null;
        $label = fn (array $stop): string => walk_in_the_office((string) $stop["office_code"]);
        $clock = fn (?string $at): string => $at ? date("g:i A", (int) strtotime($at)) : "";
        $line = match ($group) {
            "out" => $flow["later"] ? "Back for " . $clock($flow["later"]["scheduled_start_at"]) : "Out since " . $clock($entry["paused_at"]),
            "crossing", "coming" => $to ? "To " . $label($to) : "",
            "free" => $last ? "Last at " . $label($last) . ", " . $clock($last["completed_at"]) : "No office left",
            default => $where["between"] && $to ? "Between the sites, to " . $label($to)
                : ($now2 ? appointment_office_label((string) $now2["office_code"]) . ($now2["state"] === "booked" ? ", " . $clock($now2["scheduled_start_at"]) : "") : ""),
        };
        return [
            "id" => $entry["id"],
            "visit_id" => $entry["visit_id"],
            "name" => $entry["name"],
            "number" => $entry["number"],
            "checked_in_at" => $entry["checked_in_at"],
            "with" => array_map(fn (array $p): array => ["name" => (string) $p["full_name"], "adult" => (bool) (int) $p["is_adult"]], $people[$entry["id"]] ?? []),
            "app" => ($entry["stops"][0]["registration_source"] ?? "app") !== "gate",
            "group" => $group,
            "line" => ucfirst($line),
            "site" => $where["site"],
            "between" => $where["between"],
            "let_through_at" => $where["between"] ? $where["at"] : null,
            "to_site" => $toSite,
            "paused_at" => $entry["paused_at"],
            "later" => $flow["later"] ? [
                "office_label" => appointment_office_label((string) $flow["later"]["office_code"]),
                "at" => (string) $flow["later"]["scheduled_start_at"],
                "waiting" => $flow["later"]["state"] === "ask",
            ] : null,
            "next" => $to ? ["office_label" => appointment_office_label((string) $to["office_code"]), "site" => $toSite] : null,
            "at_office" => $flow["here"] ? appointment_office_label((string) $flow["here"]["office_code"]) : null,
            "stops" => visit_stop_payloads($flow, $now),
        ];
    }, $entries);
}
