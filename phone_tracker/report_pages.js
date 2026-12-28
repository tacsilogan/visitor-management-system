/*
 * The Reports files (REPORTS.md), part 3: the pages. reportFrom() turns the answer of
 * admin_report.php into what the pages need. Each part of the report has its own function, and
 * makeReport() puts the chosen ones together. Sizes are in points: A4 is 595 x 842.
 */
(function (Kit) {
    "use strict";

    const { COLOR, Page, widthOf, lines, fitted, paragraph, bar, many, walkText, drawMap, mapKey, distance } = Kit;

    const PARTS = {
        summary: { name: "Summary", file: "summary" },
        days: { name: "Visits per day", file: "visits-per-day" },
        offices: { name: "Offices", file: "offices" },
        reasons: { name: "Why people visit", file: "reasons" },
        hours: { name: "Busiest hours", file: "busiest-hours" },
        map: { name: "Walking routes map", file: "walking-routes" },
        list: { name: "List of visits", file: "visits" },
    };
    const SYSTEM = "ISATU Visitor Management";
    const MAP_CREDIT = "Campus map © OpenStreetMap contributors, OpenFreeMap";
    const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    // How a visit began: the short word for a table, the long one for the Summary, and its color.
    const HOW = {
        booked: ["Booked", "Booked ahead", COLOR.blue],
        walkin: ["Walk-in", "Walk-in", COLOR.teal],
        gate: ["By the guard", "Registered by the guard", COLOR.orange],
        added: ["Added inside", "Added while inside", COLOR.violet],
    };

    /* ---------- Texts ---------- */

    const sum = (list) => list.reduce((a, b) => a + b, 0);
    const pct = (part, whole) => (whole ? Math.round((part * 100) / whole) : 0);
    const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
    const oneDecimal = (value) => Math.round(value * 10) / 10;
    const dateOf = (text) => new Date(String(text).replace(" ", "T"));
    const longDate = (date) => MONTHS[date.getMonth()] + " " + date.getDate();
    const shortDate = (date) => MONTHS[date.getMonth()].slice(0, 3) + " " + date.getDate();
    const hourName = (hour) => (hour % 12 || 12) + (hour % 24 < 12 ? " AM" : " PM");
    const clock = (date) => (date.getHours() % 12 || 12) + ":" + String(date.getMinutes()).padStart(2, "0") + (date.getHours() < 12 ? " AM" : " PM");
    /** "9 to 10 AM", "11 AM to 12 PM". */
    const hourSpan = (hour) => (hour % 12 === 11 ? hourName(hour) : hour % 12 || 12) + " to " + hourName(hour + 1);
    const andList = (list) => (list.length < 2 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list[list.length - 1]);
    /** The first few, and how many more: "Cashier, CEA and 3 more". */
    const shortList = (list, most) => andList(list.length > most + 1 ? list.slice(0, most).concat([list.length - most + " more"]) : list);

    /** "12 min", "1 h 5 min", or a dash. */
    function minutesText(minutes) {
        if (minutes === null || minutes === undefined) {
            return "–";
        }
        const whole = Math.round(minutes);
        return whole < 60 ? whole + " min" : Math.floor(whole / 60) + " h" + (whole % 60 ? " " + (whole % 60) + " min" : "");
    }

    /** "December 1 – 28, 2026", "November 30 – December 4, 2026", or one day. */
    function spanText(start, end) {
        const year = ", " + end.getFullYear();
        if (start.getFullYear() !== end.getFullYear()) {
            return longDate(start) + ", " + start.getFullYear() + " – " + longDate(end) + year;
        }
        if (start.getMonth() !== end.getMonth()) {
            return longDate(start) + " – " + longDate(end) + year;
        }
        return start.getDate() === end.getDate() ? longDate(start) + year : longDate(start) + " – " + end.getDate() + year;
    }

    // What the server says when a closure has no reason written.
    const CLOSED = "closed";
    const closedText = (bucket) => (bucket.why === CLOSED ? "campus closed" : "campus closed (" + bucket.why + ")");
    const partName = (key, R) => (key === "days" ? "Visits per " + R.period.unit : PARTS[key].name);
    const percentText = (value) => (value === null ? "–" : value + "%");
    /** Several offices in one visit: the visits are then more than the visitors. */
    const hasTours = (R) => R.now.people - R.now.with_visitors < R.now.visits;

    /* ---------- The server's answer ---------- */

    /** data: the answer of admin_report.php. maker: {name, position} of who makes the report. */
    function reportFrom(data, maker) {
        const start = dateOf(data.range.start);
        const end = dateOf(data.range.end);
        const names = Object.assign({}, data.office_names, Object.fromEntries(data.offices.map((office) => [office.code, office.name])));
        return {
            period: { key: data.period, title: data.title, unit: data.unit, before: data.before_label },
            start, end, range: spanText(start, end),
            days: Math.round((new Date(end.getFullYear(), end.getMonth(), end.getDate()) - new Date(start.getFullYear(), start.getMonth(), start.getDate())) / 864e5) + 1,
            office: data.office,
            officeLabel: data.office ? names[data.office] || data.office : "All offices",
            officeNames: data.office_names,
            nameOf: (code) => names[code] || code,
            now: data.current, before: data.before,
            buckets: data.buckets, heat: data.heat, offices: data.offices, reasons: data.reasons,
            latest: data.latest,
            // Every visit with the visitor's name: asked for only when somebody opens that part.
            list: data.list || null,
            map: Kit.mapData(data.map, data.office),
            maker, made: new Date(),
        };
    }

    /** "Mondays" for a longer period, "Monday" when there is only one. */
    const weekday = (R, day) => WEEKDAYS[day] + (R.days > 7 ? "s" : "");
    const madeOn = (R) => "Prepared on " + longDate(R.made) + ", " + R.made.getFullYear();
    /** The days the campus was open, and the visits on them. */
    function openDays(R) {
        const open = R.buckets.filter((day) => !day.off);
        const visits = sum(open.map((day) => day.visits));
        return { count: open.length, average: open.length ? visits / open.length : 0 };
    }

    /* ---------- Pages that fill up from the top ---------- */

    const SIGN_HIGH = 66;

    /** Keeps the place on the page and starts a new page when something doesn't fit. */
    class Flow {
        constructor(R, title, o = {}) {
            Object.assign(this, { R, title, o, pages: [], left: 40, width: 515, bottom: 792 });
            this.open(true);
        }

        open(first) {
            const { R } = this;
            const where = R.range + " · " + R.officeLabel;
            const page = new Page(595, 842, this.title);
            this.page = page;
            this.pages.push(page);
            if (!first) {
                page.text(this.title, 40, 46, 11, { w: 700, c: COLOR.navy });
                page.text(fitted(where, 8, 400, 500 - widthOf(this.title, 11, 700)), 555, 46, 8, { a: "end", c: COLOR.muted });
                page.line(40, 55, 555, 55, { s: COLOR.navy, sw: 1 });
                this.y = 70;
                return;
            }
            const by = "by " + [R.maker.name, R.maker.position].filter(Boolean).join(", ");
            const right = 555 - Math.min(220, Math.max(widthOf(by, 7.6, 400), 130));
            page.picture("seal", 40, 31, 40, 40);
            page.text(this.title, 90, 48, this.o.big ? 18 : 17, { w: 700, c: COLOR.navy });
            page.text(fitted(where, 9, 400, right - 100), 90, 64, 9);
            page.text(this.o.big ? SYSTEM : this.o.of || SYSTEM, 555, 44, 7.6, { a: "end", c: COLOR.ink, w: 600 });
            page.text(madeOn(R), 555, 55, 7.6, { a: "end", c: COLOR.muted });
            page.text(fitted(by, 7.6, 400, 220), 555, 66, 7.6, { a: "end", c: COLOR.muted });
            page.line(40, 80, 555, 80, { s: COLOR.navy, sw: 1.4 });
            this.y = 98;
        }

        need(height) {
            if (this.y + height > this.bottom) {
                this.open(false);
            }
            return this;
        }

        /** room: how much under the heading must fit on the same page. */
        heading(text, room = 60, gap = 12) {
            this.need(room + 20);
            this.page.text(text, this.left, this.y + 9, 11, { w: 700, c: COLOR.navy });
            this.y += 9 + gap;
            return this;
        }

        /** "What it shows": plain sentences, so nobody has to read the chart alone. */
        says(list, title = "What it shows") {
            const width = this.width - 40;
            const height = list.reduce((total, text) => total + lines(text, 9, width).length * 13.5 + 3, 0) + 32;
            this.need(height + 6);
            this.page.rect(this.left, this.y, this.width, height, { f: COLOR.soft, r: 8 });
            this.page.text(title, this.left + 14, this.y + 18, 9.6, { w: 700, c: COLOR.navy });
            let y = this.y + 25;
            list.forEach((text) => {
                this.page.dot(this.left + 17, y + 6.4, 1.7, { f: COLOR.blue });
                y = paragraph(this.page, text, this.left + 26, y, width, 9, { lead: 13.5 }) + 3;
            });
            this.y += height + (this.o.tight ? 12 : 18);
            return this;
        }

        note(text, after = 12) {
            this.need(lines(text, 7.8, this.width).length * 11.7 + 4);
            this.y = paragraph(this.page, text, this.left, this.y, this.width, 7.8, { c: COLOR.muted, strong: COLOR.muted }) + after;
            return this;
        }

        /**
         * How wide each column is. o.fit: as wide as its longest text; when they don't all fit on the
         * page, the ones marked "wrap" give way.
         */
        widths(columns, rows, o) {
            if (!o.fit) {
                const scale = this.width / sum(columns.map((column) => column.w));
                return columns.map((column) => column.w * scale);
            }
            const wide = columns.map((column, index) => rows.reduce((most, row) => Math.max(most, widthOf(String(row[index] ?? ""), o.size, column.b ? 600 : 400)), widthOf(column.h, 7.6, 600)) + 10);
            const over = sum(wide) - this.width;
            const room = over > 0 ? sum(wide.filter((_, index) => columns[index].wrap)) : 0;
            return wide.map((w, index) => (over <= 0 ? w - over / wide.length : columns[index].wrap ? w - over * (w / room) : w));
        }

        /**
         * columns: [{h heading, w width, a "end" for numbers, b bold}]. rows: lists of texts, or
         * {total: true, cells}. A cell can be {v, shade} for a colored box. Long texts take a second
         * line, no row is cut between two pages, and the headings repeat. o.last: the last table of
         * this part, so its last rows go to the next page with the lines to sign.
         */
        table(columns, rows, o = {}) {
            const size = o.size || 8.4;
            const high = o.high || 16;
            const lead = size * 1.22;
            const wide = this.widths(columns, rows, o);
            const starts = wide.map((_, index) => this.left + sum(wide.slice(0, index)));
            const place = (index) => {
                const align = columns[index].a;
                return align === "end" ? starts[index] + wide[index] - 6 : align === "middle" ? starts[index] + wide[index] / 2 : starts[index] + 6;
            };
            const headings = columns.map((column, index) => lines(column.h, 7.6, wide[index] - 8, 600).map((row) => row.map((run) => run.s).join(" ")));
            const headRows = Math.max(...headings.map((heading) => heading.length));
            const headHigh = 9 + headRows * 9.6;
            const head = () => {
                this.page.rect(this.left, this.y, this.width, headHigh, { f: COLOR.navy, r: 3 });
                headings.forEach((heading, index) => heading.forEach((text, k) => {
                    this.page.text(text, place(index), this.y + 11.5 + (headRows - heading.length + k) * 9.6, 7.6, { w: 600, c: "#ffffff", a: columns[index].a || "start" });
                }));
                this.y += headHigh;
            };
            const drawn = rows.map((row) => {
                const total = !!row.total;
                const cells = (row.cells || row).map((cell, index) => {
                    const value = String((cell && cell.shade !== undefined ? cell.v : cell) ?? "");
                    const weight = total || columns[index].b ? 600 : 400;
                    const room = wide[index] - 9;
                    let texts = [value];
                    if (widthOf(value, size, weight) > room) {
                        const wrapped = lines(value, size, room, weight).map((part) => part.map((run) => run.s).join(" "));
                        texts = [wrapped[0], wrapped.slice(1).join(" ")].filter(Boolean).map((text) => fitted(text, size, weight, room));
                    }
                    return { texts, weight, shade: cell && cell.shade ? cell.shade : 0 };
                });
                return { total, cells, high: high + (Math.max(...cells.map((cell) => cell.texts.length)) - 1) * lead };
            });
            const rowsHigh = (part) => sum(part.map((row) => row.high));
            const ending = o.last && this.o.sign ? rowsHigh(drawn.slice(-3)) + (o.after ?? 20) + o.last + SIGN_HIGH : 0;
            this.need(headHigh + rowsHigh(drawn.slice(0, 3)));
            head();
            drawn.forEach((row, n) => {
                if (this.y + (n > 2 && n === drawn.length - 3 ? Math.max(row.high, ending) : row.high) > this.bottom) {
                    this.open(false);
                    head();
                }
                if (row.total || n % 2) {
                    this.page.rect(this.left, this.y, this.width, row.high, { f: row.total ? COLOR.soft : "#f8fafd" });
                }
                row.cells.forEach((cell, index) => {
                    if (cell.shade > 0) {
                        this.page.rect(starts[index] + 1, this.y + 1, wide[index] - 2, row.high - 2, { f: COLOR.blue, o: cell.shade, r: 2 });
                    }
                    const top = this.y + row.high / 2 + size * 0.36 - ((cell.texts.length - 1) * lead) / 2;
                    cell.texts.forEach((text, k) => {
                        this.page.text(text, place(index), top + k * lead, size, { a: columns[index].a || "start", w: cell.weight, c: cell.weight > 400 ? COLOR.ink : COLOR.text });
                    });
                });
                this.y += row.high;
                this.page.line(this.left, this.y, this.left + this.width, this.y, { s: "#e4e9f1", sw: 0.6 });
            });
            this.y += o.after ?? 20;
            return this;
        }

        sign() {
            this.need(SIGN_HIGH);
            const y = this.y + 34;
            [["Prepared by", this.R.maker.name, this.R.maker.position, 40], ["Noted by", "", "Dean", 325]].forEach(([what, name, position, x]) => {
                this.page.text(what, x, y - 26, 8, { c: COLOR.muted });
                this.page.text(fitted(name, 9, 600, 226), x + 115, y - 3, 9, { a: "middle", w: 600, c: COLOR.ink });
                this.page.line(x, y + 2, x + 230, y + 2, { s: COLOR.ink, sw: 0.8 });
                this.page.text(fitted(position, 8, 400, 226), x + 115, y + 13, 8, { a: "middle" });
            });
            this.y = y + 20;
            return this;
        }
    }

    /* ---------- Charts, drawn in any box (f: text size factor) ---------- */

    /** Round steps for the axis (1, 2, 5, 10, 20, 50, …), no more than five of them. */
    function niceTop(most) {
        let step = 1;
        for (let power = 1; most / step > 5; power *= 10) {
            step = [1, 2, 5].map((value) => value * power).find((value) => most / value <= 5) || step;
        }
        return { step, top: Math.max(step, Math.ceil(most / step) * step) };
    }

    /** Visits per hour, day or week, as columns. named: with what the dashed line means. */
    function dayChart(page, R, x, y, w, h, f = 1, named = true) {
        const buckets = R.buckets;
        const { step, top } = niceTop(Math.max(1, ...buckets.map((b) => b.visits)));
        const foot = (buckets[0].day ? 24 : 14) * f;
        const left = 20 * f;
        const base = y + h - foot;
        const head = (named ? 24 : 13) * f;
        const high = h - foot - head;
        const slot = (w - left) / buckets.length;
        const thick = Math.min(24 * f, slot * 0.72);
        const middle = (index) => x + left + slot * (index + 0.5);
        for (let v = 0; v <= top; v += step) {
            const gy = base - (v / top) * high;
            page.line(x + left, gy, x + w, gy, { s: v ? "#e8edf4" : "#aab4c2", sw: v ? 0.6 : 0.9 });
            page.text(v, x + left - 5 * f, gy + 2.6 * f, 7.4 * f, { a: "end", c: COLOR.muted });
        }
        const labelRoom = Math.max(...buckets.map((b) => widthOf(b.label, 7.6 * f, 600))) + 4 * f;
        const every = Math.ceil(labelRoom / slot);
        buckets.forEach((b, index) => {
            const cx = middle(index);
            const tall = (b.visits / top) * high;
            if (b.off) {
                page.rect(x + left + slot * index, y + head, slot, high, { f: "#eef1f5", o: 0.75 });
            }
            bar(page, cx - thick / 2, base - tall, thick, tall, { r: 2.5 * f });
            page.hits.push({ x: x + left + slot * index, y, w: slot, h, tip: b.full + ": " + many(b.visits, "visit", "visits") + (b.why ? ", " + closedText(b) : "") });
            if (index % every === 0) {
                // The last one stays inside the chart, also when its column is narrower.
                page.text(b.label, Math.min(cx, x + w - widthOf(b.label, 7.6 * f, 600) / 2), base + 10.5 * f, 7.6 * f, { a: "middle", c: b.off ? "#77818f" : COLOR.ink, w: b.off ? 400 : 600 });
            }
            if (b.day && slot > 9 * f) {
                page.text(slot > 24 * f ? b.day : b.day.charAt(0), cx, base + 20 * f, 6.8 * f, { a: "middle", c: COLOR.muted });
            }
        });
        const open = openDays(R);
        if (R.period.unit === "day" && open.count > 3 && open.average) {
            const gy = base - (open.average / top) * high;
            const look = { s: COLOR.muted, sw: f, d: [5 * f, 4 * f] };
            page.path([[x + left, gy], [x + w, gy]], look);
            if (named) {
                const text = "average " + oneDecimal(open.average) + " a working day";
                const end = x + w - widthOf(text, 7.4 * f, 600);
                page.text(text, x + w, y + 6 * f, 7.4 * f, { a: "end", w: 600, c: "#4a5564" });
                page.path([[end - 24 * f, y + 3.4 * f], [end - 5 * f, y + 3.4 * f]], look);
            }
        }
        // The numbers last, over the dashed line.
        buckets.forEach((b, index) => {
            const wide = widthOf(String(b.visits), 7.8 * f, 600);
            if (!b.visits || wide > slot * 1.6) {
                return;
            }
            const cx = middle(index);
            const ty = base - (b.visits / top) * high - 3.6 * f;
            page.rect(cx - wide / 2 - 1.5 * f, ty - 6.6 * f, wide + 3 * f, 8 * f, { f: b.off ? "#f2f4f7" : "#ffffff", r: 1.5 * f });
            page.text(b.visits, cx, ty, 7.8 * f, { a: "middle", w: 600, c: COLOR.ink });
        });
    }

    /** Rows of a name, a bar and one number: [{name, visits}]. Returns the y under them. */
    function rowBars(page, rows, x, y, w, o = {}) {
        const f = o.f || 1;
        const high = o.high || 19 * f;
        const size = 8.8 * f;
        const names = Math.min(w * 0.42, Math.max(...rows.map((row) => widthOf(row.name, size, 600))) + 12 * f);
        const most = Math.max(1, ...rows.map((row) => row.visits));
        const room = w - names - 34 * f;
        rows.forEach((row, index) => {
            const top = y + index * high;
            const long = row.visits ? Math.max(3, (row.visits / most) * room) : 0;
            page.text(fitted(row.name, size, 600, names - 8 * f), x, top + high / 2 + 3 * f, size, { w: 600, c: row.visits ? COLOR.ink : COLOR.muted });
            if (row.visits) {
                bar(page, x + names, top + high / 2 - 5.5 * f, long, 11 * f, { way: "right", r: 3 * f });
            } else {
                page.line(x + names, top + 3 * f, x + names, top + high - 3 * f, { s: "#aab4c2", sw: 1 });
            }
            page.text(row.visits, x + names + long + 5 * f, top + high / 2 + 3 * f, size, { w: 700, c: COLOR.ink });
        });
        return y + rows.length * high;
    }

    const HEAT = ["#f4f7fb", "#d9e6f8", "#a9c4ec", "#5b8fd8", "#0755b5"];

    /** Each hour of the week with its number; darker means more. Returns the y under it. */
    function hourGrid(page, R, x, y, w, o = {}) {
        const f = o.f || 1;
        const { values, first_hour: first } = R.heat;
        const hours = values[0].map((_, index) => first + index);
        const left = (o.small ? 26 : 34) * f;
        const right = (o.small ? 24 : 36) * f;
        const high = o.high || 27 * f;
        const cell = (w - left - right) / hours.length;
        const most = Math.max(1, ...values.flat());
        const days = [0, 1, 2, 3, 4].concat([5, 6].filter((day) => sum(values[day])));
        const level = (value) => (value ? Math.max(1, Math.ceil((value / most) * 4)) : 0);
        const short = o.small || cell < widthOf("12 PM", 7.6 * f, 600) + 3 * f;
        hours.forEach((hour, index) => {
            page.text(short ? hour % 12 || 12 : hourName(hour), x + left + cell * (index + 0.5), y + 8 * f, 7.6 * f, { a: "middle", w: 600 });
        });
        page.text(o.small ? "All" : "All day", x + w - right / 2, y + 8 * f, 7.6 * f, { a: "middle", c: COLOR.muted });
        days.forEach((day, row) => {
            const top = y + 14 * f + row * high;
            page.text(WEEKDAYS[day].slice(0, 3), x, top + high / 2 + 2.8 * f, 8.2 * f, { w: 600, c: COLOR.ink });
            values[day].forEach((value, index) => {
                const dark = level(value);
                const cx = x + left + cell * index;
                page.rect(cx + 1, top + 1, cell - 2, high - 2, { f: HEAT[dark], r: 3 * f });
                page.hits.push({ x: cx, y: top, w: cell, h: high, tip: weekday(R, day) + ", " + hourSpan(hours[index]) + ": " + many(value, "visit", "visits") });
                if (value) {
                    page.text(value, cx + cell / 2, top + high / 2 + 3 * f, 8.8 * f, { a: "middle", w: 700, c: dark > 2 ? "#ffffff" : COLOR.ink });
                }
            });
            page.text(sum(values[day]), x + w - right / 2, top + high / 2 + 3 * f, 8.8 * f, { a: "middle", w: 700, c: COLOR.ink });
        });
        const under = y + 14 * f + days.length * high;
        page.line(x, under + 2, x + w, under + 2, { s: "#aab4c2", sw: 0.8 });
        page.text("All", x, under + 14 * f, 8.2 * f, { c: COLOR.muted });
        hours.forEach((_, index) => {
            page.text(sum(values.map((day) => day[index])), x + left + cell * (index + 0.5), under + 14 * f, 8.8 * f, { a: "middle", w: 700, c: COLOR.ink });
        });
        page.text(R.now.visits, x + w - right / 2, under + 14 * f, 8.8 * f, { a: "middle", w: 700, c: COLOR.ink });
        return under + 20 * f;
    }

    /* ---------- Plain sentences about the numbers ---------- */

    const NONE = ["No visits in this period."];

    /** The hour of the week with the most visits: {visits, day, hour}. */
    function topHour(R) {
        let best = { visits: 0, day: 0, hour: 0 };
        R.heat.values.forEach((row, day) => row.forEach((visits, index) => {
            if (visits > best.visits) {
                best = { visits, day, hour: R.heat.first_hour + index };
            }
        }));
        return best;
    }

    /** The offices that answered at least two requests, the slowest first. */
    const answering = (R) => R.offices.filter((office) => office.answered >= 2 && office.answer_minutes !== null).sort((a, b) => b.answer_minutes - a.answer_minutes);

    const SAY = {
        summary(R) {
            const now = R.now;
            const before = R.before;
            const out = [];
            const change = before.visits ? Math.round(((now.visits - before.visits) * 100) / before.visits) : null;
            const busy = topHour(R);
            const top = R.offices[0];
            const timed = answering(R);
            const reason = R.reasons[0];
            if (!now.visits) {
                out.push(before.visits ? `**No visits in this period** (${R.period.before}: ${before.visits}).` : NONE[0]);
            } else if (change) {
                out.push(`**Visits are ${change > 0 ? "up" : "down"} ${Math.abs(change)}%** from ${R.period.before} (${now.visits} against ${before.visits}).`);
            }
            if (busy.visits > 1 && R.period.unit !== "hour") {
                out.push(`**Busiest time: ${weekday(R, busy.day)}, ${hourSpan(busy.hour)}.** ${busy.visits} visits started then.`);
            }
            if (!R.office && top && now.visits > 4) {
                out.push(`**${top.name} gets the most visits**, ${pct(top.visits, now.visits)}% of them.`
                    + (reason && reason.name !== "Other" ? ` The most common reason is ${reason.name} (${pct(reason.visits, now.visits)}%).` : ""));
            }
            if (!R.office && timed.length > 1 && timed[0].answer_minutes > 59) {
                const fast = timed[timed.length - 1];
                out.push(`**${timed[0].name} takes ${minutesText(timed[0].answer_minutes)} to answer a request.** ${fast.name} takes ${minutesText(fast.answer_minutes)}.`);
            }
            if (now.groups) {
                out.push(`**${many(now.groups, "visit", "visits")} came as a group.** ${many(now.with_visitors, "more person", "more people")} came along with a visitor`
                    + (now.under_18 ? `, ${now.under_18} of them under 18.` : "."));
            }
            if (now.added) {
                out.push(`**${many(now.added, "visit was", "visits were")} added while the visitor was already inside**, without a second gate scan.`);
            }
            if (now.no_show) {
                out.push(`**${many(now.no_show, "approved visitor", "approved visitors")} didn’t come**, ${pct(now.no_show, now.approved)}% of those approved.`);
            }
            if (now.turned_away) {
                out.push(`**${many(now.turned_away, "person was", "people were")} not let in at the gate.** The name didn’t match the ID.`);
            }
            if (out.length) {
                return out;
            }
            return now.visits ? [`${many(now.visits, "visit", "visits")} in this period. More visits are needed before patterns show.`] : NONE;
        },

        days(R) {
            const { buckets } = R;
            const { unit } = R.period;
            const out = [];
            const closed = buckets.filter((b) => b.why);
            if (R.now.visits) {
                const most = Math.max(...buckets.map((b) => b.visits));
                const tops = buckets.filter((b) => b.visits === most);
                out.push(`**Busiest ${unit}: ${shortList(tops.map((b) => b.full.replace("Week of", "the week of")), 3)}**, with ${many(most, "visit", "visits")}${tops.length > 1 ? " each" : ""}.`);
            } else {
                out.push(NONE[0]);
            }
            if (unit === "day" && R.now.visits) {
                const open = openDays(R);
                if (open.count > 1) {
                    out.push(`On a working day, about **${oneDecimal(open.average)} ${oneDecimal(open.average) === 1 ? "visit comes" : "visits come"} in**.`);
                }
                const byDay = WEEKDAYS.slice(0, 5).map((name) => {
                    const its = buckets.filter((b) => !b.off && b.day === name.slice(0, 3));
                    return { name, average: its.length ? sum(its.map((b) => b.visits)) / its.length : null };
                }).filter((day) => day.average !== null).sort((a, b) => b.average - a.average);
                const [most, least] = [byDay[0], byDay[byDay.length - 1]];
                if (open.count > 6 && most.average > least.average) {
                    out.push(`**${most.name}s are the busiest weekday** (${oneDecimal(most.average)} visits on average) and ${least.name}s the quietest (${oneDecimal(least.average)}).`);
                }
                const gray = buckets.filter((b) => b.off);
                if (gray.length) {
                    const visits = sum(gray.map((b) => b.visits));
                    out.push(`The gray days are weekends and days the campus was closed. ${visits ? `${many(visits, "visit", "visits")} came on them.` : "Nobody visited on them."}`);
                }
            }
            if (unit === "week" && R.now.visits && buckets.length > 1) {
                out.push(`On average, **${oneDecimal(R.now.visits / buckets.length)} visits** a week.`);
            }
            if (closed.length) {
                out.push(`The campus was closed on ${shortList(closed.map((b) => b.full + (b.why === CLOSED ? "" : ` (${b.why})`)), 3)}.`);
            }
            return out;
        },

        offices(R) {
            const all = R.offices;
            const now = R.now;
            const timed = answering(R);
            const late = all.filter((office) => office.expired);
            const quiet = all.filter((office) => !office.visits);
            const out = [];
            if (now.visits && R.office) {
                out.push(`**${R.officeLabel} had ${many(now.visits, "visit", "visits")}**${now.average === null ? "" : `, about ${minutesText(now.average)} each`}.`);
            } else if (now.visits) {
                out.push(`**${all[0].name} has the most visits:** ${all[0].visits} of ${now.visits} (${pct(all[0].visits, now.visits)}%).`);
            }
            if (timed.length > 1) {
                const fast = timed[timed.length - 1];
                out.push(`**${timed[0].name} takes the longest to answer a request**, ${minutesText(timed[0].answer_minutes)} on average. ${fast.name} is the fastest, ${minutesText(fast.answer_minutes)}.`);
            } else if (R.office && now.answer_minutes !== null) {
                out.push(`A request is answered in about **${minutesText(now.answer_minutes)}**.`);
            }
            if (late.length) {
                out.push(`**${many(now.expired, "request", "requests")} expired without an answer**${R.office ? "" : `: ${shortList(late.map((office) => `${office.name} (${office.expired})`), 5)}`}.`);
            } else if (now.answered) {
                out.push("No request expired. All of them were answered in time.");
            }
            if (now.visits && quiet.length && !R.office) {
                out.push(`No visits yet: ${shortList(quiet.map((office) => office.name), 6)}.`);
            }
            return out.length ? out : NONE;
        },

        reasons(R) {
            const total = R.now.visits;
            const list = R.reasons;
            if (!total) {
                return NONE;
            }
            const out = [`**${list[0].name} is the most common reason:** ${list[0].visits} of ${total} ${total === 1 ? "visit" : "visits"} (${pct(list[0].visits, total)}%).`];
            if (list.length > 2) {
                out.push(`${list[0].name} and ${list[1].name} together make up **${pct(list[0].visits + list[1].visits, total)}%** of all visits.`);
            }
            // The office most of whose visitors come for the same thing.
            const best = R.offices.filter((office) => office.visits > 3).map((office) => {
                const reason = list.map((r) => ({ name: r.name, visits: r.by[office.code] || 0 })).sort((a, b) => b.visits - a.visits)[0];
                return { office, reason, share: pct(reason.visits, office.visits) };
            }).sort((a, b) => b.share - a.share)[0];
            if (best && !R.office && best.reason.name !== "Other") {
                out.push(`**${best.office.name}** is mostly visited for ${best.reason.name} (${best.reason.visits} of its ${best.office.visits} visits).`);
            }
            return out;
        },

        hours(R) {
            const total = R.now.visits;
            if (!total) {
                return NONE;
            }
            const { values, first_hour: first } = R.heat;
            const busy = topHour(R);
            const byHour = values[0].map((_, index) => ({ hour: first + index, visits: sum(values.map((day) => day[index])) }));
            const working = byHour.filter((h) => h.hour >= 8 && h.hour < 17).sort((a, b) => b.visits - a.visits || a.hour - b.hour);
            const morning = sum(byHour.filter((h) => h.hour < 12).map((h) => h.visits));
            const [most, least] = [working[0], working[working.length - 1]];
            const out = [`**Busiest time${R.days > 7 ? " of the week" : ""}: ${weekday(R, busy.day)}, ${hourSpan(busy.hour)}** (${many(busy.visits, "visit", "visits")}).`];
            if (total > 4 && R.days > 1) {
                out.push(`Over all days, **${hourSpan(most.hour)} is the busiest hour** (${many(most.visits, "visit", "visits")}) and ${hourSpan(least.hour)} the quietest (${least.visits}).`);
            }
            out.push(`**${pct(morning, total)}% of visits start in the morning**, before noon.`);
            return out;
        },

        map(R) {
            const W = R.map;
            const total = W.count;
            if (!total) {
                return ["Nobody shared their location in this period, so there are no walks to draw."];
            }
            const out = [];
            const gate = W.gates.slice().sort((a, b) => b.in - a.in)[0];
            const timed = W.offices.filter((office) => office.typical !== null).sort((a, b) => b.typical - a.typical);
            if (gate && gate.in) {
                out.push(`**${pct(gate.in, total)}% came in by the ${gate.name}** (${gate.in} of ${total} ${total === 1 ? "walk" : "walks"}).`);
            }
            if (W.busiest) {
                const near = W.gates.map((g) => ({ name: g.name, far: distance(g.at, W.busiest.at) })).sort((a, b) => a.far - b.far)[0];
                const passing = `${W.busiest.count} of ${W.walks.length} walks pass there: a good place for a sign or a guard.`;
                out.push(near ? `**The busiest walkway is about ${Math.round(near.far)} m from the ${near.name}.** ${passing}` : `**One walkway is the busiest.** ${passing}`);
            }
            if (timed.length > 1 && timed[0].typical > timed[timed.length - 1].typical) {
                const short = timed[timed.length - 1];
                out.push(`**${timed[0].name} is the longest walk**, about ${walkText(timed[0].typical)} from the gate. ${short.name} is the shortest, ${walkText(short.typical)}.`);
            }
            const lost = total - W.reached;
            out.push(!lost ? "Everyone on the map reached their office."
                : `**${W.reached} of ${total} reached their office.** For the other ${lost === 1 ? "one" : lost}, no arrival was recorded.`);
            return out;
        },
    };

    /* ---------- The parts ---------- */

    const dash = (value) => value || "–";

    const BUILD = {
        summary(R, o) {
            const { now, before } = R;
            const flow = new Flow(R, o.full ? R.period.title : "Visitor summary", { big: o.full, of: o.of });
            [[now.visits, "Visits"], [now.people, "People who came in"], [minutesText(now.average), "Average visit"], [percentText(now.in_time), "Answered in time"]].forEach(([value, label], index) => {
                const x = 40 + index * 130.5;
                flow.page.rect(x, flow.y, 123.5, 58, { f: index ? COLOR.soft : COLOR.navy, r: 8 });
                flow.page.text(value, x + 12, flow.y + 29, 21, { w: 700, c: index ? COLOR.ink : "#ffffff" });
                flow.page.text(label, x + 12, flow.y + 45, 8.2, { c: index ? COLOR.text : "#dbe6f7" });
            });
            flow.y += 76;
            flow.says(SAY.summary(R), "What stands out");

            const kinds = Object.keys(HOW).filter((how) => now[how]);
            if (kinds.length) {
                flow.heading("How they came", 50, 10);
                const room = 515 - (kinds.length - 1) * 2;
                let x = 40;
                kinds.forEach((how) => {
                    const wide = (now[how] / now.visits) * room;
                    flow.page.rect(x, flow.y, wide, 14, { f: HOW[how][2], r: Math.min(3, wide / 2) });
                    x += wide + 2;
                });
                x = 40;
                flow.y += 26;
                kinds.forEach((how) => {
                    const label = HOW[how][1] + ": ";
                    const wide = 14 + widthOf(label, 8.6, 400) + widthOf(String(now[how]), 8.6, 700);
                    if (x + wide > 555) {
                        x = 40;
                        flow.y += 15;
                    }
                    flow.page.rect(x, flow.y - 1, 9, 9, { f: HOW[how][2], r: 2 }).text(label, x + 14, flow.y + 7, 8.6);
                    flow.page.text(now[how], x + 14 + widthOf(label, 8.6, 400), flow.y + 7, 8.6, { w: 700, c: COLOR.ink });
                    x += wide + 20;
                });
                flow.y += 26;
            }

            const change = (a, b, text = String) => (a === null || b === null ? "–" : a === b ? "same" : (a > b ? "+" : "−") + text(Math.abs(a - b)));
            const row = (label, key, text = String) => [label, now[key] === null ? "–" : text(now[key]), before[key] === null ? "–" : text(before[key]), change(now[key], before[key], text)];
            flow.heading("Compared with before", 120).table(
                [{ h: "", w: 200, b: true }, { h: "This period", w: 90, a: "end" }, { h: capital(R.period.before), w: 130, a: "end" }, { h: "Change", w: 95, a: "end" }],
                [
                    row("Visits", "visits"), row("People who came in", "people"), row("Average visit", "average", minutesText),
                    row("Requests answered", "answered"), row("Requests that expired", "expired"), row("Approved but didn’t come", "no_show"),
                    row("Registered by the guard", "gate"),
                ].concat(now.added || before.added ? [row("Added while inside", "added")] : []),
                { after: 8 }
            );
            if (hasTours(R)) {
                flow.note("A visit is one office: a visitor who goes to two offices counts as two visits and one person.");
            } else {
                flow.y += 12;
            }
            if (o.contents) {
                flow.heading("In this report", 30, 8);
                o.contentsAt = { page: flow.page, y: flow.y };
                flow.y += 30;
            }
            return flow;
        },

        days(R, o) {
            const { unit } = R.period;
            const { now } = R;
            const flow = new Flow(R, partName("days", R), o);
            dayChart(flow.page, R, 40, flow.y, 515, o.tight ? 180 : 205);
            flow.y += o.tight ? 192 : 222;
            flow.says(SAY.days(R));
            const added = now.added > 0;
            const cells = (name, b) => [name, b.visits, b.people, dash(b.booked), dash(b.walkin), dash(b.gate)].concat(added ? [dash(b.added)] : [], [minutesText(b.average)]);
            const rows = R.buckets.filter((b) => b.visits).map((b) => cells(b.full, b));
            if (rows.length) {
                flow.heading(`Each ${unit} with visits`, 80).table(
                    [
                        { h: capital(unit), w: 125, b: true }, { h: "Visits", w: 50, a: "end" }, { h: "People", w: 50, a: "end" }, { h: "Booked", w: 55, a: "end" },
                        { h: "Walk-in", w: 55, a: "end" }, { h: "By the guard", w: 68, a: "end" },
                    ].concat(added ? [{ h: "Added inside", w: 68, a: "end" }] : [], [{ h: "Average visit", w: 76, a: "end" }]),
                    rows.concat([{ total: true, cells: cells("Total", now) }]),
                    { high: o.tight ? 14 : rows.length > 17 ? 15 : 16, after: 14, last: 1 }
                );
            }
            return flow;
        },

        offices(R, o) {
            const { now } = R;
            const flow = new Flow(R, "Offices", o);
            flow.heading("Visits to each office", 100, 6);
            // The bars go on over the next pages when there are many offices.
            const barHigh = o.tight ? 16.5 : 19;
            for (let rest = R.offices.slice(); rest.length;) {
                const fits = Math.max(1, Math.floor((flow.bottom - flow.y) / barHigh));
                flow.y = rowBars(flow.page, rest.slice(0, fits), 40, flow.y, 515, { high: barHigh }) + (o.tight ? 12 : 16);
                rest = rest.slice(fits);
                if (rest.length) {
                    flow.open(false);
                }
            }
            flow.says(SAY.offices(R));
            const cells = (name, k) => [name, k.visits, k.people, minutesText(k.average), percentText(k.in_time), minutesText(k.answer_minutes), dash(k.expired), dash(k.no_show)];
            flow.heading("Each office", 80).table(
                [
                    { h: "Office", w: 122, b: true }, { h: "Visits", w: 44, a: "end" }, { h: "People", w: 46, a: "end" }, { h: "Average visit", w: 56, a: "end" },
                    { h: "Answered in time", w: 62, a: "end" }, { h: "Average answer", w: 68, a: "end" }, { h: "Expired", w: 52, a: "end" }, { h: "Didn’t come", w: 52, a: "end" },
                ],
                R.offices.map((office) => cells(office.name, office)).concat(R.office ? [] : [{ total: true, cells: cells("All offices", now) }]),
                { high: o.tight ? 14.5 : 16, after: 6, last: 38 }
            );
            flow.note("Average answer counts working hours only, Monday to Friday, 8 AM to 5 PM."
                + (hasTours(R) && !R.office ? " A visitor who went to two offices is counted at both, and once in “All offices”." : ""));
            return flow;
        },

        reasons(R, o) {
            const { now } = R;
            const flow = new Flow(R, "Why people visit", o);
            if (R.reasons.length) {
                flow.heading("Visits for each reason", 100, 6);
                flow.y = rowBars(flow.page, R.reasons, 40, flow.y, 515, { high: o.tight ? 18 : 22 }) + (o.tight ? 12 : 16);
            }
            flow.says(SAY.reasons(R));
            if (R.reasons.length) {
                const list = R.offices.filter((office) => office.visits);
                const most = Math.max(...list.flatMap((office) => R.reasons.map((reason) => reason.by[office.code] || 0)));
                flow.heading("Which office they came for", 100).table(
                    [{ h: "Office", w: 118, b: true }].concat(R.reasons.map((reason) => ({ h: reason.name, w: 62, a: "middle" })), [{ h: "All", w: 38, a: "middle", b: true }]),
                    list.map((office) => [office.name].concat(R.reasons.map((reason) => {
                        const visits = reason.by[office.code] || 0;
                        return { v: visits || "–", shade: (visits / most) * 0.34 };
                    }), [office.visits])).concat([
                        { total: true, cells: ["All offices"].concat(R.reasons.map((reason) => reason.visits), [now.visits]) },
                        { cells: ["Share"].concat(R.reasons.map((reason) => pct(reason.visits, now.visits) + "%"), ["100%"]) },
                    ]),
                    { high: o.tight ? 17 : 20, after: 6, last: 26 }
                );
                flow.note("A darker box means more visits.");
            }
            return flow;
        },

        hours(R, o) {
            const flow = new Flow(R, "Busiest hours", o);
            flow.heading("Visits that started in each hour", 100, 8);
            flow.y = hourGrid(flow.page, R, 40, flow.y, 515, { high: 30 }) + 6;
            flow.note("A darker box means more visits. The time is when the guard scanned the visitor at the gate"
                + (R.now.added ? ", or when an office was added while the visitor was inside." : "."), 14);
            flow.says(SAY.hours(R));
            const { values, first_hour: first } = R.heat;
            const cells = values.flatMap((row, day) => row.map((visits, index) => ({ visits, day, hour: first + index }))).filter((cell) => cell.visits)
                .sort((a, b) => b.visits - a.visits || a.day - b.day || a.hour - b.hour).slice(0, 5);
            if (cells.length > 2) {
                flow.heading(`The ${["three", "four", "five"][cells.length - 3]} busiest times`, 100, 6);
                flow.y = rowBars(flow.page, cells.map((cell) => ({ name: `${weekday(R, cell.day)}, ${hourSpan(cell.hour)}`, visits: cell.visits })), 40, flow.y, 515) + 14;
            }
            return flow;
        },

        map(R, o) {
            const W = R.map;
            const sheet = mapSheet(R, o);
            const flow = new Flow(R, "Walking routes: the details", o);
            flow.pages.unshift(sheet);
            if (!W.count) {
                return flow.says(SAY.map(R));
            }
            const list = W.offices;
            if (list.length > 1) {
                flow.heading("One map for each office", 200, 8);
                const across = o.tight ? 4 : 3;
                const wide = (515 - (across - 1) * 10) / across;
                const high = o.tight ? 84 : list.length > 6 ? 98 : 118;
                list.forEach((office, index) => {
                    const column = index % across;
                    if (!column) {
                        flow.need(high + 32);
                    }
                    const x = 40 + column * (wide + 10);
                    const about = o.tight ? many(office.count, "walk", "walks") : many(office.count, "walk", "walks") + (office.typical === null ? "" : " · " + walkText(office.typical));
                    flow.page.text(fitted(office.name, 8.8, 700, wide - widthOf(about, 7.8, 400) - 6), x, flow.y + 8, 8.8, { w: 700, c: COLOR.ink });
                    flow.page.text(about, x + wide, flow.y + 8, 7.8, { a: "end" });
                    drawMap(flow.page, { x, y: flow.y + 13, w: wide, h: high }, W, { office: office.code, f: 0.8, room: { x: 16, y: 15, min: 0.16 }, thick: 2.2, dots: false, north: false, r: 4 });
                    if (column === across - 1 || index === list.length - 1) {
                        flow.y += high + 26;
                    }
                });
            }
            flow.heading("Each office", 80).table(
                [
                    { h: "Office", w: 125, b: true }, { h: "Walks", w: 44, a: "end" }, { h: "Reached the office", w: 70, a: "end" }, { h: "Typical time from the gate", w: 84, a: "end" },
                    { h: "Fastest", w: 54, a: "end" }, { h: "Slowest", w: 54, a: "end" }, { h: "Route on Campus map", w: 78, a: "end" },
                ],
                list.map((office) => [
                    office.name, office.count, `${office.reached} of ${office.count}`, walkText(office.typical), walkText(office.fast), walkText(office.slow),
                    office.route === null ? "–" : `${office.route} m`,
                ]),
                { high: 15, after: 14, last: W.gates.length ? 0 : 40 }
            );
            if (W.gates.length) {
                const use = { both: "Way in and out", in: "Way in only", out: "Way out only" };
                flow.heading("Gates", 70).table(
                    [{ h: "Gate", w: 180, b: true }, { h: "Used as", w: 110 }, { h: "Came in", w: 70, a: "end" }, { h: "Went out", w: 70, a: "end" }, { h: "Share of walks in", w: 85, a: "end" }],
                    W.gates.map((gate) => [
                        gate.name, use[gate.use] || use.both, gate.use === "out" ? "–" : gate.in, gate.use === "in" ? "–" : gate.out, gate.use === "out" ? "–" : pct(gate.in, W.count) + "%",
                    ]),
                    { high: 15, after: 8, last: 40 }
                );
            }
            return flow.note(walksNote(R), 10);
        },

        list(R, o) {
            const flow = new Flow(R, "List of visits", o);
            const list = R.list || [];
            if (!list.length) {
                return flow.says(NONE);
            }
            flow.y -= 4;
            flow.y = paragraph(flow.page, `**${many(R.now.visits, "visit", "visits")}, ${many(R.now.people, "person", "people")}.** This list has visitors’ names. Share it only with people who need it.`, 40, flow.y, 515, 8.8) + 8;
            return flow.table(
                [
                    { h: "Date", b: true }, { h: "Visitor", wrap: true }, { h: "With", a: "end" }, { h: "Office", wrap: true }, { h: "Reason", wrap: true },
                    { h: "How" }, { h: "In", a: "end" }, { h: "Out", a: "end" }, { h: "Length", a: "end" },
                ],
                list.map((visit) => {
                    const [start, end] = [dateOf(visit.in), visit.out ? dateOf(visit.out) : null];
                    return [
                        shortDate(start), visit.visitor, visit.with ? "+" + visit.with : "", R.nameOf(visit.office), visit.reason, HOW[visit.how][0],
                        clock(start), end ? clock(end) : "–", visit.minutes === null ? "–" : visit.minutes + " min",
                    ];
                }),
                { size: 7.6, high: 14.5, after: 14, last: 1, fit: true }
            );
        },
    };

    /** Where the walks come from, and who is not on the map. */
    function walksNote(R) {
        const W = R.map;
        const visitors = R.now.people - R.now.with_visitors;
        const missing = Math.max(0, visitors - W.count);
        return `${W.count} of ${many(Math.max(visitors, W.count), "visitor", "visitors")} ${W.count === 1 ? "is" : "are"} on the map`
            + (missing ? `. The other ${missing === 1 ? "one" : missing} had no phone to follow (registered by the guard) or sent no location` : "")
            + (W.walks.length < W.count ? `. The latest ${W.walks.length} walks are drawn; the numbers count all of them` : "")
            + `. The walks are drawn through ${W.readings.toLocaleString("en-US")} GPS readings`
            + (W.accuracy === null ? "" : `, usually right to about ${W.accuracy} m, so a line can be a few metres off`)
            + ". No names are shown.";
    }

    /** The map's own page, wide: also what "Picture" saves. */
    function mapSheet(R, o = {}) {
        const W = R.map;
        const page = new Page(842, 595, "Walking routes map");
        const shownOffice = R.office && W.count ? R.office : "";
        const facts = [
            [W.accuracy === null ? "–" : `±${W.accuracy} m`, "GPS accuracy"],
            [walkText(W.typical), "usual time, gate to office"],
            [W.count ? `${W.reached} of ${W.count}` : "–", "reached their office"],
            [W.count, W.count === 1 ? "walk on the map" : "walks on the map"],
        ];
        let x = 814;
        facts.forEach(([value, label], index) => {
            x -= Math.max(widthOf(String(value), 15, 700), widthOf(label, 7.6, 400));
            page.text(value, x, 37, 15, { w: 700, c: COLOR.ink }).text(label, x, 50, 7.6, { c: COLOR.muted });
            if (index < facts.length - 1) {
                page.line(x - 11, 24, x - 11, 52, { s: COLOR.rule, sw: 0.8 });
            }
            x -= 22;
        });
        page.picture("seal", 28, 21, 34, 34);
        page.text("Walking routes map", 71, 36, 17, { w: 700, c: COLOR.navy });
        page.text(fitted(`${R.range} · ${R.officeLabel} · ${SYSTEM}`, 8.6, 400, x - 71), 71, 51, 8.6);
        drawMap(page, { x: 28, y: 66, w: 786, h: 408 }, W, { labels: true, office: shownOffice, drawn: o.drawn, r: 8 });
        if (!W.count) {
            page.rect(271, 246, 300, 40, { f: "#ffffff", r: 8, s: COLOR.rule }).text("No walks were recorded in this period.", 421, 270, 10, { a: "middle", w: 600, c: COLOR.ink });
        }
        const top = 492;
        page.text("How to read it", 28, top, 9.6, { w: 700, c: COLOR.navy });
        mapKey(page, 28, top + 9, 262, W, { office: R.office, drawn: o.drawn });
        page.line(306, top - 8, 306, 560, { s: COLOR.rule, sw: 0.8 }).text("What it shows", 320, top, 9.6, { w: 700, c: COLOR.navy });
        // Each sentence goes under the shorter of the two columns, as long as there is room.
        const columns = [{ x: 320, y: top + 7 }, { x: 572, y: top + 7 }];
        SAY.map(R).forEach((text) => {
            const column = columns[0].y <= columns[1].y ? columns[0] : columns[1];
            if (column.y + lines(text, 8.2, 231).length * 11.6 > 568) {
                return;
            }
            page.dot(column.x + 3, column.y + 6, 1.6, { f: COLOR.blue });
            column.y = paragraph(page, text, column.x + 11, column.y, 231, 8.2, { lead: 11.6 }) + 3;
        });
        return page;
    }

    const credit = (R, withMap) => (withMap && R.map.picture ? `${SYSTEM} · ${MAP_CREDIT}` : SYSTEM);

    /** The last part, with the lines to sign: a little tighter when that saves a nearly empty page. */
    function signed(key, R, options) {
        const usual = BUILD[key](R, { ...options, sign: true }).sign();
        if (usual.pages.length < 2 || usual.y > 300) {
            return usual;
        }
        const tight = BUILD[key](R, { ...options, sign: true, tight: true }).sign();
        return tight.pages.length < usual.pages.length ? tight : usual;
    }

    /**
     * Puts the parts together, in the order of `keys`, then numbers the pages.
     * o: full (the Full report), sign (the lines to sign), drawn (the Campus map's own routes).
     */
    function makeReport(keys, R, o = {}) {
        const pages = [];
        const starts = {};
        const options = { full: !!o.full, of: o.full ? R.period.title : "", drawn: o.drawn, contents: !!o.full && keys[0] === "summary" && keys.length > 1 };
        keys.forEach((key, index) => {
            starts[key] = pages.length + 1;
            pages.push(...(o.sign && index === keys.length - 1 ? signed(key, R, options) : BUILD[key](R, options)).pages);
        });
        if (options.contentsAt) {
            const { page, y } = options.contentsAt;
            let [x, line] = [40, y + 7];
            keys.slice(1).forEach((key) => {
                const [name, where] = [partName(key, R), "page " + starts[key]];
                const wide = widthOf(name, 8.8, 600) + 5 + widthOf(where, 8.8, 400) + 22;
                if (x + wide > 566) {
                    x = 40;
                    line += 15;
                }
                page.text(name, x, line, 8.8, { w: 600, c: COLOR.ink }).text(where, x + widthOf(name, 8.8, 600) + 5, line, 8.8, { c: COLOR.muted });
                x += wide;
            });
        }
        pages.forEach((page, index) => {
            const [left, y] = [page.w > page.h ? 28 : 40, page.h - 20];
            page.text(credit(R, page.ops.some((op) => op.t === "clip")), left, y, 7, { c: COLOR.muted });
            page.text(`Page ${index + 1} of ${pages.length}`, page.w - left, y, 7, { a: "end", c: COLOR.muted });
        });
        return { pages, starts };
    }

    /** One part as a wide picture, for a slide or a document. */
    function makePicture(key, R, o = {}) {
        if (key === "map") {
            const page = mapSheet(R, o);
            return page.text(credit(R, true), 28, 580, 7, { c: COLOR.muted }).text(madeOn(R), 814, 580, 7, { a: "end", c: COLOR.muted });
        }
        const { now } = R;
        const page = new Page(842, 500, partName(key, R));
        page.picture("seal", 34, 24, 38, 38).text(partName(key, R), 82, 42, 19, { w: 700, c: COLOR.navy }).text(`${R.range} · ${R.officeLabel}`, 82, 58, 9.6);
        if (key === "days") {
            dayChart(page, R, 34, 78, 774, 320, 1.3);
        } else if (key === "offices") {
            const rows = R.offices.length > 14 ? R.offices.slice(0, 14) : R.offices;
            rowBars(page, rows, 34, 84, 774, { f: Math.min(1.35, 306 / rows.length / 16), high: Math.min(40, 306 / rows.length) });
        } else if (key === "reasons" && R.reasons.length) {
            rowBars(page, R.reasons, 34, 88, 774, { f: 1.45, high: Math.min(50, 300 / R.reasons.length) });
        } else if (key === "hours") {
            const days = R.heat.values.filter((day, index) => index < 5 || sum(day)).length;
            hourGrid(page, R, 34, 82, 774, { f: 1.3, high: Math.min(47, 280 / days) });
        } else if (key === "summary") {
            [
                [now.visits, "Visits"], [now.people, "People who came in"], [minutesText(now.average), "Average visit"],
                [percentText(now.in_time), "Requests answered in time"], [now.expired, "Requests that expired"], [now.no_show, "Approved but didn’t come"],
            ].forEach(([value, label], index) => {
                const [x, y] = [34 + (index % 3) * 262, 84 + Math.floor(index / 3) * 142];
                page.rect(x, y, 250, 128, { f: index ? COLOR.soft : COLOR.navy, r: 12 });
                page.text(value, x + 22, y + 68, widthOf(String(value), 42, 700) > 210 ? 32 : 42, { w: 700, c: index ? COLOR.ink : "#ffffff" });
                page.text(label, x + 22, y + 96, 12, { c: index ? COLOR.text : "#dbe6f7" });
            });
        }
        let y = key === "summary" ? 384 : 410;
        for (const text of SAY[key](R).slice(0, 2)) {
            const high = lines(text, 11, 760).length * 16.5;
            if (y + high > 468) {
                break;
            }
            page.dot(38, y + 9, 2.2, { f: COLOR.blue });
            y = paragraph(page, text, 48, y, 760, 11, { lead: 16.5 }) + 4;
        }
        page.line(34, 474, 808, 474).text(SYSTEM, 34, 487, 7.6, { c: COLOR.muted }).text(madeOn(R), 808, 487, 7.6, { a: "end", c: COLOR.muted });
        return page;
    }

    Object.assign(Kit, {
        PARTS, HOW, WEEKDAYS, SAY, sum, pct, capital, oneDecimal, dateOf, longDate, shortDate, clock, hourName, minutesText,
        partName, percentText, openDays, reportFrom, dayChart, hourGrid, makeReport, makePicture, madeOn,
    });
})(window.ReportKit);
