# Reports: one for each part, or all of them together

After the technical defense (December 2026) the panel asked for a report of **every part** of the
Reports page, all of them combined, and the walking map as a picture with its lines and numbers. Before
that there was one printed page.

Open **Reports** on the Admin dashboard. Every card has **Download**, and **Full report** at the top
puts the chosen parts in one file.

## The parts

| Part | What it shows | Files |
|---|---|---|
| Summary | Visits, average visit, answered in time, didn't come, **What stands out**, how visits began | PDF, picture, Excel |
| Visits per day (per hour for one day, per week for a quarter) | A bar for each day and the same numbers in a table. Weekends and days the campus was closed are gray | PDF, picture, Excel |
| Offices | Visits, time at the office, how fast each one answers, expired requests | PDF, picture, Excel |
| Why people visit | The reasons, and which office gets which | PDF, picture, Excel |
| Busiest hours | Each weekday and hour | PDF, picture, Excel |
| Walking routes map | The campus with every visitor's walk, and a card on each office and gate with its numbers | PDF, picture, Excel |
| List of visits | Every visit, with the visitor's name | PDF, Excel |

Each one says in plain sentences what the numbers mean.

- **PDF:** A4 pages with the seal, the period, page numbers and, when ticked, lines to sign
  (**Prepared by**, with the name of the person signed in, and **Noted by**). The map has its own wide
  page.
- **Picture:** a PNG, 2,700 pixels wide, for slides and documents.
- **Excel:** a sheet for each part, with numbers, days and times kept as such, so they can be added,
  sorted and charted.
- **Print** prints the same pages.

What is shown before the download is the file itself: the same pages, or the same sheets.

## Period and office

Today, this week, this month, **last month**, this quarter, or **chosen dates**. Each is compared with
a stretch of the same length before it, and the page says which one: "compared with the same days of
November".

With one office chosen, every number and file is about that office, and its name is in the file's name.

## How things are counted

- A **visit** is one office visited. Someone who goes to three offices in one day is three visits and
  **one person** (`ONE_VISIT.md`). People who came along are counted under people.
- **Average visit** is from the gate to the gate, without the time out for now. For one office it is
  the time at that office. Visits over 10 hours were never checked out, so their length is left out.
- **How a visit began:** booked ahead, walk-in, registered by the guard, or added while inside.
- **Answered in time:** requests the office answered, out of those it answered or let expire. The
  average answer counts working time only (Monday to Friday, 8 AM to 5 PM).
- **Didn't come:** approved, but never scanned at the gate.
- The busiest hours always show 8 AM to 5 PM, and more when somebody came earlier or later.
- More than 6 reasons: the smallest are put together as **Other**.

## The walking map

The map is drawn from the readings the visitors' phones sent, the same walks as on the Walking routes
panel (`ADMIN_DASHBOARD.md`):

- each walk is a blue line, darker where many people walked; a dotted part had no readings;
- each **office** (a blue dot) and each **gate** (a green square) has a card with its name and
  numbers: "13 walks · 1.4 min" from the gate, "42 in · 42 out";
- the **busiest walkway** has an orange ring: the 6-meter square most walks crossed, away from gates
  and doors. It is only shown when at least 4 walks crossed it;
- above the map: the walks, how many reached their office, the usual time from the gate, and how
  exact the phones' GPS was. Under it, what the lines and signs mean. The Excel file also has every
  walk on a row;
- **The routes drawn in Campus map** can be ticked, to compare them with where people really walked.

It has no names. The latest 400 walks are drawn, and the numbers count them all. The streets and
buildings under the walks come from OpenFreeMap. When they can't be loaded, the map is drawn on a
plain background and everything else is still there.

In the PDF, the pages after the map have a small map for each office with only its own walks, and the
tables of the offices and the gates.

## Names

Only **List of visits** has names. It is not ticked in the Full report, and the names are asked from
the server only when that part is opened. Each time, Activity keeps who opened it, for which dates and
how many rows (**Opened the list of visits**).

## How it works

`admin_report.php` answers with every number of the period. The browser makes the files, so nothing is
stored on the server.

There is one drawing for everything (`report_draw.js`): a page is a list of texts, bars and lines in
points, as on paper. That list becomes the SVG on the screen, the PNG and the PDF, so all three look
the same. The PDF is made with jsPDF (`assets/vendor`), and the letters are the site's own Poppins
files (`assets/fonts`), so a text is as wide in the PDF as on the screen.

| Address | |
|---|---|
| `admin_report.php?period=today\|week\|month\|last\|quarter&office=IT` | The numbers of a period |
| `…?period=dates&from=2026-12-01&to=2026-12-15` | Chosen dates. Wrong ones answer 422 with the reason |
| `…&list=1` | Also every visit with its name |

**To add a part:** its numbers in `report_build()`, its name in `PARTS` and its sentences and page in
`report_pages.js`, its sheet in `SHEETS` in `report_excel.js`, and a card in `admin.html`.

## Files

| File | Purpose |
|---|---|
| `phone_tracker/report_service.php` | All the numbers |
| `phone_tracker/admin_report.php` | The address |
| `phone_tracker/analytics_period.php` | The start and end of a period |
| `phone_tracker/route_walks_service.php` | The walks, also for the Walking routes panel |
| `phone_tracker/reports.js`, `reports.css` | The page and the report viewer |
| `phone_tracker/report_draw.js` | Drawing: screen, picture, PDF |
| `phone_tracker/report_map.js` | The walking map |
| `phone_tracker/report_pages.js` | The pages, their charts and sentences |
| `phone_tracker/report_excel.js` | The Excel file |

## Testing

`php phone_tracker/tools/reports_test.php`, on a fresh test database, fills in visits with known numbers
and checks what comes out. The image check (`.github/workflows/server-image.yml`) runs it, and checks
that the files the PDF needs are served.
