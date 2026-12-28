<?php
declare(strict_types=1);
require_once __DIR__ . "/_bootstrap.php";
require_once __DIR__ . "/_booking.php";

// "When do you want to come?" for an office, or one person there (PEOPLE_AND_WALKINS.md).
// GET ?office_code=&person_id= (person_id is optional). The times of one day are in availability.php.

api_require_method("GET");
$user = api_require_visitor();
refresh_appointment_time_states($conn);
$officeCode = strtoupper(trim((string) ($_GET["office_code"] ?? "")));
if (!isset(appointment_office_bookable_map()[$officeCode])) {
    api_fail("Select a valid office", 422);
}
try {
    $person = mobile_booking_person($conn, $_GET["person_id"] ?? null, $officeCode);
    api_success(mobile_booking_options($conn, $user, $officeCode, $person, new DateTimeImmutable("now")));
} catch (InvalidArgumentException $error) {
    api_fail($error->getMessage(), 422);
} catch (Throwable $error) {
    api_fail("Could not load the office's times", 500, [], $error);
}
