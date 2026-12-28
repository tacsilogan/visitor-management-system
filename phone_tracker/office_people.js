/*
 * People to visit (PEOPLE_AND_WALKINS.md): the list visitors choose from when they book, with
 * add, edit, set away and remove, and "Who will meet Ana Reyes?" for one visit. The same screens
 * serve the office's own page (offices.js) and the Admin's office sheet (admin.js); each page
 * lends its sheets, messages and requests:
 *
 *   const people = OfficePeople.create({
 *       office: "IT",            // only the Admin names the office
 *       api: (url, body) => …,   // GET without a body; resolves {success, message, …}
 *       openSheet: (o) => …,     // {title, sub, body, foot}; returns the dialog
 *       closeSheet: (dialog) => …,
 *       toast: (message) => …,
 *       changed: (data) => …,    // after every load and change
 *   });
 *   people.show(host); people.giveVisit(appointmentId);
 */
(function () {
    "use strict";

    const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const NO_ONE = "No one is listed yet. Visitors book the office as a whole.";
    const CHIP = { in: "is-green", later: "is-green", away: "is-amber", off: "" };

    function esc(value) {
        return String(value == null ? "" : value).replace(/[&<>"']/g, function (character) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
        });
    }

    function initials(name) {
        const parts = String(name || "").trim().split(/\s+/);
        return ((parts[0] || "?").charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : "")).toUpperCase();
    }

    function face(name) {
        return '<span class="ppl-face" aria-hidden="true">' + esc(initials(name)) + "</span>";
    }

    function dateOf(text) {
        return new Date(String(text).slice(0, 10) + "T00:00:00");
    }

    function dateText(date) {
        return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
    }

    function dayLabel(date) {
        return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" }).format(date);
    }

    function clock(text) {
        return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(String(text).replace(" ", "T")));
    }

    /** "8:00 AM" for "08:00". */
    function timeLabel(value) {
        const parts = value.split(":").map(Number);
        return (parts[0] % 12 || 12) + ":" + String(parts[1]).padStart(2, "0") + " " + (parts[0] < 12 ? "AM" : "PM");
    }

    function timeOptions(selected) {
        const values = [];
        for (let minutes = 360; minutes <= 1260; minutes += 30) {
            values.push(String(Math.floor(minutes / 60)).padStart(2, "0") + ":" + String(minutes % 60).padStart(2, "0"));
        }
        if (values.indexOf(selected) === -1) {
            values.push(selected);
            values.sort();
        }
        return values.map(function (value) {
            return '<option value="' + value + '"' + (value === selected ? " selected" : "") + ">" + timeLabel(value) + "</option>";
        }).join("");
    }

    function statusChip(person) {
        return '<span class="ofc-chip ' + CHIP[person.status.state] + '">' + esc(person.status.text) + "</span>";
    }

    function awayButton(person) {
        return person.status.state === "away"
            ? '<button class="ofc-btn is-small" type="button" data-ppl-back="' + person.id + '">Mark as back</button>'
            : '<button class="ofc-btn is-small is-quiet" type="button" data-ppl-away="' + person.id + '">Set away</button>';
    }

    function create(options) {
        const self = { people: [], today: dateText(new Date()), lastChange: null, loaded: false };
        let host = null;
        let busy = false;

        function url(query) {
            const parts = options.office ? ["office_code=" + encodeURIComponent(options.office)] : [];
            return "office_people.php" + (query || parts.length ? "?" + parts.concat(query || []).join("&") : "");
        }

        function find(id) {
            return self.people.find(function (person) { return person.id === Number(id); }) || null;
        }

        function take(data) {
            self.people = data.people || [];
            self.today = data.today || self.today;
            self.lastChange = data.last_change || null;
            self.loaded = true;
            draw();
            if (options.changed) {
                options.changed(self);
            }
        }

        async function send(body) {
            return options.api(url().split("?")[0], Object.assign(options.office ? { office_code: options.office } : {}, body));
        }

        /** Sends a change from a sheet's button; the sheet closes when it worked. */
        async function change(dialog, button, body) {
            if (busy) {
                return null;
            }
            busy = true;
            const error = dialog ? dialog.querySelector(".ppl-error") : null;
            if (error) {
                error.hidden = true;
            }
            if (button) {
                button.disabled = true;
            }
            const data = await send(body);
            busy = false;
            if (button) {
                button.disabled = false;
            }
            if (!data || !data.success) {
                const message = (data && data.message) || "Could not save. Please try again.";
                if (error) {
                    error.textContent = message;
                    error.hidden = false;
                    error.scrollIntoView({ block: "nearest" });
                } else {
                    options.toast(message, "error");
                }
                return null;
            }
            if (dialog) {
                options.closeSheet(dialog);
            }
            take(data);
            options.toast(data.message);
            return data;
        }

        function row(person) {
            return '<li class="ppl-row">' + face(person.name) +
                '<div class="ppl-who"><strong>' + esc(person.name) + "</strong><span>" + esc(person.position) + "</span><small>" + esc(person.hours_text) + "</small>" +
                '<span class="ppl-chips">' + statusChip(person) + (person.shown ? "" : '<span class="ofc-chip">Hidden from visitors</span>') + "</span></div>" +
                '<div class="ppl-actions">' + awayButton(person) +
                '<button class="ofc-btn is-small" type="button" data-ppl-edit="' + person.id + '">Edit</button></div></li>';
        }

        function draw() {
            if (!host || !host.isConnected) {
                return;
            }
            if (!self.loaded) {
                host.innerHTML = '<p class="ofc-empty">Loading…</p>';
                return;
            }
            host.innerHTML = '<ul class="ppl-list">' + (self.people.map(row).join("") || '<li class="ofc-empty">' + NO_ONE + "</li>") + "</ul>" +
                (self.lastChange ? '<p class="ofc-note ppl-last">Last change, ' + esc(dayLabel(dateOf(self.lastChange.at)) + ", " + clock(self.lastChange.at)) + ": " +
                    esc(self.lastChange.text) + ".</p>" : "");
        }

        async function load() {
            const data = await options.api(url());
            if (data && data.success) {
                take(data);
            } else if (host && host.isConnected) {
                host.innerHTML = '<p class="ofc-empty">' + esc((data && data.message) || "Could not load the list.") + "</p>";
            }
        }

        function show(element) {
            host = element;
            if (!host.dataset.pplReady) {
                host.dataset.pplReady = "1";
                host.addEventListener("click", onClick);
            }
            draw();
            return load();
        }

        async function onClick(event) {
            const button = event.target.closest("button");
            if (!button) {
                return;
            }
            if (!self.loaded) {
                await load();
            }
            if (button.dataset.pplEdit) {
                openForm(button.dataset.pplEdit);
            } else if (button.dataset.pplAway) {
                openAway(button.dataset.pplAway);
            } else if (button.dataset.pplBack) {
                change(null, button, { action: "back", id: Number(button.dataset.pplBack) });
            }
        }

        /* ---------- Add and edit ---------- */

        function openForm(id) {
            const person = id ? find(id) : null;
            const days = person ? person.days : [1, 2, 3, 4, 5];
            const dialog = options.openSheet({
                title: person ? "Edit " + esc(person.name) : "Add a person to visit",
                sub: "They don't need an account.",
                body: '<div class="ppl-form">' +
                    '<label class="ofc-field"><span>Full name</span><input name="name" maxlength="100" autocomplete="off" placeholder="Example: Elena Marquez" value="' + esc(person ? person.name : "") + '"></label>' +
                    '<label class="ofc-field"><span>Position</span><input name="position" maxlength="100" autocomplete="off" placeholder="Example: Program Coordinator" value="' + esc(person ? person.position : "") + '"></label>' +
                    '<div class="ofc-field"><span id="pplDaysLabel">Days visitors can meet them</span><div class="ppl-days" role="group" aria-labelledby="pplDaysLabel">' +
                    DAYS.map(function (label, index) {
                        const on = days.indexOf(index + 1) !== -1;
                        return '<button type="button" data-ppl-day="' + (index + 1) + '" aria-pressed="' + on + '">' + label + "</button>";
                    }).join("") + "</div></div>" +
                    '<div class="ppl-two"><label class="ofc-field"><span>From</span><select name="start_time">' + timeOptions(person ? person.start_time : "08:00") + "</select></label>" +
                    '<label class="ofc-field"><span>To</span><select name="end_time">' + timeOptions(person ? person.end_time : "17:00") + "</select></label></div>" +
                    '<label class="ppl-check"><input type="checkbox" name="shown"' + (!person || person.shown ? " checked" : "") + "><span>Visitors can choose this person</span></label>" +
                    '<label class="ppl-check"><input type="checkbox" name="agreed"' + (person ? " checked" : "") + "><span>They agreed to have their name and position shown to visitors</span></label>" +
                    '<p class="admin-message is-error ppl-error" role="alert" hidden></p></div>',
                foot: (person ? '<button class="ofc-btn is-decline ppl-remove" type="button" data-ppl-remove>Remove</button>' : "") +
                    '<button class="ofc-btn is-quiet" type="button" data-close-sheet>Cancel</button>' +
                    '<button class="ofc-btn is-primary" type="button" data-ppl-save>' + (person ? "Save changes" : "Add person") + "</button>",
            });
            const field = function (name) { return dialog.querySelector('[name="' + name + '"]'); };
            dialog.addEventListener("click", async function (event) {
                const button = event.target.closest("button");
                if (!button) {
                    return;
                }
                if (button.dataset.pplDay) {
                    button.setAttribute("aria-pressed", String(button.getAttribute("aria-pressed") !== "true"));
                } else if ("pplSave" in button.dataset) {
                    change(dialog, button, {
                        action: "save",
                        id: person ? person.id : 0,
                        name: field("name").value,
                        position: field("position").value,
                        days: Array.from(dialog.querySelectorAll('[data-ppl-day][aria-pressed="true"]')).map(function (day) { return Number(day.dataset.pplDay); }),
                        start_time: field("start_time").value,
                        end_time: field("end_time").value,
                        shown: field("shown").checked,
                        agreed: field("agreed").checked,
                    });
                } else if ("pplRemove" in button.dataset) {
                    const count = person.visits.length;
                    if (await AppDialog.confirm({
                        title: "Remove " + person.name + "?",
                        message: "Visitors won't see them any more. Past visits keep the name." + (count
                            ? "\n\n" + count + (count === 1 ? " booked visit goes" : " booked visits go") + " to anyone in the office at the same time, and " + (count === 1 ? "the visitor is" : "the visitors are") + " told."
                            : ""),
                        confirmLabel: "Remove person",
                        cancelLabel: "Keep",
                        danger: true,
                    })) {
                        change(dialog, button, { action: "remove", id: person.id });
                    }
                }
            });
            if (!person) {
                field("name").focus();
            }
        }

        /* ---------- Away ---------- */

        function openAway(id) {
            const person = find(id);
            if (!person) {
                return;
            }
            const today = dateOf(self.today);
            const choices = [];
            for (let offset = 0; choices.length < 6; offset += 1) {
                const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
                if (offset === 0 || person.days.indexOf(date.getDay() || 7) !== -1) {
                    choices.push(dateText(date));
                }
            }
            let through = choices[0];
            const last = new Date(today.getFullYear(), today.getMonth() + 11, today.getDate());
            const dialog = options.openSheet({
                title: "Set " + esc(person.name) + " away",
                sub: "Visitors can't choose a time with them on these days.",
                body: '<div class="ppl-form"><div class="ofc-field"><span id="pplAwayLabel">Away through</span><div class="ppl-days" role="group" aria-labelledby="pplAwayLabel">' +
                    choices.map(function (value, index) {
                        return '<button type="button" data-ppl-through="' + value + '" aria-pressed="' + (index === 0) + '">' + (index === 0 ? "Today only" : dayLabel(dateOf(value))) + "</button>";
                    }).join("") + "</div></div>" +
                    '<label class="ofc-field"><span>Or another day</span><input type="date" name="through" min="' + self.today + '" max="' + dateText(last) + '"></label>' +
                    '<div data-ppl-clash aria-live="polite"></div><p class="admin-message is-error ppl-error" role="alert" hidden></p></div>',
                foot: '<button class="ofc-btn is-quiet" type="button" data-close-sheet>Cancel</button><button class="ofc-btn is-primary" type="button" data-ppl-away-save>Set away</button>',
            });
            const drawClash = function () {
                const visits = person.visits.filter(function (visit) { return visit.starts_at.slice(0, 10) <= through; });
                dialog.querySelector("[data-ppl-clash]").innerHTML = visits.length
                    ? '<div class="ofc-banner is-amber"><span><b>' + visits.length + (visits.length === 1 ? " visit falls" : " visits fall") + " on these days</b><br>" +
                        visits.slice(0, 6).map(function (visit) { return esc(visit.visitor + ", " + dayLabel(dateOf(visit.starts_at)) + ", " + clock(visit.starts_at)); }).join("<br>") +
                        (visits.length > 6 ? "<br>and " + (visits.length - 6) + " more" : "") +
                        "<br>They stay booked. Give each visit to someone else or offer another time.</span></div>"
                    : '<p class="ofc-banner is-green"><span>No booked visits on these days.</span></p>';
            };
            const pick = function (value) {
                through = value;
                dialog.querySelectorAll("[data-ppl-through]").forEach(function (button) {
                    button.setAttribute("aria-pressed", String(button.dataset.pplThrough === value));
                });
                drawClash();
            };
            const other = dialog.querySelector('[name="through"]');
            other.addEventListener("change", function () {
                if (other.value) {
                    pick(other.value);
                }
            });
            dialog.addEventListener("click", function (event) {
                const button = event.target.closest("button");
                if (!button) {
                    return;
                }
                if (button.dataset.pplThrough) {
                    other.value = "";
                    pick(button.dataset.pplThrough);
                } else if ("pplAwaySave" in button.dataset) {
                    change(dialog, button, { action: "away", id: person.id, through: through });
                }
            });
            drawClash();
        }

        /* ---------- Who meets a visitor ---------- */

        async function giveVisit(appointmentId, done) {
            const data = await options.api(url("appointment_id=" + Number(appointmentId)));
            if (!data || !data.success) {
                options.toast((data && data.message) || "Could not open the list.", "error");
                return;
            }
            const now = data.person ? data.person.id : null;
            let chosen = now;
            const option = function (id, name, note, free) {
                return '<li><button class="ppl-pick" type="button" data-ppl-pick="' + (id === null ? "" : id) + '" aria-pressed="' + (id === chosen) + '"' + (free ? "" : " disabled") + ">" +
                    (id === null ? '<span class="ppl-face is-any" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20"/><circle cx="9.5" cy="7.5" r="3.5"/><path d="M17 11a3 3 0 1 0 0-6M21 20v-1.5a4 4 0 0 0-3-3.9"/></svg></span>' : face(name)) +
                    "<span><strong>" + esc(name) + "</strong><small>" + esc(note) + "</small></span></button></li>";
            };
            const when = data.visit_type === "walk_in" ? "Walk-in today" : dayLabel(dateOf(data.scheduled_start_at)) + ", " + clock(data.scheduled_start_at);
            const dialog = options.openSheet({
                title: "Who will meet " + esc(data.visitor) + "?",
                sub: esc(when) + ". The visitor is told if this changes.",
                body: '<ul class="ppl-picks">' + data.options.map(function (person) {
                    return option(person.id, person.name, (person.chosen ? "Chosen now" : person.position) + ". " + person.why, person.free || person.chosen);
                }).join("") + option(null, "Anyone in the office", now === null ? "Chosen now" : "No one in particular", true) + "</ul>" +
                    '<p class="admin-message is-error ppl-error" role="alert" hidden></p>',
                foot: '<button class="ofc-btn is-quiet" type="button" data-close-sheet>Cancel</button><button class="ofc-btn is-primary" type="button" data-ppl-give disabled>Save</button>',
            });
            dialog.addEventListener("click", async function (event) {
                const button = event.target.closest("button");
                if (!button) {
                    return;
                }
                if ("pplPick" in button.dataset) {
                    chosen = button.dataset.pplPick === "" ? null : Number(button.dataset.pplPick);
                    dialog.querySelectorAll("[data-ppl-pick]").forEach(function (item) { item.setAttribute("aria-pressed", String(item === button)); });
                    dialog.querySelector("[data-ppl-give]").disabled = chosen === now;
                } else if ("pplGive" in button.dataset) {
                    const saved = await change(dialog, button, { action: "give_visit", appointment_id: Number(appointmentId), person_id: chosen });
                    if (saved && done) {
                        done(saved);
                    }
                }
            });
        }

        self.show = show;
        self.load = load;
        self.add = function () { openForm(null); };
        self.away = openAway;
        self.back = function (id, button) { change(null, button, { action: "back", id: Number(id) }); };
        self.giveVisit = giveVisit;
        self.click = onClick;
        return self;
    }

    window.OfficePeople = { create: create, face: face, initials: initials, statusChip: statusChip, awayButton: awayButton };
})();
