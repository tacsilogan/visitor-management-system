<?php
/**
 * Checks "Keeping visitors on the line" (route_line_service.php): the Admin's two distances,
 * their limits, the Activity wording, and the satellite pictures' key. With --database it also
 * saves and reads the distances, then puts back whatever was saved before:
 *
 *   php phone_tracker/tools/route_line_test.php [--database]
 *
 * Exits with 1 and lists what failed when a check does not hold.
 */
declare(strict_types=1);

$withDatabase = in_array("--database", $argv ?? [], true);
if ($withDatabase) {
    require dirname(__DIR__) . "/db.php";
}
require_once dirname(__DIR__) . "/route_line_service.php";
require_once dirname(__DIR__) . "/activity_service.php";

$checks = 0;
$failures = 0;

function check(bool $holds, string $what): void
{
    global $checks, $failures;
    $checks++;
    if (!$holds) {
        $failures++;
        fwrite(STDERR, "FAIL: {$what}\n");
    }
}

function same(mixed $actual, mixed $expected, string $what): void
{
    check($actual === $expected, $what . "\n      expected " . var_export($expected, true) . "\n      got      " . var_export($actual, true));
}

function refused(array $input, string $message, string $what): void
{
    try {
        route_line_read_input($input);
        check(false, "{$what}: it was accepted");
    } catch (InvalidArgumentException $error) {
        check(str_contains($error->getMessage(), $message), "{$what}: the error was \"{$error->getMessage()}\"");
    }
}

// What the Admin may save.
same(route_line_read_input(["snap_meters" => 15, "weak_gps_meters" => 25]), ["snap_meters" => 15, "weak_gps_meters" => 25], "the recommended distances");
same(route_line_read_input(["snap_meters" => "12", "weak_gps_meters" => " 30 "]), ["snap_meters" => 12, "weak_gps_meters" => 30], "numbers sent as text");
same(route_line_read_input(["snap_meters" => 20.0, "weak_gps_meters" => 20]), ["snap_meters" => 20, "weak_gps_meters" => 20], "a whole number with .0, and the same distance twice");
same(route_line_read_input(["snap_meters" => 5, "weak_gps_meters" => 40]), ["snap_meters" => 5, "weak_gps_meters" => 40], "the smallest and largest");
same(route_line_read_input(["snap_meters" => 30, "weak_gps_meters" => 30]), ["snap_meters" => 30, "weak_gps_meters" => 30], "the largest snap distance");
refused(["snap_meters" => 4, "weak_gps_meters" => 25], "from 5 to 30 m", "a snap distance under 5 m");
refused(["snap_meters" => 31, "weak_gps_meters" => 35], "from 5 to 30 m", "a snap distance over 30 m");
refused(["snap_meters" => 15.5, "weak_gps_meters" => 25], "whole number", "half a meter");
refused(["snap_meters" => "fifteen", "weak_gps_meters" => 25], "whole number", "words");
refused(["weak_gps_meters" => 25], "snap distance", "no snap distance");
refused(["snap_meters" => 20, "weak_gps_meters" => 15], "from the snap distance (20 m)", "weak GPS under the snap distance");
refused(["snap_meters" => 15, "weak_gps_meters" => 41], "to 40 m", "weak GPS over 40 m");
refused(["snap_meters" => 15], "distance with weak GPS", "no weak-GPS distance");
refused(["snap_meters" => true, "weak_gps_meters" => 25], "whole number", "true is not a number");

// What Activity says.
[$title, $text] = activity_describe([
    "action" => "campus.route_line_changed",
    "entity_type" => "setting",
    "entity_id" => "route_line",
    "details_json" => json_encode(["snap_meters" => 12, "weak_gps_meters" => 25, "from_snap_meters" => 15, "from_weak_gps_meters" => 25]),
]);
same($title, "Changed how far visitors stay on the line", "the Activity title");
same($text, "Visitors' arrows now stay on their route line within 12 m, up to 25 m with weak GPS (was 15 m and 25 m)", "the Activity line");

// Satellite pictures only with Esri's key, which goes into the address of every picture.
$keep = getenv("ISATU_ESRI_API_KEY");
putenv("ISATU_ESRI_API_KEY");
unset($_SERVER["ISATU_ESRI_API_KEY"], $_ENV["ISATU_ESRI_API_KEY"]);
same(route_satellite(), null, "no key, no satellite pictures");
putenv("ISATU_ESRI_API_KEY=short");
same(route_satellite(), null, "a key that is too short to be one");
$sample = "AAPTxy8BH1VEsoebNVZXo8HurNXoJ0gG2fB3pQ7Z-sample_key.1234";
putenv("ISATU_ESRI_API_KEY= " . $sample . " ");
$satellite = route_satellite();
check(is_array($satellite), "a key gives satellite pictures");
same($satellite["tile_url"] ?? null, "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=" . $sample, "the pictures' address");
same($satellite["max_native_zoom"] ?? null, 18, "sharp to zoom 18");
check(str_contains((string) ($satellite["attribution"] ?? ""), "Esri"), "the credit names Esri");
putenv($keep === false ? "ISATU_ESRI_API_KEY" : "ISATU_ESRI_API_KEY=" . $keep);

if ($withDatabase) {
    // Whatever was saved before, to put back afterwards.
    $saved = [];
    $read = $conn->prepare("SELECT setting_value FROM mobile_api_settings WHERE setting_key = ?");
    foreach ([ROUTE_SNAP_SETTING, ROUTE_WEAK_GPS_SETTING] as $key) {
        $read->bind_param("s", $key);
        $read->execute();
        $row = $read->get_result()->fetch_row();
        $saved[$key] = $row ? (string) $row[0] : null;
    }
    $read->close();
    $remove = $conn->prepare("DELETE FROM mobile_api_settings WHERE setting_key = ?");
    $write = $conn->prepare("INSERT INTO mobile_api_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)");
    $put = function (string $key, ?string $value) use ($remove, $write): void {
        if ($value === null) {
            $remove->bind_param("s", $key);
            $remove->execute();
        } else {
            $write->bind_param("ss", $key, $value);
            $write->execute();
        }
    };
    try {
        $put(ROUTE_SNAP_SETTING, null);
        $put(ROUTE_WEAK_GPS_SETTING, null);
        same(route_line_settings($conn), ["snap_meters" => 15, "weak_gps_meters" => 25], "nothing saved: the recommended distances");
        route_line_save($conn, ["snap_meters" => 12, "weak_gps_meters" => 30]);
        same(route_line_settings($conn), ["snap_meters" => 12, "weak_gps_meters" => 30], "saved and read back");
        route_line_save($conn, ["snap_meters" => 20, "weak_gps_meters" => 20]);
        same(route_line_settings($conn), ["snap_meters" => 20, "weak_gps_meters" => 20], "saved again over the first");
        // A value typed into the database by hand is kept inside the limits.
        $put(ROUTE_SNAP_SETTING, "99");
        $put(ROUTE_WEAK_GPS_SETTING, "3");
        same(route_line_settings($conn), ["snap_meters" => 30, "weak_gps_meters" => 30], "too big and too small, kept inside the limits");
        $put(ROUTE_SNAP_SETTING, "abc");
        $put(ROUTE_WEAK_GPS_SETTING, "12.6");
        same(route_line_settings($conn), ["snap_meters" => 15, "weak_gps_meters" => 15], "not a number, and a decimal");
    } finally {
        foreach ($saved as $key => $value) {
            $put($key, $value);
        }
        $remove->close();
        $write->close();
    }
}

if ($failures > 0) {
    fwrite(STDERR, "{$failures} of {$checks} checks failed\n");
    exit(1);
}
echo "Route line: all {$checks} checks passed\n";
