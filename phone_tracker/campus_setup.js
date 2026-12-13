// Admin › Campus map editor (redesigned 2026-12-11, "Concept A"). The map fills the window beside
// one panel. The panel goes from the campus overview (boundary, gates, and every office with what
// it still needs) to one office's three steps: its pin at the door, its walking routes, and its
// directions inside the building. A click on the map does nothing until a button says what it is
// for; a bar on the map then says what the next click does, and Esc stops. Boundary, gates and
// pins are saved together (Save map, in the yellow bar that lists what changed); routes and inside
// directions are saved on their own, as before.
//
// This file is the editor itself: the map, the overview, an office's pin, the boundary and the
// gates. Walking routes (campus_routes_editor.js) and directions inside the building
// (campus_inside_editor.js) plug into it through window.CampusSetup.register().
(function () {
    "use strict";

    /** Used until the Department Directory answers (office_directory.php). */
    const FALLBACK_OFFICES = [
        ["IT", "IT Department"], ["IS", "IS Department"], ["CS", "CS Department"],
        ["DEANS", "Dean's Office"], ["TECH_SUPPORT", "Tech Support"],
    ];
    const PALETTE = ["#d9480f", "#7048e8", "#0b7285", "#c2255c", "#5c940d", "#e67700", "#1864ab", "#862e9c"];
    /** Every office and gate name shows on the map from this zoom in. */
    const LABEL_ZOOM = 19;
    /** A route that starts this close to a gate is said to start at that gate. */
    const START_GATE_RADIUS = 40;
    /** How far outside the boundary a gate may be (CAMPUS_GATE_TOLERANCE_METERS in admin_save_campus_map.php). */
    const GATE_TOLERANCE = 40;
    /** The admin's last choice of Map or Satellite, kept in this browser only. */
    const BASE_CHOICE_KEY = "isatu.campusMapBase";
    /** Pictures that fail in a row before the switch goes back to Map (a wrong or expired key). */
    const SATELLITE_MAX_ERRORS = 4;
    /** Where the editor stacks the map above the panel (matches style.css). */
    const SMALL_SCREEN = "(max-width: 1050px)";
    /** The map's layers, bottom to top. */
    const LAYER_NAMES = ["band", "outline", "routes", "work", "trip", "edit", "gates", "pins", "gps"];

    const svg = function (path) {
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
    };
    const ICON = {
        check: svg("m5 12.5 4.5 4.5L19 7.5"),
        dash: svg("M7 12h10"),
        chev: '<svg class="ce-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
        back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>',
        outline: svg("M4 7 12 3l8 4v10l-8 4-8-4z"),
        gate: svg("M4 21V8l8-5 8 5v13M9 21v-7h6v7"),
        sliders: svg("M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4"),
        pinBtn: '<svg class="ce-btn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/></svg>',
        gpsBtn: '<svg class="ce-btn-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7.5"/></svg>',
        walkBtn: '<svg class="ce-btn-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="13" cy="4.5" r="1.8"/><path d="m9 21 2.5-6.5L14 17v4M7 12l2.5-4.5 4 1 2.5 3.5M11.5 14.5 13 9"/></svg>',
        drawBtn: '<svg class="ce-btn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19c3-1 4-7 8-7s4 4 8 2"/><circle cx="4" cy="19" r="1.6"/><circle cx="20" cy="14" r="1.6"/></svg>',
        doorBtn: '<svg class="ce-btn-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4h11v17M3 21h18M13 12.5v.5"/></svg>',
        search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
    };

    const S = {
        started: false,
        loaded: false,
        loading: false,
        loadError: "",
        updatedAt: "",
        boundary: [],
        // Gates: { id, name, latitude, longitude, placed_by: "map"|"gps", accuracy_meters,
        // use: "both"|"in"|"out", site: "Old Site" or "" } (GATE_TYPES.md).
        gates: [],
        // Office pins: code -> { latitude, longitude, placed_by, accuracy_meters }.
        pins: {},
        // The site each office is on: code -> "Old Site" (one of the gates' sites).
        officeSites: {},
        // Whether the server keeps gate types and sites (gate_types_migration.sql).
        gateTypes: false,
        // The boundary, gates, pins and office sites as last saved, for Discard and for telling what changed.
        saved: { boundary: [], gates: [], pins: {}, officeSites: {} },
        changes: [],
        saveError: "",
        saving: false,
        // The Department Directory: { code, name, active, location }.
        offices: FALLBACK_OFFICES.map(function (pair) {
            return { code: pair[0], name: pair[1], active: true, location: "" };
        }),
        screen: "overview",
        code: null,
        // What a click on the map does now: null, or { kind: "pin"|"corners"|"gate"|"gate-name"|... }.
        mode: null,
        filter: "all",
        query: "",
        hot: null,
        renaming: null,
        gateError: "",
        // Finding where the admin stands: { target, sampler, latest, good, needed, estimate, centered }.
        gps: null,
        nextGateId: 1,
        satellite: null,
        satelliteLayer: null,
        satelliteOn: false,
        satelliteLoaded: false,
        satelliteErrors: 0,
        expand: null,
    };
    let map = null;
    const layers = {};
    const markers = {};
    const modules = [];
    const screens = {};
    const actions = {};

    /* ---------- Small helpers ---------- */

    function el(id) {
        return document.getElementById(id);
    }

    function esc(text) {
        return String(text === null || text === undefined ? "" : text).replace(/[&<>"']/g, function (character) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
        });
    }

    function plural(count, one, many) {
        return count + " " + (count === 1 ? one : many);
    }

    function copy(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function distance(a, b) {
        return CampusGps.distanceMeters(a, b);
    }

    /** Meters from `point` to the segment a–b. */
    function segmentMeters(point, a, b) {
        const latitude = point[0] * Math.PI / 180;
        const kx = 111320 * Math.cos(latitude);
        const ky = 110540;
        const ax = (a[1] - point[1]) * kx;
        const ay = (a[0] - point[0]) * ky;
        const bx = (b[1] - point[1]) * kx;
        const by = (b[0] - point[0]) * ky;
        const dx = bx - ax;
        const dy = by - ay;
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared)) : 0;
        return Math.hypot(ax + t * dx, ay + t * dy);
    }

    function inBoundary(point) {
        const ring = S.boundary;
        if (ring.length < 3) {
            return true;
        }
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const a = ring[i];
            const b = ring[j];
            if ((a[0] > point[0]) !== (b[0] > point[0])
                && point[1] < (b[1] - a[1]) * (point[0] - a[0]) / (b[0] - a[0]) + a[1]) {
                inside = !inside;
            }
        }
        return inside;
    }

    /** How far outside the boundary a point is (0 inside it, or with no boundary yet). */
    function metersOutside(point) {
        const ring = S.boundary;
        if (ring.length < 3 || inBoundary(point)) {
            return 0;
        }
        let nearest = Infinity;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            nearest = Math.min(nearest, segmentMeters(point, ring[j], ring[i]));
        }
        return nearest;
    }

    function nearestGate(point) {
        let best = null;
        S.gates.forEach(function (gate) {
            const meters = distance(point, [gate.latitude, gate.longitude]);
            if (!best || meters < best.distance) {
                best = { name: gate.name, distance: meters };
            }
        });
        return best;
    }

    function officeColor(code) {
        let hash = 0;
        for (const character of String(code)) {
            hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
        }
        return PALETTE[hash % PALETTE.length];
    }

    function office(code) {
        return S.offices.find(function (item) { return item.code === code; }) || null;
    }

    function officeName(code) {
        const item = office(code);
        return item ? item.name : String(code || "");
    }

    /** The first answer a module gives (routes and inside directions plug in here). */
    function hook(name) {
        const args = Array.prototype.slice.call(arguments, 1);
        for (const module of modules) {
            if (typeof module[name] === "function") {
                return module[name].apply(null, args);
            }
        }
        return undefined;
    }

    /** Every module's answer, in the order they registered. */
    function hookAll(name) {
        const args = Array.prototype.slice.call(arguments, 1);
        return modules.filter(function (module) { return typeof module[name] === "function"; }).map(function (module) {
            return module[name].apply(null, args);
        });
    }

    function routeCount(code) {
        return Number(hook("routeCount", code)) || 0;
    }

    function status(code) {
        const pin = Boolean(S.pins[code]);
        const route = routeCount(code) > 0;
        const inside = Boolean(hook("insideReady", code));
        return { pin: pin, route: route, inside: inside, done: (pin ? 1 : 0) + (route ? 1 : 0) + (inside ? 1 : 0) };
    }

    /** Active offices, and archived ones that still have a pin or a route on the map. */
    function listedOffices() {
        return S.offices.filter(function (item) {
            return item.active || S.pins[item.code] || routeCount(item.code) > 0;
        });
    }

    /** Least ready first, so what still needs doing is at the top; archived ones last. */
    function sortedOffices() {
        return listedOffices().slice().sort(function (a, b) {
            return (a.active === b.active ? 0 : (a.active ? -1 : 1))
                || status(a.code).done - status(b.code).done
                || a.name.localeCompare(b.name);
        });
    }

    function nextNotReady(afterCode) {
        return sortedOffices().find(function (item) {
            return item.active && item.code !== afterCode && status(item.code).done < 3;
        }) || null;
    }

    function shortDate(text) {
        const date = new Date(String(text || "").replace(" ", "T"));
        return isNaN(date.getTime()) ? "" : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    }

    /** The Admin page's own message at the bottom of the screen (admin.js). */
    function toast(text, kind) {
        if (typeof window.AdminToast === "function") {
            window.AdminToast(text, kind === "error" ? "error" : "success");
        }
    }

    function focusSoon(id) {
        window.setTimeout(function () {
            const input = el(id);
            if (input) {
                input.focus();
                if (input.select && input.type !== "range") {
                    input.select();
                }
            }
        }, 30);
    }

    /* ---------- The Department Directory ---------- */

    // Departments come from the directory, so new ones can get a pin. The list above stays if
    // the directory cannot be loaded.
    async function loadOffices() {
        try {
            const response = await fetch("office_directory.php?all=1", { credentials: "same-origin", cache: "no-store" });
            const data = await response.json();
            if (!data || !data.success || !Array.isArray(data.offices) || !data.offices.length) {
                return;
            }
            S.offices = data.offices.map(function (item) {
                return { code: String(item.code), name: String(item.name), active: Boolean(item.is_active), location: String(item.location || "") };
            });
            render();
        } catch (error) {
            // Keep the list we have.
        }
    }

    /* ---------- The boundary, gates and pins: loading, unsaved changes, saving ---------- */

    function placement(item) {
        return {
            placed_by: item && item.placed_by === "gps" ? "gps" : "map",
            accuracy_meters: item && item.accuracy_meters !== null && item.accuracy_meters !== undefined ? Number(item.accuracy_meters) : null,
        };
    }

    function applyCampus(campus) {
        S.boundary = campus && Array.isArray(campus.boundary) ? campus.boundary.map(function (point) {
            return [Number(point[0]), Number(point[1])];
        }) : [];
        S.gates = (campus && Array.isArray(campus.gates) ? campus.gates : []).map(function (gate) {
            return Object.assign({
                id: "g" + S.nextGateId++,
                name: String(gate.name),
                latitude: Number(gate.latitude),
                longitude: Number(gate.longitude),
                use: ["in", "out"].indexOf(gate.use) === -1 ? "both" : gate.use,
                site: String(gate.site || ""),
            }, placement(gate));
        });
        S.gateTypes = Boolean(campus && campus.gates_have_types);
        S.officeSites = Object.assign({}, campus && campus.office_sites && !Array.isArray(campus.office_sites) ? campus.office_sites : {});
        S.pins = {};
        (campus && Array.isArray(campus.offices) ? campus.offices : []).forEach(function (item) {
            S.pins[item.code] = Object.assign({ latitude: Number(item.latitude), longitude: Number(item.longitude) }, placement(item));
        });
        S.updatedAt = campus && campus.updated_at ? String(campus.updated_at) : "";
        S.saved = copy({ boundary: S.boundary, gates: S.gates, pins: S.pins, officeSites: S.officeSites });
        S.changes = [];
        S.saveError = "";
        S.loaded = true;
        S.loadError = "";
    }

    async function fetchCampus() {
        let data = null;
        try {
            const response = await fetch("campus_map.php", { credentials: "same-origin", cache: "no-store" });
            data = await response.json();
        } catch (error) {
            throw new Error("The campus map could not be loaded. Check the connection, then try again.");
        }
        if (!data || !data.success) {
            throw new Error((data && data.message) || "The campus map could not be loaded.");
        }
        return data.campus || null;
    }

    async function loadCampus() {
        if (S.loading) {
            return;
        }
        S.loading = true;
        S.loadError = "";
        render();
        try {
            const campus = await fetchCampus();
            applyCampus(campus);
            setUpSatellite(campus && campus.satellite);
            const bounds = CampusMap.boundaryBounds(campus);
            if (bounds) {
                map.fitBounds(bounds, { padding: [30, 30] });
            }
        } catch (error) {
            S.loadError = error.message;
        }
        S.loading = false;
        render();
        if (S.loaded) {
            hookAll("ready");
            frameMap();
        }
    }

    function sameAs(a, b) {
        return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
    }

    /** Notes an unsaved change for the yellow bar; changes that were undone drop out of it. */
    function change(key, label) {
        const existing = S.changes.find(function (item) { return item.key === key; });
        if (existing) {
            existing.label = label;
        } else {
            S.changes.push({ key: key, label: label });
        }
        S.saveError = "";
        S.changes = S.changes.filter(function (item) {
            if (item.key === "boundary") {
                return !sameAs(S.boundary, S.saved.boundary);
            }
            if (item.key.indexOf("pin:") === 0) {
                const code = item.key.slice(4);
                return !sameAs(S.pins[code], S.saved.pins[code]);
            }
            if (item.key.indexOf("site:") === 0) {
                const code = item.key.slice(5);
                return (S.officeSites[code] || "") !== (S.saved.officeSites[code] || "");
            }
            if (item.key.indexOf("gate:") === 0) {
                const id = item.key.slice(5);
                const find = function (list) { return list.find(function (gate) { return gate.id === id; }); };
                return !sameAs(find(S.gates), find(S.saved.gates));
            }
            return true;
        });
    }

    function isDirty() {
        return S.changes.length > 0;
    }

    /** "Pin placed" until the map is saved with it, "Pin moved" after that. */
    function pinChange(code) {
        change("pin:" + code, (S.saved.pins[code] ? "Pin moved: " : "Pin placed: ") + officeName(code));
    }

    /** A gate that is not saved yet stays "Gate added" in the bar, however often it is moved or renamed. */
    function gateChange(gate, verb) {
        const saved = S.saved.gates.some(function (item) { return item.id === gate.id; });
        change("gate:" + gate.id, (saved ? verb : "Gate added") + ": " + gate.name);
    }

    function renderSavebar() {
        const bar = el("ceSavebar");
        const count = S.changes.length;
        bar.hidden = count === 0;
        el("ceSaveCount").textContent = plural(count, "unsaved change", "unsaved changes");
        const list = el("ceSaveList");
        list.textContent = S.saveError || S.changes.map(function (item) { return item.label; }).join(" · ");
        list.title = list.textContent;
        list.classList.toggle("is-error", Boolean(S.saveError));
        // A refused save: its reason takes the whole bar, the buttons go under it.
        bar.classList.toggle("is-error", Boolean(S.saveError));
        el("ceSaveBtn").disabled = S.saving;
        el("ceSaveBtn").textContent = S.saving ? "Saving…" : "Save map";
        el("ceDiscardBtn").disabled = S.saving;
    }

    function savePayload() {
        return {
            boundary: S.boundary,
            gates: S.gates.map(function (gate) {
                return {
                    name: gate.name, latitude: gate.latitude, longitude: gate.longitude, placed_by: gate.placed_by, accuracy_meters: gate.accuracy_meters,
                    use: gate.use, site: gate.site,
                };
            }),
            // Only sites a gate still has: an office on a site no gate names any more loses it.
            office_sites: Object.keys(S.officeSites).reduce(function (all, code) {
                const site = S.officeSites[code];
                if (site && siteNames().some(function (name) { return name.toLowerCase() === site.toLowerCase(); })) {
                    all[code] = site;
                }
                return all;
            }, {}),
            offices: Object.keys(S.pins).map(function (code) {
                const pin = S.pins[code];
                return { code: code, latitude: pin.latitude, longitude: pin.longitude, placed_by: pin.placed_by, accuracy_meters: pin.accuracy_meters };
            }),
        };
    }

    /** Saves the boundary, gates and pins together (admin_save_campus_map.php). Resolves true when saved. */
    async function saveMap() {
        if (S.saving) {
            return false;
        }
        if (S.boundary.length < 3) {
            S.saveError = "Draw the campus boundary with at least 3 corners before saving.";
            renderSavebar();
            toast(S.saveError, "error");
            go("boundary");
            return false;
        }
        S.saving = true;
        S.saveError = "";
        renderSavebar();
        let saved = false;
        try {
            const response = await fetch("admin_save_campus_map.php", {
                method: "POST",
                credentials: "same-origin",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(savePayload()),
            });
            const data = await response.json();
            if (!data || !data.success) {
                S.saveError = (data && data.message) || "Could not save the campus map.";
            } else {
                applyCampus(data.campus);
                saved = true;
            }
        } catch (error) {
            S.saveError = "Could not reach the server. Your changes are still here; try Save map again.";
        }
        S.saving = false;
        render();
        if (saved) {
            toast("Campus map saved. Maps and route analytics now use it.");
            document.dispatchEvent(new CustomEvent("campus:updated"));
        } else {
            toast(S.saveError, "error");
        }
        return saved;
    }

    async function discardMap() {
        const count = S.changes.length;
        if (!count || S.saving || !(await AppDialog.confirm({
            title: "Discard " + plural(count, "change", "changes") + "?",
            message: S.changes.map(function (item) { return item.label; }).join(" · ") + "\n\nThe map goes back to how it was last saved.",
            confirmLabel: "Discard",
            danger: true,
        }))) {
            return;
        }
        const saved = copy(S.saved);
        S.boundary = saved.boundary;
        S.gates = saved.gates;
        S.pins = saved.pins;
        S.officeSites = saved.officeSites;
        S.changes = [];
        S.saveError = "";
        S.renaming = null;
        if (!busyReason()) {
            stopMode();
        }
        render();
        toast("Changes discarded.");
    }

    /** Puts an office's pin somewhere (the routes editor uses this when a route is saved). */
    function setOfficePin(code, point, accuracy) {
        const gps = accuracy !== null && accuracy !== undefined;
        S.pins[code] = { latitude: point[0], longitude: point[1], placed_by: gps ? "gps" : "map", accuracy_meters: gps ? Math.round(accuracy * 10) / 10 : null };
        pinChange(code);
    }

    /* ---------- Map or Satellite ---------- */

    function rememberBase(choice) {
        try {
            window.localStorage.setItem(BASE_CHOICE_KEY, choice);
        } catch (error) {
            // Private browsing: the choice is just not remembered.
        }
    }

    function rememberedBase() {
        try {
            return window.localStorage.getItem(BASE_CHOICE_KEY) || "map";
        } catch (error) {
            return "map";
        }
    }

    /** Esri's credit for the pictures: "Powered by Esri", then the sources the service names. */
    function satelliteCredit(sources) {
        return 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> | ' + esc(sources);
    }

    function satelliteLayer() {
        if (S.satelliteLayer) {
            return S.satelliteLayer;
        }
        const config = S.satellite;
        // Between the street map (tilePane) and the boundary, pins, and routes (overlayPane).
        if (!map.getPane("campusSatellite")) {
            map.createPane("campusSatellite").style.zIndex = "250";
        }
        const layer = L.tileLayer(config.tile_url, {
            pane: "campusSatellite",
            maxNativeZoom: Number(config.max_native_zoom) || 18,
            maxZoom: map.getMaxZoom(),
            attribution: satelliteCredit(config.attribution),
        });
        layer.on("tileload", function () {
            S.satelliteLoaded = true;
            S.satelliteErrors = 0;
        });
        layer.on("tileerror", function () {
            S.satelliteErrors += 1;
            if (!S.satelliteLoaded && S.satelliteErrors >= SATELLITE_MAX_ERRORS && S.satelliteOn) {
                showSatellite(false, false);
                toast("The satellite pictures could not load. Esri's key may be wrong or expired (DEPLOYMENT.md, ISATU_ESRI_API_KEY).", "error");
            }
        });
        // The sources change over time (the service names them), so ask for the current ones.
        fetch(config.service_url + "?f=json&token=" + encodeURIComponent(config.token), { cache: "no-store" })
            .then(function (response) { return response.json(); })
            .then(function (data) {
                if (data && typeof data.copyrightText === "string" && data.copyrightText.trim() && map.attributionControl) {
                    map.attributionControl.removeAttribution(layer.getAttribution());
                    layer.options.attribution = satelliteCredit(data.copyrightText.trim());
                    if (map.hasLayer(layer)) {
                        map.attributionControl.addAttribution(layer.getAttribution());
                    }
                }
            })
            .catch(function () {
                // Keep the credit the server sent.
            });
        S.satelliteLayer = layer;
        return layer;
    }

    function showSatellite(on, remember) {
        if (!S.satellite || !map) {
            return;
        }
        S.satelliteOn = Boolean(on);
        if (on) {
            S.satelliteErrors = 0;
            satelliteLayer().addTo(map);
        } else if (S.satelliteLayer && map.hasLayer(S.satelliteLayer)) {
            map.removeLayer(S.satelliteLayer);
        }
        document.querySelectorAll("#ceMap .campus-map-type [data-base]").forEach(function (button) {
            const active = (button.getAttribute("data-base") === "satellite") === S.satelliteOn;
            button.classList.toggle("is-on", active);
            button.setAttribute("aria-pressed", String(active));
        });
        if (remember !== false) {
            rememberBase(S.satelliteOn ? "satellite" : "map");
        }
        // The band around routes and the drawing tip follow the pictures.
        render();
    }

    /** Adds Map / Satellite to the map once the server has sent Esri's key; nothing without it. */
    function setUpSatellite(config) {
        S.satellite = config && config.tile_url ? config : null;
        if (!S.satellite || map.campusTypeControl) {
            return;
        }
        const control = L.control({ position: "topright" });
        control.onAdd = function () {
            const box = L.DomUtil.create("div", "campus-map-type");
            box.setAttribute("role", "group");
            box.setAttribute("aria-label", "Map or satellite pictures");
            box.innerHTML = '<button type="button" data-base="map" aria-pressed="true">Map</button>'
                + '<button type="button" data-base="satellite" aria-pressed="false">Satellite</button>';
            L.DomEvent.disableClickPropagation(box);
            box.querySelectorAll("[data-base]").forEach(function (button) {
                button.addEventListener("click", function () {
                    showSatellite(button.getAttribute("data-base") === "satellite");
                });
            });
            return box;
        };
        control.addTo(map);
        map.campusTypeControl = control;
        showSatellite(rememberedBase() === "satellite", false);
    }

    /* ---------- Navigation between the panel's screens ---------- */

    /** Why the map's tools are held right now (a route being recorded or drawn), or "". */
    function busyReason() {
        return hook("busy") || "";
    }

    /** Asks the routes and directions editors whether their unsaved work may be left. */
    async function canLeave() {
        for (const module of modules) {
            if (typeof module.canLeave === "function" && !(await module.canLeave())) {
                return false;
            }
        }
        return true;
    }

    async function go(screen, code, options) {
        if (!(await canLeave())) {
            return false;
        }
        stopMode();
        S.screen = screen;
        S.code = code || null;
        S.renaming = null;
        S.gateError = "";
        el("ceScroll").scrollTop = 0;
        render();
        frameMap();
        if (options && options.focus) {
            focusHeading();
        }
        return true;
    }

    function openOffice(code, options) {
        return go("office", code, options);
    }

    /** After a screen change from the keyboard, the new screen's title takes the focus. */
    function focusHeading() {
        const heading = el("ceScroll").querySelector("h2");
        if (heading) {
            heading.setAttribute("tabindex", "-1");
            heading.focus({ preventScroll: true });
        }
    }

    /* ---------- The map ---------- */

    function fit(points, maxZoom) {
        if (!map || !points.length) {
            return;
        }
        if (points.length === 1) {
            map.setView(points[0], Math.max(map.getZoom(), maxZoom || 19));
            return;
        }
        map.fitBounds(L.latLngBounds(points), { padding: [48, 48], maxZoom: maxZoom || 19.5 });
    }

    /** Shows what the open screen is about: the campus, the gates, or one office and its routes. */
    function frameMap() {
        if (!map || !S.loaded) {
            return;
        }
        // A screen of a module (Try a trip) may frame the map itself.
        if (hookAll("frame", S.screen).some(Boolean)) {
            return;
        }
        if (S.screen === "office" && office(S.code)) {
            const points = [];
            const pin = S.pins[S.code];
            if (pin) {
                points.push([pin.latitude, pin.longitude]);
            }
            (hook("routePoints", S.code) || []).forEach(function (point) { points.push(point); });
            fit(points.length ? points : S.boundary, 19.5);
        } else if (S.screen === "gates") {
            fit(S.boundary.concat(S.gates.map(function (gate) { return [gate.latitude, gate.longitude]; })));
        } else if (S.screen === "overview" || S.screen === "boundary") {
            fit(S.boundary);
        }
    }

    function pinIcon(classes) {
        return L.divIcon({ className: "campus-office-pin ce-pin" + classes, html: "<span></span>", iconSize: [18, 18], iconAnchor: [9, 9] });
    }

    function gateIcon(classes) {
        return L.divIcon({ className: "campus-gate-pin ce-pin" + classes, html: "<span></span>", iconSize: [16, 16], iconAnchor: [8, 8] });
    }

    /** In a map mode, a click on a pin counts as a click on the map exactly there (a route can start on a gate). */
    function forwardClick(marker, event) {
        L.DomEvent.stopPropagation(event);
        onMapClick({ latlng: marker.getLatLng(), originalEvent: event.originalEvent });
    }

    function drawMap() {
        if (!map) {
            return;
        }
        Object.keys(layers).forEach(function (name) { layers[name].clearLayers(); });
        Object.keys(markers).forEach(function (key) { delete markers[key]; });
        if (!S.loaded) {
            return;
        }
        const mode = S.mode ? S.mode.kind : null;
        const labelsAll = map.getZoom() >= LABEL_ZOOM;
        const onBoundary = S.screen === "boundary";
        const onGates = S.screen === "gates";
        const onOffice = S.screen === "office";

        // The campus outline; its corners show only while it is being edited.
        if (S.boundary.length >= 3) {
            L.polygon(S.boundary, {
                color: CampusMap.OFFICE_COLOR, weight: onBoundary ? 3 : 2, fillOpacity: onBoundary ? 0.1 : 0.05, interactive: false,
            }).addTo(layers.outline);
        } else if (S.boundary.length === 2) {
            L.polyline(S.boundary, { color: CampusMap.OFFICE_COLOR, weight: 3, interactive: false }).addTo(layers.outline);
        }
        if (mode === "corners") {
            S.boundary.forEach(function (corner, index) {
                const marker = L.marker(corner, {
                    icon: L.divIcon({ className: "campus-vertex-pin", html: "<span></span>", iconSize: [14, 14], iconAnchor: [7, 7] }),
                    draggable: true,
                    keyboard: false,
                    title: "Corner " + (index + 1),
                }).addTo(layers.edit);
                marker.on("dragend", function () {
                    const at = marker.getLatLng();
                    S.boundary[index] = [at.lat, at.lng];
                    change("boundary", "Boundary");
                    render();
                });
                marker.on("click", function (event) {
                    L.DomEvent.stopPropagation(event);
                });
            });
        }

        // Walking routes, the band around them, a route being drawn or recorded.
        hookAll("draw", layers);

        // Gates
        S.gates.forEach(function (gate) {
            const draggable = onGates && !S.mode && !S.gps;
            const marker = L.marker([gate.latitude, gate.longitude], {
                icon: gateIcon((onOffice ? " is-dim" : "") + (draggable ? " is-draggable" : "")),
                draggable: draggable,
                keyboard: false,
                riseOnHover: true,
                title: draggable ? "Drag to move " + gate.name : gate.name,
            }).addTo(layers.gates);
            marker.bindTooltip(esc(gate.name) + (gate.use && gate.use !== "both" ? " · " + gateUseText(gate.use) : ""), {
                permanent: onGates || labelsAll || S.screen === "overview",
                direction: "top",
                offset: [0, -8],
                className: "ce-label is-gate",
            });
            marker.on("click", function (event) {
                if (S.mode) {
                    forwardClick(marker, event);
                } else if (!onGates) {
                    L.DomEvent.stopPropagation(event);
                    go("gates");
                }
            });
            marker.on("dragend", function () {
                const at = marker.getLatLng();
                gate.latitude = at.lat;
                gate.longitude = at.lng;
                gate.placed_by = "map";
                gate.accuracy_meters = null;
                gateChange(gate, "Gate moved");
                render();
            });
        });
        if (mode === "gate-name" && S.mode.point) {
            L.marker(S.mode.point, { icon: gateIcon(" is-hot"), interactive: false, keyboard: false }).addTo(layers.gates)
                .bindTooltip("New gate", { permanent: true, direction: "top", offset: [0, -8], className: "ce-label is-gate" });
        }

        // Office pins
        Object.keys(S.pins).forEach(function (code) {
            const pin = S.pins[code];
            const selected = onOffice && S.code === code;
            const dim = (onOffice && !selected) || onBoundary || onGates;
            const draggable = selected && !S.mode && !S.gps;
            const marker = L.marker([pin.latitude, pin.longitude], {
                icon: pinIcon((selected ? " is-selected" : "") + (dim ? " is-dim" : "") + (S.hot === code ? " is-hot" : "") + (draggable ? " is-draggable" : "")),
                draggable: draggable,
                keyboard: false,
                riseOnHover: true,
                zIndexOffset: selected ? 500 : 0,
                title: draggable ? "Drag to move the pin" : officeName(code),
            }).addTo(layers.pins);
            marker.bindTooltip(esc(officeName(code)), {
                permanent: selected || (labelsAll && !dim),
                direction: "top",
                offset: [0, -10],
                className: "ce-label",
            });
            marker.on("click", function (event) {
                if (S.mode) {
                    forwardClick(marker, event);
                } else if (!selected) {
                    L.DomEvent.stopPropagation(event);
                    openOffice(code);
                }
            });
            marker.on("dragend", function () {
                const at = marker.getLatLng();
                S.pins[code] = { latitude: at.lat, longitude: at.lng, placed_by: "map", accuracy_meters: null };
                pinChange(code);
                render();
            });
            markers[code] = marker;
        });

        if (S.gps && S.gps.latest) {
            drawMe(layers.gps, [S.gps.latest.latitude, S.gps.latest.longitude], S.gps.latest.accuracy);
        }
    }

    /** "You are here": a dot with the GPS accuracy around it. */
    function drawMe(layer, point, accuracy) {
        L.circle(point, {
            radius: accuracy || 5, color: "#2563eb", weight: 1, fillColor: "#2563eb", fillOpacity: 0.12, interactive: false,
        }).addTo(layer);
        L.marker(point, {
            icon: L.divIcon({ className: "campus-me-dot", html: "<span></span>", iconSize: [18, 18], iconAnchor: [9, 9] }),
            interactive: false,
            keyboard: false,
        }).addTo(layer);
    }

    /** Lights up an office's pin while its row in the list is under the pointer. */
    function setHot(code) {
        S.hot = code;
        Object.keys(markers).forEach(function (key) {
            const icon = markers[key].getElement && markers[key].getElement();
            if (icon) {
                icon.classList.toggle("is-hot", key === code);
            }
            if (key === code) {
                markers[key].openTooltip();
            } else if (!(S.screen === "office" && S.code === key) && map.getZoom() < LABEL_ZOOM) {
                markers[key].closeTooltip();
            }
        });
    }

    /* ---------- Map modes: what a click on the map does ---------- */

    function setPicking(on) {
        el("ceMap").classList.toggle("is-picking", Boolean(on));
    }

    function stopGps() {
        if (S.gps) {
            const sampler = S.gps.sampler;
            S.gps = null;
            if (sampler) {
                sampler.cancel();
            }
        }
    }

    function stopMode() {
        stopGps();
        S.mode = null;
        setPicking(false);
    }

    /** Starts a map mode, unless a route is being recorded or drawn. Returns whether it started. */
    function startMode(mode) {
        const reason = busyReason();
        if (reason) {
            toast(reason, "error");
            return false;
        }
        stopMode();
        S.mode = mode;
        setPicking(["pin", "corners", "gate"].indexOf(mode.kind) !== -1);
        render();
        return true;
    }

    /** For the routes editor: its own modes (drawing, recording), without the check above. */
    function setMode(mode, picking) {
        stopGps();
        S.mode = mode;
        setPicking(Boolean(picking));
    }

    function onMapClick(event) {
        if (!S.mode || S.gps) {
            return;
        }
        const point = [event.latlng.lat, event.latlng.lng];
        const kind = S.mode.kind;
        if (kind === "pin") {
            placePin(point);
        } else if (kind === "corners") {
            S.boundary.push(point);
            change("boundary", "Boundary");
            render();
        } else if (kind === "gate") {
            S.mode = { kind: "gate-name", point: point, placed_by: "map", accuracy_meters: null, name: "" };
            setPicking(false);
            render();
            focusSoon("ceGateName");
        } else if (kind === "gate-name") {
            S.mode.point = point;
            S.mode.placed_by = "map";
            S.mode.accuracy_meters = null;
            drawMap();
        } else {
            hook("mapClick", point, event);
        }
    }

    function placePin(point) {
        const code = S.mode.code;
        const name = officeName(code);
        const outside = !inBoundary(point);
        S.pins[code] = { latitude: point[0], longitude: point[1], placed_by: "map", accuracy_meters: null };
        pinChange(code);
        // Placing several in a row: the bar names the next office before the next click.
        if (S.mode.queue && S.mode.queue.length) {
            S.mode.code = S.mode.queue.shift();
            S.mode.step += 1;
            render();
            toast((outside ? name + " is outside the campus boundary. " : "Pinned " + name + ". ") + "Next: " + officeName(S.mode.code) + ".", outside ? "error" : "success");
            return;
        }
        const several = S.mode.total > 1;
        stopMode();
        render();
        if (outside) {
            toast("Pin placed, but it is outside the campus boundary. Move it or the boundary before saving.", "error");
        } else if (several) {
            const all = S.offices.every(function (item) { return !item.active || S.pins[item.code]; });
            toast(all ? "Every office has a pin now. Drag any to adjust, then Save map." : "Pins placed. Drag any to adjust, then Save map.");
        } else {
            toast("Pin placed. Drag it to adjust, then Save map.");
        }
    }

    function bannerText(title, sub) {
        return '<div class="ce-banner-text"><b>' + esc(title) + "</b>" + (sub ? "<small>" + esc(sub) + "</small>" : "") + "</div>";
    }

    function bannerTools(html) {
        return '<div class="ce-banner-tools">' + html + "</div>";
    }

    function renderBanner() {
        const banner = el("ceBanner");
        const mode = S.mode ? S.mode.kind : null;
        let html = "";
        if (S.gps) {
            const latest = S.gps.latest;
            html = bannerText("Stand still at " + S.gps.label, latest
                ? "GPS ±" + Math.round(latest.accuracy) + " m now · " + S.gps.good + " of " + S.gps.needed + " accurate readings"
                : "Waiting for GPS…")
                + bannerTools('<button class="ofc-btn is-small is-quiet" type="button" data-act="gps-cancel">Cancel</button>');
        } else if (mode === "pin") {
            const several = S.mode.total > 1;
            html = bannerText("Click the map at the door of " + officeName(S.mode.code),
                (several ? "Pin " + S.mode.step + " of " + S.mode.total + ". " : "") + "Visitors are guided to this spot.")
                + bannerTools((several && S.mode.queue.length ? '<button class="ofc-btn is-small is-quiet" type="button" data-act="pin-skip">Skip</button>' : "")
                    + '<button class="ofc-btn is-small is-quiet" type="button" data-act="mode-cancel">' + (several ? "Stop" : "Cancel") + ' <span class="ce-kbd">Esc</span></button>');
        } else if (mode === "corners") {
            html = bannerText("Click the map to add the next corner", "Go around the campus in order. Drag a corner to move it.")
                + bannerTools('<span class="ce-banner-count">' + plural(S.boundary.length, "corner", "corners") + "</span>"
                    + '<button class="ofc-btn is-small is-quiet" type="button" data-act="corner-undo"' + (S.boundary.length ? "" : " disabled") + ">Undo last corner</button>"
                    + '<button class="ofc-btn is-small is-primary" type="button" data-act="mode-done">Done</button>');
        } else if (mode === "gate") {
            html = bannerText("Click where the gate is", "You name it next, in the panel.")
                + bannerTools('<button class="ofc-btn is-small is-quiet" type="button" data-act="mode-cancel">Cancel <span class="ce-kbd">Esc</span></button>');
        } else if (mode === "gate-name") {
            html = bannerText("Name the new gate", "Type its name in the panel. A click on the map moves it.")
                + bannerTools('<button class="ofc-btn is-small is-quiet" type="button" data-act="mode-cancel">Cancel</button>');
        } else if (mode) {
            // A route being drawn or recorded: the routes editor says what to show.
            html = hook("banner", S.mode) || "";
        }
        banner.innerHTML = html;
        banner.hidden = !html;
    }

    /* ---------- Where the admin stands (GPS) ---------- */

    /** Averages a few GPS readings (CampusGps.samplePosition); target: { kind: "office", code } or { kind: "gate" }. */
    function startGps(target) {
        const reason = CampusGps.unavailableReason() || busyReason();
        if (reason) {
            toast(reason, "error");
            return;
        }
        stopMode();
        const gps = {
            target: target,
            label: target.kind === "office" ? "the door of " + officeName(target.code) : "the gate",
            latest: null,
            good: 0,
            needed: 5,
            estimate: null,
            centered: false,
            sampler: null,
        };
        S.gps = gps;
        gps.sampler = CampusGps.samplePosition({
            onProgress: function (progress) {
                if (S.gps !== gps) {
                    return;
                }
                gps.latest = progress.latest;
                gps.good = progress.good;
                gps.needed = progress.needed;
                gps.estimate = progress.estimate;
                if (!gps.centered) {
                    gps.centered = true;
                    map.setView([progress.latest.latitude, progress.latest.longitude], Math.max(map.getZoom(), 19));
                }
                render();
            },
        });
        gps.sampler.promise.then(function (result) {
            if (S.gps !== gps) {
                return;
            }
            S.gps = null;
            placeFromGps(target, [result.latitude, result.longitude], result.accuracy, result.readings);
        }).catch(function (error) {
            if (S.gps !== gps) {
                return;
            }
            S.gps = null;
            render();
            if (!error || !error.cancelled) {
                toast(CampusGps.errorMessage(error), "error");
            }
        });
        render();
    }

    function placeFromGps(target, point, accuracy, readings) {
        const rounded = Math.round(accuracy * 10) / 10;
        map.setView(point, Math.max(map.getZoom(), 19));
        if (target.kind === "office") {
            S.pins[target.code] = { latitude: point[0], longitude: point[1], placed_by: "gps", accuracy_meters: rounded };
            pinChange(target.code);
            render();
            const outside = !inBoundary(point);
            toast("Pinned where you stand (GPS ±" + Math.round(accuracy) + " m, " + readings + " readings). "
                + (outside ? "It is outside the campus boundary; move it or the boundary before saving." : "Save map to keep it."), outside ? "error" : "success");
        } else {
            S.mode = { kind: "gate-name", point: point, placed_by: "gps", accuracy_meters: rounded, name: "" };
            render();
            focusSoon("ceGateName");
        }
    }

    function gpsCard() {
        const gps = S.gps;
        const percent = Math.min(100, Math.round(gps.good / gps.needed * 100));
        return '<div class="ce-gps" role="status"><b>Stand still at the spot</b>'
            + "<span>" + (gps.latest
                ? "GPS ±" + Math.round(gps.latest.accuracy) + " m now · " + gps.good + " of " + gps.needed + " accurate readings (±8 m or better)"
                : "Waiting for GPS…") + "</span>"
            + '<div class="ce-meter" aria-hidden="true"><i style="width:' + percent + '%"></i></div>'
            + '<div class="ce-actions"><button class="ofc-btn is-small is-primary" type="button" data-act="gps-use"' + (gps.estimate ? "" : " disabled") + ">"
            + (gps.estimate ? "Use this location (±" + Math.round(gps.estimate.accuracy) + " m)" : "Use this location") + "</button>"
            + '<button class="ofc-btn is-small is-quiet" type="button" data-act="gps-cancel">Cancel</button></div></div>';
    }

    /* ---------- The panel ---------- */

    function back(label, screen) {
        return '<button class="ce-back" type="button" data-go="' + screen + '">' + ICON.back + esc(label) + "</button>";
    }

    /** Pin, Route and Inside, done or not, and any chip a part of the editor adds ("Not joined"). */
    function needChips(s, extra) {
        return '<span class="ce-need" aria-hidden="true">'
            + [["Pin", s.pin], ["Route", s.route], ["Inside", s.inside]].map(function (pair) {
                return '<span class="' + (pair[1] ? "is-done" : "") + '">' + (pair[1] ? ICON.check : ICON.dash) + pair[0] + "</span>";
            }).join("") + (extra || "") + "</span>";
    }

    function loadingHtml() {
        if (S.loadError) {
            return '<div class="ce-empty is-error" role="alert"><p>' + esc(S.loadError) + "</p>"
                + '<button class="ofc-btn is-small" type="button" data-act="retry-load">Try again</button></div>';
        }
        return '<p class="ce-empty" role="status">Loading the campus map…</p>';
    }

    function overviewHtml() {
        if (!S.loaded) {
            return '<header class="ce-ph"><h2>Set up the campus</h2></header>' + loadingHtml();
        }
        const active = S.offices.filter(function (item) { return item.active; });
        const total = active.length;
        const ready = active.filter(function (item) { return status(item.code).done === 3; }).length;
        const query = S.query.trim().toLowerCase();
        const list = sortedOffices().filter(function (item) {
            const done = status(item.code).done === 3;
            if (S.filter === "todo" && (done || !item.active)) {
                return false;
            }
            if (S.filter === "ready" && (!done || !item.active)) {
                return false;
            }
            return !query || item.name.toLowerCase().indexOf(query) !== -1;
        });
        const boundaryOk = S.boundary.length >= 3;
        const gatesOk = S.gates.length > 0;
        const unpinned = active.filter(function (item) { return !S.pins[item.code]; }).length;
        const pinning = S.mode && S.mode.kind === "pin" ? S.mode.code : null;
        const saved = shortDate(S.updatedAt);
        const rows = list.map(function (item) {
            const s = status(item.code);
            const missing = [s.pin ? "" : "pin", s.route ? "" : "route", s.inside ? "" : "inside directions"].filter(Boolean);
            const problems = hookAll("officeProblem", item.code).filter(Boolean);
            const label = item.name + (item.active ? "" : " (archived)") + ": " + (missing.length ? "missing " + missing.join(", ") : "ready")
                + (problems.length ? "; " + problems.join("; ") : "");
            return '<li><button class="ce-orow' + (item.code === pinning ? " is-now" : "") + '" type="button" data-office="' + esc(item.code) + '" aria-label="' + esc(label) + '">'
                + '<span class="ce-orow-name">' + esc(item.name) + (item.active ? "" : ' <small class="ce-archived">Archived</small>') + "</span>"
                + ICON.chev + needChips(s, hookAll("officeChip", item.code).join("")) + "</button></li>";
        }).join("");
        const summary = hook("settingsSummary");
        return '<header class="ce-ph"><h2>Set up the campus</h2><p>What visitors are guided by. Click an office, or its pin on the map.</p></header>'
            + hookAll("overviewTop").join("")
            + '<section class="ce-group" aria-label="Campus">'
            + '<h3 class="ce-gh">Campus</h3>'
            + '<button class="ce-row" type="button" data-go="boundary"><span class="ce-ico ' + (boundaryOk ? "is-ok" : "is-todo") + '">' + (boundaryOk ? ICON.check : ICON.outline) + "</span>"
            + '<span class="ce-row-text"><b>Boundary</b><small>' + (boundaryOk ? plural(S.boundary.length, "corner", "corners") + (saved ? " · saved " + esc(saved) : "") : "Draw the campus outline first") + "</small></span>" + ICON.chev + "</button>"
            + '<button class="ce-row" type="button" data-go="gates"><span class="ce-ico ' + (gatesOk ? "is-ok" : "is-todo") + '">' + (gatesOk ? ICON.check : ICON.gate) + "</span>"
            + '<span class="ce-row-text"><b>Gates</b><small>' + (gatesOk ? esc(S.gates.map(function (gate) { return gate.name; }).join(", ")) : "Where visitors come in") + "</small></span>" + ICON.chev + "</button>"
            + hookAll("campusRows").join("")
            + "</section>"
            + '<section class="ce-group" aria-labelledby="ceOfficesTitle">'
            + '<div class="ce-gh-row"><h3 class="ce-gh" id="ceOfficesTitle">Offices</h3><span class="ce-gh-note">' + ready + " of " + total + " ready</span></div>"
            + hookAll("officesTop").join("")
            + '<div class="ce-tools">'
            + '<div class="ce-filter" role="group" aria-label="Show">'
            + [["all", "All", listedOffices().length], ["todo", "Not ready", total - ready], ["ready", "Ready", ready]].map(function (filter) {
                return '<button type="button" data-filter="' + filter[0] + '" class="' + (S.filter === filter[0] ? "is-active" : "") + '" aria-pressed="' + (S.filter === filter[0]) + '">' + filter[1] + " <span>" + filter[2] + "</span></button>";
            }).join("") + "</div>"
            + (listedOffices().length > 5 ? '<label class="ce-find">' + ICON.search + '<span class="sr-only">Find an office</span><input id="ceFind" type="search" placeholder="Find an office" autocomplete="off" value="' + esc(S.query) + '"></label>' : "")
            + "</div>"
            // The quick way to pin every office still without one: one click each, in a row.
            + (unpinned && !pinning ? '<button class="ce-quick" type="button" data-act="pin-run">' + ICON.pinBtn
                + "<span><b>" + (unpinned === 1 ? "Place the missing pin" : "Place the " + unpinned + " missing pins") + "</b>"
                + "<small>" + (unpinned === 1 ? "One click on the map." : "One click on the map for each, one after another.") + "</small></span></button>" : "")
            + (rows ? '<ul class="ce-olist">' + rows + "</ul>"
                : '<p class="ce-empty">' + (query ? "No office matches “" + esc(S.query) + "”." : S.filter === "ready" ? "No office is ready yet." : S.filter === "todo" ? "Every office is ready." : "No offices yet. Add them in Offices.") + "</p>")
            + "</section>"
            + (summary ? '<section class="ce-group" aria-label="Settings">'
                + '<h3 class="ce-gh">Settings</h3>'
                + '<button class="ce-row" type="button" data-go="settings"><span class="ce-ico is-plain">' + ICON.sliders + "</span>"
                + '<span class="ce-row-text"><b>Visitor arrow on routes</b><small>' + esc(summary) + "</small></span>" + ICON.chev + "</button>"
                + "</section>" : "");
    }

    function step(number, done, active, title, sub, chip, body) {
        return '<li class="ce-step' + (done ? " is-done" : "") + (active ? " is-active" : "") + '">'
            + '<div class="ce-step-head"><span class="ce-num">' + (done ? ICON.check : number) + "</span><div><h3>" + title + "</h3><p>" + sub + "</p></div>" + chip + "</div>"
            + body + "</li>";
    }

    function officeHtml() {
        const item = office(S.code);
        if (!S.loaded || !item) {
            return '<header class="ce-ph">' + back("All offices", "overview") + "</header>"
                + (S.loaded ? '<p class="ce-empty">This office is not in the Department Directory any more.</p>' : loadingHtml());
        }
        const code = item.code;
        const s = status(code);
        const pin = S.pins[code];
        const placing = Boolean(S.mode && S.mode.kind === "pin" && S.mode.code === code);
        const gpsHere = Boolean(S.gps && S.gps.target.kind === "office" && S.gps.target.code === code);
        const next = nextNotReady(code);
        const stateChip = !item.active ? '<span class="ofc-chip">Archived</span>'
            : s.done === 3 ? '<span class="ofc-chip is-green">Ready</span>' : '<span class="ofc-chip is-amber">' + s.done + " of 3 done</span>";

        // 1. The pin at the door
        let pinState;
        let pinBody;
        if (gpsHere) {
            pinState = '<span class="ofc-chip is-blue">Finding you…</span>';
            pinBody = gpsCard();
        } else if (placing) {
            pinState = '<span class="ofc-chip is-blue">Click the map</span>';
            pinBody = '<p class="ce-step-note">Click the map at the office\'s door. <span class="ce-kbd">Esc</span> stops.</p>'
                + '<div class="ce-actions"><button class="ofc-btn is-small is-quiet" type="button" data-act="mode-cancel">Cancel</button></div>';
        } else if (pin) {
            const outside = !inBoundary([pin.latitude, pin.longitude]);
            pinState = pin.placed_by === "gps" && pin.accuracy_meters !== null
                ? '<span class="ofc-chip is-green">GPS ±' + Math.round(pin.accuracy_meters) + " m</span>"
                : '<span class="ofc-chip is-green">' + (pin.placed_by === "gps" ? "GPS" : "Placed") + "</span>";
            pinBody = '<p class="ce-step-note" title="' + pin.latitude.toFixed(6) + ", " + pin.longitude.toFixed(6) + '">Drag the pin on the map to adjust it.</p>'
                + (outside ? '<p class="ce-warn">The pin is outside the campus boundary. Move it inside before saving.</p>' : "")
                + '<div class="ce-inline"><button class="ce-textbtn" type="button" data-act="pin-gps">Move to where I stand (GPS)</button>'
                + '<button class="ce-textbtn is-danger" type="button" data-act="pin-remove">Remove pin</button></div>';
        } else {
            pinState = '<span class="ofc-chip">Not placed</span>';
            pinBody = '<div class="ce-actions">'
                + '<button class="ofc-btn is-small" type="button" data-act="pin-place">' + ICON.pinBtn + "Place on the map</button>"
                + '<button class="ofc-btn is-small is-quiet" type="button" data-act="pin-gps">' + ICON.gpsBtn + "Where I stand</button></div>";
        }

        // 2. Walking routes and 3. Inside the building come from their own editors.
        const route = hook("routeStep", code) || { active: false, chip: "", body: "" };
        const inside = hook("insideStep", code) || { active: false, chip: "", body: "" };

        return '<header class="ce-ph">' + back("All offices", "overview")
            + '<div class="ce-title-row"><h2>' + esc(item.name) + "</h2>" + stateChip + "</div>" + officeSiteHtml(code) + "</header>"
            + '<ol class="ce-steps">'
            + step(1, s.pin, placing || gpsHere, "Pin at the door", "Where visitors are guided to.", pinState, pinBody)
            + step(2, s.route, route.active, "Walking route", "The way from a gate to the door. Record it on campus, or draw it.", route.chip, route.body)
            + step(3, s.inside, inside.active, "Inside the building", "Building, floor, and the way from its door.", inside.chip, inside.body)
            + "</ol>"
            + (next ? '<div class="ce-next"><span>Next office that isn\'t ready</span><button class="ce-textbtn" type="button" data-office="' + esc(next.code) + '">' + esc(next.name) + " ›</button></div>" : "");
    }

    function boundaryHtml() {
        if (!S.loaded) {
            return '<header class="ce-ph">' + back("Overview", "overview") + "<h2>Boundary</h2></header>" + loadingHtml();
        }
        const editing = Boolean(S.mode && S.mode.kind === "corners");
        const ok = S.boundary.length >= 3;
        const saved = shortDate(S.updatedAt);
        return '<header class="ce-ph">' + back("Overview", "overview")
            + '<div class="ce-title-row"><h2>Boundary</h2>' + (ok ? '<span class="ofc-chip is-green">' + plural(S.boundary.length, "corner", "corners") + "</span>" : '<span class="ofc-chip is-amber">Not drawn</span>') + "</div>"
            + "<p>The campus outline. Visitors' positions are shown and kept only inside it.</p></header>"
            + '<div class="ce-step' + (editing ? " is-active" : "") + '">'
            + (editing
                ? '<p class="ce-step-note"><b>Click the map</b> to add corners in order, going around the campus. Drag a corner to move it.</p>'
                    + (S.boundary.length > 0 && S.boundary.length < 3 ? '<p class="ce-warn">Add at least 3 corners.</p>' : "")
                    + '<div class="ce-actions"><button class="ofc-btn is-small is-quiet" type="button" data-act="corner-undo"' + (S.boundary.length ? "" : " disabled") + ">Undo last corner</button>"
                    + '<button class="ofc-btn is-small is-primary" type="button" data-act="mode-done">Done</button></div>'
                : '<p class="ce-step-note">' + (ok ? (saved ? "Saved " + esc(saved) + ". " : "") + "Corners show on the map while you edit." : "Click the map at each corner of the campus, in order.") + "</p>"
                    + '<div class="ce-actions"><button class="ofc-btn is-small" type="button" data-act="corners">' + (ok ? "Edit the outline" : "Draw the outline") + "</button></div>")
            + "</div>"
            + (S.boundary.length ? '<div class="ce-inline"><button class="ce-textbtn is-danger" type="button" data-act="corner-clear">Remove all corners</button></div>' : "");
    }

    /* ---------- Gate types and sites (GATE_TYPES.md) ---------- */

    const GATE_USES = [["both", "In and out"], ["in", "Way in only"], ["out", "Way out only"]];

    /** The sites the gates name, in gate order ("Old Site", "New Site"). */
    function siteNames() {
        const names = [];
        S.gates.forEach(function (gate) {
            const site = String(gate.site || "").trim();
            if (site && !names.some(function (name) { return name.toLowerCase() === site.toLowerCase(); })) {
                names.push(site);
            }
        });
        return names;
    }

    function gateUseText(use) {
        return use === "in" ? "way in only" : use === "out" ? "way out only" : "";
    }

    /** The controls under a gate: what it is for, and its site. */
    function gateTypeHtml(gate) {
        if (!S.gateTypes) {
            return "";
        }
        const uses = '<div class="ce-seg" role="group" aria-label="What ' + esc(gate.name) + ' is for">' + GATE_USES.map(function (pair) {
            const on = (gate.use || "both") === pair[0];
            return '<button type="button" class="' + (on ? "is-on" : "") + '" aria-pressed="' + on + '" data-gate-use="' + esc(gate.id) + ":" + pair[0] + '">' + pair[1] + "</button>";
        }).join("") + "</div>";
        const site = '<label class="ce-field ce-gate-site" for="ceSite-' + esc(gate.id) + '">Site'
            + '<input id="ceSite-' + esc(gate.id) + '" type="text" maxlength="60" list="ceSiteNames" placeholder="e.g. Old Site" autocomplete="off" data-gate-site="' + esc(gate.id) + '" value="' + esc(gate.site || "") + '"></label>';
        // A way out no walkway reaches: the app can only point at it in a straight line.
        let warn = "";
        if (gate.use !== "in" && (hook("routes") || []).length && !(Number(hook("routesTouching", gate, START_GATE_RADIUS)) || 0)) {
            warn = '<p class="ce-warn">No route starts or ends at this gate, so visitors are pointed to it in a straight line. Record a route or a crossing from here.</p>';
        }
        return uses + site + warn;
    }

    function setGateUse(id, use) {
        const gate = S.gates.find(function (item) { return item.id === id; });
        if (!gate || GATE_USES.every(function (pair) { return pair[0] !== use; }) || gate.use === use) {
            return;
        }
        gate.use = use;
        gateChange(gate, "Gate changed");
        render();
        toast(gate.name + (use === "both" ? " is for coming in and going out." : " is a " + gateUseText(use) + ".") + " Save map to keep it.");
    }

    function setGateSite(id, value) {
        const gate = S.gates.find(function (item) { return item.id === id; });
        const site = String(value || "").replace(/\s+/g, " ").trim().slice(0, 60);
        if (!gate || site === (gate.site || "")) {
            return;
        }
        // The same site typed again in other letters ("old site") joins the one already named.
        const known = siteNames().find(function (name) { return name.toLowerCase() === site.toLowerCase(); });
        const old = gate.site || "";
        gate.site = known || site;
        // A site renamed on its last gate: its offices follow it.
        if (old && gate.site && !siteNames().some(function (name) { return name.toLowerCase() === old.toLowerCase(); })) {
            Object.keys(S.officeSites).forEach(function (code) {
                if ((S.officeSites[code] || "").toLowerCase() === old.toLowerCase()) {
                    S.officeSites[code] = gate.site;
                    change("site:" + code, "Site: " + officeName(code) + " → " + gate.site);
                }
            });
        }
        gateChange(gate, "Gate changed");
        render();
    }

    /** The Site setting on an office's page: which site it is on, from the gates' sites. */
    function officeSiteHtml(code) {
        const names = siteNames();
        if (!S.gateTypes || !names.length) {
            return "";
        }
        const current = S.officeSites[code] || "";
        const listed = names.some(function (name) { return name.toLowerCase() === current.toLowerCase(); });
        return '<label class="ce-field ce-office-site" for="ceOfficeSite">Site'
            + '<select id="ceOfficeSite"><option value="">Not set</option>'
            + names.map(function (name) {
                return '<option value="' + esc(name) + '"' + (name.toLowerCase() === current.toLowerCase() ? " selected" : "") + ">" + esc(name) + "</option>";
            }).join("")
            + (current && !listed ? '<option value="' + esc(current) + '" selected>' + esc(current) + " (no gate)</option>" : "")
            + "</select></label>"
            + '<p class="ce-step-note">The side of the campus it is on. Visitors are guided there through that site\'s way in.</p>';
    }

    function gatesHtml() {
        if (!S.loaded) {
            return '<header class="ce-ph">' + back("Overview", "overview") + "<h2>Gates</h2></header>" + loadingHtml();
        }
        const naming = Boolean(S.mode && S.mode.kind === "gate-name");
        const picking = Boolean(S.mode && S.mode.kind === "gate");
        const gpsHere = Boolean(S.gps && S.gps.target.kind === "gate");
        const rows = S.gates.map(function (gate) {
            const starts = Number(hook("routesStartingAt", gate, START_GATE_RADIUS)) || 0;
            if (S.renaming === gate.id) {
                return '<li class="ce-step is-active"><label class="ce-field" for="ceRename">Gate name<input id="ceRename" type="text" maxlength="100" autocomplete="off" value="' + esc(gate.name) + '"></label>'
                    + (S.gateError ? '<p class="ce-error" role="alert">' + esc(S.gateError) + "</p>" : "")
                    + '<div class="ce-actions"><button class="ofc-btn is-small is-quiet" type="button" data-act="rename-cancel">Cancel</button>'
                    + '<button class="ofc-btn is-small is-primary" type="button" data-rename-save="' + esc(gate.id) + '">Save name</button></div></li>';
            }
            return '<li class="ce-route"><i style="background:' + CampusMap.GATE_COLOR + '"></i><div><b>' + esc(gate.name) + "</b>"
                + "<small>" + (gate.placed_by === "gps" ? "Placed by GPS" + (gate.accuracy_meters !== null ? " ±" + Math.round(gate.accuracy_meters) + " m" : "") : "Placed on the map")
                + (starts ? " · start of " + plural(starts, "route", "routes") : "") + "</small>"
                + gateTypeHtml(gate)
                + '<div class="ce-inline"><button class="ce-textbtn" type="button" data-rename="' + esc(gate.id) + '" aria-label="Rename ' + esc(gate.name) + '">Rename</button>'
                + '<button class="ce-textbtn is-danger" type="button" data-gate-remove="' + esc(gate.id) + '" aria-label="Remove ' + esc(gate.name) + '">Remove</button></div></div></li>';
        }).join("");
        let add;
        if (naming) {
            add = '<div class="ce-step is-active"><label class="ce-field" for="ceGateName">Name the new gate<input id="ceGateName" type="text" maxlength="100" placeholder="e.g. Old Site Gate" autocomplete="off" value="' + esc(S.mode.name || "") + '"></label>'
                + (S.mode.placed_by === "gps" ? '<p class="ce-step-note">Placed where you stand (GPS ±' + Math.round(S.mode.accuracy_meters) + " m).</p>" : "")
                + (S.gateError ? '<p class="ce-error" role="alert">' + esc(S.gateError) + "</p>" : "")
                + '<div class="ce-actions"><button class="ofc-btn is-small is-quiet" type="button" data-act="mode-cancel">Cancel</button>'
                + '<button class="ofc-btn is-small is-primary" type="button" data-act="gate-add">Add gate</button></div></div>';
        } else if (picking) {
            add = '<div class="ce-step is-active"><p class="ce-step-note"><b>Click the map</b> where the gate is. <span class="ce-kbd">Esc</span> stops.</p>'
                + '<div class="ce-actions"><button class="ofc-btn is-small is-quiet" type="button" data-act="mode-cancel">Cancel</button></div></div>';
        } else if (gpsHere) {
            add = gpsCard();
        } else {
            add = '<div class="ce-group"><h3 class="ce-gh">Add a gate</h3><div class="ce-actions">'
                + '<button class="ofc-btn is-small" type="button" data-act="gate-place">' + ICON.pinBtn + "On the map</button>"
                + '<button class="ofc-btn is-small is-quiet" type="button" data-act="gate-gps">' + ICON.gpsBtn + "Where I stand</button></div></div>";
        }
        const sites = siteNames();
        // Crossings between the sites, from the routes editor (campus_routes_editor.js).
        const crossings = S.gateTypes && (sites.length > 1 || (Number(hook("routeCount", "")) || 0) > 0) ? hook("crossingsHtml") || "" : "";
        return '<header class="ce-ph">' + back("Overview", "overview")
            + '<div class="ce-title-row"><h2>Gates</h2>' + (S.gates.length ? '<span class="ofc-chip is-green">' + plural(S.gates.length, "gate", "gates") + "</span>" : '<span class="ofc-chip is-amber">None yet</span>') + "</div>"
            + "<p>Where visitors come in and go out. Routes start at a gate, and “Guide me out” leads back to one."
            + (S.gateTypes ? " Mark a gate that is only a way in or only a way out: the app never sends a visitor out through a way in." : "") + "</p></header>"
            + (!S.gateTypes && S.gates.length ? '<p class="ce-step-note">Ways in, ways out and sites need the database update gate_types_migration.sql.</p>' : "")
            + (rows ? '<ul class="ce-routes">' + rows + "</ul>" : '<p class="ce-empty">No gates yet.</p>')
            + '<datalist id="ceSiteNames">' + sites.map(function (name) { return '<option value="' + esc(name) + '">'; }).join("") + "</datalist>"
            + (S.gates.length && !naming && !picking ? '<p class="ce-step-note">Drag a gate on the map to move it.</p>' : "")
            + add
            + (crossings ? '<div class="ce-group ce-crossings"><h3 class="ce-gh">Between the sites</h3>'
                + '<p class="ce-step-note">The way from a gate of one site to a gate of the other, so the app can guide a visitor across to their next stop.</p>' + crossings + "</div>" : "");
    }

    screens.overview = overviewHtml;
    screens.office = officeHtml;
    screens.boundary = boundaryHtml;
    screens.gates = gatesHtml;

    function renderPanel() {
        const host = el("ceScroll");
        const draw = screens[S.screen] || overviewHtml;
        // Keep the office search box's caret while the list below it changes.
        const focused = document.activeElement;
        const keepFind = focused && focused.id === "ceFind" ? [focused.selectionStart, focused.selectionEnd] : null;
        host.innerHTML = draw();
        if (keepFind) {
            const find = el("ceFind");
            if (find) {
                find.focus();
                find.setSelectionRange(keepFind[0], keepFind[1]);
            }
        }
        // Numbers that change on their own (a recording's timer) are filled in by their editor.
        hookAll("panel");
    }

    function render() {
        if (!el("ceScroll")) {
            return;
        }
        renderPanel();
        hookAll("stage");
        drawMap();
        renderBanner();
        renderSavebar();
        if (map) {
            window.requestAnimationFrame(function () { map.invalidateSize({ pan: false }); });
        }
    }

    /* ---------- Buttons in the panel and on the map ---------- */

    function currentOffice() {
        return S.code ? office(S.code) : null;
    }

    Object.assign(actions, {
        "retry-load": function () {
            loadCampus();
        },
        "mode-cancel": function () {
            stopMode();
            render();
        },
        "mode-done": function () {
            stopMode();
            render();
        },
        "pin-place": function () {
            const item = currentOffice();
            if (item) {
                startMode({ kind: "pin", code: item.code, total: 1, step: 1, queue: [] });
            }
        },
        // Every active office without a pin, least ready first, one click each.
        "pin-run": function () {
            const queue = sortedOffices().filter(function (item) { return item.active && !S.pins[item.code]; }).map(function (item) { return item.code; });
            if (queue.length) {
                startMode({ kind: "pin", code: queue[0], queue: queue.slice(1), step: 1, total: queue.length });
            }
        },
        "pin-skip": function () {
            if (S.mode && S.mode.kind === "pin" && S.mode.queue.length) {
                S.mode.code = S.mode.queue.shift();
                S.mode.step += 1;
                render();
            }
        },
        "pin-gps": function () {
            const item = currentOffice();
            if (item) {
                startGps({ kind: "office", code: item.code });
            }
        },
        "pin-remove": async function () {
            const item = currentOffice();
            if (!item || !S.pins[item.code]) {
                return;
            }
            // The pin is the visitor's destination; say what removing it changes.
            if (await AppDialog.confirm({
                title: "Remove the " + item.name + " pin?",
                message: routeCount(item.code) > 0
                    ? "Visitors will be guided to where its walking route ends instead."
                    : item.name + " has no walking route either, so visitors will get no directions to it.",
                confirmLabel: "Remove pin",
                danger: true,
            })) {
                delete S.pins[item.code];
                change("pin:" + item.code, "Pin removed: " + item.name);
                render();
            }
        },
        "gps-use": function () {
            if (S.gps && S.gps.sampler) {
                S.gps.sampler.accept();
            }
        },
        "gps-cancel": function () {
            stopGps();
            render();
        },
        "corners": function () {
            startMode({ kind: "corners" });
        },
        "corner-undo": function () {
            if (S.boundary.length) {
                S.boundary.pop();
                change("boundary", "Boundary");
                render();
            }
        },
        "corner-clear": async function () {
            if (S.boundary.length && await AppDialog.confirm({
                title: "Remove all boundary corners?",
                message: "This clears the campus outline. Nothing changes for visitors until you save.",
                confirmLabel: "Remove corners",
                danger: true,
            })) {
                S.boundary = [];
                change("boundary", "Boundary cleared");
                if (!startMode({ kind: "corners" })) {
                    render();
                }
            }
        },
        "gate-place": function () {
            startMode({ kind: "gate" });
        },
        "gate-gps": function () {
            startGps({ kind: "gate" });
        },
        "gate-add": function () {
            if (!S.mode || S.mode.kind !== "gate-name") {
                return;
            }
            const name = (el("ceGateName").value || "").trim();
            S.mode.name = name;
            const problem = gateNameProblem(name, null);
            if (problem) {
                S.gateError = problem;
                render();
                focusSoon("ceGateName");
                return;
            }
            const gate = {
                id: "g" + S.nextGateId++,
                name: name,
                latitude: S.mode.point[0],
                longitude: S.mode.point[1],
                placed_by: S.mode.placed_by,
                accuracy_meters: S.mode.accuracy_meters,
                use: "both",
                site: "",
            };
            S.gates.push(gate);
            change("gate:" + gate.id, "Gate added: " + name);
            S.gateError = "";
            stopMode();
            render();
            // Gates sit on the campus edge: the server allows them up to 40 m outside the boundary.
            const outside = metersOutside([gate.latitude, gate.longitude]) > GATE_TOLERANCE;
            toast(outside
                ? "Gate added, but it is outside the campus boundary. Move it or the boundary before saving."
                : "Gate added. Save map to keep it.", outside ? "error" : "success");
        },
        "rename-cancel": function () {
            S.renaming = null;
            S.gateError = "";
            render();
        },
    });

    function gateNameProblem(name, ignore) {
        if (!name) {
            return "Type the gate's name.";
        }
        if (S.gates.some(function (gate) { return gate !== ignore && gate.name.toLowerCase() === name.toLowerCase(); })) {
            return "A gate named “" + name + "” already exists.";
        }
        return "";
    }

    function renameGate(id) {
        const gate = S.gates.find(function (item) { return item.id === id; });
        const input = el("ceRename");
        if (!gate || !input) {
            return;
        }
        const name = input.value.trim();
        const problem = gateNameProblem(name, gate);
        if (problem) {
            S.gateError = problem;
            render();
            focusSoon("ceRename");
            return;
        }
        const old = gate.name;
        gate.name = name;
        S.renaming = null;
        S.gateError = "";
        gateChange(gate, "Gate renamed");
        render();
        if (old !== name) {
            toast("Renamed. Save map to keep it.");
        }
    }

    async function onClick(event) {
        const target = event.target.closest("button");
        if (!target || !(el("cePanel").contains(target) || el("ceStage").contains(target)) || target.disabled) {
            return;
        }
        // Handled here, so the Admin page's own click handlers (admin.js) leave it alone: they
        // also answer data-office (an office's sheet) and data-act (the Home page's actions).
        event.preventDefault();
        const data = target.dataset;
        if (data.go) {
            go(data.go, null, { focus: event.detail === 0 });
        } else if (data.office) {
            openOffice(data.office, { focus: event.detail === 0 });
        } else if (data.filter) {
            S.filter = data.filter;
            render();
        } else if (data.act && actions[data.act]) {
            actions[data.act](target, event);
        } else if (data.rename) {
            S.renaming = data.rename;
            S.gateError = "";
            render();
            focusSoon("ceRename");
        } else if (data.renameSave) {
            renameGate(data.renameSave);
        } else if (data.gateUse) {
            const parts = data.gateUse.split(":");
            setGateUse(parts[0], parts[1]);
        } else if (data.gateRemove) {
            const gate = S.gates.find(function (item) { return item.id === data.gateRemove; });
            if (gate) {
                S.gates = S.gates.filter(function (item) { return item !== gate; });
                change("gate:" + gate.id, "Gate removed: " + gate.name);
                render();
                toast("Gate removed. Save map to keep it, or Discard.");
            }
        } else {
            hookAll("click", target, event);
        }
    }

    function onInput(event) {
        const target = event.target;
        if (target.id === "ceFind") {
            S.query = target.value;
            renderPanel();
        } else if (target.id === "ceGateName" && S.mode && S.mode.kind === "gate-name") {
            S.mode.name = target.value;
        } else {
            hookAll("input", target, event);
        }
    }

    function onChange(event) {
        const target = event.target;
        if (target.dataset && target.dataset.gateSite) {
            setGateSite(target.dataset.gateSite, target.value);
        } else if (target.id === "ceOfficeSite" && S.code) {
            const code = S.code;
            if (target.value) {
                S.officeSites[code] = target.value;
            } else {
                delete S.officeSites[code];
            }
            change("site:" + code, "Site: " + officeName(code) + " → " + (target.value || "not set"));
            render();
        } else {
            hookAll("change", target, event);
        }
    }

    function onKeyDown(event) {
        if (event.key === "Enter" && event.target.dataset && event.target.dataset.gateSite) {
            event.preventDefault();
            setGateSite(event.target.dataset.gateSite, event.target.value);
        } else if (event.key === "Enter" && event.target.id === "ceGateName") {
            event.preventDefault();
            actions["gate-add"]();
        } else if (event.key === "Enter" && event.target.id === "ceRename") {
            event.preventDefault();
            renameGate(S.renaming);
        } else if (event.key === "Escape" && event.target.id === "ceRename") {
            event.preventDefault();
            actions["rename-cancel"]();
        }
    }

    /** Esc stops what the map is doing; with nothing going on it leaves full view (campus_map.js). */
    function onEscape(event) {
        if (event.key !== "Escape" || document.body.dataset.admView !== "campus" || document.querySelector("dialog[open]")) {
            return;
        }
        let handled = false;
        if (S.gps) {
            stopGps();
            render();
            handled = true;
        } else if (S.mode && ["pin", "corners", "gate", "gate-name"].indexOf(S.mode.kind) !== -1) {
            stopMode();
            render();
            handled = true;
        } else if (S.mode) {
            handled = Boolean(hook("escape", S.mode));
        }
        if (handled) {
            event.preventDefault();
            event.stopPropagation();
        }
    }

    /* ---------- Starting ---------- */

    function start() {
        if (map) {
            map.invalidateSize();
            return;
        }
        if (typeof L === "undefined" || !window.CampusMap || !window.CampusGps) {
            S.loadError = "The map could not load. Check the internet connection, then refresh the page.";
            render();
            return;
        }
        S.started = true;
        map = L.map("ceMap", CampusMap.mapOptions({ doubleClickZoom: false })).setView([10.7177, 122.5559], 17);
        CampusMap.addBaseLayer(map);
        CampusMap.addScale(map);
        // Full view: the map and this panel fill the window (also while walking a route on a phone).
        S.expand = CampusMap.addExpandControl(map, el("ceLayout"));
        LAYER_NAMES.forEach(function (name) {
            layers[name] = L.layerGroup().addTo(map);
        });
        map.on("click", onMapClick);
        map.on("zoomend", drawMap);
        map.on("dragstart", function () { hookAll("mapDragStart"); });
        hookAll("start");
        loadOffices();
        loadCampus();
    }

    /** What the routes and directions editors use. */
    const core = {
        S: S,
        ICON: ICON,
        layers: layers,
        el: el,
        esc: esc,
        plural: plural,
        copy: copy,
        distance: distance,
        segmentMeters: segmentMeters,
        toast: toast,
        focusSoon: focusSoon,
        map: function () { return map; },
        render: render,
        renderPanel: renderPanel,
        renderBanner: renderBanner,
        drawMap: drawMap,
        drawMe: drawMe,
        go: go,
        openOffice: openOffice,
        fit: fit,
        frameMap: frameMap,
        /** The first answer a part of the editor gives (e.g. "routes": the saved walking routes). */
        hookFirst: hook,
        /** Presses one of the editor's buttons (data-act) from code, e.g. "route-record". */
        act: function (name, target) {
            return actions[name] ? actions[name](target || null) : undefined;
        },
        setMode: setMode,
        stopMode: stopMode,
        bannerText: bannerText,
        bannerTools: bannerTools,
        back: back,
        office: office,
        officeName: officeName,
        officeColor: officeColor,
        listedOffices: listedOffices,
        status: status,
        inBoundary: inBoundary,
        metersOutside: metersOutside,
        nearestGate: nearestGate,
        siteNames: siteNames,
        setOfficePin: setOfficePin,
        saveMap: saveMap,
        isDirty: isDirty,
        satelliteOn: function () { return S.satelliteOn; },
        satelliteAvailable: function () { return Boolean(S.satellite); },
        setExpanded: function (expanded) {
            if (S.expand) {
                S.expand.toggle(Boolean(expanded));
            }
        },
        isExpanded: function () { return Boolean(S.expand && S.expand.isExpanded()); },
        smallScreen: function () { return window.matchMedia(SMALL_SCREEN).matches; },
    };

    window.CampusSetup = {
        /** A part of the editor (routes, inside directions): its screens, buttons, and hooks. */
        register: function (module) {
            modules.push(module);
            Object.assign(screens, module.screens || {});
            Object.assign(actions, module.actions || {});
        },
        core: core,
        /** Opens a screen (overview, boundary, gates, office, settings, trip) from elsewhere on the Admin page. */
        open: function (screen, code) {
            const known = ["overview", "boundary", "gates", "office", "settings", "trip"];
            const target = known.indexOf(screen) === -1 ? "overview" : screen;
            if (!S.loaded) {
                S.screen = target;
                S.code = code || null;
                render();
                return;
            }
            go(target, code || null);
        },
    };

    el("cePanel").addEventListener("click", onClick);
    el("ceStage").addEventListener("click", onClick);
    el("cePanel").addEventListener("input", onInput);
    el("ceStage").addEventListener("input", onInput);
    el("cePanel").addEventListener("change", onChange);
    el("ceStage").addEventListener("change", onChange);
    el("cePanel").addEventListener("keydown", onKeyDown);
    window.addEventListener("keydown", onEscape, true);
    el("ceSaveBtn").addEventListener("click", saveMap);
    el("ceDiscardBtn").addEventListener("click", discardMap);
    // Pointing at an office in the list lights up its pin.
    el("ceScroll").addEventListener("mouseover", function (event) {
        const row = event.target.closest(".ce-orow");
        const code = row ? row.dataset.office : null;
        if (code !== S.hot && map) {
            setHot(code);
        }
    });
    el("ceScroll").addEventListener("mouseleave", function () {
        if (S.hot && map) {
            setHot(null);
        }
    });
    window.addEventListener("beforeunload", function (event) {
        if (isDirty()) {
            event.preventDefault();
            event.returnValue = "";
        }
    });
    document.addEventListener("admin:viewchange", function (event) {
        if (event.detail && event.detail.view === "campus") {
            start();
        }
    });
    // A pin placed elsewhere (the Admin dashboard's guided office setup) shows here too, unless
    // this editor has changes of its own that are not saved yet.
    document.addEventListener("admin:campuschanged", async function () {
        if (!S.loaded || isDirty() || S.mode || S.gps) {
            return;
        }
        try {
            const campus = await fetchCampus();
            if (!isDirty() && !S.mode && !S.gps) {
                applyCampus(campus);
                render();
            }
        } catch (error) {
            // Keep what is shown.
        }
    });
    document.addEventListener("departments:updated", function () {
        if (S.started) {
            loadOffices();
            hookAll("reload");
        }
    });
})();
