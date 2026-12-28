/*
 * The Reports files (REPORTS.md), part 2: the walking routes map. The campus picture, each
 * visitor's walk, the gates and offices with their numbers, and the busiest walkway. Everything is
 * placed in metres from the middle of the campus, so it can be drawn at any size.
 */
(function (Kit) {
    "use strict";

    const { COLOR, widthOf } = Kit;
    const WALK = "#1259b8";
    const READING = "#0e3d7e";
    const SPOT = "#a85f00";
    const QUIET = "#94a3b8";
    // The campus picture: its size in screen pixels (drawn at twice that), and its style.
    const PICTURE = { width: 1240, height: 730, sharp: 2, wait: 12000 };
    const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
    const EARTH_RADIUS = 6378137;
    // The busiest walkway: the 6 m square most walks cross, away from the gates and office doors.
    const SQUARE = 6;
    const BUSY_WALKS = 4;

    const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const many = (count, one, more) => count.toLocaleString("en-US") + " " + (count === 1 ? one : more);

    /** "3.4 min", "12 min", "1 h 5 min", or a dash. */
    function walkText(minutes) {
        if (minutes === null || minutes === undefined) {
            return "–";
        }
        return minutes < 10 ? Math.round(minutes * 10) / 10 + " min" : Kit.minutesText(minutes);
    }

    /** The edges of some points: [west, east, south, north]. A busy period has a hundred thousand of them. */
    function edgesOf(points) {
        const edges = [Infinity, -Infinity, Infinity, -Infinity];
        points.forEach(([x, y]) => {
            edges[0] = Math.min(edges[0], x);
            edges[1] = Math.max(edges[1], x);
            edges[2] = Math.min(edges[2], y);
            edges[3] = Math.max(edges[3], y);
        });
        return edges;
    }

    /* ---------- The server's answer, in metres ---------- */

    /**
     * map: the "map" part of admin_report.php. Returns the walks (points [x east, y north]), the
     * gates and offices with their numbers, the drawn routes, the busiest walkway and the area to show.
     */
    function mapData(map, office) {
        const known = map.boundary.length ? map.boundary : map.gates.concat(map.offices).map((pin) => pin.at).concat(map.walks.flatMap((walk) => walk.points));
        const middle = [0, 1].map((k) => (known.length ? (Math.min(...known.map((p) => p[k])) + Math.max(...known.map((p) => p[k]))) / 2 : 0));
        const north = (EARTH_RADIUS * Math.PI) / 180;
        const east = north * Math.cos((middle[0] * Math.PI) / 180);
        const metres = (p) => [(p[1] - middle[1]) * east, (p[0] - middle[0]) * north];

        const pins = map.offices.map((pin) => ({ code: pin.code, name: pin.name, at: metres(pin.at) }));
        const summary = map.summary;
        const data = {
            middle, east, north,
            boundary: map.boundary.map(metres),
            pins,
            gates: map.gates.map((gate) => Object.assign({}, gate, { at: metres(gate.at) })),
            routes: map.routes.map((route) => ({ name: route.name, office: route.office_code, points: route.points.map(metres) })),
            walks: map.walks.map((walk) => ({
                offices: walk.offices, points: walk.points.map(metres), gaps: walk.gaps, reached: walk.reached, minutes: walk.minutes_to_office,
                gateIn: walk.gate_in, gateOut: walk.gate_out, readings: walk.readings, accuracy: walk.accuracy, at: walk.at,
            })),
            offices: map.destinations.filter((row) => !office || row.code === office).map((row) => {
                const pin = pins.find((p) => p.code === row.code);
                return {
                    code: row.code, name: row.label, pin: pin ? pin.at : null, count: row.visits, reached: row.reached,
                    typical: row.median_minutes, fast: row.fastest_minutes, slow: row.slowest_minutes, route: row.route ? row.route.meters : null,
                };
            }),
            count: summary.visits, reached: summary.reached, typical: summary.median_minutes, accuracy: summary.accuracy_meters,
            readings: summary.readings, gaps: summary.gaps, limit: summary.accuracy_limit_meters,
            picture: "",
        };
        data.busiest = busiestWalkway(data);
        data.area = areaOf(data);
        return data;
    }

    function busiestWalkway(data) {
        const squares = new Map();
        data.walks.forEach((walk) => {
            const crossed = new Set();
            for (let i = 1; i < walk.points.length; i++) {
                if (walk.gaps.includes(i)) {
                    continue;
                }
                const [a, b] = [walk.points[i - 1], walk.points[i]];
                const steps = Math.ceil(distance(a, b) / 2) || 1;
                for (let k = 0; k <= steps; k++) {
                    crossed.add(Math.round((a[0] + ((b[0] - a[0]) * k) / steps) / SQUARE) + "," + Math.round((a[1] + ((b[1] - a[1]) * k) / steps) / SQUARE));
                }
            }
            crossed.forEach((square) => squares.set(square, (squares.get(square) || 0) + 1));
        });
        let best = null;
        squares.forEach((count, square) => {
            if (count < BUSY_WALKS || (best && count <= best.count)) {
                return;
            }
            const at = square.split(",").map((value) => value * SQUARE);
            if (!data.gates.some((gate) => distance(gate.at, at) < 13) && !data.pins.some((pin) => distance(pin.at, at) < 9)) {
                best = { count, at };
            }
        });
        return best;
    }

    /** The part of the campus the picture covers: every walk, office and gate used, with room around. */
    function areaOf(data) {
        const wanted = data.walks.flatMap((walk) => walk.points).concat(data.offices.filter((o) => o.pin).map((o) => o.pin), data.gates.filter((g) => g.in + g.out).map((g) => g.at));
        const points = wanted.length ? wanted : data.gates.concat(data.pins).map((pin) => pin.at).concat(data.boundary);
        const [x0, x1, y0, y1] = points.length ? edgesOf(points) : [-60, 60, -60, 60];
        const shape = PICTURE.width / PICTURE.height;
        const high = Math.max(((y1 - y0) / 2) * 1.3 + 25, (((x1 - x0) / 2) * 1.3 + 25) / shape, 50);
        const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
        return { west: cx - high * shape, east: cx + high * shape, south: cy - high, north: cy + high };
    }

    /* ---------- The campus picture ---------- */

    /** The Campus map's own streets and buildings, in quieter colors and without the names of shops. */
    function quietStyle(style) {
        const left = /^(poi_|natural_earth|building-3d|road_one_way|highway-shield|road_shield|label_|airport|boundary|landuse_residential|landuse_school|landuse_hospital|landuse_cemetery|road_area_pattern|park)/;
        style.layers = style.layers.filter((layer) => !left.test(layer.id)).map((layer) => {
            const paint = Object.assign({}, layer.paint);
            const layout = Object.assign({}, layer.layout);
            const next = Object.assign({}, layer, { paint, layout });
            if (layer.id === "background") {
                paint["background-color"] = "#f3f5f8";
            } else if (layer.id === "building") {
                delete next.maxzoom;
                next.paint = { "fill-color": "#dde2ea", "fill-outline-color": "#c6cedb" };
            } else if (/^(landcover_grass|landcover_wood|landuse_pitch|landuse_track)$/.test(layer.id)) {
                Object.assign(paint, { "fill-color": "#e4eddf", "fill-opacity": 1 });
            } else if (layer.type === "line" && /^(road|tunnel|bridge)_/.test(layer.id)) {
                paint["line-color"] = /casing/.test(layer.id) && !/path_pedestrian/.test(layer.id) ? "#cdd4df" : "#ffffff";
            } else if (/^highway-name/.test(layer.id)) {
                Object.assign(paint, { "text-color": "#8a94a3", "text-halo-color": "#ffffff", "text-halo-width": 1.4 });
                layout["text-size"] = 11.5;
            }
            return next;
        });
        return style;
    }

    let styleLoading = null;
    const taken = new Map();

    /**
     * Takes the picture of the area once and keeps it. Returns whether there is one: without the
     * internet or WebGL the map is drawn on a plain background, and the walks still show.
     */
    async function takePicture(data) {
        if (!window.maplibregl) {
            return false;
        }
        const { area } = data;
        const key = "campus:" + data.middle.map((v) => v.toFixed(5)).concat([area.west, area.south, area.east].map(Math.round)).join(",");
        if (!taken.has(key)) {
            taken.set(key, photograph(data, key).catch((error) => {
                console.warn("Reports: the campus picture could not be drawn. " + error.message);
                taken.delete(key);
                return false;
            }));
        }
        const done = await taken.get(key);
        if (done) {
            data.picture = key;
            // The latest few are enough: a period or an office somebody goes back to.
            Array.from(taken.keys()).filter((old) => old !== key).slice(0, -5).forEach((old) => {
                taken.delete(old);
                Kit.dropPicture(old);
            });
        }
        return done;
    }

    async function photograph(data, key) {
        styleLoading = styleLoading || fetch(STYLE_URL).then((response) => response.json()).then(quietStyle).catch((error) => {
            styleLoading = null;
            throw error;
        });
        const style = await styleLoading;
        const { area, middle, north } = data;
        const center = [middle[1] + (area.west + area.east) / 2 / data.east, middle[0] + (area.south + area.north) / 2 / north];
        const pixelsPerMetre = PICTURE.width / (area.east - area.west);
        const zoom = Math.log2((pixelsPerMetre * 2 * Math.PI * EARTH_RADIUS * Math.cos((center[1] * Math.PI) / 180)) / 512);
        const host = document.createElement("div");
        host.setAttribute("aria-hidden", "true");
        host.style.cssText = "position:fixed;left:-9999px;top:0;width:" + PICTURE.width + "px;height:" + PICTURE.height + "px";
        document.body.append(host);
        let map = null;
        try {
            map = new window.maplibregl.Map({
                container: host, style, center, zoom, pixelRatio: PICTURE.sharp, attributionControl: false, interactive: false, fadeDuration: 0,
                canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
            });
            await new Promise((resolve, reject) => {
                const late = window.setTimeout(() => reject(new Error("The map took too long.")), PICTURE.wait);
                map.once("idle", () => {
                    window.clearTimeout(late);
                    resolve();
                });
            });
            const blob = await new Promise((resolve) => map.getCanvas().toBlob(resolve, "image/jpeg", 0.86));
            await Kit.setPicture(key, blob);
            return true;
        } finally {
            if (map) {
                map.remove();
            }
            host.remove();
        }
    }

    /* ---------- Drawing ---------- */

    /** A curve through every GPS reading: it only rounds the corners between them. */
    function curve(p) {
        if (p.length < 3) {
            return p;
        }
        const mirror = (a, b) => [2 * a[0] - b[0], 2 * a[1] - b[1]];
        const mix = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
        const knot = (a, b) => Math.max(Math.sqrt(distance(a, b)), 0.001);
        const out = [];
        for (let i = 0; i < p.length - 1; i++) {
            const a = i ? p[i - 1] : mirror(p[0], p[1]);
            const b = p[i];
            const c = p[i + 1];
            const d = i + 2 < p.length ? p[i + 2] : mirror(p[p.length - 1], p[p.length - 2]);
            const t1 = knot(a, b);
            const t2 = t1 + knot(b, c);
            const t3 = t2 + knot(c, d);
            for (let k = 0; k < 6; k++) {
                const t = t1 + ((t2 - t1) * k) / 6;
                const a1 = mix(a, b, t / t1);
                const a2 = mix(b, c, (t - t1) / (t2 - t1));
                const a3 = mix(c, d, (t - t2) / (t3 - t2));
                out.push(mix(mix(a1, a2, t / t2), mix(a2, a3, (t - t1) / (t3 - t1)), (t - t1) / (t2 - t1)));
            }
        }
        return out.concat([p[p.length - 1]]);
    }

    /**
     * The line without the points nobody can see: the ones nearer than `near` to a straight line
     * between the points that stay. Hundreds of walks stay quick to draw.
     */
    function thinned(points, near) {
        const keep = new Uint8Array(points.length);
        keep[0] = keep[points.length - 1] = 1;
        const parts = [[0, points.length - 1]];
        while (parts.length) {
            const [from, to] = parts.pop();
            const [ax, ay] = points[from];
            const [dx, dy] = [points[to][0] - ax, points[to][1] - ay];
            const long = dx * dx + dy * dy;
            let most = near * near;
            let at = 0;
            for (let i = from + 1; i < to; i++) {
                const [px, py] = [points[i][0] - ax, points[i][1] - ay];
                const along = long ? Math.max(0, Math.min(1, (px * dx + py * dy) / long)) : 0;
                const off = (px - along * dx) ** 2 + (py - along * dy) ** 2;
                if (off > most) {
                    most = off;
                    at = i;
                }
            }
            if (at) {
                keep[at] = 1;
                parts.push([from, at], [at, to]);
            }
        }
        return points.filter((_, index) => keep[index]);
    }

    /** How the metres fit the box: all the given points with room around them, never past the picture. */
    function viewFor(points, box, room, area) {
        const [x0, x1, y0, y1] = edgesOf(points);
        let m = Math.max((x1 - x0) / (box.w - room.x * 2), (y1 - y0) / (box.h - room.y * 2), room.min || 0.1);
        m = Math.min(m, (area.east - area.west) / box.w, (area.north - area.south) / box.h);
        const keep = (value, low, high, half) => Math.min(high - half, Math.max(low + half, value));
        const cx = keep((x0 + x1) / 2, area.west, area.east, (box.w * m) / 2);
        const cy = keep((y0 + y1) / 2, area.south, area.north, (box.h * m) / 2);
        return { m, at: (p) => [box.x + box.w / 2 + (p[0] - cx) / m, box.y + box.h / 2 - (p[1] - cy) / m] };
    }

    /** How long some metres are: bottom left, or the next corner when an office or a gate is there. */
    function scaleBar(page, box, view, f, pins) {
        const metres = [5, 10, 20, 50, 100, 200].filter((v) => v / view.m <= Math.min(110 * f, box.w * 0.3)).pop() || 5;
        const w = metres / view.m;
        const [wide, high, edge] = [w + 10 * f, 19 * f, 5 * f];
        const [right, bottom] = [box.x + box.w - edge - wide, box.y + box.h - edge - high];
        const corners = [[box.x + edge, bottom], [right, bottom], [box.x + edge, box.y + edge], [right, box.y + edge]];
        const covers = ([left, top], [px, py]) => px > left - 6 * f && px < left + wide + 6 * f && py > top - 6 * f && py < top + high + 6 * f;
        const [left, top] = corners.find((corner) => !pins.some((pin) => covers(corner, pin))) || corners[0];
        const [x, y] = [left + 5 * f, top + 13 * f];
        page.rect(left, top, wide, high, { f: "#ffffff", o: 0.86, r: 3 * f });
        page.text(metres + " m", x + w / 2, y - 4 * f, 7 * f, { a: "middle", c: COLOR.ink, w: 600 });
        page.path([[x, y - 2.5 * f], [x, y + 1], [x + w, y + 1], [x + w, y - 2.5 * f]], { s: COLOR.ink, sw: 1.1 * f });
    }

    function northArrow(page, box, f) {
        const x = box.x + box.w - 17 * f;
        const y = box.y + 19 * f;
        page.dot(x, y, 11.5 * f, { f: "#ffffff", o: 0.9 });
        page.path([[x, y - 8.5 * f], [x + 3.6 * f, y + 1.5 * f], [x, y - 0.5 * f], [x - 3.6 * f, y + 1.5 * f]], { f: COLOR.ink, close: true });
        page.text("N", x, y + 8.6 * f, 6.6 * f, { a: "middle", c: COLOR.ink, w: 700 });
    }

    const officePin = (page, x, y, r, quiet) => page.dot(x, y, r + 1.3, { f: "#ffffff" }).dot(x, y, r, { f: quiet ? QUIET : COLOR.blue });
    const gatePin = (page, x, y, r) => page
        .rect(x - r - 1.3, y - r - 1.3, r * 2 + 2.6, r * 2 + 2.6, { f: "#ffffff", r: 2 })
        .rect(x - r, y - r, r * 2, r * 2, { f: COLOR.green, r: 1.2 });

    /** Repeatable random numbers, so the same map always gets the same labels. */
    function seeded(seed) {
        let a = (seed * 2654435761) >>> 0;
        return () => {
            a = (a + 0x6d2b79f5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    /** Finds a place for every label: near its pin, off the walks, off the other labels. */
    function placeLabels(items, box, tracks, f, keepOut) {
        const cell = 5 * f;
        const columns = Math.ceil(box.w / cell);
        const rows = Math.ceil(box.h / cell);
        const busy = new Uint8Array(columns * rows);
        const indexOf = (x, y) => {
            const c = Math.floor((x - box.x) / cell);
            const r = Math.floor((y - box.y) / cell);
            return c < 0 || r < 0 || c >= columns || r >= rows ? -1 : r * columns + c;
        };
        const at = (x, y) => {
            const index = indexOf(x, y);
            return index < 0 ? 0 : busy[index];
        };
        tracks.forEach((track) => track.forEach((p) => {
            const index = indexOf(p[0], p[1]);
            if (index >= 0) {
                busy[index] = 1;
            }
        }));
        const hit = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
        const cross = (p, q, r, s) => {
            const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
            return side(p, q, r) !== side(p, q, s) && side(r, s, p) !== side(r, s, q);
        };
        const near = (p, a, b) => {
            const long = distance(a, b) || 1;
            const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (long * long)));
            return distance(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        };
        const through = (b, p, q) => {
            for (let k = 1; k < 12; k++) {
                const x = p[0] + ((q[0] - p[0]) * k) / 12;
                const y = p[1] + ((q[1] - p[1]) * k) / 12;
                if (x > b.x - 3 && x < b.x + b.w + 3 && y > b.y - 3 && y < b.y + b.h + 3) {
                    return true;
                }
            }
            return false;
        };
        const pins = items.map((item) => item.xy);

        // Every place a label could go, the best first.
        const choices = items.map((item, index) => {
            const list = [];
            const [px, py] = item.xy;
            for (let d = 14; d <= 230; d += 12) {
                for (let angle = 0; angle < 360; angle += 15) {
                    const ux = Math.cos((angle * Math.PI) / 180);
                    const uy = Math.sin((angle * Math.PI) / 180);
                    const cx = px + ux * (d * f + (item.w / 2) * Math.abs(ux));
                    const cy = py + uy * (d * f + (item.h / 2) * Math.abs(uy));
                    const b = { x: cx - item.w / 2, y: cy - item.h / 2, w: item.w, h: item.h };
                    if (b.x < box.x + 6 || b.y < box.y + 6 || b.x + b.w > box.x + box.w - 6 || b.y + b.h > box.y + box.h - 6) {
                        continue;
                    }
                    if (keepOut.some((k) => hit(b, k, 4)) || pins.some((p) => hit(b, { x: p[0] - 5 * f, y: p[1] - 5 * f, w: 10 * f, h: 10 * f }, 2))) {
                        continue;
                    }
                    const end = [Math.max(b.x, Math.min(b.x + b.w, px)), Math.max(b.y, Math.min(b.y + b.h, py))];
                    let cost = d * 0.55;
                    for (let x = b.x; x <= b.x + b.w; x += cell) {
                        for (let y = b.y; y <= b.y + b.h; y += cell) {
                            cost += at(x, y) * 7;
                        }
                    }
                    const steps = Math.ceil(distance(end, item.xy) / cell);
                    for (let k = 2; k < steps; k++) {
                        cost += at(px + ((end[0] - px) * k) / steps, py + ((end[1] - py) * k) / steps) * 2.2;
                    }
                    pins.forEach((p, other) => {
                        if (other !== index && distance(p, item.xy) > 2) {
                            const gap = near(p, item.xy, end);
                            cost += gap < 6 * f ? (6 * f - gap) * 5 : 0;
                        }
                    });
                    list.push({ b, end, cost });
                }
            }
            return list.sort((a, b) => a.cost - b.cost).slice(0, 160);
        });

        // Several tries in a different order; the one with the least trouble wins.
        const random = seeded(9);
        let best = null;
        for (let round = 0; round < 90; round++) {
            const order = items.map((_, index) => index);
            if (round) {
                for (let i = order.length - 1; i > 0; i--) {
                    const j = Math.floor(random() * (i + 1));
                    [order[i], order[j]] = [order[j], order[i]];
                }
            } else {
                order.sort((a, b) => pins[a][1] - pins[b][1]);
            }
            const done = [];
            let total = 0;
            for (const index of order) {
                let chosen = null;
                let low = Infinity;
                for (const choice of choices[index]) {
                    if (choice.cost >= low) {
                        break;
                    }
                    let cost = choice.cost;
                    let clash = false;
                    for (const other of done) {
                        if (hit(choice.b, other.b, 3 * f) || through(other.b, choice.end, pins[index]) || through(choice.b, other.end, other.xy)) {
                            clash = true;
                            break;
                        }
                        cost += cross(choice.end, pins[index], other.end, other.xy) ? 90 : 0;
                    }
                    if (!clash && cost < low) {
                        low = cost;
                        chosen = choice;
                    }
                }
                if (chosen) {
                    done.push({ item: items[index], b: chosen.b, end: chosen.end, xy: pins[index] });
                    total += low;
                } else {
                    total += 900;
                }
                if (best && total >= best.total) {
                    break;
                }
            }
            if (!best || total < best.total) {
                best = { total, done };
            }
        }
        return best.done;
    }

    /**
     * Draws the map in a box. o: f text size factor, office (a code: only its walks), labels (names
     * and numbers), drawn (also the routes drawn in Campus map), room, thick, dots, north, r corner.
     */
    function drawMap(page, box, data, o = {}) {
        const f = o.f || 1;
        const walks = o.office ? data.walks.filter((walk) => walk.offices.includes(o.office)) : data.walks;
        const shown = (o.office ? data.offices.filter((office) => office.code === o.office) : data.offices).filter((office) => office.pin);
        const usedGates = data.gates.filter((gate, index) => (o.labels ? gate.in + gate.out : walks.some((walk) => walk.gateIn === index || walk.gateOut === index)));
        const all = shown.map((office) => office.pin).concat(usedGates.map((gate) => gate.at), walks.flatMap((walk) => walk.points));
        const fit = all.length ? all : data.gates.concat(data.pins).map((pin) => pin.at).concat(data.boundary);
        const view = viewFor(fit.length ? fit : [[0, 0]], box, o.room || { x: 26 * f, y: 26 * f, min: 0.11 }, data.area);
        const at = view.at;
        const tracks = [];
        page.clip(box.x, box.y, box.w, box.h, o.r ?? 6, () => {
            const corner = at([data.area.west, data.area.north]);
            const other = at([data.area.east, data.area.south]);
            page.rect(box.x, box.y, box.w, box.h, { f: "#f3f5f8" });
            page.picture(data.picture, corner[0], corner[1], other[0] - corner[0], other[1] - corner[1]);
            if (data.boundary.length > 2) {
                const edge = data.boundary.map(at);
                page.path(edge, { f: COLOR.blue, o: 0.035, close: true }).path(edge, { s: COLOR.blue, sw: 1.1 * f, d: [5 * f, 4 * f], o: 0.75, close: true });
            }
            if (o.drawn) {
                data.routes.filter((route) => !o.office || route.office === o.office).forEach((route) => {
                    const line = route.points.map(at);
                    page.path(line, { s: "#ffffff", sw: 3.4 * f, o: 0.8 }).path(line, { s: COLOR.muted, sw: 1.5 * f, d: [4 * f, 3.5 * f] });
                });
            }
            const faint = Math.max(0.15, Math.min(0.5, 1.7 / Math.sqrt(walks.length || 1)));
            const thick = (o.thick || 2.4) * f;
            const near = walks.length > 100 ? 0.3 : 0.1;
            walks.forEach((walk) => {
                let from = 0;
                walk.gaps.concat([walk.points.length]).forEach((end) => {
                    const run = walk.points.slice(from, end);
                    if (run.length > 1) {
                        const line = thinned(curve(run).map(at), near);
                        tracks.push(line);
                        page.path(line, { s: WALK, sw: thick, o: faint });
                    }
                    if (from) {
                        page.path([walk.points[from - 1], walk.points[from]].map(at), { s: WALK, sw: thick * 0.8, o: Math.min(0.8, faint + 0.25), d: [0.1, 4.5 * f] });
                    }
                    from = end;
                });
            });
            if (showsReadings(walks) && o.dots !== false) {
                walks.forEach((walk) => walk.points.map(at).forEach((p) => page.dot(p[0], p[1], 2.1 * f, { f: READING, s: "#ffffff", sw: 0.8 * f })));
            }
            if (!o.office) {
                data.pins.filter((pin) => !shown.some((office) => office.code === pin.code)).map((pin) => at(pin.at)).forEach((p) => officePin(page, p[0], p[1], 2.6 * f, true));
            }

            const items = usedGates.map((gate) => ({
                xy: at(gate.at), kind: "gate", top: gate.name,
                sub: gate.use === "in" ? gate.in + " in" : gate.use === "out" ? gate.out + " out" : gate.in + " in · " + gate.out + " out",
            }));
            shown.forEach((office) => items.push({
                xy: at(office.pin), kind: "office", top: office.name,
                sub: many(office.count, "walk", "walks") + (office.typical === null ? "" : " · " + walkText(office.typical)),
            }));
            if (data.busiest && !o.office && o.labels) {
                items.push({ xy: at(data.busiest.at), kind: "spot", top: "Busiest walkway", sub: data.busiest.count + " of " + walks.length + " walks pass here" });
            }
            const drawPins = () => items.forEach((item) => {
                const [x, y] = item.xy;
                if (item.kind === "spot") {
                    page.dot(x, y, 7 * f, { s: "#ffffff", sw: 4 * f, o: 0.9 }).dot(x, y, 7 * f, { s: COLOR.orange, sw: 2.2 * f });
                } else if (item.kind === "gate") {
                    gatePin(page, x, y, 3.6 * f);
                } else {
                    officePin(page, x, y, 3.7 * f);
                }
            });
            if (o.labels) {
                const [big, small] = [7.6 * f, 7.2 * f];
                items.forEach((item) => {
                    item.w = Math.max(widthOf(item.top, big, 700), widthOf(item.sub, small, 400)) + 13 * f;
                    item.h = 25 * f;
                });
                // The scale and the north arrow keep their corners.
                const keepOut = [{ x: box.x, y: box.y + box.h - 28 * f, w: 90 * f, h: 28 * f }, { x: box.x + box.w - 34 * f, y: box.y, w: 34 * f, h: 34 * f }];
                const placed = placeLabels(items, box, tracks, f, keepOut);
                const lineColor = { spot: SPOT, gate: COLOR.green, office: COLOR.navy };
                const edgeColor = { spot: SPOT, gate: COLOR.green, office: COLOR.blue };
                placed.forEach((label) => {
                    page.path([label.xy, label.end], { s: "#ffffff", sw: 2.6 * f, o: 0.85 }).path([label.xy, label.end], { s: lineColor[label.item.kind], sw: 0.9 * f });
                });
                drawPins();
                placed.forEach(({ b, item }) => {
                    page.rect(b.x, b.y, b.w, b.h, { f: "#ffffff", s: edgeColor[item.kind], sw: 0.8 * f, r: 4 * f })
                        .text(item.top, b.x + b.w / 2, b.y + 10.4 * f, big, { a: "middle", w: 700, c: COLOR.ink })
                        .text(item.sub, b.x + b.w / 2, b.y + 20 * f, small, { a: "middle", c: COLOR.text });
                });
                page.unplaced = items.length - placed.length;
            } else {
                drawPins();
            }
            // With labels, the bottom left corner is kept free for it.
            scaleBar(page, box, view, f, o.labels ? [] : items.map((item) => item.xy));
            if (o.north !== false) {
                northArrow(page, box, f);
            }
        });
        page.rect(box.x, box.y, box.w, box.h, { s: COLOR.rule, sw: 0.8, r: o.r ?? 6 });
    }

    /** With only a few walks, each GPS reading is shown as a dot. */
    const showsReadings = (walks) => walks.length <= 12;

    /** The map key: what each line and sign means. Draws in rows; returns the y under it. */
    function mapKey(page, x, y, width, data, o = {}) {
        const f = o.f || 1;
        const size = 7.8 * f;
        const line = (look) => (a, b) => page.path([[a, b], [a + 20 * f, b]], look);
        const items = [
            ["One visitor’s walk", line({ s: WALK, sw: 2.6 * f, o: 0.42 })],
            ["Darker: more people walked there", line({ s: WALK, sw: 2.6 * f })],
            ["Office", (a, b) => officePin(page, a + 10 * f, b, 3.7 * f)],
            ["Gate", (a, b) => gatePin(page, a + 10 * f, b, 3.6 * f)],
        ];
        if (data.boundary.length > 2) {
            items.push(["Campus boundary", line({ s: COLOR.blue, sw: 1.2 * f, d: [5 * f, 4 * f] })]);
        }
        if (data.busiest && !o.office) {
            items.push(["Busiest walkway", (a, b) => page.dot(a + 10 * f, b, 5 * f, { s: COLOR.orange, sw: 2 * f })]);
        }
        if (data.walks.length && showsReadings(data.walks)) {
            items.push(["One GPS reading", (a, b) => page.dot(a + 10 * f, b, 2.4 * f, { f: READING })]);
        }
        if (data.gaps) {
            items.push(["No signal: the way between is unknown", line({ s: WALK, sw: 2 * f, d: [0.1, 4.5 * f] })]);
        }
        if (o.drawn) {
            items.push(["Route drawn in Campus map", line({ s: COLOR.muted, sw: 1.5 * f, d: [4 * f, 3.5 * f] })]);
        }
        // Each one goes in the first row with room for it.
        const rows = [];
        items.forEach(([label, mark]) => {
            const w = 26 * f + widthOf(label, size, 400) + 13 * f;
            let row = rows.findIndex((used) => used + w - 13 * f <= width);
            if (row < 0) {
                row = rows.push(0) - 1;
            }
            const cx = x + rows[row];
            const cy = y + 6 * f + row * 14 * f;
            mark(cx, cy - 2.6 * f);
            page.text(label, cx + 26 * f, cy, size, { c: COLOR.text });
            rows[row] += w;
        });
        return y + rows.length * 14 * f;
    }

    Object.assign(Kit, { mapData, takePicture, drawMap, mapKey, walkText, distance, many });
})(window.ReportKit);
