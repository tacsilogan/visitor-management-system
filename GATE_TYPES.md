# Ways in and ways out (gate types and sites)

ISATU's campus has two sites across Burgos St. The Old Site has a separate entrance and exit,
and the New Site has one gate used both ways. Guards scan passes at the Old Site exit. This
change lets the system know which gate is for what:

- the visitor app guides visitors out by a way out, and in by a way in;
- a second scan at a gate no longer ends a visit that still has a stop at the other site.

Database change: `phone_tracker/gate_types_migration.sql`. Import it after
`step_photo_originals_migration.sql`. It is safe to run again, and a Railway deploy applies it
by itself. The visitor app needs version 0.16.0 for the routing. Older apps keep working, but
they guide as before.

## Campus map (Admin)

**Gates:** each gate has:

- **In and out** (the default), **Way in only** or **Way out only**;
- a **Site**, such as "Old Site". The site names typed for the gates become the list of sites.
  Renaming a site renames it for its offices too.

A way out that no route reaches is flagged: "No route starts or ends at this gate, so visitors
are pointed to it in a straight line."

**Offices:** each office page has a **Site** list built from the gates' sites. An office whose
site isn't set adds no rule.

**Crossings:** these appear on the Gates screen once there are two sites. A crossing is a walking
route from a gate of one site to a gate of the other, for no office. Record it by walking or draw
it on the map, like an office route. Both ends must be saved gates, 40 m from them at most, and
two different gates. Crossings are drawn grey and join the walkway network like any route.

**Try a trip** follows the same rules as the app:

- the card names the gates the way passes ("past Old Site Exit, then New Site Gate");
- it says when a gate was skipped: "Not through the Old Site Entrance (way in only): that way would
  be about 71 m shorter.";
- it warns when there is no way around a gate.

## The rules

A visitor **leaving a site**, for the other site or for good, never goes through that site's
**ways in only**. A visitor **coming in to another site**, or between the sites, never goes
through that site's **ways out only**.

Where the visitor is comes from the latest of these:

- a gate pass (check-in, Let through, Let in);
- an office they reached (the app's arrival);
- a meeting an office marked done.

A Let through means the visitor is between the sites until the next gate. When nothing is known,
there is no rule. `gate_pass_where()` works this out. `api/v1/campus_map.php` sends the result as
`current_site` and `between_sites`.

The planner keeps the walk from going through a gate to avoid. It closes the office routes that
start at that gate, within 12 m of it. An office's route starts at the nearest gate within 40 m of
its first point. Crossings stay open: they run outside, between the gates. So when a site's way in
and way out only stand a few meters apart on one sidewalk (the live Old Site: about 7 m), a visitor
coming in may walk past the way out to the way in, and one leaving goes out by the way out. Until
2026-12-14 the planner closed every walkway within 12 m of the gate instead; there, that also closed
the gate beside it, so no way was left and Try a trip warned "The only way goes through…".

The closed stretch shrinks to leave the visitor or the target outside it, so a visitor standing at
the gate can still walk away. When there is no way around, the planner uses the shortest way
anyway. Try a trip names only the gates the walk goes through, not one it only passes in front of,
and "Your way" in the app names the way in or out of a site, when the walk passes one.

Record each office's route from a gate of its own site. A route from the New Site Gate that walks
into the Old Site through its way out isn't closed: record that office's route from the Old Site's
way in, and a crossing between the gates.

The rules are the same in three places. Change them together:

| Where | Rules | Walkway planner |
|---|---|---|
| Server | `campus_map_service.php` | |
| Admin (Try a trip) | `gatesToAvoid` in `campus_trip.js` | `campus_trip.js` |
| App | `GateRules.kt` | `WalkwayPlanner.kt` |

`GateRulesTest` checks that the app plans the same lengths as Try a trip, on a test campus with
the gates far apart and on one like the live Old Site, with them side by side.

## Scan pass (Security)

The guard picks **You're at** (their gate) once. The phone remembers it. Every scan and check-out
records the gate.

| Scan | When | Card |
|---|---|---|
| First scan | — | Check in, as before. If the first office is at the other site: "Their office is at the New Site. … point them to the New Site Gate." |
| Later scan, **Let through** | Leaving this site, with the next stop at the other site | Done, next stop, its way in, time in. The visit goes on |
| Later scan, **Let in** | Coming in to this site for the next stop | The visitor's stops and where the next one is. No second check-in or ID check |
| Later scan, **Out for now** | Leaving, with an office later today | "Juan still has a 2:00 PM visit. Coming back for it?" **Out for now, keep the visit** or **Going home, check out** (`ONE_VISIT.md`) |
| Scan of someone out for now, **Let in** | Coming back for that office | "Welcome back": a look at the ID, nothing to fill in |
| Later scan, check-out | Every stop done, or leaving with a stop still on this site | As before (warning: unvisited stops are cancelled) |
| The same gate again within 2 minutes | After a Let through or Let in | "Let through here 1 min ago. Their visit goes on." |

The direction depends on the gate:

- A one-way gate decides it.
- At a both-ways gate, where the visitor is decides it.

At the wrong kind of gate the card still lets them through, with a note: "This gate is for coming
in. Send them out by the Old Site Exit next time."

**Check-out** is still there under the Let through card, for a visitor who is leaving for good. It
asks before ending the visit.

`scan_gate_pass.php` (POST `{token, gate, kind}`) records the pass. It decides again and refuses
if the visit changed since the scan. It writes `gate.let_through` or `gate.let_in` to Activity.

**Without a scan:** the guard does the same from the Visitors page, also for visitors who have no app:
one button per person, **Let through** or **Let in** (`inside_visits.php`, `ONE_VISIT.md`). Both ways use
the same rules (`visit_pass_gate()`).

**The office they leave** is done by itself when the guard lets them through to the other site, so
nobody has to press Meeting done. The next office keeps their time for 30 minutes instead of 15, for
the walk past two gates.

**Live map:** the visitor's card says "Checked in 10:33 AM at the Old Site Entrance". Its
**Gates** line lists "Let through 11:33 AM at the Old Site Exit · Let in 11:33 AM at the New Site
Gate". A Let through or Let in never removes anyone from the map. Only check-out does.

## Visitor app (0.16.0)

- **The map's blue line** goes around the gates to avoid for this walk. It is planned again when
  a gate pass changes where the visitor is.
- **Guide me out** picks the nearest gate on foot that isn't a way in only. When a way in only is
  nearer, the panel says: "The Old Site Entrance is closer, but it's for coming in only."
- **Next stop** at the other site shows "At the New Site" and **Your way**:
  1. Leave by the Old Site Exit (the gate for going out)
  2. Cross to the New Site (watch for traffic)
  3. Come in at the New Site Gate (show your pass if the guard asks)
  4. The building

  The screen also says why a nearer gate isn't used: "The Old Site Entrance is for coming in
  only."
- **At a gate to avoid**, within 20 m: "This gate is for coming in only. To leave, use the Old
  Site Exit, 170 m along the path." It is spoken once per gate and walk. **Show the way to the
  exit** shows the whole route. A walk planned from beside such a gate may leave by it, and then
  the app doesn't warn. For example, a visitor checked in at the Old Site Entrance whose office is
  at the New Site goes back out the way they came, as the guard tells them.
- **Gate pins** on the map say "Old Site Entrance · way in only".

## Data

- `campus_places`: `gate_use` (`both`, `in`, `out`) and `site` (gates only).
- `campus_office_sites`: `office_code` → `site`.
- `campus_routes`: `office_code` may be NULL (a crossing) and `end_label` names the crossing's
  end gate. The API sends crossings with `office_code: ""` and `kind: "crossing"`.
- `gate_passes`: one row per check-in, Let through, Let in, out for now, back and check-out at a gate. Each row
  records the gate's name, site and use at that moment, the guard, and the time, keyed to the
  tracking appointment (and the visit).

## Files

| File | Purpose |
|---|---|
| `phone_tracker/gate_types_migration.sql` | The tables and columns above |
| `phone_tracker/campus_map_service.php` | Gate use and site, office sites, crossings in the saved map |
| `phone_tracker/admin_save_campus_map.php`, `admin_save_campus_route.php` | Saving them |
| `phone_tracker/gate_pass_service.php` | Where the visitor is; what a later scan offers |
| `phone_tracker/scan_appointment.php`, `scan_checkout.php`, `scan_gate_pass.php` | The scans |
| `phone_tracker/inside_visits.php`, `gate_visitors.js` | The same from the Visitors page, without a scan |
| `phone_tracker/monitoring_service.php`, `dashboard.js` | Gate passes on the live map card |
| `phone_tracker/campus_setup.js`, `campus_routes_editor.js`, `campus_trip.js` | Campus map |
| `phone_tracker/security_scan.html`, `security_scan.js` | Scan pass |
| `phone_tracker/api/v1/campus_map.php` | Gate use and site, stop sites, crossings, `current_site` |
| `visitor_app/.../navigation/GateRules.kt` | The rules, gates along a path, Your way |
| `visitor_app/.../navigation/WalkwayPlanner.kt` | `avoid` |
| `visitor_app/.../ui/TrackingMapScreen.kt`, `NextStopScreens.kt` | Where they show |

## Testing

- **Server:** `php phone_tracker/tools/gate_types_test.php` (39 checks). It covers the rules, where
  the visitor is, and on the database Maria (Old Site to New Site and out) and Ana (wrong site).
  It cleans up after itself.
- **App:** `GateRulesTest` and `ApiModelTest` (`:app:testDebugUnitTest`). For pictures, run
  `:app:updateDebugScreenshotTest`; `NextStopScreenshots.kt` has "Next stop, at the other site" and
  "Wrong gate".
