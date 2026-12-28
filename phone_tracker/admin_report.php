<?php
/*
 * The Reports page and its files (reports.js, REPORTS.md): every number of a period, compared with
 * the period before. Everything is worked out in report_service.php.
 *   GET admin_report.php?period=today|week|month|last|quarter&office=IT
 *   GET admin_report.php?period=dates&from=2026-12-01&to=2026-12-15
 *   GET …&list=1   also every visit with the visitor's name, for "List of visits" (kept in Activity)
 */
require_once __DIR__ . "/db.php";
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/appointment_maintenance.php";
require_once __DIR__ . "/auth_security.php";
require_once __DIR__ . "/report_service.php";

auth_json_exception_guard();
auth_require_method("GET");
require_permission_json("analytics.view");
date_default_timezone_set("Asia/Manila");
refresh_appointment_time_states($conn);

$now = new DateTimeImmutable("now");
$requested = strtolower(trim((string) ($_GET["period"] ?? "month")));
$from = (string) ($_GET["from"] ?? "");
$to = (string) ($_GET["to"] ?? "");
if ($requested === "dates") {
    $first = analytics_date($from);
    $last = analytics_date($to);
    $wrong = !$first || !$last ? "Choose both dates."
        : ($last < $first ? "The last date is before the first one."
        : ($last > $now ? "Choose dates up to today." : ""));
    if ($wrong !== "") {
        auth_json_error(422, "dates_wrong", $wrong);
    }
}
$names = ($_GET["list"] ?? "") === "1";
$report = report_build($conn, report_period($requested, $from, $to, $now), (string) ($_GET["office"] ?? ""), $names);
if ($names) {
    auth_audit($conn, (int) $_SESSION["user_id"], "report.visit_list", "report", "", [
        "from" => substr($report["range"]["start"], 0, 10),
        "to" => substr($report["range"]["end"], 0, 10),
        "office_code" => $report["office"] ?: null,
        "rows" => count($report["list"]),
    ]);
}

auth_json(["success" => true] + $report);
