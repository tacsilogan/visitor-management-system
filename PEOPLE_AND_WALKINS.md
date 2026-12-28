# People to visit, booking step by step, and walk-ins

Three things the panel asked for after the technical defense (December 2026):

- A visitor can **choose a person** in the office, in place of writing the name in the comment.
- The app asks **one question at a time**, then shows a page to check everything.
- A **walk-in takes a time of the office**, so that time no longer looks free to other visitors.

Database: `phone_tracker/office_people_migration.sql`, then `phone_tracker/walk_in_times_migration.sql`,
both after `gate_types_migration.sql`. `tools/setup_database.php` runs them. Both can run again safely.

## People to visit

Each office has a list of people a visitor can ask for. They have **no account**: a name, a position,
the days and hours visitors can meet them, and whether visitors see them.

| Who | Where |
|---|---|
| Office Personnel, for their own office | **People to visit** (on phones in **Menu**), and **Who is in** on Today to set someone away |
| The Administrator, for every office | **Offices**, open the office, **People to visit** |

- **Add a person** needs a tick that the person agreed to have their name and position shown.
- **Set away** takes a last day, up to a year ahead. Visits already booked on those days stay, and are
  named before saving: give each one to someone else or offer another time.
- **Not shown** hides a person from visitors without removing them.
- **Remove**: visits still to come stay at the same time, for anyone in the office, and those visitors
  are told. Past visits keep the name.
- A new name or position also shows on visits still to come.
- At most 60 people per office. Every change is in Activity.

What visitors read under a name: "In today until 5 PM", "In today from 1 PM", "Away, back Thu, Jan 7",
"Not in today, next Wed, Jan 6", "Done for today, in tomorrow".

### A visit to a person

- Choosing a person is **never required**. For a document the question is skipped, because nobody
  needs a certain person for that.
- It uses one of the office's places, **and** the person takes one visitor at a time. A time offered to
  one of their visitors is held for them until that visitor answers.
- Every request and visit says who it is for: "For Maria Santos". With **Change** (or **Assign**) the
  office gives it to another person who is free then, or to anyone in the office. The visitor is told,
  and the page keeps "In place of Maria Santos". The Administrator can't do this: who meets whom is
  the office's choice.

## Booking step by step (app 0.17.0)

One question on each page, with the steps at the top and **Next** at the bottom:

1. **Office.** A search box (offices and people), and the offices from A to Z with a letter bar. Each
   row says whether it is open now.
2. **Reason.** Six reasons, then a few words about what is needed. More details are optional.
3. **Person.** Only when the office lists people, and not for a document.
4. **Time.** **Now, as a walk-in** or **Book a day and time**, with only free days and times.
5. **Check.** Everything on one page, each line with **Change**. Here the visitor can also add who is
   coming with them (`GROUP_VISITS.md`) or another office on the same trip (`MULTI_STOP_VISITS.md`).

Nothing is sent before the last page. Answers are kept when the visitor leaves in the middle, and
Home offers to finish them. The rules are in `BookingDraft.kt`, without a screen, so they are tested.

A visit can be booked up to 180 days ahead. Times that clash with another booking of the visitor are
never refused: the app only warns.

## Walk-ins

### The time a walk-in takes

A walk-in takes the office's **next free time**, when it starts within the hour. The visitor can't
pick it, and everyone else sees it as taken. The time that is running now counts only while at least
half of it is left.

| When | The time |
|---|---|
| Pass made | Kept for **15 minutes**, for the guard's scan. Nobody came: it opens to others again by itself |
| Scanned at the gate | Kept for the walk to the office: 15 minutes after the scan, or after the time starts when that is later. **30 minutes** when the office is at the other site (`GATE_TYPES.md`) |
| Late, but came | The scan gives the next free time today, when there is one |
| At the office (the phone's GPS, the visitor's tap, or **Receive**) | Sure, until the time ends |
| Cancelled, or the office pressed **Free this time** | Open to others at once |

The app says before the pass is made: "Be at the gate by 10:15 AM to keep 10:30 AM. A walk-in is not a
booking. The office may be busy or closed when you arrive."

### When a walk-in is not sure, and when it is not possible

| The office now | Walk-in |
|---|---|
| Has a time that starts within the hour | Yes, and that time is kept |
| Full, or free only later than that | Yes, with a warning and **no set time**. The app offers to book the next free time |
| On a break or paused, and open again today | Yes. The first time after it is kept when it starts within the hour. If not, the same warning |
| Not open yet, and opens within the hour | Yes, the same way |
| Closed longer than that, or not accepting visitors | No |
| The chosen person is away, not in, or done for today | No for that person. The app offers anyone in the office |

An office that never saved its hours counts as always open, with times from 8 AM to 5 PM.

### Walk-ins made only to block the times

This is the solution chosen from the mockup. It costs an honest visitor nothing:

- **One walk-in at a time** before the gate.
- After a kept time that wasn't used, or a cancelled walk-in, the next walk-ins **of that day** get
  their time only when the guard scans the pass. The office isn't told about them before that.
- **Three walk-ins never scanned within 7 days**: walk-in is off for 7 days. Booking still works.
- These count for the account **and** for the phone, so another account on the same phone doesn't help.
  A scan at the gate starts the count again.
- Bookings: at most **3 waiting for an answer** for each visitor. A trip to several offices counts as
  one, and requests made while inside the campus don't count.

The phone is kept as a hash, for 7 days (`record_retention_service.php`).

## Addresses

| Address | What it does |
|---|---|
| `office_people.php` | The list of an office (`GET`), and `save`, `away`, `back`, `remove`, `give_visit` (`POST`). Permission `office.people` |
| `api/v1/offices.php` | Every office with its people and whether it is open now |
| `api/v1/booking_options.php` | For an office, or a person there: the walk-in offer now, and 180 days with their free times |
| `api/v1/availability.php` | The times of one day, free and taken, also for a person |
| `api/v1/appointments.php`, `visits.php` | Take `person_id` with a new request |

Apps before 0.17.0 keep working. They don't show people, and their walk-ins take a time as well.

## Database

`office_people`: the list. A removed person's row stays for a year (`removed_at`).

New columns of `appointments`:

| Column | Meaning |
|---|---|
| `person_id`, `person_name` | Who the visit is for. The name stays with the visit |
| `person_before` | Who the visitor first asked for, when the office gave the visit to someone else |
| `time_start_at`, `time_end_at` | The office time a walk-in takes |
| `time_kept_until` | Until when it is kept. Empty while there is a time: it is sure |
| `time_lost_at` | When it opened to others again |
| `time_after_scan` | No time, and no word to the office, before the guard's scan |
| `walk_in_device` | Hash of the phone that made the walk-in |

A time is free for others the moment `time_kept_until` passes. No job has to run for it.

## Files

| File | Purpose |
|---|---|
| `phone_tracker/office_people_service.php` | People: days, hours, away, one visitor at a time, giving a visit |
| `phone_tracker/office_people.php`, `office_people.js` | The list on the office page and in Admin's Offices |
| `phone_tracker/walk_in_service.php` | The offer, keeping, losing and sure times, and the limits |
| `phone_tracker/office_availability_service.php` | The times of a day: hours, breaks, places, people and walk-ins together |
| `phone_tracker/api/v1/_booking.php`, `booking_options.php` | What the app's steps ask for |
| `visitor_app/.../ui/BookingDraft.kt`, `BookingFlow.kt` | The answers and rules of the steps, and loading and sending |
| `visitor_app/.../ui/BookingScreen.kt`, `StepParts.kt` | The pages |

## Testing

- Server, on a fresh test database: `office_people_test.php`, `office_times_test.php`,
  `walk_in_test.php` and `app_booking_test.php` in `phone_tracker/tools`. The image check
  (`.github/workflows/server-image.yml`) runs them.
- App: `BookingDraftTest` and `ServerAnswersTest` (`:app:testDebugUnitTest`), pictures with
  `:app:updateDebugScreenshotTest` (`BookingScreenshots.kt`).
