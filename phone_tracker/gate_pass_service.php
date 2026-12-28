<?php
/*
 * Gate passes (GATE_TYPES.md). The Old Site has a way in and a separate way out; the New Site
 * gate is both. A visitor with stops at both sites shows their pass at the gate they leave by
 * and at the gate they come back in by. Before this, the second scan of a pass always offered
 * a check-out, which would end the visit and cancel the stops still to come.
 *
 * Now the guard picks the gate they stand at on the Scan page, and each scan is recorded here:
 *   check_in     the first scan, after the ID check (scan_appointment.php)
 *   let_through  out of one site, on the way to a stop at the other (scan_gate_pass.php)
 *   let_in       back in at the site of their next stop (scan_gate_pass.php)
 *   check_out    leaving for good (scan_checkout.php)
 * A let-through or let-in changes nothing else: the visit, its stops and the visitor's map go on.
 * Only Check out ends a visit.
 *
 * Without gate_types_migration.sql, or when the guard hasn't picked a gate, or when the gate or
 * the office has no site, scans work as before.
 */

require_once __DIR__ . "/campus_map_service.php";
require_once __DIR__ . "/presence_service.php";
require_once __DIR__ . "/personnel.php";
require_once __DIR__ . "/office_directions_service.php";
require_once __DIR__ . "/arrival_service.php";

const GATE_PASS_ACTIONS = ["check_in", "let_through", "let_in", "check_out", "out_for_now", "back"];

/** The gate a guard picked on the Scan page, as its campus map pin, or null. */
function gate_pass_gate(mysqli $conn, mixed $name): ?array
{
    if (!is_string($name) || trim($name) === "" || !campus_gate_types_ready($conn)) {
        return null;
    }
    return campus_find_gate(presence_campus($conn), $name);
}

/** Notes a scan at a gate. Does nothing without a gate or before the migration. */
function gate_pass_record(mysqli $conn, int $trackingId, ?int $visitId, string $action, ?array $gate, ?int $userId): void
{
    if ($gate === null || $trackingId <= 0 || !in_array($action, GATE_PASS_ACTIONS, true) || !campus_gate_types_ready($conn)) {
        return;
    }
    $name = (string) $gate["name"];
    $site = (string) ($gate["site"] ?? "");
    $use = campus_gate_use($gate["use"] ?? "both");
    $visitId = $visitId && $visitId > 0 ? $visitId : null;
    $stmt = $conn->prepare(
        "INSERT INTO gate_passes (appointment_id, visit_id, action, gate_name, gate_site, gate_use, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    $stmt->bind_param("iissssi", $trackingId, $visitId, $action, $name, $site, $use, $userId);
    $stmt->execute();
    $stmt->close();
}

/**
 * Every gate pass of these visits (by the visit's tracking appointment), oldest first.
 *
 * @param int[] $trackingIds
 * @return array<int, array<int, array{action: string, gate: string, site: string, use: string, at: string, by: ?string}>>
 */
function gate_pass_lists(mysqli $conn, array $trackingIds): array
{
    $ids = array_values(array_unique(array_filter(array_map("intval", $trackingIds), fn (int $id): bool => $id > 0)));
    if (!$ids || !campus_gate_types_ready($conn)) {
        return [];
    }
    $result = $conn->query(
        "SELECT g.appointment_id, g.action, g.gate_name, g.gate_site, g.gate_use, g.created_at,
                u.username, u.display_name, u.first_name, u.last_name
         FROM gate_passes g
         LEFT JOIN app_users u ON u.id = g.user_id
         WHERE g.appointment_id IN (" . implode(",", $ids) . ")
         ORDER BY g.id ASC"
    );
    $lists = [];
    while ($result && ($row = $result->fetch_assoc())) {
        $lists[(int) $row["appointment_id"]][] = [
            "action" => (string) $row["action"],
            "gate" => (string) $row["gate_name"],
            "site" => (string) $row["gate_site"],
            "use" => (string) $row["gate_use"],
            "at" => (string) $row["created_at"],
            "by" => $row["username"] !== null ? personnel_full_name($row) : null,
        ];
    }
    return $lists;
}

/** The gate passes of one visit, oldest first. */
function gate_pass_list(mysqli $conn, int $trackingId): array
{
    return gate_pass_lists($conn, [$trackingId])[$trackingId] ?? [];
}

/**
 * The stops of a visit with what tells where the visitor has been: when each ended and who
 * ended it. A stop someone marked done means the visitor was at that office's site then.
 *
 * @return array<int, array{id: int, office_code: string, status: string, completed_at: ?string, ended_by_staff: bool, scheduled_start_at: ?string}>
 */
function gate_pass_stops(mysqli $conn, int $trackingId, ?int $visitId): array
{
    $arrived = arrival_schema_ready($conn) ? "arrived_at" : "NULL AS arrived_at";
    $stmt = $visitId
        ? $conn->prepare(
            "SELECT id, office_code, status, completed_at, completed_by_user_id, scheduled_start_at, {$arrived}
             FROM appointments WHERE visit_id = ? ORDER BY scheduled_start_at ASC, id ASC")
        : $conn->prepare(
            "SELECT id, office_code, status, completed_at, completed_by_user_id, scheduled_start_at, {$arrived}
             FROM appointments WHERE id = ?");
    $key = $visitId ?: $trackingId;
    $stmt->bind_param("i", $key);
    $stmt->execute();
    $rows = $stmt->get_result()->fetch_all(MYSQLI_ASSOC);
    $stmt->close();
    return array_map(fn (array $row): array => [
        "id" => (int) $row["id"],
        "office_code" => (string) $row["office_code"],
        "status" => (string) $row["status"],
        "completed_at" => $row["completed_at"],
        "ended_by_staff" => $row["completed_by_user_id"] !== null,
        "scheduled_start_at" => $row["scheduled_start_at"],
        "arrived_at" => $row["arrived_at"],
    ], $rows);
}

/**
 * Where the visitor is now, from the latest of their gate passes, the offices they reached (the
 * app's arrival) and the stops an office marked done: on a site ("Old Site"), between the sites
 * (let through, not yet let in), or unknown ("" with between false).
 *
 * @return array{site: string, between: bool, at: ?string, how: string}
 */
function gate_pass_where(array $campus, array $passes, array $stops): array
{
    $where = ["site" => "", "between" => false, "at" => null, "how" => ""];
    $events = [];
    foreach ($passes as $pass) {
        if ($pass["action"] === "check_out") {
            continue;
        }
        if ($pass["action"] === "out_for_now") {
            $events[] = [$pass["at"], "", false, "out_for_now"];
            continue;
        }
        $events[] = [$pass["at"], $pass["site"], $pass["action"] === "let_through", $pass["action"]];
    }
    foreach ($stops as $stop) {
        $site = campus_office_site($campus, $stop["office_code"]);
        if (!empty($stop["arrived_at"])) {
            $events[] = [(string) $stop["arrived_at"], $site, false, "arrived"];
        }
        if ($stop["status"] === "completed" && $stop["ended_by_staff"] && $stop["completed_at"]) {
            $events[] = [(string) $stop["completed_at"], $site, false, "stop_done"];
        }
    }
    // Oldest first; on the same second a gate pass comes after the stop it followed.
    $isStop = fn (array $event): bool => in_array($event[3], ["arrived", "stop_done"], true);
    usort($events, fn (array $a, array $b): int => strcmp($a[0], $b[0]) ?: ($isStop($b) <=> $isStop($a)));
    $last = end($events);
    if ($last) {
        $where = ["site" => (string) $last[1], "between" => (bool) $last[2], "at" => $last[0], "how" => (string) $last[3]];
    }
    return $where;
}

/**
 * The first stop still to visit, or null when every stop is done. An office they are at now counts
 * only when no other is left.
 */
function gate_pass_next_stop(array $stops): ?array
{
    foreach ($stops as $stop) {
        if (in_array($stop["status"], ["checked_in", "approved"], true) && empty($stop["arrived_at"])) {
            return $stop;
        }
    }
    foreach ($stops as $stop) {
        if (in_array($stop["status"], ["checked_in", "approved"], true)) {
            return $stop;
        }
    }
    return null;
}

/** The gates of a site a visitor may use in one direction ("in" or "out"), by name. */
function gate_pass_site_gates(array $campus, string $site, string $direction): array
{
    $names = [];
    foreach ($campus["gates"] as $gate) {
        if (campus_same_site((string) $gate["site"], $site) && campus_gate_allows((string) $gate["use"], $direction)) {
            $names[] = (string) $gate["name"];
        }
    }
    return $names;
}

/**
 * What a later scan of a pass should offer at this gate, or null for a check-out as before.
 *
 * "let_through": the visitor is leaving this site for a stop at the other one.
 * "let_in": the visitor is coming in to this site for their next stop.
 * "already_passed": the same gate let them through or in moments ago.
 *
 * Whether they are leaving or coming in follows from the gate when it is one way, else from
 * where their passes and stops put them. A visitor leaving with a stop still to come on this
 * same site is checked out as before, with the warning that the stop will be cancelled.
 */
function gate_pass_decide(mysqli $conn, array $gate, array $visitor, ?array $campus = null): ?array
{
    $gateSite = (string) ($gate["site"] ?? "");
    if ($gateSite === "" || !campus_gate_types_ready($conn)) {
        return null;
    }
    // The saved campus map; tools/gate_types_test.php gives one of its own.
    $campus = $campus ?? presence_campus($conn);
    $trackingId = (int) $visitor["id"];
    $visitId = !empty($visitor["visit_id"]) ? (int) $visitor["visit_id"] : null;
    $stops = gate_pass_stops($conn, $trackingId, $visitId);
    $next = gate_pass_next_stop($stops);
    if ($next === null) {
        return null;
    }
    $passes = gate_pass_list($conn, $trackingId);
    $lastPass = $passes ? $passes[count($passes) - 1] : null;
    if ($lastPass && in_array($lastPass["action"], ["let_through", "let_in"], true)
        && mb_strtolower($lastPass["gate"]) === mb_strtolower((string) $gate["name"])
        && time() - strtotime($lastPass["at"]) < GATE_RESCAN_GRACE_SECONDS) {
        return ["kind" => "already_passed", "pass" => $lastPass];
    }

    $where = gate_pass_where($campus, $passes, $stops);
    $nextSite = campus_office_site($campus, $next["office_code"]);
    $use = campus_gate_use($gate["use"] ?? "both");
    $onThisSite = !$where["between"] && campus_same_site($where["site"], $gateSite);
    $known = $where["site"] !== "";
    if ($use === "in") {
        $leaving = $onThisSite;
    } elseif ($use === "out") {
        // Scanned again at the way out of the site they were let out of: still leaving it.
        $leaving = !$known || $onThisSite || ($where["between"] && campus_same_site($where["site"], $gateSite));
    } else {
        // A gate for both ways: from where they are, else from where their next stop is.
        $leaving = $known ? $onThisSite : !campus_same_site($nextSite, $gateSite);
    }

    $warning = "";
    if ($leaving) {
        if ($nextSite === "" || campus_same_site($nextSite, $gateSite)) {
            return null;
        }
        $kind = "let_through";
        if ($use === "in") {
            $exits = gate_pass_site_gates($campus, $gateSite, "out");
            $warning = "This gate is for coming in." . ($exits ? " Send them out by the " . implode(" or the ", $exits) . " next time." : "");
        }
    } else {
        $kind = "let_in";
        if ($use === "out") {
            $entrances = gate_pass_site_gates($campus, $gateSite, "in");
            $warning = "This gate is for going out." . ($entrances ? " Send them in by the " . implode(" or the ", $entrances) . " next time." : "");
        }
    }

    $labels = appointment_office_map();
    $directions = office_directions_load($conn, $next["office_code"]);
    $checkIn = null;
    $letThrough = null;
    foreach ($passes as $pass) {
        if ($pass["action"] === "check_in") {
            $checkIn = $pass;
        } elseif ($pass["action"] === "let_through") {
            $letThrough = $pass;
        }
    }
    $done = array_values(array_map(
        fn (array $stop): string => $labels[$stop["office_code"]] ?? $stop["office_code"],
        array_filter($stops, fn (array $stop): bool => $stop["status"] === "completed")
    ));
    return [
        "kind" => $kind,
        "gate" => (string) $gate["name"],
        "gate_site" => $gateSite,
        "where" => $where,
        "warning" => $warning,
        "done_stops" => $done,
        "next_stop" => [
            "appointment_id" => $next["id"],
            "office_code" => $next["office_code"],
            "office_label" => $labels[$next["office_code"]] ?? $next["office_code"],
            "site" => $nextSite,
            "scheduled_start_at" => $next["scheduled_start_at"],
            "building" => (string) ($directions[$next["office_code"]]["building"] ?? ""),
            // How they come in at that site: its gates that are a way in.
            "way_in" => $nextSite !== "" ? gate_pass_site_gates($campus, $nextSite, "in") : [],
        ],
        "checked_in" => $checkIn,
        // Where they left the other site, when that is the last thing they did.
        "left" => $kind === "let_in" && $where["between"] ? $letThrough : null,
    ];
}

/**
 * A note for the ID check of a first scan when the office is at the other site, so the guard
 * can point the visitor there (the visitor's app shows the way). Null when it is on this site
 * or a site is not set.
 */
function gate_pass_site_note(mysqli $conn, ?array $gate, array $officeCodes, ?array $campus = null): ?array
{
    if ($gate === null || (string) ($gate["site"] ?? "") === "") {
        return null;
    }
    $campus = $campus ?? presence_campus($conn);
    $labels = appointment_office_map();
    foreach ($officeCodes as $code) {
        $site = campus_office_site($campus, (string) $code);
        if ($site !== "" && !campus_same_site($site, (string) $gate["site"])) {
            return [
                "gate" => (string) $gate["name"],
                "gate_site" => (string) $gate["site"],
                "office_label" => $labels[$code] ?? (string) $code,
                "office_site" => $site,
                "way_in" => gate_pass_site_gates($campus, $site, "in"),
            ];
        }
        if ($site !== "") {
            // The first stop is on this side: nothing to say.
            return null;
        }
    }
    return null;
}
