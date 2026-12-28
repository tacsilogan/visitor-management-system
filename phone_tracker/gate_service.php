<?php
/*
 * Registering a visitor at the gate (GATE_REGISTRATION.md). For people who can't use the ISATU
 * Visits app (an iPhone, a basic phone, no mobile data, a dead battery) or don't want location
 * tracking: Security checks their ID, enters the visit on the Security dashboard, and the visitor
 * is checked in at once. The visit is never tracked and has no visitor account; it is kept, shown
 * and deleted after a year like every other visit.
 *
 * Also gives the pass of a booked visitor who can't show their QR code, so the guard can check
 * them in by name or reference after checking their ID (scan_appointment.php, appointment_id).
 */

require_once __DIR__ . "/appointment_offices.php";
require_once __DIR__ . "/office_availability_service.php";
require_once __DIR__ . "/visit_people_service.php";
require_once __DIR__ . "/walk_in_service.php";
require_once __DIR__ . "/campus_map_service.php";
require_once __DIR__ . "/presence_service.php";
require_once __DIR__ . "/gate_pass_service.php";

/** The IDs a guard can record. Only the type is kept, never the ID number. */
const GATE_ID_TYPES = [
    "PhilSys national ID",
    "Driver's license",
    "Passport",
    "School ID",
    "Company ID",
    "Senior Citizen ID",
    "Other government ID",
];

/** The purposes the visitor app offers (BookingScreen.kt), so reports group them the same way. */
const GATE_PURPOSES = [
    "Academic Concern",
    "Office Transaction",
    "Technical Support",
    "Document Request",
    "Official Business",
    "Other",
];

/**
 * What the guard reads to the visitor, and anyone with them, before registering them. Change the
 * version with the text. Version 2 covers the people with the visitor (GROUP_VISITS.md); version 3,
 * that every office sees who is inside (ONE_VISIT.md).
 */
const GATE_NOTICE_VERSION = "gate-notice-3";
const GATE_NOTICE_TEXT = "We'll record your name and the names of anyone with you, the type of ID each adult showed, "
    . "your contact number if you give one, the offices you visit, and your time in and out. While you're inside, "
    . "every office can see your name. It's kept for one year, and no one's location is tracked.";

/** A gate visit has no booked slot. As with an app walk-in after check-in, "Overstay" starts after this. */
const GATE_VISIT_HOURS = 4;

/** Whether gate_registration_migration.sql is installed. */
function gate_schema_ready(mysqli $conn): bool
{
    static $ready = null;
    if ($ready === null) {
        $result = $conn->query(
            "SELECT COUNT(*) FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'appointments' AND COLUMN_NAME = 'registration_source'"
        );
        $ready = $result && (int) $result->fetch_row()[0] > 0;
    }
    return $ready;
}

/**
 * Every office a visitor can be registered for (active, with Office Personnel), whether a gate
 * registration is allowed at [$now], and the time they would get, seen from the guard's [$gateSite].
 *
 * @return list<array> gate_office_state() rows
 */
function gate_office_states(mysqli $conn, ?DateTimeImmutable $now = null, string $gateSite = ""): array
{
    $now = $now ?: new DateTimeImmutable("now");
    $campus = presence_campus($conn);
    $offices = [];
    foreach (appointment_office_bookable_map() as $code => $name) {
        $offices[] = gate_office_state($conn, (string) $code, (string) $name, $now, $gateSite, $campus);
    }
    return $offices;
}

/**
 * What the guard can offer for an office now: the same rules and the same next free time as an app
 * walk-in (walk_in_offer()).
 *
 * line is short, for the list: "Free now", "Full until 10:30 AM", "Opens 1:00 PM", "Closed today".
 * can_register is false only when the office isn't taking anyone for the next hour.
 *
 * @return array{code:string, name:string, can_register:bool, message:string, kind:string, line:string,
 *     time_start_at:?string, kept_until:?string, site:string}
 */
function gate_office_state(mysqli $conn, string $code, string $name, DateTimeImmutable $now, string $gateSite = "", ?array $campus = null): array
{
    $offer = walk_in_offer($conn, $code, $name, null, $now);
    $site = $campus !== null ? campus_office_site($campus, $code) : "";
    $far = campus_sites_apart($gateSite, $site);
    $keptUntil = $offer["start"] !== null ? walk_in_kept_until($offer["start"], $now, $far) : null;
    if ($offer["blocked"] !== null) {
        $message = $offer["blocked"];
    } elseif ($offer["start"] === null) {
        $message = "{$offer["why"]} They can still go, and may wait.";
    } else {
        $clock = date("g:i A", (int) strtotime($offer["start"]));
        $until = date("g:i A", (int) strtotime((string) $keptUntil));
        $message = $offer["kind"] === "free" ? "Free now. Kept until {$until}." : ltrim("{$offer["why"]} They get {$clock}, kept until {$until}.");
    }
    if ($far && $offer["blocked"] === null) {
        $message .= " This office is at the {$site}.";
    }
    return [
        "code" => $code,
        "name" => $name,
        "can_register" => $offer["blocked"] === null,
        "message" => $message,
        "kind" => $offer["kind"],
        "line" => $offer["line"],
        "time_start_at" => $offer["start"],
        "kept_until" => $keptUntil,
        "site" => $site,
    ];
}

/** Collapses spaces and trims. */
function gate_clean_text(mixed $value): string
{
    return trim((string) preg_replace('/\s+/u', " ", (string) $value));
}

/**
 * Registers a visitor at the gate and checks them in, in one transaction.
 *
 * [$input]: full_name, id_type, contact_number (optional), office_code, purpose, concern
 * (optional), people (optional: the people with them, [{full_name, is_adult, id_type}], the ID
 * only for adults) and consent (true once the guard has read GATE_NOTICE_TEXT to the visitor).
 * They get the office's next free time like any walk-in; [$gate] is the gate the guard stands at.
 *
 * @return array{appointment_id:int, registration_code:string, visitor_full_name:string,
 *     office_code:string, office_label:string, checked_in_at:string, people_count:int,
 *     time:?array{start:string, end:string, kept_until:string}}
 * @throws InvalidArgumentException with a JSON object of field => message
 * @throws DomainException when the office can't take visitors now
 */
function gate_register_visitor(mysqli $conn, int $guardUserId, array $input, ?DateTimeImmutable $now = null, ?array $gate = null): array
{
    if (!gate_schema_ready($conn)) {
        throw new DomainException("Database update required: import phone_tracker/gate_registration_migration.sql.");
    }
    $now = $now ?: new DateTimeImmutable("now");
    $name = gate_clean_text($input["full_name"] ?? "");
    $idType = gate_clean_text($input["id_type"] ?? "");
    $contact = gate_clean_text($input["contact_number"] ?? "");
    $officeCode = strtoupper(gate_clean_text($input["office_code"] ?? ""));
    $purpose = gate_clean_text($input["purpose"] ?? "");
    $concern = gate_clean_text($input["concern"] ?? "");
    $consent = ($input["consent"] ?? false) === true;

    $errors = [];
    if (mb_strlen($name) < 2 || mb_strlen($name) > 150 || !preg_match('/\p{L}/u', $name)) {
        $errors["full_name"] = "Enter the visitor's full name as it appears on their ID.";
    }
    if (!in_array($idType, GATE_ID_TYPES, true)) {
        $errors["id_type"] = "Choose the type of ID the visitor showed.";
    }
    if ($contact !== "") {
        $digits = strlen((string) preg_replace('/\D/', "", $contact));
        if (!preg_match('/^[0-9+()\- ]{7,32}$/', $contact) || $digits < 7 || $digits > 15) {
            $errors["contact_number"] = "Enter a phone number, or leave it empty.";
        }
    }
    $offices = appointment_office_bookable_map();
    if (!isset($offices[$officeCode])) {
        $errors["office_code"] = "Choose an office that has Office Personnel.";
    }
    if (!in_array($purpose, GATE_PURPOSES, true)) {
        $errors["purpose"] = "Choose the purpose of the visit.";
    }
    if (mb_strlen($concern) > 150) {
        $errors["concern"] = "Keep the concern under 150 characters.";
    }
    if (!$consent) {
        $errors["consent"] = "Read the notice to the visitor, then tick that they agreed.";
    }
    // The people with them: each named, and each adult's ID checked like the visitor's.
    $rawPeople = $input["people"] ?? [];
    $people = [];
    try {
        $people = visit_people_clean_booking($rawPeople);
    } catch (InvalidArgumentException $error) {
        $errors += (array) json_decode($error->getMessage(), true);
    }
    foreach ($people as $index => $person) {
        $people[$index]["id_type"] = "";
        if ($person["is_adult"]) {
            $type = gate_clean_text($rawPeople[$index]["id_type"] ?? "");
            if (!in_array($type, GATE_ID_TYPES, true)) {
                $errors["people.{$index}.id_type"] = "Person " . ($index + 1) . ": choose the type of ID they showed.";
            }
            $people[$index]["id_type"] = $type;
        }
    }
    if ($people && !visit_people_schema_ready($conn)) {
        $errors["people"] = "Database update required: import phone_tracker/group_visits_migration.sql.";
    }
    if ($errors) {
        throw new InvalidArgumentException((string) json_encode($errors));
    }
    $officeLabel = $offices[$officeCode];
    $office = gate_office_state($conn, $officeCode, $officeLabel, $now);
    if (!$office["can_register"]) {
        throw new DomainException($office["message"]);
    }

    $nowSql = $now->format("Y-m-d H:i:s");
    $endSql = $now->modify("+" . GATE_VISIT_HOURS . " hours")->format("Y-m-d H:i:s");
    // Never shown or printed: the visitor has no pass. It only keeps the column's uniqueness.
    $token = bin2hex(random_bytes(32));

    $gateSite = trim((string) ($gate["site"] ?? ""));
    $far = campus_sites_apart($gateSite, campus_office_site(presence_campus($conn), $officeCode));

    $conn->begin_transaction();
    try {
        office_times_lock($conn, [$officeCode]);
        $stmt = $conn->prepare(
            "INSERT INTO appointments
             (public_token, office_code, visitor_full_name, visitor_email, contact_number, device_name,
              visit_type, registration_source, id_type_shown, gate_consent_at, purpose, destination, subject,
              appointment_at, scheduled_start_at, scheduled_end_at, visitor_user_id, status, status_updated_at,
              approved_at, checked_in_at, checked_in_by_user_id)
             VALUES (?, ?, ?, '', ?, '', 'walk_in', 'gate', ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'checked_in', ?, ?, ?, ?)"
        );
        $stmt->bind_param(
            "sssssssssssssssi",
            $token, $officeCode, $name, $contact, $idType, $nowSql, $purpose, $officeLabel, $concern,
            $nowSql, $nowSql, $endSql, $nowSql, $nowSql, $nowSql, $guardUserId
        );
        $stmt->execute();
        $appointmentId = (int) $conn->insert_id;
        $stmt->close();

        $registrationCode = "V-" . $now->format("Y") . "-" . str_pad((string) $appointmentId, 6, "0", STR_PAD_LEFT);
        $code = $conn->prepare("UPDATE appointments SET registration_code = ? WHERE id = ?");
        $code->bind_param("si", $registrationCode, $appointmentId);
        $code->execute();
        $code->close();

        $history = $conn->prepare(
            "INSERT INTO appointment_status_history (appointment_id, from_status, to_status, changed_by_user_id, note)
             VALUES (?, NULL, 'checked_in', ?, 'Registered at the gate by Security after an ID check; not tracked')"
        );
        $history->bind_param("ii", $appointmentId, $guardUserId);
        $history->execute();
        $history->close();

        visit_people_insert($conn, ["appointment_id" => $appointmentId, "visit_id" => null], $people, $guardUserId);
        $time = walk_in_keep_time($conn, $appointmentId, $now, $far);
        // Which gate they came in by, so the other site's gate knows they are coming.
        gate_pass_record($conn, $appointmentId, null, "check_in", $gate, $guardUserId);

        // The office hears about it the same way as an app walk-in.
        $notice = $conn->prepare(
            "INSERT INTO app_notifications (recipient_user_id, appointment_id, notification_type, title, message)
             SELECT id, ?, 'walk_in_created', 'Walk-in visitor arriving', ?
             FROM app_users WHERE role = 'offices' AND office_code = ? AND is_active = 1"
        );
        $noticeText = "{$name} was registered at the gate by Security" . ($people ? ", with " . visit_people_names_text($people) . "," : "")
            . " and is on the way"
            . ($time ? ". Their time is " . date("g:i A", (int) strtotime($time["start"])) . ", kept until " . date("g:i A", (int) strtotime($time["kept_until"])) : ", with no set time")
            . ". This visit is not tracked.";
        $notice->bind_param("iss", $appointmentId, $noticeText, $officeCode);
        $notice->execute();
        $notice->close();

        // Counted as a check-in in the activity log, under the guard's name (activity_service.php).
        $audit = $conn->prepare(
            "INSERT INTO audit_logs (actor_user_id, appointment_id, action, entity_type, entity_id, details_json, ip_address)
             VALUES (?, ?, 'appointment.checked_in', 'appointment', ?, ?, ?)"
        );
        $entityId = (string) $appointmentId;
        $details = (string) json_encode([
            "registered_at_gate" => true,
            "office_code" => $officeCode,
            "purpose" => $purpose,
            "id_type" => $idType,
            "notice_version" => GATE_NOTICE_VERSION,
            "visitor_agreed" => true,
            // The same shape as a check-in's (visit_people_record_check()), for the activity log.
            "people" => array_map(function (array $person): array {
                return [
                    "name" => $person["full_name"],
                    "adult" => $person["is_adult"],
                    "result" => "in",
                    "id_type" => $person["id_type"],
                    "no_id" => false,
                    "no_id_reason" => "",
                    "added" => false,
                    "booked_as" => null,
                ];
            }, $people),
        ]);
        $ip = isset($_SERVER["REMOTE_ADDR"]) ? substr((string) $_SERVER["REMOTE_ADDR"], 0, 45) : "";
        $audit->bind_param("iisss", $guardUserId, $appointmentId, $entityId, $details, $ip);
        $audit->execute();
        $audit->close();

        $conn->commit();
    } catch (Throwable $error) {
        $conn->rollback();
        throw $error;
    }

    return [
        "appointment_id" => $appointmentId,
        "registration_code" => $registrationCode,
        "visitor_full_name" => $name,
        "office_code" => $officeCode,
        "office_label" => $officeLabel,
        "checked_in_at" => $nowSql,
        "people_count" => count($people),
        "time" => $time,
    ];
}

/** The pass token of a booked visit Security checks in without the QR code, or null. */
function gate_token_for_appointment(mysqli $conn, int $appointmentId): ?string
{
    if ($appointmentId <= 0) {
        return null;
    }
    $stmt = $conn->prepare("SELECT public_token FROM appointments WHERE id = ? LIMIT 1");
    $stmt->bind_param("i", $appointmentId);
    $stmt->execute();
    $row = $stmt->get_result()->fetch_assoc();
    $stmt->close();
    return $row ? (string) $row["public_token"] : null;
}
