/*
 * One visit, many offices (ONE_VISIT.md): the guard's side of the visitors who are inside, without
 * a scan. Used by the Security dashboard (dashboard.js), which lends its lists:
 *
 *   const gateVisitors = GateVisitors.create({
 *       api: (url, body) => …,   // GET without a body; resolves {success, message, …}, never rejects
 *       find: (id) => visitor,   // from security_dashboard.php, or null when they have left
 *       reload: () => …,         // reads the lists again
 *       monitor: (id) => …,      // opens the live map
 *   });
 *
 * It keeps the gate the guard stands at (the same choice as on the Scan page), shows a visitor in
 * a window, and does what the guard can do: let through, let in, out for now, add an office, end.
 */
(function () {
    "use strict";

    const GATE_KEY = "isatu.scanGate";
    const ICON = {
        x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
        plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
        map: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-4.5 7-12a7 7 0 1 0-14 0c0 7.5 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
    };

    function esc(value) {
        return String(value == null ? "" : value).replace(/[&<>"']/g, function (character) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
        });
    }

    function clock(text) {
        return text ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(String(text).replace(" ", "T"))) : "";
    }

    /** "the CCI IT Office", but "CEA" as it is. */
    function theOffice(name) {
        return /\b(office|hub|center|centre|library)$/i.test(name) ? "the " + name : name;
    }

    function capital(text) {
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    /** What the guard does next for someone, by their group (visit_inside_for_guard()). */
    const NEXT = {
        crossing: ["let_through", "Let through"],
        coming: ["let_in", "Let in"],
        out: ["let_in", "Let in"],
        free: ["end", "End visit"],
        inside: ["end", "End visit"],
    };

    const GROUPS = [
        ["crossing", "Going to the other site"],
        ["coming", "On the way to this gate"],
        ["out", "Out for now"],
        ["free", "No office left"],
        ["inside", "Inside"],
    ];

    function create(options) {
        const picker = document.getElementById("sdGatePicker");
        const select = document.getElementById("sdGateSelect");
        const hint = document.getElementById("sdGateHint");
        let gates = [];
        let open = null;
        let toastTimer = 0;

        /* ---------- The gate this guard stands at ---------- */

        function gate() {
            return select.value;
        }

        function savedGate() {
            try {
                return window.localStorage.getItem(GATE_KEY) || "";
            } catch (error) {
                return "";
            }
        }

        function showGate() {
            const missing = !select.value;
            picker.classList.toggle("is-unset", missing);
            hint.textContent = missing ? "Choose it to let visitors through to the other site." : "";
            hint.hidden = !missing;
        }

        /** Resolves when the gates are known, so the first list is already for this gate. */
        async function loadGates() {
            const data = await options.api("campus_map.php");
            gates = (data && data.success && data.campus && data.campus.gates) || [];
            picker.hidden = !gates.length;
            select.replaceChildren(new Option("Choose your gate", ""));
            gates.forEach(function (item) {
                select.appendChild(new Option(item.name, item.name));
            });
            const saved = savedGate();
            select.value = gates.some(function (item) { return item.name === saved; }) ? saved : "";
            showGate();
        }

        select.addEventListener("change", function () {
            try {
                window.localStorage.setItem(GATE_KEY, select.value);
            } catch (error) {
                // Private browsing: the choice lasts until the page closes.
            }
            showGate();
            if (message.dataset.state === "error") {
                hideToast();
            }
            options.reload();
        });

        /* ---------- Messages ---------- */

        const message = document.createElement("div");
        message.className = "office-toast gv-toast";
        message.id = "gateToast";
        message.setAttribute("role", "status");
        message.hidden = true;
        document.body.appendChild(message);

        function hideToast() {
            try {
                message.hidePopover();
            } catch (error) {
                // It wasn't showing, or the browser has no popovers.
            }
            message.hidden = true;
        }

        /** A short message above everything, also above an open window, with Undo when there is one. */
        function toast(text, isError, undoId) {
            const popover = typeof message.showPopover === "function";
            message.innerHTML = "<span>" + esc(text) + "</span>" + (undoId ? '<button type="button" data-undo="' + Number(undoId) + '">Undo</button>' : "");
            message.dataset.state = isError ? "error" : "success";
            message.hidden = false;
            if (popover) {
                message.setAttribute("popover", "manual");
                hideToast();
                message.hidden = false;
                message.showPopover();
            }
            window.clearTimeout(toastTimer);
            toastTimer = window.setTimeout(hideToast, undoId ? 9000 : isError ? 6000 : 4500);
        }

        message.addEventListener("click", function (event) {
            const button = event.target.closest("button[data-undo]");
            if (button) {
                send({ action: "undo", undo_id: Number(button.dataset.undo) }, button);
            }
        });

        /* ---------- What the guard can do ---------- */

        async function send(body, button) {
            if (button) {
                button.disabled = true;
            }
            const data = await options.api("inside_visits.php", Object.assign({ gate: gate() }, body));
            if (button) {
                button.disabled = false;
            }
            const done = Boolean(data && data.success);
            if (done && body.action !== "undo") {
                close();
            }
            toast((data && data.message) || "Could not reach the server.", !done, done ? data.undo_id : null);
            await options.reload();
            return done;
        }

        /** What is lost when the visit ends now. */
        function endText(visitor) {
            const place = visitor.place || {};
            if (place.later) {
                return "The " + clock(place.later.at) + " visit at " + theOffice(place.later.office_label) + " will be cancelled.";
            }
            if (place.next) {
                return "They haven't been to " + theOffice(place.next.office_label) + " yet.";
            }
            return visitor.registration_source === "gate"
                ? "Make sure they are leaving. Visitors without the app check out this way."
                : "Make sure they are leaving. Visitors with the app can also show their pass.";
        }

        /** One of the actions above on a visitor. Ending asks first, except from the window of someone with no office left. */
        async function act(action, id, button) {
            const visitor = options.find(id);
            if (!visitor) {
                return false;
            }
            const group = (visitor.place || {}).group;
            if ((action === "let_through" || (action === "let_in" && group !== "out")) && !gate()) {
                close();
                toast("Choose the gate you're at first.", true);
                options.showGate();
                select.focus();
                return false;
            }
            if (action === "end" && !(group === "free" && open)
                && !(await AppDialog.confirm({
                    title: "End the visit of " + (visitor.visitor_full_name || "this visitor") + "?",
                    message: endText(visitor),
                    confirmLabel: "End visit",
                }))) {
                return false;
            }
            return send({ action: action, id: Number(visitor.id) }, button);
        }

        /* ---------- The window of one visitor ---------- */

        /** [title, text, main action or null, small link or null] */
        function status(place) {
            const goingHome = ["end", "Going home, end the visit"];
            const next = place.next;
            if (place.group === "out") {
                return ["Welcome back", "Look at the ID, then let them in. Nothing to fill in.", ["let_in", "Let in"], ["end", "Not coming in, end the visit"]];
            }
            if (place.group === "coming") {
                return ["Coming to this site", capital("to " + theOffice(next.office_label)) + "." + (place.let_through_at ? " Let through at " + clock(place.let_through_at) + "." : ""), ["let_in", "Let in"], goingHome];
            }
            if (place.between) {
                return ["Between the two sites", "Let through at " + clock(place.let_through_at) + ", to " + theOffice(next.office_label) + ".", null, goingHome];
            }
            if (next && place.site && place.to_site && place.site !== place.to_site) {
                return ["Going to the other site", capital(theOffice(next.office_label)) + " is at the " + place.to_site + ". The visit goes on.",
                    place.group === "crossing" ? ["let_through", "Let through"] : null, goingHome];
            }
            if (place.later) {
                return ["Still has a " + clock(place.later.at) + " visit", capital(theOffice(place.later.office_label)) + (place.later.waiting ? ", waiting for their answer." : ".") + " Coming back for it?",
                    ["out_for_now", "Out for now, keep the visit"], goingHome];
            }
            return ["On campus", next ? "Still on the way to an office." : place.at_office ? "At an office now." : "No office left. Going home?", ["end", "End the visit"], null];
        }

        function draw() {
            const visitor = options.find(open.id);
            const place = visitor && visitor.place;
            // Kept as it is while nothing changed, so a refresh doesn't take the focus away.
            const key = JSON.stringify(place || null);
            if (key === open.key) {
                return;
            }
            open.key = key;
            const body = open.dialog.querySelector(".sno-body");
            const foot = open.dialog.querySelector(".sno-foot");
            if (!place) {
                body.innerHTML = '<div class="gv-state"><strong>Visit ended</strong><span>' + esc(open.name) + " is not inside any more.</span></div>";
                foot.hidden = true;
                return;
            }
            const now = status(place);
            const people = (place.with || []).map(function (person) { return person.name + (person.adult ? "" : " (under 18)"); });
            const facts = [
                place.number,
                "Came in " + clock(place.checked_in_at) + (visitor.id_type_shown ? ", " + visitor.id_type_shown : visitor.no_id_shown ? ", no ID shown" : ""),
                people.length ? "With " + people.join(", ") : "",
                place.app ? "" : "Without the app",
            ];
            body.innerHTML = '<div class="gv-facts">' + facts.filter(Boolean).map(function (fact) { return "<span>" + esc(fact) + "</span>"; }).join("") + "</div>" +
                '<div class="gv-state" role="status"><strong>' + esc(now[0]) + "</strong><span>" + esc(now[1]) + "</span></div>" +
                '<ul class="gv-stops" aria-label="Offices of this visit">' + (place.stops || []).map(function (stop) {
                    return '<li class="is-' + esc(stop.state) + '"><strong>' + esc(stop.office_label) + "</strong><small>" + esc([stop.person, stop.line].filter(Boolean).join(" · ")) + "</small></li>";
                }).join("") + "</ul>" +
                (place.group === "out" ? "" : '<div class="gv-more"><button type="button" data-gv="add">' + ICON.plus + "Add an office</button>" +
                    (visitor.location_state !== "not_tracked" ? '<button type="button" data-gv="map">' + ICON.map + "Show on the map</button>" : "") + "</div>");
            foot.hidden = !now[2] && !now[3];
            foot.innerHTML = (now[2] ? '<button class="sno-main" type="button" data-gv="' + now[2][0] + '">' + esc(now[2][1]) + "</button>" : "") +
                (now[3] ? '<button class="gv-end" type="button" data-gv="' + now[3][0] + '">' + esc(now[3][1]) + "</button>" : "");
        }

        function close() {
            if (open) {
                open.dialog.close();
            }
        }

        function show(id) {
            const visitor = options.find(id);
            if (!visitor || !visitor.place) {
                return;
            }
            close();
            const dialog = document.createElement("dialog");
            dialog.className = "sno gv";
            dialog.id = "gateVisitorDialog";
            dialog.setAttribute("aria-labelledby", "gateVisitorTitle");
            dialog.innerHTML = '<header class="sno-head"><h2 id="gateVisitorTitle" tabindex="-1">' + esc(visitor.visitor_full_name) + '</h2><button class="sno-x" type="button" data-gv="close" aria-label="Close">' + ICON.x + "</button></header>" +
                '<div class="sno-body"></div><footer class="sno-foot"></footer>';
            open = { id: Number(visitor.id), name: visitor.visitor_full_name, dialog: dialog, key: "" };
            document.body.appendChild(dialog);
            dialog.addEventListener("close", function () {
                dialog.remove();
                if (open && open.dialog === dialog) {
                    open = null;
                }
            });
            dialog.addEventListener("click", function (event) {
                if (event.target === dialog) {
                    dialog.close();
                    return;
                }
                const button = event.target.closest("button[data-gv]");
                if (!button) {
                    return;
                }
                const what = button.dataset.gv;
                if (what === "close") {
                    dialog.close();
                } else if (what === "map") {
                    dialog.close();
                    options.monitor(id);
                } else if (what === "add") {
                    addOffice(id);
                } else {
                    act(what, id, button);
                }
            });
            draw();
            dialog.showModal();
            dialog.querySelector("h2").focus();
        }

        function addOffice(id) {
            const visitor = options.find(id);
            if (!visitor) {
                return;
            }
            close();
            window.SendOn.open({
                id: Number(visitor.id),
                name: visitor.visitor_full_name,
                api: options.api,
                show: function (dialog) { dialog.showModal(); },
                close: function (dialog) { dialog.close(); },
                done: function (answer) {
                    toast(answer.message, false, answer.undo_id);
                    options.reload();
                },
            });
        }

        return {
            gate: gate,
            loadGates: loadGates,
            open: show,
            act: act,
            toast: toast,
            /** Call it after the lists were read again. */
            refresh: function () {
                if (open) {
                    draw();
                }
            },
        };
    }

    window.GateVisitors = { create: create, NEXT: NEXT, GROUPS: GROUPS };
})();
