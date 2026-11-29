<?php
/*
 * Campus map › Routes › "Keeping visitors on the line" (campus_routes_editor.js): the two
 * distances that keep a visitor's arrow on their route line (route_line_service.php).
 * Administrators only; the current values come with campus_routes.php.
 *
 *   POST {"snap_meters": 15, "weak_gps_meters": 25}
 */
declare(strict_types=1);

require_once __DIR__ . "/db.php";
require_once __DIR__ . "/session_bootstrap.php";
require_once __DIR__ . "/route_line_service.php";

auth_json_exception_guard();
auth_require_method("POST");
require_permission_json("campus_map.edit");

try {
    $settings = route_line_read_input(auth_json_body());
} catch (InvalidArgumentException $error) {
    auth_json_error(422, "invalid_distance", $error->getMessage());
}

$before = route_line_settings($conn);
route_line_save($conn, $settings);
if ($before !== $settings) {
    auth_audit($conn, (int) $_SESSION["user_id"], "campus.route_line_changed", "setting", "route_line", [
        "snap_meters" => $settings["snap_meters"],
        "weak_gps_meters" => $settings["weak_gps_meters"],
        "from_snap_meters" => $before["snap_meters"],
        "from_weak_gps_meters" => $before["weak_gps_meters"],
    ]);
}

auth_json([
    "success" => true,
    "route_line" => $settings,
    "message" => $before === $settings
        ? "No change: still {$settings["snap_meters"]} m and {$settings["weak_gps_meters"]} m."
        : "Saved. Visitors get {$settings["snap_meters"]} m and {$settings["weak_gps_meters"]} m within a minute.",
]);
