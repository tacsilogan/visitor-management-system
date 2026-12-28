# Multi-stop visits and reschedule improvements

Approved by the project owner on September 29, 2026. This change adds one new booking
type and improves the existing "suggest another time" flow.

This is about a trip **booked** to several offices before the visit. Offices added while the visitor
is inside, and other bookings of the same day that join at the gate, are in `ONE_VISIT.md`. Both kinds
are stored the same way. Where the two differ, the text below was brought up to date on 2026-12-28.

## Multi-stop visits

A visitor can book one campus trip with **two or three different offices on the same
day**, for example the Dean's Office at 9:00 and the IT Department at 10:00. In the app
(0.17.0) this is **Another office on this trip**, on the last page of booking
(`PEOPLE_AND_WALKINS.md`), for a walk-in and for a booking.

- **Appointment + several offices:** one date, a time slot per office; each office
  approves its own stop.
- **Walk-in + several offices:** the visitor lists the offices in the order they will go.
  Every office must be able to take a walk-in. All stops are approved at once and the pass
  works immediately for one hour, like a single walk-in. The **first** office keeps a time for the
  visitor; each one after it gets a time when the office before it is done, so one walk-in never
  blocks three offices. After check-in the visit gets the same four hours on campus as a single
  walk-in. Walk-in stops cannot be rescheduled.

| Belongs to the visit (being on campus) | Belongs to each stop (an office meeting) |
|---|---|
| One QR pass and one gate check-in | Office approval, decline, or suggested time |
| One GPS tracking session and consent decision | Office availability and capacity |
| Checkout at the gate | Office-scoped access; offices never see each other's stops |

Each stop is an ordinary row in `appointments`, linked by `appointments.visit_id` and
numbered by `stop_number`. The `visits` table holds the pass token, check-in, and
completion. GPS points are stored against one stop (`visits.tracking_appointment_id`), so
the existing tracking, route-history, and retention code is reused unchanged.

### Rules

- Two or three stops, each a different office, all on one day. Each may be for a person there.
- Appointment stops need at least 10 minutes between them. All stops are created together or not at
  all. A time that clashes with another booking of the visitor is allowed: the app only warns.
- A visitor may have more than one trip or booking on a day. The first scan at the gate puts all of
  them in one visit (`ONE_VISIT.md`).
- The pass appears once any office approves. It is valid from 30 minutes before the
  first approved stop until the end of the last approved stop.
- One scan checks in every approved stop. A stop approved later, while the visitor is on
  campus, joins the active check-in without another scan.
- A stop is done when the next office presses **Receive**, or when its own office presses **Meeting
  done**. Tracking continues because the visitor is still on campus. A booked stop nobody ended closes
  by itself 30 minutes after its booked end. The app then shows the way to the next office, asking
  first whether the meeting is over (`NEXT_STOP.md`).
- The visit ends when Security scans the visit pass a second time at the gate (or presses
  **End visit**); stops still waiting for an office decision are then cancelled and their
  offices told the visitor left. It also ends on a confirmed campus exit or at the end of
  the day. See `LIVE_MONITORING.md`.
- If an office suggests a time for a stop, the free times it can tap leave out the ones close to the
  visitor's other stops. A time it picks by hand isn't checked: the visitor decides. A time on a different day moves that stop out of the visit, and it gets its own
  pass.
- A visit closes automatically when none of its stops can happen (all declined, cancelled,
  or expired). Cancelling the visit cancels every stop and notifies each office.
- Security or Admin can still authorize an early or late pass with a recorded reason.

### What each role sees

- **Visitor app:** Book, answer the steps for the first office, then **Add** next to "Another office
  on this trip" on the last page. The visit appears as one card; the visit screen shows the pass,
  each stop's status, and the campus map with the next stop after check-in.
- **Office dashboard:** the request shows "Stop 1 of 2" and the visitor's other stop
  times (without the other offices' names or details) so a suggested time can fit.
- **Security dashboard and scanner:** one row, one scan, and one live map marker per
  visit; the route shows every office in order.

## Reschedule improvements

- One suggested time is accepted with a single **Accept suggested time** tap.
- Suggested times show their date, time range, and length.
- **None of these work** declines the suggestion and opens the booking form with the same
  office, purpose, subject, and details filled in.
- Offices can also suggest a new time for an **approved** appointment. The QR pass is
  withdrawn until the visitor accepts, and the visitor is told the original time can no
  longer be kept.
- Cancelling a request with an open proposal now releases the proposal's held time slots.
  Previously those slots stayed held.
- Tapping a push notification now opens the related appointment or visit when the app was
  in the background. Previously the app ignored the id because Android delivers it as
  text, not a number.

## Installation

Run `phone_tracker/multi_stop_visits_migration.sql` after `mobile_api_migration.sql`. It is
additive and safe to run more than once. Without it, single appointments keep working and
the multi-stop endpoints answer HTTP 503.

## Verification (September 29, 2026)

- 100 automated server checks passed against a disposable MariaDB database through the PHP
  built-in server, covering booking validation, approvals, gate check-in, late approval,
  shared tracking, Mark meeting done, Security views, checkout, rescheduling inside a
  visit, leaving a visit, rescheduling an approved appointment, whole-visit cancel,
  released proposal holds, automatic closing and completion, time overrides, walk-in
  visits to several offices, and the unchanged single-appointment flow.
- Android: unit tests, Android lint (no new issues), and `assembleDebug` pass.
- Not yet verified: the flow on a physical phone, and the Office and Security dashboard
  changes in a browser.

## Known limits

- Bookings that clash are allowed on purpose (the owner's decision, December 2026): "they can visit as
  many as they can". The app warns before sending.
- Reports count each office visited as a visit, and each person at the gate once (`REPORTS.md`).
- Visits are created only from the app. The old web visitor portal was retired on
  2026-11-15; `index.html` now tells visitor accounts to use the ISATU Visits app.
