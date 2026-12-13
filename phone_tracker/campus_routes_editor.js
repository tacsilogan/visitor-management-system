// Admin › Campus map › an office's walking routes (step 2 on its page, in campus_setup.js): record
// a route by walking it with GPS, or draw it on the map; check it, then save. Saved routes show on
// the map in each department's colour, with arrows from the start toward the department. Also the
// "Visitor arrow on routes" settings (admin_route_line.php), and a route left unfinished (a reload,
// a dead battery) waiting to be continued.
(function () {
    "use strict";

    const core = window.CampusSetup.core;
    const S = core.S;
    const ICON = core.ICON;
    const el = core.el;
    const esc = core.esc;
    const plural = core.plural;

    const DRAFT_KEY = "isatu.campusRouteDraft";
    const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
    /** Average walking speed, for "about N min walk". */
    const WALKING_SPEED = 1.25;
    /** A route that starts this close to a gate is said to start at that gate. */
    const START_GATE_RADIUS = 40;
    /** Warn when a route ends farther than this from its department's pin. */
    const END_PIN_WARNING = 15;
    /** Points may sit this far outside the boundary (the server allows the same). */
    const EDGE_TOLERANCE = 40;
    /** Distance between direction arrows along a route. */
    const ARROW_SPACING = 30;
    /** Whether the band is shown around routes, remembered in this browser only. */
    const BAND_CHOICE_KEY = "isatu.campusRouteBand";

    const R = {
        list: [],
        loaded: false,
        unavailable: "",
        canEdit: false,
        // "Keeping visitors on the line": the saved distances, their limits, and the numbers
        // being changed (null when not changing them).
        line: { snap_meters: 15, weak_gps_meters: 25 },
        limits: { snap_min: 5, snap_max: 30, weak_gps_max: 40, snap_default: 15, weak_gps_default: 25 },
        lineDraft: null,
        lineSaving: false,
        lineError: "",
        showBand: true,
        // Walking: the GPS recorder and its latest status.
        recorder: null,
        rec: null,
        recOffice: null,
        recNote: "",
        autoExpanded: false,
        followPausedUntil: 0,
        // Drawing: { officeCode, points, editingId, method, name, startLabel, duration, accuracy, original }.
        drawing: null,
        // Checking a route before saving it.
        draft: null,
        saving: false,
        saveError: "",
        // An unfinished route kept in this browser, offered on the overview.
        resume: null,
        persistTimer: null,
        // A route picked with Show: drawn on top with its arrows.
        shownId: null,
    };

    function map() {
        return core.map();
    }

    /* ---------- Formatting ---------- */

    function formatDistance(meters) {
        return meters >= 1000 ? (meters / 1000).toFixed(2) + " km" : Math.round(meters) + " m";
    }

    function formatElapsed(milliseconds) {
        const seconds = Math.floor(milliseconds / 1000);
        return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    }

    function walkMinutes(meters) {
        return Math.max(1, Math.round(meters / WALKING_SPEED / 60));
    }

    function formatDate(text) {
        const date = new Date(String(text || "").replace(" ", "T"));
        if (isNaN(date.getTime())) {
            return "";
        }
        return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    }

    function routesFor(code) {
        return R.list.filter(function (route) { return route.office_code === code; });
    }

    /*
     * Crossings (GATE_TYPES.md): routes from a gate of one site to a gate of the other, kept with
     * no office (code ""). They live on the Gates screen instead of an office's page.
     */
    const CROSSING_COLOR = "#475467";

    function targetName(code) {
        return code ? core.officeName(code) : "the other site";
    }

    function colorFor(code) {
        return code ? core.officeColor(code) : CROSSING_COLOR;
    }

    /** Back to where a route belongs: its office's page, or Gates for a crossing. */
    function goHome(code) {
        return code ? core.go("office", code) : core.go("gates");
    }

    /** The saved gate nearest a point, if it is within the crossing limit. */
    function gateAt(point) {
        const gate = point ? core.nearestGate(point) : null;
        return gate && gate.distance <= START_GATE_RADIUS ? gate.name : "";
    }

    function defaultStartLabel(points) {
        const gate = points.length ? core.nearestGate(points[0]) : null;
        return gate && gate.distance <= START_GATE_RADIUS ? gate.name : "";
    }

    function uniqueRouteName(base, officeCode, ignoreId) {
        const taken = R.list.filter(function (route) {
            return route.office_code === officeCode && route.id !== ignoreId;
        }).map(function (route) { return route.name.toLowerCase(); });
        let name = base;
        let counter = 2;
        while (taken.indexOf(name.toLowerCase()) !== -1) {
            name = base + " (" + counter++ + ")";
        }
        return name;
    }

    function defaultRouteName(draft, startLabel) {
        if (!draft.officeCode) {
            return uniqueRouteName((startLabel || "Gate") + " → " + (draft.endLabel || "gate"), "", draft.editingId);
        }
        const name = core.officeName(draft.officeCode);
        return uniqueRouteName(startLabel ? startLabel + " → " + name : "Route to " + name, draft.officeCode, draft.editingId);
    }

    /* ---------- Loading ---------- */

    async function loadRoutes() {
        try {
            const response = await fetch("campus_routes.php", { credentials: "same-origin", cache: "no-store" });
            const data = await response.json();
            if (!data || !data.success) {
                R.unavailable = (data && data.message) || "Routes could not be loaded.";
                R.list = [];
            } else {
                R.unavailable = "";
                R.list = Array.isArray(data.routes) ? data.routes : [];
                R.canEdit = Boolean(data.can_edit);
                if (data.route_line) {
                    R.line = { snap_meters: Number(data.route_line.snap_meters), weak_gps_meters: Number(data.route_line.weak_gps_meters) };
                }
                if (data.route_line_limits) {
                    R.limits = Object.assign({}, R.limits, data.route_line_limits);
                }
            }
        } catch (error) {
            R.unavailable = "Routes could not be loaded. Check the connection and refresh the page.";
        }
        R.loaded = true;
        if (!busy()) {
            core.render();
        }
    }

    /* ---------- On the map ---------- */

    function arrowIcon(bearing, color) {
        return L.divIcon({
            className: "campus-route-arrow",
            html: '<span style="transform: rotate(' + Math.round(bearing) + "deg); border-bottom-color: " + color + ';"></span>',
            iconSize: [14, 14],
            iconAnchor: [7, 7],
        });
    }

    /** Small arrows along the path, every ARROW_SPACING meters, pointing toward the end. */
    function addArrows(layer, points, color) {
        let travelled = 0;
        let nextArrow = ARROW_SPACING / 2;
        for (let index = 1; index < points.length; index++) {
            const start = points[index - 1];
            const end = points[index];
            const length = CampusGps.distanceMeters(start, end);
            while (length > 0 && nextArrow <= travelled + length) {
                const fraction = (nextArrow - travelled) / length;
                const position = [start[0] + (end[0] - start[0]) * fraction, start[1] + (end[1] - start[1]) * fraction];
                L.marker(position, { icon: arrowIcon(CampusGps.bearingDegrees(start, end), color), interactive: false, keyboard: false }).addTo(layer);
                nextArrow += ARROW_SPACING;
            }
            travelled += length;
        }
    }

    function startIcon(color) {
        return L.divIcon({
            className: "campus-route-start",
            html: '<span style="border-color: ' + color + ';"></span>',
            iconSize: [14, 14],
            iconAnchor: [7, 7],
        });
    }

    function vertexIcon(kind) {
        return L.divIcon({ className: "campus-route-vertex " + kind, html: "<span></span>", iconSize: [16, 16], iconAnchor: [8, 8] });
    }

    /** The saved routes: the open office's stand out; the rest stay in the background. */
    function drawSaved(layer) {
        const working = Boolean(R.recorder || R.drawing || R.draft);
        const onOffice = S.screen === "office";
        const onGates = S.screen === "gates";
        // On Try a trip (campus_trip.js) the trip is drawn on top and the routes stay in the background.
        const quiet = S.screen === "boundary" || S.screen === "trip";
        R.list.forEach(function (route) {
            if (!Array.isArray(route.points) || route.points.length < 2) {
                return;
            }
            const crossing = route.office_code === "";
            // On Gates the crossings stand out and the offices' routes stay in the background.
            const mine = ((onOffice && route.office_code === S.code) || (onGates && crossing)) && !working;
            const shown = route.id === R.shownId && !working;
            const dim = working || quiet || (onOffice && route.office_code !== S.code) || (onGates && !crossing);
            const color = colorFor(route.office_code);
            const weight = mine || shown ? 6 : 4;
            const clickable = !S.mode && !S.gps && !working;
            L.polyline(route.points, { color: "#ffffff", weight: weight + 4, opacity: dim ? 0.3 : 0.85, interactive: false }).addTo(layer);
            const line = L.polyline(route.points, {
                color: color, weight: weight, opacity: dim ? 0.3 : 0.95, lineCap: "round", lineJoin: "round", interactive: clickable,
            }).addTo(layer);
            if (clickable) {
                line.bindTooltip(esc(route.name) + " · " + formatDistance(route.distance_meters), { sticky: true, className: "ce-label" });
                line.on("click", function (event) {
                    L.DomEvent.stopPropagation(event);
                    if (crossing) {
                        if (S.screen !== "gates") {
                            core.go("gates");
                        }
                    } else if (!(S.screen === "office" && S.code === route.office_code)) {
                        core.openOffice(route.office_code);
                    }
                });
            }
            if (mine || shown) {
                addArrows(layer, route.points, color);
                L.marker(route.points[0], { icon: startIcon(color), interactive: false, keyboard: false }).addTo(layer);
            }
        });
    }

    /** A line this many meters wide on the ground, in screen pixels at the map's zoom. */
    function groundPixels(meters, latitude) {
        const metersPerPixel = 40075016.686 * Math.cos(latitude * Math.PI / 180) / (256 * Math.pow(2, map().getZoom()));
        return meters / metersPerPixel;
    }

    /**
     * The band around every route while the arrow settings are open: the snap distance, and
     * fainter out to the weak-GPS distance. Only here in the Admin; visitors see the line alone.
     */
    function drawBand(layer) {
        const values = R.lineDraft || R.line;
        const onPhoto = core.satelliteOn();
        R.list.forEach(function (route) {
            if (!Array.isArray(route.points) || route.points.length < 2) {
                return;
            }
            const latitude = route.points[0][0];
            [[values.weak_gps_meters, onPhoto ? 0.22 : 0.08], [values.snap_meters, onPhoto ? 0.3 : 0.14]].forEach(function (band) {
                L.polyline(route.points, {
                    color: onPhoto ? "#93c5fd" : "#2563eb",
                    weight: Math.max(2, 2 * groundPixels(band[0], latitude)),
                    opacity: band[1],
                    lineCap: "round",
                    lineJoin: "round",
                    interactive: false,
                }).addTo(layer);
            });
        });
    }

    /** What is being recorded, drawn, or checked. */
    function drawWork(layer) {
        layer.clearLayers();
        if (R.recorder && R.rec) {
            const color = colorFor(R.recOffice);
            const points = R.rec.points;
            if (points.length >= 2) {
                L.polyline(points, { color: "#ffffff", weight: 9, opacity: 0.9, interactive: false }).addTo(layer);
                L.polyline(points, { color: color, weight: 5, opacity: 1, interactive: false }).addTo(layer);
            }
            if (points.length) {
                L.marker(points[0], { icon: startIcon(color), interactive: false, keyboard: false }).addTo(layer);
            }
            if (R.rec.current) {
                core.drawMe(layer, [R.rec.current.latitude, R.rec.current.longitude], R.rec.current.accuracy);
            }
        } else if (R.drawing) {
            drawDrawing(layer);
        } else if (R.draft && S.screen === "review") {
            const draft = R.draft;
            const points = reviewPoints(draft);
            const color = colorFor(draft.officeCode);
            if (draft.raw && !draft.manual && draft.clean) {
                // The raw GPS track, thin and dashed, under the cleaned line.
                L.polyline(draft.raw, { color: "#5f6b7a", weight: 2, dashArray: "4 5", opacity: 0.8, interactive: false }).addTo(layer);
            }
            L.polyline(points, { color: "#ffffff", weight: 9, opacity: 0.9, interactive: false }).addTo(layer);
            L.polyline(points, { color: color, weight: 5, opacity: 1, interactive: false }).addTo(layer);
            addArrows(layer, points, color);
            L.marker(points[0], { icon: startIcon(color), interactive: false, keyboard: false }).addTo(layer);
        }
    }

    function drawDrawing(layer) {
        const drawing = R.drawing;
        const color = colorFor(drawing.officeCode);
        if (drawing.points.length >= 2) {
            L.polyline(drawing.points, { color: "#ffffff", weight: 9, opacity: 0.9, interactive: false }).addTo(layer);
            const line = L.polyline(drawing.points, { color: color, weight: 5, opacity: 1 }).addTo(layer);
            // Clicking the line adds a point there, to reshape a stretch.
            line.on("click", function (event) {
                L.DomEvent.stopPropagation(event);
                const point = [event.latlng.lat, event.latlng.lng];
                const nearest = CampusGps.nearestOnPath(drawing.points, point);
                if (nearest) {
                    drawing.points.splice(nearest.segment, 0, point);
                    drawingChanged();
                }
            });
            addArrows(layer, drawing.points, color);
        }
        drawing.points.forEach(function (point, index) {
            const kind = index === 0 ? "is-start" : (index === drawing.points.length - 1 ? "is-end" : "");
            const marker = L.marker(point, {
                icon: vertexIcon(kind), draggable: true, keyboard: false, zIndexOffset: 500,
                title: index === 0 ? "Start" : (index === drawing.points.length - 1 ? "End" : "Point " + (index + 1)),
            });
            marker.on("dragend", function () {
                const position = marker.getLatLng();
                drawing.points[index] = [position.lat, position.lng];
                drawingChanged();
            });
            // Clicking a point removes it.
            marker.on("click", function (event) {
                L.DomEvent.stopPropagation(event);
                drawing.points.splice(index, 1);
                drawingChanged();
            });
            marker.addTo(layer);
        });
    }

    function draw(layers) {
        drawSaved(layers.routes);
        if (S.screen === "settings" && (R.showBand || R.lineDraft) && map()) {
            drawBand(layers.band);
        }
        drawWork(layers.work);
    }

    /* ---------- Recording by walking ---------- */

    function accuracyClass(accuracy) {
        if (accuracy === null || accuracy === undefined) {
            return "";
        }
        return accuracy <= 8 ? "is-good" : (accuracy <= 15 ? "is-fair" : "is-weak");
    }

    function recordStatusText(status) {
        if (status.state === "paused") {
            return "Paused. Press Resume when you are back on the path.";
        }
        if (!status.current) {
            return "Waiting for GPS… Stand outdoors at the starting point.";
        }
        if (status.lastFixAge !== null && status.lastFixAge > 10000) {
            return "No GPS update for " + Math.round(status.lastFixAge / 1000) + " s. Keep this page open and the screen on.";
        }
        if (!status.points.length) {
            return "Getting an accurate starting fix (needs ±20 m or better)…";
        }
        if (status.current.accuracy > 20) {
            return "Recording, but skipping weak GPS readings (±" + Math.round(status.current.accuracy) + " m). Keep walking.";
        }
        return "Recording. Walk the way a visitor should go to " + core.officeName(R.recOffice) + ".";
    }

    function renderRecordStats() {
        const status = R.rec;
        if (S.screen !== "record" || !status) {
            return;
        }
        const set = function (id, value) {
            const node = el(id);
            if (node) {
                node.textContent = value;
            }
        };
        set("ceRecTime", formatElapsed(status.elapsed));
        set("ceRecDistance", formatDistance(status.distance));
        set("ceRecGps", status.current ? "±" + Math.round(status.current.accuracy) + " m" : "—");
        const gps = el("ceRecGps");
        if (gps) {
            gps.className = accuracyClass(status.current ? status.current.accuracy : null);
        }
        set("ceRecStatus", recordStatusText(status));
        set("ceRecPoints", plural(status.points.length, "point", "points")
            + (status.weak ? " · " + plural(status.weak, "weak reading", "weak readings") + " skipped" : ""));
        set("ceRecPause", status.state === "paused" ? "Resume" : "Pause");
        const dot = el("ceRecDot");
        if (dot) {
            dot.classList.toggle("is-paused", status.state === "paused");
        }
    }

    function onRecorderUpdate(status) {
        R.rec = status;
        if (!R.recorder) {
            return;
        }
        renderRecordStats();
        drawWork(core.layers.work);
        core.renderBanner();
        // The map follows the walker unless the admin moved it by hand in the last 15 s.
        if (status.current && Date.now() > R.followPausedUntil && map()) {
            const here = [status.current.latitude, status.current.longitude];
            if (!map().getBounds().pad(-0.25).contains(here)) {
                map().panTo(here);
            }
        }
        schedulePersist();
    }

    function onRecorderError(error) {
        if (error && error.code === 1) {
            core.toast(CampusGps.errorMessage(error), "error");
            if (R.recorder && !R.recorder.status().points.length) {
                endRecording();
            }
        }
    }

    function startRecording(code, restored) {
        const reason = CampusGps.unavailableReason();
        if (reason) {
            core.toast(reason + " On this computer, draw the route on the map instead.", "error");
            return;
        }
        if (busy()) {
            core.toast(busy(), "error");
            return;
        }
        core.stopMode();
        R.shownId = null;
        R.recOffice = code;
        R.rec = null;
        R.recNote = "wakeLock" in navigator ? "" : "This browser cannot keep the screen on by itself. Tap the screen now and then so it does not sleep.";
        R.recorder = CampusGps.createRecorder({ onUpdate: onRecorderUpdate, onError: onRecorderError });
        S.screen = "record";
        S.code = code;
        core.setMode({ kind: "record", code: code }, false);
        el("ceScroll").scrollTop = 0;
        // On a phone or tablet, walking fills the screen: the map on top, the timer and I've
        // arrived right under it. The page comes back once the route is saved or dropped.
        if (core.smallScreen() && !core.isExpanded()) {
            R.autoExpanded = true;
            core.setExpanded(true);
        }
        core.render();
        if (restored && restored.recording) {
            R.recorder.restore(restored.recording);
            core.toast("Your unfinished recording is back, paused. Walk back to where it stopped, then press Resume.");
        } else {
            R.recorder.start();
            map().setZoom(Math.max(map().getZoom(), 19));
        }
    }

    /** Stops the recorder and goes back to the office's page. */
    function endRecording() {
        const code = R.recOffice;
        if (R.recorder) {
            R.recorder.stop();
        }
        R.recorder = null;
        R.rec = null;
        clearDraft();
        core.stopMode();
        restoreSize();
        S.screen = code ? "office" : "gates";
        S.code = code || null;
        core.render();
        core.frameMap();
    }

    function restoreSize() {
        if (R.autoExpanded) {
            R.autoExpanded = false;
            core.setExpanded(false);
        }
    }

    function finishRecording() {
        const recorder = R.recorder;
        if (!recorder) {
            return;
        }
        recorder.addCurrent();
        const status = recorder.status();
        if (status.points.length < 2 || status.distance < 2) {
            core.toast(R.recOffice ? "The route is too short so far. Walk to the department, then press I've arrived."
                : "The crossing is too short so far. Walk to the other site's gate, then press I've arrived.", "error");
            return;
        }
        const final = recorder.stop();
        R.recorder = null;
        R.rec = null;
        core.stopMode();
        openReview({
            officeCode: R.recOffice,
            method: "walked",
            raw: final.points,
            manual: false,
            clean: true,
            points: null,
            duration: Math.round(final.elapsed / 1000),
            accuracy: final.averageAccuracy,
            endAccuracy: final.current ? final.current.accuracy : null,
            editingId: null,
            startLabel: null,
            name: null,
        });
    }

    function recordHtml() {
        const status = R.rec;
        const paused = Boolean(status && status.state === "paused");
        const crossing = !R.recOffice;
        const name = targetName(R.recOffice);
        return '<header class="ce-ph"><h2><span class="ce-rec-dot' + (paused ? " is-paused" : "") + '" id="ceRecDot" aria-hidden="true"></span>' + (crossing ? "Recording a crossing" : "Recording a route") + "</h2>"
            + (crossing
                ? "<p>Start at a gate of one site and walk to a gate of the other, the way a visitor should cross.</p></header>"
                : "<p>To " + esc(name) + ". Walk from the gate the way a visitor should go, through doors and around buildings.</p></header>")
            + '<div class="ce-stats"><div><span>Time</span><strong id="ceRecTime">0:00</strong></div><div><span>Distance</span><strong id="ceRecDistance">0 m</strong></div>'
            + '<div><span>GPS</span><strong id="ceRecGps">—</strong></div></div>'
            + '<p class="ce-step-note" id="ceRecStatus" role="status">Waiting for GPS…</p>'
            + '<p class="ce-step-note" id="ceRecPoints">0 points</p>'
            + (R.recNote ? '<p class="ce-warn">' + esc(R.recNote) + "</p>" : "")
            + '<div class="ce-actions"><button class="ofc-btn is-small is-quiet" type="button" data-act="rec-pause" id="ceRecPause">' + (paused ? "Resume" : "Pause") + "</button>"
            + '<button class="ofc-btn is-small is-quiet" type="button" data-act="rec-undo">Undo last 10 m</button></div>'
            + '<button class="ofc-btn is-primary is-full ce-big" type="button" data-act="rec-finish">I\'ve arrived</button>'
            + '<div class="ce-inline"><button class="ce-textbtn is-danger" type="button" data-act="rec-cancel">Cancel recording</button></div>'
            + '<p class="ce-step-note">Keep this page open and the screen on while you walk; phones stop sharing a web page\'s location when the screen sleeps. Pause while you wait at a door; Undo if you took a wrong turn.</p>';
    }

    /* ---------- Drawing on the map ---------- */

    function startDrawing(options) {
        const officeCode = options.officeCode || "";
        if (!officeCode && !options.link) {
            return;
        }
        if (busy()) {
            core.toast(busy(), "error");
            return;
        }
        core.stopMode();
        R.shownId = null;
        const points = (options.points || []).map(function (point) { return [Number(point[0]), Number(point[1])]; });
        R.drawing = {
            officeCode: officeCode,
            points: points,
            editingId: options.editingId || null,
            method: options.method || "drawn",
            name: options.name || null,
            startLabel: options.startLabel === undefined ? null : options.startLabel,
            duration: options.duration === undefined ? null : options.duration,
            accuracy: options.accuracy === undefined ? null : options.accuracy,
            // A crossing: the gate it ends at, and that it is one (for a reload).
            link: !officeCode,
            endLabel: options.endLabel === undefined ? null : options.endLabel,
            original: options.editingId ? JSON.stringify(points) : "[]",
        };
        S.screen = officeCode ? "office" : "gates";
        S.code = officeCode || null;
        core.setMode({ kind: "draw", code: officeCode }, true);
        el("ceScroll").scrollTop = 0;
        core.render();
        if (points.length >= 2) {
            map().fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 20 });
        }
        schedulePersist();
    }

    /** After a point was added, moved, or removed: the line and the bar's count. */
    function drawingChanged() {
        drawWork(core.layers.work);
        core.renderBanner();
        schedulePersist();
    }

    function drawingEdited() {
        return Boolean(R.drawing) && JSON.stringify(R.drawing.points) !== R.drawing.original && R.drawing.points.length > 0;
    }

    function endDrawing() {
        R.drawing = null;
        clearDraft();
        core.stopMode();
    }

    async function cancelDrawing() {
        if (!R.drawing) {
            return;
        }
        if (drawingEdited() && R.drawing.points.length > 1 && !(await AppDialog.confirm({
            title: R.drawing.editingId ? "Stop changing the route?" : "Stop drawing?",
            message: R.drawing.editingId ? "The route stays as it was." : "The points you placed are not kept.",
            confirmLabel: R.drawing.editingId ? "Stop changing" : "Stop drawing",
            cancelLabel: "Keep drawing",
            danger: true,
        }))) {
            return;
        }
        endDrawing();
        core.render();
        core.frameMap();
    }

    function finishDrawing() {
        const drawing = R.drawing;
        if (!drawing || drawing.points.length < 2) {
            core.toast("Add at least a start and an end point.", "error");
            return;
        }
        R.drawing = null;
        core.stopMode();
        openReview({
            officeCode: drawing.officeCode,
            method: drawing.method,
            raw: null,
            manual: true,
            clean: false,
            points: drawing.points,
            duration: drawing.duration,
            accuracy: drawing.accuracy,
            endAccuracy: null,
            editingId: drawing.editingId,
            startLabel: drawing.startLabel,
            endLabel: drawing.endLabel,
            name: drawing.name,
        });
    }

    function editRoute(route) {
        startDrawing({
            officeCode: route.office_code,
            points: route.points,
            editingId: route.id,
            method: route.method,
            name: route.name,
            startLabel: route.start_label,
            duration: route.duration_seconds,
            accuracy: route.average_accuracy_meters,
            link: route.office_code === "",
            endLabel: route.end_label || null,
        });
    }

    /* ---------- Checking a route before saving it ---------- */

    /** The points to save: the walked path, optionally smoothed and thinned, or the drawn one. */
    function reviewPoints(draft) {
        if (draft.manual || !draft.raw) {
            return draft.points;
        }
        return draft.clean ? CampusGps.simplify(CampusGps.smooth(draft.raw, 1), 1) : draft.raw;
    }

    function reviewWarnings(draft, points) {
        const warnings = [];
        if (!draft.officeCode) {
            return crossingWarnings(draft, points);
        }
        const name = core.officeName(draft.officeCode);
        const pin = S.pins[draft.officeCode];
        const end = points[points.length - 1];
        if (pin) {
            const fromPin = CampusGps.distanceMeters(end, [pin.latitude, pin.longitude]);
            if (fromPin > END_PIN_WARNING) {
                warnings.push("Ends " + Math.round(fromPin) + " m from the " + name + " pin. If the pin is at the right door, the route stops early; if not, move the pin.");
            }
        } else {
            warnings.push(name + " has no pin yet. Saving places the pin where the route ends.");
        }
        if (!S.gates.length) {
            warnings.push("No gates yet. Routes usually begin at a gate.");
        } else {
            const gate = core.nearestGate(points[0]);
            if (gate && gate.distance > START_GATE_RADIUS) {
                warnings.push("Starts " + Math.round(gate.distance) + " m from the nearest gate (" + gate.name + "). Visitors usually begin at a gate.");
            }
        }
        if (draft.method === "walked" && draft.accuracy !== null && draft.accuracy > 10) {
            warnings.push("GPS was weak along the way (±" + Math.round(draft.accuracy) + " m on average). If the line looks off, adjust the points.");
        }
        const outside = points.filter(function (point) { return core.metersOutside(point) > EDGE_TOLERANCE; }).length;
        if (outside) {
            warnings.push(plural(outside, "point is", "points are") + " more than " + EDGE_TOLERANCE + " m outside the campus boundary. Adjust the points, or the boundary, to save it.");
        }
        return { list: warnings, blocked: outside > 0 };
    }

    /** A crossing must start and end at saved gates (the server checks the same, 40 m). */
    function crossingWarnings(draft, points) {
        const warnings = [];
        let blocked = false;
        const savedGate = function (name) {
            return S.saved.gates.find(function (gate) { return gate.name.toLowerCase() === String(name || "").toLowerCase(); }) || null;
        };
        const ends = [["starts", draft.startLabel, points[0]], ["ends", draft.endLabel, points[points.length - 1]]];
        ends.forEach(function (end) {
            const gate = savedGate(end[1]);
            if (!end[1]) {
                warnings.push("Choose the gate it " + end[0] + " at.");
                blocked = true;
            } else if (!gate) {
                warnings.push(end[1] + " is not saved yet. Save map first, then save the crossing.");
                blocked = true;
            } else {
                const off = CampusGps.distanceMeters(end[2], [gate.latitude, gate.longitude]);
                if (off > EDGE_TOLERANCE) {
                    warnings.push("It " + end[0] + " " + Math.round(off) + " m from " + gate.name + ". Adjust the points so it " + end[0] + " at the gate.");
                    blocked = true;
                }
            }
        });
        if (draft.startLabel && draft.endLabel && draft.startLabel.toLowerCase() === draft.endLabel.toLowerCase()) {
            warnings.push("A crossing goes from one gate to another. Choose two different gates.");
            blocked = true;
        }
        if (draft.method === "walked" && draft.accuracy !== null && draft.accuracy > 10) {
            warnings.push("GPS was weak along the way (±" + Math.round(draft.accuracy) + " m on average). If the line looks off, adjust the points.");
        }
        const outside = points.filter(function (point) { return core.metersOutside(point) > EDGE_TOLERANCE; }).length;
        if (outside) {
            warnings.push(plural(outside, "point is", "points are") + " more than " + EDGE_TOLERANCE + " m outside the campus boundary. Adjust the points, or the boundary, to save it.");
            blocked = true;
        }
        return { list: warnings, blocked: blocked };
    }

    /** Whether a walked route may move an existing pin to where the admin stopped, and if so by default. */
    function pinChoice(draft, points) {
        if (!draft.officeCode) {
            return false;
        }
        const pin = S.pins[draft.officeCode];
        const endAccuracy = draft.endAccuracy;
        const can = Boolean(pin) && draft.method === "walked" && !draft.manual && endAccuracy !== null && endAccuracy !== undefined && endAccuracy <= 12;
        if (can && draft.movePin === undefined) {
            const end = points[points.length - 1];
            const far = CampusGps.distanceMeters(end, [pin.latitude, pin.longitude]) > 5;
            // A pin taken standing still (several GPS readings averaged) beats one reading at the end of a walk.
            const pinIsBetter = pin.placed_by === "gps" && pin.accuracy_meters !== null && pin.accuracy_meters <= endAccuracy;
            draft.movePin = far && !pinIsBetter;
        }
        return can;
    }

    function openReview(draft) {
        const points = reviewPoints(draft);
        if (!draft.officeCode && (draft.endLabel === null || draft.endLabel === undefined)) {
            // A crossing ends at the gate nearest its last point.
            draft.endLabel = gateAt(points[points.length - 1]);
        }
        if (draft.startLabel === null || draft.startLabel === undefined) {
            draft.startLabel = defaultStartLabel(points);
            // "Starts at" follows the line's first point until the admin types a start.
            draft.autoStart = true;
        }
        if (!draft.name) {
            draft.name = defaultRouteName(draft, draft.startLabel);
            // The name follows "Starts at" until the admin types their own.
            draft.autoName = true;
        }
        R.draft = draft;
        R.saveError = "";
        restoreSize();
        S.screen = "review";
        S.code = draft.officeCode || null;
        el("ceScroll").scrollTop = 0;
        core.render();
        map().fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 20 });
        schedulePersist();
    }

    function reviewHtml() {
        const draft = R.draft;
        if (!draft) {
            return "";
        }
        const name = core.officeName(draft.officeCode);
        const points = reviewPoints(draft);
        const length = CampusGps.pathLength(points);
        const warnings = reviewWarnings(draft, points);
        const canMovePin = pinChoice(draft, points);
        const gateNames = S.gates.map(function (gate) { return gate.name; }).concat(["Guard house"]);
        if (!draft.officeCode) {
            return crossingReviewHtml(draft, points, length, warnings);
        }
        return '<header class="ce-ph"><h2>' + (draft.editingId ? "Check the route" : "New route to " + esc(name)) + "</h2>"
            + "<p>" + (draft.method === "walked" ? "Recorded by walking. " : "Drawn on the map. ") + "Check the line on the map, then save.</p></header>"
            + '<div class="ce-stats"><div><span>Distance</span><strong>' + formatDistance(length) + "</strong></div>"
            + "<div><span>Walk</span><strong>~" + walkMinutes(length) + " min</strong></div>"
            + "<div><span>Points</span><strong>" + points.length + "</strong></div></div>"
            + (warnings.list.length ? '<ul class="ce-warn">' + warnings.list.map(function (text) { return "<li>" + esc(text) + "</li>"; }).join("") + "</ul>" : "")
            + (draft.raw && !draft.manual ? '<label class="ce-check"><input type="checkbox" id="ceClean"' + (draft.clean ? " checked" : "") + "><span>Smooth out GPS wobble (the dashed line is the raw GPS track)</span></label>" : "")
            + '<label class="ce-field" for="ceRouteName">Route name<input id="ceRouteName" type="text" maxlength="120" autocomplete="off" value="' + esc(draft.name) + '"></label>'
            + '<label class="ce-field" for="ceRouteStart">Starts at<input id="ceRouteStart" type="text" maxlength="100" list="ceGateNames" placeholder="e.g. Main Gate" autocomplete="off" value="' + esc(draft.startLabel || "") + '">'
            + '<datalist id="ceGateNames">' + gateNames.map(function (gate) { return '<option value="' + esc(gate) + '">'; }).join("") + "</datalist></label>"
            + (canMovePin ? '<label class="ce-check"><input type="checkbox" id="ceMovePin"' + (draft.movePin ? " checked" : "") + "><span>Move the " + esc(name)
                + " pin to where you stopped (GPS ±" + Math.round(draft.endAccuracy) + " m)</span></label>" : "")
            + (R.saveError ? '<p class="ce-error" role="alert">' + esc(R.saveError) + "</p>" : "")
            + '<button class="ofc-btn is-primary is-full" type="button" data-act="route-save"' + (warnings.blocked || R.saving ? " disabled" : "") + ">" + (R.saving ? "Saving…" : "Save route") + "</button>"
            + '<div class="ce-inline"><button class="ce-textbtn" type="button" data-act="route-adjust">Adjust points</button>'
            + '<button class="ce-textbtn is-danger" type="button" data-act="route-discard">Discard</button></div>';
    }

    /** Checking a crossing: its name, and the gates it runs between. */
    function crossingReviewHtml(draft, points, length, warnings) {
        const gateSelect = function (id, label, value) {
            return '<label class="ce-field" for="' + id + '">' + label + '<select id="' + id + '"><option value="">Choose a gate</option>'
                + S.gates.map(function (gate) {
                    return '<option value="' + esc(gate.name) + '"' + (gate.name === value ? " selected" : "") + ">" + esc(gate.name)
                        + (gate.site ? " · " + esc(gate.site) : "") + "</option>";
                }).join("") + "</select></label>";
        };
        return '<header class="ce-ph"><h2>' + (draft.editingId ? "Check the crossing" : "New crossing") + "</h2>"
            + "<p>" + (draft.method === "walked" ? "Recorded by walking. " : "Drawn on the map. ") + "It joins the walkways of the two sites. Visitors walk it either way.</p></header>"
            + '<div class="ce-stats"><div><span>Distance</span><strong>' + formatDistance(length) + "</strong></div>"
            + "<div><span>Walk</span><strong>~" + walkMinutes(length) + " min</strong></div>"
            + "<div><span>Points</span><strong>" + points.length + "</strong></div></div>"
            + (warnings.list.length ? '<ul class="ce-warn">' + warnings.list.map(function (text) { return "<li>" + esc(text) + "</li>"; }).join("") + "</ul>" : "")
            + (draft.raw && !draft.manual ? '<label class="ce-check"><input type="checkbox" id="ceClean"' + (draft.clean ? " checked" : "") + "><span>Smooth out GPS wobble (the dashed line is the raw GPS track)</span></label>" : "")
            + '<label class="ce-field" for="ceRouteName">Name<input id="ceRouteName" type="text" maxlength="120" autocomplete="off" value="' + esc(draft.name) + '"></label>'
            + gateSelect("ceLinkStart", "From gate", draft.startLabel || "")
            + gateSelect("ceLinkEnd", "To gate", draft.endLabel || "")
            + (R.saveError ? '<p class="ce-error" role="alert">' + esc(R.saveError) + "</p>" : "")
            + '<button class="ofc-btn is-primary is-full" type="button" data-act="route-save"' + (warnings.blocked || R.saving ? " disabled" : "") + ">" + (R.saving ? "Saving…" : "Save crossing") + "</button>"
            + '<div class="ce-inline"><button class="ce-textbtn" type="button" data-act="route-adjust">Adjust points</button>'
            + '<button class="ce-textbtn is-danger" type="button" data-act="route-discard">Discard</button></div>';
    }

    function adjustReview() {
        const draft = R.draft;
        if (!draft) {
            return;
        }
        R.draft = null;
        startDrawing({
            officeCode: draft.officeCode,
            points: reviewPoints(draft),
            editingId: draft.editingId,
            method: draft.method,
            name: draft.autoName ? null : draft.name,
            startLabel: draft.autoStart ? null : draft.startLabel,
            duration: draft.duration,
            accuracy: draft.accuracy,
            link: !draft.officeCode,
            endLabel: draft.officeCode ? null : draft.endLabel,
        });
        // Not a fresh drawing: Cancel must ask before dropping it.
        if (R.drawing) {
            R.drawing.original = "[]";
        }
    }

    async function confirmDiscardReview() {
        const editing = Boolean(R.draft && R.draft.editingId);
        return AppDialog.confirm(editing
            ? { title: "Discard these changes?", message: "The route stays as it was.", confirmLabel: "Discard changes", cancelLabel: "Keep editing", danger: true }
            : { title: "Discard this route?", message: "It is not saved, and visitors won't get it.", confirmLabel: "Discard route", cancelLabel: "Keep route", danger: true });
    }

    async function discardReview() {
        if (!R.draft || !(await confirmDiscardReview())) {
            return;
        }
        const code = R.draft.officeCode;
        R.draft = null;
        clearDraft();
        goHome(code);
    }

    async function saveReview() {
        const draft = R.draft;
        if (!draft || R.saving) {
            return;
        }
        const points = reviewPoints(draft);
        const name = String(draft.name || "").trim();
        const startLabel = String(draft.startLabel || "").trim();
        if (!name) {
            R.saveError = "Give the route a name.";
            core.renderPanel();
            core.focusSoon("ceRouteName");
            return;
        }
        if (reviewWarnings(draft, points).blocked) {
            return;
        }
        const movePin = pinChoice(draft, points) && Boolean(draft.movePin);
        R.saving = true;
        R.saveError = "";
        core.renderPanel();
        let saved = null;
        try {
            const response = await fetch("admin_save_campus_route.php", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    id: draft.editingId,
                    // A crossing between two gates (GATE_TYPES.md) has no office.
                    link: !draft.officeCode,
                    office_code: draft.officeCode || undefined,
                    end_label: draft.officeCode ? undefined : String(draft.endLabel || ""),
                    name: name,
                    start_label: startLabel,
                    method: draft.method,
                    points: points.map(function (point) { return [Number(point[0].toFixed(7)), Number(point[1].toFixed(7))]; }),
                    duration_seconds: draft.duration,
                    average_accuracy_meters: draft.accuracy,
                }),
            });
            const data = await response.json();
            if (!data || !data.success || !data.route) {
                R.saveError = (data && data.message) || "Could not save the route.";
            } else {
                saved = data.route;
            }
        } catch (error) {
            R.saveError = "Could not reach the server. The route is kept here; try Save route again.";
        }
        R.saving = false;
        if (!saved) {
            core.renderPanel();
            core.toast(R.saveError, "error");
            return;
        }
        const index = R.list.findIndex(function (route) { return route.id === saved.id; });
        if (index === -1) {
            R.list.push(saved);
        } else {
            R.list[index] = saved;
        }
        R.draft = null;
        clearDraft();
        await goHome(saved.office_code);
        let text = "Saved “" + saved.name + "” (" + formatDistance(saved.distance_meters) + ").";
        if (!saved.office_code) {
            core.toast(text + " Visitors going between the sites now walk it.");
            document.dispatchEvent(new CustomEvent("campus:updated"));
            return;
        }
        // A department needs a pin as the visitor's destination: one without a pin gets it where
        // this route ends, the door the admin walked to.
        const office = core.officeName(saved.office_code);
        const hadPin = Boolean(S.pins[saved.office_code]);
        const routeEnd = points[points.length - 1];
        if ((!hadPin || movePin) && !core.inBoundary(routeEnd)) {
            // A route may end a little past the boundary line; a pin must be inside it.
            core.toast(text + " It ends outside the campus boundary, so the " + office + " pin was " + (hadPin ? "not moved" : "not placed")
                + ". Place it at the door inside the boundary (step 1), or extend the boundary.", "error");
        } else if (!hadPin || movePin) {
            const walked = draft.method === "walked" && !draft.manual;
            core.setOfficePin(saved.office_code, routeEnd, walked ? draft.endAccuracy : null);
            core.render();
            // On failure, the map's own message (in the yellow bar) says why.
            if (await core.saveMap()) {
                core.toast(text + (hadPin
                    ? " The " + office + " pin now sits where you stopped."
                    : " " + office + " had no pin, so it was placed where this route ends. If the door is elsewhere, drag the pin."));
            }
        } else {
            core.toast(text);
        }
        document.dispatchEvent(new CustomEvent("campus:updated"));
    }

    async function deleteRoute(route) {
        const others = routesFor(route.office_code).length - 1;
        const office = core.officeName(route.office_code);
        const crossing = route.office_code === "";
        if (!(await AppDialog.confirm({
            title: (crossing ? "Delete the crossing “" : "Delete the route “") + route.name + "”?",
            message: (crossing
                ? (others ? "Visitors use the other crossing between the sites." : "Visitors going between the sites get a straight pointer across instead.")
                : others ? "Visitors use the other route to " + office + "." : "Visitors to " + office + " get a straight pointer to the pin instead of a route.")
                + "\n\nThis cannot be undone.",
            confirmLabel: "Delete route",
            danger: true,
        }))) {
            return;
        }
        try {
            const response = await fetch("admin_delete_campus_route.php", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: route.id }),
            });
            const data = await response.json();
            if (!data || !data.success) {
                core.toast((data && data.message) || "Could not delete the route.", "error");
                return;
            }
            R.list = R.list.filter(function (item) { return item.id !== route.id; });
            if (R.shownId === route.id) {
                R.shownId = null;
            }
            core.render();
            core.toast("Deleted “" + route.name + "”.");
            document.dispatchEvent(new CustomEvent("campus:updated"));
        } catch (error) {
            core.toast("Could not reach the server.", "error");
        }
    }

    /* ---------- Step 2 on an office's page ---------- */

    function routeDetail(route) {
        const parts = [formatDistance(route.distance_meters), "about " + walkMinutes(route.distance_meters) + " min walk"];
        parts.push(route.method === "drawn"
            ? "drawn on the map"
            : "walked" + (route.average_accuracy_meters !== null ? ", GPS ±" + Math.round(route.average_accuracy_meters) + " m" : ""));
        const when = formatDate(route.updated_at || route.created_at);
        const who = route.updated_by || route.created_by;
        if (when || who) {
            parts.push([when, who].filter(Boolean).join(" by "));
        }
        return parts.join(" · ");
    }

    function routeStep(code) {
        const list = routesFor(code);
        const drawingHere = Boolean(R.drawing && R.drawing.officeCode === code);
        let chip;
        if (drawingHere) {
            chip = '<span class="ofc-chip is-blue">Drawing</span>';
        } else if (!R.loaded) {
            chip = '<span class="ofc-chip">Loading…</span>';
        } else {
            chip = list.length ? '<span class="ofc-chip is-green">' + plural(list.length, "route", "routes") + "</span>" : '<span class="ofc-chip">None</span>';
        }
        if (drawingHere) {
            return {
                active: true,
                chip: chip,
                body: '<p class="ce-step-note"><b>Click along the walkway on the map</b>, from the gate to the door. The bar on the map has Undo, Reverse and Done.</p>'
                    + (core.satelliteAvailable() ? '<p class="ce-step-note">Use <b>Satellite</b> (top right of the map) and put each point on the walkway you can see. Visitors\' arrows are put on this line, so it should run where people really walk.</p>' : ""),
            };
        }
        if (R.unavailable) {
            return { active: false, chip: chip, body: '<p class="ce-error" role="alert">' + esc(R.unavailable) + "</p>" };
        }
        const rows = list.map(function (route) {
            return '<li class="ce-route' + (route.id === R.shownId ? " is-shown" : "") + '"><i style="background:' + core.officeColor(route.office_code) + '"></i><div>'
                + "<b>" + esc(route.name) + "</b>"
                + "<small>" + esc(routeDetail(route)) + "</small>"
                + '<div class="ce-inline">'
                + (list.length > 1 ? '<button class="ce-textbtn" type="button" data-route-show="' + route.id + '" aria-label="Show ' + esc(route.name) + ' on the map">Show</button>' : "")
                + (R.canEdit ? '<button class="ce-textbtn" type="button" data-route-edit="' + route.id + '" aria-label="Edit the points of ' + esc(route.name) + '">Edit points</button>'
                    + '<button class="ce-textbtn is-danger" type="button" data-route-delete="' + route.id + '" aria-label="Delete ' + esc(route.name) + '">Delete</button>' : "")
                + "</div></div></li>";
        }).join("");
        const buttons = R.loaded && R.canEdit ? '<div class="ce-actions">'
            + '<button class="ofc-btn is-small' + (list.length ? " is-quiet" : "") + '" type="button" data-act="route-record">' + ICON.walkBtn + (list.length ? "Record another" : "Record by walking") + "</button>"
            + '<button class="ofc-btn is-small is-quiet" type="button" data-act="route-draw">' + ICON.drawBtn + (list.length ? "Draw another" : "Draw on the map") + "</button></div>" : "";
        return {
            active: false,
            chip: chip,
            body: (rows ? '<ul class="ce-routes">' + rows + "</ul>" : "")
                + (!S.pins[code] && list.length ? '<p class="ce-step-note">Without a pin, visitors are guided to where the route ends.</p>' : "")
                + buttons,
        };
    }

    /** "Between the sites" on the Gates screen: the crossings, and buttons to add one. */
    function crossingsHtml() {
        const list = routesFor("");
        if (R.drawing && !R.drawing.officeCode) {
            return '<p class="ce-step-note"><b>Click along the walkway on the map</b>, from a gate of one site to a gate of the other. The bar on the map has Undo, Reverse and Done.</p>';
        }
        if (R.unavailable) {
            return '<p class="ce-error" role="alert">' + esc(R.unavailable) + "</p>";
        }
        const rows = list.map(function (route) {
            return '<li class="ce-route' + (route.id === R.shownId ? " is-shown" : "") + '"><i style="background:' + CROSSING_COLOR + '"></i><div>'
                + "<b>" + esc(route.name) + "</b>"
                + "<small>" + esc(routeDetail(route)) + "</small>"
                + '<div class="ce-inline">'
                + (list.length > 1 ? '<button class="ce-textbtn" type="button" data-route-show="' + route.id + '" aria-label="Show ' + esc(route.name) + ' on the map">Show</button>' : "")
                + (R.canEdit ? '<button class="ce-textbtn" type="button" data-route-edit="' + route.id + '" aria-label="Edit the points of ' + esc(route.name) + '">Edit points</button>'
                    + '<button class="ce-textbtn is-danger" type="button" data-route-delete="' + route.id + '" aria-label="Delete ' + esc(route.name) + '">Delete</button>' : "")
                + "</div></div></li>";
        }).join("");
        const buttons = R.loaded && R.canEdit ? '<div class="ce-actions">'
            + '<button class="ofc-btn is-small' + (list.length ? " is-quiet" : "") + '" type="button" data-act="link-record">' + ICON.walkBtn + (list.length ? "Record another" : "Record by walking") + "</button>"
            + '<button class="ofc-btn is-small is-quiet" type="button" data-act="link-draw">' + ICON.drawBtn + (list.length ? "Draw another" : "Draw on the map") + "</button></div>" : "";
        return (rows ? '<ul class="ce-routes">' + rows + "</ul>" : '<p class="ce-empty">No crossing yet: visitors are pointed straight across.</p>') + buttons;
    }

    /* ---------- Visitor arrow on routes (admin_route_line.php) ---------- */

    function lineWarning(values) {
        if (values.snap_meters < 10) {
            return "Under 10 m, the arrow often leaves the line beside buildings, where GPS is often 10 to 30 m off, and visitors are told to go back to a path they are on.";
        }
        if (values.snap_meters > 25) {
            return "Over 25 m, a visitor on another walkway nearby is still shown on this line, and a wrong turn shows later.";
        }
        if (values.weak_gps_meters > 35) {
            return "Over 35 m with weak GPS, a wrong turn beside a building may show late.";
        }
        return "";
    }

    function lineChanged() {
        return Boolean(R.lineDraft) && (R.lineDraft.snap_meters !== R.line.snap_meters || R.lineDraft.weak_gps_meters !== R.line.weak_gps_meters);
    }

    function settingsHtml() {
        const head = '<header class="ce-ph">' + core.back("Overview", "overview")
            + "<h2>Visitor arrow on routes</h2>"
            + "<p>A visitor's arrow is drawn on their route line while GPS puts them within these distances. The same for every route; visitors see only the line.</p></header>";
        if (!R.loaded) {
            return head + '<p class="ce-empty" role="status">Loading…</p>';
        }
        if (R.unavailable) {
            return head + '<p class="ce-error" role="alert">' + esc(R.unavailable) + "</p>";
        }
        const values = R.lineDraft || R.line;
        const limits = R.limits;
        const disabled = R.canEdit ? "" : " disabled";
        return head
            + '<div class="ce-values">'
            + '<div class="ce-value"><div class="ce-value-head"><label for="ceSnap">Each side of the line</label><strong id="ceSnapOut">' + values.snap_meters + " m</strong></div>"
            + '<input id="ceSnap" type="range" min="' + limits.snap_min + '" max="' + limits.snap_max + '" step="1" value="' + values.snap_meters + '"' + disabled + ">"
            + "<small>" + limits.snap_min + " to " + limits.snap_max + " m. Recommended " + limits.snap_default + " m.</small></div>"
            + '<div class="ce-value"><div class="ce-value-head"><label for="ceWeak">With weak GPS, up to</label><strong id="ceWeakOut">' + values.weak_gps_meters + " m</strong></div>"
            + '<input id="ceWeak" type="range" min="' + limits.snap_min + '" max="' + limits.weak_gps_max + '" step="1" value="' + values.weak_gps_meters + '"' + disabled + ">"
            + "<small>When the phone says GPS is weak, and while the visitor walks along the line. At most " + limits.weak_gps_max + " m. Recommended " + limits.weak_gps_default + " m.</small></div>"
            + "</div>"
            + '<p class="ce-warn" id="ceLineWarn"' + (lineWarning(values) ? "" : " hidden") + ">" + esc(lineWarning(values)) + "</p>"
            + '<label class="ce-check"><input type="checkbox" id="ceBand"' + (R.showBand ? " checked" : "") + "><span>Show the band on the map</span></label>"
            + (R.canEdit ? '<div class="ce-inline"><button class="ce-textbtn" type="button" data-act="line-reset">Use the recommended ' + limits.snap_default + " m and " + limits.weak_gps_default + " m</button></div>" : "")
            + (R.lineError ? '<p class="ce-error" role="alert">' + esc(R.lineError) + "</p>" : "")
            + '<div class="ce-actions" id="ceLineActions"' + (lineChanged() ? "" : " hidden") + '><button class="ofc-btn is-small is-quiet" type="button" data-act="line-cancel">Cancel</button>'
            + '<button class="ofc-btn is-small is-primary" type="button" data-act="line-save"' + (R.lineSaving ? " disabled" : "") + ">" + (R.lineSaving ? "Saving…" : "Save distances") + "</button></div>"
            + '<p class="ce-step-note">' + (R.canEdit ? "Visitors get a change within a minute, with no app update." : "Only administrators can change these.") + "</p>";
    }

    /** A slid number; the other distance moves along to stay in order. Updates in place, so the slider keeps the focus. */
    function setLineValue(which, text) {
        const value = Math.round(Number(text));
        if (!Number.isFinite(value)) {
            return;
        }
        const limits = R.limits;
        const draft = R.lineDraft || Object.assign({}, R.line);
        if (which === "snap") {
            draft.snap_meters = Math.min(limits.snap_max, Math.max(limits.snap_min, value));
            draft.weak_gps_meters = Math.max(draft.weak_gps_meters, draft.snap_meters);
        } else {
            draft.weak_gps_meters = Math.min(limits.weak_gps_max, Math.max(limits.snap_min, value));
            draft.snap_meters = Math.min(draft.snap_meters, draft.weak_gps_meters);
        }
        R.lineDraft = draft;
        R.lineError = "";
        el("ceSnapOut").textContent = draft.snap_meters + " m";
        el("ceWeakOut").textContent = draft.weak_gps_meters + " m";
        el("ceSnap").value = String(draft.snap_meters);
        el("ceWeak").value = String(draft.weak_gps_meters);
        const warning = lineWarning(draft);
        el("ceLineWarn").textContent = warning;
        el("ceLineWarn").hidden = !warning;
        el("ceLineActions").hidden = !lineChanged();
        core.drawMap();
    }

    async function saveLine() {
        if (!R.lineDraft || R.lineSaving) {
            return;
        }
        R.lineSaving = true;
        R.lineError = "";
        core.renderPanel();
        try {
            const response = await fetch("admin_route_line.php", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(R.lineDraft),
            });
            const data = await response.json();
            if (!data || !data.success) {
                R.lineError = (data && data.message) || "The distances could not be saved.";
            } else {
                R.line = { snap_meters: Number(data.route_line.snap_meters), weak_gps_meters: Number(data.route_line.weak_gps_meters) };
                R.lineDraft = null;
                core.toast(data.message || "Saved.");
            }
        } catch (error) {
            R.lineError = "Could not reach the server. Check the connection and try again.";
        }
        R.lineSaving = false;
        core.render();
    }

    function rememberBand(on) {
        try {
            window.localStorage.setItem(BAND_CHOICE_KEY, on ? "1" : "0");
        } catch (error) {
            // Private browsing: the choice is just not remembered.
        }
    }

    function rememberedBand() {
        try {
            return window.localStorage.getItem(BAND_CHOICE_KEY) !== "0";
        } catch (error) {
            return true;
        }
    }

    /* ---------- Surviving a reload ---------- */

    function schedulePersist() {
        if (R.persistTimer) {
            return;
        }
        R.persistTimer = window.setTimeout(function () {
            R.persistTimer = null;
            persistDraft();
        }, 1500);
    }

    function persistDraft() {
        let saved = null;
        if (R.recorder) {
            saved = { view: "recording", officeCode: R.recOffice, recording: R.recorder.snapshot() };
        } else if (R.drawing) {
            saved = { view: "drawing", drawing: R.drawing };
        } else if (R.draft) {
            saved = { view: "review", draft: R.draft };
        }
        try {
            if (saved) {
                saved.savedAt = Date.now();
                window.localStorage.setItem(DRAFT_KEY, JSON.stringify(saved));
            }
        } catch (error) {
            // Private browsing or full storage: the route still works, it just cannot survive a reload.
        }
    }

    function clearDraft() {
        if (R.persistTimer) {
            window.clearTimeout(R.persistTimer);
            R.persistTimer = null;
        }
        try {
            window.localStorage.removeItem(DRAFT_KEY);
        } catch (error) {
            // Nothing stored.
        }
    }

    function readDraft() {
        try {
            const saved = JSON.parse(window.localStorage.getItem(DRAFT_KEY) || "null");
            if (saved && saved.savedAt && Date.now() - saved.savedAt < DRAFT_MAX_AGE_MS
                && (saved.view === "recording" || (saved.view === "drawing" && saved.drawing) || (saved.view === "review" && saved.draft))) {
                return saved;
            }
        } catch (error) {
            // Unreadable draft.
        }
        clearDraft();
        return null;
    }

    function resumeHtml() {
        const saved = R.resume;
        if (!saved || busy() || R.draft) {
            return "";
        }
        let code = "";
        let detail = "";
        if (saved.view === "recording") {
            code = saved.officeCode;
            const points = (saved.recording && saved.recording.points) || [];
            detail = "A recording with " + plural(points.length, "point", "points") + " (" + formatDistance(CampusGps.pathLength(points)) + ")";
        } else if (saved.view === "drawing") {
            code = saved.drawing.officeCode;
            detail = "A drawing with " + plural(saved.drawing.points.length, "point", "points");
        } else {
            code = saved.draft.officeCode;
            detail = "A route waiting to be saved";
        }
        return '<div class="ce-resume" role="status"><b>Unfinished route</b>'
            + "<span>" + esc(detail) + " to " + esc(targetName(code)) + ".</span>"
            + '<div class="ce-actions"><button class="ofc-btn is-small is-primary" type="button" data-act="resume-continue">Continue</button>'
            + '<button class="ofc-btn is-small is-quiet" type="button" data-act="resume-discard">Discard</button></div></div>';
    }

    function resume() {
        const saved = R.resume;
        R.resume = null;
        if (!saved) {
            return;
        }
        if (saved.view === "recording") {
            startRecording(saved.officeCode, saved);
        } else if (saved.view === "drawing") {
            startDrawing(saved.drawing);
            if (R.drawing) {
                // Ask before dropping what was drawn before the reload.
                R.drawing.original = saved.drawing.original || "[]";
            }
        } else {
            openReview(saved.draft);
        }
    }

    /* ---------- Plugging into the editor ---------- */

    function busy() {
        if (R.recorder) {
            return "Finish or cancel the recording first.";
        }
        if (R.drawing) {
            return "Finish or cancel the route you are drawing first (the bar on the map).";
        }
        return "";
    }

    function findRoute(id) {
        return R.list.find(function (route) { return route.id === Number(id); }) || null;
    }

    CampusSetup.register({
        screens: {
            settings: settingsHtml,
            review: reviewHtml,
            record: recordHtml,
        },
        actions: {
            "route-record": function () {
                if (S.code) {
                    startRecording(S.code, null);
                }
            },
            "route-draw": function () {
                if (S.code) {
                    startDrawing({ officeCode: S.code });
                }
            },
            // A crossing between the sites, from the Gates screen.
            "link-record": function () {
                startRecording("", null);
            },
            "link-draw": function () {
                startDrawing({ officeCode: "", link: true });
            },
            "draw-undo": function () {
                if (R.drawing && R.drawing.points.length) {
                    R.drawing.points.pop();
                    drawingChanged();
                }
            },
            "draw-reverse": function () {
                if (R.drawing && R.drawing.points.length > 1) {
                    R.drawing.points.reverse();
                    // The old start no longer applies; the check suggests one for the new first point.
                    R.drawing.startLabel = null;
                    drawingChanged();
                    core.toast("Reversed: the route now starts at the green point and ends at the blue one.");
                }
            },
            "draw-cancel": cancelDrawing,
            "draw-done": finishDrawing,
            "route-save": saveReview,
            "route-adjust": adjustReview,
            "route-discard": discardReview,
            "rec-pause": function () {
                if (!R.recorder) {
                    return;
                }
                if (R.recorder.status().state === "paused") {
                    R.recorder.resume();
                } else {
                    R.recorder.pause();
                }
            },
            "rec-undo": function () {
                if (R.recorder) {
                    const removed = R.recorder.undo(10);
                    core.toast(removed > 0 ? "Went back " + Math.round(removed) + " m. Walk back to the path and go on from there." : "Nothing to undo yet.");
                }
            },
            "rec-finish": finishRecording,
            "rec-cancel": async function () {
                if (!R.recorder) {
                    return;
                }
                if (R.recorder.status().points.length > 1 && !(await AppDialog.confirm({
                    title: "Cancel the recording?",
                    message: "The way you walked so far is not kept.",
                    confirmLabel: "Cancel recording",
                    cancelLabel: "Keep recording",
                    danger: true,
                }))) {
                    return;
                }
                endRecording();
            },
            "line-reset": function () {
                R.lineDraft = { snap_meters: Number(R.limits.snap_default), weak_gps_meters: Number(R.limits.weak_gps_default) };
                R.lineError = "";
                core.render();
            },
            "line-cancel": function () {
                R.lineDraft = null;
                R.lineError = "";
                core.render();
            },
            "line-save": saveLine,
            "resume-continue": resume,
            "resume-discard": function () {
                R.resume = null;
                clearDraft();
                core.render();
            },
        },
        click: function (target) {
            const data = target.dataset;
            if (data.routeEdit) {
                const route = findRoute(data.routeEdit);
                if (route) {
                    editRoute(route);
                }
            } else if (data.routeDelete) {
                const route = findRoute(data.routeDelete);
                if (route) {
                    deleteRoute(route);
                }
            } else if (data.routeShow) {
                const route = findRoute(data.routeShow);
                if (route) {
                    R.shownId = route.id;
                    core.render();
                    map().fitBounds(L.latLngBounds(route.points), { padding: [40, 40], maxZoom: 20 });
                }
            }
        },
        input: function (target) {
            if (target.id === "ceSnap" || target.id === "ceWeak") {
                setLineValue(target.id === "ceSnap" ? "snap" : "weak", target.value);
            } else if (target.id === "ceRouteName" && R.draft) {
                R.draft.name = target.value;
                R.draft.autoName = false;
                schedulePersist();
            } else if (target.id === "ceRouteStart" && R.draft) {
                R.draft.startLabel = target.value;
                R.draft.autoStart = false;
                if (R.draft.autoName) {
                    R.draft.name = defaultRouteName(R.draft, target.value.trim());
                    el("ceRouteName").value = R.draft.name;
                }
                schedulePersist();
            }
        },
        change: function (target) {
            if (target.id === "ceBand") {
                R.showBand = target.checked;
                rememberBand(R.showBand);
                core.drawMap();
            } else if (target.id === "ceClean" && R.draft) {
                R.draft.clean = target.checked;
                core.renderPanel();
                drawWork(core.layers.work);
                schedulePersist();
            } else if (target.id === "ceMovePin" && R.draft) {
                R.draft.movePin = target.checked;
                schedulePersist();
            } else if ((target.id === "ceLinkStart" || target.id === "ceLinkEnd") && R.draft) {
                if (target.id === "ceLinkStart") {
                    R.draft.startLabel = target.value;
                    R.draft.autoStart = false;
                } else {
                    R.draft.endLabel = target.value;
                }
                if (R.draft.autoName) {
                    R.draft.name = defaultRouteName(R.draft, String(R.draft.startLabel || ""));
                }
                core.renderPanel();
                schedulePersist();
            }
        },
        draw: draw,
        mapClick: function (point) {
            if (S.mode && S.mode.kind === "draw" && R.drawing) {
                R.drawing.points.push(point);
                drawingChanged();
            }
        },
        banner: function (mode) {
            if (mode.kind === "draw" && R.drawing) {
                const points = R.drawing.points;
                return core.bannerText("Click along the walkway to " + targetName(R.drawing.officeCode),
                    (R.drawing.officeCode ? "Start at a gate." : "Start at a gate of one site, end at a gate of the other.")
                        + " Drag a point to move it, click a point to remove it, click the line to add one.")
                    + core.bannerTools('<span class="ce-banner-count">' + plural(points.length, "point", "points") + " · " + formatDistance(CampusGps.pathLength(points)) + "</span>"
                        + '<button class="ofc-btn is-small is-quiet" type="button" data-act="draw-undo"' + (points.length ? "" : " disabled") + ">Undo</button>"
                        + '<button class="ofc-btn is-small is-quiet" type="button" data-act="draw-reverse"' + (points.length > 1 ? "" : " disabled") + ">Reverse</button>"
                        + '<button class="ofc-btn is-small is-quiet" type="button" data-act="draw-cancel">Cancel</button>'
                        + '<button class="ofc-btn is-small is-primary" type="button" data-act="draw-done"' + (points.length > 1 ? "" : " disabled") + ">Done</button>");
            }
            if (mode.kind === "record" && R.recorder) {
                const status = R.rec;
                const paused = Boolean(status && status.state === "paused");
                return core.bannerText((paused ? "Paused · " : "Recording · ") + (R.recOffice ? core.officeName(R.recOffice) : "crossing"),
                    status ? formatElapsed(status.elapsed) + " · " + formatDistance(status.distance)
                        + (status.current ? " · GPS ±" + Math.round(status.current.accuracy) + " m" : " · waiting for GPS") : "Waiting for GPS…");
            }
            return "";
        },
        escape: function (mode) {
            if (mode.kind === "draw") {
                cancelDrawing();
                return true;
            }
            return false;
        },
        busy: busy,
        canLeave: async function () {
            if (R.recorder) {
                core.toast("Finish or cancel the recording first.", "error");
                return false;
            }
            if (R.drawing) {
                if (drawingEdited() && R.drawing.points.length > 1 && !(await AppDialog.confirm({
                    title: R.drawing.editingId ? "Stop changing the route?" : "Stop drawing?",
                    message: R.drawing.editingId ? "The route stays as it was." : "The points you placed are not kept.",
                    confirmLabel: R.drawing.editingId ? "Stop changing" : "Stop drawing",
                    cancelLabel: "Keep drawing",
                    danger: true,
                }))) {
                    return false;
                }
                endDrawing();
            }
            if (R.draft) {
                if (!(await confirmDiscardReview())) {
                    return false;
                }
                R.draft = null;
                clearDraft();
            }
            if (S.screen === "settings" && lineChanged()) {
                R.lineDraft = null;
            }
            R.shownId = null;
            return true;
        },
        routeStep: routeStep,
        routeCount: function (code) {
            return routesFor(code).length;
        },
        /** The saved routes, for Try a trip (campus_trip.js). */
        routes: function () {
            return R.list;
        },
        routePoints: function (code) {
            return routesFor(code).reduce(function (all, route) { return all.concat(route.points || []); }, []);
        },
        crossingsHtml: crossingsHtml,
        /** Routes and crossings that start or end at a gate: a walkway reaches it. */
        routesTouching: function (gate, radius) {
            const at = [gate.latitude, gate.longitude];
            const name = gate.name.toLowerCase();
            return R.list.filter(function (route) {
                const points = route.points || [];
                const first = points[0];
                const last = points[points.length - 1];
                return (first && CampusGps.distanceMeters(first, at) <= radius) || (last && CampusGps.distanceMeters(last, at) <= radius)
                    || String(route.start_label || "").toLowerCase() === name || String(route.end_label || "").toLowerCase() === name;
            }).length;
        },
        routesStartingAt: function (gate, radius) {
            return R.list.filter(function (route) {
                const first = route.points && route.points[0];
                return (first && CampusGps.distanceMeters(first, [gate.latitude, gate.longitude]) <= radius)
                    || String(route.start_label || "").toLowerCase() === gate.name.toLowerCase();
            }).length;
        },
        settingsSummary: function () {
            return R.loaded && !R.unavailable ? "Kept on the line within " + R.line.snap_meters + " m, " + R.line.weak_gps_meters + " m with weak GPS" : null;
        },
        overviewTop: resumeHtml,
        panel: renderRecordStats,
        mapDragStart: function () {
            R.followPausedUntil = Date.now() + 15000;
        },
        start: function () {
            R.showBand = rememberedBand();
            R.resume = readDraft();
            loadRoutes();
        },
    });

    window.addEventListener("beforeunload", function (event) {
        if (R.recorder || R.drawing || R.draft) {
            persistDraft();
            event.preventDefault();
            event.returnValue = "";
        }
    });
})();
