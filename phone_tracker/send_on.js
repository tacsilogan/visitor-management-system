/*
 * One visit, many offices (ONE_VISIT.md): the box where an office, or the guard, sends someone who
 * is inside to another office. No new pass and no other scan. Used by the office's page
 * (offices.js) and the guard's Visitors page (gate_visitors.js); each page lends its requests:
 *
 *   SendOn.open({
 *       id: 12, name: "Juan Dela Cruz",
 *       api: (url, body) => …,      // GET without a body; resolves {success, message, …}
 *       show: (dialog) => …,        // opens the dialog the page's way
 *       close: (dialog) => …,
 *       done: (answer) => …,        // {message, undo_id}
 *   });
 */
(function () {
    "use strict";

    const ICON = {
        x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
        find: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
        chev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
        go: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
        wait: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20"/><circle cx="9.5" cy="7.5" r="3.5"/><path d="M17 11a3 3 0 1 0 0-6M21 20v-1.5a4 4 0 0 0-3-3.9"/></svg>',
        later: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    };

    function esc(value) {
        return String(value == null ? "" : value).replace(/[&<>"']/g, function (character) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character];
        });
    }

    function clock(text) {
        return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(String(text).replace(" ", "T")));
    }

    function firstName(name) {
        return String(name || "").trim().split(/\s+/)[0] || "the visitor";
    }

    /** "the CCI IT Office", but "CEA" as it is. */
    function theOffice(name) {
        return /\b(office|hub|center|centre|library)$/i.test(name) ? "the " + name : name;
    }

    function open(options) {
        const first = firstName(options.name);
        const dialog = document.createElement("dialog");
        dialog.className = "sno";
        dialog.id = "sendOnDialog";
        dialog.setAttribute("aria-labelledby", "sendOnTitle");
        dialog.innerHTML = '<header class="sno-head"><h2 id="sendOnTitle" tabindex="-1"></h2><button class="sno-x" type="button" data-sno-close aria-label="Close">' + ICON.x + "</button></header>" +
            '<div class="sno-body"></div><footer class="sno-foot" hidden></footer>';
        const title = dialog.querySelector("h2");
        const body = dialog.querySelector(".sno-body");
        const foot = dialog.querySelector(".sno-foot");
        let offices = null;
        let query = "";
        let office = null;
        let answer = null;
        let how = "";
        let start = "";
        let note = "";

        function showOffices() {
            office = null;
            foot.hidden = true;
            title.textContent = "Send " + first + " to which office?";
            body.innerHTML = '<label class="sno-find">' + ICON.find + '<span class="sr-only">Search an office</span><input type="search" placeholder="Search an office" autocomplete="off" value="' + esc(query) + '"></label>' +
                '<div class="sno-offices" aria-live="polite"></div>';
            drawOffices();
        }

        function drawOffices() {
            const host = body.querySelector(".sno-offices");
            if (!host) {
                return;
            }
            if (!offices) {
                host.innerHTML = '<p class="sno-empty">Loading…</p>';
                return;
            }
            const wanted = query.trim().toLowerCase();
            const letters = {};
            offices.forEach(function (item) {
                if (item.name.toLowerCase().indexOf(wanted) === -1) {
                    return;
                }
                const letter = item.name.charAt(0).toUpperCase();
                (letters[letter] = letters[letter] || []).push(item);
            });
            host.innerHTML = Object.keys(letters).sort().map(function (letter) {
                return '<p class="sno-letter">' + esc(letter) + '</p><ul class="sno-list">' + letters[letter].map(function (item) {
                    return '<li><button type="button" data-sno-office="' + esc(item.code) + '"' + (item.can_add ? "" : " disabled") + "><span><strong>" + esc(item.name) + "</strong>" +
                        '<small class="is-' + esc(item.kind) + '">' + esc(item.line) + "</small>" +
                        (item.past_gate ? "<small>At the " + esc(item.site) + ", past the gate</small>" : "") + "</span>" + (item.can_add ? ICON.chev : "") + "</button></li>";
                }).join("") + "</ul>";
            }).join("") || '<p class="sno-empty">No office found.</p>';
        }

        function showChoices() {
            title.textContent = first + " to " + theOffice(office.name);
            if (!answer) {
                foot.hidden = true;
                body.innerHTML = '<p class="sno-empty">Loading…</p>';
                return;
            }
            const times = answer.later_times || [];
            body.innerHTML = '<button class="sno-link" type="button" data-sno-back>Change the office</button>' +
                (answer.other_site ? '<p class="sno-note">This office is at the ' + esc(answer.other_site) + ". The guards will see the name and let them through.</p>" : "") +
                (answer.blocked ? '<p class="sno-note is-amber">' + esc(answer.blocked) + "</p>" : "") +
                '<div class="sno-choices" role="group" aria-label="When">' + answer.choices.map(function (choice) {
                    return '<button type="button" data-sno-how="' + choice.how + '" aria-pressed="' + (choice.how === how) + '"><i>' + ICON[choice.how] + "</i><span><strong>" + esc(choice.title) + "</strong><small>" +
                        esc(choice.note) + "</small></span></button>";
                }).join("") + "</div>" +
                (how === "later" ? '<div class="sno-times" role="group" aria-label="Time today">' + times.map(function (slot) {
                    return '<button type="button" data-sno-time="' + esc(slot.start) + '" aria-pressed="' + (slot.start === start) + '"' +
                        (slot.free ? "" : ' disabled title="' + esc(slot.why || "Taken") + '"') + ">" + esc(clock(slot.start)) + "</button>";
                }).join("") + "</div>" : "") +
                (answer.choices.length ? '<label class="sno-field"><span>What for? (optional)</span><input name="note" maxlength="150" autocomplete="off" value="' + esc(note) + '"></label>' : "") +
                '<p class="sno-error" role="alert" hidden></p>';
            foot.hidden = !answer.choices.length;
            foot.innerHTML = '<button class="sno-main" type="button" data-sno-send' + (how && (how !== "later" || start) ? "" : " disabled") + ">" +
                (how === "later" ? "Ask the office" : "Send " + esc(first)) + "</button>";
        }

        function fail(message) {
            const host = body.querySelector(".sno-error");
            if (host) {
                host.textContent = message;
                host.hidden = false;
                host.scrollIntoView({ block: "nearest" });
            } else {
                body.innerHTML = '<p class="sno-empty">' + esc(message) + "</p>";
            }
        }

        async function loadChoices() {
            const code = office.code;
            const data = await options.api("inside_visits.php?id=" + Number(options.id) + "&office_code=" + encodeURIComponent(code));
            if (!office || office.code !== code) {
                return;
            }
            if (!data || !data.success) {
                fail((data && data.message) || "Could not reach the server.");
                return;
            }
            answer = data;
            const possible = data.choices.map(function (choice) { return choice.how; });
            how = possible.indexOf(how) !== -1 ? how : possible.length === 1 || possible[0] === "go" ? possible[0] : "";
            if (!(data.later_times || []).some(function (slot) { return slot.free && slot.start === start; })) {
                start = "";
            }
            showChoices();
        }

        async function send(button) {
            button.disabled = true;
            const data = await options.api("inside_visits.php", { action: "send", id: Number(options.id), office_code: office.code, how: how, start: start, note: note.trim() });
            if (data && data.success) {
                options.close(dialog);
                options.done(data);
                return;
            }
            const message = (data && data.message) || "Could not reach the server.";
            // The times may have changed since the box was opened.
            await loadChoices();
            fail(message);
        }

        body.addEventListener("input", function (event) {
            if (event.target.name === "note") {
                note = event.target.value;
            } else {
                query = event.target.value;
                drawOffices();
            }
        });
        dialog.addEventListener("click", function (event) {
            const button = event.target.closest("button");
            if (!button) {
                return;
            }
            if ("snoClose" in button.dataset) {
                options.close(dialog);
            } else if ("snoBack" in button.dataset) {
                showOffices();
                body.querySelector("input").focus();
            } else if (button.dataset.snoOffice) {
                office = offices.find(function (item) { return item.code === button.dataset.snoOffice; });
                answer = null;
                how = "";
                start = "";
                showChoices();
                title.focus();
                loadChoices();
            } else if (button.dataset.snoHow) {
                how = button.dataset.snoHow;
                showChoices();
                body.querySelector('[data-sno-how="' + how + '"]').focus();
            } else if (button.dataset.snoTime) {
                start = button.dataset.snoTime;
                showChoices();
                body.querySelector('[data-sno-time="' + start + '"]').focus();
            } else if ("snoSend" in button.dataset) {
                send(button);
            }
        });

        document.body.appendChild(dialog);
        dialog.addEventListener("close", function () { dialog.remove(); });
        showOffices();
        options.show(dialog);
        title.focus();
        options.api("inside_visits.php?id=" + Number(options.id)).then(function (data) {
            if (!data || !data.success) {
                fail((data && data.message) || "Could not reach the server.");
                return;
            }
            offices = data.offices;
            drawOffices();
        });
        return dialog;
    }

    window.SendOn = { open: open, firstName: firstName };
})();
