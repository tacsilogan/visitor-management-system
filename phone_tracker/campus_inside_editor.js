// Admin › Campus map › an office's directions inside the building (step 3 on its page, in
// campus_setup.js; INDOOR_DIRECTIONS.md): its building, floor and room, a description for visitors,
// and the steps from the building door to the office door. The form takes the map's place; the
// panel beside it shows what is done and a phone with what the visitor will see. Nothing reaches
// visitors until Save directions. A step's photo is added by choosing or dropping it, and edited
// in campus_photo_editor.js (crop, turn, mirror, straighten). The browser makes the 4:3 picture
// visitors get and keeps the photo as it was chosen beside it, because the server has no image
// library; both are sent together with the save, so an abandoned edit leaves nothing on the server.
(function () {
    "use strict";

    const core = window.CampusSetup.core;
    const S = core.S;
    const el = core.el;
    const esc = core.esc;
    const plural = core.plural;
    const Photos = window.StepPhotoEditor;

    const MAX_STEPS = 8;
    const GOOD_STEP_TEXT = 100;
    const MAX_STEP_TEXT = 140;
    const MAX_MESSAGE = 160;
    const PHOTO_TYPES = "image/jpeg,image/png,image/webp,image/*";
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
        edit: svg("M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"),
        replace: svg("M12 6v3l4-4-4-4v3c-4.42 0-8 3.58-8 8 0 1.57.46 3.03 1.24 4.26L6.7 14.8c-.45-.83-.7-1.79-.7-2.8 0-3.31 2.69-6 6-6zm6.76 1.74L17.3 9.2c.44.84.7 1.79.7 2.8 0 3.31-2.69 6-6 6v-3l-4 4 4 4v-3c4.42 0 8-3.58 8-8 0-1.57-.46-3.03-1.24-4.26z"),
    };

    const I = {
        loaded: false,
        loading: false,
        error: "",
        // Every department's saved directions: code -> { building, floor, room, visitor_message,
        // steps: [{ text, photo, original, edit }] }.
        saved: {},
        // The office being edited, and its draft: steps are made by draftStep().
        code: null,
        draft: null,
        dirty: false,
        saving: false,
        // While saving: how many new photos are being sent, and how far the upload is (0 to 100).
        uploads: 0,
        progress: 0,
        selected: 0,
        preview: "near",
        message: "",
        messageError: false,
        // A photo just removed from a step, for the Undo beside the message: { step, photo }.
        removed: null,
        // The form is drawn again only when its shape changes (a step added, a photo chosen), so typing keeps its place.
        version: 0,
        drawn: -1,
        speaking: false,
    };

    function blank() {
        return { building: "", floor: "", room: "", visitor_message: "", steps: [] };
    }

    /**
     * A step in the draft, from a saved one. photo: its saved picture ("" when it has a new one, or
     * none); shown: what this page shows; blob: a new picture to send; original, originalBlob: the
     * photo as it was chosen, saved or to send; edit: how the picture was made from it (null when it
     * was not edited here); busy: a photo is being read.
     */
    function draftStep(step) {
        return {
            text: step.text,
            photo: step.photo || "",
            shown: step.photo || "",
            blob: null,
            original: step.original || "",
            originalBlob: null,
            edit: step.edit || null,
            busy: false,
        };
    }

    const PHOTO_FIELDS = ["photo", "shown", "blob", "original", "originalBlob", "edit"];

    function takePhoto(step) {
        const photo = {};
        PHOTO_FIELDS.forEach(function (field) { photo[field] = step[field]; });
        return photo;
    }

    function putPhoto(step, photo) {
        PHOTO_FIELDS.forEach(function (field) { step[field] = photo[field]; });
    }

    function clearPhoto(step) {
        putPhoto(step, { photo: "", shown: "", blob: null, original: "", originalBlob: null, edit: null });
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
        I.removed = null;
        I.draft = {
            building: saved.building,
            floor: saved.floor,
            room: saved.room,
            visitor_message: saved.visitor_message,
            steps: saved.steps.map(draftStep),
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
        I.removed = null;
        stopSpeaking();
    }

    function markChanged() {
        I.dirty = true;
        I.message = "";
        I.removed = null;
        refresh();
    }

    /** The note above Save directions. undo: a photo was just removed, and can be put back. */
    function say(text, isError, undo) {
        I.message = text;
        I.messageError = Boolean(isError);
        if (!undo) {
            I.removed = null;
        }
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

    /** One step, as the app draws it. photoHtml: what takes the photo's place (the editor's live preview). */
    function stepScreen(data, index, photoHtml) {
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
            + (photoHtml || (step.shown ? '<div class="inside-stepphoto"><img src="' + esc(step.shown) + '" alt=""></div>' : ""))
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
            if (I.saving && I.uploads) {
                const done = Math.round(I.progress);
                savedNote.innerHTML = (done < 100 ? "Uploading " + plural(I.uploads, "photo", "photos") + "… " + done + "%" : "Saving…")
                    + '<span class="pe-progress" aria-hidden="true"><i style="width:' + done + '%"></i></span>';
            } else {
                savedNote.textContent = I.saving ? "Saving…" : (I.dirty ? "Not saved" : "");
            }
        }
        const note = el("ceInNote");
        if (note) {
            note.hidden = !directoryNote() || hasWhere({ building: I.draft.building.trim(), floor: I.draft.floor });
        }
        const message = el("ceInMsg");
        if (message) {
            message.innerHTML = esc(I.message) + (I.removed && I.message ? '<button class="pe-undo" type="button" data-act="inside-photo-undo">Undo</button>' : "");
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

    /** A step's photo: one to open in the editor, a place to add one, or one being read. */
    function tileHtml(step, index) {
        const n = index + 1;
        if (step.busy) {
            return '<div class="inside-photo pe-busytile" role="status"><span><i class="pe-spin"></i>Preparing…</span></div>';
        }
        if (step.shown) {
            return '<button class="inside-photo has-photo pe-phototile" type="button" data-step-act="edit-photo" aria-label="Edit the photo of step ' + n + '">'
                + '<img src="' + esc(step.shown) + '" alt="">'
                + '<span><b class="pe-t-edit">' + ICON.edit + 'Edit</b><b class="pe-t-drop">Drop to replace</b></span></button>';
        }
        return '<label class="inside-photo pe-addtile"><span>' + ICON.camera
            + '<b class="pe-t-add">Add photo</b><b class="pe-t-drop">Drop to add</b><small>or drop it here</small></span>'
            + '<input type="file" accept="' + PHOTO_TYPES + '" data-photo="' + index + '" aria-label="Add a photo to step ' + n + '"></label>';
    }

    function stepRow(step, index) {
        const count = step.text.length;
        const total = I.draft.steps.length;
        const acts = step.shown && !step.busy
            ? '<div class="pe-photoacts">'
                + '<button type="button" data-step-act="edit-photo">' + ICON.edit + "Edit photo</button>"
                + '<button type="button" data-step-act="replace-photo">' + ICON.replace + "Replace</button>"
                + '<button class="is-remove" type="button" data-step-act="remove-photo">' + ICON.remove + "Remove</button></div>"
            : "<span></span>";
        return '<li class="inside-step' + (index === I.selected && I.preview === "steps" ? " is-on" : "") + '" data-index="' + index + '">'
            + '<span class="inside-step-n">' + (index + 1) + "</span>"
            + tileHtml(step, index)
            + '<div class="inside-step-copy"><textarea rows="2" maxlength="' + MAX_STEP_TEXT + '" data-step="' + index + '" aria-label="What to do in step ' + (index + 1) + '">' + esc(step.text) + "</textarea>"
            + '<div class="inside-step-under">' + acts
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
            + '<p class="inside-help">Start at the building door and end at the office door. Write what a first-time visitor would need, one short sentence per step. Hold the phone sideways for photos; you can crop and turn them here.</p>'
            + '<ol class="inside-steps" id="ceInSteps">' + draft.steps.map(stepRow).join("") + "</ol>"
            + '<input type="file" id="ceInReplace" accept="' + PHOTO_TYPES + '" hidden>'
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

    /** Where a step is in the draft now: the admin may move or remove steps while a photo is read. */
    function placeOf(step) {
        return I.draft ? I.draft.steps.indexOf(step) : -1;
    }

    function photoTile(index) {
        return document.querySelector('#ceInSteps .inside-step[data-index="' + index + '"] .pe-phototile');
    }

    /** Opens the editor on a step's photo; resolves as the editor does (StepPhotoEditor.open). */
    function openEditor(step, original, edit, isNew) {
        return Photos.open({
            original: original,
            edit: edit,
            isNew: isNew,
            eyebrow: "Step " + (placeOf(step) + 1) + " · " + officeName(I.code),
            phone: function (photoHtml) {
                return stepScreen(previewData(), placeOf(step), photoHtml);
            },
        });
    }

    /** A new picture for a step, from its original: shown at once, sent with Save directions. */
    function usePicture(step, made, edit) {
        step.blob = made.blob;
        step.shown = URL.createObjectURL(made.blob);
        step.photo = "";
        step.edit = edit;
    }

    /** After a change to a step's photo: show it on the phone, and keep the focus on its tile. */
    function photoChanged(step, message) {
        const index = placeOf(step);
        I.selected = index;
        I.preview = "steps";
        I.dirty = true;
        say(message);
        redrawForm();
        const tile = photoTile(index);
        if (tile) {
            tile.focus({ preventScroll: true });
        }
    }

    /** A photo that could not be used: said under the steps, and where the admin is looking. */
    function photoProblem(message) {
        say(message, true);
        redrawForm();
        core.toast(message, "error");
    }

    /** Adds or replaces a step's photo. One that isn't 4:3 opens the editor first, so nothing is cut off unseen. */
    async function addPhoto(step, file) {
        if (!step || !file || step.busy || placeOf(step) === -1) {
            return;
        }
        I.selected = placeOf(step);
        I.preview = "steps";
        step.busy = true;
        redrawForm();
        let original;
        let originalBlob;
        try {
            original = await Photos.read(file);
            originalBlob = await Photos.originalBlob(original);
        } catch (error) {
            step.busy = false;
            if (placeOf(step) !== -1) {
                photoProblem(error.message);
            }
            return;
        }
        step.busy = false;
        if (placeOf(step) === -1) {
            return;
        }
        const had = Boolean(step.shown);
        let edit = Photos.fresh(original.width, original.height);
        let made;
        if (Photos.isFourThree(original)) {
            made = await Photos.make(original, edit);
        } else {
            redrawForm();
            const result = await openEditor(step, original, null, true);
            if (!result || placeOf(step) === -1) {
                if (placeOf(step) !== -1) {
                    say("The photo was not " + (had ? "replaced in" : "added to") + " step " + (placeOf(step) + 1) + ".");
                    refresh();
                }
                return;
            }
            made = result;
            edit = result.edit;
        }
        usePicture(step, made, edit);
        step.original = "";
        step.originalBlob = originalBlob;
        photoChanged(step, (had ? "Photo replaced in step " : "Photo added to step ") + (placeOf(step) + 1)
            + (Photos.isFourThree(original) ? ". Edit photo crops, turns or straightens it." : ". Save directions to keep it."));
    }

    /**
     * Opens a step's photo in the editor again, from the photo as it was chosen. A photo saved
     * before originals were kept starts from its picture, which then becomes its original.
     */
    async function editPhoto(step) {
        if (!step || step.busy || !step.shown) {
            return;
        }
        step.busy = true;
        redrawForm();
        let original;
        const fromPicture = !step.originalBlob && !step.original;
        try {
            if (step.originalBlob) {
                original = await Photos.read(step.originalBlob);
            } else {
                original = await Photos.fromUrl(step.original || step.shown);
            }
        } catch (error) {
            step.busy = false;
            if (placeOf(step) !== -1) {
                photoProblem(error.message);
            }
            return;
        }
        step.busy = false;
        if (placeOf(step) === -1) {
            return;
        }
        I.selected = placeOf(step);
        I.preview = "steps";
        redrawForm();
        const result = await openEditor(step, original, fromPicture ? null : step.edit, false);
        if (!result || placeOf(step) === -1) {
            const tile = photoTile(placeOf(step));
            if (tile) {
                tile.focus({ preventScroll: true });
            }
            return;
        }
        if (fromPicture) {
            step.original = step.photo;
        }
        usePicture(step, result, result.edit);
        photoChanged(step, "Photo updated in step " + (placeOf(step) + 1) + ". Save directions to keep it.");
    }

    /* ---------- Dropping a photo on a step ---------- */

    function hasFiles(event) {
        return Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).indexOf("Files") !== -1);
    }

    function markDrop(row) {
        document.querySelectorAll("#ceInSteps .inside-step.is-drop").forEach(function (item) {
            if (item !== row) {
                item.classList.remove("is-drop");
            }
        });
        if (row) {
            row.classList.add("is-drop");
        }
    }

    function editing() {
        return S.screen === "inside" && Boolean(I.draft);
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
            say("This browser cannot read aloud. The phone will.", true);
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

    const NO_CONNECTION = "Could not reach the server. Your changes are still here; try Save again.";

    /**
     * Sends the save and reports how far the upload is (like the visitor app's upload in admin.js).
     * The page's fetch adds the security token by itself (auth.js); here it is added by hand, and
     * a token that has just expired is renewed by sending the save once more through fetch.
     */
    function send(form, onProgress) {
        return new Promise(function (resolve) {
            const xhr = new XMLHttpRequest();
            xhr.open("POST", "admin_office_directions.php");
            xhr.withCredentials = true;
            const token = window.PhoneTrackerAuth && window.PhoneTrackerAuth.csrfToken ? window.PhoneTrackerAuth.csrfToken() : "";
            if (token) {
                xhr.setRequestHeader("X-CSRF-Token", token);
            }
            xhr.upload.addEventListener("progress", function (event) {
                if (event.lengthComputable) {
                    onProgress(event.loaded * 100 / event.total);
                }
            });
            xhr.addEventListener("load", function () {
                if (xhr.getResponseHeader("X-Auth-Error") === "csrf_failed") {
                    fetch("admin_office_directions.php", { method: "POST", credentials: "same-origin", body: form })
                        .then(function (response) { return response.json(); })
                        .catch(function () { return { success: false, message: NO_CONNECTION }; })
                        .then(resolve);
                    return;
                }
                try {
                    resolve(JSON.parse(xhr.responseText));
                } catch (error) {
                    resolve({ success: false, message: xhr.status === 413
                        ? "These photos are too large to send together. Change fewer photos, save, then add the rest."
                        : "The server sent an answer this page can't read. Try Save again." });
                }
            });
            xhr.addEventListener("error", function () {
                resolve({ success: false, message: NO_CONNECTION });
            });
            xhr.send(form);
        });
    }

    async function save() {
        if (I.saving || !I.draft) {
            return;
        }
        const draft = I.draft;
        const empty = draft.steps.findIndex(function (step) { return !step.text.trim(); });
        if (empty !== -1) {
            say("Write what to do in step " + (empty + 1) + ", or remove the step.", true);
            select(empty, "steps");
            const area = document.querySelector('#ceInSteps textarea[data-step="' + empty + '"]');
            if (area) {
                area.focus();
            }
            return;
        }
        if (draft.steps.some(function (step) { return step.busy; })) {
            say("Wait for the photo to finish, then save.", true);
            refresh();
            return;
        }
        // Each step sends a new picture or names its saved one, and the same for its original.
        const form = new FormData();
        form.append("office_code", I.code);
        let photoCount = 0;
        let originalCount = 0;
        const steps = draft.steps.map(function (step) {
            const item = { text: step.text, edit: step.edit };
            if (step.blob) {
                form.append("photo_" + photoCount, step.blob, "step.jpg");
                item.new_photo = photoCount++;
            } else {
                item.photo = step.photo;
            }
            if (step.originalBlob) {
                form.append("original_" + originalCount, step.originalBlob, "original.jpg");
                item.new_original = originalCount++;
            } else {
                item.original = step.original;
            }
            return item;
        });
        form.append("payload", JSON.stringify({
            building: draft.building,
            floor: draft.floor,
            room: draft.room,
            visitor_message: draft.visitor_message,
            steps: steps,
        }));
        I.saving = true;
        I.uploads = photoCount;
        I.progress = 0;
        say("");
        const button = document.querySelector('#ceInside [data-act="inside-save"]');
        if (button) {
            button.disabled = true;
        }
        refresh();
        const data = await send(form, function (percent) {
            I.progress = percent;
            refresh();
        });
        I.saving = false;
        I.uploads = 0;
        if (button) {
            button.disabled = false;
        }
        if (!data || !data.success) {
            say((data && data.message) || "Could not save the directions.", true);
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
        I.draft.steps = from.steps.map(draftStep);
        I.selected = 0;
        I.preview = "steps";
        I.dirty = true;
        redrawForm();
        say("Copied " + plural(from.steps.length, "step", "steps") + " from " + name + ". Change what's different, then save.");
        refresh();
    }

    async function stepAction(button) {
        const row = button.closest(".inside-step");
        if (!row || !I.draft) {
            return;
        }
        const index = Number(row.dataset.index);
        const steps = I.draft.steps;
        const step = steps[index];
        const act = button.dataset.stepAct;
        if (!step || step.busy) {
            return;
        }
        if (act === "edit-photo") {
            editPhoto(step);
            return;
        }
        if (act === "replace-photo") {
            // Still inside the click, so the browser lets the page open the file chooser.
            const input = el("ceInReplace");
            input.dataset.index = String(index);
            input.value = "";
            input.click();
            return;
        }
        if (act === "remove-photo") {
            I.removed = { step: step, photo: takePhoto(step) };
            clearPhoto(step);
            I.selected = index;
            I.preview = "steps";
            I.dirty = true;
            say("Photo removed from step " + (index + 1) + ".", false, true);
            redrawForm();
            // The message with Undo is under the steps: brought into view, and the next key press.
            const undo = document.querySelector('#ceInMsg [data-act="inside-photo-undo"]');
            if (undo) {
                undo.focus({ preventScroll: true });
                undo.scrollIntoView({ block: "nearest" });
            }
            return;
        }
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
        say("");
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
        I.draft.steps.push(draftStep({ text: quickSteps()[index] }));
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

    /** A photo chosen for a step: in its tile, or with Replace. */
    function choosePhoto(input, index) {
        const file = input.files && input.files[0];
        if (file && I.draft && I.draft.steps[index]) {
            addPhoto(I.draft.steps[index], file);
        }
    }

    /** Puts back the photo just removed from a step. */
    function undoRemovePhoto() {
        const removed = I.removed;
        if (!removed || !I.draft || placeOf(removed.step) === -1 || removed.step.shown) {
            I.removed = null;
            refresh();
            return;
        }
        putPhoto(removed.step, removed.photo);
        I.selected = placeOf(removed.step);
        I.preview = "steps";
        I.dirty = true;
        say("Photo put back in step " + (I.selected + 1) + ".");
        redrawForm();
        const tile = photoTile(I.selected);
        if (tile) {
            tile.focus({ preventScroll: true });
        }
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
            "inside-photo-undo": undoRemovePhoto,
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
                choosePhoto(target, Number(target.dataset.photo));
            } else if (target.id === "ceInReplace") {
                choosePhoto(target, Number(target.dataset.index));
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
    // A photo dropped on a step adds it, or replaces the one there.
    el("ceInside").addEventListener("dragover", function (event) {
        if (!hasFiles(event) || !editing()) {
            return;
        }
        event.preventDefault();
        const row = event.target.closest(".inside-step");
        event.dataTransfer.dropEffect = row ? "copy" : "none";
        markDrop(row);
    });
    el("ceInside").addEventListener("dragleave", function (event) {
        if (!event.relatedTarget || !el("ceInside").contains(event.relatedTarget)) {
            markDrop(null);
        }
    });
    el("ceInside").addEventListener("drop", function (event) {
        if (!hasFiles(event) || !editing()) {
            return;
        }
        event.preventDefault();
        const row = event.target.closest(".inside-step");
        markDrop(null);
        const file = event.dataTransfer.files && event.dataTransfer.files[0];
        if (row && file) {
            addPhoto(I.draft.steps[Number(row.dataset.index)], file);
        }
    });
    // While the form is open, a photo dropped beside a step doesn't open in the browser and lose the form.
    window.addEventListener("dragover", function (event) {
        if (hasFiles(event) && editing()) {
            event.preventDefault();
        }
    });
    window.addEventListener("drop", function (event) {
        if (hasFiles(event) && editing()) {
            event.preventDefault();
            markDrop(null);
        }
    });
    window.addEventListener("beforeunload", function (event) {
        if (I.dirty) {
            event.preventDefault();
            event.returnValue = "";
        }
    });
})();
