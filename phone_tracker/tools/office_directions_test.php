<?php
/**
 * Checks the rules for directions inside a building (office_directions_service.php) without a
 * database, and with --database also saving and loading them, on a throwaway department that it
 * removes again:
 *
 *   php phone_tracker/tools/office_directions_test.php [--database]
 *
 * Exits with 1 and lists what failed when a check does not hold.
 */
declare(strict_types=1);

require_once dirname(__DIR__) . "/office_directions_service.php";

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
        office_directions_read_input($input);
        check(false, "{$what}: it was accepted");
    } catch (InvalidArgumentException $error) {
        check(str_contains($error->getMessage(), $message), "{$what}: the error was \"{$error->getMessage()}\"");
    }
}

// The way every screen names the place.
same(office_directions_where(["building" => "CCI Building", "floor" => "2nd floor", "room" => "Room 201"]), "CCI Building, 2nd floor, Room 201", "all three");
same(office_directions_where(["building" => "CCI Building", "floor" => "2nd floor", "room" => ""]), "CCI Building, 2nd floor", "no room");
same(office_directions_where(office_directions_blank()), "", "nothing written");

// What the administrator typed is tidied.
$read = office_directions_read_input([
    "building" => "  CCI   Building ",
    "floor" => "2nd floor",
    "room" => "",
    "visitor_message" => " Take the stairs.\n Show your pass. ",
    "steps" => [
        ["text" => "  Enter through the main door. ", "photo" => ""],
        ["text" => "Go up.", "photo" => "uploads/directions/0123456789abcdef0123456789abcdef.jpg"],
        ["text" => "Room 201.", "new_photo" => 3],
    ],
]);
same($read["building"], "CCI Building", "spaces inside the name");
same($read["visitor_message"], "Take the stairs. Show your pass.", "line breaks become spaces, so the voice reads one sentence");
same($read["steps"][0], ["text" => "Enter through the main door.", "photo" => "", "original" => "", "edit" => ""], "a step without a photo");
same($read["steps"][1]["photo"], "uploads/directions/0123456789abcdef0123456789abcdef.jpg", "a step that keeps its photo");
same($read["steps"][2]["new_photo"], 3, "a step with a new photo keeps its number");

// A photo keeps the photo it was made from, and how: checked, and written the same way every time.
$photoA = "uploads/directions/0123456789abcdef0123456789abcdef.jpg";
$photoB = "uploads/directions/fedcba9876543210fedcba9876543210.jpg";
$edit = ["q" => 1, "f" => true, "a" => -2.456, "mode" => "free", "cx" => 1024, "cy" => 700.5, "w" => 1500.123, "h" => 900];
$edited = office_directions_read_input(["steps" => [
    ["text" => "Go up.", "photo" => $photoA, "original" => $photoB, "edit" => $edit],
    ["text" => "Turn left.", "new_photo" => 0, "new_original" => 1, "edit" => $edit],
    ["text" => "Turn right.", "photo" => $photoA, "edit" => $edit],
    ["text" => "Walk on.", "photo" => "", "original" => $photoB, "new_original" => 2, "edit" => $edit],
    ["text" => "Stop.", "photo" => $photoA, "original" => $photoB],
]])["steps"];
same($edited[0]["original"], $photoB, "a photo keeps its original");
same($edited[0]["edit"], '{"q":1,"f":true,"a":-2.46,"mode":"free","cx":1024.0,"cy":700.5,"w":1500.12,"h":900.0}', "the settings are kept as tidy JSON");
same([$edited[1]["new_photo"], $edited[1]["new_original"]], [0, 1], "a new photo and its new original keep their numbers");
same([$edited[2]["original"], $edited[2]["edit"]], ["", ""], "settings without an original are dropped");
same([$edited[3]["original"], $edited[3]["edit"], isset($edited[3]["new_original"])], ["", "", false], "a step without a photo keeps no original");
same($edited[4]["edit"], "", "an original that was not edited here");
check(strlen($edited[0]["edit"]) <= 255, "the settings fit their column");
foreach ([
    "a turn that is not a quarter" => ["q" => 4] + $edit,
    "a turn written as text" => ["q" => "1"] + $edit,
    "a mirror that is not yes or no" => ["f" => 1] + $edit,
    "a tilt beyond the slider" => ["a" => 15.5] + $edit,
    "an unknown frame" => ["mode" => "circle"] + $edit,
    "a crop with no width" => ["w" => 0] + $edit,
    "a crop larger than any photo" => ["h" => 6000] + $edit,
    "a position written as text" => ["cx" => "1024"] + $edit,
    "a missing size" => array_diff_key($edit, ["h" => 0]),
    "settings that are not a list" => "rotate",
] as $what => $bad) {
    refused(["steps" => [["text" => "Go.", "photo" => $photoA, "original" => $photoB, "edit" => $bad]]], "could not be read. Edit the photo again", "the settings: {$what}");
}
refused(["steps" => [["text" => "Go.", "photo" => $photoA, "original" => "../db.php"]]], "could not be read", "an original outside the directions folder");
same(office_directions_photo_paths([["photo" => $photoA, "original" => $photoB], ["photo" => "", "original" => ""], ["photo" => $photoA]]), [$photoA, $photoA, $photoB], "the files a department's steps use");

// Everything is optional, and nothing at all is fine.
same(office_directions_read_input([]), office_directions_blank(), "an empty form clears the directions");

// The limits.
refused(["building" => str_repeat("x", OFFICE_DIRECTIONS_MAX_BUILDING + 1)], "at most 60", "a very long building name");
refused(["room" => str_repeat("x", OFFICE_DIRECTIONS_MAX_ROOM + 1)], "at most 30", "a very long room");
refused(["visitor_message" => str_repeat("x", OFFICE_DIRECTIONS_MAX_MESSAGE + 1)], "at most 160", "a very long description");
same(mb_strlen(office_directions_read_input(["visitor_message" => str_repeat("ñ", 160)])["visitor_message"], "UTF-8"), 160, "the limit counts letters, not bytes");
refused(["steps" => array_fill(0, OFFICE_DIRECTIONS_MAX_STEPS + 1, ["text" => "Go."])], "at most 8", "too many steps");
refused(["steps" => [["text" => "Go."], ["text" => "   "]]], "step 2", "a step with no sentence");
refused(["steps" => [["text" => str_repeat("x", OFFICE_DIRECTIONS_MAX_STEP_TEXT + 1)]]], "at most 140", "a very long step");
refused(["steps" => "stairs"], "could not be read", "steps that are not a list");
refused(["steps" => ["stairs"]], "could not be read", "a step that is not a step");

// A step can only point at a photo in the directions folder, whatever the request says.
foreach ([
    "../config/auth_secret.php",
    "uploads/profile_pictures/0123456789abcdef0123456789abcdef.png",
    "uploads/directions/../../db.php",
    "uploads/directions/0123456789abcdef0123456789abcdef.php",
    "uploads/directions/short.jpg",
    "https://example.com/photo.jpg",
] as $path) {
    refused(["steps" => [["text" => "Go.", "photo" => $path]]], "could not be read", "the photo path {$path}");
}

// Only real pictures are kept. A script named .jpg is refused, and so is a picture too large.
$script = tempnam(sys_get_temp_dir(), "isatu_");
file_put_contents($script, "<?php echo 1;");
$fails = function (array $upload, string $message, string $what): void {
    try {
        office_directions_store_photo($upload, 2);
        check(false, "{$what}: it was kept");
    } catch (InvalidArgumentException $error) {
        check(str_contains($error->getMessage(), $message), "{$what}: the error was \"{$error->getMessage()}\"");
    }
};
$fails(["tmp_name" => $script, "error" => UPLOAD_ERR_OK, "size" => filesize($script)], "must be a JPG", "a script sent as a photo");
$fails(["tmp_name" => $script, "error" => UPLOAD_ERR_OK, "size" => OFFICE_DIRECTIONS_MAX_PHOTO_BYTES + 1], "too large", "a very large file");
$fails(["tmp_name" => "", "error" => UPLOAD_ERR_NO_FILE, "size" => 0], "could not be uploaded", "a photo that did not arrive");
@unlink($script);

if (in_array("--database", $argv, true)) {
    require dirname(__DIR__) . "/db.php";
    $code = "ZZDIRCHECK";
    $forget = function () use ($conn, $code): void {
        $conn->query("DELETE FROM offices WHERE code = '{$code}'");
    };
    $forget();
    $conn->query("INSERT INTO offices (code, name, location, is_active, sort_order) VALUES ('{$code}', 'Directions Check', 'Typed location', 1, 999)");
    $admin = (int) $conn->query("SELECT id FROM app_users WHERE role = 'admin' ORDER BY id LIMIT 1")->fetch_row()[0];

    try {
        check(office_directions_schema_ready($conn), "the tables exist");
        check(office_directions_originals_ready($conn), "steps can keep originals (step_photo_originals_migration.sql)");

        // A real picture, a 1 x 1 PNG, stored the way a save stores it.
        $picture = tempnam(sys_get_temp_dir(), "isatu_");
        file_put_contents($picture, base64_decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg=="));
        $photo = office_directions_store_photo(["tmp_name" => $picture, "error" => UPLOAD_ERR_OK, "size" => filesize($picture)], 1);
        $file = dirname(__DIR__) . "/" . $photo;
        check(is_file($file), "the photo is stored");
        check((bool) preg_match(OFFICE_DIRECTIONS_PHOTO_PATTERN, $photo), "under a name a step can use");

        $written = office_directions_read_input([
            "building" => "CCI Building",
            "floor" => "2nd floor",
            "room" => "Room 201",
            "visitor_message" => "Take the stairs near the main door.",
            "steps" => [["text" => "Enter through the main door.", "photo" => $photo], ["text" => "Room 201 is on your right.", "photo" => ""]],
        ]);
        office_directions_save($conn, $code, $written, $admin);
        $saved = office_directions_load($conn, $code)[$code] ?? [];
        same($saved["building"] ?? "", "CCI Building", "the building is saved");
        same(array_column($saved["steps"] ?? [], "text"), ["Enter through the main door.", "Room 201 is on your right."], "the steps stay in order");
        same($saved["steps"][0]["photo"] ?? "", $photo, "the photo stays with its step");
        same((string) $conn->query("SELECT location FROM offices WHERE code = '{$code}'")->fetch_row()[0], "CCI Building, 2nd floor, Room 201", "the directory's location follows");
        check(isset(office_directions_load($conn)[$code]), "it is among all the departments' directions");

        // Saved again without the photo: the file goes too.
        $written["steps"][0]["photo"] = "";
        office_directions_save($conn, $code, $written, $admin);
        check(!is_file($file), "a photo no step uses is removed");

        // A photo two departments share (Copy from) stays until neither uses it.
        file_put_contents($picture, base64_decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg=="));
        $shared = office_directions_store_photo(["tmp_name" => $picture, "error" => UPLOAD_ERR_OK, "size" => filesize($picture)], 1);
        $sharedFile = dirname(__DIR__) . "/" . $shared;
        $written["steps"][0]["photo"] = $shared;
        office_directions_save($conn, $code, $written, $admin);
        $conn->query("INSERT INTO offices (code, name, is_active, sort_order) VALUES ('{$code}2', 'Directions Check 2', 1, 999)");
        office_directions_save($conn, $code . "2", $written, $admin);
        office_directions_save($conn, $code . "2", office_directions_read_input([]), $admin);
        check(is_file($sharedFile), "a photo the other department still uses stays");
        $conn->query("DELETE FROM offices WHERE code = '{$code}2'");

        // An edited photo: the picture, the original it was made from, and how.
        $store = function () use ($picture): string {
            file_put_contents($picture, base64_decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg=="));
            return office_directions_store_photo(["tmp_name" => $picture, "error" => UPLOAD_ERR_OK, "size" => filesize($picture)], 1);
        };
        $made = $store();
        $original = $store();
        $edit = ["q" => 0, "f" => false, "a" => 3.5, "mode" => "fill", "cx" => 1024, "cy" => 768, "w" => 1600, "h" => 1200];
        $written["steps"][0] = ["text" => "Enter through the main door.", "photo" => $made, "original" => $original, "edit" => $edit];
        office_directions_save($conn, $code, office_directions_read_input($written), $admin);
        $forAdmin = office_directions_load($conn, $code, true)[$code]["steps"][0] ?? [];
        same($forAdmin["original"] ?? null, $original, "the editor gets the original");
        same($forAdmin["edit"] ?? null, ["q" => 0, "f" => false, "a" => 3.5, "mode" => "fill", "cx" => 1024.0, "cy" => 768.0, "w" => 1600.0, "h" => 1200.0], "and the settings");
        same(array_keys(office_directions_load($conn, $code)[$code]["steps"][0] ?? []), ["text", "photo"], "visitors get only the text and the picture");
        check(!is_file($sharedFile), "the photo it replaced is removed");

        // Edited again: a new picture from the same original. The old picture goes, the original stays.
        $remade = $store();
        $written["steps"][0]["photo"] = $remade;
        office_directions_save($conn, $code, office_directions_read_input($written), $admin);
        check(!is_file(dirname(__DIR__) . "/" . $made) && is_file(dirname(__DIR__) . "/" . $original), "editing again keeps the original and removes the old picture");

        // A photo saved before this update is edited from itself: the old picture becomes the original.
        $written["steps"][0] = ["text" => "Enter through the main door.", "photo" => $remade, "original" => "", "edit" => null];
        office_directions_save($conn, $code, office_directions_read_input($written), $admin);
        check(!is_file(dirname(__DIR__) . "/" . $original), "an original no step uses is removed");
        $fromItself = $store();
        $written["steps"][0] = ["text" => "Enter through the main door.", "photo" => $fromItself, "original" => $remade, "edit" => $edit];
        office_directions_save($conn, $code, office_directions_read_input($written), $admin);
        check(is_file(dirname(__DIR__) . "/" . $remade), "a picture that became an original stays");
        same(office_directions_load($conn, $code, true)[$code]["steps"][0]["original"] ?? null, $remade, "as the step's original");

        // Removing the photo takes the picture and the original with it.
        $written["steps"][0] = ["text" => "Enter through the main door.", "photo" => "", "original" => $remade, "edit" => $edit];
        office_directions_save($conn, $code, office_directions_read_input($written), $admin);
        check(!is_file(dirname(__DIR__) . "/" . $fromItself) && !is_file(dirname(__DIR__) . "/" . $remade), "a removed photo leaves no files behind");
        same(office_directions_load($conn, $code, true)[$code]["steps"][0]["original"] ?? null, "", "nor an original");

        // Blank directions remove the rows, and leave the location alone.
        office_directions_save($conn, $code, office_directions_read_input([]), $admin);
        check(!isset(office_directions_load($conn, $code)[$code]), "blank directions leave nothing behind");
        check(!is_file($sharedFile), "and no photo");
        same((string) $conn->query("SELECT location FROM offices WHERE code = '{$code}'")->fetch_row()[0], "CCI Building, 2nd floor, Room 201", "the location stays");
    } finally {
        $conn->query("DELETE FROM offices WHERE code = '{$code}2'");
        $forget();
    }
}

if ($failures > 0) {
    fwrite(STDERR, "{$failures} of {$checks} checks failed.\n");
    exit(1);
}
echo "All {$checks} checks passed.\n";
