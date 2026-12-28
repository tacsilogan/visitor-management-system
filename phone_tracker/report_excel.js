/*
 * The Reports files (REPORTS.md), part 4: Excel. One sheet for each part, with the numbers kept as
 * numbers so they can be added and charted. The preview in the report viewer shows the same sheets.
 */
(function (Kit) {
    "use strict";

    const { HOW, WEEKDAYS, sum, capital, dateOf, clock, hourName, partName, xml } = Kit;

    /*
     * ---------- The sheets ----------
     * {name, columns: [[heading, width]], rows, total: the last row is a total, filter: with the
     * filter buttons}. A cell is a text, a number, or a day or time: {text, value, look}.
     */

    const oneDecimal = (value) => (value === null ? null : Math.round(value * 10) / 10);

    const SHEETS = {
        summary(R) {
            const row = (label, key) => [label, R.now[key], R.before[key]];
            return [{
                name: "Summary",
                columns: [["", 30], ["This period", 14], [capital(R.period.before), 30]],
                rows: [
                    row("Visits", "visits"), row("People who came in", "people"), row("Under 18", "under_18"), row("Average visit (min)", "average"),
                    row("Requests answered", "answered"), row("Requests that expired", "expired"), row("Answered in time (%)", "in_time"),
                    row("Average answer (min)", "answer_minutes"), row("Approved", "approved"), row("Approved but didn’t come", "no_show"),
                ].concat(Object.keys(HOW).map((how) => row(HOW[how][1], how))),
            }];
        },

        days(R) {
            const cells = (name, b) => [name, b.visits, b.people, b.booked, b.walkin, b.gate, b.added, b.average];
            return [{
                name: partName("days", R),
                columns: [[capital(R.period.unit), 20], ["Visits", 9], ["People", 9], ["Booked", 9], ["Walk-in", 9], ["By the guard", 13], ["Added inside", 13], ["Average visit (min)", 19]],
                total: true,
                rows: R.buckets.map((b) => cells(b.full, b)).concat([cells("Total", R.now)]),
            }];
        },

        offices(R) {
            const cells = (name, k) => [name, k.visits, k.people, k.average, k.in_time, k.answer_minutes, k.expired, k.no_show];
            return [{
                name: "Offices",
                columns: [
                    ["Office", 26], ["Visits", 9], ["People", 9], ["Average visit (min)", 19], ["Answered in time (%)", 20],
                    ["Average answer (min)", 20], ["Expired", 10], ["Didn’t come", 12],
                ],
                total: !R.office,
                rows: R.offices.map((office) => cells(office.name, office)).concat(R.office ? [] : [cells("All offices", R.now)]),
            }];
        },

        reasons(R) {
            return [{
                name: "Why people visit",
                columns: [["Office", 26]].concat(R.reasons.map((reason) => [reason.name, 19]), [["All", 8]]),
                total: true,
                rows: R.offices.map((office) => [office.name].concat(R.reasons.map((reason) => reason.by[office.code] || 0), [office.visits]))
                    .concat([["Total"].concat(R.reasons.map((reason) => reason.visits), [R.now.visits])]),
            }];
        },

        hours(R) {
            const { values, first_hour: first } = R.heat;
            const days = values.map((row, day) => [WEEKDAYS[day]].concat(row, [sum(row)])).filter((row, day) => day < 5 || row[row.length - 1]);
            return [{
                name: "Busiest hours",
                columns: [["Day", 14]].concat(values[0].map((_, index) => [hourName(first + index), 9]), [["All day", 10]]),
                total: true,
                rows: days.concat([["Total"].concat(values[0].map((_, index) => sum(values.map((day) => day[index]))), [R.now.visits])]),
            }];
        },

        map(R) {
            const W = R.map;
            const gate = (index) => (index === null || !W.gates[index] ? "" : W.gates[index].name);
            return [
                {
                    name: "Walks by office",
                    columns: [
                        ["Office", 26], ["Walks", 9], ["Reached the office", 18], ["Typical time (min)", 18], ["Fastest (min)", 14],
                        ["Slowest (min)", 14], ["Route on Campus map (m)", 24],
                    ],
                    rows: W.offices.map((office) => [office.name, office.count, office.reached, oneDecimal(office.typical), oneDecimal(office.fast), oneDecimal(office.slow), office.route]),
                },
                { name: "Gates", columns: [["Gate", 30], ["Came in", 10], ["Went out", 10]], rows: W.gates.map((g) => [g.name, g.in, g.out]) },
                {
                    name: "Each walk",
                    filter: true,
                    columns: [
                        ["Walk", 8], ["Date", 13], ["Office", 30], ["Came in by", 28], ["Went out by", 28], ["Gate to office (min)", 20],
                        ["GPS readings", 13], ["GPS accuracy (m)", 17],
                    ],
                    rows: W.walks.map((walk, index) => [
                        index + 1, dayCell(dateOf(walk.at)), walk.offices.map(R.nameOf).join(", "), gate(walk.gateIn), gate(walk.gateOut),
                        oneDecimal(walk.minutes), walk.readings, walk.accuracy,
                    ]),
                },
            ];
        },

        list(R) {
            return [{
                name: "List of visits",
                filter: true,
                columns: [["Date", 13], ["Visitor", 26], ["People with them", 17], ["Office", 26], ["Reason", 22], ["How", 14], ["In", 11], ["Out", 11], ["Length (min)", 13]],
                rows: visitRows(R, R.list || []),
            }];
        },
    };

    // Real days and times for Excel, so they can be sorted and counted: days since December 30, 1899.
    const dayCell = (date) => ({
        text: Kit.shortDate(date) + ", " + date.getFullYear(),
        value: (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(1899, 11, 30)) / 864e5,
        look: LOOK.day,
    });
    const timeCell = (date) => ({ text: clock(date), value: (date.getHours() * 60 + date.getMinutes()) / 1440, look: LOOK.time });
    const visitRows = (R, visits) => visits.map((visit) => [
        dayCell(dateOf(visit.in)), visit.visitor, visit.with, R.nameOf(visit.office), visit.reason, HOW[visit.how][0],
        timeCell(dateOf(visit.in)), visit.out ? timeCell(dateOf(visit.out)) : "", visit.minutes,
    ]);
    const sheetsOf = (keys, R) => keys.flatMap((key) => SHEETS[key](R));

    /* ---------- The .xlsx file ---------- */

    const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const PACKAGE = "http://schemas.openxmlformats.org/package/2006/";
    const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
    const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    // The looks of a cell, by their number in the styles.
    const LOOK = { plain: 0, title: 1, heading: 2, total: 3, day: 4, time: 5 };
    const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}">`
        + '<numFmts count="1"><numFmt numFmtId="164" formatCode="mmm\\ d\\,\\ yyyy"/></numFmts>'
        + '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF0B2A5B"/><name val="Calibri"/></font>'
        + '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
        + '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
        + '<fill><patternFill patternType="solid"><fgColor rgb="FF0B2A5B"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEFF4FB"/></patternFill></fill></fills>'
        + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        + '<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
        + '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="3" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
        + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>'
        + '<xf numFmtId="18" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>';

    /** 0 is A, 26 is AA. */
    function columnName(index) {
        let name = "";
        for (let rest = index + 1; rest; rest = Math.floor((rest - 1) / 26)) {
            name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
        }
        return name;
    }

    /** Text for the file: without the control characters a spreadsheet can't open. */
    // eslint-disable-next-line no-control-regex
    const clean = (value) => xml(String(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, ""));

    function cell(content, row, column, plain) {
        const [value, look] = content && content.look ? [content.value, content.look] : [content, plain];
        const at = `r="${columnName(column)}${row}" s="${look}"`;
        if (value === null || value === undefined || value === "") {
            return `<c ${at}/>`;
        }
        return typeof value === "number" ? `<c ${at}><v>${value}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${clean(value)}</t></is></c>`;
    }

    function sheetXML(sheet, about, first) {
        const rows = [
            `<row r="1">${cell(sheet.name, 1, 0, LOOK.title)}</row>`,
            `<row r="2">${cell(about, 2, 0, LOOK.plain)}</row>`,
            `<row r="4">${sheet.columns.map((column, index) => cell(column[0], 4, index, LOOK.heading)).join("")}</row>`,
        ].concat(sheet.rows.map((row, n) => {
            const look = sheet.total && n === sheet.rows.length - 1 ? LOOK.total : LOOK.plain;
            return `<row r="${n + 5}">${row.map((value, index) => cell(value, n + 5, index, look)).join("")}</row>`;
        }));
        const widths = sheet.columns.map((column, index) => `<col min="${index + 1}" max="${index + 1}" width="${column[1]}" customWidth="1"/>`).join("");
        return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"${first ? ' tabSelected="1"' : ""}>`
            + `<pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${rows.join("")}</sheetData>`
            + (sheet.filter && sheet.rows.length ? `<autoFilter ref="A4:${columnName(sheet.columns.length - 1)}${sheet.rows.length + 4}"/>` : "") + "</worksheet>";
    }

    /** The workbook: a title, headings that stay on top while scrolling, and one sheet for each part. */
    function toXLSX(sheets, R) {
        const about = `${R.range} · ${R.officeLabel} · ${Kit.madeOn(R)} by ${R.maker.name}`;
        const each = (text) => sheets.map((sheet, index) => text(sheet, index + 1)).join("");
        const files = {
            "[Content_Types].xml": `${HEAD}<Types xmlns="${PACKAGE}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
                + `<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}sheet.main+xml"/>`
                + `<Override PartName="/xl/styles.xml" ContentType="${TYPE}styles+xml"/>${each((_, n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${TYPE}worksheet+xml"/>`)}</Types>`,
            "_rels/.rels": `${HEAD}<Relationships xmlns="${PACKAGE}relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
            "xl/workbook.xml": `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets>${each((sheet, n) => `<sheet name="${xml(sheet.name.slice(0, 31))}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`,
            "xl/_rels/workbook.xml.rels": `${HEAD}<Relationships xmlns="${PACKAGE}relationships">${each((_, n) => `<Relationship Id="rId${n}" Type="${RELATIONS}/worksheet" Target="worksheets/sheet${n}.xml"/>`)}`
                + `<Relationship Id="rId${sheets.length + 1}" Type="${RELATIONS}/styles" Target="styles.xml"/></Relationships>`,
            "xl/styles.xml": STYLES,
        };
        sheets.forEach((sheet, index) => {
            files[`xl/worksheets/sheet${index + 1}.xml`] = sheetXML(sheet, about, index === 0);
        });
        return new Blob(zip(files), { type: TYPE + "sheet" });
    }

    const CRC = Array.from({ length: 256 }, (_, n) => {
        let value = n;
        for (let k = 0; k < 8; k++) {
            value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
        }
        return value >>> 0;
    });

    function checksum(bytes) {
        let value = ~0;
        for (const byte of bytes) {
            value = CRC[(value ^ byte) & 255] ^ (value >>> 8);
        }
        return ~value >>> 0;
    }

    /** A zip of {path: text}, without compression: what an .xlsx file is. */
    function zip(files) {
        const encoder = new TextEncoder();
        const now = new Date();
        const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const parts = [];
        const index = [];
        let at = 0;
        Object.entries(files).forEach(([path, text]) => {
            const name = encoder.encode(path);
            const bytes = encoder.encode(text);
            // The same fields twice: before each file, and in the index at the end.
            const fields = (view, offset) => {
                view.setUint16(offset, 20, true);
                view.setUint16(offset + 2, 0x0800, true); // the names are UTF-8
                view.setUint16(offset + 8, day, true);
                view.setUint32(offset + 10, checksum(bytes), true);
                view.setUint32(offset + 14, bytes.length, true);
                view.setUint32(offset + 18, bytes.length, true);
                view.setUint16(offset + 22, name.length, true);
            };
            const local = new DataView(new ArrayBuffer(30));
            local.setUint32(0, 0x04034b50, true);
            fields(local, 4);
            const entry = new DataView(new ArrayBuffer(46));
            entry.setUint32(0, 0x02014b50, true);
            entry.setUint16(4, 20, true);
            fields(entry, 6);
            entry.setUint32(42, at, true);
            parts.push(new Uint8Array(local.buffer), name, bytes);
            index.push(new Uint8Array(entry.buffer), name);
            at += 30 + name.length + bytes.length;
        });
        const end = new DataView(new ArrayBuffer(22));
        const count = Object.keys(files).length;
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, count, true);
        end.setUint16(10, count, true);
        end.setUint32(12, index.reduce((size, bytes) => size + bytes.length, 0), true);
        end.setUint32(16, at, true);
        return [...parts, ...index, new Uint8Array(end.buffer)];
    }

    Object.assign(Kit, { SHEETS, sheetsOf, visitRows, toXLSX });
})(window.ReportKit);
