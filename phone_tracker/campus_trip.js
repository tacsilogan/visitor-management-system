// Admin › Campus map › Try a trip (NEXT_STOP.md): pick two places and see the way the visitor app
// would plan between them, or why it can't. Nothing is saved. The overview also warns about offices
// whose walking routes don't touch the walkways the other offices use: a visitor going from another
// office to one of them gets the straight dotted pointer instead of a way along the paths.
//
// WalkwayNetwork below is the app's WalkwayPlanner (visitor_app/.../navigation/WalkwayPlanner.kt)
// line for line, without the spoken turns: the same joining rules and distances, so the trip shown
// here is the one a phone plans. Change both together.
(function () {
    "use strict";

    /* ---------- The walkway network (WalkwayPlanner.kt) ---------- */

    /** A visitor farther than this from every walkway gets the straight pointer instead. */
    const JOIN_MAX_METERS = 40;
    /** A target farther than this from every walkway gets the straight pointer instead. */
    const FINISH_MAX_METERS = 30;
    /** Walking off the recorded walkways counts this many times as far. */
    const OFF_WALKWAY_FACTOR = 2;
    /** Only walkways within this much of the nearest one are stepped onto or off. */
    const NEARER_WALKWAY_SLACK_METERS = 5;
    /** Onto a walkway at its nearest point: at most this much farther. */
    const STRAIGHT_ACROSS_SLACK_METERS = 0.5;
    /** Two routes recorded along the same walkway lie within this distance of each other... */
    const TOGETHER_METERS = 6;
    /** ...for at least this far, before they are treated as one walkway. */
    const TOGETHER_RUN_METERS = 10;
    /** A route starting this close to another route joins it (routes from one gate). */
    const START_LINK_METERS = 10;
    /** A route ending this close to another route joins it. */
    const END_LINK_METERS = 4;
    const TRANSFER_PENALTY_METERS = 3;
    const NODE_SPACING_METERS = 5;
    const PARALLEL_COSINE = 0.85;
    const PARALLEL_EPSILON = 1e-9;
    const MIN_STEP_METERS = 0.3;
    const DUPLICATE_METERS = 0.3;
    const CELL_METERS = 20;
    const METERS_PER_DEGREE = 111194.93;
    /**
     * A way the visitor must not use (GATE_TYPES.md): the office routes that start at it are
     * closed this close to the gate. Only those, the way in or out through the gate: the
     * crossings stay open, so a visitor may walk the sidewalk in front of a way out only to the
     * way in beside it.
     */
    const AVOID_GATE_METERS = 12;
    /** A visitor (or target) already that close to such a gate may still leave it (reach it): the zone shrinks to this short of them. */
    const AVOID_MARGIN_METERS = 2;
    /**
     * An office's route starts at the nearest gate within this (the Campus map's own limit for a
     * route starting at a gate).
     */
    const GATE_START_METERS = 40;
    /** An avoided gate this close to a known gate is that gate. */
    const SAME_GATE_METERS = 0.5;

    /** A small binary heap of [cost, node], cheapest first. */
    function Heap() {
        this.items = [];
    }
    Heap.prototype.push = function (item) {
        const items = this.items;
        items.push(item);
        let index = items.length - 1;
        while (index > 0) {
            const parent = (index - 1) >> 1;
            if (items[parent][0] <= items[index][0]) {
                break;
            }
            [items[parent], items[index]] = [items[index], items[parent]];
            index = parent;
        }
    };
    Heap.prototype.pop = function () {
        const items = this.items;
        const top = items[0];
        const last = items.pop();
        if (items.length) {
            items[0] = last;
            let index = 0;
            for (;;) {
                const left = index * 2 + 1;
                const right = left + 1;
                let smallest = index;
                if (left < items.length && items[left][0] < items[smallest][0]) {
                    smallest = left;
                }
                if (right < items.length && items[right][0] < items[smallest][0]) {
                    smallest = right;
                }
                if (smallest === index) {
                    break;
                }
                [items[smallest], items[index]] = [items[index], items[smallest]];
                index = smallest;
            }
        }
        return top;
    };

    /**
     * Joins recorded routes ({ id, office_code, name, points: [[lat, lng], ...] }) into one walkway
     * network. Routes connect only where they really meet: where they cross, where they run
     * together (within TOGETHER_METERS for TOGETHER_RUN_METERS), where one starts beside another
     * (routes from one gate), or where one ends right on another.
     */
    function WalkwayNetwork(routes) {
        const usable = [];
        (routes || []).forEach(function (route) {
            const points = (route.points || []).filter(function (point, index, all) {
                return index === 0 || point[0] !== all[index - 1][0] || point[1] !== all[index - 1][1];
            });
            if (points.length >= 2) {
                usable.push({ route: route, points: points });
            }
        });
        this.routes = usable.map(function (item) { return item.route; });
        this.walkwayOffice = usable.map(function (item) { return String(item.route.office_code); });
        const first = usable.length ? usable[0].points[0] : [0, 0];
        this.originLatitude = first[0];
        this.originLongitude = first[1];
        this.metersPerLongitude = METERS_PER_DEGREE * Math.cos(this.originLatitude * Math.PI / 180);

        const self = this;
        const xs = [];
        const ys = [];
        const walkwayOf = [];
        const walkwayNodes = [];
        const fromList = [];
        const toList = [];
        usable.forEach(function (item, walkwayIndex) {
            const start = xs.length;
            let previousX = 0;
            let previousY = 0;
            item.points.forEach(function (point, index) {
                const x = self.toX(point[1]);
                const y = self.toY(point[0]);
                if (index > 0) {
                    const length = Math.hypot(x - previousX, y - previousY);
                    if (length < MIN_STEP_METERS) {
                        return;
                    }
                    // Points every few meters, so routes that meet can be joined where they meet.
                    const pieces = Math.ceil(length / NODE_SPACING_METERS);
                    for (let piece = 1; piece < pieces; piece++) {
                        const fraction = piece / pieces;
                        xs.push(previousX + (x - previousX) * fraction);
                        ys.push(previousY + (y - previousY) * fraction);
                        walkwayOf.push(walkwayIndex);
                    }
                }
                xs.push(x);
                ys.push(y);
                walkwayOf.push(walkwayIndex);
                previousX = x;
                previousY = y;
            });
            const end = xs.length - 1;
            walkwayNodes.push([start, end]);
            for (let node = start; node < end; node++) {
                fromList.push(node);
                toList.push(node + 1);
            }
        });
        this.xs = xs;
        this.ys = ys;
        this.walkwayOf = walkwayOf;
        this.walkwayNodes = walkwayNodes;
        this.segmentFrom = fromList;
        this.segmentTo = toList;
        this.segmentCells = new Map();
        for (let segment = 0; segment < fromList.length; segment++) {
            const a = fromList[segment];
            const b = toList[segment];
            this.forEachCell(Math.min(xs[a], xs[b]), Math.min(ys[a], ys[b]), Math.max(xs[a], xs[b]), Math.max(ys[a], ys[b]), function (cell) {
                if (!self.segmentCells.has(cell)) {
                    self.segmentCells.set(cell, []);
                }
                self.segmentCells.get(cell).push(segment);
            });
        }

        // Where two routes cross, a junction exactly at the crossing joins the four ends.
        const walkwayNodeCount = xs.length;
        const junctionEdges = [];
        for (let segment = 0; segment < fromList.length; segment++) {
            const a = fromList[segment];
            const b = toList[segment];
            const candidates = new Set();
            this.forEachCell(Math.min(xs[a], xs[b]), Math.min(ys[a], ys[b]), Math.max(xs[a], xs[b]), Math.max(ys[a], ys[b]), function (cell) {
                (self.segmentCells.get(cell) || []).forEach(function (other) { candidates.add(other); });
            });
            candidates.forEach(function (other) {
                if (other <= segment) {
                    return;
                }
                const c = fromList[other];
                const d = toList[other];
                if (walkwayOf[c] === walkwayOf[a]) {
                    return;
                }
                const crossing = crossingPoint(xs[a], ys[a], xs[b], ys[b], xs[c], ys[c], xs[d], ys[d]);
                if (!crossing) {
                    return;
                }
                const junction = xs.length;
                xs.push(crossing[0]);
                ys.push(crossing[1]);
                walkwayOf.push(walkwayOf[a]);
                [a, b, c, d].forEach(function (end) {
                    junctionEdges.push([junction, end, Math.hypot(crossing[0] - xs[end], crossing[1] - ys[end])]);
                });
            });
        }
        this.isEmpty = fromList.length === 0;

        const neighbors = xs.map(function () { return new Map(); });
        function link(a, b, cost) {
            if (a === b) {
                return;
            }
            const known = neighbors[a].get(b);
            if (known === undefined || cost < known) {
                neighbors[a].set(b, cost);
                neighbors[b].set(a, cost);
            }
        }
        const distance = function (a, b) { return Math.hypot(xs[a] - xs[b], ys[a] - ys[b]); };
        for (let segment = 0; segment < fromList.length; segment++) {
            link(fromList[segment], toList[segment], distance(fromList[segment], toList[segment]));
        }
        junctionEdges.forEach(function (edge) { link(edge[0], edge[1], edge[2]); });
        // Junctions are left out here: they belong to two walkways at once.
        const nodeCells = new Map();
        for (let node = 0; node < walkwayNodeCount; node++) {
            const key = this.cellKey(xs[node], ys[node]);
            if (!nodeCells.has(key)) {
                nodeCells.set(key, []);
            }
            nodeCells.get(key).push(node);
        }
        function nearestOnWalkway(node, walkway, radius) {
            let best = null;
            let bestDistance = radius;
            self.forEachCell(xs[node] - radius, ys[node] - radius, xs[node] + radius, ys[node] + radius, function (cell) {
                (nodeCells.get(cell) || []).forEach(function (other) {
                    if (walkwayOf[other] === walkway) {
                        const d = distance(node, other);
                        if (d <= bestDistance) {
                            bestDistance = d;
                            best = other;
                        }
                    }
                });
            });
            return best;
        }

        // Only walkways whose areas overlap (plus a margin) can meet.
        const boxes = walkwayNodes.map(function (range) {
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (let node = range[0]; node <= range[1]; node++) {
                minX = Math.min(minX, xs[node]);
                minY = Math.min(minY, ys[node]);
                maxX = Math.max(maxX, xs[node]);
                maxY = Math.max(maxY, ys[node]);
            }
            return [minX, minY, maxX, maxY];
        });
        function mayMeet(a, b) {
            const margin = START_LINK_METERS;
            return a !== b && boxes[a][0] - margin <= boxes[b][2] && boxes[b][0] - margin <= boxes[a][2]
                && boxes[a][1] - margin <= boxes[b][3] && boxes[b][1] - margin <= boxes[a][3];
        }
        function direction(node, range) {
            const before = Math.max(range[0], node - 1);
            const after = Math.min(range[1], node + 1);
            return [xs[after] - xs[before], ys[after] - ys[before]];
        }
        function parallel(node, range, other, otherRange) {
            const a = direction(node, range);
            const b = direction(other, otherRange);
            const lengths = Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1]);
            return lengths > 0 && Math.abs(a[0] * b[0] + a[1] * b[1]) / lengths >= PARALLEL_COSINE;
        }

        // A route starting beside another route (several routes from one gate, or a route
        // branching off another), or ending on one. Ends must practically touch: two offices'
        // doors a few meters apart may be on opposite sides of a wall.
        walkwayNodes.forEach(function (range, walkway) {
            [[range[0], START_LINK_METERS], [range[1], END_LINK_METERS]].forEach(function (pair) {
                for (let other = 0; other < walkwayNodes.length; other++) {
                    if (!mayMeet(walkway, other)) {
                        continue;
                    }
                    const near = nearestOnWalkway(pair[0], other, pair[1]);
                    if (near !== null) {
                        link(pair[0], near, distance(pair[0], near) + TRANSFER_PENALTY_METERS);
                    }
                }
            });
        });

        // Routes running together along the same walkway (recorded twice, a few meters apart).
        walkwayNodes.forEach(function (range, walkway) {
            for (let other = 0; other < walkwayNodes.length; other++) {
                if (!mayMeet(walkway, other)) {
                    continue;
                }
                let run = [];
                const closeRun = function () {
                    if (run.length >= 2 && distance(run[0][0], run[run.length - 1][0]) >= TOGETHER_RUN_METERS) {
                        run.forEach(function (pair) { link(pair[0], pair[1], distance(pair[0], pair[1]) + TRANSFER_PENALTY_METERS); });
                    }
                    run = [];
                };
                for (let node = range[0]; node <= range[1]; node++) {
                    const match = nearestOnWalkway(node, other, TOGETHER_METERS);
                    if (match !== null && parallel(node, range, match, walkwayNodes[other])) {
                        run.push([node, match]);
                    } else {
                        closeRun();
                    }
                }
                closeRun();
            }
        });

        this.edgesTo = neighbors.map(function (map) { return Array.from(map.keys()); });
        this.edgesCost = neighbors.map(function (map) { return Array.from(map.values()); });
    }

    WalkwayNetwork.prototype.toX = function (longitude) { return (longitude - this.originLongitude) * this.metersPerLongitude; };
    WalkwayNetwork.prototype.toY = function (latitude) { return (latitude - this.originLatitude) * METERS_PER_DEGREE; };
    WalkwayNetwork.prototype.toPoint = function (x, y) {
        return [this.originLatitude + y / METERS_PER_DEGREE, this.originLongitude + x / this.metersPerLongitude];
    };
    WalkwayNetwork.prototype.cellKey = function (x, y) {
        return Math.floor(x / CELL_METERS) + "," + Math.floor(y / CELL_METERS);
    };
    WalkwayNetwork.prototype.forEachCell = function (minX, minY, maxX, maxY, action) {
        const firstColumn = Math.floor(minX / CELL_METERS);
        const lastColumn = Math.floor(maxX / CELL_METERS);
        const firstRow = Math.floor(minY / CELL_METERS);
        const lastRow = Math.floor(maxY / CELL_METERS);
        for (let column = firstColumn; column <= lastColumn; column++) {
            for (let row = firstRow; row <= lastRow; row++) {
                action(column + "," + row);
            }
        }
    };

    /** The nearest point of each walkway stretch within `radius` meters of (x, y). */
    WalkwayNetwork.prototype.nearbySegments = function (x, y, radius) {
        const self = this;
        const found = new Set();
        this.forEachCell(x - radius, y - radius, x + radius, y + radius, function (cell) {
            (self.segmentCells.get(cell) || []).forEach(function (segment) { found.add(segment); });
        });
        const result = [];
        found.forEach(function (segment) {
            const a = self.segmentFrom[segment];
            const b = self.segmentTo[segment];
            const dx = self.xs[b] - self.xs[a];
            const dy = self.ys[b] - self.ys[a];
            const lengthSquared = dx * dx + dy * dy;
            const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((x - self.xs[a]) * dx + (y - self.ys[a]) * dy) / lengthSquared)) : 0;
            const qx = self.xs[a] + t * dx;
            const qy = self.ys[a] + t * dy;
            const d = Math.hypot(x - qx, y - qy);
            if (d <= radius) {
                const length = Math.hypot(dx, dy);
                result.push({ segment: segment, from: a, to: b, x: qx, y: qy, distance: d, fromFrom: t * length, fromTo: (1 - t) * length });
            }
        });
        return result;
    };

    /**
     * Where to step onto (or off) the walkways: the nearest point of each walkway, straight
     * across, and only walkways about as near as the nearest one.
     */
    WalkwayNetwork.prototype.nearestWalkways = function (found) {
        if (!found.length) {
            return found;
        }
        const walkwayOf = this.walkwayOf;
        const nearestOf = new Map();
        found.forEach(function (projection) {
            const walkway = walkwayOf[projection.from];
            if (!nearestOf.has(walkway) || projection.distance < nearestOf.get(walkway)) {
                nearestOf.set(walkway, projection.distance);
            }
        });
        const nearest = Math.min.apply(null, Array.from(nearestOf.values()));
        return found.filter(function (projection) {
            const own = nearestOf.get(walkwayOf[projection.from]);
            return projection.distance <= own + STRAIGHT_ACROSS_SLACK_METERS && own <= nearest + NEARER_WALKWAY_SLACK_METERS;
        });
    };

    /** Where a visitor at `point` steps onto the walkways (the app's entries). */
    WalkwayNetwork.prototype.entries = function (point) {
        return this.nearestWalkways(this.nearbySegments(this.toX(point[1]), this.toY(point[0]), JOIN_MAX_METERS));
    };

    /** Where a visitor steps off the walkways to reach `point`: along `office`'s own routes when it has any near it. */
    WalkwayNetwork.prototype.exits = function (point, office) {
        const self = this;
        const candidates = this.nearbySegments(this.toX(point[1]), this.toY(point[0]), FINISH_MAX_METERS);
        const own = office ? candidates.filter(function (projection) { return self.walkwayOffice[self.walkwayOf[projection.from]] === office; }) : [];
        return this.nearestWalkways(own.length ? own : candidates);
    };

    /** Meters from `point` to the nearest walkway, or Infinity when there is none. */
    WalkwayNetwork.prototype.metersToWalkway = function (point) {
        const x = this.toX(point[1]);
        const y = this.toY(point[0]);
        let best = Infinity;
        for (let segment = 0; segment < this.segmentFrom.length; segment++) {
            const a = this.segmentFrom[segment];
            const b = this.segmentTo[segment];
            const dx = this.xs[b] - this.xs[a];
            const dy = this.ys[b] - this.ys[a];
            const lengthSquared = dx * dx + dy * dy;
            const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((x - this.xs[a]) * dx + (y - this.ys[a]) * dy) / lengthSquared)) : 0;
            best = Math.min(best, Math.hypot(x - (this.xs[a] + t * dx), y - (this.ys[a] + t * dy)));
        }
        return best;
    };

    /** Which group of joined walkways each walkway belongs to: walkways in one group reach each other. */
    WalkwayNetwork.prototype.groups = function () {
        if (this.groupOf) {
            return this.groupOf;
        }
        const parent = this.xs.map(function (_, index) { return index; });
        function find(node) {
            while (parent[node] !== node) {
                parent[node] = parent[parent[node]];
                node = parent[node];
            }
            return node;
        }
        this.edgesTo.forEach(function (targets, node) {
            targets.forEach(function (next) {
                const a = find(node);
                const b = find(next);
                if (a !== b) {
                    parent[a] = b;
                }
            });
        });
        this.groupOf = this.walkwayNodes.map(function (range) { return find(range[0]); });
        return this.groupOf;
    };

    /** The groups the projections' walkways belong to. */
    WalkwayNetwork.prototype.groupsOf = function (projections) {
        const groups = this.groups();
        const walkwayOf = this.walkwayOf;
        return new Set(projections.map(function (projection) { return groups[walkwayOf[projection.from]]; }));
    };

    /** The two nearest points of two groups of walkways, and how far apart they are. */
    WalkwayNetwork.prototype.gap = function (groupsA, groupsB) {
        const groups = this.groups();
        const xs = this.xs;
        const ys = this.ys;
        const nodesA = [];
        const nodesB = [];
        this.walkwayNodes.forEach(function (range, walkway) {
            const list = groupsA.has(groups[walkway]) ? nodesA : (groupsB.has(groups[walkway]) ? nodesB : null);
            if (list) {
                for (let node = range[0]; node <= range[1]; node++) {
                    list.push(node);
                }
            }
        });
        let best = null;
        nodesA.forEach(function (a) {
            nodesB.forEach(function (b) {
                const d = Math.hypot(xs[a] - xs[b], ys[a] - ys[b]);
                if (!best || d < best.meters) {
                    best = { meters: d, a: a, b: b };
                }
            });
        });
        return best ? { meters: best.meters, from: this.toPoint(xs[best.a], ys[best.a]), to: this.toPoint(xs[best.b], ys[best.b]) } : null;
    };

    /**
     * The gate each walkway starts at, as an index into `gates` ([x, y]), or -1: the nearest gate
     * within GATE_START_METERS of an office's route's first point. A crossing (no office) starts
     * at none: it runs outside, between the gates.
     */
    WalkwayNetwork.prototype.gateStarts = function (gates) {
        const xs = this.xs;
        const ys = this.ys;
        return this.walkwayNodes.map(function (range, walkway) {
            if (!this.routes[walkway].office_code) {
                return -1;
            }
            let best = -1;
            let bestDistance = GATE_START_METERS;
            gates.forEach(function (gate, index) {
                const away = Math.hypot(gate[0] - xs[range[0]], gate[1] - ys[range[0]]);
                if (away <= bestDistance) {
                    best = index;
                    bestDistance = away;
                }
            });
            return best;
        }, this);
    };

    /**
     * The walkway points a walk must keep off to stay out of the gates in `avoid`
     * ([{latitude, longitude}]), or null when there are none: on the office routes that start at
     * such a gate (gateStarts), the points within AVOID_GATE_METERS of it. `gates`: every gate of
     * the campus, so a route from the gate beside one to avoid keeps its own gate. A zone around
     * the visitor or the target shrinks to leave them outside it.
     */
    WalkwayNetwork.prototype.blockedNodes = function (avoid, gates, px, py, tx, ty) {
        if (!avoid || !avoid.length) {
            return null;
        }
        const xs = this.xs;
        const ys = this.ys;
        const xy = function (gate) { return [this.toX(Number(gate.longitude)), this.toY(Number(gate.latitude))]; }.bind(this);
        // Every gate, then any gate to avoid that isn't among them.
        const known = (gates || []).map(xy);
        const avoided = avoid.map(function (gate) {
            const point = xy(gate);
            const index = known.findIndex(function (other) { return Math.hypot(other[0] - point[0], other[1] - point[1]) < SAME_GATE_METERS; });
            if (index !== -1) {
                return index;
            }
            known.push(point);
            return known.length - 1;
        });
        const starts = this.gateStarts(known);
        const walkwayOf = this.walkwayOf;
        const blocked = new Uint8Array(xs.length);
        let any = false;
        avoided.forEach(function (gateIndex) {
            const zx = known[gateIndex][0];
            const zy = known[gateIndex][1];
            let radius = AVOID_GATE_METERS;
            [[px, py], [tx, ty]].forEach(function (point) {
                const away = Math.hypot(point[0] - zx, point[1] - zy);
                if (away < radius) {
                    radius = Math.max(0, away - AVOID_MARGIN_METERS);
                }
            });
            if (radius <= 0) {
                return;
            }
            for (let node = 0; node < xs.length; node++) {
                if (starts[walkwayOf[node]] === gateIndex && Math.hypot(xs[node] - zx, ys[node] - zy) < radius) {
                    blocked[node] = 1;
                    any = true;
                }
            }
        });
        return any ? blocked : null;
    };

    /**
     * The shortest walk from `from` to `to` along the walkways, as the app plans it, or null when
     * no walkway passes within JOIN_MAX_METERS of `from` or FINISH_MAX_METERS of `to`, or the
     * walkways there are not joined. `targetOffice` makes the path arrive along that office's own
     * routes when it has any. `avoid`: gates the walk must not pass through (gatesToAvoid());
     * `gates`: every gate of the campus, which tells the walkways that go through them apart.
     */
    WalkwayNetwork.prototype.plan = function (from, to, targetOffice, avoid, gates) {
        if (this.isEmpty) {
            return null;
        }
        const xs = this.xs;
        const ys = this.ys;
        const px = this.toX(from[1]);
        const py = this.toY(from[0]);
        const tx = this.toX(to[1]);
        const ty = this.toY(to[0]);
        const entries = this.entries(from);
        const exits = this.exits(to, targetOffice);
        if (!entries.length || !exits.length) {
            return null;
        }
        const blocked = this.blockedNodes(avoid, gates, px, py, tx, ty);

        const best = new Float64Array(xs.length).fill(Infinity);
        const cameFrom = new Int32Array(xs.length).fill(-1);
        const entryOf = new Array(xs.length).fill(null);
        const queue = new Heap();
        entries.forEach(function (entry) {
            const joinCost = entry.distance * OFF_WALKWAY_FACTOR;
            [[entry.from, entry.fromFrom], [entry.to, entry.fromTo]].forEach(function (pair) {
                const cost = joinCost + pair[1];
                if (blocked && blocked[pair[0]]) {
                    return;
                }
                if (cost < best[pair[0]]) {
                    best[pair[0]] = cost;
                    entryOf[pair[0]] = entry;
                    queue.push([cost, pair[0]]);
                }
            });
        });
        while (queue.items.length) {
            const item = queue.pop();
            const cost = item[0];
            const node = item[1];
            if (cost > best[node]) {
                continue;
            }
            const targets = this.edgesTo[node];
            const costs = this.edgesCost[node];
            for (let index = 0; index < targets.length; index++) {
                const next = targets[index];
                if (blocked && blocked[next]) {
                    continue;
                }
                const total = cost + costs[index];
                if (total < best[next]) {
                    best[next] = total;
                    cameFrom[next] = node;
                    entryOf[next] = null;
                    queue.push([total, next]);
                }
            }
        }

        // Leave the walkway where it passes nearest the target.
        let bestTotal = Infinity;
        let exitNode = -1;
        let leave = null;
        let direct = null;
        exits.forEach(function (candidate) {
            const finishCost = candidate.distance * OFF_WALKWAY_FACTOR;
            [[candidate.from, candidate.fromFrom], [candidate.to, candidate.fromTo]].forEach(function (pair) {
                if (best[pair[0]] === Infinity) {
                    return;
                }
                const total = best[pair[0]] + pair[1] + finishCost;
                if (total < bestTotal) {
                    bestTotal = total;
                    exitNode = pair[0];
                    leave = candidate;
                    direct = null;
                }
            });
            // The visitor and the target beside the same stretch of walkway.
            const entry = entries.find(function (item) { return item.segment === candidate.segment; });
            if (entry && !(blocked && (blocked[candidate.from] || blocked[candidate.to]))) {
                const total = entry.distance * OFF_WALKWAY_FACTOR + Math.abs(entry.fromFrom - candidate.fromFrom) + finishCost;
                if (total < bestTotal) {
                    bestTotal = total;
                    exitNode = -1;
                    leave = candidate;
                    direct = entry;
                }
            }
        });
        if (!leave) {
            return null;
        }

        const xy = [[px, py]];
        const walkways = [];
        const used = function (node) {
            const walkway = this.walkwayOf[node];
            if (walkways[walkways.length - 1] !== walkway) {
                walkways.push(walkway);
            }
        }.bind(this);
        if (direct) {
            xy.push([direct.x, direct.y]);
            used(direct.from);
        } else {
            const chain = [];
            let node = exitNode;
            while (node !== -1) {
                chain.push(node);
                if (entryOf[node]) {
                    break;
                }
                node = cameFrom[node];
            }
            chain.reverse();
            const join = entryOf[chain[0]];
            if (!join) {
                return null;
            }
            xy.push([join.x, join.y]);
            chain.forEach(function (step) {
                xy.push([xs[step], ys[step]]);
                used(step);
            });
        }
        const walkwayStartIndex = 1;
        xy.push([leave.x, leave.y]);
        const walkwayEndIndex = xy.length - 1;
        xy.push([tx, ty]);

        // Drop repeated points, keeping the indices in step.
        const points = [];
        let start = walkwayStartIndex;
        let end = walkwayEndIndex;
        xy.forEach(function (point, index) {
            const last = points[points.length - 1];
            if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < DUPLICATE_METERS) {
                if (index <= walkwayStartIndex) {
                    start -= 1;
                }
                if (index <= walkwayEndIndex) {
                    end -= 1;
                }
            } else {
                points.push(point);
            }
        });
        start = Math.max(0, Math.min(points.length - 1, start));
        end = Math.max(start, Math.min(points.length - 1, end));
        const cumulative = [0];
        for (let index = 1; index < points.length; index++) {
            cumulative.push(cumulative[index - 1] + Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]));
        }
        const self = this;
        const latLngs = points.map(function (point) { return self.toPoint(point[0], point[1]); });
        latLngs[0] = from.slice();
        latLngs[latLngs.length - 1] = to.slice();
        const length = cumulative[cumulative.length - 1];
        return {
            points: latLngs,
            lengthMeters: length,
            joinMeters: cumulative[start],
            finishMeters: length - cumulative[end],
            walkwayStart: start,
            walkwayEnd: end,
            routes: walkways.map(function (walkway) { return self.routes[walkway]; }),
        };
    };

    /** Where stretch a–b crosses or touches stretch c–d, or null. */
    function crossingPoint(ax, ay, bx, by, cx, cy, dx, dy) {
        const rx = bx - ax;
        const ry = by - ay;
        const sx = dx - cx;
        const sy = dy - cy;
        const denominator = rx * sy - ry * sx;
        if (Math.abs(denominator) < PARALLEL_EPSILON) {
            return null;
        }
        const t = ((cx - ax) * sy - (cy - ay) * sx) / denominator;
        const u = ((cx - ax) * ry - (cy - ay) * rx) / denominator;
        if (t < -PARALLEL_EPSILON || t > 1 + PARALLEL_EPSILON || u < -PARALLEL_EPSILON || u > 1 + PARALLEL_EPSILON) {
            return null;
        }
        return [ax + t * rx, ay + t * ry];
    }

    /*
     * Ways in and ways out (GATE_TYPES.md), as the app's GateRules.kt. Leaving a site (for another
     * site, or for good), a visitor never goes through its ways in only; coming in to another site,
     * never through its ways out only. A site that isn't known adds no rule.
     */
    function sameSite(a, b) {
        return Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
    }

    function gatesToAvoid(gates, fromSite, betweenSites, toSite, leavingCampus) {
        const leaving = !betweenSites && Boolean(fromSite) && (leavingCampus || (Boolean(toSite) && !sameSite(fromSite, toSite)));
        const entering = !leavingCampus && Boolean(toSite) && (betweenSites || (Boolean(fromSite) && !sameSite(fromSite, toSite)));
        return (gates || []).filter(function (gate) {
            return (leaving && gate.use === "in" && sameSite(gate.site, fromSite))
                || (entering && gate.use === "out" && sameSite(gate.site, toSite));
        });
    }

    // For tests in the browser (tools/next_stop e2e) and the console.
    window.CampusWalkways = {
        Network: WalkwayNetwork,
        JOIN_MAX_METERS: JOIN_MAX_METERS,
        FINISH_MAX_METERS: FINISH_MAX_METERS,
        AVOID_GATE_METERS: AVOID_GATE_METERS,
        gatesToAvoid: gatesToAvoid,
    };

    if (!window.CampusSetup) {
        return;
    }

    /* ---------- Try a trip, in the Campus map editor ---------- */

    const core = window.CampusSetup.core;
    const S = core.S;
    const el = core.el;
    const esc = core.esc;
    const plural = core.plural;
    const ICON = core.ICON;

    /** Average walking speed, as the app uses for "about N min". */
    const WALKING_SPEED = 1.25;
    /** A trip passes a gate when its line comes this close to it. */
    const PASSES_GATE_METERS = 12;
    /** A straight leg onto or off the walkways is worth mentioning from this long. */
    const STRAIGHT_LEG_NOTE_METERS = 15;
    const TRIP_COLOR = "#0757b9";
    const OTHER_SIDE_COLOR = "#c2410c";

    const T = {
        from: "",
        to: "",
        // The last trip shown: { from, to, plan, problem, ... } (see tryTrip).
        result: null,
        // The network, rebuilt when the routes change.
        network: null,
        networkKey: "",
    };

    function routes() {
        const list = core.hookFirst ? core.hookFirst("routes") : null;
        return Array.isArray(list) ? list : [];
    }

    function network() {
        const list = routes();
        const key = list.map(function (route) {
            return route.id + ":" + (route.updated_at || "") + ":" + (route.points ? route.points.length : 0);
        }).join("|");
        if (!T.network || key !== T.networkKey) {
            T.network = new WalkwayNetwork(list);
            T.networkKey = key;
        }
        return T.network;
    }

    function formatMeters(meters) {
        return meters >= 1000 ? (meters / 1000).toFixed(2) + " km" : Math.round(meters) + " m";
    }

    function walkMinutes(meters) {
        // As the app counts it (walkingMinutesAlongPath in Guidance.kt).
        return Math.max(1, Math.ceil(meters / WALKING_SPEED / 60));
    }

    /** Where an office is for visitors: its pin, or where its newest route ends (campus_route_ends). */
    function officePoint(code) {
        const pin = S.pins[code];
        if (pin) {
            return [pin.latitude, pin.longitude];
        }
        let newest = null;
        routes().forEach(function (route) {
            if (route.office_code === code && Array.isArray(route.points) && route.points.length >= 2
                && (!newest || String(route.updated_at || "") > String(newest.updated_at || ""))) {
                newest = route;
            }
        });
        return newest ? newest.points[newest.points.length - 1].slice() : null;
    }

    /** Every place a trip can start or end: offices with a pin or a route, then the gates. */
    function places() {
        const list = [];
        core.listedOffices().slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).forEach(function (item) {
            const point = officePoint(item.code);
            if (point) {
                list.push({ key: "o:" + item.code, kind: "office", code: item.code, name: item.name, point: point });
            }
        });
        S.gates.forEach(function (gate) {
            list.push({ key: "g:" + gate.id, kind: "gate", name: gate.name, point: [gate.latitude, gate.longitude], gate: gate });
        });
        return list;
    }

    /** The site a place is on: a gate's own, or the office's (GATE_TYPES.md); "" when not set. */
    function siteOf(item) {
        return item.kind === "gate" ? String(item.gate.site || "") : String(S.officeSites[item.code] || "");
    }

    function useText(gate) {
        return gate.use === "in" ? "way in only" : gate.use === "out" ? "way out only" : "";
    }

    /** The gates (of `gates`) a planned walk goes past, in the order it passes them. */
    function gatesPassed(plan, gates) {
        return gates.map(function (gate) {
            const point = [gate.latitude, gate.longitude];
            for (let index = 1; index < plan.points.length; index++) {
                if (core.segmentMeters(point, plan.points[index - 1], plan.points[index]) <= PASSES_GATE_METERS) {
                    return { gate: gate, at: index };
                }
            }
            return null;
        }).filter(Boolean).sort(function (a, b) { return a.at - b.at; }).map(function (item) { return item.gate; });
    }

    function place(key) {
        return places().find(function (item) { return item.key === key; }) || null;
    }

    function placeName(item) {
        return item.kind === "gate" ? item.name + " (gate)" : item.name;
    }

    /* ---------- Offices not joined to the others ---------- */

    /**
     * Offices whose walkways don't reach the walkways most offices are on, so a visitor coming from
     * another office gets the straight pointer: [{ code, name, reason, meters }]. "island": its
     * routes form a group of their own; "far": no walkway within FINISH_MAX_METERS of its pin.
     */
    function unjoinedOffices() {
        const net = network();
        // Asked for by every row of the office list: worked out once per change of routes, pins or offices.
        const key = T.networkKey + "#" + JSON.stringify(S.pins) + "#" + core.listedOffices().map(function (item) {
            return item.code + (item.active ? "" : "-");
        }).join(",");
        if (T.unjoinedKey !== key) {
            T.unjoinedKey = key;
            T.unjoined = net.isEmpty ? [] : findUnjoined(net);
        }
        return T.unjoined;
    }

    function findUnjoined(net) {
        const groups = net.groups();
        const offices = core.listedOffices().filter(function (item) { return item.active; });
        const reach = [];
        offices.forEach(function (item) {
            const point = officePoint(item.code);
            if (!point) {
                return;
            }
            const exits = net.exits(point, item.code);
            const ownRoute = net.walkwayOffice.indexOf(item.code) !== -1;
            reach.push({ item: item, point: point, groups: net.groupsOf(exits), ownRoute: ownRoute, exits: exits.length });
        });
        // The main group: the one that reaches the most offices, then the longest.
        const counts = new Map();
        reach.forEach(function (entry) {
            entry.groups.forEach(function (group) { counts.set(group, (counts.get(group) || 0) + 1); });
        });
        const sizes = new Map();
        net.walkwayNodes.forEach(function (range, walkway) {
            sizes.set(groups[walkway], (sizes.get(groups[walkway]) || 0) + range[1] - range[0] + 1);
        });
        let main = null;
        counts.forEach(function (count, group) {
            if (main === null || count > counts.get(main) || (count === counts.get(main) && sizes.get(group) > sizes.get(main))) {
                main = group;
            }
        });
        const found = [];
        reach.forEach(function (entry) {
            if (!entry.exits) {
                // An office with no route of its own and no walkway near: its missing route already says so.
                if (entry.ownRoute) {
                    found.push({ code: entry.item.code, name: entry.item.name, reason: "far", meters: net.metersToWalkway(entry.point) });
                }
            } else if (main !== null && !entry.groups.has(main)) {
                found.push({ code: entry.item.code, name: entry.item.name, reason: "island", meters: null });
            }
        });
        return found;
    }

    /** An office in the main group, to try a trip from (the first office that is joined). */
    function joinedOfficeBesides(code) {
        const problems = unjoinedOffices().map(function (item) { return item.code; });
        const found = places().find(function (item) {
            return item.kind === "office" && item.code !== code && problems.indexOf(item.code) === -1;
        });
        return found || places().find(function (item) { return item.kind === "gate"; }) || null;
    }

    /* ---------- One trip ---------- */

    function tryTrip() {
        const from = place(T.from);
        const to = place(T.to);
        if (!from || !to) {
            T.result = null;
            return;
        }
        const net = network();
        const result = { from: from, to: to, plan: null, problem: "", gap: null, fixOffice: null, gates: [] };
        T.result = result;
        if (from.key === to.key) {
            result.problem = "same";
            return;
        }
        if (net.isEmpty) {
            result.problem = "none";
            result.fixOffice = to.kind === "office" ? to.code : null;
            return;
        }
        // Ways in and ways out (GATE_TYPES.md): a trip to a gate leaves the campus there.
        const leaving = to.kind === "gate";
        const avoid = window.CampusWalkways.gatesToAvoid(S.gates, siteOf(from), false, leaving ? "" : siteOf(to), leaving);
        const office = to.kind === "office" ? to.code : null;
        let plan = net.plan(from.point, to.point, office, avoid, S.gates);
        const free = avoid.length ? net.plan(from.point, to.point, office) : plan;
        // Gates the walk only passes in front of (a sidewalk past the way out only, to the way in
        // beside it) aren't named as passed: the walk doesn't go through them.
        let named = S.gates;
        if (!plan && free) {
            // No way around it: the app falls back to this way, through the gate it should avoid.
            plan = free;
            result.forced = gatesPassed(free, avoid);
        } else if (plan && avoid.length) {
            named = S.gates.filter(function (gate) { return avoid.indexOf(gate) === -1; });
            if (free && free !== plan && free.lengthMeters + 1 < plan.lengthMeters) {
                const skipped = gatesPassed(free, avoid);
                if (skipped.length) {
                    result.skipped = { gates: skipped, meters: plan.lengthMeters - free.lengthMeters };
                }
            }
        }
        if (to.kind === "gate" && to.gate.use === "in") {
            result.endNote = to.name + " is a way in only: the app never guides a visitor out through it.";
        } else if (from.kind === "gate" && from.gate.use === "out") {
            result.endNote = from.name + " is a way out only: visitors don't come in by it.";
        }
        if (plan) {
            result.plan = plan;
            result.gates = gatesPassed(plan, named).map(function (gate) {
                return gate.name + (useText(gate) ? " (" + useText(gate) + ")" : "");
            });
            return;
        }
        const entries = net.entries(from.point);
        const exits = net.exits(to.point, to.kind === "office" ? to.code : null);
        if (!entries.length) {
            result.problem = "start";
            result.meters = net.metersToWalkway(from.point);
            result.fixOffice = from.kind === "office" ? from.code : null;
            return;
        }
        if (!exits.length) {
            result.problem = "end";
            result.meters = net.metersToWalkway(to.point);
            result.fixOffice = to.kind === "office" ? to.code : null;
            return;
        }
        result.problem = "island";
        result.gap = net.gap(net.groupsOf(entries), net.groupsOf(exits));
        // Fix the side that is away from most offices' walkways.
        const unjoined = unjoinedOffices().map(function (item) { return item.code; });
        if (from.kind === "office" && unjoined.indexOf(from.code) !== -1 && !(to.kind === "office" && unjoined.indexOf(to.code) !== -1)) {
            result.fixOffice = from.code;
        } else {
            result.fixOffice = to.kind === "office" ? to.code : (from.kind === "office" ? from.code : null);
        }
    }

    /* ---------- The panel ---------- */

    const ROUTE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8 18h6.5a3.5 3.5 0 0 0 0-7h-5a3.5 3.5 0 0 1 0-7H16"/></svg>';
    const WARN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 20h20zM12 10v4M12 17v.5"/></svg>';

    function options(selected, label) {
        const list = places();
        const offices = list.filter(function (item) { return item.kind === "office"; });
        const gates = list.filter(function (item) { return item.kind === "gate"; });
        const option = function (item) {
            return '<option value="' + esc(item.key) + '"' + (item.key === selected ? " selected" : "") + ">" + esc(item.name) + "</option>";
        };
        return '<option value=""' + (selected ? "" : " selected") + ">" + esc(label) + "</option>"
            + (offices.length ? '<optgroup label="Offices">' + offices.map(option).join("") + "</optgroup>" : "")
            + (gates.length ? '<optgroup label="Gates">' + gates.map(option).join("") + "</optgroup>" : "");
    }

    function resultHtml() {
        const result = T.result;
        if (!result) {
            return "";
        }
        const fromName = placeName(result.from);
        const toName = placeName(result.to);
        if (result.problem === "same") {
            return '<p class="ce-step-note" role="status">Pick two different places.</p>';
        }
        if (result.plan) {
            const plan = result.plan;
            const notes = [];
            if (plan.joinMeters >= STRAIGHT_LEG_NOTE_METERS) {
                notes.push("The first " + formatMeters(plan.joinMeters) + " from " + esc(result.from.name) + " is a straight line: that is how far the nearest walkway is.");
            }
            if (plan.finishMeters >= STRAIGHT_LEG_NOTE_METERS) {
                notes.push("The last " + formatMeters(plan.finishMeters) + " to " + esc(result.to.name) + " is a straight line: that is how far its pin is from the nearest walkway.");
            }
            const names = function (gates) {
                return gates.map(function (gate) { return esc(gate.name) + " (" + useText(gate) + ")"; }).join(" and ");
            };
            if (result.skipped) {
                notes.push("Not through the " + names(result.skipped.gates) + ": that way would be about " + formatMeters(result.skipped.meters) + " shorter.");
            }
            if (result.endNote) {
                notes.push(esc(result.endNote));
            }
            const warn = result.forced && result.forced.length
                ? '<p class="ce-trip-note is-warn">The only way goes through the ' + names(result.forced)
                    + ". Record a crossing from a gate visitors may use, so the app guides them the right way.</p>"
                : "";
            const routesUsed = plan.routes.map(function (route, index) {
                const crossing = route.office_code === "";
                return '<li><i style="background:' + (crossing ? "#475467" : core.officeColor(route.office_code)) + '"></i><span>' + (index + 1) + ". " + esc(route.name)
                    + "<small>" + esc(crossing ? "Crossing between the sites" : core.officeName(route.office_code)) + "</small></span></li>";
            }).join("");
            return '<div class="ce-trip-card is-ok" role="status">'
                + '<span class="ofc-chip is-green">Joined</span>'
                + '<div class="ce-trip-figures"><b>' + formatMeters(plan.lengthMeters) + "</b><span>about " + walkMinutes(plan.lengthMeters) + " min on foot</span></div>"
                + "<p>From " + esc(fromName) + " along the walkways" + (result.gates.length ? ", past " + esc(result.gates.join(", then ")) : "") + ", to " + esc(toName) + ".</p>"
                + notes.map(function (note) { return '<p class="ce-trip-note">' + note + "</p>"; }).join("")
                + warn
                + "</div>"
                + (routesUsed ? '<div class="ce-trip-routes"><b>Routes it uses</b><ul>' + routesUsed + "</ul>"
                    + '<p class="ce-step-note">On the phone, the app plans from where the visitor actually stands, so the start can differ a little.</p></div>' : "")
                + '<button class="ofc-btn is-small is-quiet" type="button" data-act="trip-back">Try the way back (B to A)</button>';
        }
        let title;
        let text;
        const fix = result.fixOffice ? core.office(result.fixOffice) : null;
        if (result.problem === "none") {
            title = "No walking routes yet";
            text = "Record a route to each office's door, starting at a gate. Until then visitors get the straight dotted pointer.";
        } else if (result.problem === "start") {
            title = "No walkway near " + result.from.name;
            text = "The nearest walkway is " + (isFinite(result.meters) ? formatMeters(result.meters) : "far") + " away, more than " + JOIN_MAX_METERS + " m, so visitors leaving here get the straight dotted pointer.";
        } else if (result.problem === "end") {
            title = "No walkway near " + result.to.name;
            text = "The nearest walkway is " + (isFinite(result.meters) ? formatMeters(result.meters) : "far") + " from " + (result.to.kind === "office" ? "its pin" : "it") + ", more than " + FINISH_MAX_METERS + " m, so visitors get the straight dotted pointer.";
        } else {
            title = "The walkways don't reach " + result.to.name;
            text = "The walkways near " + esc(result.to.name) + " don't touch the ones near " + esc(result.from.name)
                + (result.gap ? ": they are " + formatMeters(result.gap.meters) + " apart at the nearest point (red on the map)" : "")
                + ". Routes join only where they touch or cross, so the app can't plan this trip. Visitors get the straight dotted pointer instead.";
        }
        const fixHtml = fix
            ? '<div class="ce-trip-fix"><b>How to fix it</b>'
                + "<p>" + (result.problem === "end" && S.pins[fix.code]
                    ? "Record a route to " + esc(fix.name) + "'s door, starting at a gate or on a walkway that's already joined. Or check that its pin is at the door."
                    : "Record " + esc(fix.name) + "'s route again, starting at a gate or on a walkway that's already joined, and crossing where people really cross.") + "</p>"
                + '<div class="ce-actions"><button class="ofc-btn is-small" type="button" data-act="trip-record" data-trip-office="' + esc(fix.code) + '">' + ICON.walkBtn + "Record by walking</button>"
                + '<button class="ofc-btn is-small is-quiet" type="button" data-act="trip-draw" data-trip-office="' + esc(fix.code) + '">' + ICON.drawBtn + "Draw on the map</button></div>"
                + '<p class="ce-step-note">Then come back and press Show the way again.</p></div>'
            : "";
        return '<div class="ce-trip-card is-bad" role="status">'
            + '<span class="ofc-chip is-red">Not joined</span>'
            + "<b>" + esc(title) + "</b><p>" + text + "</p></div>" + fixHtml;
    }

    function tripHtml() {
        if (!S.loaded) {
            return '<header class="ce-ph">' + core.back("Overview", "overview") + "<h2>Try a trip</h2></header>"
                + '<p class="ce-empty" role="status">Loading the campus map…</p>';
        }
        const list = places();
        const ready = T.from && T.to;
        return '<header class="ce-ph">' + core.back("Overview", "overview")
            + "<h2>Try a trip</h2><p>See the way the visitor app plans between two places. Nothing is saved.</p></header>"
            + (list.length < 2
                ? '<p class="ce-empty">Place at least two office pins or gates first.</p>'
                : '<div class="ce-trip-form">'
                    + '<label class="ce-trip-field" for="ceTripFrom"><span>From <i class="ce-trip-ab">A</i></span><select id="ceTripFrom">' + options(T.from, "Choose a place") + "</select></label>"
                    + '<label class="ce-trip-field" for="ceTripTo"><span>To <i class="ce-trip-ab is-b">B</i></span><select id="ceTripTo">' + options(T.to, "Choose a place") + "</select></label>"
                    + '<button class="ofc-btn is-primary is-full" type="button" data-act="trip-show"' + (ready ? "" : " disabled") + ">Show the way</button></div>")
            + resultHtml();
    }

    /** The overview's warning above the office list. */
    function warningHtml() {
        if (!S.loaded) {
            return "";
        }
        const problems = unjoinedOffices();
        if (!problems.length) {
            return "";
        }
        const first = problems[0];
        const names = problems.map(function (item) { return item.name; });
        const why = problems.length === 1
            ? (first.reason === "far"
                ? esc(first.name) + ": its pin is " + formatMeters(first.meters) + " from the nearest walkway."
                : esc(first.name) + ": its route doesn't touch the walkways the other offices use.")
            : esc(names.join(", ")) + ": their routes don't touch the walkways the other offices use.";
        return '<div class="ce-joinwarn" role="note">' + WARN_ICON
            + "<div><b>" + (problems.length === 1 ? "1 office isn't joined to the other walkways" : problems.length + " offices aren't joined to the other walkways") + "</b>"
            + "<p>" + why + " A visitor going there from another office gets a straight dotted pointer instead of a way along the paths.</p>"
            + '<button class="ce-textbtn" type="button" data-act="trip-check" data-trip-office="' + esc(first.code) + '">Check it with Try a trip</button></div></div>';
    }

    function campusRowHtml() {
        return '<button class="ce-row" type="button" data-go="trip"><span class="ce-ico is-plain">' + ROUTE_ICON + "</span>"
            + '<span class="ce-row-text"><b>Try a trip</b><small>See the way the app gives between two places</small></span>' + ICON.chev + "</button>";
    }

    /* ---------- On the map ---------- */

    function letterIcon(letter, color) {
        return L.divIcon({
            className: "ce-trip-pin",
            html: '<span style="background:' + color + '">' + letter + "</span>",
            iconSize: [26, 26],
            iconAnchor: [13, 13],
        });
    }

    function drawWalkways(layer, net, groups, color) {
        const groupOf = net.groups();
        net.walkwayNodes.forEach(function (range, walkway) {
            if (!groups.has(groupOf[walkway])) {
                return;
            }
            const points = net.routes[walkway].points;
            L.polyline(points, { color: "#ffffff", weight: 9, opacity: 0.85, interactive: false }).addTo(layer);
            L.polyline(points, { color: color, weight: 5, opacity: 0.9, lineCap: "round", lineJoin: "round", interactive: false }).addTo(layer);
        });
    }

    function draw(layers) {
        const layer = layers.trip;
        if (!layer || S.screen !== "trip" || !T.result || T.result.problem === "same") {
            return;
        }
        const result = T.result;
        const net = network();
        if (result.plan) {
            const plan = result.plan;
            const walk = plan.points.slice(plan.walkwayStart, plan.walkwayEnd + 1);
            L.polyline(plan.points, { color: "#ffffff", weight: 12, opacity: 0.9, interactive: false }).addTo(layer);
            L.polyline(walk, { color: TRIP_COLOR, weight: 7, opacity: 1, lineCap: "round", lineJoin: "round", interactive: false }).addTo(layer);
            if (plan.walkwayStart > 0) {
                L.polyline(plan.points.slice(0, plan.walkwayStart + 1), { color: TRIP_COLOR, weight: 4, dashArray: "2 8", lineCap: "round", interactive: false }).addTo(layer);
            }
            if (plan.walkwayEnd < plan.points.length - 1) {
                L.polyline(plan.points.slice(plan.walkwayEnd), { color: TRIP_COLOR, weight: 4, dashArray: "2 8", lineCap: "round", interactive: false }).addTo(layer);
            }
        } else if (!net.isEmpty) {
            // The walkways at each end, the straight pointer visitors get, and the gap between them.
            const entries = net.entries(result.from.point);
            const exits = net.exits(result.to.point, result.to.kind === "office" ? result.to.code : null);
            if (entries.length) {
                drawWalkways(layer, net, net.groupsOf(entries), TRIP_COLOR);
            }
            if (exits.length) {
                drawWalkways(layer, net, net.groupsOf(exits), OTHER_SIDE_COLOR);
            }
            L.polyline([result.from.point, result.to.point], { color: "#475467", weight: 3, dashArray: "3 9", lineCap: "round", interactive: false }).addTo(layer);
            if (result.gap) {
                L.polyline([result.gap.from, result.gap.to], { color: "#d92d20", weight: 4, dashArray: "6 6", interactive: false }).addTo(layer)
                    .bindTooltip(formatMeters(result.gap.meters) + " gap", { permanent: true, direction: "center", className: "ce-label ce-trip-gap" });
            }
        }
        L.marker(result.from.point, { icon: letterIcon("A", TRIP_COLOR), interactive: false, keyboard: false, zIndexOffset: 900 }).addTo(layer);
        L.marker(result.to.point, { icon: letterIcon("B", result.plan ? TRIP_COLOR : OTHER_SIDE_COLOR), interactive: false, keyboard: false, zIndexOffset: 900 }).addTo(layer);
    }

    function frame() {
        const result = T.result;
        if (!result || result.problem === "same") {
            core.fit(S.boundary);
            return;
        }
        const points = result.plan ? result.plan.points.slice() : [result.from.point, result.to.point];
        if (result.gap) {
            points.push(result.gap.from, result.gap.to);
        }
        core.fit(points, 19.5);
    }

    /* ---------- Buttons ---------- */

    function show() {
        tryTrip();
        core.render();
        frame();
        const card = el("ceScroll").querySelector(".ce-trip-card");
        if (card) {
            card.scrollIntoView({ block: "nearest" });
        }
    }

    async function fixWith(action, code) {
        if (await core.openOffice(code)) {
            core.act(action);
        }
    }

    window.CampusSetup.register({
        screens: {
            trip: tripHtml,
        },
        actions: {
            "trip-show": show,
            "trip-back": function () {
                const from = T.from;
                T.from = T.to;
                T.to = from;
                show();
            },
            "trip-check": async function (target) {
                const code = target.dataset.tripOffice;
                const start = joinedOfficeBesides(code);
                T.from = start ? start.key : "";
                T.to = "o:" + code;
                if (await core.go("trip")) {
                    show();
                }
            },
            "trip-record": function (target) {
                fixWith("route-record", target.dataset.tripOffice);
            },
            "trip-draw": function (target) {
                fixWith("route-draw", target.dataset.tripOffice);
            },
        },
        change: function (target) {
            if (target.id === "ceTripFrom" || target.id === "ceTripTo") {
                T[target.id === "ceTripFrom" ? "from" : "to"] = target.value;
                T.result = null;
                core.render();
                core.focusSoon(target.id);
            }
        },
        campusRows: campusRowHtml,
        officesTop: warningHtml,
        officeChip: function (code) {
            return unjoinedOffices().some(function (item) { return item.code === code; })
                ? '<span class="ce-chip-warn">Not joined</span>' : "";
        },
        officeProblem: function (code) {
            return unjoinedOffices().some(function (item) { return item.code === code; }) ? "not joined to the other walkways" : "";
        },
        draw: draw,
        frame: function (screen) {
            if (screen === "trip") {
                frame();
                return true;
            }
            return false;
        },
    });
})();
