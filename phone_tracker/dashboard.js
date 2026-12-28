(function () {
    "use strict";

    if (!PhoneTrackerAuth.requireRole(["security"])) {
        return;
    }

    const dashboardState = {
        visitors: [],
        status: "",
        type: "",
        query: "",
        page: 1,
        pageSize: 15,
    };

    // Live map. Positions only ever cover the inside of the campus; see LIVE_MONITORING.md.
    const monitoringState = {
        map: null,
        initialized: false,
        /** The campus outline and pins, kept to re-apply the map limits after a resize. */
        campus: null,
        markerLayer: null,
        trailLayer: null,
        markers: new Map(),
        active: [],
        finished: [],
        rules: { trail_max_step_meters: 120, trail_max_gap_seconds: 300, overstay_grace_minutes: 30, exit_confirm_seconds: 300 },
        serverOffset: 0,
        tab: "active",
        query: "",
        selectedId: null,
        follow: false,
        fittedOnce: false,
        trail: null,
        trailLoading: false,
        trailRequest: 0,
        livePromise: null,
    };

    const LABEL_LIMIT = 15;
    const CHECKOUT_LABELS = {
        scan: { label: "Checked out", className: "is-completed" },
        guard: { label: "Ended by guard", className: "is-completed" },
        left_campus: { label: "Left campus", className: "is-cancelled" },
        end_of_day: { label: "Ended at day end", className: "is-cancelled" },
    };
    const CHECKOUT_PHRASES = {
        scan: "Checked out at the gate",
        guard: "Ended by Security",
        left_campus: "Left the campus without checking out",
        end_of_day: "Still open at the end of the day; ended automatically",
    };
    const STATE_LABELS = {
        live: "Live",
        stale: "Stale",
        offline: "Offline",
        waiting: "Waiting for GPS",
        outside: "Outside campus",
        // Registered at the gate without the app (GATE_REGISTRATION.md): never tracked.
        not_tracked: "Not tracked",
        ended: "Visit ended",
    };
    const STATE_TONES = { live: "good", stale: "warn", offline: "muted", waiting: "info", outside: "danger", not_tracked: "muted" };
    const STOP_LABELS = {
        checked_in: "Checked in",
        completed: "Meeting done",
        approved: "Not visited yet",
        pending_approval: "Waiting for approval",
        reschedule_proposed: "New time offered",
        cancelled: "Cancelled",
        rejected: "Declined",
        unanswered: "No office reply",
        window_closed: "Missed",
    };

    const visitorsBody = document.getElementById("securityVisitorsBody");
    const visitorsEmpty = document.getElementById("securityVisitorsEmpty");
    const profileButton = document.getElementById("securityProfileBtn");
    const profileMenu = document.getElementById("securityProfileMenu");
    const monitorList = document.getElementById("monitorList");
    const monitorPanel = document.getElementById("monitorPanel");

    function setText(id, value) {
        document.getElementById(id).textContent = String(value == null ? "" : value);
    }

    function showMessage(id, message) {
        const element = document.getElementById(id);
        element.textContent = message || "";
        element.hidden = !message;
    }

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (text != null) {
            node.textContent = String(text);
        }
        return node;
    }

    async function fetchJson(url, options) {
        const response = await fetch(url, Object.assign({ credentials: "same-origin" }, options || {}));
        let data;
        try {
            data = await response.json();
        } catch (error) {
            throw new Error("The server returned an invalid response.");
        }
        if (response.status === 401 || (data && data.message === "Not authenticated")) {
            window.location.href = "login.html";
            throw new Error("Not authenticated");
        }
        if (response.status === 403) {
            throw new Error("This account does not have security access.");
        }
        return data;
    }

    function parseServerDate(value) {
        if (!value) {
            return null;
        }
        const date = new Date(String(value).replace(" ", "T"));
        return Number.isNaN(date.getTime()) ? null : date;
    }

    function formatTime(value) {
        const date = parseServerDate(value);
        if (!date) {
            return "—";
        }
        return new Intl.DateTimeFormat(undefined, {
            hour: "numeric",
            minute: "2-digit",
        }).format(date);
    }

    /** The server's clock, so a phone with a wrong clock still shows correct durations. */
    function serverNow() {
        return Date.now() + monitoringState.serverOffset;
    }

    function syncServerClock(serverTime) {
        const server = parseServerDate(serverTime);
        if (server) {
            monitoringState.serverOffset = server.getTime() - Date.now();
        }
    }

    function secondsSince(value) {
        const date = parseServerDate(value);
        return date ? Math.max(0, Math.round((serverNow() - date.getTime()) / 1000)) : null;
    }

    /** "45 s", "12 min", "1 h 05 min". */
    function formatDuration(seconds) {
        const value = Math.max(0, Math.round(Number(seconds) || 0));
        if (value < 60) {
            return value + " s";
        }
        const minutes = Math.floor(value / 60);
        if (minutes < 60) {
            return minutes + " min";
        }
        const hours = Math.floor(minutes / 60);
        return hours + " h " + String(minutes % 60).padStart(2, "0") + " min";
    }

    function formatAgo(seconds) {
        if (seconds == null) {
            return "—";
        }
        return seconds < 10 ? "just now" : formatDuration(seconds) + " ago";
    }

    function formatDistance(meters) {
        const value = Number(meters) || 0;
        return value < 1000 ? Math.round(value) + " m" : (value / 1000).toFixed(2) + " km";
    }

    /** "Slot ends in 12 min", "Past slot · 8 min", or "Overstay · 45 min" for a visitor on campus. */
    function slotStatus(visitor) {
        const end = parseServerDate(visitor.scheduled_end_at);
        if (!end || visitor.status !== "checked_in") {
            return null;
        }
        const seconds = Math.round((end.getTime() - serverNow()) / 1000);
        if (seconds > 0) {
            return { tone: seconds <= 600 ? "warn" : "info", text: "Slot ends in " + formatDuration(seconds), overstay: false };
        }
        const past = -seconds;
        const grace = (monitoringState.rules.overstay_grace_minutes || 30) * 60;
        if (past < grace) {
            return { tone: "warn", text: "Past slot · " + formatDuration(past), overstay: false };
        }
        return { tone: "danger", text: "Overstay · " + formatDuration(past), overstay: true };
    }

    function shortName(name) {
        const parts = String(name || "Visitor").trim().split(/\s+/);
        return parts.length > 1 ? parts[0] + " " + parts[parts.length - 1].charAt(0) + "." : parts[0];
    }

    function bearing(lat1, lng1, lat2, lng2) {
        const toRad = Math.PI / 180;
        const y = Math.sin((lng2 - lng1) * toRad) * Math.cos(lat2 * toRad);
        const x = Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad)
            - Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos((lng2 - lng1) * toRad);
        return (Math.atan2(y, x) / toRad + 360) % 360;
    }

    function arrowSvg() {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", "M12 3 19 20 12 16 5 20Z");
        svg.appendChild(path);
        return svg;
    }

    /* ---------- Visitor records table ---------- */

    /** "Appointment", "Walk-in", "Visit to several offices" or "Registered at the gate". */
    function visitTypeText(visitor) {
        if (visitor.registration_source === "gate") {
            return "Registered at the gate";
        }
        if (visitor.visit_type === "multi_stop") {
            return "Visit to several offices";
        }
        return String(visitor.visit_type || "").toLowerCase().replace(/_/g, "-") === "walk-in" ? "Walk-in" : "Appointment";
    }

    function statusMeta(visitor) {
        if (visitor.status === "checked_in") {
            return visitor.is_inside_campus
                ? { label: "Active — inside", className: "is-active" }
                : { label: "Inactive", className: "is-completed" };
        }
        if (visitor.status === "completed") {
            return CHECKOUT_LABELS[visitor.checkout_method] || { label: "Inactive", className: "is-completed" };
        }
        const map = {
            pending_approval: { label: "Pending approval", className: "is-pending" },
            approved: { label: "Approved", className: "is-active" },
            rejected: { label: "Declined", className: "is-cancelled" },
            unanswered: { label: "Office did not respond", className: "is-cancelled" },
            reschedule_proposed: { label: "Reschedule proposed", className: "is-pending" },
            window_closed: { label: "Appointment done", className: "is-completed" },
            cancelled: { label: "Cancelled", className: "is-cancelled" },
        };
        return map[visitor.status] || { label: visitor.status || "Unknown", className: "is-completed" };
    }

    function appendCell(row, value, className) {
        const cell = document.createElement("td");
        cell.textContent = value == null || value === "" ? "—" : String(value);
        if (className) {
            cell.className = className;
        }
        row.appendChild(cell);
        return cell;
    }

    /* ---------- Views: Home, Live map, Visitors, Menu ---------- */
    // Each view has its own address (#map, #visitors, #menu), so a phone's Back button returns to
    // the view before. "#monitoring" is the old address of the map, still used by saved links.
    const VIEW_HASH = { dashboard: "", monitoring: "#map", visitors: "#visitors", menu: "#menu" };
    const phoneQuery = window.matchMedia("(max-width: 720px)");

    function viewFromHash(hash) {
        if (hash === "#map" || hash === "#monitoring") {
            return "monitoring";
        }
        if (hash === "#visitors") {
            return "visitors";
        }
        return hash === "#menu" ? "menu" : "dashboard";
    }

    /** options.history: "push" (a tap on the menu), "replace" (the default) or "none" (Back). */
    function switchSecurityView(view, options) {
        const settings = options || {};
        if (!Object.prototype.hasOwnProperty.call(VIEW_HASH, view)) {
            view = "dashboard";
        }
        const changed = document.body.dataset.securityCurrent !== view;
        document.body.dataset.securityCurrent = view;
        document.querySelectorAll("[data-security-panel]").forEach(function (panel) {
            panel.hidden = panel.getAttribute("data-security-panel") !== view;
        });
        document.querySelectorAll("[data-security-view]").forEach(function (button) {
            const active = button.getAttribute("data-security-view") === view;
            button.classList.toggle("is-active", active);
            if (active) {
                button.setAttribute("aria-current", "page");
            } else {
                button.removeAttribute("aria-current");
            }
        });
        const url = window.location.pathname + window.location.search + VIEW_HASH[view];
        if (settings.history === "push" && changed) {
            window.history.pushState({ securityView: view }, "", url);
        } else if (settings.history !== "none") {
            window.history.replaceState({ securityView: view }, "", url);
        }
        if (view === "monitoring") {
            initializeMap();
            window.setTimeout(function () {
                if (monitoringState.map) {
                    monitoringState.map.invalidateSize();
                    updateBackToCampus();
                }
            }, 80);
            loadLiveLocations();
        } else {
            toggleLegend(false);
        }
        if (changed) {
            window.scrollTo(0, 0);
        }
    }

    function monitoringVisible() {
        return !document.getElementById("securityMonitoringView").hidden;
    }

    function filteredVisitors() {
        const query = dashboardState.query.toLowerCase();
        const today = new Date();
        const todayKey = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, "0"), String(today.getDate()).padStart(2, "0")].join("-");
        return dashboardState.visitors.filter(function (visitor) {
            if (dashboardState.status && visitor.status !== dashboardState.status) {
                return false;
            }
            if (dashboardState.type) {
                const type = String(visitor.visit_type || "Appointment").toLowerCase().replace(/_/g, "-");
                const wantsWalkIn = dashboardState.type === "walk-in";
                const matchesType = wantsWalkIn ? type === "walk-in" : type !== "walk-in";
                const relevantDate = String(wantsWalkIn ? (visitor.checked_in_at || visitor.appointment_at || "") : (visitor.appointment_at || "")).slice(0, 10);
                if (!matchesType || relevantDate !== todayKey) {
                    return false;
                }
            }
            const haystack = [
                visitor.registration_id,
                visitor.visitor_full_name,
                visitor.status,
                visitor.purpose,
                visitor.office_label,
                visitor.office_code,
                visitor.subject,
                visitor.visit_type,
            ].join(" ").toLowerCase();
            return !query || haystack.indexOf(query) !== -1;
        });
    }

    function renderVisitorPages(totalPages) {
        const host = document.getElementById("securityPageButtons");
        host.replaceChildren();
        if (totalPages <= 1) {
            return;
        }
        for (let page = 1; page <= totalPages; page += 1) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = String(page);
            button.classList.toggle("is-active", page === dashboardState.page);
            button.setAttribute("aria-label", "Page " + page);
            if (page === dashboardState.page) {
                button.setAttribute("aria-current", "page");
            }
            button.addEventListener("click", function () {
                dashboardState.page = page;
                renderVisitors();
            });
            host.appendChild(button);
        }
    }

    function createRowAction(label, className, visitor) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = className;
        button.textContent = label;
        button.dataset.appointmentId = String(visitor.id);
        return button;
    }

    function renderVisitors() {
        const visitors = filteredVisitors();
        const totalPages = Math.max(1, Math.ceil(visitors.length / dashboardState.pageSize));
        if (dashboardState.page > totalPages) {
            dashboardState.page = totalPages;
        }
        const start = (dashboardState.page - 1) * dashboardState.pageSize;
        const pageVisitors = visitors.slice(start, start + dashboardState.pageSize);
        visitorsBody.replaceChildren();

        pageVisitors.forEach(function (visitor) {
            const row = document.createElement("tr");
            const status = statusMeta(visitor);
            appendCell(row, visitor.registration_id, "security-registration-cell");
            const nameCell = appendCell(row, visitor.visitor_full_name || "Visitor", "admin-cell-strong");
            if (visitor.registration_source === "gate") {
                nameCell.append(document.createElement("br"), element("span", "sd-type is-gate", "Registered at the gate"));
            }

            const statusCell = document.createElement("td");
            const statusBadge = document.createElement("span");
            statusBadge.className = "admin-status " + status.className;
            statusBadge.textContent = status.label;
            statusCell.appendChild(statusBadge);
            row.appendChild(statusCell);

            appendCell(row, visitor.purpose || "—");
            appendCell(row, visitor.office_label || visitor.office_code || "—");
            appendCell(row, visitor.subject || "—");
            appendCell(row, formatTime(visitor.checked_in_at));
            const timeOut = appendCell(
                row,
                visitor.is_inside_campus ? "Still inside" : formatTime(visitor.completed_at || visitor.cancelled_at),
                visitor.is_inside_campus ? "security-active-time" : "",
            );
            if (visitor.is_inside_campus) {
                const slot = slotStatus({ status: "checked_in", scheduled_end_at: visitor.scheduled_end_at });
                if (slot && slot.tone !== "info") {
                    timeOut.appendChild(element("small", "security-slot-note is-" + slot.tone, slot.text));
                }
            }

            const actions = document.createElement("td");
            actions.className = "security-row-actions";
            if (visitor.is_inside_campus) {
                // A visitor registered at the gate is not tracked, so there is nothing to monitor.
                if (visitor.registration_source !== "gate") {
                    const monitor = createRowAction("Monitor", "security-monitor-button", visitor);
                    monitor.dataset.action = "monitor";
                    actions.append(monitor);
                }
                const end = createRowAction("End visit", "security-end-button", visitor);
                end.dataset.action = "complete";
                actions.append(end);
            } else if (visitor.status === "completed" && visitor.registration_source !== "gate") {
                const route = createRowAction("View route", "security-monitor-button", visitor);
                route.dataset.action = "monitor";
                actions.append(route);
            }
            row.appendChild(actions);
            visitorsBody.appendChild(row);
        });

        visitorsEmpty.hidden = visitors.length > 0;
        const wrap = visitorsBody.closest(".admin-table-wrap");
        if (wrap) {
            wrap.hidden = visitors.length === 0;
        }
        if (visitors.length === 0) {
            setText("securityVisitorsShowing", "Showing 0 visitors");
        } else {
            setText("securityVisitorsShowing", "Showing " + (start + 1) + "–" + (start + pageVisitors.length) + " of " + visitors.length + " visitors");
        }
        renderVisitorPages(totalPages);
    }

    /* ---------- Overview: gate actions, inside now, needs attention, the lists ---------- */
    // What a guard does most, or must act on now, comes first and biggest (GATE_REGISTRATION.md).

    const overview = {
        tab: "inside",
        inside: [],
        /** Out for now, back later today for another office (ONE_VISIT.md). They don't count as inside. */
        out: [],
        expected: [],
        left: [],
        summary: {},
        /** The search on the Visitors page; it filters every tab, All records too. */
        query: "",
    };
    /** How many visitors inside are shown on Home; "See all visitors" opens the rest. */
    const HOME_INSIDE_LIMIT = 6;
    let noticeTimer = 0;
    let pendingOverride = null;

    function svgIcon(paths) {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        paths.forEach(function (d) {
            const path = document.createElementNS(ns, "path");
            path.setAttribute("d", d);
            svg.appendChild(path);
        });
        return svg;
    }

    const ICONS = {
        clock: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z", "M12 7v5l3 2"],
        signal: ["M2 8.8a15 15 0 0 1 20 0", "M5 12.6a10 10 0 0 1 9.5-2.4", "M8.5 16.4a5 5 0 0 1 5.4-1", "M12 20h.01", "M3 3l18 18"],
        exit: ["M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4", "M10 17l5-5-5-5", "M15 12H3"],
        off: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z", "M5.7 5.7l12.6 12.6"],
        people: ["M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20", "M13 7.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0", "M17 11a3 3 0 1 0 0-6M21 20v-1.5a4 4 0 0 0-3-3.9"],
    };

    /*
     * The people with a visitor (GROUP_VISITS.md): before the gate, everyone booked; on campus,
     * those who came in and haven't left. Each has a name; only the visitor's phone is tracked.
     */
    function peopleWith(visitor) {
        return (Array.isArray(visitor.people) ? visitor.people : []).filter(function (person) {
            return person.gate_status === "expected" || (person.gate_status === "in" && !person.left_at);
        });
    }

    function personLabel(person) {
        return person.full_name + (person.is_adult ? "" : " (under 18)");
    }

    function namesText(names) {
        if (names.length <= 1) {
            return names.join("");
        }
        return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
    }

    /** "With Elena Dela Cruz and Miguel Dela Cruz (under 18)", under the visitor's name. */
    function namesLine(visitor) {
        const people = peopleWith(visitor);
        if (!people.length) {
            return null;
        }
        const line = element("span", "sd-sub grp-names");
        line.append(svgIcon(ICONS.people), element("span", "", "With " + namesText(people.map(personLabel))));
        return line;
    }

    function chip(className, text, icon) {
        const node = element("span", "sd-chip " + className);
        if (icon === "dot") {
            node.appendChild(element("i"));
        } else if (icon) {
            node.appendChild(svgIcon(ICONS[icon]));
        }
        node.appendChild(document.createTextNode(text));
        return node;
    }

    function clockText(date) {
        return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
    }

    function timeRange(visitor) {
        return visitor.scheduled_start_at
            ? formatTime(visitor.scheduled_start_at) + "–" + formatTime(visitor.scheduled_end_at)
            : "";
    }

    function isWalkIn(visitor) {
        return visitor.registration_source === "gate" || String(visitor.visit_type || "").toLowerCase() === "walk_in";
    }

    /** The small labels under a visitor's name. */
    function typeTags(visitor) {
        const tags = [];
        if (visitor.registration_source === "gate") {
            tags.push(element("span", "sd-type is-gate", "Registered at the gate"));
        } else if (visitor.visit_type === "multi_stop") {
            const count = Array.isArray(visitor.stops) ? visitor.stops.length : 0;
            tags.push(element("span", "sd-type", count > 1 ? "Appointment · " + count + " offices" : "Several offices"));
        } else {
            tags.push(element("span", "sd-type", visitTypeText(visitor)));
        }
        if (visitor.checked_in_without_qr) {
            tags.push(element("span", "sd-type is-note", "Checked in without QR"));
        }
        const withThem = peopleWith(visitor).length;
        if (withThem) {
            tags.push(element("span", "sd-type is-group", "+" + withThem + " with them"));
        }
        if (visitor.no_id_shown) {
            tags.push(element("span", "sd-type is-noid", "No ID shown"));
        }
        return tags;
    }

    /** How the visitor's location is reporting, as a label. */
    function locationChip(visitor) {
        switch (visitor.location_state) {
            case "live":
                return chip("is-live", "Live", "dot");
            case "stale":
                return chip("is-stale", "Stale · seen " + formatAgo(visitor.seconds_since_update), "dot");
            case "offline":
                return chip("is-lost", "Signal lost · " + formatDuration(visitor.seconds_since_update || 0), "dot");
            case "outside": {
                const outside = secondsSince(visitor.outside_since);
                return chip("is-danger", "Outside the campus" + (outside != null ? " · " + formatDuration(outside) : ""), "dot");
            }
            case "not_tracked":
                return chip("is-off", "Not tracked", "off");
            default:
                return chip("is-waiting", "Waiting for GPS", "dot");
        }
    }

    /** Overstays, lost signals and visitors outside the boundary, most urgent first. */
    function attentionItems() {
        const items = [];
        overview.inside.forEach(function (visitor) {
            const slot = slotStatus(visitor);
            if (slot && slot.overstay) {
                items.push({ visitor: visitor, tone: "danger", rank: 0, icon: "clock", issue: slot.text + " past the booked time" });
            }
            if (visitor.location_state === "outside") {
                const outside = secondsSince(visitor.outside_since);
                items.push({
                    visitor: visitor, tone: "danger", rank: 1, icon: "exit",
                    issue: "Outside the campus" + (outside != null ? " · " + formatDuration(outside) : ""),
                });
            } else if (visitor.location_state === "offline") {
                items.push({
                    visitor: visitor, tone: "warn", rank: 2, icon: "signal",
                    issue: "Signal lost · " + formatDuration(visitor.seconds_since_update || 0),
                });
            }
        });
        return items.sort(function (a, b) {
            return a.rank - b.rank;
        });
    }

    function actionButton(label, action, visitor, className) {
        const button = element("button", "sd-act" + (className ? " " + className : ""), label);
        button.type = "button";
        button.dataset.sdAction = action;
        button.dataset.id = String(visitor.id);
        return button;
    }

    /** What the guard does next for them: let through, let in, or end the visit. */
    function insideActions(visitor, onlyEnd) {
        const box = element("div", "sd-cell sd-acts");
        const group = (visitor.place || {}).group || "inside";
        const next = onlyEnd ? GateVisitors.NEXT.inside : GateVisitors.NEXT[group];
        if (visitor.location_state !== "not_tracked" && group !== "out") {
            box.appendChild(actionButton("Monitor", "monitor", visitor));
        }
        box.appendChild(actionButton(next[1], next[0], visitor, next[0] === "end" ? "is-end" : "is-primary"));
        return box;
    }

    function cell(className, children) {
        const node = element("div", "sd-cell" + (className ? " " + className : ""));
        children.forEach(function (child) {
            if (child) {
                node.appendChild(child);
            }
        });
        return node;
    }

    function twoLine(main, sub, className) {
        return cell(className, [element("span", "sd-main", main || "—"), sub ? element("span", "sd-sub", sub) : null]);
    }

    /** The name; for someone inside or out for now, a button that opens their visit. */
    function nameNode(visitor) {
        const name = element("strong", "", visitor.visitor_full_name || "Visitor");
        if (!visitor.place) {
            return name;
        }
        const button = element("button", "sd-name");
        button.type = "button";
        button.dataset.sdAction = "open";
        button.dataset.id = String(visitor.id);
        button.setAttribute("aria-haspopup", "dialog");
        button.appendChild(name);
        return button;
    }

    function whoCell(visitor) {
        const tags = element("span", "sd-sub sd-tags");
        tags.append(element("code", "", visitor.registration_id || ""), ...typeTags(visitor));
        return cell("sd-who", [nameNode(visitor), tags, namesLine(visitor)]);
    }

    function whereText(visitor) {
        const parts = [visitor.purpose, visitor.subject];
        if (visitor.id_type_shown) {
            parts.push("ID: " + visitor.id_type_shown);
        } else if (visitor.no_id_shown && visitor.no_id_reason) {
            parts.push(visitor.no_id_reason);
        }
        return parts.filter(Boolean).join(" · ");
    }

    function bookedCell(visitor) {
        const later = (visitor.place || {}).later;
        if (visitor.place && visitor.place.group === "out") {
            return cell("", [chip("is-stale", "Out since " + formatTime(visitor.place.paused_at))]);
        }
        if (later) {
            return twoLine(formatTime(later.at) + (later.waiting ? ", waiting for an answer" : " today"), later.office_label);
        }
        const slot = slotStatus(visitor);
        const until = visitor.scheduled_end_at ? element("span", "sd-sub", "Booked until " + formatTime(visitor.scheduled_end_at)) : null;
        if (slot && slot.tone === "danger") {
            return cell("", [chip("is-danger", slot.text), until]);
        }
        if (slot && slot.tone === "warn") {
            return cell("", [chip("is-warn", slot.text), until]);
        }
        if (isWalkIn(visitor)) {
            const kept = ((visitor.place || {}).stops || []).find(function (stop) { return stop.state === "way"; });
            return twoLine("Walk-in", kept ? kept.line : "No booked time");
        }
        return twoLine(visitor.scheduled_end_at ? "Until " + formatTime(visitor.scheduled_end_at) : "—", slot ? slot.text : "");
    }

    function headRow(labels) {
        const row = element("div", "sd-row is-head");
        labels.forEach(function (label) {
            row.appendChild(element("span", "", label));
        });
        return row;
    }

    function emptyPanel(text) {
        return element("p", "sd-empty", text);
    }

    function matchesListQuery(visitor) {
        const needle = overview.query.trim().toLowerCase();
        if (!needle) {
            return true;
        }
        const people = (visitor.people || []).map(function (person) { return person.full_name; });
        return [visitor.visitor_full_name, visitor.registration_id, visitor.registration_code, visitor.office_label, visitor.purpose, visitor.subject]
            .concat(people).join(" ").toLowerCase().indexOf(needle) !== -1;
    }

    /** Nobody in this tab has that name: says so, and where they are. */
    function noMatchPanel() {
        const box = element("div", "sd-empty");
        box.appendChild(element("p", "", "No visitor here matches “" + overview.query.trim() + "”."));
        [["inside", "Inside now", overview.inside.concat(overview.out)], ["expected", "Expected", overview.expected], ["left", "Left today", overview.left]].forEach(function (list) {
            const count = list[0] === overview.tab ? 0 : list[2].filter(matchesListQuery).length;
            if (count) {
                const button = element("button", "sd-act", count + " in " + list[1]);
                button.type = "button";
                button.dataset.sdShowTab = list[0];
                box.appendChild(button);
            }
        });
        return box;
    }

    function insideRow(visitor, attentionIds) {
        const row = element("div", "sd-row" + (attentionIds.has(visitor.id) ? " is-attention" : ""));
        const out = Boolean(visitor.place && visitor.place.group === "out");
        row.append(
            whoCell(visitor),
            twoLine((visitor.place && visitor.place.line) || visitor.office_label, whereText(visitor), "sd-where"),
            twoLine(formatTime(visitor.checked_in_at), out ? "" : formatDuration(secondsSince(visitor.checked_in_at)) + " inside", "sd-time"),
            cell("", [out ? element("span", "sd-sub", "Not on campus") : locationChip(visitor)]),
            bookedCell(visitor),
            insideActions(visitor)
        );
        return row;
    }

    const INSIDE_HEAD = ["Visitor", "Going to", "Time in", "Location", "Booked time", ""];

    function renderInsidePanel(attentionIds) {
        const panel = document.getElementById("sdPanelInside");
        const everyone = overview.inside.concat(overview.out);
        const list = everyone.filter(matchesListQuery);
        if (!list.length) {
            panel.replaceChildren(overview.query.trim() ? noMatchPanel() : emptyPanel("No visitors are inside the campus right now."));
            return;
        }
        // Those the guard has something to do for come first; headings only when there is more than one group.
        const groups = GateVisitors.GROUPS.map(function (group) {
            return { title: group[1], visitors: list.filter(function (visitor) { return ((visitor.place || {}).group || "inside") === group[0]; }) };
        }).filter(function (group) { return group.visitors.length; });
        const rows = [headRow(INSIDE_HEAD)];
        groups.forEach(function (group) {
            if (groups.length > 1 || group.title !== "Inside") {
                const heading = element("h2", "sd-group", group.title + " ");
                heading.appendChild(element("span", "", group.visitors.length));
                rows.push(heading);
            }
            group.visitors.forEach(function (visitor) { rows.push(insideRow(visitor, attentionIds)); });
        });
        panel.replaceChildren(...rows);
    }

    /** Home shows the first few visitors inside, those who need attention first. */
    function renderHomeInside(attentionIds) {
        const panel = document.getElementById("sdHomeInside");
        if (!overview.inside.length) {
            panel.replaceChildren(emptyPanel("No visitors are inside the campus right now."));
            return;
        }
        const ordered = overview.inside.filter(function (visitor) { return attentionIds.has(visitor.id); })
            .concat(overview.inside.filter(function (visitor) { return !attentionIds.has(visitor.id); }));
        const rows = [headRow(INSIDE_HEAD)].concat(ordered.slice(0, HOME_INSIDE_LIMIT).map(function (visitor) {
            return insideRow(visitor, attentionIds);
        }));
        const more = overview.inside.length - HOME_INSIDE_LIMIT;
        if (more > 0) {
            const button = element("button", "sd-more", "See " + more + " more inside →");
            button.type = "button";
            button.dataset.goView = "visitors";
            button.dataset.goTab = "inside";
            rows.push(button);
        }
        panel.replaceChildren(...rows);
    }

    /** Whether a booking can be checked in now: from 30 minutes before its start until it ends. */
    function windowOpen(visitor) {
        const start = parseServerDate(visitor.scheduled_start_at);
        const end = parseServerDate(visitor.scheduled_end_at);
        const now = serverNow();
        return Boolean(start && end && now >= start.getTime() - 30 * 60000 && now <= end.getTime());
    }

    function startsText(visitor) {
        const start = parseServerDate(visitor.scheduled_start_at);
        const end = parseServerDate(visitor.scheduled_end_at);
        if (!start) {
            return "";
        }
        const seconds = Math.round((start.getTime() - serverNow()) / 1000);
        if (seconds > 0) {
            return "in " + formatDuration(seconds);
        }
        if (end && end.getTime() > serverNow()) {
            return isWalkIn(visitor) ? "pass made " + formatTime(visitor.scheduled_start_at) : "started " + formatDuration(-seconds) + " ago";
        }
        return "time has passed";
    }

    function expectedChip(visitor) {
        if (visitor.status === "approved") {
            return isWalkIn(visitor) ? chip("is-ok", "Walk-in pass ready") : chip("is-ok", "Approved · pass ready");
        }
        if (visitor.status === "reschedule_proposed") {
            return chip("is-stale", "New time offered, waiting for the visitor");
        }
        return chip("is-stale", "Waiting for the office to approve");
    }

    function renderExpectedPanel() {
        const panel = document.getElementById("sdPanelExpected");
        const list = overview.expected.filter(matchesListQuery);
        if (!list.length) {
            panel.replaceChildren(overview.query.trim() ? noMatchPanel() : emptyPanel("No more visitors are expected today."));
            return;
        }
        const rows = [headRow(["Visitor", "Going to", "Booked time", "Status", ""])];
        list.forEach(function (visitor) {
            const row = element("div", "sd-row");
            const actions = element("div", "sd-cell sd-acts");
            if (visitor.status === "approved") {
                actions.appendChild(actionButton("Check in without QR", "checkin", visitor, windowOpen(visitor) ? "is-primary" : ""));
            }
            row.append(
                whoCell(visitor),
                twoLine(visitor.office_label, whereText(visitor), "sd-where"),
                twoLine(isWalkIn(visitor) ? "Until " + formatTime(visitor.scheduled_end_at) : timeRange(visitor), startsText(visitor), "sd-time"),
                cell("", [expectedChip(visitor)]),
                actions
            );
            rows.push(row);
        });
        panel.replaceChildren(...rows);
    }

    const LEFT_CHIPS = {
        scan: ["is-ok", "Checked out at the gate"],
        guard: ["is-stale", "Ended by Security"],
        left_campus: ["is-lost", "Left the campus without checking out"],
        end_of_day: ["is-lost", "Still open at the end of the day"],
    };

    function renderLeftPanel() {
        const panel = document.getElementById("sdPanelLeft");
        const list = overview.left.filter(matchesListQuery);
        if (!list.length) {
            panel.replaceChildren(overview.query.trim() ? noMatchPanel() : emptyPanel("No visitors have left yet today."));
            return;
        }
        const rows = [headRow(["Visitor", "Went to", "In → out", "How the visit ended", ""])];
        list.forEach(function (visitor) {
            const row = element("div", "sd-row");
            const start = parseServerDate(visitor.checked_in_at);
            const end = parseServerDate(visitor.completed_at);
            const how = LEFT_CHIPS[visitor.checkout_method] || ["is-stale", "Visit ended"];
            const actions = element("div", "sd-cell sd-acts");
            if (visitor.registration_source !== "gate" && Number(visitor.point_count || 0) > 0) {
                actions.appendChild(actionButton("View route", "route", visitor));
            }
            row.append(
                whoCell(visitor),
                twoLine(visitor.office_label, whereText(visitor), "sd-where"),
                twoLine(formatTime(visitor.checked_in_at) + "–" + formatTime(visitor.completed_at),
                    start && end ? formatDuration((end.getTime() - start.getTime()) / 1000) : "", "sd-time"),
                cell("", [chip(how[0], how[1])]),
                actions
            );
            rows.push(row);
        });
        panel.replaceChildren(...rows);
    }

    function renderBreakdown() {
        const counts = { map: 0, waiting: 0, lost: 0, outside: 0, off: 0 };
        overview.inside.forEach(function (visitor) {
            const state = visitor.location_state;
            if (state === "live" || state === "stale") {
                counts.map += 1;
            } else if (state === "offline") {
                counts.lost += 1;
            } else if (state === "outside") {
                counts.outside += 1;
            } else if (state === "not_tracked") {
                counts.off += 1;
            } else {
                counts.waiting += 1;
            }
        });
        const items = [];
        [
            ["map", "is-live", "on the live map"],
            ["waiting", "is-waiting", "waiting for GPS"],
            ["lost", "is-lost", "signal lost"],
            ["outside", "is-danger", "outside the campus"],
            ["off", "is-off", "not tracked (registered at the gate)"],
        ].forEach(function (entry) {
            if (counts[entry[0]] > 0) {
                const item = element("li");
                item.append(element("span", "sd-dot " + entry[1]), element("b", "", counts[entry[0]]), document.createTextNode(entry[2]));
                items.push(item);
            }
        });
        if (!items.length) {
            items.push(element("li", "sd-calm-line", "No visitors inside right now."));
        }
        document.getElementById("sdBreakdown").replaceChildren(...items);
    }

    function attentionRow(item) {
        const visitor = item.visitor;
        const row = element("li", "sd-alert is-" + item.tone);
        const icon = element("span", "sd-alert-icon");
        icon.appendChild(svgIcon(ICONS[item.icon]));
        const title = element("p", "sd-alert-title");
        title.append(element("strong", "", visitor.visitor_full_name || "Visitor"), element("span", "sd-issue", item.issue));
        const facts = [visitor.office_label, "inside since " + formatTime(visitor.checked_in_at)];
        if (item.icon === "clock" && visitor.scheduled_end_at) {
            facts.push("booked until " + formatTime(visitor.scheduled_end_at));
        }
        if (item.icon === "signal") {
            facts.push("last position shown on the map");
        }
        const body = element("div", "sd-alert-body");
        body.append(title, element("span", "sd-sub", facts.filter(Boolean).join(" · ")));
        row.append(icon, body, insideActions(visitor, true));
        return row;
    }

    function renderAttention(items) {
        document.getElementById("sdAlerts").replaceChildren(...items.map(attentionRow));
        const count = document.getElementById("sdAttentionCount");
        count.textContent = String(items.length);
        count.hidden = items.length === 0;
        document.getElementById("sdAttentionEmpty").hidden = items.length > 0;
        document.getElementById("sdAttention").classList.toggle("is-calm", items.length === 0);
        // The red number on Home in the menu, so a guard on another view sees it too.
        document.querySelectorAll("[data-attention-badge]").forEach(function (badge) {
            badge.textContent = String(items.length);
            badge.hidden = items.length === 0;
            badge.setAttribute("aria-label", items.length + (items.length === 1 ? " visitor needs" : " visitors need") + " attention");
        });
        const rules = monitoringState.rules || {};
        setText("sdAttentionRules", "Overstay: " + (rules.overstay_grace_minutes || 30) + " minutes past the booked time. Signal lost: no position for over "
            + Math.round((rules.stale_seconds || 180) / 60) + " minutes.");
    }

    function renderOverview() {
        const now = new Date(serverNow());
        setText("sdDate", new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(now));
        setText("sdUpdated", "Updated " + clockText(now) + " · refreshes by itself");
        setText("secMenuUpdated", "Updated " + clockText(now) + " · the lists also refresh by themselves");
        const summary = overview.summary || {};
        const items = attentionItems();
        // People, not only visitors: in an emergency, everyone inside counts (GROUP_VISITS.md).
        const withVisitors = overview.inside.reduce(function (sum, visitor) {
            return sum + peopleWith(visitor).length;
        }, 0);
        const people = overview.inside.length + withVisitors;
        setText("sdInsideCount", people);
        setText("sdInsideUnit", people === 1 ? "person" : "people");
        const split = document.getElementById("sdInsideSplit");
        split.hidden = withVisitors === 0;
        split.replaceChildren(
            element("b", "", overview.inside.length),
            document.createTextNode(overview.inside.length === 1 ? " visitor and the " : " visitors and the "),
            element("b", "", withVisitors),
            document.createTextNode((withVisitors === 1 ? " person" : " people") + " with them, each by name")
        );
        renderBreakdown();
        renderAttention(items);
        setText("sdWalkIns", summary.walk_in_today || 0);
        setText("sdAppointments", summary.appointment_today || 0);
        setText("sdExpected", overview.expected.length);
        setText("sdLeft", overview.left.length);
        setText("sdTabInsideCount", overview.inside.length);
        setText("sdTabExpectedCount", overview.expected.length);
        setText("sdTabLeftCount", overview.left.length);
        const attentionIds = new Set(items.map(function (item) {
            return item.visitor.id;
        }));
        renderInsidePanel(attentionIds);
        renderHomeInside(attentionIds);
        renderExpectedPanel();
        renderLeftPanel();
        gateVisitors.refresh();
        if (document.getElementById("sdFind").value.trim()) {
            renderFind();
        }
    }

    // Its own name: the map's list has a selectTab too, and two functions with one name meant the
    // second replaced the first, so these tabs used to switch the map's list instead.
    function selectListTab(name) {
        overview.tab = name;
        document.querySelectorAll(".sd-tab").forEach(function (tab) {
            const active = tab.dataset.sdTab === name;
            tab.setAttribute("aria-selected", String(active));
            tab.tabIndex = active ? 0 : -1;
        });
        document.querySelectorAll("[data-sd-panel]").forEach(function (panel) {
            panel.hidden = panel.dataset.sdPanel !== name;
        });
        // "1 in Expected" says where someone is, so it depends on the open tab.
        if (overview.query.trim()) {
            renderOverview();
        }
    }

    function showNotice(message, reference) {
        const box = document.getElementById("sdNotice");
        const text = document.getElementById("sdNoticeText");
        text.replaceChildren(document.createTextNode(message));
        if (reference) {
            text.append(document.createTextNode(" Give the visitor this reference: "), element("code", "", reference));
        }
        box.hidden = false;
        window.clearTimeout(noticeTimer);
        noticeTimer = window.setTimeout(function () {
            box.hidden = true;
        }, 120000);
    }

    /* Find a visitor by name or reference, including today's bookings (check in without QR). */

    function findMatches(query) {
        const needle = query.trim().toLowerCase();
        if (!needle) {
            return [];
        }
        const seen = new Set();
        const matches = [];
        function add(visitor, where) {
            const key = visitor.visit_id ? "visit-" + visitor.visit_id : "appointment-" + visitor.id;
            if (seen.has(key)) {
                return;
            }
            const haystack = [visitor.visitor_full_name, visitor.registration_id, visitor.registration_code].join(" ").toLowerCase();
            if (haystack.indexOf(needle) === -1) {
                return;
            }
            seen.add(key);
            matches.push({ visitor: visitor, where: where });
        }
        overview.expected.forEach(function (visitor) { add(visitor, "expected"); });
        overview.inside.forEach(function (visitor) { add(visitor, "inside"); });
        overview.out.forEach(function (visitor) { add(visitor, "out"); });
        overview.left.forEach(function (visitor) { add(visitor, "left"); });
        dashboardState.visitors.forEach(function (visitor) { add(visitor, "record"); });
        // The people with each visitor, by their own name (GROUP_VISITS.md).
        const seenPeople = new Set();
        [["inside", overview.inside], ["expected", overview.expected], ["left", overview.left]].forEach(function (list) {
            list[1].forEach(function (visitor) {
                (visitor.people || []).forEach(function (person) {
                    if (seenPeople.has(person.id)) {
                        return;
                    }
                    const haystack = [person.full_name, person.booked_name || ""].join(" ").toLowerCase();
                    if (haystack.indexOf(needle) === -1) {
                        return;
                    }
                    seenPeople.add(person.id);
                    matches.push({ person: person, visitor: visitor, where: list[0] });
                });
            });
        });
        return matches.slice(0, 8);
    }

    /** Someone who came with a visitor: where they are, and what the guard can do. */
    function findPersonItem(match) {
        const person = match.person;
        const visitor = match.visitor;
        const row = element("div", "sd-find-item");
        const actions = element("div", "sd-acts");
        let state;
        if (match.where === "inside" && person.gate_status === "in" && !person.left_at) {
            state = chip("is-live", "Inside since " + formatTime(person.checked_in_at || visitor.checked_in_at));
            const left = element("button", "sd-act", "Left early");
            left.type = "button";
            left.dataset.sdPerson = "left";
            left.dataset.personId = String(person.id);
            left.dataset.id = String(visitor.id);
            actions.appendChild(left);
        } else if (person.left_at) {
            state = chip("is-stale", "Left at " + formatTime(person.left_at));
        } else if (person.gate_status === "refused") {
            state = chip("is-danger", "Not let in");
        } else if (match.where === "inside") {
            // Missed the group at the gate: check their ID and they join the group now.
            state = chip("is-stale", "Didn't come at " + formatTime(visitor.checked_in_at));
            const join = element("button", "sd-act is-primary", "Check in");
            join.type = "button";
            join.dataset.sdPerson = "join";
            join.dataset.personId = String(person.id);
            join.dataset.id = String(visitor.id);
            actions.appendChild(join);
        } else if (match.where === "expected") {
            state = chip("is-ok", "Comes with the visitor");
        } else {
            state = chip("is-stale", person.gate_status === "absent" ? "Didn't come" : "Left with the visitor");
        }
        const who = element("div", "sd-find-who");
        who.append(
            element("strong", "", personLabel(person)),
            element("span", "sd-sub", ["With " + (visitor.visitor_full_name || "a visitor"), visitor.registration_id, visitor.office_label].filter(Boolean).join(" · "))
        );
        row.append(who, state, actions);
        return row;
    }

    function findItem(match) {
        if (match.person) {
            return findPersonItem(match);
        }
        const visitor = match.visitor;
        const row = element("div", "sd-find-item");
        const facts = [visitor.registration_id, visitor.office_label];
        let state;
        let actions = element("div", "sd-acts");
        if (match.where === "expected") {
            facts.push(isWalkIn(visitor) ? "walk-in pass until " + formatTime(visitor.scheduled_end_at) : "booked " + timeRange(visitor));
            state = visitor.status === "approved" ? chip("is-ok", "Not arrived yet") : expectedChip(visitor);
            if (visitor.status === "approved") {
                actions.appendChild(actionButton("Check in without QR", "checkin", visitor, "is-primary"));
            }
        } else if (match.where === "inside") {
            state = chip("is-live", "Inside since " + formatTime(visitor.checked_in_at));
            actions = insideActions(visitor);
        } else if (match.where === "out") {
            state = chip("is-stale", "Out for now");
            actions = insideActions(visitor);
        } else if (match.where === "left") {
            state = chip("is-stale", "Left at " + formatTime(visitor.completed_at));
        } else {
            state = chip("is-stale", statusMeta(visitor).label);
        }
        const who = element("div", "sd-find-who");
        who.append(nameNode(visitor), element("span", "sd-sub", facts.filter(Boolean).join(" · ")));
        row.append(who, state, actions);
        return row;
    }

    function renderFind() {
        const input = document.getElementById("sdFind");
        const box = document.getElementById("sdFindResults");
        const query = input.value.trim();
        if (!query) {
            box.hidden = true;
            box.replaceChildren();
            return;
        }
        const matches = findMatches(query);
        const parts = [element("p", "sd-find-head", matches.length
            ? matches.length + (matches.length === 1 ? " match" : " matches")
            : "No visitor matches “" + query + "” today or in the latest records.")];
        matches.forEach(function (match) {
            parts.push(findItem(match));
        });
        if (matches.some(function (match) { return match.where === "expected" && !match.person && match.visitor.status === "approved"; })) {
            parts.push(element("p", "sd-find-foot", "Check the visitor's ID before checking them in without a QR code."));
        } else if (matches.some(function (match) { return match.person; })) {
            parts.push(element("p", "sd-find-foot", "Finds the people with a visitor too, by their name."));
        }
        box.replaceChildren(...parts);
        box.hidden = false;
    }

    function closeFind() {
        const input = document.getElementById("sdFind");
        input.value = "";
        renderFind();
    }

    function findOverviewVisitor(id) {
        const key = Number(id);
        return overview.inside.concat(overview.out, overview.expected, overview.left, dashboardState.visitors).find(function (visitor) {
            return Number(visitor.id) === key;
        }) || null;
    }

    /*
     * Check in without the QR code: same rules as a scan (scan_appointment.php, appointment_id),
     * and the same ID check of everyone on the pass first (id_check.js, GROUP_VISITS.md).
     */

    function postJson(url, body) {
        return fetchJson(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
    }

    function reachError(error) {
        return error instanceof TypeError ? "Couldn't reach the server. Try again." : (error.message || "Please try again.");
    }

    /** Opens the ID check in its dialog. */
    function openIdCheckDialog(eyebrow, title, options) {
        const dialog = document.getElementById("sdIdCheckDialog");
        setText("sdIdCheckEyebrow", eyebrow);
        setText("sdIdCheckTitle", title);
        const card = window.IdCheck.render(document.getElementById("sdIdCheckCard"), options);
        if (!dialog.open) {
            dialog.showModal();
        }
        return card;
    }

    function checkInWithoutQr(visitor, button) {
        return sendCheckIn(visitor, button);
    }

    async function sendCheckIn(visitor, button) {
        const name = visitor.visitor_full_name || "this visitor";
        const appointmentId = Number(visitor.id);
        if (button) {
            button.disabled = true;
        }
        try {
            const data = await postJson("scan_appointment.php", { appointment_id: appointmentId, step: "check", gate: gateVisitors.gate() });
            if (data && data.success && data.action === "check_ids") {
                const dialog = document.getElementById("sdIdCheckDialog");
                const card = openIdCheckDialog("Check in without the QR code", (data.people || []).length ? "Check their IDs" : "Check their ID", {
                    name: data.visitor_full_name || name,
                    facts: [
                        ["Going to", data.office_label || visitor.office_label || "—"],
                        data.walk_in_time ? ["Walk-in", data.walk_in_time.line]
                            : isWalkIn(visitor) ? ["Walk-in", "Pass until " + formatTime(visitor.scheduled_end_at)] : ["Booked", timeRange(visitor) || "—"],
                        ["Pass", data.registration_code || visitor.registration_id || "—"],
                    ],
                    people: data.people || [],
                    idTypes: data.id_types,
                    maxPeople: data.max_people,
                    onCheckIn: async function (answer) {
                        try {
                            const result = await postJson("scan_appointment.php", { appointment_id: appointmentId, step: "confirm", gate: gateVisitors.gate(), holder: answer.holder, people: answer.people });
                            if (result && result.success && result.action === "checked_in") {
                                dialog.close();
                                const inside = (result.people || []).filter(function (person) { return person.gate_status === "in"; }).length;
                                showNotice(name + (inside ? " and " + inside + (inside === 1 ? " other" : " others") + " are" : " is")
                                    + " checked in for " + (visitor.office_label || "their office") + ", without the QR code."
                                    + (result.walk_in_time ? " " + result.walk_in_time.line : "")
                                    + ((result.joined || []).length ? " Also today: " + result.joined.join("; ") + ". No other scan needed." : ""));
                                closeFind();
                                selectListTab("inside");
                                await loadSecurityDashboard();
                                return;
                            }
                            card.showError((result && result.message) || "Could not check them in. Try again.");
                        } catch (error) {
                            if (error.message !== "Not authenticated") {
                                card.showError(reachError(error));
                            }
                        }
                    },
                    onRefuse: async function () {
                        try {
                            const result = await postJson("scan_appointment.php", { appointment_id: appointmentId, step: "refuse" });
                            dialog.close();
                            showNotice(result && result.success
                                ? "Not checked in. The pass still works for " + name + ". Written in the activity log."
                                : (result && result.message) || "Not checked in.");
                        } catch (error) {
                            if (error.message !== "Not authenticated") {
                                card.showError(reachError(error));
                            }
                        }
                    },
                });
                return;
            }
            if (data && data.success && data.action === "checked_in") {
                showNotice(name + " is checked in for " + (visitor.office_label || "their office") + ", without the QR code.");
                closeFind();
                selectListTab("inside");
                await loadSecurityDashboard();
                return;
            }
            if (data && data.can_override) {
                openOverride(visitor, data);
                return;
            }
            await AppDialog.alert({ title: "Couldn't check in " + name, message: (data && data.message) || "Please try again." });
        } catch (error) {
            if (error.message !== "Not authenticated") {
                await AppDialog.alert(error instanceof TypeError
                    ? { title: "Couldn't reach the server", message: "Check your connection and try again." }
                    : { title: "Couldn't check in " + name, message: error.message || "Please try again." });
            }
        } finally {
            if (button) {
                button.disabled = false;
            }
        }
    }

    /** The visitor and person behind a "Left early" or "Check in" button in the search results. */
    function findPerson(button) {
        const visitor = findOverviewVisitor(button.dataset.id);
        const person = visitor && (visitor.people || []).find(function (entry) {
            return String(entry.id) === button.dataset.personId;
        });
        return person ? { visitor: visitor, person: person } : null;
    }

    /** Someone leaves before the rest of the group; the others stay checked in. */
    async function personLeftEarly(found, button) {
        const name = found.person.full_name;
        const visitorName = found.visitor.visitor_full_name || "the visitor";
        if (!(await AppDialog.confirm({
            eyebrow: "Left early",
            title: "Mark " + name + " as left?",
            message: visitorName + " and the others with them stay checked in.\n\nThis is written in the activity log.",
            confirmLabel: "Mark as left",
            cancelLabel: "Back",
        }))) {
            return;
        }
        button.disabled = true;
        try {
            const result = await postJson("security_visit_person.php", { person_id: found.person.id, action: "left" });
            if (!result || !result.success) {
                await AppDialog.alert({ title: "Couldn't mark " + name + " as left", message: (result && result.message) || "Please try again." });
                return;
            }
            showNotice(result.message);
            await loadSecurityDashboard();
        } catch (error) {
            if (error.message !== "Not authenticated") {
                await AppDialog.alert({ title: "Couldn't mark " + name + " as left", message: reachError(error) });
            }
        } finally {
            button.disabled = false;
        }
    }

    /** Someone on the list missed the group at the gate: check their ID, and they join it now. */
    function personJoins(found) {
        const person = found.person;
        const visitor = found.visitor;
        const dialog = document.getElementById("sdIdCheckDialog");
        const withThem = peopleWith(visitor).length;
        const card = openIdCheckDialog("Joining a group that's inside", "Check their ID", {
            name: person.full_name,
            sub: "Came after " + (visitor.visitor_full_name || "the visitor") + "'s group",
            holderGroupName: visitor.visitor_full_name,
            holderRole: "joining",
            holderAdult: person.is_adult,
            listLabel: "Coming in now",
            canAdd: false,
            facts: [
                ["Going to", visitor.office_label || "—"],
                ["Group", (visitor.visitor_full_name || "Visitor") + (withThem ? " + " + withThem : "") + ", inside since " + formatTime(visitor.checked_in_at)],
                ["Pass", visitor.registration_id || "—"],
            ],
            people: [],
            onCheckIn: async function (answer) {
                try {
                    const result = await postJson("security_visit_person.php", {
                        person_id: person.id, action: "check_in", id_type: answer.holder.id_type, no_id_reason: answer.holder.no_id_reason,
                    });
                    if (result && result.success) {
                        dialog.close();
                        showNotice(result.message);
                        closeFind();
                        await loadSecurityDashboard();
                        return;
                    }
                    card.showError((result && result.message) || "Could not check them in. Try again.");
                } catch (error) {
                    if (error.message !== "Not authenticated") {
                        card.showError(reachError(error));
                    }
                }
            },
            onRefuse: async function () {
                try {
                    const result = await postJson("security_visit_person.php", { person_id: person.id, action: "refuse" });
                    dialog.close();
                    showNotice((result && result.message) || "Not let in.");
                    await loadSecurityDashboard();
                } catch (error) {
                    if (error.message !== "Not authenticated") {
                        card.showError(reachError(error));
                    }
                }
            },
        });
    }

    document.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-sd-person]");
        if (!button) {
            return;
        }
        const found = findPerson(button);
        if (!found) {
            return;
        }
        if (button.dataset.sdPerson === "left") {
            personLeftEarly(found, button);
        } else {
            personJoins(found);
        }
    });

    document.querySelectorAll("[data-idcheck-close]").forEach(function (button) {
        button.addEventListener("click", function () {
            document.getElementById("sdIdCheckDialog").close();
        });
    });
    document.getElementById("sdIdCheckForm").addEventListener("submit", function (event) {
        event.preventDefault();
    });

    function openOverride(visitor, data) {
        pendingOverride = { visitor: visitor, appointmentId: Number(data.appointment_id || visitor.id) };
        setText("sdOverrideHelp", (data.message || "This pass can't be used right now.")
            + " Use this only when Security has confirmed the visitor may enter now. The reason is saved in the activity log.");
        setText("sdOverrideVisitor", visitor.visitor_full_name || "Visitor");
        setText("sdOverrideDestination", visitor.office_label || "—");
        setText("sdOverrideSchedule", timeRange(visitor) || "—");
        document.getElementById("sdOverrideReason").value = "";
        showMessage("sdOverrideError", "");
        document.getElementById("sdOverrideDialog").showModal();
        document.getElementById("sdOverrideReason").focus();
    }

    async function submitOverride(event) {
        event.preventDefault();
        if (!pendingOverride) {
            return;
        }
        const reason = document.getElementById("sdOverrideReason").value.trim();
        if (reason.length < 5) {
            showMessage("sdOverrideError", "Write a clear reason, at least 5 characters.");
            return;
        }
        const submit = document.getElementById("sdOverrideSubmit");
        submit.disabled = true;
        try {
            const data = await fetchJson("create_qr_override.php", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    appointment_id: pendingOverride.appointmentId,
                    reason: reason,
                    valid_minutes: Number(document.getElementById("sdOverrideMinutes").value || 30),
                }),
            });
            if (!data || !data.success) {
                showMessage("sdOverrideError", (data && data.message) || "Could not allow this visitor in.");
                return;
            }
            const visitor = pendingOverride.visitor;
            pendingOverride = null;
            document.getElementById("sdOverrideDialog").close();
            await sendCheckIn(visitor, null);
        } catch (error) {
            if (error.message !== "Not authenticated") {
                showMessage("sdOverrideError", error instanceof TypeError ? "Couldn't reach the server. Try again." : error.message);
            }
        } finally {
            submit.disabled = false;
        }
    }

    async function loadSecurityDashboard() {
        showMessage("securityDashboardError", "");
        showMessage("sdError", "");
        try {
            const data = await fetchJson("security_dashboard.php?gate=" + encodeURIComponent(gateVisitors.gate()));
            if (!data || !data.success) {
                const message = (data && data.message) || "Could not load visitor records.";
                showMessage("sdError", message);
                showMessage("securityDashboardError", message);
                return;
            }
            syncServerClock(data.server_time);
            if (data.rules) {
                monitoringState.rules = Object.assign(monitoringState.rules, data.rules);
            }
            overview.summary = data.summary || {};
            overview.inside = Array.isArray(data.inside) ? data.inside : [];
            overview.out = Array.isArray(data.out) ? data.out : [];
            overview.expected = Array.isArray(data.expected) ? data.expected : [];
            overview.left = Array.isArray(data.left) ? data.left : [];
            dashboardState.visitors = Array.isArray(data.visitors) ? data.visitors : [];
            renderOverview();
            renderVisitors();
        } catch (error) {
            if (error.message !== "Not authenticated") {
                showMessage("sdError", error.message || "Could not reach the server.");
                showMessage("securityDashboardError", error.message || "Could not reach the server.");
            }
        }
    }

    async function completeVisit(appointmentId, name, button, message) {
        if (!(await AppDialog.confirm({
            title: "End the visit for " + (name || "this visitor") + "?",
            message: message || "Use this only if they cannot show their pass at the gate.",
            confirmLabel: "End visit",
        }))) {
            return false;
        }
        if (button) {
            button.disabled = true;
        }
        try {
            const data = await fetchJson("complete_appointment.php", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: appointmentId, gate: gateVisitors.gate() }),
            });
            if (!data || !data.success) {
                AppDialog.alert({ title: "Couldn't end the visit", message: (data && data.message) || "Please try again." });
                return false;
            }
            await Promise.all([loadSecurityDashboard(), loadLiveLocations(true)]);
            return true;
        } catch (error) {
            if (error.message !== "Not authenticated") {
                AppDialog.alert(error instanceof TypeError
                    ? { title: "Couldn't reach the server", message: "Check your connection and try again." }
                    : { title: "Couldn't end the visit", message: error.message || "Please try again." });
            }
            return false;
        } finally {
            if (button) {
                button.disabled = false;
            }
        }
    }

    /* ---------- Visitors inside, at the gate (gate_visitors.js) ---------- */

    const gateVisitors = GateVisitors.create({
        api: function (url, body) {
            return (body ? postJson(url, body) : fetchJson(url)).catch(function () { return null; });
        },
        find: function (id) {
            return overview.inside.concat(overview.out).find(function (visitor) { return Number(visitor.id) === Number(id); }) || null;
        },
        reload: function () {
            return Promise.all([loadSecurityDashboard(), loadLiveLocations(true)]);
        },
        monitor: openOnMap,
        showGate: function () {
            switchSecurityView("visitors", { history: "push" });
        },
    });

    /* ---------- Live map ---------- */

    function initializeMap() {
        if (monitoringState.initialized) {
            return;
        }
        monitoringState.initialized = true;
        if (typeof L === "undefined") {
            showMessage("securityMapError", "The map library could not load. Check your internet connection and refresh the page.");
            return;
        }
        // The map moves freely, out to the city around the campus (no lock to the campus, so a
        // guard can drag past the edge after zooming in). The boundary and the shaded outside
        // show where the campus ends; "Back to campus" returns when it is out of view.
        const map = L.map("securityMap", CampusMap.mapOptions({ zoomControl: false, minZoom: FREE_MIN_ZOOM })).setView([10.7177, 122.5559], 17);
        L.control.zoom({ position: "topright" }).addTo(map);
        monitoringState.map = map;
        CampusMap.addBaseLayer(map);
        CampusMap.addScale(map);
        CampusMap.enableLabels(map);
        // Full view keeps the visitor panel with the map.
        CampusMap.addExpandControl(map, document.getElementById("monitorShell"), {
            onChange: updateBackToCampus,
        });
        map.addControl(new MapTools());
        placeAttribution();
        const campusLayer = L.layerGroup().addTo(map);
        monitoringState.trailLayer = L.layerGroup().addTo(map);
        monitoringState.markerLayer = L.layerGroup().addTo(map);
        CampusMap.load().then(function (campus) {
            monitoringState.campus = campus;
            drawCampus(campusLayer, campus);
            // Frame the campus, unless the visitors were framed already.
            if (!monitoringState.fittedOnce) {
                fitCampus(false);
            }
            updateBackToCampus();
        });
        map.on("dragstart", function () {
            if (monitoringState.follow) {
                setFollow(false);
            }
        });
        map.on("moveend zoomend resize", updateBackToCampus);
    }

    /** How far out the map zooms: the city around the campus, not the whole world. */
    const FREE_MIN_ZOOM = 13;

    /**
     * Zoom in and out, then these: the whole campus, every visitor, and what the colours mean.
     * Built only when the map library loaded; without it the rest of the dashboard still works.
     */
    const MapTools = typeof L === "undefined" ? null : L.Control.extend({
        options: { position: "topright" },
        onAdd: function () {
            const bar = L.DomUtil.create("div", "leaflet-bar monitor-map-tools");
            [
                ["campus", "Show the whole campus", '<path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/><path d="M8 9.5 12 7l4 2.5V15H8z"/>'],
                ["visitors", "Show every visitor", '<circle cx="8" cy="9" r="2.5"/><circle cx="16" cy="9" r="2.5"/><circle cx="12" cy="16" r="2.5"/><path d="M3 5V3h2M19 3h2v2M21 19v2h-2M5 21H3v-2"/>'],
                ["legend", "What the colours mean", '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>'],
            ].forEach(function (tool) {
                const button = L.DomUtil.create("a", "monitor-map-tool", bar);
                button.href = "#";
                button.setAttribute("role", "button");
                button.title = tool[1];
                button.setAttribute("aria-label", tool[1]);
                button.dataset.mapTool = tool[0];
                if (tool[0] === "legend") {
                    button.setAttribute("aria-expanded", "false");
                    button.setAttribute("aria-controls", "mapLegend");
                }
                button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + tool[2] + "</svg>";
            });
            L.DomEvent.disableClickPropagation(bar);
            L.DomEvent.on(bar, "click", function (event) {
                const button = event.target.closest("[data-map-tool]");
                // Never let these clicks reach the map.
                L.DomEvent.stop(event);
                if (!button) {
                    return;
                }
                if (button.dataset.mapTool === "campus") {
                    fitCampus(true);
                } else if (button.dataset.mapTool === "visitors") {
                    fitVisitors();
                } else {
                    toggleLegend();
                }
            });
            return bar;
        },
    });

    function campusBounds() {
        return monitoringState.campus ? CampusMap.boundaryBounds(monitoringState.campus) : null;
    }

    function fitCampus(animate) {
        const map = monitoringState.map;
        const bounds = campusBounds();
        if (!map) {
            return;
        }
        if (bounds) {
            map.fitBounds(bounds, mapPadding({ animate: animate !== false }));
        } else {
            map.setView([10.7177, 122.5559], 17, { animate: animate !== false });
        }
    }

    function fitVisitors() {
        const map = monitoringState.map;
        if (!map) {
            return;
        }
        const points = monitoringState.active.filter(function (visitor) {
            return visitor.has_location;
        }).map(function (visitor) {
            return [visitor.latitude, visitor.longitude];
        });
        if (!points.length) {
            fitCampus(true);
            return;
        }
        map.fitBounds(L.latLngBounds(points), mapPadding({ maxZoom: 19 }));
    }

    /** "Back to campus" shows only while no part of the campus is on screen. */
    function updateBackToCampus() {
        const button = document.getElementById("mapBackCampus");
        const map = monitoringState.map;
        const bounds = campusBounds();
        if (!map || !bounds || map.getSize().x === 0) {
            button.hidden = true;
            return;
        }
        button.hidden = map.getBounds().intersects(bounds);
    }

    function toggleLegend(force) {
        const legend = document.getElementById("mapLegend");
        const open = typeof force === "boolean" ? force : legend.hidden;
        legend.hidden = !open;
        document.querySelectorAll('[data-map-tool="legend"]').forEach(function (button) {
            button.setAttribute("aria-expanded", String(open));
            button.classList.toggle("is-active", open);
        });
    }

    /** On a phone the panel covers the bottom of the map, so the map credit moves to the top. */
    function placeAttribution() {
        const map = monitoringState.map;
        if (map && map.attributionControl) {
            map.attributionControl.setPosition(phoneQuery.matches ? "topleft" : "bottomright");
        }
    }

    /** The campus boundary as a bold dashed line, with everything outside it shaded. */
    function drawCampus(layer, campus) {
        CampusMap.drawOverlay(layer, campus);
        if (!campus || !Array.isArray(campus.boundary) || campus.boundary.length < 3) {
            document.getElementById("monitorPrivacyNote").textContent =
                "No campus boundary has been set, so positions cannot be limited to the campus. An administrator can draw it in Campus map setup.";
            return;
        }
        const world = [[-85, -179.9], [-85, 179.9], [85, 179.9], [85, -179.9]];
        L.polygon([world, campus.boundary], {
            stroke: false,
            fillColor: "#0d1b2a",
            fillOpacity: 0.34,
            interactive: false,
        }).addTo(layer);
        L.polygon(campus.boundary, {
            color: "#0755b5",
            weight: 3.5,
            opacity: 0.95,
            dashArray: "10 7",
            fill: false,
            interactive: false,
        }).addTo(layer);
        // "Campus boundary" over the middle of the northern edge.
        const points = campus.boundary.map(function (point, index) {
            return { lat: Number(point[0]), lng: Number(point[1]), index: index };
        });
        const north = points.reduce(function (best, point) { return point.lat > best.lat ? point : best; }, points[0]);
        const before = points[(north.index - 1 + points.length) % points.length];
        const after = points[(north.index + 1) % points.length];
        const next = before.lat > after.lat ? before : after;
        L.marker([(north.lat + next.lat) / 2, (north.lng + next.lng) / 2], {
            interactive: false,
            keyboard: false,
            icon: L.divIcon({ className: "monitor-boundary-label", html: "<span>Campus boundary</span>", iconSize: [130, 16], iconAnchor: [65, 20] }),
        }).addTo(layer);
    }

    function findVisitor(id) {
        const key = Number(id);
        const inList = monitoringState.active.find(function (visitor) { return visitor.id === key; })
            || monitoringState.finished.find(function (visitor) { return visitor.id === key; });
        if (inList) {
            return inList;
        }
        const trail = monitoringState.trail;
        return trail && trail.id === key ? trail.visitor : null;
    }

    function stateText(visitor) {
        if (visitor.status !== "checked_in") {
            return STATE_LABELS.ended;
        }
        if (visitor.location_state === "outside") {
            const outside = secondsSince(visitor.outside_since);
            return "Outside campus" + (outside != null ? " · " + formatDuration(outside) : "");
        }
        if (visitor.location_state === "offline" || visitor.location_state === "stale") {
            return STATE_LABELS[visitor.location_state] + " · " + formatDuration(visitor.seconds_since_update || 0);
        }
        return STATE_LABELS[visitor.location_state] || STATE_LABELS.waiting;
    }

    function markerIcon() {
        return L.divIcon({
            className: "monitor-marker",
            html: '<span class="monitor-marker-halo"></span>'
                + '<span class="monitor-marker-body"><svg class="monitor-marker-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 19 20 12 16 5 20Z"/></svg></span>'
                + '<span class="monitor-marker-label"></span>',
            iconSize: [34, 34],
            iconAnchor: [17, 17],
        });
    }

    function styleMarker(entry, visitor) {
        const node = entry.marker.getElement();
        if (!node) {
            return;
        }
        const selected = monitoringState.selectedId === visitor.id;
        node.dataset.state = visitor.location_state;
        node.classList.toggle("is-moving", Boolean(visitor.moving && visitor.heading != null));
        node.classList.toggle("is-selected", selected);
        node.classList.toggle("is-dimmed", monitoringState.selectedId != null && !selected);
        node.querySelector(".monitor-marker-arrow").style.transform = "rotate(" + Number(visitor.heading || 0) + "deg)";
        node.querySelector(".monitor-marker-label").textContent = shortName(visitor.visitor_full_name);
        node.setAttribute("aria-label", visitor.visitor_full_name + ", " + stateText(visitor) + ". Show details");
        entry.marker.setZIndexOffset(selected ? 1000 : 0);
    }

    /** Glides a marker to its new position instead of jumping. */
    function moveMarker(entry, target) {
        window.cancelAnimationFrame(entry.animation || 0);
        const from = entry.marker.getLatLng();
        const distance = from.distanceTo(target);
        if (distance < 0.5 || distance > 250 || document.hidden) {
            entry.marker.setLatLng(target);
            return;
        }
        const started = performance.now();
        const duration = 900;
        function step(now) {
            const progress = Math.min(1, (now - started) / duration);
            const eased = 1 - Math.pow(1 - progress, 3);
            entry.marker.setLatLng([
                from.lat + (target.lat - from.lat) * eased,
                from.lng + (target.lng - from.lng) * eased,
            ]);
            if (progress < 1) {
                entry.animation = window.requestAnimationFrame(step);
            }
        }
        entry.animation = window.requestAnimationFrame(step);
    }

    function updateMarkers() {
        const map = monitoringState.map;
        if (!map) {
            return;
        }
        const seen = new Set();
        const visible = [];
        monitoringState.active.forEach(function (visitor) {
            if (!visitor.has_location) {
                return;
            }
            seen.add(visitor.id);
            const target = L.latLng(visitor.latitude, visitor.longitude);
            visible.push(target);
            let entry = monitoringState.markers.get(visitor.id);
            if (!entry) {
                const marker = L.marker(target, { icon: markerIcon(), keyboard: true, riseOnHover: true });
                marker.on("click", function () {
                    selectVisitor(visitor.id, { pan: false });
                });
                marker.addTo(monitoringState.markerLayer);
                entry = { marker: marker, animation: 0 };
                monitoringState.markers.set(visitor.id, entry);
            } else {
                moveMarker(entry, target);
            }
            styleMarker(entry, visitor);
        });
        monitoringState.markers.forEach(function (entry, id) {
            if (!seen.has(id)) {
                window.cancelAnimationFrame(entry.animation || 0);
                monitoringState.markerLayer.removeLayer(entry.marker);
                monitoringState.markers.delete(id);
            }
        });
        map.getContainer().classList.toggle("monitor-many", monitoringState.markers.size > LABEL_LIMIT);

        if (!monitoringState.fittedOnce && visible.length > 0 && monitoringState.selectedId == null) {
            map.fitBounds(L.latLngBounds(visible), mapPadding({ maxZoom: 18 }));
            monitoringState.fittedOnce = true;
        }
        const selected = monitoringState.selectedId != null ? monitoringState.markers.get(monitoringState.selectedId) : null;
        if (monitoringState.follow && selected) {
            const visitor = findVisitor(monitoringState.selectedId);
            if (visitor && visitor.has_location) {
                map.panTo([visitor.latitude, visitor.longitude], { animate: true, duration: 0.8 });
            }
        }
    }

    /** Map padding that keeps fitted content clear of the visitor panel, whatever its size. */
    function mapPadding(extra) {
        const size = monitorPanel.dataset.size;
        let padding;
        if (!phoneQuery.matches) {
            padding = size === "peek"
                ? { paddingTopLeft: [24, monitorPanel.offsetHeight + 40], paddingBottomRight: [70, 40] }
                : { paddingTopLeft: [monitorPanel.offsetWidth + 36, 40], paddingBottomRight: [70, 40] };
        } else {
            const shell = document.getElementById("monitorShell");
            // A big panel leaves only a strip of map; frame for the normal size then.
            const covered = size === "full" ? shell.clientHeight * 0.52 : monitorPanel.offsetHeight;
            padding = { paddingTopLeft: [24, 40], paddingBottomRight: [64, Math.min(covered + 16, shell.clientHeight - 120)] };
        }
        return Object.assign(padding, extra || {});
    }

    function renderSummary() {
        const host = document.getElementById("monitorSummary");
        host.replaceChildren();
        const counts = { live: 0, stale: 0, offline: 0, waiting: 0, outside: 0, not_tracked: 0 };
        let overstays = 0;
        monitoringState.active.forEach(function (visitor) {
            counts[visitor.location_state] = (counts[visitor.location_state] || 0) + 1;
            const slot = slotStatus(visitor);
            if (slot && slot.overstay) {
                overstays += 1;
            }
        });
        const total = monitoringState.active.length;
        host.appendChild(element("strong", "monitor-summary-total", total + (total === 1 ? " visitor on campus" : " visitors on campus")));
        [["live", "live"], ["stale", "stale"], ["offline", "offline"], ["waiting", "waiting for GPS"], ["outside", "outside"], ["not_tracked", "not tracked"]].forEach(function (pair) {
            if (counts[pair[0]] > 0 || pair[0] === "live") {
                const chip = element("span", "monitor-summary-chip is-" + pair[0]);
                chip.append(element("i"), document.createTextNode(counts[pair[0]] + " " + pair[1]));
                host.appendChild(chip);
            }
        });
        if (overstays > 0) {
            host.appendChild(element("span", "monitor-summary-chip is-danger", overstays + " overstaying"));
        }
    }

    function listForTab() {
        const list = monitoringState.tab === "active" ? monitoringState.active : monitoringState.finished;
        const query = monitoringState.query.trim().toLowerCase();
        if (!query) {
            return list;
        }
        return list.filter(function (visitor) {
            return [visitor.visitor_full_name, visitor.office_label, visitor.registration_id, visitor.purpose, visitor.subject]
                .join(" ").toLowerCase().indexOf(query) !== -1;
        });
    }

    /** "confirmed by GPS (±4 m)" or "confirmed by the visitor", for an arrival the phone reported. */
    function arrivalHow(arrival) {
        if (arrival.method === "gps") {
            return "confirmed by GPS" + (arrival.accuracy_meters != null ? " (±" + Math.round(arrival.accuracy_meters) + " m)" : "");
        }
        if (arrival.method === "office") {
            return "received by the office";
        }
        return "confirmed by the visitor";
    }

    /** The confirmed arrival at the office the visitor is at now (their current stop), if any. */
    function currentArrival(visitor) {
        const current = (visitor.stops || []).find(function (stop) { return stop.status === "checked_in"; });
        if (!current || !current.arrived_at) {
            return null;
        }
        return (visitor.arrivals || []).find(function (arrival) { return arrival.office_code === current.office_code; }) || null;
    }

    function renderList() {
        setText("monitorActiveCount", monitoringState.active.length);
        setText("monitorFinishedCount", monitoringState.finished.length);
        const focusedId = document.activeElement && document.activeElement.dataset
            ? document.activeElement.dataset.monitorId : null;
        const list = listForTab();
        monitorList.replaceChildren();
        list.forEach(function (visitor) {
            const item = element("li");
            const row = element("button", "monitor-row" + (monitoringState.selectedId === visitor.id ? " is-selected" : ""));
            row.type = "button";
            row.dataset.monitorId = String(visitor.id);
            const onCampus = visitor.status === "checked_in";
            const icon = element("span", "monitor-row-icon");
            icon.dataset.state = onCampus ? visitor.location_state : "ended";
            if (onCampus && visitor.moving && visitor.heading != null) {
                const svg = arrowSvg();
                svg.style.transform = "rotate(" + visitor.heading + "deg)";
                icon.appendChild(svg);
                icon.classList.add("is-moving");
            }
            const main = element("span", "monitor-row-main");
            main.append(
                element("strong", "", visitor.visitor_full_name || "Visitor"),
                element("small", "", (visitor.office_label || "No destination") + " · " + visitor.registration_id),
            );
            const meta = element("span", "monitor-row-meta");
            if (onCampus) {
                const tone = STATE_TONES[visitor.location_state] || "muted";
                meta.appendChild(element("span", "monitor-badge is-" + tone, stateText(visitor)));
                const arrival = currentArrival(visitor);
                if (arrival) {
                    const badge = element("span", "monitor-badge is-good", "Arrived");
                    badge.title = "Arrived at " + arrival.office_label + " " + formatTime(arrival.at) + ", " + arrivalHow(arrival);
                    meta.appendChild(badge);
                }
                const slot = slotStatus(visitor);
                if (slot && slot.tone !== "info") {
                    meta.appendChild(element("span", "monitor-badge is-" + slot.tone, slot.text));
                }
                meta.appendChild(element("small", "", formatDuration(secondsSince(visitor.checked_in_at)) + " on campus"));
            } else {
                const method = CHECKOUT_LABELS[visitor.checkout_method] || { label: "Visit ended" };
                const tone = visitor.checkout_method === "left_campus" || visitor.checkout_method === "end_of_day" ? "warn" : "muted";
                meta.appendChild(element("span", "monitor-badge is-" + tone, method.label + " " + formatTime(visitor.completed_at)));
                if (!visitor.point_count) {
                    meta.appendChild(element("small", "", "No GPS recorded"));
                }
            }
            row.append(icon, main, meta);
            item.appendChild(row);
            monitorList.appendChild(item);
            if (focusedId && focusedId === row.dataset.monitorId) {
                row.focus();
            }
        });
        const empty = document.getElementById("monitorEmpty");
        empty.hidden = list.length > 0;
        if (!list.length) {
            empty.textContent = monitoringState.query.trim()
                ? "No visitors match your search."
                : (monitoringState.tab === "active"
                    ? "No visitors on campus. Checked-in visitors appear here automatically."
                    : "Nobody has left the campus yet today.");
        }
    }

    function selectTab(tab) {
        monitoringState.tab = tab;
        document.querySelectorAll("[data-monitor-tab]").forEach(function (button) {
            const active = button.getAttribute("data-monitor-tab") === tab;
            button.classList.toggle("is-active", active);
            button.setAttribute("aria-selected", String(active));
            button.tabIndex = active ? 0 : -1;
        });
        renderList();
    }

    function setFollow(on) {
        monitoringState.follow = Boolean(on);
        const button = document.getElementById("monitorFollowBtn");
        button.setAttribute("aria-pressed", String(monitoringState.follow));
        button.classList.toggle("is-active", monitoringState.follow);
        button.querySelector("span").textContent = monitoringState.follow ? "Following" : "Follow";
        if (monitoringState.follow) {
            centerOnSelected();
        }
    }

    /* The visitor panel: small (just the counts), normal (the list) or big. Each device type
       remembers its own last size (browser storage, only a convenience). */
    const PANEL_SIZES = ["peek", "half", "full"];

    function panelStorageKey() {
        return "isatu.security.monitorPanel." + (phoneQuery.matches ? "phone" : "wide");
    }

    function rememberedPanelSize() {
        try {
            const value = window.localStorage.getItem(panelStorageKey());
            return PANEL_SIZES.indexOf(value) !== -1 ? value : "half";
        } catch (error) {
            return "half";
        }
    }

    function setPanelSize(size, options) {
        const settings = options || {};
        if (PANEL_SIZES.indexOf(size) === -1) {
            size = "half";
        }
        monitorPanel.dataset.size = size;
        monitorPanel.style.height = "";
        const smaller = document.getElementById("monitorSmaller");
        const bigger = document.getElementById("monitorBigger");
        smaller.disabled = size === "peek";
        bigger.disabled = size === "full";
        const smallerLabel = size === "full" ? "Make the panel normal size" : "Make the panel small";
        const biggerLabel = size === "peek" ? "Open the visitor list" : "Make the panel big";
        smaller.title = smallerLabel;
        smaller.setAttribute("aria-label", smallerLabel);
        bigger.title = biggerLabel;
        bigger.setAttribute("aria-label", biggerLabel);
        document.getElementById("monitorPanelHeader").title = size === "peek" ? "Tap to open the visitor list" : "";
        if (settings.remember !== false) {
            try {
                window.localStorage.setItem(panelStorageKey(), size);
            } catch (error) {
                // Private windows may refuse storage; the size still applies now.
            }
        }
        window.requestAnimationFrame(function () {
            if (monitoringState.map) {
                monitoringState.map.invalidateSize({ pan: false });
                updateBackToCampus();
            }
        });
    }

    function stepPanelSize(step) {
        const index = PANEL_SIZES.indexOf(monitorPanel.dataset.size);
        setPanelSize(PANEL_SIZES[Math.max(0, Math.min(PANEL_SIZES.length - 1, index + step))]);
    }

    /** Opening a visitor needs room for their details. */
    function ensurePanelOpen() {
        if (monitorPanel.dataset.size === "peek") {
            setPanelSize("half");
        }
    }

    /** On a phone, drag the handle (or the panel's title) up or down; it settles on the nearest size. */
    function enablePanelDrag() {
        let start = null;
        function onMove(event) {
            if (!start) {
                return;
            }
            const shell = document.getElementById("monitorShell");
            const height = Math.max(90, Math.min(shell.clientHeight - 40, start.height + (start.y - event.clientY)));
            if (Math.abs(start.y - event.clientY) > 6) {
                start.moved = true;
                monitorPanel.classList.add("is-dragging");
                monitorPanel.style.height = height + "px";
            }
        }
        function onEnd() {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onEnd);
            window.removeEventListener("pointercancel", onEnd);
            monitorPanel.classList.remove("is-dragging");
            if (!start) {
                return;
            }
            const moved = start.moved;
            start = null;
            if (!moved) {
                monitorPanel.style.height = "";
                return;
            }
            const total = document.getElementById("monitorShell").clientHeight;
            const height = monitorPanel.getBoundingClientRect().height;
            setPanelSize(height < total * 0.3 ? "peek" : height < total * 0.74 ? "half" : "full");
        }
        function onStart(event) {
            if (!phoneQuery.matches || event.button > 0 || event.target.closest("button, a, input")) {
                return;
            }
            start = { y: event.clientY, height: monitorPanel.getBoundingClientRect().height, moved: false };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onEnd);
            window.addEventListener("pointercancel", onEnd);
        }
        document.getElementById("monitorGrab").addEventListener("pointerdown", onStart);
        document.getElementById("monitorPanelHeader").addEventListener("pointerdown", onStart);
    }

    function selectVisitor(id, options) {
        const key = Number(id);
        const changed = monitoringState.selectedId !== key;
        monitoringState.selectedId = key;
        if (changed) {
            setFollow(false);
            monitoringState.trailLayer && monitoringState.trailLayer.clearLayers();
            monitoringState.trail = null;
            const visitor = findVisitor(key);
            if (visitor) {
                selectTab(visitor.status === "checked_in" ? "active" : "finished");
            }
            loadTrail(true, options && options.pan !== false);
        }
        ensurePanelOpen();
        document.getElementById("monitorListView").hidden = true;
        document.getElementById("monitorDetail").hidden = false;
        renderDetail();
        renderList();
        monitoringState.active.forEach(function (visitor) {
            const entry = monitoringState.markers.get(visitor.id);
            if (entry) {
                styleMarker(entry, visitor);
            }
        });
        if (options && options.pan && !changed) {
            centerOnSelected();
        }
    }

    function clearSelection() {
        monitoringState.selectedId = null;
        monitoringState.trail = null;
        setFollow(false);
        if (monitoringState.trailLayer) {
            monitoringState.trailLayer.clearLayers();
        }
        document.getElementById("monitorDetail").hidden = true;
        document.getElementById("monitorListView").hidden = false;
        renderList();
        monitoringState.active.forEach(function (visitor) {
            const entry = monitoringState.markers.get(visitor.id);
            if (entry) {
                styleMarker(entry, visitor);
            }
        });
    }

    function centerOnSelected() {
        const map = monitoringState.map;
        const visitor = findVisitor(monitoringState.selectedId);
        if (!map || !visitor) {
            return;
        }
        if (visitor.status === "checked_in" && visitor.has_location) {
            map.setView([visitor.latitude, visitor.longitude], Math.max(map.getZoom(), 19), { animate: true });
            return;
        }
        const trail = monitoringState.trail;
        if (trail && trail.points.length) {
            map.fitBounds(L.latLngBounds(trail.points.map(function (point) { return [point.lat, point.lng]; })), mapPadding({ maxZoom: 20 }));
        }
    }

    function addFact(host, label, value, className) {
        if (value == null || value === "") {
            return;
        }
        const wrap = element("div", className || "");
        wrap.append(element("dt", "", label), element("dd", "", value));
        host.appendChild(wrap);
    }

    function renderDetail() {
        const visitor = findVisitor(monitoringState.selectedId);
        const detail = document.getElementById("monitorDetail");
        if (!visitor) {
            setText("monitorDetailName", "Loading visitor…");
            setText("monitorDetailMeta", "");
            document.getElementById("monitorDetailChips").replaceChildren();
            document.getElementById("monitorDetailFacts").replaceChildren();
            document.getElementById("monitorDetailStops").hidden = true;
            return;
        }
        const onCampus = visitor.status === "checked_in";
        detail.dataset.state = onCampus ? visitor.location_state : "ended";
        const icon = document.getElementById("monitorDetailIcon");
        icon.replaceChildren();
        icon.dataset.state = onCampus ? visitor.location_state : "ended";
        if (onCampus && visitor.moving && visitor.heading != null) {
            const svg = arrowSvg();
            svg.style.transform = "rotate(" + visitor.heading + "deg)";
            icon.appendChild(svg);
        }
        setText("monitorDetailName", visitor.visitor_full_name || "Visitor");
        setText("monitorDetailMeta", visitor.registration_id + " · " + visitTypeText(visitor));

        const chips = document.getElementById("monitorDetailChips");
        chips.replaceChildren();
        if (onCampus) {
            const tone = STATE_TONES[visitor.location_state] || "muted";
            chips.appendChild(element("span", "monitor-badge is-" + tone, stateText(visitor)));
            const slot = slotStatus(visitor);
            if (slot) {
                chips.appendChild(element("span", "monitor-badge is-" + slot.tone, slot.text));
            }
        } else {
            const tone = visitor.checkout_method === "left_campus" || visitor.checkout_method === "end_of_day" ? "warn" : "muted";
            chips.appendChild(element("span", "monitor-badge is-" + tone, CHECKOUT_PHRASES[visitor.checkout_method] || "Visit ended"));
        }

        const facts = document.getElementById("monitorDetailFacts");
        facts.replaceChildren();
        addFact(facts, "Destination", visitor.office_label);
        addFact(facts, "Purpose", [visitor.purpose, visitor.subject].filter(Boolean).join(" · "));
        // Where the guards let them in, through or out (GATE_TYPES.md).
        const passes = visitor.gate_passes || [];
        const passAt = function (action) {
            const pass = passes.filter(function (item) { return item.action === action; }).pop();
            return pass ? " at the " + pass.gate : "";
        };
        addFact(facts, "Checked in", formatTime(visitor.checked_in_at) + passAt("check_in")
            + (visitor.checked_in_by ? " by " + visitor.checked_in_by : ""));
        const crossings = passes.filter(function (pass) {
            return pass.action === "let_through" || pass.action === "let_in";
        }).map(function (pass) {
            return (pass.action === "let_in" ? "Let in " : "Let through ") + formatTime(pass.at) + " at the " + pass.gate;
        });
        if (crossings.length) {
            addFact(facts, "Gates", crossings.join(" · "));
        }
        if (onCampus) {
            addFact(facts, "On campus", formatDuration(secondsSince(visitor.checked_in_at)), "is-live-count");
            if (visitor.scheduled_start_at && visitor.scheduled_end_at) {
                addFact(facts, "Booked slot", formatTime(visitor.scheduled_start_at) + " – " + formatTime(visitor.scheduled_end_at));
            }
            if (visitor.location_state === "outside") {
                addFact(facts, "Left the boundary", formatTime(visitor.outside_since)
                    + ". The visit ends automatically after " + Math.round((monitoringState.rules.exit_confirm_seconds || 300) / 60) + " minutes outside.");
            } else if (visitor.has_location) {
                addFact(facts, "Last update", formatAgo(visitor.seconds_since_update)
                    + (visitor.accuracy != null ? " · accurate to ±" + Math.round(visitor.accuracy) + " m" : ""), "is-live-age");
            } else if (visitor.location_state === "not_tracked") {
                addFact(facts, "Location", "Not tracked. Registered at the gate without the app"
                    + (visitor.id_type_shown ? " (ID checked: " + visitor.id_type_shown + ")" : "") + ".");
            } else {
                addFact(facts, "Last update", "No position yet. The visitor's phone has not shared GPS since check-in.");
            }
        } else {
            const time = (CHECKOUT_LABELS[visitor.checkout_method] || { label: "Time out" }).label;
            addFact(facts, time, formatTime(visitor.completed_at) + passAt("check_out")
                + (visitor.checked_out_by ? " by " + visitor.checked_out_by : ""));
            const start = parseServerDate(visitor.checked_in_at);
            const end = parseServerDate(visitor.completed_at);
            if (start && end) {
                addFact(facts, "Time on campus", formatDuration((end.getTime() - start.getTime()) / 1000));
            }
        }
        const trail = monitoringState.trail && monitoringState.trail.id === visitor.id ? monitoringState.trail : null;
        if (trail && trail.stats) {
            addFact(facts, "Walked", formatDistance(trail.stats.distance_meters));
        }
        // Arrivals are only what the visitor's phone confirmed; passing near an office is not one.
        const confirmed = {};
        (visitor.arrivals || []).forEach(function (arrival) {
            confirmed[arrival.office_code] = true;
            addFact(facts, "Arrived", arrival.office_label + " at " + formatTime(arrival.at) + ", " + arrivalHow(arrival));
        });
        if (trail && trail.stats) {
            (trail.stats.near_offices || []).forEach(function (near) {
                if (!confirmed[near.office_code]) {
                    addFact(facts, "Passed near", near.office_label + " at " + formatTime(near.at)
                        + " (within " + (monitoringState.rules.near_office_meters || 30) + " m). Arrival not confirmed.");
                }
            });
        }

        const stops = document.getElementById("monitorDetailStops");
        stops.replaceChildren();
        stops.hidden = !(visitor.stops && visitor.stops.length > 1);
        (visitor.stops || []).forEach(function (stop) {
            const item = element("li", "is-" + stop.status);
            item.append(
                element("strong", "", stop.office_label),
                element("span", "", (STOP_LABELS[stop.status] || stop.status) + " · " + formatTime(stop.scheduled_start_at)),
            );
            stops.appendChild(item);
        });

        const note = document.getElementById("monitorTrailNote");
        if (!trail) {
            note.textContent = monitoringState.trailLoading ? "Loading the walked path…" : "";
        } else if (!trail.points.length) {
            note.textContent = onCampus
                ? "No path yet. It appears here as the visitor walks around the campus."
                : "No GPS positions were recorded inside the campus during this visit.";
        } else {
            note.textContent = "The orange line shows where they walked, from the green start"
                + (onCampus ? " to where they are now." : " to the red end point.");
        }

        document.getElementById("monitorFollowBtn").hidden = !(onCampus && visitor.has_location);
        document.getElementById("monitorEndBtn").hidden = !onCampus;
        document.getElementById("monitorCenterBtn").hidden = !((onCampus && visitor.has_location) || (trail && trail.points.length));
    }

    /** Updates the "On campus" and "Last update" counters every second without a reload. */
    function tickDetail() {
        if (monitoringState.selectedId == null || !monitoringVisible()) {
            return;
        }
        const visitor = findVisitor(monitoringState.selectedId);
        if (!visitor || visitor.status !== "checked_in") {
            return;
        }
        const live = document.querySelector("#monitorDetailFacts .is-live-count dd");
        if (live) {
            live.textContent = formatDuration(secondsSince(visitor.checked_in_at));
        }
    }

    function trailBreak(previous, next) {
        if (!previous) {
            return false;
        }
        const step = L.latLng(previous.lat, previous.lng).distanceTo([next.lat, next.lng]);
        const gap = (parseServerDate(next.t) - parseServerDate(previous.t)) / 1000;
        return step > monitoringState.rules.trail_max_step_meters || gap > monitoringState.rules.trail_max_gap_seconds;
    }

    /**
     * Loads the selected visitor's walked path: everything (full) or only new points.
     * A newer request always wins, so switching visitors never shows the wrong path.
     */
    async function loadTrail(full, fit) {
        const id = monitoringState.selectedId;
        if (id == null) {
            return;
        }
        const current = monitoringState.trail && monitoringState.trail.id === id ? monitoringState.trail : null;
        if (!full) {
            if (monitoringState.trailLoading) {
                return;
            }
            if (!current) {
                full = true;
            }
        }
        const afterId = !full && current ? current.lastId : 0;
        const request = ++monitoringState.trailRequest;
        monitoringState.trailLoading = true;
        try {
            const data = await fetchJson("security_visitor_trail.php?" + new URLSearchParams({
                appointment_id: String(id),
                after_id: String(afterId),
            }).toString());
            if (request !== monitoringState.trailRequest || monitoringState.selectedId !== id) {
                return;
            }
            if (!data || !data.success) {
                document.getElementById("monitorTrailNote").textContent = (data && data.message) || "Could not load the walked path.";
                return;
            }
            if (data.rules) {
                monitoringState.rules = Object.assign(monitoringState.rules, data.rules);
            }
            if (afterId === 0 || !current) {
                monitoringState.trail = { id: id, points: data.points || [], lastId: data.last_id || 0, stats: data.stats || null, visitor: data.visitor };
                drawTrail(Boolean(fit));
            } else {
                const added = data.points || [];
                const last = current.points.length ? current.points[current.points.length - 1] : null;
                if (added.length && last && added[0].t < last.t) {
                    // A late offline batch arrived out of order: rebuild the whole path.
                    loadTrail(true, false);
                    return;
                }
                added.forEach(function (point, index) {
                    const previous = index === 0 ? last : added[index - 1];
                    if (point.brk === null) {
                        point.brk = trailBreak(previous, point);
                    }
                    if (!point.brk && previous && current.stats) {
                        current.stats.distance_meters += L.latLng(previous.lat, previous.lng).distanceTo([point.lat, point.lng]);
                    }
                    current.points.push(point);
                });
                current.lastId = data.last_id || current.lastId;
                current.visitor = data.visitor || current.visitor;
                if (added.length) {
                    drawTrail(false);
                }
            }
            renderDetail();
        } catch (error) {
            if (error.message !== "Not authenticated" && request === monitoringState.trailRequest) {
                document.getElementById("monitorTrailNote").textContent = "Could not load the walked path. It will retry automatically.";
            }
        } finally {
            if (request === monitoringState.trailRequest) {
                monitoringState.trailLoading = false;
            }
        }
    }

    function trailIcon(className, svgPath) {
        return L.divIcon({
            className: "monitor-trail-pin " + className,
            html: '<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + svgPath + '"/></svg></span>',
            iconSize: [26, 26],
            iconAnchor: [13, 13],
        });
    }

    function drawTrail(fit) {
        const layer = monitoringState.trailLayer;
        const trail = monitoringState.trail;
        if (!layer) {
            return;
        }
        layer.clearLayers();
        if (!trail || !trail.points.length) {
            if (fit) {
                centerOnSelected();
            }
            return;
        }
        const segments = [];
        let segment = [];
        trail.points.forEach(function (point) {
            if (point.brk && segment.length) {
                segments.push(segment);
                segment = [];
            }
            segment.push(point);
        });
        if (segment.length) {
            segments.push(segment);
        }

        segments.forEach(function (part) {
            const latlngs = part.map(function (point) { return [point.lat, point.lng]; });
            if (latlngs.length < 2) {
                L.circleMarker(latlngs[0], { radius: 4, color: "#ffffff", weight: 2, fillColor: "#f0641c", fillOpacity: 1, interactive: false }).addTo(layer);
                return;
            }
            L.polyline(latlngs, { color: "#ffffff", weight: 9, opacity: 0.92, lineCap: "round", lineJoin: "round", interactive: false }).addTo(layer);
            L.polyline(latlngs, { color: "#f0641c", weight: 5, opacity: 0.96, lineCap: "round", lineJoin: "round", interactive: false }).addTo(layer);

            // Small arrows every ~40 m show which way the visitor walked.
            let travelled = 0;
            let nextArrow = 20;
            for (let index = 1; index < part.length; index += 1) {
                const a = part[index - 1];
                const b = part[index];
                const step = L.latLng(a.lat, a.lng).distanceTo([b.lat, b.lng]);
                while (step > 0 && travelled + step >= nextArrow) {
                    const ratio = (nextArrow - travelled) / step;
                    const at = [a.lat + (b.lat - a.lat) * ratio, a.lng + (b.lng - a.lng) * ratio];
                    L.marker(at, {
                        icon: L.divIcon({
                            className: "monitor-trail-chevron",
                            html: '<svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(' + bearing(a.lat, a.lng, b.lat, b.lng).toFixed(0)
                                + 'deg)"><path d="M6 15l6-6 6 6"/></svg>',
                            iconSize: [16, 16],
                            iconAnchor: [8, 8],
                        }),
                        interactive: false,
                        keyboard: false,
                    }).addTo(layer);
                    nextArrow += 40;
                }
                travelled += step;
            }
        });

        const visitor = trail.visitor || findVisitor(trail.id);
        const first = trail.points[0];
        L.marker([first.lat, first.lng], { icon: trailIcon("is-start", "M5 21V4h11l-2 4 2 4H5"), keyboard: false })
            .bindTooltip("Start · " + formatTime(first.t), { direction: "top", offset: [0, -12] })
            .addTo(layer);
        if (visitor && visitor.status !== "checked_in") {
            const last = trail.points[trail.points.length - 1];
            const label = (CHECKOUT_LABELS[visitor.checkout_method] || { label: "Visit ended" }).label;
            L.marker([last.lat, last.lng], { icon: trailIcon("is-end", "M6 6h12v12H6z"), keyboard: false })
                .bindTooltip(label + " · " + formatTime(visitor.completed_at), { direction: "top", offset: [0, -12] })
                .addTo(layer);
        }
        // Confirmed arrivals from the live list, so a new one appears without reloading the path.
        const live = findVisitor(trail.id) || visitor;
        ((live && live.arrivals) || []).forEach(function (arrival) {
            if (arrival.latitude == null || arrival.longitude == null) {
                return;
            }
            L.marker([arrival.latitude, arrival.longitude], { icon: trailIcon("is-arrival", "M4 21V8l8-5 8 5v13H4Zm6 0v-6h4v6"), keyboard: false })
                .bindTooltip("Arrived at " + arrival.office_label + " · " + formatTime(arrival.at) + ", " + arrivalHow(arrival),
                    { direction: "top", offset: [0, -12] })
                .addTo(layer);
        });

        if (fit && monitoringState.map) {
            const bounds = L.latLngBounds(trail.points.map(function (point) { return [point.lat, point.lng]; }));
            if (visitor && visitor.status === "checked_in" && visitor.has_location) {
                bounds.extend([visitor.latitude, visitor.longitude]);
            }
            monitoringState.map.fitBounds(bounds, mapPadding({ maxZoom: 20 }));
        }
    }

    /** Refreshes the live map. Calls made while a refresh is running share its result. */
    function loadLiveLocations(force) {
        if (!monitoringState.initialized || !monitoringState.map) {
            return Promise.resolve();
        }
        if (!force && (document.hidden || !monitoringVisible())) {
            return Promise.resolve();
        }
        if (!monitoringState.livePromise) {
            monitoringState.livePromise = refreshLiveLocations().finally(function () {
                monitoringState.livePromise = null;
            });
        }
        return monitoringState.livePromise;
    }

    async function refreshLiveLocations() {
        try {
            const data = await fetchJson("security_live_locations.php");
            if (!data || !data.success || !Array.isArray(data.data)) {
                showMessage("securityMapError", (data && data.message) || "Could not load live locations.");
                return;
            }
            showMessage("securityMapError", "");
            syncServerClock(data.server_time);
            if (data.rules) {
                monitoringState.rules = Object.assign(monitoringState.rules, data.rules);
            }
            monitoringState.active = data.data;
            monitoringState.finished = Array.isArray(data.finished) ? data.finished : [];
            renderSummary();
            renderList();
            updateMarkers();
            if (monitoringState.selectedId != null) {
                const visitor = findVisitor(monitoringState.selectedId);
                if (visitor) {
                    // Keep the list behind the card on the right tab ("On campus" / "Left today").
                    const tab = visitor.status === "checked_in" ? "active" : "finished";
                    if (tab !== monitoringState.tab && monitoringState.active.concat(monitoringState.finished).indexOf(visitor) !== -1) {
                        selectTab(tab);
                    }
                }
                renderDetail();
                if (visitor && visitor.status === "checked_in") {
                    loadTrail(false);
                } else if (visitor && monitoringState.trail && monitoringState.trail.visitor
                    && monitoringState.trail.visitor.status === "checked_in") {
                    // The visit just ended: reload once to draw the end point.
                    loadTrail(true, false);
                }
            }
        } catch (error) {
            if (error.message !== "Not authenticated") {
                showMessage("securityMapError", error.message || "Could not update visitor locations.");
            }
        }
    }

    /** Opens the live map focused on one visitor (from the records table). */
    function openOnMap(appointmentId) {
        switchSecurityView("monitoring", { history: "push" });
        loadLiveLocations(true).then(function () {
            selectVisitor(appointmentId, { pan: true });
        });
    }

    /* ---------- Events ---------- */

    // The menu (side menu and bottom bar) and every "open that view" link.
    document.querySelectorAll("[data-security-view]").forEach(function (button) {
        button.addEventListener("click", function () {
            switchSecurityView(button.getAttribute("data-security-view"), { history: "push" });
        });
    });
    document.addEventListener("click", function (event) {
        const link = event.target.closest("[data-go-view]");
        if (!link) {
            return;
        }
        switchSecurityView(link.dataset.goView, { history: "push" });
        if (link.dataset.goTab) {
            selectListTab(link.dataset.goTab);
        }
    });
    window.addEventListener("popstate", function () {
        // Android closes a window itself. Where the page goes back instead, no window stays over the other page.
        document.querySelectorAll("dialog[open]").forEach(function (dialog) { dialog.close(); });
        switchSecurityView(viewFromHash(window.location.hash), { history: "none" });
    });

    /* Overview */

    function openGateRegister() {
        GateRegister.open({
            gate: gateVisitors.gate(),
            onRegistered: function (visit, message) {
                // The confirmation (with the reference to give the visitor) is on Home.
                switchSecurityView("dashboard", { history: "push" });
                showNotice(message, visit.registration_code);
                selectListTab("inside");
                loadSecurityDashboard();
            },
        });
    }

    document.getElementById("sdVisitorsRegister").addEventListener("click", openGateRegister);
    // "1 in Expected", when a search finds the visitor in another tab.
    document.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-sd-show-tab]");
        if (button) {
            selectListTab(button.dataset.sdShowTab);
        }
    });

    document.getElementById("sdRegisterBtn").addEventListener("click", openGateRegister);
    document.getElementById("sdOpenMap").addEventListener("click", function () {
        switchSecurityView("monitoring", { history: "push" });
    });
    document.getElementById("sdNoticeClose").addEventListener("click", function () {
        document.getElementById("sdNotice").hidden = true;
    });

    document.querySelectorAll("[data-sd-tab]").forEach(function (button) {
        button.addEventListener("click", function () {
            selectListTab(button.dataset.sdTab);
        });
    });
    document.querySelector(".sd-tablist").addEventListener("keydown", function (event) {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
            return;
        }
        const tabs = Array.from(document.querySelectorAll(".sd-tab"));
        const index = tabs.findIndex(function (tab) { return tab.dataset.sdTab === overview.tab; });
        const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
        selectListTab(next.dataset.sdTab);
        next.focus();
        event.preventDefault();
    });

    // The Visitors page search filters every tab, All records too.
    document.getElementById("sdListSearch").addEventListener("input", function (event) {
        overview.query = event.target.value;
        dashboardState.query = event.target.value.trim();
        dashboardState.page = 1;
        renderOverview();
        renderVisitors();
    });

    // One handler for every Monitor, End visit, View route and Check in without QR button, on
    // Home and on the Visitors page.
    document.querySelector(".security-main").addEventListener("click", function (event) {
        const button = event.target.closest("button[data-sd-action]");
        if (!button) {
            return;
        }
        const visitor = findOverviewVisitor(button.dataset.id);
        if (!visitor) {
            return;
        }
        const action = button.dataset.sdAction;
        if (action === "monitor" || action === "route") {
            openOnMap(visitor.id);
        } else if (action === "open") {
            gateVisitors.open(visitor.id);
        } else if (action === "end" || action === "let_through" || action === "let_in") {
            gateVisitors.act(action, visitor.id, button);
        } else if (action === "checkin") {
            checkInWithoutQr(visitor, button);
        }
    });

    const findInput = document.getElementById("sdFind");
    findInput.addEventListener("input", renderFind);
    findInput.addEventListener("keydown", function (event) {
        if (event.key === "Escape") {
            closeFind();
        }
    });
    document.addEventListener("click", function (event) {
        if (!event.target.closest(".sd-find") && !event.target.closest("dialog")) {
            document.getElementById("sdFindResults").hidden = true;
        }
    });
    findInput.addEventListener("focus", function () {
        if (findInput.value.trim()) {
            renderFind();
        }
    });
    // "/" jumps to the search, unless the guard is typing somewhere or a dialog is open.
    document.addEventListener("keydown", function (event) {
        if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }
        if (event.target.closest("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")
            || document.getElementById("securityDashboardView").hidden) {
            return;
        }
        event.preventDefault();
        findInput.focus();
    });

    document.getElementById("sdOverrideForm").addEventListener("submit", submitOverride);
    document.querySelectorAll("[data-sd-override-close]").forEach(function (button) {
        button.addEventListener("click", function () {
            pendingOverride = null;
            document.getElementById("sdOverrideDialog").close();
        });
    });

    document.getElementById("securityStatusFilter").addEventListener("change", function (event) {
        dashboardState.status = event.target.value;
        dashboardState.type = "";
        dashboardState.page = 1;
        renderVisitors();
    });
    document.getElementById("securityRefreshBtn").addEventListener("click", loadSecurityDashboard);

    visitorsBody.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-appointment-id]");
        if (!button) {
            return;
        }
        const visitor = dashboardState.visitors.find(function (item) {
            return Number(item.id) === Number(button.dataset.appointmentId);
        });
        if (!visitor) {
            return;
        }
        if (button.dataset.action === "complete") {
            completeVisit(visitor.id, visitor.visitor_full_name, button);
            return;
        }
        if (button.dataset.action === "monitor") {
            openOnMap(visitor.id);
        }
    });

    monitorList.addEventListener("click", function (event) {
        const row = event.target.closest("button[data-monitor-id]");
        if (row) {
            selectVisitor(row.dataset.monitorId, { pan: true });
        }
    });

    document.querySelectorAll("[data-monitor-tab]").forEach(function (button) {
        button.addEventListener("click", function () {
            selectTab(button.getAttribute("data-monitor-tab"));
        });
        button.addEventListener("keydown", function (event) {
            if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                const next = monitoringState.tab === "active" ? "finished" : "active";
                selectTab(next);
                document.querySelector('[data-monitor-tab="' + next + '"]').focus();
                event.preventDefault();
            }
        });
    });

    document.getElementById("monitorSearch").addEventListener("input", function (event) {
        monitoringState.query = event.target.value;
        renderList();
    });

    document.getElementById("monitorBackBtn").addEventListener("click", function () {
        clearSelection();
        const row = monitorList.querySelector("button");
        if (row) {
            row.focus();
        }
    });
    document.getElementById("monitorFollowBtn").addEventListener("click", function () {
        setFollow(!monitoringState.follow);
    });
    document.getElementById("monitorCenterBtn").addEventListener("click", centerOnSelected);
    document.getElementById("monitorEndBtn").addEventListener("click", async function (event) {
        const visitor = findVisitor(monitoringState.selectedId);
        if (visitor) {
            await completeVisit(visitor.id, visitor.visitor_full_name, event.currentTarget);
        }
    });
    document.getElementById("monitorSmaller").addEventListener("click", function () {
        stepPanelSize(-1);
    });
    document.getElementById("monitorBigger").addEventListener("click", function () {
        stepPanelSize(1);
    });
    // The small panel opens with a tap anywhere on it.
    document.getElementById("monitorPanelHeader").addEventListener("click", function (event) {
        if (monitorPanel.dataset.size === "peek" && !event.target.closest("button")) {
            setPanelSize("half");
        }
    });
    document.getElementById("monitorSummary").addEventListener("click", function () {
        if (monitorPanel.dataset.size === "peek") {
            setPanelSize("half");
        }
    });
    enablePanelDrag();
    document.getElementById("mapBackCampus").addEventListener("click", function () {
        fitCampus(true);
    });
    // Turning a tablet, or a window crossing the phone width: that size's panel and map credit.
    phoneQuery.addEventListener("change", function () {
        setPanelSize(rememberedPanelSize(), { remember: false });
        placeAttribution();
    });

    document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && monitoringState.selectedId != null && monitoringVisible()
            && !event.target.closest("input, select, textarea")) {
            clearSelection();
        }
    });

    document.addEventListener("visibilitychange", function () {
        if (!document.hidden) {
            loadSecurityDashboard();
            loadLiveLocations();
        }
    });

    profileButton.addEventListener("click", function () {
        // On a phone the account is on the Menu page, which is easier to tap than a dropdown.
        if (phoneQuery.matches) {
            switchSecurityView("menu", { history: "push" });
            return;
        }
        const willOpen = profileMenu.hidden;
        profileMenu.hidden = !willOpen;
        profileButton.setAttribute("aria-expanded", String(willOpen));
    });
    document.addEventListener("click", function (event) {
        if (!profileMenu.hidden && !profileMenu.contains(event.target) && !profileButton.contains(event.target)) {
            profileMenu.hidden = true;
            profileButton.setAttribute("aria-expanded", "false");
        }
    });

    async function signOut() {
        if (!(await AppDialog.confirm({
            title: "Sign out?",
            message: "You'll need your password to sign in again.",
            confirmLabel: "Sign out",
        }))) {
            return;
        }
        PhoneTrackerAuth.logout().then(function () {
            window.location.href = "login.html";
        });
    }
    document.getElementById("logoutBtn").addEventListener("click", signOut);

    /* Menu page */

    document.getElementById("secMenuRegister").addEventListener("click", openGateRegister);
    document.getElementById("secMenuRefresh").addEventListener("click", async function (event) {
        const button = event.currentTarget;
        button.disabled = true;
        setText("secMenuUpdated", "Refreshing…");
        try {
            await Promise.all([loadSecurityDashboard(), loadLiveLocations(true)]);
        } finally {
            button.disabled = false;
        }
    });
    document.getElementById("secMenuLegend").addEventListener("click", function () {
        switchSecurityView("monitoring", { history: "push" });
        toggleLegend(true);
    });
    document.getElementById("secMenuSignOut").addEventListener("click", signOut);
    // On phones the account button opens this Menu, so Account security lives here too.
    document.getElementById("secMenuAccount").addEventListener("click", function () {
        if (window.PhoneTrackerSecurity) {
            window.PhoneTrackerSecurity.open();
        }
    });

    const role = PhoneTrackerAuth.getRole();
    const displayName = PhoneTrackerAuth.getDisplayName() || PhoneTrackerAuth.getUsername() || "Security Desk";
    setText("securityProfileName", displayName);
    setText("securityProfileUsername", PhoneTrackerAuth.getUsername() || "security");
    setText("securityRoleLabel", role === "admin" ? "Admin" : "Security");
    setText("secMenuName", displayName);
    setText("secMenuUsername", PhoneTrackerAuth.getUsername() || "security");
    setText("secMenuInitials", displayName.split(/\s+/).filter(Boolean).slice(0, 2).map(function (word) {
        return word.charAt(0).toUpperCase();
    }).join("") || "S");
    document.getElementById("securityAdminLink").hidden = role !== "admin";

    setPanelSize(rememberedPanelSize(), { remember: false });
    switchSecurityView(viewFromHash(window.location.hash), { history: "replace" });
    gateVisitors.loadGates().then(loadSecurityDashboard);
    window.setInterval(function () {
        if (!document.hidden) {
            loadSecurityDashboard();
        }
    }, 20000);
    window.setInterval(loadLiveLocations, 5000);
    window.setInterval(tickDetail, 1000);
})();
