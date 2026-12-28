# Visitor campus map, walking directions, and arrivals

What the visitor sees in the Android app after Security checks them in, how directions and
voice prompts work, how an arrival is confirmed, and what Security and the office see.
Security's side of the visit is in `LIVE_MONITORING.md`. What happens past the building door is
in `INDOOR_DIRECTIONS.md`. Database change:
`phone_tracker/visitor_arrival_migration.sql` (import after `live_monitoring_migration.sql`;
safe to run again).

## The screen

The **Campus visit** screen opens by itself when the pass is scanned at the gate.

- **Map:** OpenStreetMap through MapLibre, with the campus outline (the outside is dimmed),
  the office pin with its name, gate pins, other stops of a multi-office visit (numbered),
  and the visitor's blue arrow. While following, the map turns with the visitor (heading-up)
  and keeps them in the lower part of the screen. Dragging the map stops following;
  **My position** resumes it, **Whole route** shows the whole walking path (or the visitor
  and the office) north-up, and the compass button turns the map north again. There is no
  circle around the arrow: GPS accuracy is shown as text ("GPS ±4 m") so it is never
  mistaken for the arrival area.
- **Blue route line:** the way to walk, along the walking routes administrators recorded in
  Campus map, on each office's page (`CAMPUS_ROUTES.md`), with arrows toward the office. It goes around
  buildings, not through them. It is planned once and kept for the walk (see **On the route
  line** below), so a GPS jump beside a building never moves it. The short straight legs from
  the visitor onto the route and from the route to the office are dotted.
  See **Walking routes** below.
- **Dotted line:** where no recorded route leads (none passes within 40 m of the visitor or
  30 m of the office), a dotted line points straight from the visitor to the office. It is a
  pointer, not a walking route, and the app says so. The visitor's walked trail is never
  shown here; it stays with Security.
- **Banner:** along a route, the next instruction ("Turn left in 20 m", "Go back to the
  path, 25 m away", "Almost there"), the walking distance left, and an arrow that points
  along the route, so it turns before each corner. Without a route: an arrow that points at
  the office from where the phone faces, the distance (to the meter under 20 m), and which
  side ("slightly to your right"). Both show how accurate GPS is right now and the office's
  location from the Department Directory.
- **Panel (pull up):** walking time and distance, **Show pass**, voice on/off, **Guide me out**,
  check-in time, time on campus, the booked slot, office stops, settings, and location
  sharing.

## A steady position

Phone GPS wanders a few meters every second, and now and then a reading lands tens of meters
away (a Wi-Fi position, or a signal bounced off a building). The app does not draw readings
as they come (`navigation/PositionFilter.kt`):

- The arrow first appears once a reading is accurate to 25 m (after 6 seconds, to 50 m),
  never on a coarse guess or on a position more than 10 seconds old.
- A reading farther away than the visitor could have walked is left out, so one bad reading,
  or a burst of them beside a building, never moves the arrow. Readings that stay at a new
  place are believed after 6 seconds when the phone's own speed says the visitor could have
  walked there, otherwise after 20 seconds.
- Readings worse than ±50 m never move the arrow; the banner shows the weak signal as before.
- Other readings are averaged by their accuracy, and one farther off than walking and
  ordinary error explain counts only a little, so the arrow edges over instead of jumping.
  While the phone reports walking speed the arrow stays within about 4 m of the visitor.
- Standing still, the arrow settles on the average of the readings and then does not move;
  it lets go as soon as the visitor walks on.
- Along a recorded route, the arrow is drawn on the blue line while the visitor is on it, and
  distances and turns are measured along the line: see **On the route line** below.
- Arrival at a gate is still judged from the readings themselves, never from the steadied position
  or the line (see the table below), and "GPS ±4 m" is always the phone's own figure.

The background uploads to Security are steadied the same way (`LIVE_MONITORING.md`).

## On the route line

From app 0.14.0 (`navigation/RouteSnapper.kt`, `navigation/LockedRoute.kt`). Beside a building,
GPS is often 10 to 30 m off for many seconds, and a reading pushed toward the inside of a corner
lies nearer the next leg than the one being walked. Putting the arrow on the line's nearest point
would make it leave the line there, or jump around the corner. So:

- **One line for the walk.** The way is planned once, when directions start, and kept. It is
  planned again only for another place (the next stop, **Guide me out**), when the routes change
  on the server, or when the visitor has been off the line for 15 seconds, farther than the
  weak-GPS distance, with GPS good to 20 m.
- **On the line** once the steady position is within the **snap distance** of it twice in a row,
  and the visitor is not walking away from it.
- **How far along.** The arrow sits where the visitor is along the line. While the phone's own
  course is within 40° of the line's direction, its walking speed moves the arrow along, and
  each reading corrects it by 3 m at most, less the rougher it is. A reading is only looked for
  from 10 m behind to 6 m ahead of where the arrow should be by then, so a jump never moves the
  arrow around a corner or back. Without a usable speed, GPS alone moves it: forward no faster
  than walking, back by 1 m only. Standing still, it stays put; walking back, it moves back.
- **Off the line** after 3 readings in a row outside the band. The band is the snap distance, or
  the phone's own GPS error when that is bigger, up to the **weak-GPS distance**; while the
  visitor walks along the line it is the weak-GPS distance. Walking away across the line (60° or
  more from its direction), past half the band and farther each reading, counts too, so a real
  wrong turn shows sooner. Off the line, the arrow is where GPS puts the visitor, with the dotted
  line back to the route, and the voice works as below.
- **The map** turns with the line instead of the compass (which goes wrong beside concrete and
  steel) once the visitor walks along it for 2 readings. Standing still or off the line, the
  compass again; walking but not along it (at a corner), after 4 readings. Between readings the
  arrow glides along the line around its corners.
- **The two distances** are the Admin's, in Campus map › Settings › **Visitor arrow on
  routes** (`CAMPUS_ROUTES.md`): the snap distance, 5 to 30 m (15 m by default), and the weak-GPS
  distance, from the snap distance up to 40 m (25 m by default). The server sends them with the
  campus map as `route_line`; a change reaches visitors within a minute, with no app update.
  Visitors never see the band, only the line.
- Security's live map and the background uploads keep the steadied GPS position, never the
  arrow on the line. Arrivals are judged as before.

How it behaves was checked on simulated walks before it was built: the route-snapping mockup's
playback, whose three walks the unit tests replay (`RouteSnapperTest`, `SimWalks`). Walking past
buildings, the arrow left the line for 1 second in 7 of 8 walks (10 seconds in one, where GPS
stayed more than 25 m off), against 24 to 59 seconds with the rules of app 0.13.0, and "Turn left
now" came 6 to 8 m before the corner every time.

## Walking routes

The app joins every recorded route into one walkway network (`navigation/WalkwayPlanner.kt`)
and finds the shortest walk along it, to any office or gate:

- Routes are joined only where they really meet: where they cross, where two run together
  along the same walkway (side by side within 6 m for at least 10 m, either way), where one
  starts beside another (routes from the same gate), or where one ends right on another.
  Two routes on either side of a building are never joined, so the path never cuts through
  a wall between them.
- The visitor steps onto the nearest route straight across, and the path arrives along the
  office's own routes when it has any, so it never approaches from a walkway on the other
  side of a wall.
- One recorded route serves more than its own office: a visitor going from one office to the
  next, or out with **Guide me out**, is guided back along the routes that meet. **Guide me
  out** picks the gate nearest on foot.
- When two ways are about as long, the app keeps the one the visitor is already on, so the
  line does not flicker between them.
- An office with a route but no pin is placed where its route ends (the server does this in
  `campus_map.php`), so a recorded route alone is enough for directions. A route's named
  start ("Main Gate") without a gate pin is offered as a gate for **Guide me out**.
- The route only shows the way. It leads to the office's pin, at its building's door.

## Arrival: only the visitor can say

Phone GPS is accurate to about ±3–10 m outdoors and ±10–50 m indoors, and it can't tell floors
apart. An office may be upstairs, so **GPS never records an arrival at an office**: it leads to the
pin at the building's door and asks. Only the visitor's tap counts (`INDOOR_DIRECTIONS.md`).

| Going to | State | When | What the visitor sees and hears |
|---|---|---|---|
| An office | **At the building** | Within 25 m of the pin along the route (or straight, with no route), from a reading accurate to 20 m | "CCI Building is just ahead. Tech Support is on the 2nd floor, Room 201. …" and the question, once |
| An office | **Arrived** | The visitor taps **Yes, I'm here** (also reachable through **I'm here** on the banner: within 30 m, with weak GPS, or when the office has no pin) | "You have arrived at Tech Support." |
| A gate | **Arrived (GPS)** | Within the arrival distance (3 m by default) of the gate pin, from a reading accurate to 8 m or better, for 3 readings in a row (about 3 seconds) | "You have arrived at Main Gate. Show your pass to the guard to check out." |
| A gate | **Very close** | The pin is inside the reading's own uncertainty (accuracy 20 m or better), so GPS can't confirm the last few meters | "You're very close to Main Gate." The banner says "within about 6 m" and offers **I'm here** |
| A gate | **Arrived (visitor)** | The visitor taps **I'm here** (shown when very close, within 30 m, or with weak GPS) | "Arrival confirmed. Show your pass to the guard to check out." |

- The arrival distance is the server setting `arrival_distance_meters` in
  `mobile_api_settings` (1–30 m, default 3). Changing it needs no app update. The accuracy
  limit is `ARRIVAL_MAX_ACCURACY_METERS` in `arrival_service.php`.
- A weak reading never moves things on: with GPS at ±30 m, the app shows the distance with its
  accuracy and stays quiet.
- After arriving, the app stays quiet for that office, so indoor drift never restarts
  directions during a meeting. Reopening the app shows the arrival already on record.
- Place office pins at the **entrance** of the building visitors walk to, not the middle of it.
- Older app versions (before 0.6.0) still report GPS arrivals at an office, which the server
  checks against `arrival_distance_meters` and accepts.

## Voice directions

Spoken with the phone's text-to-speech in English, as navigation audio (music is lowered,
not stopped). Distances are spoken only from readings accurate to 20 m or better.

| When | Prompt |
|---|---|
| Directions start | "Heading to IT Department. It's 120 meters away, slightly to your left." |
| 200 m, 100 m, 50 m, 10 m | "IT Department is 50 meters away, to your right." |
| 25 m, at an office | The building and the description, as in the table above |
| 25 m, at a gate | "Main Gate is just ahead." |
| Walking the wrong way (25 m farther than the closest point) | "You're moving away from IT Department. It's 150 meters away, behind you." |
| Very close / arrived | See the table above |
| Next stop (multi-office visit) | "Next stop: Dean's Office. It's 80 meters away, to your right." |
| All stops done, or **Guide me out** | "All your office stops are done. Head to Main Gate. It's 140 meters away, …" |
| At the gate | "You have arrived at Main Gate. Show your pass to the guard to check out." |
| Stepped outside the campus | "You are outside the campus. Your visit ends automatically if you stay outside for 5 minutes." |
| Stepped outside, with an office later today | "You are outside the campus. Your 2:00 PM visit is kept. Show your pass at the gate when you come back." (`ONE_VISIT.md`) |
| Back inside | "Welcome back to the campus." |
| Office has no pin | "IT Department isn't on the campus map yet. Please ask a guard for directions." |

Along a recorded route, these replace the distance prompts above:

| When | Prompt |
|---|---|
| Directions start | "Heading to IT Department. Follow the blue line, 140 meters to walk." |
| 30 m before a turn | "In 25 meters, turn left." |
| At the turn (within 7 m) | "Turn left now." (interrupts other speech) |
| 200 m, 100 m, 50 m left (when no turn is near) | "100 meters to IT Department." |
| 25 m left, at an office | The building and the description, as in the table above |
| 25 m left, at a gate, no turn before it | "Main Gate is just ahead." |
| Off the line (see **On the route line**) and more than 20 m from it, 3 readings in a row | "You're off the path. The path is 25 meters to your right." |
| Back within 10 m of it | "You're back on the path." |
| Walking back along it (25 m farther than the closest point) | "You're going the wrong way. Turn around and follow the blue line." |

Turns are bends of 60° or more ("make a sharp left" from 140°). Slighter bends of 30–60°
show on the banner ("Keep slightly right in 15 m") but are not spoken, since a route recorded
by walking wiggles a little. With a rough reading the off-path distance grows with the
accuracy (accuracy + 10 m), so GPS error never makes a visitor "off the path".

Each prompt is spoken once and never within 6 seconds of another (a turn that is due now
may follow 2.5 seconds after the last prompt). Leaving the campus uses
the server's exact rule (`campus_map.php` `exit_policy`): past the 25 m allowance, from
readings accurate to 50 m. **Which side** comes from the walking direction while moving
(over 0.8 m/s), otherwise from the compass, which reads the top edge of a phone held flat or
the back of a phone held upright and is corrected to true north. Distances are in meters
(to the meter under 20 m) or feet (to the foot under 60 ft). All rules are in
`navigation/Guidance.kt` and unit tested (`GuidanceEngineTest`, `RouteGuidanceTest`).

## What Security and the office see

The app reports the visitor's tap to `api/v1/arrival.php` (retried for about 10 minutes
without a connection). The server keeps only the first arrival per stop, and in one transaction:

1. stores `arrived_at`, `arrival_method` (`gps` or `visitor`), and the distance and accuracy
   on the stop's appointment;
2. notifies the office's staff: "Juan Dela Cruz has arrived at IT Department (confirmed by
   the visitor)."; and
3. writes "Arrived at an office" to the admin activity log (Gate & visits).

- **Security dashboard:** a green **Arrived** badge in the visitor list, "Arrived: IT Department
  at 2:03 PM, confirmed by GPS (±4 m)" on the visitor card, and an arrival pin on the map. A
  walked path that only passed within 30 m of an office shows "Passed near … Arrival not
  confirmed" instead; it is never called an arrival.
- **Office dashboard:** the visitor's status reads **Arrived** instead of Checked in, and the
  appointment shows "Arrived at this office" with the time and how it was confirmed.

## Settings (on the phone)

Voice directions (on), distances (meters or feet), and **Keep screen on** while the map is
open (on).

## What an administrator sets up

In **Campus Map**: the boundary, a pin for each department **at its entrance**, and gates
(used to guide visitors out; without gates the app guides them back to where they were
checked in). **Where I stand** places a pin from where the administrator stands, which
is more accurate than clicking the map. On each department's page, record a walking route from
each gate to it (`CAMPUS_ROUTES.md`); the app picks them up the next time it loads the
campus map, with no app update. Visitors' arrows are put on these lines, so check each one runs
where people really walk (with **Satellite**, once Esri's key is set), and set how far from the
line the arrow stays on it under **Settings › Visitor arrow on routes**. In **User Management → Department Directory**, each
department's **location** is shown, until the office's **Inside the building** step in **Campus map** sets its building, floor and
room (`INDOOR_DIRECTIONS.md`). Office accounts receive arrival notifications, so each office
needs an active Office Personnel account.

## Location sharing and privacy

- The second-by-second position that drives the map stays on the phone. Security receives
  only the background uploads described in `LIVE_MONITORING.md`, plus the arrival report.
- **Stop sharing my location** asks for confirmation, then withdraws consent and stops
  uploads; the visit and directions continue. **Share my location again** restarts sharing.
- When the visit ends, the pass screen shows a summary: check-in time, how it ended, and time
  on campus.

## Map source

`ISATU_MAP_STYLE_URL` in `visitor_app/local.properties` chooses the MapLibre style. The
default, `https://tiles.openfreemap.org/styles/liberty`, is free and needs no key. Without
a connection the map turns plain and everything else keeps working; **Retry** reloads it.
The last campus map is kept on the phone for short losses of connection.

## Files

| File | Purpose |
|---|---|
| `visitor_app/.../ui/TrackingMapScreen.kt` | The screen: banner, panel, pass, sharing, I'm here |
| `visitor_app/.../ui/CampusMapView.kt` | MapLibre map, campus layers, pins, the route line, heading-up camera |
| `visitor_app/.../navigation/Guidance.kt` | Directions, voice prompts, turns, arrival and exit rules |
| `visitor_app/.../ui/InsideDirections.kt` | The question near the building, and the steps past the door |
| `visitor_app/.../navigation/WalkwayPlanner.kt` | The walkway network from recorded routes; shortest walk; turns |
| `visitor_app/.../navigation/GeoMath.kt` | Distances, directions, the server's boundary math |
| `visitor_app/.../navigation/HeadingSensor.kt` | Compass |
| `visitor_app/.../navigation/LiveLocation.kt` | Second-by-second position for the screen |
| `visitor_app/.../navigation/PositionFilter.kt` | Steadies GPS readings: leaves out jumps and weak readings, holds still when standing |
| `visitor_app/.../navigation/RouteSnapper.kt` | Keeps the arrow on the route line: how far along it, on it or off it |
| `visitor_app/.../navigation/LockedRoute.kt` | The way to walk, planned once and kept; when the map turns with the line |
| `visitor_app/.../navigation/VoiceGuide.kt` | Text-to-speech |
| `phone_tracker/api/v1/campus_map.php` | Boundary, gates, stops with locations and arrivals, walking routes, rules |
| `phone_tracker/api/v1/arrival.php`, `phone_tracker/arrival_service.php` | Recording an arrival |
| `phone_tracker/visitor_arrival_migration.sql` | Arrival columns and the arrival distance setting |

## Testing

1. In Campus Map, place the pin of the office you will book at a spot you can stand on
   outdoors (and a gate). Make sure the office has an active Office Personnel account.
2. In Campus map, open that office and record a route from the gate (on the hosted site,
   HTTPS, on a phone) or draw one on the map.
3. Book a walk-in for that office in the app and have Security scan the pass.
4. At the gate, the blue line follows the recorded route. Walk it: "In 25 meters, turn
   left", then "Turn left now" at each corner, and "just ahead" near the office. Beside the
   buildings the arrow should stay on the line and the map turn with it. Walk 25 m away from it,
   across it, to hear "You're off the path", and back to hear "You're back on the path".
5. Within 25 m of the pin the question opens, and only **Yes, I'm here** records the arrival
   (`INDOOR_DIRECTIONS.md`). An office without a route gets the dotted pointer and the distance
   prompts (100 and 50 m) on the way.
6. Check Security's Visitor Monitoring (Arrived badge and card) and the office's dashboard
   (status Arrived, notification).
7. Tap **Guide me out** and walk to the gate along the route; at the gate, **Show pass** and
   scan it.
8. On another visit, step more than 25 m outside the boundary: the warning, the countdown,
   and "Welcome back" when you return.

Unit tests: `.\gradlew.bat testDebugUnitTest` (GeoMathTest, GuidanceEngineTest,
RouteGuidanceTest, WalkwayPlannerTest, RouteSnapperTest, LockedRouteTest, ApiModelTest).
