# Going on to the next office

A visit can have several offices: two or three booked together (`MULTI_STOP_VISITS.md`), and more
added while the visitor is inside (`ONE_VISIT.md`). When one meeting ends, the visitor app (0.15.0)
says so and shows the way to the next office, along the same walkways the map uses. On the website,
**Campus map** shows the administrator whether that way exists: offices are joined only where their
routes meet (`CAMPUS_ROUTES.md`). No database change.

Since app 0.16.0, a next office at the other site shows "At the New Site" and **Your way**: out by
that site's way out, across, in by the other site's way in (`GATE_TYPES.md`).

## How a meeting ends

| How | What the server records | What the app does |
|---|---|---|
| The office presses **Meeting done** | `completed`, by that account | **Next stop** screen: "Meeting done · The office marked it done at 10:42 AM" |
| The next office presses **Receive**, or the phone confirms the visitor is there | The office before is `completed` by itself (`done_how = next:CS`) | Nothing to ask: the visitor is at the next office already |
| The guard lets the visitor through to the other site | The office they left is `completed` by itself (`done_how = gate`) | Goes on guiding to the next office |
| Its booked time ran out 30 minutes ago, and nobody pressed anything | `completed` at the booked end, by nobody (`appointment_maintenance.php`, about once a minute) | If the visitor reached that office, the app stays there and asks **Is your meeting over?** first |
| The visitor says it is over, before the office marks it | Nothing changes: the stop stays checked in until the office marks it. The office is reminded | **Next stop** screen: "Meeting over · They'll be reminded to mark it done" |

`api/v1/campus_map.php` gives every stop `completed_at` and `completed_by`: `"staff"` when someone
pressed it, `"moved"` when the visitor was already on to the next office or site, `"schedule"` when the
booked time ran out, `null` while the meeting goes on.

## Is your meeting over?

A card at the bottom of the map, with the next office under it:

- **By itself, when the booked time is over.** The server has ended the stop, but the visitor may
  still be in the meeting, so the app doesn't jump to the next office: "Your booked time at CCI IT
  Office ended at 10:30 AM." (A walk-in has no booked time: "The time set for your visit to … has
  ended.") A stop the visitor never reached is not asked about: the app just guides on.
- **When the visitor taps it.** Arrived at an office with another one next, the panel shows
  **Meeting over? Go to your next stop**. The card says "It's booked until 10:30 AM. CCI IT Office
  hasn't marked it done yet." and that the office will be reminded.

**Yes, show the way to my next stop** opens the Next stop screen. When the meeting still goes on at
the server, it also sends `api/v1/meeting_over.php`. **Not yet, I'm still in the meeting** asks
again in 10 minutes. The phone remembers the answers (`NavigationPreferences`), so reopening the app
doesn't ask again.

`meeting_over.php` (POST `{appointment_id}`, the visitor's own stop, which must be checked in):

- Notifies the office's active staff accounts: "Juan says the meeting is over. Please press Meeting
  done for them. They are going on to Registrar's Office." A second request within 10 minutes
  answers `already_told: true` and sends nothing.
- Writes **Said a meeting was over** to Activity.
- Never changes the stop. It ends when the office presses **Meeting done**, or by itself when the next
  office receives the visitor. A walk-in at the next office keeps its time from now on.

On the office's **Today**, that visitor's row shows **Says the meeting is over · 3 min ago** in
amber, above **Meeting done**.

## The Next stop screen

It comes once for each finished stop, until the visitor starts walking on, and it is read aloud:

- **Another building:** distance and minutes along the walkways (as the map counts them), a small
  drawing of the way, and "First, go back out the main door of CCI Building." when they are still
  inside. **Start directions** opens the map.
- **Same building** (both offices have the same building name in **Campus map › Inside**): "In this
  building. No need to go outside." with the office's description. **Show the steps** opens the
  steps inside; **I'm here** says they arrived. The question "Are you at the building?" is skipped.
- When the walkways don't reach the next office, the figures say "in a straight line", and the map
  shows the dotted pointer, as for any office without a joined route.

## Try a trip (website)

**Campus map › Overview › Try a trip**: pick **From** and **To** (offices and gates) and **Show the
way**. Nothing is saved.

- **Joined:** the way on the map, its length and minutes, and the routes it uses. **Try the way
  back (B to A)** swaps the two.
- **Not joined:** both groups of walkways in two colours, the gap between them in red ("23 m gap"),
  and **How to fix it**: record the office's route again, starting at a gate or on a walkway that's
  already joined. **Record by walking** or **Draw on the map** opens that office's page and starts
  it; then come back and press **Show the way** again.

The overview warns "1 office isn't joined to the other walkways", naming each office, and its row
shows **Not joined**. "Joined" means reachable from the walkways most offices share, so a second
gate with its own routes still counts as a problem until they meet.

The website plans with the app's planner rewritten in JavaScript (`phone_tracker/campus_trip.js`,
the same rules and numbers as `WalkwayPlanner.kt`). `NextStopTest` checks both give the same lengths
for the same routes: if one side changes, change the other.

## Files

| File | Purpose |
|---|---|
| `phone_tracker/api/v1/meeting_over.php` | The visitor says a meeting is over; the office is reminded |
| `phone_tracker/api/v1/campus_map.php` | `completed_at` and `completed_by` for each stop |
| `phone_tracker/campus_trip.js` | Try a trip, the "not joined" warning and chip |
| `phone_tracker/offices.js` | The Today note |
| `phone_tracker/activity_service.php` | The Activity entry |
| `visitor_app/.../navigation/NextStop.kt` | Which stop is current, which just ended, when to ask |
| `visitor_app/.../ui/NextStopScreens.kt` | The Next stop screen, its drawing, and the question card |
| `visitor_app/.../ui/TrackingMapScreen.kt` | Where they appear in the visit |

## Testing

- App: `NextStopTest`, `MeetingOverWordingTest` and `ApiModelTest` (`:app:testDebugUnitTest`);
  pictures with `:app:updateDebugScreenshotTest` (`NextStopScreenshots.kt`).
- Server: the image check in `.github/workflows/server-image.yml` asks campus_map.php for
  `completed_by`, sends `meeting_over.php` twice (the office is told once), and checks the stop is
  still checked in.
