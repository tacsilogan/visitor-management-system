// Admin › Campus map › an office › Inside the building: the editor for a step's photo
// (INDOOR_DIRECTIONS.md, "Step photos"). It crops, turns, mirrors and straightens the photo, and
// shows beside it the step screen the visitor app will show. The server has no image library, so
// the browser makes the 4:3 picture visitors get, and keeps the photo as it was chosen (the
// "original", at most 2048 px) with the settings, so the photo can be edited again later.
// campus_inside_editor.js decides when it opens; nothing here talks to the server.
window.StepPhotoEditor = (function () {
    "use strict";

    const RATIO = 4 / 3;                    // the app's step photo frame (InsideDirections.kt, StepPhoto)
    const OUT_MAX_W = 1280;                 // visitors get at most 1280 × 960
    const OUT_MAX_BYTES = 450 * 1024;       // and a picture the app downloads quickly
    const ORIGINAL_LONGEST = 2048;
    const ORIGINAL_MAX_BYTES = 2.5 * 1024 * 1024; // the server keeps files up to 3 MB
    const MAX_FILE_BYTES = 30 * 1024 * 1024;
    const MIN_SIDE = 400;
    const BAND = "#edf2f8";                 // the app's empty photo frame
    const MAX_TILT = 15;

    const rad = function (degrees) { return degrees * Math.PI / 180; };
    const copy = function (value) { return JSON.parse(JSON.stringify(value)); };
    const $ = function (id) { return document.getElementById(id); };
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const svg = function (path) {
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
    };
    const ICON = {
        warn: svg("M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"),
        info: svg("M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"),
        left: svg("M7.11 8.53 5.7 7.11C4.8 8.27 4.24 9.61 4.07 11h2.02c.14-.87.49-1.72 1.02-2.47zM6.09 13H4.07c.17 1.39.72 2.73 1.62 3.89l1.41-1.42c-.52-.75-.87-1.59-1.01-2.47zm1.01 5.32c1.16.9 2.51 1.44 3.9 1.61V17.9c-.87-.15-1.71-.49-2.46-1.03L7.1 18.32zM13 4.07V1L8.45 5.55 13 10V6.09c2.84.48 5 2.94 5 5.91s-2.16 5.43-5 5.91v2.02c3.95-.49 7-3.85 7-7.93s-3.05-7.44-7-7.93z"),
        right: svg("M15.55 5.55 11 1v3.07C7.06 4.56 4 7.92 4 12s3.05 7.44 7 7.93v-2.02c-2.84-.48-5-2.94-5-5.91s2.16-5.43 5-5.91V10l4.55-4.45zM19.93 11c-.17-1.39-.72-2.73-1.62-3.89l-1.42 1.42c.54.75.88 1.6 1.02 2.47h2.02zM13 17.9v2.02c1.39-.17 2.74-.71 3.9-1.61l-1.44-1.44c-.75.54-1.59.89-2.46 1.03zm3.89-2.42 1.42 1.41c.9-1.16 1.45-2.5 1.62-3.89h-2.02c-.14.87-.48 1.72-1.02 2.48z"),
        mirror: svg("M15 21h2v-2h-2v2zm4-12h2V7h-2v2zM3 5v14c0 1.1.9 2 2 2h4v-2H5V5h4V3H5c-1.1 0-2 .9-2 2zm16-2v2h2c0-1.1-.9-2-2-2zm-8 20h2V1h-2v22zm8-6h2v-2h-2v2zM15 5h2V3h-2v2zm4 8h2v-2h-2v2zm0 8c1.1 0 2-.9 2-2h-2v2z"),
        minus: svg("M19 13H5v-2h14v2z"),
        plus: svg("M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"),
        undo: svg("M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z"),
        redo: svg("M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.65 0-8.58 3.03-9.96 7.22L3.9 16c1.05-3.19 4.05-5.5 7.6-5.5 1.95 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z"),
    };

    /* ======================= Photos in and out ======================= */

    /** A canvas the right way up, no larger than 2048 px, on white (a see-through PNG stays readable). */
    function canvasFrom(picture, width, height) {
        const scale = Math.min(1, ORIGINAL_LONGEST / Math.max(width, height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
        return canvas;
    }

    /**
     * Reads a chosen photo into the original that is kept. Without its hidden data (place, camera),
     * because it is drawn again here.
     * @throws Error with a message for the administrator.
     */
    async function read(file) {
        if (file.type && !/^image\//.test(file.type)) {
            throw new Error("That file isn't a photo. Choose a JPG, PNG or WebP picture.");
        }
        if (file.size > MAX_FILE_BYTES) {
            throw new Error("That photo is over 30 MB. Choose a smaller one.");
        }
        let picture;
        try {
            try {
                picture = await createImageBitmap(file, { imageOrientation: "from-image" });
            } catch (optionError) {
                picture = await createImageBitmap(file);
            }
        } catch (error) {
            throw new Error(/hei[cf]/i.test((file.type || "") + (file.name || ""))
                ? "iPhone HEIC photos can't be opened here. Send it as a JPG (on the iPhone: Settings › Camera › Formats › Most Compatible)."
                : "This picture could not be read. Use a JPG, PNG or WebP photo.");
        }
        const width = picture.width;
        const height = picture.height;
        if (Math.max(width, height) < MIN_SIDE) {
            if (picture.close) {
                picture.close();
            }
            throw new Error("This picture is too small to show clearly (" + width + " × " + height + "). Use a photo at least 640 pixels wide.");
        }
        const canvas = canvasFrom(picture, width, height);
        if (picture.close) {
            picture.close();
        }
        return canvas;
    }

    /** A photo already on the server (an original, or a picture saved before originals were kept). */
    async function fromUrl(url) {
        const img = new Image();
        img.src = url;
        try {
            await img.decode();
        } catch (error) {
            throw new Error("The photo could not be loaded. Check the connection, then try again.");
        }
        return canvasFrom(img, img.naturalWidth, img.naturalHeight);
    }

    function isFourThree(canvas) {
        return Math.abs(canvas.width / canvas.height / RATIO - 1) <= 0.02;
    }

    async function jpeg(canvas, qualities, maxBytes) {
        let blob = null;
        for (const quality of qualities) {
            blob = await new Promise(function (resolve) { canvas.toBlob(resolve, "image/jpeg", quality); });
            if (blob && blob.size <= maxBytes) {
                break;
            }
        }
        if (!blob) {
            throw new Error("This browser could not prepare the photo. Try again, or use another browser.");
        }
        return blob;
    }

    /** The original as it is sent to the server. */
    function originalBlob(canvas) {
        return jpeg(canvas, [0.9, 0.82, 0.74, 0.66], ORIGINAL_MAX_BYTES);
    }

    /* ======================= The settings ======================= */

    // q quarter turns clockwise, f mirrored, a straighten in degrees, mode fill | whole | free, and the
    // crop: centre (cx, cy) and size (w, h) in the turned photo's pixels. The crop is level on the
    // screen; the photo turns by a under it.
    function fresh(W, H) {
        const w = Math.min(W, H * RATIO);
        return { q: 0, f: false, a: 0, mode: "fill", cx: W / 2, cy: H / 2, w: w, h: w / RATIO };
    }

    /** The photo turned and mirrored as the settings say (the straighten angle is applied when drawing). */
    function baseFor(original, q, f) {
        if (!q && !f) {
            return original;
        }
        const odd = q % 2 === 1;
        const canvas = document.createElement("canvas");
        canvas.width = odd ? original.height : original.width;
        canvas.height = odd ? original.width : original.height;
        const ctx = canvas.getContext("2d");
        if (f) {
            ctx.translate(canvas.width, 0);
            ctx.scale(-1, 1);
        }
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(q * Math.PI / 2);
        ctx.drawImage(original, -original.width / 2, -original.height / 2);
        return canvas;
    }

    function trig(a) {
        return [Math.abs(Math.cos(rad(a))), Math.abs(Math.sin(rad(a)))];
    }

    /** Half the size of the turned crop's bounding box, in photo pixels. */
    function extents(st) {
        const t = trig(st.a);
        return [(st.w * t[0] + st.h * t[1]) / 2, (st.w * t[1] + st.h * t[0]) / 2];
    }

    /** The widest crop of this shape that fits a W × H photo at this angle. */
    function maxWidth(st, aspect, W, H) {
        const t = trig(st.a);
        return Math.min(W / (t[0] + t[1] / aspect), H / (t[1] + t[0] / aspect));
    }

    function aspectOf(st) {
        return st.mode === "fill" ? RATIO : st.w / st.h;
    }

    function outputWidth(st) {
        const need = st.w / st.h >= RATIO ? st.w : st.h * RATIO;
        return Math.round(Math.min(OUT_MAX_W, Math.max(320, need)));
    }

    /**
     * Settings that came from the server, checked against this original. Anything that does not
     * fit (another photo, a damaged record) starts again from the photo as it was taken.
     */
    function usable(edit, original) {
        if (!edit || typeof edit !== "object") {
            return null;
        }
        const st = {
            q: Number(edit.q), f: edit.f === true, a: Number(edit.a), mode: String(edit.mode),
            cx: Number(edit.cx), cy: Number(edit.cy), w: Number(edit.w), h: Number(edit.h),
        };
        const numbers = [st.q, st.a, st.cx, st.cy, st.w, st.h].every(Number.isFinite);
        if (!numbers || [0, 1, 2, 3].indexOf(st.q) === -1 || Math.abs(st.a) > MAX_TILT || ["fill", "whole", "free"].indexOf(st.mode) === -1 || st.w <= 0 || st.h <= 0) {
            return null;
        }
        const odd = st.q % 2 === 1;
        const W = odd ? original.height : original.width;
        const H = odd ? original.width : original.height;
        const e = extents(st);
        const slack = 2;
        if (st.cx - e[0] < -slack || st.cx + e[0] > W + slack || st.cy - e[1] < -slack || st.cy + e[1] > H + slack) {
            return null;
        }
        return st;
    }

    /** Draws the finished photo: always 4:3; a crop of another shape sits on pale bands. */
    function renderPhoto(target, st, base, outW) {
        const outH = Math.round(outW / RATIO);
        if (target.width !== outW || target.height !== outH) {
            target.width = outW;
            target.height = outH;
        }
        const ctx = target.getContext("2d");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = BAND;
        ctx.fillRect(0, 0, outW, outH);
        const aspect = st.w / st.h;
        const fill = st.mode === "fill";
        const cw = fill || aspect >= RATIO ? outW : outH * aspect;
        const ch = fill ? outH : (aspect >= RATIO ? outW / aspect : outH);
        const k = cw / st.w;
        ctx.save();
        ctx.beginPath();
        ctx.rect((outW - cw) / 2, (outH - ch) / 2, cw, ch);
        ctx.clip();
        ctx.translate(outW / 2, outH / 2);
        ctx.scale(k, k);
        ctx.rotate(rad(st.a));
        ctx.translate(-st.cx, -st.cy);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(base, 0, 0);
        ctx.restore();
    }

    /** The 4:3 picture visitors get, made from the original with these settings. */
    async function make(original, st) {
        const canvas = document.createElement("canvas");
        renderPhoto(canvas, st, baseFor(original, st.q, st.f), outputWidth(st));
        const blob = await jpeg(canvas, [0.86, 0.78, 0.7, 0.6], OUT_MAX_BYTES);
        return { blob: blob, width: canvas.width, height: canvas.height };
    }

    /* ======================= The editor ======================= */

    const E = {
        open: false,
        isNew: false,
        original: null,
        base: null,
        baseKey: "",
        W: 0,
        H: 0,
        st: null,
        history: [],
        future: [],
        view: { s: 1, fx: 0, fy: 0 },
        stageW: 0,
        stageH: 0,
        compare: "edit",
        drag: null,
        pointers: new Map(),
        tween: 0,
        tagTimer: 0,
        commitTimer: 0,
        previewQueued: false,
        drawQueued: false,
        resolve: null,
        applying: false,
    };

    function dialogHtml() {
        return '<div class="pe-wrap">'
            + '<header class="pe-head"><div><p class="admin-eyebrow" id="peEyebrow"></p><h2 id="peTitle" tabindex="-1" autofocus>Edit photo</h2></div>'
            + '<button class="admin-dialog-close" type="button" data-pe="cancel" aria-label="Cancel and close" title="Cancel (Esc)">×</button></header>'
            + '<p class="pe-note" id="peNote"></p>'
            + '<div class="pe-body"><div class="pe-main">'
            + '<div class="pe-stage" id="peStage" tabindex="0" role="application" aria-roledescription="photo framer"'
            + ' aria-label="Photo. Arrow keys move it in the frame, plus and minus zoom." aria-describedby="peKeys">'
            + '<canvas id="peCanvas"></canvas>'
            + '<div class="pe-frame" id="peFrame" aria-hidden="true">'
            + ["nw", "ne", "sw", "se", "n", "s", "w", "e"].map(function (h) { return '<i class="pe-h is-' + h + '" data-h="' + h + '"></i>'; }).join("")
            + '</div><span class="pe-tag" id="peTag" aria-hidden="true"></span></div>'
            + '<div class="pe-tools"><div class="pe-row">'
            + '<div class="pe-iconrow" role="group" aria-label="Turn and mirror">'
            + '<button class="pe-icon" type="button" data-pe="left" aria-label="Rotate left" title="Rotate left">' + ICON.left + "</button>"
            + '<button class="pe-icon" type="button" data-pe="right" aria-label="Rotate right" title="Rotate right">' + ICON.right + "</button>"
            + '<button class="pe-icon" type="button" data-pe="mirror" aria-label="Mirror" aria-pressed="false" title="Mirror (flip left to right)">' + ICON.mirror + "</button></div>"
            + '<div class="pe-shape" role="radiogroup" aria-label="Frame">'
            + '<button type="button" role="radio" data-mode="fill" aria-checked="true" title="Fills the step frame, like every step photo">Fill 4:3</button>'
            + '<button type="button" role="radio" data-mode="whole" aria-checked="false" title="Nothing cut off; pale bands fill the sides">Whole photo</button>'
            + '<button type="button" role="radio" data-mode="free" aria-checked="false" title="Drag the frame\'s corners and sides to any shape">Free crop</button></div></div>'
            + '<div class="pe-row pe-sliders">'
            + '<label class="pe-slider"><span>Straighten</span><input type="range" id="peAngle" min="-' + MAX_TILT + '" max="' + MAX_TILT + '" step="0.5" value="0" aria-valuetext="level"><output id="peAngleOut">0°</output></label>'
            + '<div class="pe-slider pe-zoom"><label for="peZoom">Zoom</label>'
            + '<button class="pe-mini" type="button" data-pe="zoom-out" aria-label="Zoom out" title="Zoom out (−)">' + ICON.minus + "</button>"
            + '<input type="range" id="peZoom" min="100" max="400" step="1" value="100" aria-valuetext="100 percent">'
            + '<button class="pe-mini" type="button" data-pe="zoom-in" aria-label="Zoom in" title="Zoom in (+)">' + ICON.plus + "</button>"
            + '<output id="peZoomOut">100%</output></div></div></div></div>'
            + '<aside class="pe-side" aria-label="What visitors see"><h3 class="ce-gh">What visitors see</h3>'
            + '<div class="inside-seg pe-compare" role="group" aria-label="Compare">'
            + '<button type="button" class="is-on" data-compare="edit" aria-pressed="true">Your edit</button>'
            + '<button type="button" data-compare="none" aria-pressed="false">Without editing</button></div>'
            + '<div class="pe-phonewrap" id="pePhone"></div><p class="pe-facts" id="peFacts"></p></aside></div>'
            + '<footer class="pe-foot"><div class="pe-history">'
            + '<button class="pe-icon is-small" type="button" data-pe="undo" aria-label="Undo" title="Undo (Ctrl+Z)">' + ICON.undo + "</button>"
            + '<button class="pe-icon is-small" type="button" data-pe="redo" aria-label="Redo" title="Redo (Ctrl+Y)">' + ICON.redo + "</button>"
            + '<button class="pe-text" type="button" data-pe="reset" title="Back to the photo as it was taken">Reset</button></div>'
            + '<p class="pe-keys" id="peKeys">Drag to move · scroll or pinch to zoom · arrow keys move · + − zoom</p>'
            + '<button class="admin-cancel-button" type="button" data-pe="cancel">Cancel</button>'
            + '<button class="admin-primary-button" type="button" data-pe="apply" id="peApply">Apply changes</button></footer>'
            + '<p class="sr-only" id="peLive" aria-live="polite"></p></div>';
    }

    function dialog() {
        let box = $("peDialog");
        if (!box) {
            box = document.createElement("dialog");
            box.className = "admin-dialog pe-dialog";
            box.id = "peDialog";
            box.setAttribute("aria-labelledby", "peTitle");
            box.setAttribute("aria-describedby", "peNote");
            box.innerHTML = dialogHtml();
            document.body.appendChild(box);
            wire(box);
        }
        return box;
    }

    function buildBase() {
        const key = E.st.q + "/" + E.st.f;
        if (E.base && E.baseKey === key) {
            return;
        }
        E.base = baseFor(E.original, E.st.q, E.st.f);
        E.baseKey = key;
        E.W = E.base.width;
        E.H = E.base.height;
    }

    function widest(st, aspect) {
        return maxWidth(st, aspect, E.W, E.H);
    }

    function zoomOf(st) {
        return widest(st, aspectOf(st)) / st.w;
    }

    function clampCenter(st) {
        const e = extents(st);
        st.cx = 2 * e[0] >= E.W ? E.W / 2 : Math.min(Math.max(st.cx, e[0]), E.W - e[0]);
        st.cy = 2 * e[1] >= E.H ? E.H / 2 : Math.min(Math.max(st.cy, e[1]), E.H - e[1]);
    }

    function insidePhoto(st) {
        const e = extents(st);
        const slack = 0.01;
        return st.cx - e[0] >= -slack && st.cx + e[0] <= E.W + slack && st.cy - e[1] >= -slack && st.cy + e[1] <= E.H + slack;
    }

    /* ---------- Opening and closing ---------- */

    /**
     * Opens the editor. options: original (a canvas), edit (settings, or null to start from the
     * photo as it was taken), isNew (just chosen, and not 4:3), eyebrow ("Step 2 · Registrar"),
     * phone(photoHtml): the step screen around the preview. Resolves with { edit, blob, width,
     * height } after Apply, or null after Cancel.
     */
    function open(options) {
        const box = dialog();
        if (E.open) {
            return Promise.resolve(null);
        }
        E.isNew = Boolean(options.isNew);
        E.original = options.original;
        E.base = null;
        E.baseKey = "";
        E.st = usable(options.edit, options.original) || fresh(options.original.width, options.original.height);
        buildBase();
        clampCenter(E.st);
        E.history = [copy(E.st)];
        E.future = [];
        E.compare = "edit";
        E.drag = null;
        E.pointers.clear();
        E.applying = false;
        E.open = true;

        $("peEyebrow").textContent = options.eyebrow || "";
        $("peTitle").textContent = E.isNew ? "Choose what visitors see" : "Edit photo";
        $("peApply").textContent = E.isNew ? "Use this photo" : "Apply changes";
        $("peApply").disabled = false;
        const note = $("peNote");
        const ratio = options.original.width / options.original.height;
        if (E.isNew) {
            note.className = "pe-note is-warn";
            note.innerHTML = ICON.warn + "<span>" + (ratio < RATIO
                ? "This photo is taller than the step frame, so its top and bottom can't all show."
                : "This photo is wider than the step frame, so its sides can't all show.")
                + " Drag it to choose what visitors see, or pick <b>Whole photo</b> to keep all of it.</span>";
        } else {
            note.className = "pe-note";
            note.innerHTML = ICON.info + "<span>The phone shows exactly what visitors will see. Nothing changes in the step until you press Apply changes.</span>";
        }
        $("pePhone").innerHTML = '<div class="inside-phone"><div class="inside-phone-screen">'
            + options.phone('<div class="inside-stepphoto pe-shot"><canvas id="pePreview" width="648" height="486"></canvas><span class="pe-shotlabel" id="peShotLabel" hidden>Without editing</span></div>')
            + "</div></div>";
        syncCompare();
        box.showModal();
        sizeStage();
        fitView(false);
        draw();
        return new Promise(function (resolve) {
            E.resolve = resolve;
        });
    }

    function finish(result) {
        E.open = false;
        E.drag = null;
        E.pointers.clear();
        window.cancelAnimationFrame(E.tween);
        window.clearTimeout(E.commitTimer);
        const box = $("peDialog");
        if (box && box.open) {
            box.close();
        }
        const resolve = E.resolve;
        E.resolve = null;
        E.original = null;
        E.base = null;
        if (resolve) {
            resolve(result);
        }
    }

    function cancel() {
        if (!E.applying) {
            finish(null);
        }
    }

    async function apply() {
        if (E.applying) {
            return;
        }
        commit();
        const button = $("peApply");
        E.applying = true;
        button.disabled = true;
        button.textContent = "Applying…";
        const st = copy(E.st);
        try {
            const made = await make(E.original, st);
            E.applying = false;
            finish({ edit: st, blob: made.blob, width: made.width, height: made.height });
        } catch (error) {
            E.applying = false;
            button.disabled = false;
            button.textContent = E.isNew ? "Use this photo" : "Apply changes";
            say(error.message);
            const note = $("peNote");
            note.className = "pe-note is-warn";
            note.innerHTML = ICON.warn + "<span></span>";
            note.querySelector("span").textContent = error.message;
        }
    }

    /* ---------- The stage ---------- */

    function sizeStage() {
        const stage = $("peStage");
        const canvas = $("peCanvas");
        const dpr = window.devicePixelRatio || 1;
        E.stageW = stage.clientWidth;
        E.stageH = stage.clientHeight;
        canvas.width = Math.max(1, Math.round(E.stageW * dpr));
        canvas.height = Math.max(1, Math.round(E.stageH * dpr));
    }

    function padding() {
        return Math.min(E.stageW, E.stageH) < 420 ? 18 : 30;
    }

    /**
     * The whole photo in view, so the parts the frame cuts off show dimmed around it. Zoomed in,
     * the frame keeps at least 60% of the stage, with the photo around it to drag in.
     */
    function fitView(animate) {
        const pad = padding();
        const st = E.st;
        const availW = Math.max(1, E.stageW - 2 * pad);
        const availH = Math.max(1, E.stageH - 2 * pad);
        const t = trig(st.a);
        const boxW = E.W * t[0] + E.H * t[1];
        const boxH = E.W * t[1] + E.H * t[0];
        const frameFit = Math.min(availW / st.w, availH / st.h);
        const photoFit = Math.min(availW / boxW, availH / boxH);
        const s = Math.min(frameFit, Math.max(photoFit, 0.6 * frameFit));
        // Centre the photo, then keep the whole frame on the stage.
        const a = rad(st.a);
        const ox = E.W / 2 - st.cx;
        const oy = E.H / 2 - st.cy;
        const offX = s * (ox * Math.cos(a) - oy * Math.sin(a));
        const offY = s * (ox * Math.sin(a) + oy * Math.cos(a));
        const halfW = st.w * s / 2;
        const halfH = st.h * s / 2;
        const target = {
            s: s,
            fx: Math.min(Math.max(E.stageW / 2 - offX, pad + halfW), E.stageW - pad - halfW),
            fy: Math.min(Math.max(E.stageH / 2 - offY, pad + halfH), E.stageH - pad - halfH),
        };
        window.cancelAnimationFrame(E.tween);
        if (!animate || reduceMotion) {
            E.view = target;
            requestDraw();
            return;
        }
        const from = Object.assign({}, E.view);
        const start = performance.now();
        const step = function (now) {
            const k = Math.min(1, (now - start) / 180);
            const ease = 1 - Math.pow(1 - k, 3);
            E.view = {
                s: from.s + (target.s - from.s) * ease,
                fx: from.fx + (target.fx - from.fx) * ease,
                fy: from.fy + (target.fy - from.fy) * ease,
            };
            if (E.open) {
                draw();
            }
            if (k < 1 && E.open) {
                E.tween = window.requestAnimationFrame(step);
            }
        };
        E.tween = window.requestAnimationFrame(step);
    }

    function frameRect() {
        const v = E.view;
        const w = E.st.w * v.s;
        const h = E.st.h * v.s;
        return { l: v.fx - w / 2, t: v.fy - h / 2, r: v.fx + w / 2, b: v.fy + h / 2 };
    }

    function requestDraw() {
        if (E.drawQueued) {
            return;
        }
        E.drawQueued = true;
        window.requestAnimationFrame(function () {
            E.drawQueued = false;
            if (E.open) {
                draw();
            }
        });
    }

    function draw() {
        const canvas = $("peCanvas");
        const ctx = canvas.getContext("2d");
        const dpr = canvas.width / Math.max(1, E.stageW);
        const st = E.st;
        const v = E.view;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, E.stageW, E.stageH);
        ctx.save();
        ctx.translate(v.fx, v.fy);
        ctx.scale(v.s, v.s);
        ctx.rotate(rad(st.a));
        ctx.translate(-st.cx, -st.cy);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(E.base, 0, 0);
        ctx.restore();
        const r = frameRect();
        ctx.fillStyle = "rgba(10, 15, 24, 0.66)";
        ctx.beginPath();
        ctx.rect(0, 0, E.stageW, E.stageH);
        ctx.rect(r.l, r.t, r.r - r.l, r.b - r.t);
        ctx.fill("evenodd");
        const frame = $("peFrame");
        frame.style.left = r.l + "px";
        frame.style.top = r.t + "px";
        frame.style.width = (r.r - r.l) + "px";
        frame.style.height = (r.b - r.t) + "px";
        frame.classList.toggle("is-free", st.mode !== "fill");
        syncControls();
        queuePreview();
    }

    function queuePreview() {
        if (E.previewQueued) {
            return;
        }
        E.previewQueued = true;
        window.requestAnimationFrame(function () {
            E.previewQueued = false;
            const target = $("pePreview");
            if (!target || !E.open) {
                return;
            }
            if (E.compare === "none") {
                renderPhoto(target, fresh(E.original.width, E.original.height), E.original, 648);
            } else {
                renderPhoto(target, E.st, E.base, 648);
            }
        });
    }

    function syncControls() {
        const st = E.st;
        const angle = $("peAngle");
        if (document.activeElement !== angle || !E.drag) {
            angle.value = String(st.a);
        }
        $("peAngleOut").textContent = st.a === 0 ? "0°" : (st.a > 0 ? "+" : "−") + Math.abs(st.a) + "°";
        angle.setAttribute("aria-valuetext", st.a === 0 ? "level" : Math.abs(st.a) + "° " + (st.a > 0 ? "right" : "left"));
        const zoom = Math.round(zoomOf(st) * 100);
        $("peZoom").value = String(zoom);
        $("peZoom").setAttribute("aria-valuetext", zoom + " percent");
        $("peZoomOut").textContent = zoom + "%";
        const box = $("peDialog");
        box.querySelector('[data-pe="mirror"]').setAttribute("aria-pressed", String(st.f));
        box.querySelectorAll(".pe-shape [data-mode]").forEach(function (button) {
            const on = button.dataset.mode === st.mode;
            button.setAttribute("aria-checked", String(on));
            button.tabIndex = on ? 0 : -1;
        });
        box.querySelector('[data-pe="undo"]').disabled = E.history.length < 2;
        box.querySelector('[data-pe="redo"]').disabled = !E.future.length;
        const need = st.w / st.h >= RATIO ? st.w : st.h * RATIO;
        const outW = outputWidth(st);
        const quality = need >= 800
            ? '<span class="is-good">sharp on phones</span>'
            : (need >= 480 ? '<span class="is-good">clear on phones</span>' : '<span class="is-warn">may look blurry: zoom out, or use a larger photo</span>');
        $("peFacts").innerHTML = "Visitors get <b>" + outW + " × " + Math.round(outW / RATIO) + "</b>, " + quality + "."
            + (st.mode !== "fill" && Math.abs(st.w / st.h - RATIO) > 0.01 ? " Pale bands fill the sides, so nothing is cut off." : "")
            + " Your full photo is kept for later changes.";
    }

    function showTag(text) {
        const tag = $("peTag");
        tag.textContent = text;
        tag.classList.add("is-on");
        window.clearTimeout(E.tagTimer);
        E.tagTimer = window.setTimeout(function () { tag.classList.remove("is-on"); }, 900);
    }

    function say(text) {
        $("peLive").textContent = text;
    }

    function zoomTag() {
        return "Zoom " + Math.round(zoomOf(E.st) * 100) + "%";
    }

    /* ---------- History ---------- */

    function commit() {
        window.clearTimeout(E.commitTimer);
        if (!E.open) {
            return;
        }
        const snapshot = copy(E.st);
        const last = E.history[E.history.length - 1];
        if (last && JSON.stringify(last) === JSON.stringify(snapshot)) {
            return;
        }
        E.history.push(snapshot);
        if (E.history.length > 60) {
            E.history.shift();
        }
        E.future = [];
        syncControls();
    }

    function commitSoon() {
        window.clearTimeout(E.commitTimer);
        E.commitTimer = window.setTimeout(commit, 450);
    }

    function restore(snapshot) {
        E.st = copy(snapshot);
        buildBase();
        fitView(false);
        draw();
    }

    function undo() {
        commit();
        if (E.history.length < 2) {
            return;
        }
        E.future.push(E.history.pop());
        restore(E.history[E.history.length - 1]);
        keepFocus("undo", "redo");
        say("Undone");
    }

    function redo() {
        if (!E.future.length) {
            return;
        }
        const next = E.future.pop();
        E.history.push(next);
        restore(next);
        keepFocus("redo", "undo");
        say("Redone");
    }

    /** A button that has just been disabled loses the focus; give it to its partner, or the photo. */
    function keepFocus(used, partner) {
        const box = $("peDialog");
        const button = box.querySelector('[data-pe="' + used + '"]');
        if (document.activeElement === button && button.disabled) {
            const other = box.querySelector('[data-pe="' + partner + '"]');
            (other.disabled ? $("peStage") : other).focus({ preventScroll: true });
        }
    }

    /* ---------- Changes ---------- */

    /** Zoom, keeping the frame the same size on the screen. */
    function setZoom(z) {
        const st = E.st;
        const aspect = aspectOf(st);
        const oldW = st.w;
        z = Math.min(4, Math.max(1, z));
        st.w = widest(st, aspect) / z;
        st.h = st.w / aspect;
        if (st.mode === "whole" && z > 1.005) {
            st.mode = "free";
        }
        clampCenter(st);
        E.view.s *= oldW / st.w;
        requestDraw();
    }

    function setAngle(a) {
        const st = E.st;
        const z = zoomOf(st);
        const aspect = aspectOf(st);
        const oldW = st.w;
        st.a = Math.min(MAX_TILT, Math.max(-MAX_TILT, a));
        st.w = widest(st, aspect) / z;
        st.h = st.w / aspect;
        clampCenter(st);
        E.view.s *= oldW / st.w;
        requestDraw();
    }

    /** Moves the photo under the frame by a distance on the screen. */
    function pan(dx, dy) {
        const st = E.st;
        const t = rad(st.a);
        const s = E.view.s;
        st.cx -= (dx * Math.cos(t) + dy * Math.sin(t)) / s;
        st.cy -= (-dx * Math.sin(t) + dy * Math.cos(t)) / s;
        clampCenter(st);
        requestDraw();
    }

    function wholeCrop(st) {
        const aspect = E.W / E.H;
        st.w = widest(st, aspect);
        st.h = st.w / aspect;
        st.cx = E.W / 2;
        st.cy = E.H / 2;
    }

    /** A quarter turn of the photo (dir 1 = right); the same part of it stays in the middle. */
    function turn(dir) {
        const st = E.st;
        const W = E.W;
        const H = E.H;
        const z = zoomOf(st);
        const cx = dir > 0 ? H - st.cy : st.cy;
        const cy = dir > 0 ? st.cx : W - st.cx;
        st.q = (st.q + (st.f ? -dir : dir) + 4) % 4;
        buildBase();
        st.cx = cx;
        st.cy = cy;
        if (st.mode === "fill") {
            st.w = widest(st, RATIO) / z;
            st.h = st.w / RATIO;
        } else if (st.mode === "whole") {
            wholeCrop(st);
        } else {
            const w = st.h;
            st.h = st.w;
            st.w = w;
            const fit = Math.min(1, widest(st, st.w / st.h) / st.w);
            st.w *= fit;
            st.h *= fit;
        }
        clampCenter(st);
        fitView(true);
        commit();
        say(dir > 0 ? "Turned right" : "Turned left");
    }

    function mirror() {
        const st = E.st;
        st.f = !st.f;
        st.cx = E.W - st.cx;
        st.a = -st.a;
        buildBase();
        clampCenter(st);
        draw();
        commit();
        say(st.f ? "Mirrored" : "Not mirrored");
    }

    function setMode(mode) {
        const st = E.st;
        if (mode === st.mode) {
            return;
        }
        if (mode === "fill") {
            if (st.w / st.h > RATIO) {
                st.w = st.h * RATIO;
            } else {
                st.h = st.w / RATIO;
            }
        } else if (mode === "whole") {
            wholeCrop(st);
        }
        st.mode = mode;
        clampCenter(st);
        fitView(true);
        commit();
        say(mode === "fill" ? "Fill the 4:3 frame" : (mode === "whole" ? "Whole photo, with bands" : "Free crop: drag the frame's corners and sides"));
    }

    function reset() {
        E.st = fresh(E.original.width, E.original.height);
        buildBase();
        fitView(true);
        draw();
        commit();
        say("Back to the photo as it was taken");
    }

    /* ---------- Dragging the frame's corners and sides ---------- */

    /** The crop a frame on the screen would make, while dragging (the photo stays still). */
    function cropFor(rect, drag) {
        const st = Object.assign({}, drag.st0);
        const s = drag.view0.s;
        const t = rad(st.a);
        const dx = (rect.l + rect.r) / 2 - drag.view0.fx;
        const dy = (rect.t + rect.b) / 2 - drag.view0.fy;
        st.w = (rect.r - rect.l) / s;
        st.h = (rect.b - rect.t) / s;
        st.cx = drag.st0.cx + (dx * Math.cos(t) + dy * Math.sin(t)) / s;
        st.cy = drag.st0.cy + (-dx * Math.sin(t) + dy * Math.cos(t)) / s;
        return st;
    }

    function rectFits(rect, drag) {
        if (rect.r - rect.l < 48 || rect.b - rect.t < 36 || rect.l < 2 || rect.t < 2 || rect.r > E.stageW - 2 || rect.b > E.stageH - 2) {
            return false;
        }
        return insidePhoto(cropFor(rect, drag));
    }

    function resizeTo(x, y) {
        const drag = E.drag;
        const r0 = drag.rect0;
        const h = drag.handle;
        const dx = x - drag.x0;
        const dy = y - drag.y0;
        const want = Object.assign({}, r0);
        if (h.indexOf("w") !== -1) { want.l = r0.l + dx; }
        if (h.indexOf("e") !== -1) { want.r = r0.r + dx; }
        if (h.indexOf("n") !== -1) { want.t = r0.t + dy; }
        if (h.indexOf("s") !== -1) { want.b = r0.b + dy; }
        if (drag.st0.mode === "fill" && h.length === 2) {
            // The corner keeps 4:3: the larger of the two moves wins, from the opposite corner.
            let w = want.r - want.l;
            let hh = want.b - want.t;
            if (w / hh > RATIO) { hh = w / RATIO; } else { w = hh * RATIO; }
            if (h.indexOf("w") !== -1) { want.l = r0.r - w; } else { want.r = r0.l + w; }
            if (h.indexOf("n") !== -1) { want.t = r0.b - hh; } else { want.b = r0.t + hh; }
        }
        if (want.r - want.l < 0 || want.b - want.t < 0) {
            return;
        }
        let rect = want;
        if (!rectFits(want, drag)) {
            // As far towards the pointer as the photo and the stage allow
            let lo = 0;
            let hi = 1;
            for (let i = 0; i < 14; i += 1) {
                const mid = (lo + hi) / 2;
                const probe = { l: r0.l + (want.l - r0.l) * mid, t: r0.t + (want.t - r0.t) * mid, r: r0.r + (want.r - r0.r) * mid, b: r0.b + (want.b - r0.b) * mid };
                if (rectFits(probe, drag)) { lo = mid; } else { hi = mid; }
            }
            rect = { l: r0.l + (want.l - r0.l) * lo, t: r0.t + (want.t - r0.t) * lo, r: r0.r + (want.r - r0.r) * lo, b: r0.b + (want.b - r0.b) * lo };
        }
        const next = cropFor(rect, drag);
        if (next.mode === "whole") {
            next.mode = "free";
        }
        E.st = next;
        E.view = { s: drag.view0.s, fx: (rect.l + rect.r) / 2, fy: (rect.t + rect.b) / 2 };
        requestDraw();
    }

    /* ---------- Pointer, wheel and keys on the stage ---------- */

    function pointerXY(event) {
        const box = $("peStage").getBoundingClientRect();
        return { x: event.clientX - box.left, y: event.clientY - box.top };
    }

    function pinchInfo() {
        const points = Array.from(E.pointers.values());
        const a = points[0];
        const b = points[1];
        return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    }

    function startDrag(event) {
        const stage = $("peStage");
        if (!E.open || (event.pointerType === "mouse" && event.button !== 0)) {
            return;
        }
        event.preventDefault();
        stage.focus({ preventScroll: true });
        const point = pointerXY(event);
        E.pointers.set(event.pointerId, point);
        try {
            stage.setPointerCapture(event.pointerId);
        } catch (error) {
            // A pointer the browser no longer tracks; the drag still works over the stage.
        }
        window.cancelAnimationFrame(E.tween);
        if (E.pointers.size === 2) {
            const info = pinchInfo();
            E.drag = { kind: "pinch", d0: info.d, z0: zoomOf(E.st), mx: info.mx, my: info.my };
        } else if (E.pointers.size === 1) {
            const handle = event.target.closest(".pe-h");
            E.drag = handle
                ? { kind: "handle", handle: handle.dataset.h, x0: point.x, y0: point.y, rect0: frameRect(), st0: copy(E.st), view0: Object.assign({}, E.view) }
                : { kind: "pan", x: point.x, y: point.y };
        }
        $("peFrame").classList.add("is-active");
        stage.classList.add("is-dragging");
    }

    function moveDrag(event) {
        if (!E.drag || !E.pointers.has(event.pointerId)) {
            return;
        }
        const point = pointerXY(event);
        E.pointers.set(event.pointerId, point);
        if (E.drag.kind === "pan") {
            pan(point.x - E.drag.x, point.y - E.drag.y);
            E.drag.x = point.x;
            E.drag.y = point.y;
        } else if (E.drag.kind === "pinch" && E.pointers.size === 2) {
            const info = pinchInfo();
            setZoom(E.drag.z0 * info.d / Math.max(1, E.drag.d0));
            pan(info.mx - E.drag.mx, info.my - E.drag.my);
            E.drag.mx = info.mx;
            E.drag.my = info.my;
            showTag(zoomTag());
        } else if (E.drag.kind === "handle") {
            resizeTo(point.x, point.y);
        }
    }

    function endDrag(event) {
        if (!E.pointers.has(event.pointerId)) {
            return;
        }
        E.pointers.delete(event.pointerId);
        const drag = E.drag;
        if (E.pointers.size === 1 && drag && drag.kind === "pinch") {
            const rest = Array.from(E.pointers.values())[0];
            E.drag = { kind: "pan", x: rest.x, y: rest.y };
            return;
        }
        if (E.pointers.size) {
            return;
        }
        E.drag = null;
        $("peFrame").classList.remove("is-active");
        $("peStage").classList.remove("is-dragging");
        if (drag && drag.kind === "handle") {
            fitView(true);
        }
        commit();
    }

    function onWheel(event) {
        if (!E.open) {
            return;
        }
        event.preventDefault();
        setZoom(zoomOf(E.st) * Math.exp(-event.deltaY * 0.0015));
        showTag(zoomTag());
        commitSoon();
    }

    function onStageKey(event) {
        const step = event.shiftKey ? 40 : 8;
        const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        if (moves[event.key]) {
            event.preventDefault();
            pan(moves[event.key][0], moves[event.key][1]);
            commitSoon();
        } else if (event.key === "+" || event.key === "=") {
            event.preventDefault();
            setZoom(zoomOf(E.st) * 1.1);
            showTag(zoomTag());
            commitSoon();
        } else if (event.key === "-" || event.key === "_") {
            event.preventDefault();
            setZoom(zoomOf(E.st) / 1.1);
            showTag(zoomTag());
            commitSoon();
        }
    }

    function syncCompare() {
        $("peDialog").querySelectorAll(".pe-compare [data-compare]").forEach(function (button) {
            const on = button.dataset.compare === E.compare;
            button.classList.toggle("is-on", on);
            button.setAttribute("aria-pressed", String(on));
        });
        const label = $("peShotLabel");
        if (label) {
            label.hidden = E.compare !== "none";
        }
        queuePreview();
    }

    function wire(box) {
        const stage = $("peStage");
        stage.addEventListener("pointerdown", startDrag);
        stage.addEventListener("pointermove", moveDrag);
        stage.addEventListener("pointerup", endDrag);
        stage.addEventListener("pointercancel", endDrag);
        stage.addEventListener("wheel", onWheel, { passive: false });
        stage.addEventListener("keydown", onStageKey);
        box.addEventListener("click", function (event) {
            const button = event.target.closest("button");
            if (!button || !E.open || button.disabled) {
                return;
            }
            const act = button.dataset.pe;
            if (act === "cancel") { cancel(); }
            else if (act === "apply") { apply(); }
            else if (E.applying) { return; }
            else if (act === "left") { turn(-1); }
            else if (act === "right") { turn(1); }
            else if (act === "mirror") { mirror(); }
            else if (act === "undo") { undo(); }
            else if (act === "redo") { redo(); }
            else if (act === "reset") { reset(); }
            else if (act === "zoom-in" || act === "zoom-out") {
                setZoom(zoomOf(E.st) * (act === "zoom-in" ? 1.15 : 1 / 1.15));
                showTag(zoomTag());
                commit();
                say(zoomTag().replace("%", " percent"));
            } else if (button.dataset.mode) {
                setMode(button.dataset.mode);
            } else if (button.dataset.compare) {
                E.compare = button.dataset.compare;
                syncCompare();
            }
        });
        // The frame choices move with the arrow keys, as one group
        box.querySelector(".pe-shape").addEventListener("keydown", function (event) {
            const order = ["fill", "whole", "free"];
            const delta = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0);
            if (!delta || !E.open) {
                return;
            }
            event.preventDefault();
            const next = order[(order.indexOf(E.st.mode) + delta + order.length) % order.length];
            setMode(next);
            box.querySelector('.pe-shape [data-mode="' + next + '"]').focus();
        });
        $("peAngle").addEventListener("input", function (event) {
            if (!E.open) {
                return;
            }
            const angle = Number(event.target.value);
            setAngle(angle);
            $("peFrame").classList.add("is-active");
            showTag("Straighten " + (angle === 0 ? "0°" : (angle > 0 ? "+" : "−") + Math.abs(angle) + "°"));
        });
        $("peAngle").addEventListener("change", function () {
            $("peFrame").classList.remove("is-active");
            commit();
        });
        $("peAngle").addEventListener("dblclick", function () {
            if (E.open) {
                setAngle(0);
                commit();
            }
        });
        $("peZoom").addEventListener("input", function (event) {
            if (E.open) {
                setZoom(Number(event.target.value) / 100);
            }
        });
        $("peZoom").addEventListener("change", commit);
        // On the document, so the keys still work when the focused button has just been disabled.
        document.addEventListener("keydown", function (event) {
            if (!E.open || E.applying) {
                return;
            }
            const key = event.key.toLowerCase();
            if ((event.ctrlKey || event.metaKey) && key === "z" && !event.shiftKey) {
                event.preventDefault();
                undo();
            } else if ((event.ctrlKey || event.metaKey) && (key === "y" || (key === "z" && event.shiftKey))) {
                event.preventDefault();
                redo();
            }
        });
        // Esc is Cancel: nothing applied, the step keeps the photo it had.
        box.addEventListener("cancel", function (event) {
            event.preventDefault();
            cancel();
        });
        new ResizeObserver(function () {
            if (!E.open) {
                return;
            }
            sizeStage();
            fitView(false);
            draw();
        }).observe(stage);
    }

    return {
        RATIO: RATIO,
        read: read,
        fromUrl: fromUrl,
        isFourThree: isFourThree,
        fresh: fresh,
        usable: usable,
        make: make,
        originalBlob: originalBlob,
        open: open,
        // For the browser checks (tools/step_photo_editor_check.mjs is not shipped; see INDOOR_DIRECTIONS.md).
        state: function () { return E.open ? copy(E.st) : null; },
    };
})();
