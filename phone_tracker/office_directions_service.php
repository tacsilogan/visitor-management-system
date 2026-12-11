<?php

/**
 * Directions inside a building (INDOOR_DIRECTIONS.md). GPS leads a visitor to the building
 * door; from there these words and photos lead them to the office door. Administrators write
 * them in Campus Map > Inside, and the visitor app receives them with the campus map.
 * Requires indoor_directions_migration.sql; before that, every office simply has none.
 */

const OFFICE_DIRECTIONS_MIGRATION_MESSAGE = "Database update required: import phone_tracker/indoor_directions_migration.sql into phone_tracker.";
const OFFICE_DIRECTIONS_MAX_STEPS = 8;
const OFFICE_DIRECTIONS_MAX_BUILDING = 60;
const OFFICE_DIRECTIONS_MAX_FLOOR = 30;
const OFFICE_DIRECTIONS_MAX_ROOM = 30;
const OFFICE_DIRECTIONS_MAX_MESSAGE = 160;
const OFFICE_DIRECTIONS_MAX_STEP_TEXT = 140;
/** Browsers shrink photos before sending them; this only stops something unexpected. */
const OFFICE_DIRECTIONS_MAX_PHOTO_BYTES = 3145728;
const OFFICE_DIRECTIONS_PHOTO_PATTERN = '#^uploads/directions/[a-f0-9]{32}\.(?:jpg|png|webp)$#';
const OFFICE_DIRECTIONS_EDIT_MODES = ["fill", "whole", "free"];
/** The straighten slider's reach, either way. */
const OFFICE_DIRECTIONS_MAX_TILT = 15;
/** Originals are at most 2048 pixels; a crop is measured in their pixels. */
const OFFICE_DIRECTIONS_MAX_EDIT_PIXELS = 5000;

function office_directions_schema_ready(mysqli $conn): bool
{
    static $ready = null;
    if ($ready === null) {
        try {
            $ready = (bool) $conn->query("SELECT office_code, visitor_message FROM office_directions LIMIT 0")
                && (bool) $conn->query("SELECT step_text, photo_path FROM office_direction_steps LIMIT 0");
        } catch (Throwable $ignored) {
            $ready = false;
        }
    }
    return $ready;
}

/**
 * Whether steps can keep the photo as it was chosen and how it was edited
 * (step_photo_originals_migration.sql). Before that update a photo can still be edited, starting
 * from the picture itself, and only the picture is kept.
 */
function office_directions_originals_ready(mysqli $conn): bool
{
    static $ready = null;
    if ($ready === null) {
        try {
            $ready = office_directions_schema_ready($conn)
                && (bool) $conn->query("SELECT photo_original_path, photo_edit FROM office_direction_steps LIMIT 0");
        } catch (Throwable $ignored) {
            $ready = false;
        }
    }
    return $ready;
}

/** A department with no directions yet. */
function office_directions_blank(): array
{
    return ["building" => "", "floor" => "", "room" => "", "visitor_message" => "", "steps" => []];
}

/** "CCI Building, 2nd floor, Room 201". */
function office_directions_where(array $directions): string
{
    return implode(", ", array_filter(
        [$directions["building"] ?? "", $directions["floor"] ?? "", $directions["room"] ?? ""],
        fn ($part) => $part !== ""
    ));
}

/**
 * Every department's directions, or one department's.
 *
 * Visitors get each step's text and photo. With $withOriginals (the administrator's editor, and
 * removing a department) a step also has "original", the photo as it was chosen, and "edit", how
 * the photo was made from it (null when it was not edited here).
 *
 * @return array<string, array{building: string, floor: string, room: string, visitor_message: string,
 *                             steps: array<int, array{text: string, photo: string}>}>
 */
function office_directions_load(mysqli $conn, ?string $officeCode = null, bool $withOriginals = false): array
{
    if (!office_directions_schema_ready($conn)) {
        return [];
    }
    $directions = [];
    $where = $officeCode !== null ? " WHERE office_code = ?" : "";
    $stmt = $conn->prepare("SELECT office_code, building, floor, room, visitor_message FROM office_directions" . $where);
    if ($officeCode !== null) {
        $stmt->bind_param("s", $officeCode);
    }
    $stmt->execute();
    foreach ($stmt->get_result()->fetch_all(MYSQLI_ASSOC) as $row) {
        $directions[(string) $row["office_code"]] = [
            "building" => (string) $row["building"],
            "floor" => (string) $row["floor"],
            "room" => (string) $row["room"],
            "visitor_message" => (string) $row["visitor_message"],
            "steps" => [],
        ];
    }
    $stmt->close();
    $originals = $withOriginals && office_directions_originals_ready($conn);
    $stmt = $conn->prepare(
        "SELECT office_code, step_text, photo_path" . ($originals ? ", photo_original_path, photo_edit" : "")
        . " FROM office_direction_steps" . $where . " ORDER BY office_code, sort_order, id"
    );
    if ($officeCode !== null) {
        $stmt->bind_param("s", $officeCode);
    }
    $stmt->execute();
    foreach ($stmt->get_result()->fetch_all(MYSQLI_ASSOC) as $row) {
        $code = (string) $row["office_code"];
        $directions[$code] = $directions[$code] ?? office_directions_blank();
        $step = ["text" => (string) $row["step_text"], "photo" => (string) $row["photo_path"]];
        if ($withOriginals) {
            $step["original"] = $originals && $step["photo"] !== "" ? (string) $row["photo_original_path"] : "";
            $edit = $step["original"] !== "" ? json_decode((string) $row["photo_edit"], true) : null;
            $step["edit"] = is_array($edit) ? $edit : null;
        }
        $directions[$code]["steps"][] = $step;
    }
    $stmt->close();
    return $directions;
}

function office_directions_clean_text(string $value): string
{
    return trim(preg_replace('/\s+/u', " ", $value) ?? "");
}

/**
 * Checks what the administrator typed.
 *
 * Each step in $input["steps"] has "text", and either "photo" (a photo it already has, or "")
 * or "new_photo" (the number of a photo sent with this request, kept as given here). A step with a
 * photo may also have "original" or "new_original" in the same way (the photo as it was chosen),
 * and "edit", how the photo was made from it, which is kept as JSON (office_directions_read_edit).
 *
 * @throws InvalidArgumentException with a message for the administrator.
 */
function office_directions_read_input(array $input): array
{
    $text = function (string $key, int $limit, string $label) use ($input): string {
        $value = office_directions_clean_text((string) ($input[$key] ?? ""));
        if (mb_strlen($value, "UTF-8") > $limit) {
            throw new InvalidArgumentException($label . " can have at most " . $limit . " characters.");
        }
        return $value;
    };
    $directions = [
        "building" => $text("building", OFFICE_DIRECTIONS_MAX_BUILDING, "The building name"),
        "floor" => $text("floor", OFFICE_DIRECTIONS_MAX_FLOOR, "The floor"),
        "room" => $text("room", OFFICE_DIRECTIONS_MAX_ROOM, "The room"),
        "visitor_message" => $text("visitor_message", OFFICE_DIRECTIONS_MAX_MESSAGE, "The description for visitors"),
        "steps" => [],
    ];
    $steps = $input["steps"] ?? [];
    if (!is_array($steps)) {
        throw new InvalidArgumentException("The steps could not be read. Refresh the page and try again.");
    }
    if (count($steps) > OFFICE_DIRECTIONS_MAX_STEPS) {
        throw new InvalidArgumentException("A department can have at most " . OFFICE_DIRECTIONS_MAX_STEPS . " steps.");
    }
    foreach (array_values($steps) as $index => $step) {
        $number = $index + 1;
        if (!is_array($step)) {
            throw new InvalidArgumentException("Step " . $number . " could not be read. Refresh the page and try again.");
        }
        $sentence = office_directions_clean_text((string) ($step["text"] ?? ""));
        if ($sentence === "") {
            throw new InvalidArgumentException("Write what to do in step " . $number . ", or remove the step.");
        }
        if (mb_strlen($sentence, "UTF-8") > OFFICE_DIRECTIONS_MAX_STEP_TEXT) {
            throw new InvalidArgumentException("Step " . $number . " can have at most " . OFFICE_DIRECTIONS_MAX_STEP_TEXT . " characters.");
        }
        $photo = (string) ($step["photo"] ?? "");
        if ($photo !== "" && !preg_match(OFFICE_DIRECTIONS_PHOTO_PATTERN, $photo)) {
            throw new InvalidArgumentException("The photo of step " . $number . " could not be read. Refresh the page and try again.");
        }
        $original = (string) ($step["original"] ?? "");
        if ($original !== "" && !preg_match(OFFICE_DIRECTIONS_PHOTO_PATTERN, $original)) {
            throw new InvalidArgumentException("The photo of step " . $number . " could not be read. Refresh the page and try again.");
        }
        $clean = ["text" => $sentence, "photo" => $photo, "original" => $original, "edit" => ""];
        if (isset($step["new_photo"]) && is_numeric($step["new_photo"])) {
            $clean["new_photo"] = (int) $step["new_photo"];
        }
        if (isset($step["new_original"]) && is_numeric($step["new_original"])) {
            $clean["new_original"] = (int) $step["new_original"];
        }
        $hasPhoto = $photo !== "" || isset($clean["new_photo"]);
        $hasOriginal = $original !== "" || isset($clean["new_original"]);
        if (!$hasPhoto || !$hasOriginal) {
            // No photo, nothing to keep beside it; no original, nothing the settings apply to.
            $clean["original"] = "";
            unset($clean["new_original"]);
        } elseif (isset($step["edit"])) {
            $clean["edit"] = office_directions_read_edit($step["edit"], $number);
        }
        $directions["steps"][] = $clean;
    }
    return $directions;
}

/**
 * How a step's photo was made from its original, checked and written the same way every time:
 * {"q":1,"f":false,"a":-2.5,"mode":"fill","cx":1024.0,"cy":768.0,"w":1600.0,"h":1200.0}.
 *
 * @throws InvalidArgumentException with a message for the administrator.
 */
function office_directions_read_edit(mixed $edit, int $stepNumber): string
{
    $problem = new InvalidArgumentException("The changes to the photo of step " . $stepNumber . " could not be read. Edit the photo again.");
    if (!is_array($edit)) {
        throw $problem;
    }
    $number = function (string $key, float $low, float $high) use ($edit, $problem): float {
        $value = $edit[$key] ?? null;
        if (!is_int($value) && !is_float($value)) {
            throw $problem;
        }
        $value = (float) $value;
        if (!is_finite($value) || $value < $low || $value > $high) {
            throw $problem;
        }
        return round($value, 2);
    };
    $turns = $edit["q"] ?? null;
    $mode = $edit["mode"] ?? null;
    if (!is_int($turns) || $turns < 0 || $turns > 3 || !is_bool($edit["f"] ?? null) || !in_array($mode, OFFICE_DIRECTIONS_EDIT_MODES, true)) {
        throw $problem;
    }
    $clean = [
        "q" => $turns,
        "f" => $edit["f"],
        "a" => $number("a", -OFFICE_DIRECTIONS_MAX_TILT, OFFICE_DIRECTIONS_MAX_TILT),
        "mode" => $mode,
        "cx" => $number("cx", -OFFICE_DIRECTIONS_MAX_EDIT_PIXELS, OFFICE_DIRECTIONS_MAX_EDIT_PIXELS),
        "cy" => $number("cy", -OFFICE_DIRECTIONS_MAX_EDIT_PIXELS, OFFICE_DIRECTIONS_MAX_EDIT_PIXELS),
        "w" => $number("w", 0, OFFICE_DIRECTIONS_MAX_EDIT_PIXELS),
        "h" => $number("h", 0, OFFICE_DIRECTIONS_MAX_EDIT_PIXELS),
    ];
    if ($clean["w"] <= 0 || $clean["h"] <= 0) {
        throw $problem;
    }
    return json_encode($clean, JSON_PRESERVE_ZERO_FRACTION);
}

/** The folder on the server that holds step photos. */
function office_directions_photo_folder(): string
{
    return __DIR__ . "/uploads/directions";
}

/**
 * Stores a photo sent with a save and returns its path.
 *
 * @throws InvalidArgumentException with a message for the administrator.
 */
function office_directions_store_photo(array $upload, int $stepNumber): string
{
    $problem = "The photo of step " . $stepNumber;
    if ((int) ($upload["error"] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        throw new InvalidArgumentException($problem . " could not be uploaded. Choose it again.");
    }
    if ((int) $upload["size"] <= 0 || (int) $upload["size"] > OFFICE_DIRECTIONS_MAX_PHOTO_BYTES) {
        throw new InvalidArgumentException($problem . " is too large. Choose a smaller one.");
    }
    // Whatever the file claims to be, only a real image is kept (and nothing PHP would run).
    $info = @getimagesize((string) $upload["tmp_name"]);
    $mime = is_array($info) ? (string) ($info["mime"] ?? "") : "";
    $extensions = ["image/jpeg" => "jpg", "image/png" => "png", "image/webp" => "webp"];
    if (!isset($extensions[$mime]) || (int) $info[0] < 1 || (int) $info[1] < 1 || (int) $info[0] > 5000 || (int) $info[1] > 5000) {
        throw new InvalidArgumentException($problem . " must be a JPG, PNG, or WebP picture.");
    }
    $folder = office_directions_photo_folder();
    if (!is_dir($folder) && !mkdir($folder, 0755, true)) {
        throw new RuntimeException("The photo folder is unavailable.");
    }
    $name = bin2hex(random_bytes(16)) . "." . $extensions[$mime];
    $target = $folder . DIRECTORY_SEPARATOR . $name;
    if (!(is_uploaded_file((string) $upload["tmp_name"])
        ? move_uploaded_file((string) $upload["tmp_name"], $target)
        : rename((string) $upload["tmp_name"], $target))) {
        throw new RuntimeException("The photo could not be saved.");
    }
    return "uploads/directions/" . $name;
}

/**
 * Removes photos no step uses any more, as its picture or as its original. A photo copied to
 * another department stays.
 */
function office_directions_remove_unused_photos(mysqli $conn, array $paths): void
{
    $originals = office_directions_originals_ready($conn);
    foreach (array_unique($paths) as $path) {
        if ($path === "" || !preg_match(OFFICE_DIRECTIONS_PHOTO_PATTERN, (string) $path)) {
            continue;
        }
        $stmt = $conn->prepare("SELECT COUNT(*) FROM office_direction_steps WHERE photo_path = ?"
            . ($originals ? " OR photo_original_path = ?" : ""));
        if ($originals) {
            $stmt->bind_param("ss", $path, $path);
        } else {
            $stmt->bind_param("s", $path);
        }
        $stmt->execute();
        $used = (int) $stmt->get_result()->fetch_row()[0] > 0;
        $stmt->close();
        if (!$used) {
            @unlink(office_directions_photo_folder() . DIRECTORY_SEPARATOR . basename((string) $path));
        }
    }
}

/**
 * Replaces a department's directions. The Department Directory's location follows the building,
 * floor and room, so every screen names the office the same way. Blank directions leave that
 * location alone. The caller checks the permission and has read the input.
 */
function office_directions_save(mysqli $conn, string $officeCode, array $directions, int $userId): void
{
    $previous = office_directions_load($conn, $officeCode, true)[$officeCode] ?? office_directions_blank();
    $originals = office_directions_originals_ready($conn);
    $where = office_directions_where($directions);
    $empty = $where === "" && $directions["visitor_message"] === "" && !$directions["steps"];

    $conn->begin_transaction();
    try {
        $clear = $conn->prepare("DELETE FROM office_direction_steps WHERE office_code = ?");
        $clear->bind_param("s", $officeCode);
        $clear->execute();
        $clear->close();
        if ($empty) {
            $remove = $conn->prepare("DELETE FROM office_directions WHERE office_code = ?");
            $remove->bind_param("s", $officeCode);
            $remove->execute();
            $remove->close();
        } else {
            $save = $conn->prepare(
                "INSERT INTO office_directions (office_code, building, floor, room, visitor_message, updated_by_user_id)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE building = VALUES(building), floor = VALUES(floor), room = VALUES(room),
                     visitor_message = VALUES(visitor_message), updated_by_user_id = VALUES(updated_by_user_id)"
            );
            $save->bind_param("sssssi", $officeCode, $directions["building"], $directions["floor"], $directions["room"], $directions["visitor_message"], $userId);
            $save->execute();
            $save->close();
            $insert = $conn->prepare($originals
                ? "INSERT INTO office_direction_steps (office_code, sort_order, step_text, photo_path, photo_original_path, photo_edit) VALUES (?, ?, ?, ?, ?, ?)"
                : "INSERT INTO office_direction_steps (office_code, sort_order, step_text, photo_path) VALUES (?, ?, ?, ?)");
            foreach ($directions["steps"] as $index => $step) {
                $order = $index + 1;
                if ($originals) {
                    $original = $step["photo"] !== "" ? (string) ($step["original"] ?? "") : "";
                    $edit = $original !== "" ? (string) ($step["edit"] ?? "") : "";
                    $insert->bind_param("sissss", $officeCode, $order, $step["text"], $step["photo"], $original, $edit);
                } else {
                    $insert->bind_param("siss", $officeCode, $order, $step["text"], $step["photo"]);
                }
                $insert->execute();
            }
            $insert->close();
        }
        if ($where !== "") {
            $location = $conn->prepare("UPDATE offices SET location = ? WHERE code = ?");
            $location->bind_param("ss", $where, $officeCode);
            $location->execute();
            $location->close();
        }
        $conn->commit();
    } catch (Throwable $error) {
        $conn->rollback();
        throw $error;
    }
    office_directions_remove_unused_photos($conn, office_directions_photo_paths($previous["steps"]));
}

/** Every file a department's steps use: their pictures and the originals kept beside them. */
function office_directions_photo_paths(array $steps): array
{
    return array_values(array_filter(array_merge(array_column($steps, "photo"), array_column($steps, "original"))));
}
