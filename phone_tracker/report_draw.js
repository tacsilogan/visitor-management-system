/*
 * The Reports files (REPORTS.md), part 1: drawing. A Page only lists what to draw, in points as on
 * paper. That one list is shown on the screen as SVG, saved as a PNG picture, and written into a
 * PDF, so all three look the same. It also holds the pictures and fonts the drawings use.
 */
window.ReportKit = window.ReportKit || {};

(function (Kit) {
    "use strict";

    const COLOR = {
        ink: "#142033", text: "#2b3646", muted: "#5a6675", rule: "#d9e0ea", soft: "#eff4fb",
        blue: "#0755b5", navy: "#0b2a5b", teal: "#12a184", orange: "#e08a00", violet: "#8e5bd9", green: "#0f8a5f",
    };

    // The site's own copy of Poppins, so a text is exactly as wide in the PDF as on the screen.
    const FONT_NAME = "Report Poppins";
    const FONT = '"' + FONT_NAME + '", Poppins, Arial, sans-serif';
    const FONT_FILES = { 400: "Poppins-Regular", 600: "Poppins-SemiBold", 700: "Poppins-Bold" };
    const PDF_LIBRARY = "assets/vendor/jspdf-4.2.1.umd.min.js";
    const SEAL = "assets/images/isatu-seal-192.png";

    const fontBytes = {};
    const pictures = {};

    /* ---------- Small helpers ---------- */

    const xml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const round = (value) => Math.round(value * 100) / 100;
    const weightOf = (weight) => (weight >= 700 ? 700 : weight >= 600 ? 600 : 400);

    const ruler = document.createElement("canvas").getContext("2d");
    ruler.fontKerning = "none";

    /** How wide a text is, in points. */
    function widthOf(text, size, weight) {
        ruler.font = weightOf(weight) + " 100px " + FONT;
        return (ruler.measureText(text).width * size) / 100;
    }

    function toBase64(buffer) {
        const bytes = new Uint8Array(buffer);
        let text = "";
        for (let i = 0; i < bytes.length; i += 0x8000) {
            text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return btoa(text);
    }

    async function fetchFile(url) {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error("Could not load " + url);
        }
        return response;
    }

    /* ---------- One page ---------- */

    class Page {
        constructor(width, height, label) {
            this.w = width;
            this.h = height;
            this.label = label || "";
            this.ops = [];
            this.list = this.ops;
            // Parts of the page with a number to show when pointed at: {x, y, w, h, tip}.
            this.hits = [];
        }

        add(op) {
            this.list.push(op);
            return this;
        }

        /** o: w weight, c color, a "start" | "middle" | "end". y is the line the letters stand on. */
        text(text, x, y, size, o = {}) {
            return this.add({ t: "text", s: String(text), x, y, size, w: o.w || 400, c: o.c || COLOR.text, a: o.a || "start" });
        }

        /** o: f fill, s stroke, sw stroke width, r corner, o opacity. */
        rect(x, y, w, h, o = {}) {
            return this.add({ t: "rect", x, y, w, h, r: o.r || 0, f: o.f, s: o.s, sw: o.sw || 1, o: o.o ?? 1 });
        }

        /** A line through points [[x, y], …]. o: d dashes, close, and as for rect(). */
        path(points, o = {}) {
            return this.add({ t: "path", p: points, f: o.f, s: o.s, sw: o.sw || 1, o: o.o ?? 1, d: o.d, close: !!o.close });
        }

        line(x1, y1, x2, y2, o = {}) {
            return this.path([[x1, y1], [x2, y2]], Object.assign({ s: COLOR.rule, sw: 0.75 }, o));
        }

        dot(x, y, r, o = {}) {
            return this.add({ t: "dot", x, y, r, f: o.f, s: o.s, sw: o.sw || 1, o: o.o ?? 1 });
        }

        /** A picture added with setPicture(); left out when there is none by that name. */
        picture(key, x, y, w, h) {
            return pictures[key] ? this.add({ t: "picture", k: key, x, y, w, h }) : this;
        }

        /** Everything draw() adds stays inside the box. */
        clip(x, y, w, h, r, draw) {
            const op = { t: "clip", x, y, w, h, r, ops: [] };
            const outer = this.list;
            this.add(op);
            this.list = op.ops;
            draw();
            this.list = outer;
            return this;
        }
    }

    /**
     * Splits a text into lines that fit the width; **bold** marks the words that matter.
     * Returns one list for each line, with its runs of equal weight: {s, w, x, end}.
     */
    function lines(text, size, width, base = 400) {
        const words = [];
        String(text).split("**").forEach((part, index) => {
            part.split(/(\s+)/).forEach((word) => {
                if (word) {
                    words.push({ s: word, w: index % 2 ? 700 : base });
                }
            });
        });
        const out = [[]];
        let x = 0;
        words.forEach((word) => {
            if (/^\s+$/.test(word.s)) {
                x += x > 0 ? widthOf(" ", size, word.w) : 0;
                return;
            }
            const w = widthOf(word.s, size, word.w);
            if (x > 0 && x + w > width + 0.01) {
                out.push([]);
                x = 0;
            }
            const row = out[out.length - 1];
            const last = row[row.length - 1];
            if (last && last.w === word.w && Math.abs(last.end + widthOf(" ", size, word.w) - x) < 0.01) {
                last.s += " " + word.s;
                last.end = x + w;
            } else {
                row.push({ s: word.s, w: word.w, x, end: x + w });
            }
            x += w;
        });
        return out;
    }

    /** The text cut with "…" when it is wider than the room it has. */
    function fitted(text, size, weight, width) {
        const whole = String(text);
        if (widthOf(whole, size, weight) <= width) {
            return whole;
        }
        let end = whole.length;
        while (end > 1 && widthOf(whole.slice(0, end).trimEnd() + "…", size, weight) > width) {
            end -= 1;
        }
        return whole.slice(0, end).trimEnd() + "…";
    }

    /** Writes a text over as many lines as it needs; returns the y under it. */
    function paragraph(page, text, x, y, width, size, o = {}) {
        const lead = o.lead || size * 1.5;
        const rows = lines(text, size, width, o.w);
        rows.forEach((row, index) => {
            row.forEach((run) => {
                page.text(run.s, x + run.x, y + size * 0.95 + index * lead, size, { w: run.w, c: run.w >= 700 ? o.strong || COLOR.ink : o.c });
            });
        });
        return y + rows.length * lead;
    }

    /** A bar with rounded far corners: up for columns, or o.way "right" for rows. */
    function bar(page, x, y, w, h, o = {}) {
        if (w <= 0 || h <= 0) {
            return;
        }
        const points = [];
        const arc = (cx, cy, r, from) => {
            for (let i = 0; i <= 4; i++) {
                const angle = ((from + i * 22.5) * Math.PI) / 180;
                points.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
            }
        };
        if (o.way === "right") {
            const r = Math.min(o.r ?? 2.5, h / 2, w);
            points.push([x, y + h], [x, y]);
            arc(x + w - r, y + r, r, 270);
            arc(x + w - r, y + h - r, r, 0);
        } else {
            const r = Math.min(o.r ?? 2.5, w / 2, h);
            points.push([x, y + h]);
            arc(x + r, y + r, r, 180);
            arc(x + w - r, y + r, r, 270);
            points.push([x + w, y + h]);
        }
        page.path(points, { f: o.f || COLOR.blue, close: true });
    }

    /* ---------- Pictures and fonts ---------- */

    /** Keeps a picture (a Blob) by name, ready for all three outputs. */
    async function setPicture(key, blob) {
        const data = "data:" + blob.type + ";base64," + toBase64(await blob.arrayBuffer());
        const url = URL.createObjectURL(blob);
        const image = new Image();
        image.src = url;
        await image.decode();
        dropPicture(key);
        pictures[key] = { image, url, data, kind: blob.type === "image/jpeg" ? "JPEG" : "PNG" };
    }

    function dropPicture(key) {
        if (pictures[key]) {
            URL.revokeObjectURL(pictures[key].url);
            delete pictures[key];
        }
    }

    let readying = null;

    /** Loads the fonts and the seal once. Without them the page still shows, in the page's own font. */
    function ready() {
        const font = async (weight) => {
            const bytes = await (await fetchFile("assets/fonts/" + FONT_FILES[weight] + ".ttf")).arrayBuffer();
            fontBytes[weight] = bytes;
            document.fonts.add(await new FontFace(FONT_NAME, bytes, { weight: String(weight) }).load());
        };
        readying = readying || Promise.all([
            ...Object.keys(FONT_FILES).map(font),
            fetchFile(SEAL).then((response) => response.blob()).then((blob) => setPicture("seal", blob)),
        ]).catch((error) => {
            readying = null;
            console.warn("Reports: " + error.message);
        });
        return readying;
    }

    /* ---------- On the screen: SVG ---------- */

    let clipCount = 0;

    /** withNumbers: the parts that show a number when pointed at (Page.hits). */
    function toSVG(page, title, withNumbers) {
        const look = (o) => (o.f ? ' fill="' + o.f + '"' : ' fill="none"')
            + (o.s ? ' stroke="' + o.s + '" stroke-width="' + round(o.sw) + '"' : "")
            // Only a line or only a color: seen through without an extra layer, which is much quicker.
            + (o.o < 1 ? (o.f && o.s ? " " : o.f ? " fill-" : " stroke-") + 'opacity="' + round(o.o) + '"' : "");
        const box = (o) => 'x="' + round(o.x) + '" y="' + round(o.y) + '" width="' + round(o.w) + '" height="' + round(o.h) + '"';
        const one = {
            text: (o) => '<text x="' + round(o.x) + '" y="' + round(o.y) + '" font-size="' + round(o.size) + '" font-weight="' + weightOf(o.w) + '" fill="' + o.c + '"'
                + (o.a === "start" ? "" : ' text-anchor="' + o.a + '"') + ">" + xml(o.s) + "</text>",
            rect: (o) => "<rect " + box(o) + (o.r ? ' rx="' + round(o.r) + '"' : "") + look(o) + "/>",
            dot: (o) => '<circle cx="' + round(o.x) + '" cy="' + round(o.y) + '" r="' + round(o.r) + '"' + look(o) + "/>",
            path: (o) => '<path d="M' + o.p.map((q) => round(q[0]) + " " + round(q[1])).join("L") + (o.close ? "Z" : "") + '"' + look(o)
                + ' stroke-linecap="round" stroke-linejoin="round"' + (o.d ? ' stroke-dasharray="' + o.d.join(" ") + '"' : "") + "/>",
            picture: (o) => (pictures[o.k] ? '<image href="' + pictures[o.k].url + '" ' + box(o) + ' preserveAspectRatio="none"/>' : ""),
            clip: (o) => {
                const id = "report-clip-" + ++clipCount;
                return '<clipPath id="' + id + '"><rect ' + box(o) + ' rx="' + (o.r || 0) + '"/></clipPath><g clip-path="url(#' + id + ')">' + all(o.ops) + "</g>";
            },
        };
        const all = (ops) => ops.map((o) => one[o.t](o)).join("");
        const hits = (withNumbers ? page.hits : []).map((h) => '<rect class="rp-hit" fill="transparent" ' + box(h) + ' data-tip="' + xml(h.tip) + '"/>').join("");
        return '<svg viewBox="0 0 ' + page.w + " " + page.h + '" role="img" aria-label="' + xml(title || page.label) + '" xmlns="http://www.w3.org/2000/svg"'
            + " font-family='" + FONT + "' style=\"font-kerning:none\">" + all(page.ops) + hits + "</svg>";
    }

    /* ---------- As a picture: canvas, then PNG ---------- */

    function toCanvas(page, scale) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(page.w * scale);
        canvas.height = Math.round(page.h * scale);
        const c = canvas.getContext("2d");
        c.scale(scale, scale);
        c.fillStyle = "#ffffff";
        c.fillRect(0, 0, page.w, page.h);
        c.lineCap = "round";
        c.lineJoin = "round";
        c.fontKerning = "none";
        const paint = (o) => {
            if (o.f) {
                c.fillStyle = o.f;
                c.fill();
            }
            if (o.s) {
                c.strokeStyle = o.s;
                c.lineWidth = o.sw;
                c.setLineDash(o.d || []);
                c.stroke();
                c.setLineDash([]);
            }
        };
        const one = {
            text: (o) => {
                c.font = weightOf(o.w) + " " + o.size + "px " + FONT;
                c.fillStyle = o.c;
                c.textAlign = { start: "left", middle: "center", end: "right" }[o.a];
                c.fillText(o.s, o.x, o.y);
            },
            rect: (o) => {
                c.roundRect(o.x, o.y, o.w, o.h, o.r);
                paint(o);
            },
            dot: (o) => {
                c.arc(o.x, o.y, o.r, 0, Math.PI * 2);
                paint(o);
            },
            path: (o) => {
                o.p.forEach((q, index) => (index ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])));
                if (o.close) {
                    c.closePath();
                }
                paint(o);
            },
            picture: (o) => {
                if (pictures[o.k]) {
                    c.drawImage(pictures[o.k].image, o.x, o.y, o.w, o.h);
                }
            },
            clip: (o) => {
                c.save();
                c.roundRect(o.x, o.y, o.w, o.h, o.r || 0);
                c.clip();
                all(o.ops);
                c.restore();
            },
        };
        const all = (ops) => ops.forEach((o) => {
            c.globalAlpha = o.o ?? 1;
            c.beginPath();
            one[o.t](o);
            c.globalAlpha = 1;
        });
        all(page.ops);
        return canvas;
    }

    /** The page as a PNG picture, about `width` pixels wide. */
    function toPNG(page, width) {
        return new Promise((resolve, reject) => {
            toCanvas(page, width / page.w).toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture is empty"))), "image/png");
        });
    }

    /* ---------- As a PDF: real text and lines, with jsPDF ---------- */

    let pdfLibrary = null;

    /** Loads the PDF maker once; called early so the file is quick to make. */
    function pdfReady() {
        pdfLibrary = pdfLibrary || new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = PDF_LIBRARY;
            script.onload = () => resolve(window.jspdf.jsPDF);
            script.onerror = () => {
                pdfLibrary = null;
                script.remove();
                reject(new Error("Could not load " + PDF_LIBRARY));
            };
            document.head.append(script);
        });
        return pdfLibrary;
    }

    async function toPDF(pages, about) {
        const [JsPDF] = await Promise.all([pdfReady(), ready()]);
        const way = (page) => (page.w > page.h ? "landscape" : "portrait");
        const doc = new JsPDF({ unit: "pt", format: [pages[0].w, pages[0].h], orientation: way(pages[0]), compress: true });
        Object.keys(FONT_FILES).forEach((weight) => {
            doc.addFileToVFS("p" + weight + ".ttf", toBase64(fontBytes[weight]));
            doc.addFont("p" + weight + ".ttf", "P" + weight, "normal");
        });
        doc.setProperties({ title: about.title, author: about.author, creator: "ISATU Visitor Management" });
        const style = (o) => {
            if (o.f) {
                doc.setFillColor(o.f);
            }
            if (o.s) {
                doc.setDrawColor(o.s);
                doc.setLineWidth(o.sw);
                doc.setLineDashPattern(o.d || [], 0);
            }
            return o.f && o.s ? "FD" : o.f ? "F" : "S";
        };
        const box = (o, how) => (o.r ? doc.roundedRect(o.x, o.y, o.w, o.h, o.r, o.r, how) : doc.rect(o.x, o.y, o.w, o.h, how));
        const one = {
            text: (o) => {
                doc.setFont("P" + weightOf(o.w), "normal");
                doc.setFontSize(o.size);
                doc.setTextColor(o.c);
                doc.text(o.s, o.x - (o.a === "start" ? 0 : widthOf(o.s, o.size, o.w) / (o.a === "middle" ? 2 : 1)), o.y);
            },
            rect: (o) => box(o, style(o)),
            dot: (o) => doc.circle(o.x, o.y, o.r, style(o)),
            path: (o) => {
                const how = style(o);
                doc.setLineCap("round");
                doc.setLineJoin("round");
                doc.lines(o.p.slice(1).map((q, index) => [q[0] - o.p[index][0], q[1] - o.p[index][1]]), o.p[0][0], o.p[0][1], [1, 1], how, o.close);
            },
            picture: (o) => {
                if (pictures[o.k]) {
                    doc.addImage(pictures[o.k].data, pictures[o.k].kind, o.x, o.y, o.w, o.h, o.k, "FAST");
                }
            },
            clip: (o) => {
                doc.saveGraphicsState();
                box(o, null);
                doc.clip();
                doc.discardPath();
                all(o.ops);
                doc.restoreGraphicsState();
            },
        };
        const all = (ops) => ops.forEach((o) => {
            const faint = o.o !== undefined && o.o < 1;
            if (faint) {
                doc.saveGraphicsState();
                doc.setGState(new doc.GState({ opacity: o.o, "stroke-opacity": o.o }));
            }
            one[o.t](o);
            if (faint) {
                doc.restoreGraphicsState();
            }
        });
        pages.forEach((page, index) => {
            if (index) {
                doc.addPage([page.w, page.h], way(page));
            }
            all(page.ops);
        });
        return doc.output("blob");
    }

    Object.assign(Kit, { COLOR, Page, xml, widthOf, lines, fitted, paragraph, bar, ready, setPicture, dropPicture, toSVG, toCanvas, toPNG, pdfReady, toPDF });
})(window.ReportKit);
