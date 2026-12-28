<?php
header("Content-Type: application/json; charset=utf-8");

require_once __DIR__ . "/db.php";
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/route_walks_service.php";

require_permission_json("analytics.view");

// Match the local MySQL/system clock used by the ISATU installation.
date_default_timezone_set("Asia/Manila");

// Each tracked visit's real walk inside the campus, with nothing moved (route_walks_service.php).
$report = walks_report($conn, (string) ($_GET["period"] ?? "month"), (string) ($_GET["office"] ?? ""), (string) ($_GET["from"] ?? ""), (string) ($_GET["to"] ?? ""));
$conn->close();

echo json_encode($report);
