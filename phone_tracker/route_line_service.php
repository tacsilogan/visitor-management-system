<?php
declare(strict_types=1);
/*
 * Keeping visitors on the route line (VISITOR_NAVIGATION.md, "On the route line"): the two
 * distances the Admin sets in Campus map › Routes, which the visitor app reads with the campus
 * map, and the satellite pictures of the Campus map editor (CAMPUS_ROUTES.md).
 *
 * A visitor's arrow is drawn on their route line while GPS puts them within the snap
 * distance of it. The band widens to the phone's own GPS error when that is bigger, and to
 * the weak-GPS distance while the visitor walks along the line. Saved in mobile_api_settings;
 * without a saved value the defaults below apply, so there is no database update to import.
 */

require_once __DIR__ . "/runtime.php";

const ROUTE_SNAP_DEFAULT_METERS = 15;
const ROUTE_WEAK_GPS_DEFAULT_METERS = 25;
const ROUTE_SNAP_MIN_METERS = 5;
const ROUTE_SNAP_MAX_METERS = 30;
const ROUTE_WEAK_GPS_MAX_METERS = 40;
const ROUTE_SNAP_SETTING = "route_snap_meters";
const ROUTE_WEAK_GPS_SETTING = "route_weak_gps_meters";

/** Esri's satellite pictures (World Imagery), shown only with a developer key (DEPLOYMENT.md). */
const ROUTE_SATELLITE_SERVICE = "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer";
/** Esri's credit for the pictures, used until the service's own text arrives (it changes). */
const ROUTE_SATELLITE_SOURCES = "Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community";
/** The campus has pictures up to this zoom; closer zooms enlarge them. */
const ROUTE_SATELLITE_NATIVE_ZOOM = 18;

function route_line_number(mysqli $conn, string $key, int $default): int
{
    try {
        $stmt = $conn->prepare("SELECT setting_value FROM mobile_api_settings WHERE setting_key = ? LIMIT 1");
        $stmt->bind_param("s", $key);
        $stmt->execute();
        $row = $stmt->get_result()->fetch_row();
        $stmt->close();
    } catch (mysqli_sql_exception $ignored) {
        // The settings table is not installed yet.
        return $default;
    }
    return $row && is_numeric($row[0]) ? (int) round((float) $row[0]) : $default;
}

/**
 * The two distances as saved, kept inside their limits.
 *
 * @return array{snap_meters: int, weak_gps_meters: int}
 */
function route_line_settings(mysqli $conn): array
{
    $snap = max(ROUTE_SNAP_MIN_METERS, min(ROUTE_SNAP_MAX_METERS, route_line_number($conn, ROUTE_SNAP_SETTING, ROUTE_SNAP_DEFAULT_METERS)));
    $weak = max($snap, min(ROUTE_WEAK_GPS_MAX_METERS, route_line_number($conn, ROUTE_WEAK_GPS_SETTING, ROUTE_WEAK_GPS_DEFAULT_METERS)));
    return ["snap_meters" => $snap, "weak_gps_meters" => $weak];
}

/**
 * The two distances from the Admin's form, or InvalidArgumentException with what to fix.
 *
 * @return array{snap_meters: int, weak_gps_meters: int}
 */
function route_line_read_input(array $input): array
{
    $whole = function (string $name) use ($input): ?int {
        $value = $input[$name] ?? null;
        if (is_int($value)) {
            return $value;
        }
        if (is_string($value) && preg_match('/^\s*\d{1,3}\s*$/', $value)) {
            return (int) $value;
        }
        if (is_float($value) && floor($value) === $value) {
            return (int) $value;
        }
        return null;
    };
    $snap = $whole("snap_meters");
    if ($snap === null || $snap < ROUTE_SNAP_MIN_METERS || $snap > ROUTE_SNAP_MAX_METERS) {
        throw new InvalidArgumentException("The snap distance must be a whole number from " . ROUTE_SNAP_MIN_METERS . " to " . ROUTE_SNAP_MAX_METERS . " m.");
    }
    $weak = $whole("weak_gps_meters");
    if ($weak === null || $weak < $snap || $weak > ROUTE_WEAK_GPS_MAX_METERS) {
        throw new InvalidArgumentException("The distance with weak GPS must be a whole number from the snap distance ({$snap} m) to " . ROUTE_WEAK_GPS_MAX_METERS . " m.");
    }
    return ["snap_meters" => $snap, "weak_gps_meters" => $weak];
}

/** @param array{snap_meters: int, weak_gps_meters: int} $settings */
function route_line_save(mysqli $conn, array $settings): void
{
    $stmt = $conn->prepare(
        "INSERT INTO mobile_api_settings (setting_key, setting_value) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)"
    );
    foreach ([ROUTE_SNAP_SETTING => $settings["snap_meters"], ROUTE_WEAK_GPS_SETTING => $settings["weak_gps_meters"]] as $key => $value) {
        $text = (string) $value;
        $stmt->bind_param("ss", $key, $text);
        $stmt->execute();
    }
    $stmt->close();
}

/** Esri's developer key, or null when satellite pictures are not set up. */
function route_satellite_key(): ?string
{
    $key = trim((string) isatu_env("ISATU_ESRI_API_KEY", ""));
    return $key !== "" && preg_match('/^[A-Za-z0-9._\-~]{20,600}$/', $key) ? $key : null;
}

/**
 * What the Campus map editor needs to show satellite pictures, or null without a key. The key
 * reaches the administrator's browser, which asks Esri for the pictures itself; limit it to the
 * site's address in Esri's dashboard (DEPLOYMENT.md).
 *
 * @return array{tile_url: string, service_url: string, token: string, attribution: string, max_native_zoom: int}|null
 */
function route_satellite(): ?array
{
    $key = route_satellite_key();
    if ($key === null) {
        return null;
    }
    return [
        "tile_url" => ROUTE_SATELLITE_SERVICE . "/tile/{z}/{y}/{x}?token=" . rawurlencode($key),
        "service_url" => ROUTE_SATELLITE_SERVICE,
        "token" => $key,
        "attribution" => ROUTE_SATELLITE_SOURCES,
        "max_native_zoom" => ROUTE_SATELLITE_NATIVE_ZOOM,
    ];
}
