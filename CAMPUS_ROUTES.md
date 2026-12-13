# Campus pins from GPS and walking routes

How an administrator places departments and gates by standing at them, and records the
walking routes visitors should take, in the admin dashboard's **Campus Map**. Database
change: `phone_tracker/campus_routes_migration.sql` (import after
`visitor_arrival_migration.sql`; safe to run again; a Railway deploy applies it by itself).

Gates can be ways in only or ways out only, each on a site, with crossings between the sites:
see `GATE_TYPES.md`.

## The editor

The map fills the window beside one panel (`campus_setup.js`, redesigned 2026-12-11).

- **The overview** lists the campus (**Boundary**, **Gates**) and every office, least ready
  first, each with what it has: **Pin**, **Route**, **Inside**. **All / Not ready / Ready**
  filter the list, and a search box appears with more than 5 offices. **Place the N missing
  pins** pins every office still without one, one map click each, in a row. **Settings ›
  Visitor arrow on routes** holds the two distances below.
- **An office's page** (click it in the list, or its pin on the map) has three steps: **Pin at
  the door**, **Walking route**, **Inside the building** (`INDOOR_DIRECTIONS.md`), then a link
  to the next office that isn't ready.
- **A click on the map does nothing until a button says what it is for.** A bar on the map
  then says what the next click does; **Esc** or **Cancel** stops.
- **Boundary, gates and pins are saved together.** A yellow bar at the bottom of the panel
  lists what changed, with **Discard** and **Save map**. Routes and inside directions are saved
  on their own, each with its own button.
- On a phone the map sits above the panel, with one button per row: pin offices and gates
  where you stand, and record routes by walking. Drawing works best on a laptop. The button
  under the zoom buttons fills the screen with the map and the panel.

## Pin at my location

Guessing a building on the map is often off by 10–30 m. Standing at the spot is better.

- **An office:** open it, stand at its entrance, and press **Where I stand** (or **Move to
  where I stand (GPS)** once it has a pin). The page collects GPS readings and averages the
  accurate ones (±8 m or better), leaving out any reading that sits apart from the others. It
  places the pin after 5 of those, or press **Use this location** to take the best so far.
  Then press **Save map**.
- **A gate:** in **Gates**, stand at the gate, press **Where I stand**, then type its name and
  press **Add gate**.
- The pin's chip shows how it was placed: "GPS ±4 m" or "Placed"; each gate says "Placed by GPS
  ±4 m" or "Placed on the map". Dragging a pin turns it back into "Placed".
- Removing a pin asks first, and says what visitors get instead: the end of the
  department's walking route, or no directions at all when it has no route.
- A pin must be inside the campus boundary. After redrawing the boundary, move any pin left
  outside it (drag it, or use **Move to where I stand (GPS)**); the save says which one.

**Set up in this order:** boundary, gates, office pins, then routes. Each step uses the one
before it: pins and gates must be inside the boundary, routes start at a gate, and the pin
is the visitor's destination, where "You have arrived" is said.

## Routes

A route is the line a visitor should walk from a start (a gate, or the guard house) to one
department: through doors and around buildings, never through a wall. A department can
have several routes, for example one from each gate.

**Record by walking (phone):**

1. Open the destination department, stand at the start, and press **Record by walking** in
   its **Walking route** step. On a phone the map and controls fill the screen.
2. Walk the way a visitor should. The line follows you. Each reading is steadied first,
   with the same filter the visitor app uses (`gps_filter.js`), so GPS wobble and sudden
   jumps stay out of the line; readings worse than ±20 m are skipped, and standing still
   adds no points. **Pause** while waiting at a door; **Undo last 10 m** after a wrong turn.
3. At the department's entrance, press **I've arrived**.
4. **Review:** the cleaned line appears over the recorded track (dashed), with the distance,
   walking time, and any warnings. Name the start (gates are suggested). For a walked route
   you can also move the department's pin to where you stopped. Press **Save route**.

**A department without a pin gets one from its route.** Saving a route, walked or drawn,
places the department's pin where the route ends, and the message says so. The exception is
a route that ends outside the campus boundary: the route is saved, and the message asks you
to place the pin at the door inside the boundary.

**Draw on the map (laptop, or to correct a route):** click along the walkway from the start
to the department. Drag a point to move it, click a point to remove it, and click the line
to add a point. **Reverse direction** swaps the start and the end. From the review,
**Adjust points** opens a walked route for corrections.

An office's page lists its routes, with **Edit points** and **Delete**, and **Show** when it has
more than one. On the map its routes are drawn strong, with arrows, and the others faint; a
click on a faint route opens its office. The overview's **Route** chip shows which departments
still need one.

**Satellite pictures.** Visitors' arrows are put on the route line (`VISITOR_NAVIGATION.md`,
"On the route line"), so the line should run where people really walk. A route recorded by
walking beside a building carries the same GPS error as a visitor's phone there. Once Esri's key
is set on the server (`ISATU_ESRI_API_KEY`, `DEPLOYMENT.md`), a **Map / Satellite** switch shows
at the top right of the Campus Map: drag each point onto the walkway you can see. While drawing
or editing a route, the panel says so. The pictures are sharp to zoom 18 here; closer, they are
enlarged. The map shows Esri's credit ("Powered by Esri" and the picture sources) as Esri
requires. Without the key there is no switch, and everything else works as before. The choice
of Map or Satellite is remembered in that browser.

**Keep the screen on while recording.** Phones stop sharing a web page's location when the
screen sleeps. The page asks the browser to keep the screen on, and it saves the unfinished
route every few seconds. After a reload, **Continue** brings the route back, paused.

**Keeping visitors on the line.** In the overview, **Settings › Visitor arrow on routes**: the
same two distances for every route (`admin_route_line.php`, administrators only):

- **Snap distance**, 5 to 30 m (15 m by default): a visitor's arrow is drawn on their route line
  while GPS puts them this close to it.
- **With weak GPS, up to**, from the snap distance to 40 m (25 m by default): used when the
  phone says its GPS is weak, and while the visitor walks along the line.

Each distance has a slider; the band around every route on the map follows it as it moves, and
**Save distances** and **Cancel** appear once a number changes. Under 10 m, or over 25 m, it says
what to expect; **Use the recommended 15 m and 25 m** puts them back. Saving writes "Changed how
far visitors stay on the line" to Activity, and visitors get the new distances within a minute,
with the campus map, with no app update. **Show the band on the map** is remembered in that
browser. Visitors never see the band, only the line.

**Review warnings:**

- the route ends more than 15 m from the department's pin;
- it starts more than 40 m from a gate;
- the GPS was weak, averaging worse than ±10 m;
- points lie more than 40 m outside the boundary. A route like this cannot be saved.

**Server limits:**

- 2–2000 points;
- every point inside the boundary or within 40 m of it;
- no gap over 500 m between points;
- 2 m to 5 km long;
- 20 routes per department.

## GPS needs HTTPS

Browsers share the location only with HTTPS pages or `localhost`.

- **Railway (HTTPS):** works on any phone.
- **On the laptop:** use **Draw on the map**. To simulate walking, open Chrome DevTools →
  ⋮ → More tools → **Sensors** → Location.
- **Phone over local Wi-Fi** (`http://192.168.x.x`): Chrome blocks GPS there. For testing
  only, open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` on the phone, add
  `http://<laptop-ip>`, and relaunch Chrome.

## Data

- **`campus_routes`:** one row per route.
  - `office_code`, `name`, `start_label`
  - `method` (`walked` or `drawn`)
  - `points_json`: `[[lat, lng], …]`, ordered from the start to the department
  - `distance_meters`, `duration_seconds`, `average_accuracy_meters`
  - who saved it, and when

  Deleting a department deletes its routes.
- **`campus_places`:** gains `placed_by` (`map` or `gps`) and `accuracy_meters`.
- **`mobile_api_settings`:** `route_snap_meters` and `route_weak_gps_meters`, once an
  administrator saves the two distances (until then 15 and 25 apply; no database update to
  import).
- **Activity log entries:** "Updated the campus map", "Added a walking route",
  "Edited a walking route", "Removed a walking route", "Changed how far visitors stay on the
  line".
- **Permissions:** administrators can add, edit, and delete routes. Security can read them
  through `campus_routes.php`.

## In the visitor app

From app version 0.4.0, `api/v1/campus_map.php` sends every route (`walking_routes`), and
the app guides visitors along them instead of pointing in a straight line
(`VISITOR_NAVIGATION.md`, **Walking routes**):

- All routes are joined into one walkway network, but only where they really meet: where
  they cross, run side by side along the same walkway, start at the same gate, or where one
  ends right on another. Routes on either side of a building are never joined.
- The visitor sees a blue line with arrows from where they stand to the office, and hears
  each turn ahead ("In 25 meters, turn left") and at the turn ("Turn left now"), plus "You're
  off the path" and "You're going the wrong way" when needed.
- One route helps more than its own office: going from one office to the next, or out with
  **Guide me out** (to the gate nearest on foot), follows the routes that meet. **Campus map ›
  Try a trip** shows that way, or the gap when two offices' routes don't meet, and the overview
  warns about any office that isn't joined (`NEXT_STOP.md`).
- An office without a route keeps the dotted straight pointer, and arrival is still judged
  at the office pin.
- **A route alone is enough.** An office with a route but no pin is placed where its newest
  route ends (`location_source: "route"` in the stop), so visitors are still guided there.
  The readiness check lists such offices so the pin can be placed at the door.
- A route's named start ("Main Gate") that no gate pin marks is sent as a gate too, so
  **Guide me out** can lead back along the route.
- New or edited routes and pins reach visitors within a minute: the app reloads the campus
  map every minute during a visit, with no app update.
- From app 0.14.0 the way is planned once and kept, and the arrow stays on its line by the
  Admin's two distances, sent as `route_line` (`VISITOR_NAVIGATION.md`, **On the route line**).

## Files

| File | Purpose |
|---|---|
| `phone_tracker/campus_gps.js` | GPS sampling for pins, the route recorder, path math |
| `phone_tracker/campus_setup.js` | Campus map editor: the map, the overview, an office's page, boundary, gates, pins, GPS pins, the save bar |
| `phone_tracker/campus_routes_editor.js` | An office's walking routes: record, draw, review, edit; the visitor arrow settings |
| `phone_tracker/campus_trip.js` | Try a trip, and the "not joined" warning (`NEXT_STOP.md`) |
| `phone_tracker/campus_routes.php` | List routes (GET) |
| `phone_tracker/admin_save_campus_route.php` | Add or edit a route (POST, administrators) |
| `phone_tracker/admin_delete_campus_route.php` | Delete a route (POST, administrators) |
| `phone_tracker/campus_map_service.php` | Loading pins and routes; boundary math |
| `phone_tracker/route_line_service.php` | The two distances for keeping visitors on the line; the satellite pictures' key |
| `phone_tracker/admin_route_line.php` | Save the two distances (POST, administrators) |
| `phone_tracker/tools/route_line_test.php` | Checks of the distances, their limits, Activity, and the key |
| `phone_tracker/campus_routes_migration.sql` | Routes table and pin placement columns |
