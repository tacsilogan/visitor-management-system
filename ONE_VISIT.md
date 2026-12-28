# One visit, many offices

A visitor passes the gate **once**. While they are inside, more offices can join the same visit: no
new pass, no new form, no other scan. The panel asked for it after the technical defense (December
2026): someone who finishes at one office and needs another one shouldn't walk back to the gate,
least of all an older visitor.

Database: `phone_tracker/one_visit_migration.sql`, after `walk_in_times_migration.sql` and
`gate_types_migration.sql`. `tools/setup_database.php` runs it. It can run again safely.

## Four ways to add an office

The visitor needs no phone for the last three.

| Who | How |
|---|---|
| The visitor, in the app (0.17.0) | **Add an office** on Home, on the pass or on the map: the office, the reason, when |
| The office they are at | **Send to another office** on the visitor's row or details |
| The next office | **Inside campus now** on the office page: find the name, press **Receive** |
| The guard | **Visitors**, open the visitor, **Add an office** |

Nothing is typed again: the office gets the visitor's name and the reason they came for (the
visitor writes a new one in the app). At most 12 offices in one visit, and each office once at a
time.

### When

| Choice | What happens |
|---|---|
| **Go now**, or the next free time today | The office keeps that time for the walk, as for any walk-in (`PEOPLE_AND_WALKINS.md`) |
| **After the CCI IT Office** | Shown when another office comes first. The time is kept once that office is done |
| **Go now and wait** | No set time. They may wait, or be asked to come back |
| **Later today** | A request for a time today. The office answers first |

Only the **next** office keeps a time. The offices after it get theirs when the one before is done,
so nobody blocks three offices at once.

The visitor can take out an office they haven't reached (**Remove**). Its time opens to others and
the office is told.

## At an office

| | |
|---|---|
| **Receive** | The visitor is here now. The office before it is done by itself, so nobody has to remember **Meeting done**. The phone's arrival (GPS, or **I'm here**) does the same |
| **Send to another office** | One visitor on to the next office |
| **Meeting done** | Still there, for a visitor who goes home |
| **Undo** | For 5 minutes after Receive, Meeting done or Send, by the same person, while nothing else changed |
| **Free this time** | Opens a kept time to others. The visitor can still come, and is told |

**Inside campus now** shows every visitor inside: the name, the visit number, when they came in, and
how many people are with them. It never shows where they are or their contact number. An office can
receive someone who isn't on its list: the office is then added to their visit.

A booked office also ends by itself 30 minutes after its booked end, and an office the visitor left
for the other site ends when the guard lets them through (`GATE_TYPES.md`).

## At the gate

- **One scan covers the day.** The visitor's other bookings for today join the visit at the first
  scan: "Also today: 2:00 PM, CCI CS Office. No other scan needed." (A booking with its own list of
  people stays apart, because the guard checks those people.)
- **Visitors** on the Security page does it without a scan. The guard picks their gate once, and
  the list is in groups: Going to the other site, On the way to this gate, Out for now, No office
  left, Inside. Each person has one button: **Let through**, **Let in** or **End visit**.

### Out for now

A visitor with an office later today can go out for lunch and come back. The visit is kept.

1. On the way out the guard sees "Juan still has a 2:00 PM visit. Coming back for it?" and presses
   **Out for now, keep the visit** or **Going home, check out**.
2. Meanwhile nothing is shared or stored about where the visitor is, and the kept walk-in times open
   to others.
3. On the way back it is the same pass: **Welcome back**, a look at the ID, **Let in**. Nothing to
   fill in, and it isn't a new visit.
4. Not back before the end of that later time: the office is closed for them and the visit ends by
   itself.

A visitor with the app who walks out without a scan is noticed by their phone (three accurate
readings outside the boundary, for at least five minutes, `LIVE_MONITORING.md`). With an office
later today they are out for now. Without one the visit ends, as before. The map then says "Your
2:00 PM visit is kept. Show your pass at the gate when you come back."

## In the app

- **Home** and **Your visit today** list every office with where it stands: "Done 9:40 AM", "Since
  10:05 AM", "Time kept until 10:35 AM", "After the CCI IT Office", "2:00 PM".
- The number and the QR code stay the same however many offices join, and so does location sharing:
  one session for the whole visit.
- A walk-in or a booking for today made while inside becomes one more office of the visit, also in
  older apps. A new trip to several offices is refused with "You're on campus now. Add one office at
  a time, and it joins this visit."

## How it is stored

A checked-in visit to one office becomes a row in `visits` the first time an office is added
(`visit_grow()`). It takes over the number, the check-in, the people and the gate passes. The first
office stays the one location is stored under (`tracking_appointment_id`). From then on it is an
ordinary visit with stops (`MULTI_STOP_VISITS.md`).

Where a stop stands is worked out, never stored (`visit_flow()`):

| State | Meaning |
|---|---|
| `way` | On the way there, or its turn comes |
| `here` | At this office now |
| `done` | Finished |
| `booked` | Approved, and starts more than 30 minutes from now |
| `ask` | Waiting for the office's or the visitor's answer |
| `gone` | Cancelled, declined or not answered |

New columns and tables:

| | Meaning |
|---|---|
| `appointments.added_by`, `added_by_office` | Who added the office while the visitor was inside: visitor, office or guard |
| `appointments.done_how` | Done by itself: `next:CS` (that office received them) or `gate` (they left the site). Empty when the office pressed Meeting done |
| `visits.paused_at` | Out for now, since when |
| `gate_passes.action` | Also `out_for_now` and `back` |
| `visit_undo` | What a visit looked like before a tap that can be taken back. Deleted after a day |

Every change locks the offices' times first (`office_times_lock()`), so two people can't take the
same time.

## Addresses

| Address | Who | What it does |
|---|---|---|
| `inside_visits.php` | Office Personnel (`office.appointments`), Security (`visits.scan`) | Who is inside. `send`, `undo`; for an office `receive`, `free`; for Security `let_through`, `let_in`, `out_for_now`, `end` |
| `api/v1/running_visit.php` | The visitor | The visit on campus now, the offices they can add, and `add` and `remove` |

## Files

| File | Purpose |
|---|---|
| `phone_tracker/one_visit_service.php` | All the rules above |
| `phone_tracker/inside_visits.php` | The address for offices and guards |
| `phone_tracker/send_on.js` | The **Send to another office** and **Add an office** window, for both pages |
| `phone_tracker/gate_visitors.js` | The guard's Visitors page: gate, window, buttons |
| `phone_tracker/offices.js`, `dashboard.js`, `security_scan.js` | Today and Inside campus now; Visitors; the scan cards |
| `phone_tracker/api/v1/running_visit.php`, `_booking.php` | For the app |
| `visitor_app/.../ui/RunningVisit.kt`, `AddOfficeFlow.kt` | The visit on Home, Your visit today, Add an office |

## Testing

- Server, on a fresh test database: `one_visit_test.php` and `app_booking_test.php` in
  `phone_tracker/tools`. The image check (`.github/workflows/server-image.yml`) runs them, and adds an
  office to a running visit over the web.
- App: `ServerAnswersTest`, `NextStopTest`, `GuidanceEngineTest` (`:app:testDebugUnitTest`), pictures
  in `BookingScreenshots.kt`.
