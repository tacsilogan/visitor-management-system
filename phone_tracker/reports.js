/*
 * The Admin's Reports page and the report viewer (REPORTS.md): a report for each part, or the parts
 * chosen in one Full report, as a PDF, a picture or an Excel file, or printed. The numbers come from
 * admin_report.php; the drawing is in report_draw.js, report_map.js, report_pages.js and
 * report_excel.js. admin.js starts it and gives it the parts of the dashboard it uses.
 */
window.AdminReports = (function () {
    "use strict";

    const Kit = window.ReportKit;
    const { PARTS, SAY, Page, xml, many, pct, minutesText, partName, percentText } = Kit;
    const PERIODS = { today: "Today", week: "This week", month: "This month", last: "Last month", quarter: "This quarter", dates: "Choose dates" };
    const KINDS = { pdf: ["PDF", "To print or send"], png: ["Picture", "For slides and documents"], xlsx: ["Excel", "The numbers, to work with"] };
    const PICTURE_WIDTH = 2700;
    const ICONS = {
        down: "M12 3v12M7 10l5 5 5-5M5 21h14",
        trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
        clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0a9 9 0 0 1 18 0",
        office: "M4 21V7l8-4 8 4v14M9 21v-5h6v5M8 10h.01M12 10h.01M16 10h.01",
        people: "M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20M13 7.5a3.5 3.5 0 1 1-7 0a3.5 3.5 0 0 1 7 0M17 11a3 3 0 1 0 0-6M21 20v-1.5a4 4 0 0 0-3-3.9",
        cross: "M9 9l6 6M15 9l-6 6M21 12a9 9 0 1 1-18 0a9 9 0 0 1 18 0",
        plus: "M12 8v8M8 12h8M21 12a9 9 0 1 1-18 0a9 9 0 0 1 18 0",
    };

    const S = {
        period: "month", from: "", to: "", office: "",
        R: null, request: 0, loading: false, error: "",
        // The viewer: which part ("full" for the Full report), the kind of file and what goes in it.
        key: "full", kind: "pdf", sign: true, drawn: false,
        parts: new Set(Object.keys(PARTS).filter((key) => key !== "list")),
        zoom: 1, sheet: 0, made: [],
    };
    // From admin.js: api, toast, showSheet, closeSheets, print, me.
    let admin = null;

    const byId = (id) => document.getElementById(id);
    const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
    const bold = (text) => xml(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    const plain = (text) => text.replace(/\*\*/g, "");
    const isoDay = (date) => date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
    const viewerOpen = () => byId("rpViewer").open;

    /* ---------- The numbers ---------- */

    /** The period and office chosen, for the address of admin_report.php or the route map. */
    function query() {
        const params = new URLSearchParams({ period: S.period });
        if (S.period === "dates") {
            params.set("from", S.from);
            params.set("to", S.to);
        }
        if (S.office) {
            params.set("office", S.office);
        }
        return params;
    }

    /** Gets the numbers. names: also every visit with the visitor's name (kept in Activity). */
    async function load(names) {
        const request = ++S.request;
        const params = query();
        if (names) {
            params.set("list", "1");
        }
        S.loading = true;
        S.error = "";
        byId("rpRange").textContent = "Loading…";
        if (viewerOpen()) {
            drawViewer();
        }
        const [data] = await Promise.all([admin.api("admin_report.php?" + params), Kit.ready()]);
        if (request !== S.request) {
            return;
        }
        S.loading = false;
        if (!data.success) {
            S.error = data.message || "Could not load the report.";
            byId("rpRange").textContent = S.error;
            if (viewerOpen()) {
                drawViewer();
            }
            return;
        }
        const R = Kit.reportFrom(data, admin.me());
        S.R = R;
        S.office = R.office;
        drawAll();
        if (await Kit.takePicture(R.map) && S.R === R) {
            // The walks are drawn at once; the campus under them comes when its picture is ready.
            drawMapCard();
            if (viewerOpen() && S.kind !== "xlsx" && keysNow().includes("map")) {
                makePages();
                drawPreview(true);
            }
        }
    }

    function drawAll() {
        drawPage();
        if (viewerOpen()) {
            drawViewer();
        }
    }

    /* ---------- The Reports page ---------- */

    function gridOf(sheet) {
        const number = sheet.columns.map((_, index) => index > 0 && sheet.rows.some((row) => typeof row[index] === "number"));
        const cell = (value, index) => `<td${number[index] ? ' class="is-number"' : ""}>${value === null || value === undefined ? "" : typeof value === "number" ? value.toLocaleString("en-US") : xml(value.text ?? value)}</td>`;
        return '<table class="rp-table"><thead><tr>' + sheet.columns.map((column, index) => `<th${number[index] ? ' class="is-number"' : ""}>${xml(column[0])}</th>`).join("") + "</tr></thead><tbody>"
            + sheet.rows.map((row, n) => `<tr${sheet.total && n === sheet.rows.length - 1 ? ' class="is-total"' : ""}>${row.map(cell).join("")}</tr>`).join("") + "</tbody></table>";
    }

    function officeOptions() {
        const names = Object.entries(S.R ? S.R.officeNames : {}).sort((a, b) => a[1].localeCompare(b[1]));
        return '<option value="">All offices</option>' + names.map(([code, name]) => `<option value="${xml(code)}"${code === S.office ? " selected" : ""}>${xml(name)}</option>`).join("");
    }

    function drawPeriods() {
        byId("rpPeriods").querySelectorAll("button").forEach((button) => {
            button.setAttribute("aria-pressed", String(button.dataset.rpPeriod === S.period));
        });
        byId("rpDates").hidden = S.period !== "dates";
    }

    /** What changed since the period before: "▲ 5 (12 before)". */
    function changeText(now, before, text = String) {
        if (now === null || before === null) {
            return "nothing to compare";
        }
        return now === before ? "same as before" : `${now > before ? "▲" : "▼"} ${text(Math.abs(now - before))} (${text(before)} before)`;
    }

    /** An icon for each sentence of "What stands out". */
    function sentenceIcon(text) {
        const kinds = [[/^\*\*Visits are/, "trend"], [/^\*\*Busiest time/, "clock"], [/came as a group/, "people"], [/didn’t come|not let in/, "cross"], [/added while/, "plus"], [/gets the most|to answer/, "office"]];
        return icon((kinds.find(([pattern]) => pattern.test(text)) || ["", "trend"])[1]);
    }

    function drawPage() {
        const { R } = S;
        const { now, before } = R;
        drawPeriods();
        byId("rpOffice").innerHTML = officeOptions();
        byId("rpRange").textContent = `${R.range}, compared with ${R.period.before}.`;
        byId("rpBody").hidden = false;
        byId("rpKpis").innerHTML = [
            ["Visits", now.visits.toLocaleString("en-US"), changeText(now.visits, before.visits), many(now.people, "person", "people") + " in all"],
            ["Average visit", minutesText(now.average), changeText(now.average, before.average, minutesText)],
            ["Answered in time", percentText(now.in_time), now.expired ? many(now.expired, "request", "requests") + " expired" : "No request expired"],
            ["Didn’t come", now.no_show, now.approved ? pct(now.no_show, now.approved) + "% of approved" : "Nobody was approved"],
        ].map(([label, value, ...notes]) => `<div class="rp-kpi"><span>${label}</span><strong>${value}</strong>${notes.map((note) => `<small>${xml(note)}</small>`).join("")}</div>`).join("");
        byId("rpStand").innerHTML = SAY.summary(R).map((text) => `<li>${sentenceIcon(text)}<span>${bold(text)}</span></li>`).join("");

        byId("rpDaysTitle").textContent = partName("days", R);
        const open = Kit.openDays(R);
        byId("rpDaysNote").textContent = R.period.unit === "day" && open.count > 3 && open.average ? `Dashed line: ${Kit.oneDecimal(open.average)} visits on an average working day` : "";
        byId("rpDaysTable").innerHTML = gridOf(Kit.SHEETS.days(R)[0]);

        const barRow = (name, number, note, share) => `<li><b>${xml(name)}</b><b>${number}</b>${note ? `<small>${xml(note)}</small>` : ""}<i style="--v:${share * 100}%"></i></li>`;
        const mostVisits = Math.max(1, ...R.offices.map((office) => office.visits));
        byId("rpOffices").innerHTML = R.offices.map((office) => {
            const note = [office.answer_minutes === null ? "" : "answers in " + minutesText(office.answer_minutes), office.expired ? office.expired + " expired" : ""].filter(Boolean).join(" · ");
            return barRow(office.name, office.visits, note, office.visits / mostVisits);
        }).join("") || '<li class="ofc-note">No offices yet.</li>';
        const mostReasons = Math.max(1, ...R.reasons.map((reason) => reason.visits));
        byId("rpReasons").innerHTML = R.reasons.map((reason) => barRow(reason.name, `${reason.visits} · ${pct(reason.visits, now.visits)}%`, "", reason.visits / mostReasons)).join("")
            || '<li class="ofc-note">No visits in this period.</li>';

        byId("rpMapSays").innerHTML = SAY.map(R).map((text) => `<li>${bold(text)}</li>`).join("");
        byId("rpListNote").textContent = now.visits > R.latest.length ? `The last ${R.latest.length} of ${many(now.visits, "visit", "visits")}. The download has them all, with names.`
            : now.visits ? "The download has visitors’ names." : "No visits in this period.";
        byId("rpList").hidden = !now.visits;
        byId("rpList").innerHTML = gridOf({ columns: Kit.SHEETS.list(R)[0].columns, rows: Kit.visitRows(R, R.latest) });
        drawCharts();
    }

    /** The drawn charts are made at the size they are shown, so the text stays readable. */
    function drawCharts() {
        const { R } = S;
        const wide = byId("rpDaysChart").clientWidth;
        if (!R || !wide) {
            return;
        }
        const days = new Page(wide, 262);
        Kit.dayChart(days, R, 0, 0, wide, 260, 1.6, false);
        byId("rpDaysChart").innerHTML = Kit.toSVG(days, plain(SAY.days(R)[0]), true);

        const hoursWide = byId("rpHours").clientWidth;
        const small = hoursWide < 420;
        const hours = new Page(hoursWide, 400);
        hours.h = Kit.hourGrid(hours, R, 0, 0, hoursWide, { f: small ? 1.46 : 1.55, high: 38, small });
        byId("rpHours").innerHTML = Kit.toSVG(hours, plain(SAY.hours(R)[0]), true);
        drawMapCard();
    }

    function drawMapCard() {
        const { R } = S;
        const host = byId("rpMap");
        const room = host.clientWidth;
        if (!room) {
            return;
        }
        // On a phone the map keeps a readable size and slides sideways.
        const wide = Math.max(760, room);
        const map = new Page(wide, wide < 900 ? 470 : 540);
        Kit.drawMap(map, { x: 0, y: 0, w: wide, h: map.h }, R.map, { labels: true, office: R.map.count ? R.office : "", f: wide < 900 ? 1.55 : 1.65, r: 12 });
        const slid = host.firstChild ? host.scrollLeft : (wide - room) / 2;
        host.innerHTML = Kit.toSVG(map, "Walking routes map");
        host.firstChild.style.width = wide + "px";
        host.scrollLeft = slid;
        const keyWide = byId("rpMapKey").clientWidth;
        const key = new Page(keyWide, 300);
        key.h = Kit.mapKey(key, 1, 0, keyWide - 2, R.map, { f: 1.7, office: R.office }) + 4;
        byId("rpMapKey").innerHTML = Kit.toSVG(key, "What the lines and signs mean") + (R.map.picture ? '<small class="ofc-note">© OpenStreetMap contributors, OpenFreeMap</small>' : "");
    }

    /* ---------- The report viewer ---------- */

    const keysNow = () => (S.key === "full" ? Object.keys(PARTS).filter((key) => S.parts.has(key)) : [S.key]);
    const nameNow = () => (S.key === "full" ? "Full report" : partName(S.key, S.R));
    const slug = (text) => text.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const fileNow = () => [S.key === "full" ? "full-report" : PARTS[S.key].file, S.office ? slug(S.R.officeLabel) : "", slug(S.R.range)].filter(Boolean).join("-") + "." + S.kind;
    /** The names are asked for only when their part is opened. */
    const needsNames = () => S.R.list === null && keysNow().includes("list");
    const isReady = () => !S.loading && !S.error && keysNow().length > 0 && !needsNames();

    function open(key) {
        if (!S.R) {
            return;
        }
        Object.assign(S, { key, kind: "pdf", zoom: 1, sheet: 0 });
        showOptions(false);
        admin.showSheet(byId("rpViewer"));
        drawViewer();
        byId("rpClose").focus();
        // Early, so the file is quick to make.
        Kit.pdfReady().catch(() => {});
    }

    function showOptions(shown) {
        byId("rpSide").classList.toggle("is-open", shown);
        byId("rpMore").setAttribute("aria-expanded", String(shown));
        byId("rpMore").textContent = shown ? "Hide options" : "Options";
    }

    /** New choices in the panel, at the same place and with the same one in focus. */
    function fillOptions(html) {
        const options = byId("rpOptions");
        const place = options.scrollTop;
        const focused = options.contains(document.activeElement) ? document.activeElement : null;
        const { rpTick: part, rpSet: what } = focused ? focused.dataset : {};
        const again = part ? `[data-rp-tick="${part}"]` : what ? `[data-rp-set="${what}"]` : focused ? `[name="rpKind"][value="${focused.value}"]` : "";
        options.innerHTML = html;
        options.scrollTop = place;
        const same = again && options.querySelector(again);
        if (same) {
            same.focus({ preventScroll: true });
        }
    }

    function drawViewer() {
        const { R } = S;
        const full = S.key === "full";
        const noPicture = full || S.key === "list";
        if (noPicture && S.kind === "png") {
            S.kind = "pdf";
        }
        const strip = byId("rpParts");
        strip.innerHTML = ["full"].concat(Object.keys(PARTS)).map((key) => `<button type="button" data-rp-part="${key}" aria-pressed="${key === S.key}">${key === "full" ? "Full report" : partName(key, R)}</button>`).join("");
        const on = strip.querySelector('[aria-pressed="true"]');
        if (on.offsetLeft < strip.scrollLeft || on.offsetLeft + on.offsetWidth > strip.scrollLeft + strip.clientWidth) {
            strip.scrollLeft = on.offsetLeft - 40;
        }
        byId("rpTitle").textContent = nameNow();

        const withMap = keysNow().includes("map");
        const tick = (what, checked, text, note) => `<label class="rp-tick"><input type="checkbox" ${what}${checked ? " checked" : ""}><span>${text}${note ? `<small>${note}</small>` : ""}</span></label>`;
        const parts = Object.keys(PARTS).map((key) => tick(`data-rp-tick="${key}"`, S.parts.has(key), partName(key, R), key === "list" ? "Has visitors’ names" : "")).join("");
        const kinds = Object.entries(KINDS).filter(([kind]) => !noPicture || kind !== "png")
            .map(([kind, [name, note]]) => `<label class="rp-kind"><input type="radio" name="rpKind" value="${kind}"${kind === S.kind ? " checked" : ""}><span>${name}<small>${note}</small></span></label>`).join("");
        const periods = Object.entries(PERIODS).filter(([key]) => key !== "dates" || S.period === "dates")
            .map(([key, name]) => `<option value="${key}"${key === S.period ? " selected" : ""}>${key === "dates" ? xml(R.range) : name}</option>`).join("");
        const also = (withMap && S.kind !== "xlsx" ? tick('data-rp-set="drawn"', S.drawn, "The routes drawn in Campus map") : "")
            + (S.kind === "pdf" ? tick('data-rp-set="sign"', S.sign, "Lines to sign", "Prepared by and Noted by") : "");
        fillOptions((full ? `<fieldset><legend>Parts in this report</legend>${parts}</fieldset>` : "")
            + `<fieldset><legend>Save as</legend><div class="rp-kinds">${kinds}</div></fieldset>`
            + `<label class="rp-field"><span>Period</span><select data-rp-set="period">${periods}</select></label>`
            + `<label class="rp-field"><span>Office</span><select data-rp-set="office">${officeOptions()}</select></label>`
            + (also ? `<fieldset><legend>Also show</legend>${also}</fieldset>` : ""));

        if (needsNames() && !S.loading && !S.error) {
            load(true);
            return;
        }
        byId("rpSave").innerHTML = icon("down") + "Download " + KINDS[S.kind][0];
        byId("rpSave").disabled = !isReady();
        byId("rpPrint").hidden = S.kind !== "pdf";
        byId("rpPrint").disabled = !isReady();
        byId("rpZoom").hidden = S.kind === "xlsx";
        byId("rpFile").textContent = isReady() ? fileNow() : "";
        makePages();
        drawPreview(false);
    }

    /** The pages of the PDF, or the one picture. */
    function makePages() {
        const { R } = S;
        R.maker = admin.me();
        if (!isReady() || S.kind === "xlsx") {
            S.made = [];
        } else if (S.kind === "png") {
            S.made = [Kit.makePicture(S.key, R, { drawn: S.drawn })];
        } else {
            S.made = Kit.makeReport(keysNow(), R, { full: S.key === "full", sign: S.sign, drawn: S.drawn }).pages;
        }
    }

    /** keep: stay at the same place on the pages (another size, or the campus picture arrived). */
    function drawPreview(keep) {
        const area = byId("rpPages");
        const place = area.scrollTop / Math.max(1, area.scrollHeight);
        const about = `${S.R.range} · ${S.R.officeLabel}`;
        const message = S.loading ? "Loading…" : S.error || (keysNow().length ? "" : "Tick at least one part.");
        if (message) {
            byId("rpMeta").textContent = S.loading ? "Loading…" : about;
            area.innerHTML = `<p class="ofc-note">${xml(message)}</p>`;
            return;
        }
        if (S.kind === "xlsx") {
            const sheets = Kit.sheetsOf(keysNow(), S.R);
            S.sheet = Math.min(S.sheet, sheets.length - 1);
            byId("rpMeta").textContent = `${about} · ${many(sheets.length, "sheet", "sheets")}`;
            const tabs = sheets.map((sheet, index) => `<button type="button" data-rp-sheet="${index}" aria-pressed="${index === S.sheet}">${xml(sheet.name)}</button>`).join("");
            area.innerHTML = `<div class="rp-book"><div class="rp-grid">${gridOf(sheets[S.sheet])}</div>${sheets.length > 1 ? `<div class="rp-book-tabs" role="group" aria-label="Sheets">${tabs}</div>` : ""}</div>`;
            return;
        }
        byId("rpMeta").textContent = `${about} · ${S.kind === "png" ? "1 picture" : many(S.made.length, "page", "pages")}`;
        const room = area.clientWidth - (window.innerWidth <= 860 ? 24 : 48);
        const size = (page) => Math.round(Math.min(room, page.w > page.h ? 1180 : 800) * S.zoom);
        const title = (page, index) => (S.made.length > 1 ? `${page.label}, page ${index + 1} of ${S.made.length}` : page.label);
        area.innerHTML = '<div class="rp-sheets">' + S.made.map((page, index) => `<figure class="rp-sheet" style="width:${size(page)}px;aspect-ratio:${page.w}/${page.h}">${Kit.toSVG(page, title(page, index))}</figure>`).join("") + "</div>";
        area.scrollTop = keep ? place * area.scrollHeight : 0;
        area.scrollLeft = keep ? (area.scrollWidth - area.clientWidth) / 2 : 0;
    }

    /* ---------- Saving and printing ---------- */

    /** The campus picture takes a moment: a file made earlier would have a plain map. */
    async function withPicture() {
        if (S.kind !== "xlsx" && keysNow().includes("map") && !S.R.map.picture && await Kit.takePicture(S.R.map)) {
            makePages();
            drawPreview(true);
        }
    }

    async function makeFile() {
        await withPicture();
        if (S.kind === "xlsx") {
            return Kit.toXLSX(Kit.sheetsOf(keysNow(), S.R), S.R);
        }
        return S.kind === "png" ? Kit.toPNG(S.made[0], PICTURE_WIDTH) : Kit.toPDF(S.made, { title: `${nameNow()}, ${S.R.range}`, author: S.R.maker.name });
    }

    /** Runs a slow step with the button saying so. */
    async function whileBusy(button, label, run) {
        const text = button.innerHTML;
        button.disabled = true;
        button.textContent = label;
        try {
            await run();
        } finally {
            button.innerHTML = text;
            button.disabled = !isReady();
        }
    }

    function save() {
        const name = fileNow();
        return whileBusy(byId("rpSave"), "Making the file…", async () => {
            try {
                const link = document.createElement("a");
                link.href = URL.createObjectURL(await makeFile());
                link.download = name;
                document.body.append(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
                admin.toast("Saved " + name);
            } catch (error) {
                console.warn("Reports: " + error.message);
                admin.toast("The file was not saved. Press Download to try again.", "error");
            }
        });
    }

    /** Prints the same pages, each on paper of its own direction. */
    function print() {
        return whileBusy(byId("rpPrint"), "Getting ready…", async () => {
            await withPicture();
            const paper = byId("admPrint");
            paper.innerHTML = S.made.map((page) => `<div class="rp-paper${page.w > page.h ? " is-wide" : ""}">${Kit.toSVG(page)}</div>`).join("");
            // The pictures must be there before the print window opens.
            await Promise.all(Array.from(new Set(Array.from(paper.querySelectorAll("image"), (image) => image.getAttribute("href")))).map((href) => {
                const image = new Image();
                image.src = href;
                return image.decode().catch(() => {});
            }));
            admin.print("report");
        });
    }

    /* ---------- Buttons ---------- */

    function choosePeriod(period) {
        if (period !== "dates") {
            S.period = period;
            drawPeriods();
            load(false);
            return;
        }
        // The page keeps its numbers until the dates are chosen.
        byId("rpPeriods").querySelectorAll("button").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.rpPeriod === "dates")));
        byId("rpDates").hidden = false;
        const today = isoDay(new Date());
        [["rpFrom", S.from || (S.R ? isoDay(S.R.start) : today)], ["rpTo", S.to || today]].forEach(([id, value]) => {
            byId(id).max = today;
            byId(id).value = value;
        });
        byId("rpFrom").focus();
    }

    function chooseDates(event) {
        event.preventDefault();
        const [from, to] = [byId("rpFrom").value, byId("rpTo").value];
        const wrong = !from || !to ? "Choose both dates." : to < from ? "The last date is before the first one." : to > isoDay(new Date()) ? "Choose dates up to today." : "";
        byId("rpDatesError").hidden = !wrong;
        byId("rpDatesError").textContent = wrong;
        if (!wrong) {
            Object.assign(S, { period: "dates", from, to });
            load(false);
        }
    }

    function changeOption(event) {
        const input = event.target;
        const { rpTick: part, rpSet: what } = input.dataset;
        if (part) {
            S.parts[input.checked ? "add" : "delete"](part);
            drawViewer();
        } else if (input.name === "rpKind") {
            Object.assign(S, { kind: input.value, sheet: 0, zoom: 1 });
            drawViewer();
        } else if (what === "drawn" || what === "sign") {
            S[what] = input.checked;
            drawViewer();
        } else {
            S[what] = input.value;
            load(keysNow().includes("list"));
        }
    }

    /** The number under the pointer, over a chart. */
    function showTip(event) {
        const tip = byId("rpTip");
        const spot = event.target.closest ? event.target.closest(".rp [data-tip]") : null;
        tip.hidden = !spot;
        if (!spot) {
            return;
        }
        tip.textContent = spot.dataset.tip;
        const box = spot.getBoundingClientRect();
        tip.style.left = Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, box.left + box.width / 2 - tip.offsetWidth / 2)) + "px";
        tip.style.top = Math.max(8, box.top - 30) + "px";
    }

    function start(helpers) {
        admin = helpers;
        byId("rpPeriods").innerHTML = Object.entries(PERIODS).map(([key, name]) => `<button type="button" data-rp-period="${key}" aria-pressed="${key === S.period}">${name}</button>`).join("");
        document.querySelectorAll(".rp-card [data-report]").forEach((button) => {
            button.innerHTML = icon("down") + "Download";
            button.setAttribute("aria-label", "Download: " + PARTS[button.dataset.report].name);
        });
        document.addEventListener("click", (event) => {
            const button = event.target.closest ? event.target.closest("[data-report], [data-rp-period], [data-rp-part], [data-rp-zoom], [data-rp-sheet]") : null;
            if (!button) {
                return;
            }
            const { report, rpPeriod, rpPart, rpZoom, rpSheet } = button.dataset;
            if (report) {
                // From the route map too: that panel closes first.
                admin.closeSheets();
                open(report);
            } else if (rpPeriod) {
                choosePeriod(rpPeriod);
            } else if (rpPart) {
                Object.assign(S, { key: rpPart, sheet: 0, zoom: 1 });
                drawViewer();
                byId("rpParts").querySelector(`[data-rp-part="${rpPart}"]`).focus({ preventScroll: true });
            } else if (rpZoom) {
                S.zoom = rpZoom === "fit" ? 1 : Math.max(0.5, Math.min(4, S.zoom * (rpZoom === "in" ? 1.3 : 1 / 1.3)));
                drawPreview(true);
            } else if (rpSheet) {
                S.sheet = Number(rpSheet);
                drawPreview(false);
                byId("rpPages").querySelector(`[data-rp-sheet="${rpSheet}"]`).focus();
            }
        });
        byId("rpDates").addEventListener("submit", chooseDates);
        byId("rpOffice").addEventListener("change", (event) => {
            S.office = event.target.value;
            load(false);
        });
        byId("rpDaysTableBtn").addEventListener("click", (event) => {
            const table = byId("rpDaysTable");
            table.hidden = !table.hidden;
            event.currentTarget.textContent = table.hidden ? "Show as table" : "Hide the table";
            event.currentTarget.setAttribute("aria-expanded", String(!table.hidden));
        });
        byId("rpOptions").addEventListener("change", changeOption);
        byId("rpMore").addEventListener("click", () => showOptions(!byId("rpSide").classList.contains("is-open")));
        byId("rpSave").addEventListener("click", save);
        byId("rpPrint").addEventListener("click", print);
        // Another period or office chosen in the viewer is also the page's.
        byId("rpViewer").onSheetClose = () => {
            if (S.error) {
                byId("rpRange").textContent = S.error;
            }
        };
        document.addEventListener("pointermove", showTip);
        document.addEventListener("pointerdown", showTip);
        window.addEventListener("scroll", () => { byId("rpTip").hidden = true; }, true);
        let wait = 0;
        let lastWidth = window.innerWidth;
        window.addEventListener("resize", () => {
            // A phone's address bar only changes the height.
            if (window.innerWidth === lastWidth) {
                return;
            }
            lastWidth = window.innerWidth;
            window.clearTimeout(wait);
            wait = window.setTimeout(() => {
                drawCharts();
                if (viewerOpen()) {
                    drawPreview(true);
                }
            }, 150);
        });
    }

    return {
        start,
        /** The Reports page was opened: gets the numbers the first time, and fits the charts. */
        show: () => (S.R ? drawCharts() : load(false)),
        /** New numbers, when the page was opened before. */
        refresh: () => (S.R ? load(viewerOpen() && keysNow().includes("list")) : undefined),
        query,
        office: () => S.office,
        periodName: () => (S.period === "dates" ? "Chosen dates" : PERIODS[S.period]),
    };
})();
