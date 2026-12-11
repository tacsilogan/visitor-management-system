// Admin › Campus map › an office's directions inside the building (step 3 on its page, in
// campus_setup.js; INDOOR_DIRECTIONS.md): its building, floor and room, a description for visitors,
// and the steps from the building door to the office door. The form takes the map's place; the
// panel beside it shows what is done and a phone with what the visitor will see. Nothing reaches
// visitors until Save directions. Photos are shrunk here, because the server has no image library,
// and they are sent together with the save, so an abandoned edit leaves nothing on the server.
(function () {
    "use strict";

    const core = window.CampusSetup.core;
    const S = core.S;
    const el = core.el;
    const esc = core.esc;
    const plural = core.plural;

    const MAX_STEPS = 8;
    const GOOD_STEP_TEXT = 100;
    const MAX_STEP_TEXT = 140;
    const MAX_MESSAGE = 160;
    const PHOTO_LONGEST_SIDE = 1280;
    const PHOTO_MAX_BYTES = 450 * 1024;
    const FLOORS = ["Ground floor", "2nd floor", "3rd floor", "4th floor", "5th floor"];
    const QUICK_LABELS = ["Enter", "Stairs up", "Stairs down", "Elevator", "Turn left", "Turn right", "Go straight", "Office door"];

    const svg = function (path) {
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
    };
    // The visitor app's own icons, for the same phone preview.
    const ICON = {
        up: svg("M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z"),
        down: svg("M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z"),
        remove: svg("M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"),
        camera: svg("M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2 7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z"),
        volume: svg("M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"),
        back: svg("M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"),
        building: svg("M17 11V3H7v4H3v14h8v-4h2v4h8V11h-4zM7 19H5v-2h2v2zm0-4H5v-2h2v2zm0-4H5V9h2v2zm4 4H9v-2h2v2zm0-4H9V9h2v2zm0-4H9V5h2v2zm4 8h-2v-2h2v2zm0-4h-2V9h2v2zm0-4h-2V5h2v2zm4 12h-2v-2h2v2zm0-4h-2v-2h2v2z"),
        check: svg("M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"),
        nav: svg("M12 2 4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"),
    };

    const I = {
        loaded: false,
        loading: false,
        error: "",
        // Every department's saved directions: code -> { building, floor, room, visitor_message, steps: [{ text, photo }] }.
        saved: {},
        // The office being edited, and its draft: steps are { text, photo, shown, blob }.
        code: null,
        draft: null,
        dirty: false,
        saving: false,
        selected: 0,
        preview: "near",
        message: "",
        messageError: false,
        // The form is drawn again only when its shape changes (a step added, a photo chosen), so typing keeps its place.
        version: 0,
        drawn: -1,
        speaking: false,
    };

    function blank() {
        return { building: "", floor: "", room: "", visitor_message: "", steps: [] };
    }

    function hasWhere(directions) {
        return Boolean(directions.building && directions.floor);
    }

    function isReady(directions) {
        return hasWhere(directions) && Boolean(directions.visitor_message || directions.steps.length);
    }

    function started(directions) {
        return Boolean(directions && (directions.building || directions.floor || directions.room || directions.visitor_message || directions.steps.length));
    }

    function officeName(code) {
        return core.officeName(code);
    }

    /* ---------- Loading ---------- */

    async function load() {
        if (I.loading) {
            return;
        }
        I.loading = true;
        I.error = "";
        try {
            const response = await fetch("admin_office_directions.php", { credentials: "same-origin", cache: "no-store" });
            const data = await response.json();
            if (!data || !data.success) {
                throw new Error((data && data.message) || "The directions could not be loaded.");
            }
            I.saved = data.directions || {};
            I.loaded = true;
        } catch (error) {
            I.error = error.message && error.message.indexOf("JSON") === -1 ? error.message : "The directions could not be loaded. Check the connection, then try again.";
        }
        I.loading = false;
        if (S.screen !== "inside") {
            core.render();
        }
    }

    /* ---------- Step 3 on an office's page ---------- */

    function insideStep(code) {
        if (!I.loaded) {
            return {
                active: false,
                chip: '<span class="ofc-chip">' + (I.error ? "Not loaded" : "Loading…") + "</span>",
                body: I.error ? '<p class="ce-error" role="alert">' + esc(I.error) + '</p><div class="ce-inline"><button class="ce-textbtn" type="button" data-act="inside-retry">Try again</button></div>' : "",
            };
        }
        const directions = I.saved[code];
        if (directions && isReady(directions)) {
            return {
                active: false,
                chip: '<span class="ofc-chip is-green">' + (directions.steps.length ? "Written" : "Description only") + "</span>",
                body: '<p class="ce-step-note"><b>' + esc([directions.building, directions.floor, directions.room].filter(Boolean).join(" · ")) + "</b></p>"
                    + (directions.visitor_message ? '<p class="ce-quote">' + esc(directions.visitor_message) + "</p>" : "")
                    + '<p class="ce-step-note">' + (directions.steps.length
                        ? plural(directions.steps.length, "step", "steps") + " from the door"
                        : "No steps: visitors get the description, then “Are you at the office now?”") + "</p>"
                    + '<div class="ce-inline"><button class="ce-textbtn" type="button" data-act="inside-open">Edit directions</button></div>',
            };
        }
        if (started(directions)) {
            return {
                active: false,
                chip: '<span class="ofc-chip is-amber">Not finished</span>',
                body: '<p class="ce-step-note">' + esc([directions.building, directions.floor].filter(Boolean).join(" · ") || "Started")
                    + (hasWhere(directions) ? ". Add a description or steps." : ". Add the building and floor.") + "</p>"
                    + '<div class="ce-actions"><button class="ofc-btn is-small" type="button" data-act="inside-open">' + core.ICON.doorBtn + "Continue</button></div>",
            };
        }
        return {
            active: false,
            chip: '<span class="ofc-chip">Not written</span>',
            body: '<div class="ce-actions"><button class="ofc-btn is-small" type="button" data-act="inside-open">' + core.ICON.doorBtn + "Write directions</button></div>",
        };
    }

    /* ---------- The draft ---------- */

    async function open(code) {
        const saved = I.saved[code] || blank();
        I.code = code;
        I.dirty = false;
        I.selected = 0;
        I.preview = "near";
        I.message = "";
        I.messageError = false;
        I.draft = {
            building: saved.building,
            floor: saved.floor,
            room: saved.room,
            visitor_message: saved.visitor_message,
            steps: saved.steps.map(function (step) {
                return { text: step.text, photo: step.photo, shown: step.photo, blob: null };
            }),
        };
        I.version += 1;
        // A route still being drawn may keep the admin where they are.
        if (!(await core.go("inside", code))) {
            I.draft = null;
        }
    }

    /** Drops the draft (after Cancel, or after it was saved). */
    function close() {
        I.draft = null;
        I.dirty = false;
        I.message = "";
        stopSpeaking();
    }

    function markChanged() {
        I.dirty = true;
        I.message = "";
        refresh();
    }

    /** What the visitor app would show now, with this draft. */
    function previewData() {
        return {
            office: officeName(I.code),
            building: I.draft.building.trim(),
            floor: I.draft.floor,
            room: I.draft.room.trim(),
            message: I.draft.visitor_message.trim(),
            steps: I.draft.steps,
        };
    }

    /** The first draft of a sentence for a quick-add button, from the fields above. */
    function quickSteps() {
        const draft = I.draft;
        const building = draft.building.trim();
        const floor = draft.floor || "next floor";
        const room = draft.room.trim();
        return [
            "Enter through the main door" + (building ? " of " + building : "") + ".",
            "Take the stairs up to the " + floor + ".",
            "Take the stairs down to the " + floor + ".",
            "Take the elevator to the " + floor + ".",
            "Turn left.",
            "Turn right.",
            "Walk straight ahead.",
            (room || "The office") + " is the door with the " + officeName(I.code) + " sign.",
        ];
    }

    /* ---------- The phone preview: the same screens the app shows ---------- */

    function statusBar(onMap) {
        return '<div class="inside-statusbar' + (onMap ? " on-map" : "") + '"><span>2:14</span></div>';
    }

    function nearScreen(data) {
        const title = data.floor ? esc(data.office) + " is on the " + esc(data.floor) : esc(data.office);
        const where = [data.building, data.room].filter(Boolean).join(", ");
        return '<div class="inside-mapbg"><img src="assets/images/inside-preview-map.svg" alt=""></div>' + statusBar(true)
            + '<div class="inside-banner"><span class="inside-banner-arrow">' + ICON.nav + "</span><strong>"
            + esc(data.building || data.office) + " is just ahead</strong></div>"
            + '<div class="inside-sheet"><span class="inside-handle"></span>'
            + '<div class="inside-sheet-head"><span class="inside-iconbox">' + ICON.building + "</span><div><strong>" + title + "</strong>"
            + (where ? "<span>" + esc(where) + "</span>" : "") + "</div></div>"
            + (data.message ? '<p class="inside-phone-message">' + esc(data.message) + "</p>" : "")
            + '<p class="inside-phone-question">' + (data.steps.length ? "Are you at the building now?" : "Are you at " + esc(data.office) + " now?") + "</p>"
            + '<span class="inside-phone-button">Yes, I\'m here</span><span class="inside-phone-text">Not yet</span></div>';
    }

    function stepScreen(data, index) {
        const step = data.steps[index];
        const last = index === data.steps.length - 1;
        const segments = data.steps.map(function (unused, position) {
            return "<i" + (position <= index ? ' class="on"' : "") + "></i>";
        }).join("");
        return statusBar(false)
            + '<div class="inside-appbar"><span class="inside-appbar-back">' + ICON.back + "</span><strong>To " + esc(data.office) + "</strong>"
            + '<span class="inside-appbar-voice">' + ICON.volume + "</span></div>"
            + '<div class="inside-stepbody"><div class="inside-stepmeta"><span>Step ' + (index + 1) + " of " + data.steps.length + "</span>"
            + '<span class="inside-segments">' + segments + "</span></div>"
            + (step.shown ? '<div class="inside-stepphoto"><img src="' + esc(step.shown) + '" alt=""></div>' : "")
            + '<p class="inside-steptext">' + esc(step.text) + "</p>"
            + '<span class="inside-phone-hear">' + ICON.volume + "Hear again</span></div>"
            + '<div class="inside-stepfoot">' + (last ? '<p class="inside-phone-question">Are you at ' + esc(data.office) + " now?</p>" : "")
            + '<div class="inside-steplinks"><span>I can\'t find it</span>' + (last ? "" : '<span class="is-quiet">I\'m already there</span>') + "</div>"
            + '<div class="inside-stepbuttons"><span class="inside-phone-outline">Back</span>'
            + (last ? '<span class="inside-phone-button is-green">' + ICON.check + "Yes, I'm here</span>" : '<span class="inside-phone-button">Next</span>')
            + "</div></div>";
    }

    function phoneHtml() {
        const data = previewData();
        if (!data.steps.length) {
            I.preview = "near";
        }
        I.selected = Math.min(I.selected, Math.max(0, data.steps.length - 1));
        return '<div class="inside-phone"><div class="inside-phone-screen">'
            + (I.preview === "near" ? nearScreen(data) : stepScreen(data, I.selected))
            + "</div></div>";
    }

    function checklistHtml() {
        const draft = I.draft;
        const items = [
            ["Pin", Boolean(S.pins[I.code])],
            ["Route", Number(core.status(I.code).route) > 0],
            ["Floor", hasWhere({ building: draft.building.trim(), floor: draft.floor })],
            ["Description", Boolean(draft.visitor_message.trim())],
            ["Steps" + (draft.steps.length ? " (" + draft.steps.length + ")" : ""), draft.steps.length > 0],
        ];
        return '<ul class="inside-check">' + items.map(function (item) {
            return '<li class="' + (item[1] ? "is-done" : "") + '"><i>' + (item[1] ? "✓" : "") + "</i>" + esc(item[0]) + "</li>";
        }).join("") + "</ul>";
    }

    function stateLabel() {
        const draft = I.draft;
        const ready = isReady({ building: draft.building.trim(), floor: draft.floor, visitor_message: draft.visitor_message.trim(), steps: draft.steps });
        if (ready && draft.steps.length) {
            return ["Ready for visitors", "inside-state is-ready"];
        }
        return ready ? ["Ready, description only", "inside-state is-part"] : ["Not set up yet", "inside-state"];
    }

    /** The parts that follow the typing: what is done, the phone, the state, the save note. */
    function refresh() {
        if (S.screen !== "inside" || !I.draft) {
            return;
        }
        const check = el("ceInCheck");
        if (check) {
            check.innerHTML = checklistHtml();
        }
        const phone = el("cePhone");
        if (phone) {
            phone.innerHTML = phoneHtml();
        }
        const label = el("ceInState");
        if (label) {
            const state = stateLabel();
            label.textContent = state[0];
            label.className = state[1];
        }
        const near = el("ceSegNear");
        const steps = el("ceSegSteps");
        if (near && steps) {
            steps.disabled = !I.draft.steps.length;
            near.classList.toggle("is-on", I.preview === "near");
            steps.classList.toggle("is-on", I.preview === "steps");
            near.setAttribute("aria-pressed", String(I.preview === "near"));
            steps.setAttribute("aria-pressed", String(I.preview === "steps"));
        }
        const savedNote = el("ceInSaved");
        if (savedNote) {
            savedNote.textContent = I.saving ? "Saving…" : (I.dirty ? "Not saved" : "");
        }
        const note = el("ceInNote");
        if (note) {
            note.hidden = !directoryNote() || hasWhere({ building: I.draft.building.trim(), floor: I.draft.floor });
        }
        const message = el("ceInMsg");
        if (message) {
            message.textContent = I.message;
            message.hidden = !I.message;
            message.className = "admin-message" + (I.message ? (I.messageError ? " is-error" : " is-success") : "");
        }
        document.querySelectorAll("#ceInSteps .inside-step").forEach(function (row, position) {
            row.classList.toggle("is-on", position === I.selected && I.preview === "steps");
        });
    }

    function select(index, preview) {
        I.selected = index;
        if (preview) {
            I.preview = preview;
        }
        refresh();
    }

    /* ---------- The panel beside the form ---------- */

    function panelHtml() {
        if (!I.draft) {
            return "";
        }
        return '<header class="ce-ph"><button class="ce-back" type="button" data-act="inside-cancel">' + core.ICON.back + esc(officeName(I.code)) + "</button>"
            + "<h2>Inside the building</h2>"
            + "<p>Nothing reaches visitors until you press Save directions.</p></header>"
            + '<div id="ceInCheck">' + checklistHtml() + "</div>"
            + '<div class="campus-setup-panel ce-preview"><h3 class="ce-gh">What the visitor sees</h3>'
            + '<div class="inside-seg" role="group" aria-label="Which screen to preview">'
            + '<button type="button" id="ceSegNear" data-seg="near" class="' + (I.preview === "near" ? "is-on" : "") + '" aria-pressed="' + (I.preview === "near") + '">Near the building</button>'
            + '<button type="button" id="ceSegSteps" data-seg="steps" class="' + (I.preview === "steps" ? "is-on" : "") + '" aria-pressed="' + (I.preview === "steps") + '"' + (I.draft.steps.length ? "" : " disabled") + ">Steps</button></div>"
            + '<div id="cePhone">' + phoneHtml() + "</div>"
            + '<button class="inside-hear" type="button" data-act="inside-hear">' + ICON.volume + "Hear it read aloud</button></div>";
    }

    /* ---------- The form, over the map ---------- */

    function directoryNote() {
        const item = core.office(I.code);
        return item && item.location ? item.location : "";
    }

    function stepCountText(count) {
        return (count > GOOD_STEP_TEXT ? "A bit long to hear aloud: " : "") + count + "/" + GOOD_STEP_TEXT;
    }

    function stepRow(step, index) {
        const count = step.text.length;
        const total = I.draft.steps.length;
        return '<li class="inside-step' + (index === I.selected && I.preview === "steps" ? " is-on" : "") + '" data-index="' + index + '">'
            + '<span class="inside-step-n">' + (index + 1) + "</span>"
            + '<label class="inside-photo' + (step.shown ? " has-photo" : "") + '">'
            + (step.shown ? '<img src="' + esc(step.shown) + '" alt="Photo for step ' + (index + 1) + '">' : "")
            + "<span>" + (step.shown ? "Change photo" : ICON.camera + "Add photo") + "</span>"
            + '<input type="file" accept="image/*" data-photo="' + index + '" aria-label="Photo for step ' + (index + 1) + '"></label>'
            + '<div class="inside-step-copy"><textarea rows="2" maxlength="' + MAX_STEP_TEXT + '" data-step="' + index + '" aria-label="What to do in step ' + (index + 1) + '">' + esc(step.text) + "</textarea>"
            + '<div class="inside-step-under">'
            + (step.shown ? '<button class="inside-step-photo-remove" type="button" data-step-act="remove-photo">Remove photo</button>' : "<span></span>")
            + '<span class="inside-step-count' + (count > GOOD_STEP_TEXT ? " is-long" : "") + '">' + stepCountText(count) + "</span></div></div>"
            + '<div class="inside-step-tools">'
            + '<button type="button" data-step-act="up" aria-label="Move step ' + (index + 1) + ' up"' + (index === 0 ? " disabled" : "") + ">" + ICON.up + "</button>"
            + '<button type="button" data-step-act="down" aria-label="Move step ' + (index + 1) + ' down"' + (index === total - 1 ? " disabled" : "") + ">" + ICON.down + "</button>"
            + '<button class="is-remove" type="button" data-step-act="remove" aria-label="Remove step ' + (index + 1) + '">' + ICON.remove + "</button></div></li>";
    }

    function formHtml() {
        const draft = I.draft;
        const state = stateLabel();
        const buildings = Array.from(new Set(Object.keys(I.saved).map(function (code) { return I.saved[code].building; }).filter(Boolean)));
        const floors = FLOORS.slice();
        if (draft.floor && floors.indexOf(draft.floor) === -1) {
            floors.push(draft.floor);
        }
        // Another department's saved steps, to start from.
        const copyable = Object.keys(I.saved).filter(function (code) {
            return code !== I.code && I.saved[code].steps.length > 0;
        });
        const note = directoryNote();
        return '<article class="analytics-card inside-editor">'
            + '<div class="inside-head"><h2 id="ceInTitle">' + esc(officeName(I.code)) + '</h2><span class="' + state[1] + '" id="ceInState">' + state[0] + "</span></div>"
            + "<h3>Where it is</h3>"
            + '<div class="inside-where">'
            + '<label><span>Building</span><input type="text" id="ceInBuilding" list="ceInBuildings" maxlength="60" placeholder="e.g. CCI Building" autocomplete="off" value="' + esc(draft.building) + '">'
            + '<datalist id="ceInBuildings">' + buildings.map(function (name) { return '<option value="' + esc(name) + '">'; }).join("") + "</datalist></label>"
            + '<label><span>Floor</span><select id="ceInFloor"><option value="">Choose</option>'
            + floors.map(function (floor) { return '<option value="' + esc(floor) + '"' + (floor === draft.floor ? " selected" : "") + ">" + esc(floor) + "</option>"; }).join("") + "</select></label>"
            + '<label><span>Room <small>(optional)</small></span><input type="text" id="ceInRoom" maxlength="30" placeholder="e.g. Room 201" autocomplete="off" value="' + esc(draft.room) + '"></label>'
            + "</div>"
            // A location typed in the Department Directory, to copy into these fields.
            + '<p class="inside-help inside-directory-note" id="ceInNote"' + (note && !hasWhere(draft) ? "" : " hidden") + ">The Department Directory says: " + esc(note) + "</p>"
            + "<h3>Description for visitors</h3>"
            + '<p class="inside-help">Shown and read aloud when they reach the building. Say anything they should know before going in.</p>'
            + '<textarea id="ceInMessage" rows="2" maxlength="' + MAX_MESSAGE + '" aria-label="Description for visitors" placeholder="e.g. Take the stairs near the main door. Show your pass when you reach our office.">' + esc(draft.visitor_message) + "</textarea>"
            + '<p class="inside-count" id="ceInCount">' + draft.visitor_message.length + "/" + MAX_MESSAGE + "</p>"
            + '<div class="inside-steps-head"><h3>Steps inside the building <small>(optional)</small></h3>'
            + '<label class="inside-copy">Copy from <select id="ceInCopy"' + (copyable.length ? "" : " disabled") + '><option value="">Another department</option>'
            + copyable.map(function (code) {
                return '<option value="' + esc(code) + '">' + esc(officeName(code)) + " (" + plural(I.saved[code].steps.length, "step", "steps") + ")</option>";
            }).join("") + "</select></label></div>"
            + '<p class="inside-help">Start at the building door and end at the office door. Write what a first-time visitor would need, one short sentence per step. Hold the phone sideways for photos.</p>'
            + '<ol class="inside-steps" id="ceInSteps">' + draft.steps.map(stepRow).join("") + "</ol>"
            + (draft.steps.length ? "" : '<p class="inside-empty">No steps yet. Visitors will see only the description, then the question "Are you at the office now?"</p>')
            + '<div class="inside-add" aria-label="Add a step"><span>Add a step</span><div>'
            + QUICK_LABELS.map(function (label, index) {
                return '<button type="button" data-quick="' + index + '"' + (draft.steps.length >= MAX_STEPS ? " disabled" : "") + ">" + label + "</button>";
            }).join("") + "</div></div>"
            + '<p class="admin-message" id="ceInMsg" role="status" hidden></p>'
            + '<div class="inside-foot"><span class="inside-saved" id="ceInSaved" role="status">' + (I.dirty ? "Not saved" : "") + "</span>"
            + '<button class="ofc-btn is-quiet" type="button" data-act="inside-cancel">Cancel</button>'
            + '<button class="admin-primary-button" type="button" data-act="inside-save"' + (I.saving ? " disabled" : "") + ">Save directions</button></div>"
            + "</article>";
    }

    /** Shows the form over the map while an office's directions are open, and hides it after. */
    function stage() {
        const host = el("ceInside");
        const editing = S.screen === "inside" && Boolean(I.draft);
        el("ceStage").classList.toggle("is-inside", editing);
        if (!editing) {
            if (!host.hidden) {
                host.hidden = true;
                host.innerHTML = "";
                I.drawn = -1;
                stopSpeaking();
            }
            return;
        }
        if (I.drawn !== I.version || host.hidden) {
            const scroll = host.scrollTop;
            host.innerHTML = formHtml();
            host.hidden = false;
            host.scrollTop = scroll;
            I.drawn = I.version;
        }
        refresh();
    }

    /** The form changed shape: draw it again, keeping its scroll position. */
    function redrawForm() {
        I.version += 1;
        stage();
    }

    /* ---------- Photos ---------- */

    /** A photo no larger than the phone needs, without its hidden location data. */
    async function shrinkPhoto(file) {
        let picture;
        try {
            picture = await createImageBitmap(file);
        } catch (error) {
            throw new Error("This picture could not be read. Use a JPG or PNG photo.");
        }
        const scale = Math.min(1, PHOTO_LONGEST_SIDE / Math.max(picture.width, picture.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(picture.width * scale));
        canvas.height = Math.max(1, Math.round(picture.height * scale));
        canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
        if (picture.close) {
            picture.close();
        }
        let blob = null;
        for (const quality of [0.82, 0.7, 0.58]) {
            blob = await new Promise(function (resolve) { canvas.toBlob(resolve, "image/jpeg", quality); });
            if (blob && blob.size <= PHOTO_MAX_BYTES) {
                break;
            }
        }
        if (!blob) {
            throw new Error("This picture could not be read. Use a JPG or PNG photo.");
        }
        return blob;
    }

    /* ---------- Hearing it ---------- */

    /** The same words the app speaks near the building. */
    function nearVoice(data) {
        const parts = [];
        if (data.building) {
            parts.push(data.building + " is just ahead.");
        }
        parts.push(data.office + (data.floor ? " is on the " + data.floor : "") + (data.room ? ", " + data.room : "") + ".");
        if (data.message) {
            parts.push(data.message);
        }
        return parts.join(" ");
    }

    function hear() {
        if (!window.speechSynthesis) {
            I.message = "This browser cannot read aloud. The phone will.";
            I.messageError = true;
            refresh();
            return;
        }
        const data = previewData();
        const step = data.steps[I.selected];
        const line = new SpeechSynthesisUtterance(I.preview === "near" || !step ? nearVoice(data) : step.text);
        line.lang = "en-US";
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(line);
        I.speaking = true;
    }

    function stopSpeaking() {
        if (I.speaking && window.speechSynthesis) {
            window.speechSynthesis.cancel();
        }
        I.speaking = false;
    }

    /* ---------- Saving ---------- */

    async function save() {
        if (I.saving || !I.draft) {
            return;
        }
        const draft = I.draft;
        const empty = draft.steps.findIndex(function (step) { return !step.text.trim(); });
        if (empty !== -1) {
            I.message = "Write what to do in step " + (empty + 1) + ", or remove the step.";
            I.messageError = true;
            select(empty, "steps");
            const area = document.querySelector('#ceInSteps textarea[data-step="' + empty + '"]');
            if (area) {
                area.focus();
            }
            return;
        }
        I.saving = true;
        I.message = "";
        const button = document.querySelector('#ceInside [data-act="inside-save"]');
        if (button) {
            button.disabled = true;
        }
        refresh();
        const form = new FormData();
        form.append("office_code", I.code);
        let photoCount = 0;
        const steps = draft.steps.map(function (step) {
            if (!step.blob) {
                return { text: step.text, photo: step.photo };
            }
            form.append("photo_" + photoCount, step.blob, "step.jpg");
            return { text: step.text, new_photo: photoCount++ };
        });
        form.append("payload", JSON.stringify({
            building: draft.building,
            floor: draft.floor,
            room: draft.room,
            visitor_message: draft.visitor_message,
            steps: steps,
        }));
        let data = null;
        try {
            const response = await fetch("admin_office_directions.php", { method: "POST", credentials: "same-origin", body: form });
            data = await response.json();
        } catch (error) {
            data = { success: false, message: "Could not reach the server. Your changes are still here; try Save again." };
        }
        I.saving = false;
        if (button) {
            button.disabled = false;
        }
        if (!data || !data.success) {
            I.message = (data && data.message) || "Could not save the directions.";
            I.messageError = true;
            refresh();
            core.toast(I.message, "error");
            return;
        }
        const code = I.code;
        I.saved[code] = data.directions;
        close();
        await core.go("office", code);
        core.toast(data.message || "Directions saved.");
        // The Department Directory shows the location these directions set, and the checklist counts them.
        document.dispatchEvent(new CustomEvent("departments:updated"));
        document.dispatchEvent(new CustomEvent("campus:updated"));
    }

    async function confirmLeave() {
        return AppDialog.confirm({
            title: "Leave without saving?",
            message: "Your changes to the directions for " + officeName(I.code) + " are not kept.",
            confirmLabel: "Leave",
            cancelLabel: "Keep editing",
            danger: true,
        });
    }

    async function cancel() {
        if (!I.draft) {
            return;
        }
        if (I.dirty && !(await confirmLeave())) {
            return;
        }
        const code = I.code;
        close();
        core.go("office", code);
    }

    /* ---------- Typing and clicking in the form ---------- */

    async function copySteps(fromCode) {
        const from = I.saved[fromCode];
        if (!from || !I.draft) {
            return;
        }
        const name = officeName(fromCode);
        if (I.draft.steps.length && !(await AppDialog.confirm({
            title: "Replace the steps here?",
            message: from.steps.length === 1
                ? "The 1 step from " + name + " takes their place."
                : "The " + from.steps.length + " steps from " + name + " take their place.",
            confirmLabel: "Replace steps",
        }))) {
            return;
        }
        I.draft.steps = from.steps.map(function (step) {
            return { text: step.text, photo: step.photo, shown: step.photo, blob: null };
        });
        I.selected = 0;
        I.preview = "steps";
        I.dirty = true;
        redrawForm();
        I.message = "Copied " + plural(from.steps.length, "step", "steps") + " from " + name + ". Change what's different, then save.";
        I.messageError = false;
        refresh();
    }

    async function stepAction(button) {
        const row = button.closest(".inside-step");
        if (!row || !I.draft) {
            return;
        }
        const index = Number(row.dataset.index);
        const steps = I.draft.steps;
        const act = button.dataset.stepAct;
        if (act === "remove") {
            const text = steps[index].text.trim();
            if (text && !(await AppDialog.confirm({
                title: "Remove step " + (index + 1) + "?",
                message: "“" + (text.length > 140 ? text.slice(0, 140).trim() + "…" : text) + "”",
                confirmLabel: "Remove step",
                danger: true,
            }))) {
                return;
            }
            steps.splice(index, 1);
            I.selected = Math.max(0, index - 1);
        } else if (act === "remove-photo") {
            steps[index].photo = "";
            steps[index].shown = "";
            steps[index].blob = null;
            I.selected = index;
        } else {
            const target = act === "up" ? index - 1 : index + 1;
            if (target < 0 || target >= steps.length) {
                return;
            }
            const moved = steps.splice(index, 1)[0];
            steps.splice(target, 0, moved);
            I.selected = target;
        }
        I.preview = steps.length ? "steps" : "near";
        I.dirty = true;
        redrawForm();
        // The moved step's button keeps the focus, so it can be moved again from the keyboard.
        if (act === "up" || act === "down") {
            const again = document.querySelector('#ceInSteps .inside-step[data-index="' + I.selected + '"] [data-step-act="' + act + '"]');
            if (again && !again.disabled) {
                again.focus();
            }
        }
    }

    function addQuickStep(index) {
        if (!I.draft || I.draft.steps.length >= MAX_STEPS) {
            return;
        }
        I.draft.steps.push({ text: quickSteps()[index], photo: "", shown: "", blob: null });
        I.selected = I.draft.steps.length - 1;
        I.preview = "steps";
        I.dirty = true;
        redrawForm();
        const area = document.querySelector('#ceInSteps textarea[data-step="' + I.selected + '"]');
        if (area) {
            area.focus();
            area.setSelectionRange(area.value.length, area.value.length);
        }
    }

    async function choosePhoto(input) {
        const index = Number(input.dataset.photo);
        const file = input.files && input.files[0];
        if (!file || !I.draft || !I.draft.steps[index]) {
            return;
        }
        const step = I.draft.steps[index];
        try {
            step.blob = await shrinkPhoto(file);
            step.shown = URL.createObjectURL(step.blob);
            step.photo = "";
            I.message = "";
        } catch (error) {
            I.message = error.message;
            I.messageError = true;
            refresh();
            return;
        }
        I.selected = index;
        I.preview = "steps";
        I.dirty = true;
        redrawForm();
    }

    CampusSetup.register({
        screens: {
            inside: panelHtml,
        },
        actions: {
            "inside-open": function () {
                if (!S.code) {
                    return;
                }
                if (!I.loaded) {
                    core.toast(I.error || "The directions are still loading.", "error");
                    return;
                }
                open(S.code);
            },
            "inside-cancel": cancel,
            "inside-save": save,
            "inside-hear": hear,
            "inside-retry": function () {
                load().then(function () { core.render(); });
            },
        },
        click: function (target) {
            if (!I.draft) {
                return;
            }
            if (target.dataset.seg) {
                I.preview = target.dataset.seg;
                refresh();
            } else if (target.dataset.quick !== undefined) {
                addQuickStep(Number(target.dataset.quick));
            } else if (target.dataset.stepAct) {
                stepAction(target);
            }
        },
        input: function (target) {
            if (!I.draft || S.screen !== "inside") {
                return;
            }
            const fields = { ceInBuilding: "building", ceInRoom: "room", ceInMessage: "visitor_message" };
            if (fields[target.id]) {
                I.draft[fields[target.id]] = target.value;
                if (target.id === "ceInMessage") {
                    el("ceInCount").textContent = target.value.length + "/" + MAX_MESSAGE;
                }
                I.preview = "near";
                markChanged();
            } else if (target.dataset.step !== undefined) {
                const index = Number(target.dataset.step);
                I.draft.steps[index].text = target.value;
                const count = target.closest(".inside-step").querySelector(".inside-step-count");
                count.textContent = stepCountText(target.value.length);
                count.classList.toggle("is-long", target.value.length > GOOD_STEP_TEXT);
                I.selected = index;
                I.preview = "steps";
                markChanged();
            }
        },
        change: function (target) {
            if (!I.draft || S.screen !== "inside") {
                return;
            }
            if (target.id === "ceInFloor") {
                I.draft.floor = target.value;
                I.preview = "near";
                markChanged();
            } else if (target.id === "ceInCopy") {
                const code = target.value;
                target.value = "";
                copySteps(code);
            } else if (target.dataset.photo !== undefined) {
                choosePhoto(target);
            }
        },
        stage: stage,
        // Asked before any move between screens, including the move that opens the form.
        canLeave: async function () {
            if (!I.draft || S.screen !== "inside") {
                return true;
            }
            if (I.dirty && !(await confirmLeave())) {
                return false;
            }
            close();
            return true;
        },
        insideReady: function (code) {
            return I.loaded && Boolean(I.saved[code]) && isReady(I.saved[code]);
        },
        insideStep: insideStep,
        start: load,
        reload: function () {
            if (!I.draft) {
                load();
            }
        },
    });

    // A click on a step (not on its buttons) shows that step on the phone; so does typing in it.
    el("ceInside").addEventListener("click", function (event) {
        const row = event.target.closest(".inside-step");
        if (row && I.draft && !event.target.closest("button, input, label")) {
            select(Number(row.dataset.index), "steps");
        }
    });
    el("ceInside").addEventListener("focusin", function (event) {
        if (event.target.dataset && event.target.dataset.step !== undefined && I.draft) {
            select(Number(event.target.dataset.step), "steps");
        }
    });
    window.addEventListener("beforeunload", function (event) {
        if (I.dirty) {
            event.preventDefault();
            event.returnValue = "";
        }
    });
})();
