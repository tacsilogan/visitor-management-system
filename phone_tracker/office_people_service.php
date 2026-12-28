<?php
/*
 * People to visit (PEOPLE_AND_WALKINS.md): the people of an office a visitor can ask for when
 * they book. Choosing one is never required.
 *
 * They have no account. Office Personnel keep the list of their own office and the Admin keeps
 * every office's, and each change is written in the activity log. A person has the days and hours
 * visitors can meet them, can be set away through a day, and can be hidden from visitors. They
 * must agree before their name and position are shown.
 *
 * A visit to a person takes one of the office's places at that time, and a person takes one
 * visitor at a time (walk_in_service.php).
 */

require_once __DIR__ . "/appointment_offices.php";
require_once __DIR__ . "/office_availability_service.php";

const OFFICE_PEOPLE_MIGRATION_MESSAGE = "Database update required: import phone_tracker/office_people_migration.sql into phone_tracker.";
const OFFICE_PEOPLE_MAX = 60;
const OFFICE_PEOPLE_LIVE_STATUSES = ["pending_approval", "reschedule_proposed", "approved", "checked_in"];

function office_people_ready(mysqli $conn): bool
{
    static $ready = null;
    if ($ready === null) {
        $table = $conn->query("SHOW TABLES LIKE 'office_people'");
        $column = $conn->query("SHOW COLUMNS FROM appointments LIKE 'person_before'");
        $ready = $table && $table->num_rows > 0 && $column && $column->num_rows > 0;
    }
    return $ready;
}

/** SELECT fragment for who a visit is for; NULLs before the migration. */
function office_people_columns(mysqli $conn, string $alias = ""): string
{
    $prefix = $alias !== "" ? $alias . "." : "";
    return office_people_ready($conn)
        ? ", {$prefix}person_id, {$prefix}person_name, {$prefix}person_before"
        : ", NULL AS person_id, NULL AS person_name, NULL AS person_before";
}

/** @return array{id:int, office_code:string, name:string, position:string, days:int[], from:int, to:int, away_from:?string, away_through:?string, shown:bool, removed:bool} */
function office_person_from_row(array $row): array
{
    $days = array_values(array_unique(array_filter(
        array_map("intval", explode(",", (string) $row["days"])),
        fn (int $day): bool => $day >= 1 && $day <= 7
    )));
    sort($days);
    return [
        "id" => (int) $row["id"],
        "office_code" => (string) $row["office_code"],
        "name" => (string) $row["full_name"],
        "position" => (string) $row["position"],
        "days" => $days,
        "from" => office_time_minutes((string) $row["start_time"]) ?? 480,
        "to" => office_time_minutes((string) $row["end_time"]) ?? 1020,
        "away_from" => $row["away_from"],
        "away_through" => $row["away_through"],
        "shown" => (int) $row["is_shown"] === 1,
        "removed" => $row["removed_at"] !== null,
    ];
}

/**
 * The people of one office, or of every office with a null code, by name.
 *
 * @return list<array> office_person_from_row() rows
 */
function office_people_list(mysqli $conn, ?string $officeCode, bool $onlyShown = false): array
{
    if (!office_people_ready($conn)) {
        return [];
    }
    $sql = "SELECT * FROM office_people WHERE removed_at IS NULL"
        . ($officeCode !== null ? " AND office_code = ?" : "")
        . ($onlyShown ? " AND is_shown = 1" : "")
        . " ORDER BY full_name ASC, id ASC";
    $stmt = $conn->prepare($sql);
    if ($officeCode !== null) {
        $stmt->bind_param("s", $officeCode);
    }
    $stmt->execute();
    $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
    $stmt->close();
    return array_map("office_person_from_row", $rows);
}

/** One person, or null. Removed people are found only with [$withRemoved]. */
function office_person_load(mysqli $conn, int $personId, bool $withRemoved = false): ?array
{
    if ($personId <= 0 || !office_people_ready($conn)) {
        return null;
    }
    $stmt = $conn->prepare("SELECT * FROM office_people WHERE id = ? LIMIT 1");
    $stmt->bind_param("i", $personId);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    if (!$row || ($row["removed_at"] !== null && !$withRemoved)) {
        return null;
    }
    return office_person_from_row($row);
}

/* ---------- Days and hours ---------- */

function office_person_is_away(array $person, string $date): bool
{
    return $person["away_through"] !== null && $date <= $person["away_through"]
        && ($person["away_from"] === null || $date >= $person["away_from"]);
}

/** Whether visitors can meet the person at some time on [$date] ("Y-m-d"). */
function office_person_is_in(array $person, string $date): bool
{
    return in_array((int) date("N", (int) strtotime($date)), $person["days"], true) && !office_person_is_away($person, $date);
}

/** The first day from [$date] on that the person can be met, within two months, or null. */
function office_person_next_day(array $person, string $date): ?string
{
    $day = new DateTimeImmutable($date);
    for ($offset = 0; $offset <= 62; $offset++) {
        $candidate = $day->modify("+{$offset} days")->format("Y-m-d");
        if (office_person_is_in($person, $candidate)) {
            return $candidate;
        }
    }
    return null;
}

/** "today", "tomorrow", "Wed, Jan 6". */
function office_day_words(string $date, DateTimeImmutable $now): string
{
    $days = (int) $now->setTime(0, 0)->diff((new DateTimeImmutable($date))->setTime(0, 0))->format("%r%a");
    return $days === 0 ? "today" : ($days === 1 ? "tomorrow" : date("D, M j", (int) strtotime($date)));
}

/** "8 AM", "1:30 PM". */
function office_minutes_short(int $minutes): string
{
    return str_replace(":00", "", office_minutes_clock($minutes));
}

/** ", in tomorrow" or ", next Wed, Jan 6". */
function office_person_next_text(string $date, DateTimeImmutable $now): string
{
    $words = office_day_words($date, $now);
    return $words === "tomorrow" ? ", in tomorrow" : ", next " . $words;
}

/**
 * Where the person stands now, as one short line: "In today until 5 PM", "Away, back Thu, Jan 7",
 * "Not in today, next Wed, Jan 6".
 *
 * @return array{state:string, text:string} state: in, later, away or off
 */
function office_person_state(array $person, DateTimeImmutable $now): array
{
    $today = $now->format("Y-m-d");
    $minute = (int) $now->format("G") * 60 + (int) $now->format("i");
    $after = $now->modify("+1 day")->format("Y-m-d");
    if (office_person_is_away($person, $today)) {
        $next = office_person_next_day($person, $after);
        return ["state" => "away", "text" => "Away, back " . ($next ? office_day_words($next, $now) : "later")];
    }
    if (!office_person_is_in($person, $today) || $minute >= $person["to"]) {
        $next = office_person_next_day($person, $after);
        return [
            "state" => "off",
            "text" => (office_person_is_in($person, $today) ? "Done for today" : "Not in today")
                . ($next ? office_person_next_text($next, $now) : ""),
        ];
    }
    if ($minute < $person["from"]) {
        return ["state" => "later", "text" => "In today from " . office_minutes_short($person["from"])];
    }
    return ["state" => "in", "text" => "In today until " . office_minutes_short($person["to"])];
}

/** "Mon to Fri, 8 AM to 5 PM". */
function office_person_hours_text(array $person): string
{
    $short = [1 => "Mon", 2 => "Tue", 3 => "Wed", 4 => "Thu", 5 => "Fri", 6 => "Sat", 7 => "Sun"];
    $days = $person["days"];
    $run = count($days) > 2 && $days[count($days) - 1] - $days[0] === count($days) - 1;
    $text = $run ? $short[$days[0]] . " to " . $short[$days[count($days) - 1]]
        : implode(", ", array_map(fn (int $day): string => $short[$day], $days));
    return $text . ", " . office_minutes_short($person["from"]) . " to " . office_minutes_short($person["to"]);
}

/** Why the person can't be met from [$start] to [$end], or null when their own hours allow it. */
function office_person_block_reason(array $person, DateTimeInterface $start, DateTimeInterface $end): ?string
{
    $date = $start->format("Y-m-d");
    if (office_person_is_away($person, $date)) {
        $next = office_person_next_day($person, $date);
        return $person["name"] . " is away" . ($next ? " and back on " . date("D, M j", (int) strtotime($next)) : "") . ".";
    }
    if (!office_person_is_in($person, $date)) {
        return $person["name"] . " is not in on " . OFFICE_DAY_NAMES[(int) $start->format("N")] . "s.";
    }
    $from = (int) $start->format("G") * 60 + (int) $start->format("i");
    $to = $from + intdiv($end->getTimestamp() - $start->getTimestamp(), 60);
    if ($from < $person["from"] || $to > $person["to"]) {
        return $person["name"] . " meets visitors from " . office_minutes_clock($person["from"]) . " to " . office_minutes_clock($person["to"]) . ".";
    }
    return null;
}

/* ---------- What pages and the app get ---------- */

/** For Office Personnel and the Admin. */
function office_person_staff_payload(array $person, DateTimeImmutable $now): array
{
    return [
        "id" => $person["id"],
        "office_code" => $person["office_code"],
        "name" => $person["name"],
        "position" => $person["position"],
        "days" => $person["days"],
        "start_time" => office_minutes_input($person["from"]),
        "end_time" => office_minutes_input($person["to"]),
        "hours_text" => office_person_hours_text($person),
        "away_through" => office_person_is_away($person, $now->format("Y-m-d")) ? $person["away_through"] : null,
        "shown" => $person["shown"],
        "status" => office_person_state($person, $now),
    ];
}

/** For the visitor app: a name and position, and when they are in. */
function office_person_visitor_payload(array $person, DateTimeImmutable $now): array
{
    return [
        "id" => $person["id"],
        "name" => $person["name"],
        "position" => $person["position"],
        "status" => office_person_state($person, $now),
        "days" => $person["days"],
    ];
}

/** Who a visit is for, from an appointment row with office_people_columns(), or null for anyone. */
function office_person_for_row(array $row): ?array
{
    $name = trim((string) ($row["person_name"] ?? ""));
    if ($name === "") {
        return null;
    }
    return [
        "id" => $row["person_id"] !== null ? (int) $row["person_id"] : null,
        "name" => $name,
        "before" => trim((string) ($row["person_before"] ?? "")) ?: null,
    ];
}

/* ---------- Changing the list ---------- */

/**
 * Checks what a person's form sent.
 *
 * @return array{name:string, position:string, days:string, start:string, end:string, shown:int}
 * @throws DomainException naming the first thing to fix
 */
function office_person_clean(array $input): array
{
    $text = fn (mixed $value): string => trim((string) preg_replace('/\s+/u', " ", (string) $value));
    $name = $text($input["name"] ?? "");
    $position = $text($input["position"] ?? "");
    if (mb_strlen($name) < 2 || mb_strlen($name) > 100 || !preg_match('/\p{L}/u', $name)) {
        throw new DomainException("Enter the full name.");
    }
    if (mb_strlen($position) < 2 || mb_strlen($position) > 100) {
        throw new DomainException("Enter the position.");
    }
    $days = array_values(array_unique(array_filter(
        array_map("intval", is_array($input["days"] ?? null) ? $input["days"] : []),
        fn (int $day): bool => $day >= 1 && $day <= 7
    )));
    sort($days);
    if (!$days) {
        throw new DomainException("Choose at least one day.");
    }
    $from = office_time_minutes((string) ($input["start_time"] ?? ""));
    $to = office_time_minutes((string) ($input["end_time"] ?? ""));
    if ($from === null || $to === null || $to <= $from) {
        throw new DomainException("The end time must be later than the start time.");
    }
    if (empty($input["agreed"])) {
        throw new DomainException("Ask the person first, then tick the agreement box.");
    }
    return [
        "name" => $name,
        "position" => $position,
        "days" => implode(",", $days),
        "start" => office_minutes_sql($from),
        "end" => office_minutes_sql($to),
        "shown" => empty($input["shown"]) ? 0 : 1,
    ];
}

/** Adds a person to an office, or changes one (with an id). Returns the person's id. */
function office_person_save(mysqli $conn, string $officeCode, int $personId, array $input, int $actorId): int
{
    $clean = office_person_clean($input);
    $before = null;
    if ($personId > 0) {
        $before = office_person_load($conn, $personId);
        if (!$before || $before["office_code"] !== $officeCode) {
            throw new DomainException("This person is not on the list any more. Refresh the page.");
        }
    } elseif (count(office_people_list($conn, $officeCode)) >= OFFICE_PEOPLE_MAX) {
        throw new DomainException("An office can list up to " . OFFICE_PEOPLE_MAX . " people.");
    }
    foreach (office_people_list($conn, $officeCode) as $other) {
        if ($other["id"] !== $personId && mb_strtolower($other["name"]) === mb_strtolower($clean["name"])) {
            throw new DomainException($other["name"] . " is already on the list.");
        }
    }
    if ($personId > 0) {
        $stmt = $conn->prepare(
            "UPDATE office_people SET full_name = ?, position = ?, days = ?, start_time = ?, end_time = ?, is_shown = ?, updated_by_user_id = ?
             WHERE id = ? AND removed_at IS NULL"
        );
        $stmt->bind_param("sssssiii", $clean["name"], $clean["position"], $clean["days"], $clean["start"], $clean["end"], $clean["shown"], $actorId, $personId);
        $stmt->execute();
        $stmt->close();
        // Visits still to come show the name as it is now; past visits keep the one they had.
        $rename = $conn->prepare(
            "UPDATE appointments SET person_name = ? WHERE person_id = ?
             AND status IN ('pending_approval', 'reschedule_proposed', 'approved', 'checked_in')"
        );
        $rename->bind_param("si", $clean["name"], $personId);
        $rename->execute();
        $rename->close();
        auth_audit($conn, $actorId, "office_person.updated", "office_person", (string) $personId, [
            "office_code" => $officeCode, "name" => $clean["name"],
            "was" => $before["name"] !== $clean["name"] ? $before["name"] : null,
            "shown" => (bool) $clean["shown"],
        ]);
        return $personId;
    }
    $stmt = $conn->prepare(
        "INSERT INTO office_people (office_code, full_name, position, days, start_time, end_time, is_shown, agreed_at, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), ?)"
    );
    $stmt->bind_param("ssssssii", $officeCode, $clean["name"], $clean["position"], $clean["days"], $clean["start"], $clean["end"], $clean["shown"], $actorId);
    $stmt->execute();
    $personId = (int) $conn->insert_id;
    $stmt->close();
    auth_audit($conn, $actorId, "office_person.added", "office_person", (string) $personId, [
        "office_code" => $officeCode, "name" => $clean["name"], "position" => $clean["position"], "shown" => (bool) $clean["shown"],
    ]);
    return $personId;
}

/**
 * Visits booked with the person that haven't started, up to the end of [$through] ("Y-m-d"), or
 * all of them. Walk-ins are left out: they are for right now.
 *
 * @return list<array{id:int, visitor:string, starts_at:string, status:string}>
 */
function office_person_visits(mysqli $conn, int $personId, ?string $through = null, ?string $from = null): array
{
    if (!office_people_ready($conn)) {
        return [];
    }
    $fromSql = ($from ?? date("Y-m-d")) . " 00:00:00";
    $toSql = ($through ?? "9999-12-30") . " 23:59:59";
    $stmt = $conn->prepare(
        "SELECT id, visitor_full_name, scheduled_start_at, status FROM appointments
         WHERE person_id = ? AND visit_type = 'appointment' AND status IN ('pending_approval', 'reschedule_proposed', 'approved')
           AND scheduled_start_at BETWEEN ? AND ? ORDER BY scheduled_start_at ASC LIMIT 200"
    );
    $stmt->bind_param("iss", $personId, $fromSql, $toSql);
    $stmt->execute();
    $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
    $stmt->close();
    return array_map(fn (array $row): array => [
        "id" => (int) $row["id"],
        "visitor" => (string) $row["visitor_full_name"],
        "starts_at" => (string) $row["scheduled_start_at"],
        "status" => (string) $row["status"],
    ], $rows);
}

/** Sets a person away from today through a day, or back again with null. Booked visits stay. */
function office_person_set_away(mysqli $conn, string $officeCode, int $personId, ?string $through, int $actorId): array
{
    $person = office_person_load($conn, $personId);
    if (!$person || $person["office_code"] !== $officeCode) {
        throw new DomainException("This person is not on the list any more. Refresh the page.");
    }
    $today = date("Y-m-d");
    $from = null;
    if ($through !== null) {
        $date = DateTimeImmutable::createFromFormat("!Y-m-d", $through);
        if (!$date || $date->format("Y-m-d") !== $through || $through < $today) {
            throw new DomainException("Choose today or a later day.");
        }
        if ($through > (new DateTimeImmutable($today))->modify("+1 year")->format("Y-m-d")) {
            throw new DomainException("Choose a day within a year.");
        }
        $from = $today;
    }
    $stmt = $conn->prepare("UPDATE office_people SET away_from = ?, away_through = ?, updated_by_user_id = ? WHERE id = ?");
    $stmt->bind_param("ssii", $from, $through, $actorId, $personId);
    $stmt->execute();
    $stmt->close();
    auth_audit($conn, $actorId, $through !== null ? "office_person.away" : "office_person.back", "office_person", (string) $personId, [
        "office_code" => $officeCode, "name" => $person["name"], "through" => $through,
    ]);
    return office_person_load($conn, $personId);
}

/**
 * Takes a person off the list. Past visits keep the name. Visits still to come are then for
 * anyone in the office at the same time, and those visitors are told.
 *
 * @return int how many visits changed
 */
function office_person_remove(mysqli $conn, string $officeCode, int $personId, int $actorId): int
{
    $person = office_person_load($conn, $personId);
    if (!$person || $person["office_code"] !== $officeCode) {
        throw new DomainException("This person is not on the list any more. Refresh the page.");
    }
    $conn->begin_transaction();
    try {
        $stmt = $conn->prepare("UPDATE office_people SET removed_at = NOW(), updated_by_user_id = ? WHERE id = ? AND removed_at IS NULL");
        $stmt->bind_param("ii", $actorId, $personId);
        $stmt->execute();
        $stmt->close();
        $live = $conn->prepare(
            "SELECT id, visitor_user_id FROM appointments WHERE person_id = ?
             AND status IN ('pending_approval', 'reschedule_proposed', 'approved') FOR UPDATE"
        );
        $live->bind_param("i", $personId);
        $live->execute();
        $visits = $live->get_result()->fetch_all(MYSQLI_ASSOC);
        $live->close();
        $label = appointment_office_label($officeCode);
        foreach ($visits as $visit) {
            $id = (int) $visit["id"];
            $free = $conn->prepare("UPDATE appointments SET person_id = NULL, person_name = NULL, person_before = NULL WHERE id = ?");
            $free->bind_param("i", $id);
            $free->execute();
            $free->close();
            office_person_tell_visitor($conn, (int) $visit["visitor_user_id"], $id, "Anyone in the office will meet you",
                "{$person['name']} can't meet you any more, so someone else at {$label} will. Your time stays the same.");
        }
        auth_audit($conn, $actorId, "office_person.removed", "office_person", (string) $personId, [
            "office_code" => $officeCode, "name" => $person["name"], "visits" => count($visits),
        ]);
        $conn->commit();
    } catch (Throwable $error) {
        $conn->rollback();
        throw $error;
    }
    return count($visits);
}

function office_person_tell_visitor(mysqli $conn, int $visitorUserId, int $appointmentId, string $title, string $message): void
{
    if ($visitorUserId <= 0) {
        return;
    }
    $notify = $conn->prepare(
        "INSERT INTO app_notifications (recipient_user_id, appointment_id, notification_type, title, message)
         VALUES (?, ?, 'appointment.person_changed', ?, ?)"
    );
    $notify->bind_param("iiss", $visitorUserId, $appointmentId, $title, $message);
    $notify->execute();
    $notify->close();
}

/**
 * The people who could take a visit at its time, for "Who will meet Ana Reyes?".
 *
 * @return list<array{id:int, name:string, position:string, free:bool, why:string, chosen:bool}>
 */
function office_people_for_visit(mysqli $conn, array $appointment): array
{
    $start = new DateTimeImmutable((string) $appointment["scheduled_start_at"]);
    $end = new DateTimeImmutable((string) $appointment["scheduled_end_at"]);
    $isWalkIn = ($appointment["visit_type"] ?? "") === "walk_in";
    $now = new DateTimeImmutable("now");
    if ($isWalkIn) {
        // A walk-in is for now; its long pass window says nothing about the meeting.
        $start = !empty($appointment["time_start_at"]) ? new DateTimeImmutable((string) $appointment["time_start_at"]) : $now;
        $end = !empty($appointment["time_end_at"]) ? new DateTimeImmutable((string) $appointment["time_end_at"]) : $start->modify("+1 minute");
    }
    $list = [];
    foreach (office_people_list($conn, (string) $appointment["office_code"]) as $person) {
        $out = office_person_block_reason($person, $start, $end) !== null;
        $busy = !$out && office_person_busy($conn, $person["id"], $start, $end, (int) $appointment["id"]);
        $list[] = [
            "id" => $person["id"],
            "name" => $person["name"],
            "position" => $person["position"],
            "free" => !$out && !$busy,
            "why" => $out ? "Not in at that time" : ($busy ? "Has a visitor at that time" : "Free at that time"),
            "chosen" => (int) ($appointment["person_id"] ?? 0) === $person["id"],
        ];
    }
    return $list;
}

/** Why a visit can't be with the person from [$start] to [$end], or null: they aren't in, or have someone then. */
function office_person_time_reason(mysqli $conn, array $person, DateTimeInterface $start, DateTimeInterface $end, int $exceptAppointmentId = 0): ?string
{
    return office_person_block_reason($person, $start, $end)
        ?? (office_person_busy($conn, $person["id"], $start, $end, $exceptAppointmentId)
            ? $person["name"] . " already has a visitor at " . $start->format("g:i A") . "." : null);
}

/** Whether another visit already takes the person's time between [$start] and [$end]. */
function office_person_busy(mysqli $conn, int $personId, DateTimeInterface $start, DateTimeInterface $end, int $exceptAppointmentId = 0): bool
{
    $startSql = $start->format("Y-m-d H:i:s");
    $endSql = $end->format("Y-m-d H:i:s");
    $stmt = $conn->prepare(
        "SELECT COUNT(*) FROM appointments a WHERE a.person_id = ? AND a.id <> ? AND " . office_time_used_sql($conn, "a")
    );
    $stmt->bind_param("iissss", $personId, $exceptAppointmentId, $endSql, $startSql, $endSql, $startSql);
    $stmt->execute();
    $busy = (int) $stmt->get_result()->fetch_row()[0] > 0;
    $stmt->close();
    if ($busy) {
        return true;
    }
    // A time offered to a visitor of theirs is held until the visitor answers.
    $stmt = $conn->prepare(
        "SELECT COUNT(*) FROM appointment_reschedule_slots s
         INNER JOIN appointment_reschedule_proposals p ON p.id = s.proposal_id AND p.status = 'pending'
         INNER JOIN appointments a ON a.id = p.appointment_id
         WHERE a.person_id = ? AND a.id <> ? AND s.scheduled_start_at < ? AND s.scheduled_end_at > ?"
    );
    $stmt->bind_param("iiss", $personId, $exceptAppointmentId, $endSql, $startSql);
    $stmt->execute();
    $busy = (int) $stmt->get_result()->fetch_row()[0] > 0;
    $stmt->close();
    return $busy;
}

/**
 * Gives a visit to another person of the office, or to anyone with null. The time stays the same
 * and the visitor is told. The caller has checked that the visit belongs to the office.
 */
function office_person_change_visit(mysqli $conn, array $appointment, ?int $personId, int $actorId): ?array
{
    if (!in_array((string) $appointment["status"], OFFICE_PEOPLE_LIVE_STATUSES, true)) {
        throw new DomainException("This visit is already over.");
    }
    $id = (int) $appointment["id"];
    $current = office_person_for_row($appointment);
    $person = null;
    if ($personId !== null) {
        $person = office_person_load($conn, $personId);
        if (!$person || $person["office_code"] !== (string) $appointment["office_code"]) {
            throw new DomainException("This person is not on the list any more. Refresh the page.");
        }
        foreach (office_people_for_visit($conn, $appointment) as $option) {
            if ($option["id"] === $personId && !$option["free"] && !$option["chosen"]) {
                throw new DomainException($person["name"] . ": " . lcfirst($option["why"]) . ". Choose someone else.");
            }
        }
    }
    if (($current["id"] ?? null) === $personId) {
        return $current;
    }
    $name = $person["name"] ?? null;
    // The first person the visitor asked for stays the "in place of" name if the visit moves again.
    $before = $name !== null ? ($current["before"] ?? $current["name"] ?? null) : null;
    if ($before === $name) {
        $before = null;
    }
    $stmt = $conn->prepare("UPDATE appointments SET person_id = ?, person_name = ?, person_before = ? WHERE id = ?");
    $stmt->bind_param("issi", $personId, $name, $before, $id);
    $stmt->execute();
    $stmt->close();
    $label = appointment_office_label((string) $appointment["office_code"]);
    $inPlace = $current ? " in place of " . $current["name"] : "";
    office_person_tell_visitor(
        $conn,
        (int) $appointment["visitor_user_id"],
        $id,
        $name !== null ? "{$name} will meet you" : "Anyone in the office will meet you",
        ($name !== null ? "{$name} will meet you at {$label}{$inPlace}." : "Someone at {$label} will meet you{$inPlace}.") . " Your time stays the same."
    );
    auth_audit($conn, $actorId, "office_person.visit_given", "appointment", (string) $id, [
        "office_code" => (string) $appointment["office_code"],
        "from" => $current["name"] ?? null,
        "to" => $name,
    ]);
    return $name !== null ? ["id" => $personId, "name" => $name, "before" => $before] : null;
}
