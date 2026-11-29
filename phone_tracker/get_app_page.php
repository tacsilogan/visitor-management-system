<?php
/*
 * The site's main page, for visitors (GROUP_VISITS.md, "Getting the app"): what a visit is like,
 * how to get the ISATU Visits app and install it, what to do without an Android phone, privacy,
 * and common questions. Staff use "Staff sign in" in the top bar. The root index.php shows it,
 * so every link here is relative to the site's main address. The download is the version the
 * Admin published in Admin › Menu › Visitor app.
 *
 * One section per subject, each a full-width band. The opening screen fills the window exactly,
 * so a visitor sees one message and one button first.
 */
if (realpath((string) ($_SERVER["SCRIPT_FILENAME"] ?? "")) === __FILE__) {
    header("Location: ../");
    exit;
}

require_once __DIR__ . "/db.php";
require_once __DIR__ . "/app_release_service.php";

$release = app_release_current($conn);
$siteUrl = app_release_site_url();
$conn->close();

header("Content-Type: text/html; charset=utf-8");
header("X-Frame-Options: DENY");
header("Content-Security-Policy: frame-ancestors 'none'");
header("X-Content-Type-Options: nosniff");
header("Referrer-Policy: strict-origin-when-cross-origin");
header("Cache-Control: no-cache");

$h = fn (string $text): string => htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, "UTF-8");
$version = $release ? (string) $release["version_name"] : "";
$size = $release ? app_release_size_label((int) $release["file_size"]) : "";
$whatsNew = $release ? trim((string) $release["whats_new"]) : "";
$asset = "phone_tracker/assets/images/";
$year = date("Y");
$icon = [
    "download" => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
    "down" => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    "calendar" => '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4M8 14h3"/></svg>',
    "qr" => '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.2"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.2"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.2"/><path d="M14 14h2.5v2.5H14zM18 18h2.5v2.5H18zM14 18.5h1M18.5 14h2"/></svg>',
    "id" => '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.6-1.4 1.7-2 3-2s2.4.6 3 2M15 10h3M15 13h3"/></svg>',
    "map" => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z"/><path d="M9 4v14M15 6v14"/></svg>',
    "phone" => '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>',
    "people" => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20"/><circle cx="9.5" cy="7.5" r="3.5"/><path d="M17 11a3 3 0 1 0 0-6M21 20v-1.5a4 4 0 0 0-3-3.9"/></svg>',
    "pin" => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-4.5 7-12a7 7 0 1 0-14 0c0 7.5 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
    "hand" => '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M9 9.5v5M15 9.5v5"/></svg>',
    "clock" => '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    "shield" => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6v5.5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></svg>',
    "check" => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    "up" => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>',
];
?>
<!DOCTYPE html>
<html lang="en" class="no-js">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<meta name="theme-color" content="#003B82">
<meta name="description" content="Visiting Iloilo Science and Technology University? Get the ISATU Visits app to book your visit, show your pass at the gate, and find the office on the campus map.">
<meta property="og:title" content="ISATU Visits · Book your campus visit">
<meta property="og:description" content="Book your visit, show your pass at the gate, and find the office on the campus map.">
<meta property="og:image" content="<?= $h(rtrim($siteUrl, "/") . "/" . $asset . "isatu-seal-512.png") ?>">
<title>ISATU Visits · Book your campus visit</title>
<link rel="icon" href="<?= $asset ?>isatu-seal-192.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap">
<style>
:root {
    --navy: #003b82;
    --navy-deep: #002a5e;
    --blue: #0757b9;
    --blue-dark: #06357a;
    --gold: #ffcb2f;
    --gold-soft: #fff4cc;
    --ink: #172033;
    --body: #3d4b5f;
    --muted: #64748b;
    --line: #dde5f0;
    --wash: #f4f7fc;
    --soft: #e8f0fd;
    --green: #127a43;
    --white: #ffffff;
    --radius: 20px;
    --shadow: 0 1px 2px rgba(16, 24, 40, .05), 0 8px 24px rgba(16, 24, 40, .06);
    --shadow-lift: 0 2px 4px rgba(16, 24, 40, .06), 0 18px 40px rgba(16, 24, 40, .12);
    --gutter: max(20px, env(safe-area-inset-left));
    --bar: 68px;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-padding-top: calc(var(--bar) + 12px); }
@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
body { margin: 0; background: var(--white); color: var(--ink); font-family: Poppins, "Segoe UI", Roboto, Arial, sans-serif; font-size: 16px; line-height: 1.6; text-rendering: optimizeLegibility; -webkit-font-smoothing: antialiased; }
a { color: var(--blue); }
img { max-width: 100%; }
svg { flex: none; }
:focus-visible { outline: 3px solid var(--gold); outline-offset: 3px; border-radius: 10px; }
.wrap { width: min(1160px, 100%); margin: 0 auto; padding: 0 var(--gutter); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.skip { position: absolute; z-index: 60; top: 8px; left: 8px; padding: 10px 16px; border-radius: 12px; background: var(--gold); color: var(--ink); font-weight: 700; text-decoration: none; transform: translateY(-160%); transition: transform .2s; }
.skip:focus { transform: none; }

/* ---------- Buttons ---------- */
.btn { display: inline-flex; min-height: 56px; align-items: center; justify-content: center; gap: 10px; padding: 0 26px; border-radius: 16px; font: 700 16px/1.2 Poppins, Arial, sans-serif; text-decoration: none; white-space: nowrap; transition: transform .18s ease, box-shadow .18s ease, background-color .18s ease; }
.btn svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.3; stroke-linecap: round; stroke-linejoin: round; }
.btn-gold { background: var(--gold); color: #10182b; box-shadow: 0 10px 24px rgba(255, 203, 47, .28), 0 4px 10px rgba(0, 0, 0, .18); }
.btn-gold:hover { background: #ffd54d; transform: translateY(-2px); box-shadow: 0 14px 30px rgba(255, 203, 47, .34), 0 6px 14px rgba(0, 0, 0, .2); }
.btn-ghost { border: 1.5px solid rgba(255, 255, 255, .5); color: var(--white); }
.btn-ghost:hover { background: rgba(255, 255, 255, .1); border-color: var(--white); }
.btn-small { min-height: 42px; padding: 0 16px; border-radius: 12px; font-size: 14px; }
.btn-small svg { width: 18px; height: 18px; }

/* ---------- Top bar ---------- */
.top { position: absolute; z-index: 40; top: 0; left: 0; right: 0; padding-top: env(safe-area-inset-top); color: var(--white); transition: background-color .25s ease, box-shadow .25s ease, transform .25s ease; }
.js .top { position: fixed; }
.top .wrap { display: flex; height: var(--bar); align-items: center; gap: 18px; }
.brand { display: inline-flex; align-items: center; gap: 10px; color: inherit; font-size: 17px; font-weight: 700; letter-spacing: -.01em; text-decoration: none; }
.brand img { width: 40px; height: 40px; padding: 2px; border-radius: 50%; background: var(--white); box-shadow: 0 4px 14px rgba(0, 0, 0, .22); }
.top nav { display: none; margin-left: auto; gap: 4px; }
.top nav a { padding: 8px 12px; border-radius: 10px; color: rgba(255, 255, 255, .82); font-size: 14px; font-weight: 500; text-decoration: none; transition: color .15s, background-color .15s; }
.top nav a:hover { color: var(--white); background: rgba(255, 255, 255, .08); }
.top nav a.is-here { color: var(--gold); }
.top-actions { display: flex; margin-left: auto; align-items: center; gap: 10px; }
.staff { display: inline-flex; min-height: 40px; align-items: center; padding: 0 16px; border: 1.5px solid rgba(255, 255, 255, .45); border-radius: 999px; color: var(--white); font-size: 13.5px; font-weight: 600; text-decoration: none; white-space: nowrap; transition: background-color .15s, border-color .15s; }
.staff:hover { background: rgba(255, 255, 255, .12); border-color: var(--white); }
.top-cta { display: none; }
.top.is-solid { background: rgba(0, 42, 94, .96); box-shadow: 0 6px 24px rgba(0, 20, 50, .25); -webkit-backdrop-filter: saturate(140%) blur(10px); backdrop-filter: saturate(140%) blur(10px); }
.top.show-cta .top-cta { display: inline-flex; }

/* ---------- Opening screen ---------- */
.hero { position: relative; display: flex; min-height: 100vh; min-height: 100svh; align-items: center; overflow: hidden; padding: calc(var(--bar) + env(safe-area-inset-top) + 28px) 0 104px; background: var(--navy-deep); color: var(--white); isolation: isolate; }
.hero-bg { position: absolute; inset: 0; z-index: -2; background: url("<?= $asset ?>get-app/campus-front.jpg") center 35% / cover no-repeat; transform: scale(1.04); filter: blur(1.5px) saturate(.85); }
.hero::before { content: ""; position: absolute; inset: 0; z-index: -1; background:
    radial-gradient(60% 55% at 78% 45%, rgba(255, 203, 47, .16), transparent 65%),
    linear-gradient(105deg, rgba(0, 30, 72, .97) 0%, rgba(0, 47, 105, .93) 42%, rgba(0, 59, 130, .78) 100%); }
.hero::after { content: ""; position: absolute; right: -140px; bottom: -160px; z-index: -1; width: 520px; height: 520px; background: url("<?= $asset ?>get-app/seal-mark.png") center / contain no-repeat; opacity: .06; }
.hero .wrap { display: grid; gap: 40px; align-items: center; }
.kicker { display: inline-flex; margin: 0 0 18px; align-items: center; gap: 10px; color: var(--gold); font-size: 12.5px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; }
.kicker::before { content: ""; width: 28px; height: 2px; border-radius: 2px; background: var(--gold); }
.hero h1 { margin: 0; text-wrap: balance; font-size: clamp(38px, 9vw, 66px); font-weight: 800; line-height: 1.04; letter-spacing: -.025em; }
.hero h1 .hl { display: block; color: var(--gold); }
.lead { max-width: 34ch; margin: 20px 0 30px; color: rgba(255, 255, 255, .86); font-size: clamp(16px, 2.3vw, 19px); line-height: 1.55; }
.hero-cta { display: flex; flex-wrap: wrap; gap: 12px; }
.hero-cta .btn-gold { flex: 1 1 100%; }
.hero-cta .btn-ghost { flex: 1 1 100%; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 18px 0 0; padding: 0; list-style: none; }
.chips li { display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 999px; background: rgba(255, 255, 255, .1); color: rgba(255, 255, 255, .9); font-size: 12.5px; font-weight: 500; }
.chips svg { width: 14px; height: 14px; fill: none; stroke: var(--gold); stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
.news { display: flex; max-width: 520px; margin: 18px 0 0; padding: 12px 14px; gap: 10px; align-items: flex-start; border: 1px solid rgba(255, 255, 255, .14); border-radius: 14px; background: rgba(255, 255, 255, .07); color: rgba(255, 255, 255, .92); font-size: 13.5px; line-height: 1.5; }
.news b { flex: none; padding: 1px 8px; border-radius: 999px; background: var(--gold); color: #10182b; font-size: 11.5px; font-weight: 700; letter-spacing: .02em; }
.soon { max-width: 520px; margin: 0 0 22px; padding: 16px 18px; border: 1px solid rgba(255, 203, 47, .45); border-radius: 16px; background: rgba(255, 255, 255, .08); color: var(--white); font-size: 15px; }
.soon b { display: block; color: var(--gold); font-size: 16px; }
.no-android { margin: 18px 0 0; color: rgba(255, 255, 255, .74); font-size: 13.5px; }
.no-android a { color: var(--white); font-weight: 600; text-underline-offset: 3px; }
.hero-side { display: none; }
.scroll-cue { position: absolute; left: 50%; bottom: calc(22px + env(safe-area-inset-bottom)); display: inline-flex; flex-direction: column; align-items: center; gap: 2px; color: rgba(255, 255, 255, .78); font-size: 12.5px; font-weight: 500; text-decoration: none; transform: translateX(-50%); }
.scroll-cue svg { width: 26px; height: 26px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.scroll-cue:hover { color: var(--white); }
@media (prefers-reduced-motion: no-preference) {
    .scroll-cue svg { animation: cue 1.8s ease-in-out infinite; }
    @keyframes cue { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(5px); } }
}
.hero-edge { position: absolute; left: 0; right: 0; bottom: 0; height: 5px; background: linear-gradient(90deg, var(--gold), #ffe08a 50%, var(--gold)); }

/* ---------- Sections ---------- */
.band { padding: clamp(64px, 10vw, 116px) 0; }
.band.is-wash { background: var(--wash); }
.head { max-width: 680px; margin: 0 0 clamp(32px, 5vw, 52px); }
.head.is-center { margin-right: auto; margin-left: auto; text-align: center; }
.eyebrow { display: inline-block; margin: 0 0 12px; padding: 5px 12px; border-radius: 999px; background: var(--soft); color: var(--blue); font-size: 12px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
.head h2 { margin: 0; text-wrap: balance; color: var(--navy-deep); font-size: clamp(29px, 4.6vw, 42px); font-weight: 800; line-height: 1.12; letter-spacing: -.02em; }
.head p:not(.eyebrow) { margin: 14px 0 0; color: var(--muted); font-size: clamp(15.5px, 2vw, 17.5px); }

/* How a visit works */
.flow { position: relative; display: grid; gap: 16px; margin: 0; padding: 0; list-style: none; counter-reset: flow; }
.flow li { position: relative; display: grid; align-content: start; grid-template-columns: 56px minmax(0, 1fr); gap: 2px 16px; padding: 22px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--white); box-shadow: var(--shadow); counter-increment: flow; transition: transform .2s ease, box-shadow .2s ease; }
.flow li:hover { transform: translateY(-3px); box-shadow: var(--shadow-lift); }
.flow .ico { position: relative; display: grid; width: 56px; height: 56px; grid-row: span 2; place-items: center; border-radius: 18px; background: var(--navy); color: var(--gold); }
.flow .ico::after { content: counter(flow); position: absolute; top: -8px; right: -8px; display: grid; width: 24px; height: 24px; place-items: center; border: 2px solid var(--white); border-radius: 50%; background: var(--gold); color: #10182b; font-size: 12px; font-weight: 800; }
.flow .ico svg { width: 28px; height: 28px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.flow h3 { margin: 0; align-self: end; color: var(--ink); font-size: 18px; line-height: 1.3; }
.flow p { margin: 4px 0 0; color: var(--body); font-size: 14.5px; }

/* Install */
.install-note { display: flex; max-width: 680px; margin: -18px 0 32px; padding: 14px 16px; gap: 12px; align-items: flex-start; border-radius: 16px; background: var(--gold-soft); color: #5c4400; font-size: 14px; }
.install-note svg { width: 22px; height: 22px; margin-top: 1px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.steps { display: grid; gap: 16px; margin: 0; padding: 0; list-style: none; }
.step { display: grid; grid-template-rows: auto 1fr auto; padding: 24px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--white); box-shadow: var(--shadow); }
.step .top-line { display: flex; align-items: center; gap: 14px; }
.step .n { display: grid; width: 42px; height: 42px; flex: none; place-items: center; border-radius: 14px; background: var(--navy); color: var(--gold); font-size: 18px; font-weight: 800; }
.step h3 { margin: 0; font-size: 18px; line-height: 1.3; }
.step p { margin: 12px 0 18px; color: var(--body); font-size: 14.5px; }
.step b { color: var(--ink); font-weight: 600; }

/* Little drawings of what the phone shows */
.mini { display: grid; align-content: center; min-height: 128px; padding: 16px; border-radius: 16px; background: linear-gradient(160deg, #eef3fb, #e3ebf7); font-size: 12.5px; }
.mini .dlg { padding: 14px 16px; border-radius: 14px; background: var(--white); box-shadow: 0 6px 16px rgba(16, 24, 40, .1); }
.mini .dlg strong { display: block; font-size: 13.5px; }
.mini .dlg span { display: block; color: var(--muted); font-size: 12px; line-height: 1.45; }
.mini .acts { display: flex; justify-content: flex-end; align-items: center; gap: 16px; margin-top: 10px; font-weight: 600; color: var(--blue); }
.mini .acts .dim { color: var(--muted); font-weight: 500; }
.mini .hl { padding: 3px 10px; border-radius: 9px; outline: 2px solid var(--gold); outline-offset: 1px; color: var(--blue); font-weight: 700; }
.mini .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 16px; border-radius: 14px; background: var(--white); box-shadow: 0 6px 16px rgba(16, 24, 40, .1); }
.mini .row strong { display: block; font-size: 13.5px; }
.mini .row small { display: block; color: var(--muted); font-size: 12px; }
.mini .toggle { position: relative; width: 42px; height: 24px; flex: none; border-radius: 999px; background: var(--blue); outline: 2px solid var(--gold); outline-offset: 2px; }
.mini .toggle::after { content: ""; position: absolute; top: 3px; right: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--white); }
.mini .app { display: flex; align-items: center; gap: 10px; }
.mini .app img { width: 32px; height: 32px; border-radius: 9px; background: var(--white); }
.install-more { display: flex; flex-wrap: wrap; align-items: center; gap: 14px 22px; margin-top: 32px; }
.install-more p { margin: 0; color: var(--muted); font-size: 14px; }

/* Good to know */
.cards { display: grid; gap: 16px; }
.card { display: flex; flex-direction: column; gap: 10px; padding: 26px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--white); box-shadow: var(--shadow); }
.card .ico { display: grid; width: 52px; height: 52px; place-items: center; border-radius: 16px; background: var(--soft); color: var(--blue); }
.card .ico.is-gold { background: var(--gold-soft); color: #8a5a00; }
.card .ico.is-green { background: #e5f5ec; color: var(--green); }
.card .ico svg { width: 26px; height: 26px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.card h3 { margin: 6px 0 0; font-size: 18px; line-height: 1.3; }
.card p { margin: 0; color: var(--body); font-size: 14.5px; }

/* Privacy */
.band.is-navy { position: relative; overflow: hidden; background: var(--navy-deep); color: var(--white); }
.band.is-navy::after { content: ""; position: absolute; left: -160px; top: -140px; width: 440px; height: 440px; background: url("<?= $asset ?>get-app/seal-mark.png") center / contain no-repeat; opacity: .05; }
.band.is-navy .eyebrow { background: rgba(255, 203, 47, .16); color: var(--gold); }
.band.is-navy .head h2 { color: var(--white); }
.band.is-navy .head p:not(.eyebrow) { color: rgba(255, 255, 255, .78); }
.promises { position: relative; z-index: 1; display: grid; gap: 16px; margin: 0; padding: 0; list-style: none; }
.promises li { display: grid; grid-template-columns: 48px minmax(0, 1fr); gap: 4px 16px; padding: 22px; border: 1px solid rgba(255, 255, 255, .12); border-radius: var(--radius); background: rgba(255, 255, 255, .06); }
.promises .ico { display: grid; width: 48px; height: 48px; grid-row: span 2; place-items: center; border-radius: 15px; background: rgba(255, 203, 47, .14); color: var(--gold); }
.promises .ico svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.promises h3 { margin: 0; align-self: end; font-size: 17px; line-height: 1.3; }
.promises p { margin: 2px 0 0; color: rgba(255, 255, 255, .78); font-size: 14.5px; }
.fine { position: relative; z-index: 1; margin: 26px 0 0; color: rgba(255, 255, 255, .7); font-size: 13.5px; }

/* Questions */
.faq-grid { display: grid; gap: 28px; }
.faq { display: grid; gap: 12px; }
.faq details { border: 1px solid var(--line); border-radius: 16px; background: var(--white); box-shadow: var(--shadow); transition: border-color .15s, box-shadow .15s; }
.faq details[open] { border-color: #b9cdee; box-shadow: var(--shadow-lift); }
.faq summary { display: flex; min-height: 64px; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 20px; font-size: 16px; font-weight: 600; line-height: 1.4; cursor: pointer; list-style: none; }
.faq summary::-webkit-details-marker { display: none; }
.faq summary::after { content: ""; flex: none; width: 28px; height: 28px; border-radius: 50%; background: var(--soft) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230757b9' stroke-width='2.4' stroke-linecap='round'%3E%3Cpath d='M12 6v12M6 12h12'/%3E%3C/svg%3E") center / 16px no-repeat; transition: transform .2s ease; }
.faq details[open] summary::after { transform: rotate(45deg); }
.faq details p { margin: 0; padding: 0 20px 20px; color: var(--body); font-size: 15px; }
.ask { padding: 22px; border-radius: var(--radius); background: var(--navy); color: var(--white); }
.ask strong { display: block; font-size: 17px; }
.ask p { margin: 6px 0 0; color: rgba(255, 255, 255, .8); font-size: 14.5px; }

/* Ready */
.ready { position: relative; display: grid; gap: 28px; overflow: hidden; padding: clamp(28px, 5vw, 56px); border-radius: 28px; background: linear-gradient(120deg, var(--navy-deep), var(--blue)); color: var(--white); box-shadow: 0 30px 60px rgba(0, 42, 94, .28); isolation: isolate; }
.ready::after { content: ""; position: absolute; right: -80px; top: -90px; z-index: -1; width: 340px; height: 340px; border-radius: 50%; background: radial-gradient(circle, rgba(255, 203, 47, .32), transparent 70%); }
.ready h2 { margin: 0; text-wrap: balance; font-size: clamp(28px, 4.4vw, 40px); font-weight: 800; line-height: 1.12; letter-spacing: -.02em; }
.ready p { max-width: 46ch; margin: 12px 0 24px; color: rgba(255, 255, 255, .85); font-size: 16px; }
.ready .btn-gold { width: 100%; }
.ready .meta { margin: 12px 0 0; color: rgba(255, 255, 255, .72); font-size: 13px; }
.ready-qr { display: none; }

/* Footer */
.foot { padding: 40px 0 calc(32px + env(safe-area-inset-bottom)); background: #001f47; color: rgba(255, 255, 255, .78); font-size: 13.5px; }
.foot .wrap { display: grid; gap: 22px; justify-items: center; text-align: center; }
.foot .brand { color: var(--white); }
.foot p { margin: 0; }
.foot .uni { color: var(--white); font-weight: 600; }
.foot .since { color: var(--gold); font-weight: 600; }
.to-top { display: inline-flex; align-items: center; gap: 6px; color: rgba(255, 255, 255, .78); font-weight: 600; text-decoration: none; }
.to-top svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
.to-top:hover { color: var(--white); }

/* Coming into view, gently (not with reduced motion) */
@media (prefers-reduced-motion: no-preference) {
    .js [data-reveal] { opacity: 0; transform: translateY(18px); transition: opacity .6s ease, transform .6s ease; }
    .js [data-reveal].is-in { opacity: 1; transform: none; }
}

/* ---------- Tablet ---------- */
@media (min-width: 640px) {
    .hero-cta .btn-gold, .hero-cta .btn-ghost { flex: 0 0 auto; }
    .flow { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .steps { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .cards .card:last-child { grid-column: 1 / -1; }
    .ready .btn-gold { width: auto; }
    .foot .wrap { grid-template-columns: auto 1fr auto; justify-items: start; text-align: left; }
    .foot .to-top { justify-self: end; }
}

/* ---------- Laptop ---------- */
@media (min-width: 960px) {
    .top nav { display: flex; }
    .top nav + .top-actions { margin-left: 8px; }
    .hero .wrap { grid-template-columns: minmax(0, 1.08fr) minmax(0, .92fr); gap: 56px; }
    .hero-side { position: relative; display: block; justify-self: center; width: 430px; height: 520px; }
    .phone { position: absolute; top: 0; left: 18px; width: 250px; padding: 9px; border-radius: 40px; background: linear-gradient(145deg, #1b2436, #070b14); box-shadow: 0 40px 80px rgba(0, 10, 30, .5), inset 0 0 0 1.5px rgba(255, 255, 255, .08); }
    .phone img { display: block; width: 100%; height: auto; border-radius: 31px; }
    .qr-card { position: absolute; right: 0; bottom: 8px; width: 214px; padding: 18px; border-radius: 22px; background: var(--white); color: var(--ink); text-align: center; box-shadow: 0 30px 60px rgba(0, 10, 30, .4); }
    .qr-box { display: grid; min-height: 156px; place-items: center; padding: 4px; }
    .qr-box img, .qr-box canvas { width: 156px !important; height: 156px !important; }
    .qr-card strong { display: block; margin-top: 10px; font-size: 14.5px; line-height: 1.3; }
    .qr-card span { display: block; margin-top: 2px; color: var(--muted); font-size: 12.5px; line-height: 1.45; }
    .flow { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .flow::before { content: ""; position: absolute; z-index: 0; top: 50px; left: 12%; right: 12%; border-top: 2px dashed #c7d6ee; }
    .flow li { z-index: 1; grid-template-columns: 1fr; gap: 12px; padding: 26px 24px; }
    .flow .ico { grid-row: auto; }
    .flow h3 { align-self: auto; margin-top: 8px; }
    .flow p { margin: 0; }
    .steps { gap: 20px; }
    .cards { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
    .cards .card:last-child { grid-column: auto; }
    .promises { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
    .promises li { grid-template-columns: 1fr; gap: 12px; }
    .promises .ico { grid-row: auto; }
    .promises h3 { align-self: auto; margin-top: 6px; }
    .faq-grid { grid-template-columns: minmax(0, .8fr) minmax(0, 1.2fr); gap: 56px; align-items: start; }
    .faq-grid .head { margin-bottom: 24px; }
    .ready { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
    .ready-qr { display: grid; justify-items: center; gap: 10px; padding: 18px; border-radius: 22px; background: var(--white); color: var(--ink); text-align: center; }
    .ready-qr .qr-box { min-height: 140px; }
    .ready-qr .qr-box img, .ready-qr .qr-box canvas { width: 140px !important; height: 140px !important; }
    .ready-qr span { color: var(--muted); font-size: 12.5px; }
}

/* A short laptop window: the opening screen still fits */
@media (min-width: 960px) and (max-height: 760px) {
    .hero-side { transform: scale(.86); transform-origin: center; }
    .hero h1 { font-size: clamp(38px, 5.2vw, 56px); }
}

/* Small phones */
@media (max-width: 380px) {
    .top .wrap { gap: 10px; }
    .brand { font-size: 15.5px; }
    .brand img { width: 36px; height: 36px; }
    .staff { padding: 0 12px; font-size: 12.5px; }
    .top.show-cta .staff { display: none; }
}
@media (max-width: 639px) {
    .top.show-cta .staff { display: none; }
}
</style>
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>

<header class="top" id="top">
    <div class="wrap">
        <a class="brand" href="./" aria-label="ISATU Visits, top of the page"><img src="<?= $asset ?>isatu-seal-192.png" alt="" width="40" height="40"><span>ISATU Visits</span></a>
        <nav aria-label="On this page">
            <a href="#how">How it works</a>
            <a href="#install">Install</a>
            <a href="#know">Good to know</a>
            <a href="#privacy">Privacy</a>
            <a href="#questions">Questions</a>
        </nav>
        <div class="top-actions">
<?php if ($release): ?>
            <a class="btn btn-gold btn-small top-cta" href="phone_tracker/download_app.php" download><?= $icon["download"] ?>Get the app</a>
<?php endif; ?>
            <a class="staff" href="phone_tracker/login.html">Staff sign in</a>
        </div>
    </div>
</header>

<section class="hero" aria-labelledby="heroTitle">
    <div class="hero-bg" aria-hidden="true"></div>
    <div class="wrap">
        <div>
            <p class="kicker">Iloilo Science and Technology University</p>
            <h1 id="heroTitle">Visiting ISATU? <span class="hl">Book it in the app.</span></h1>
            <p class="lead">Book your visit, show your pass at the gate, and find the office on the campus map.</p>
<?php if ($release): ?>
            <div class="hero-cta">
                <a class="btn btn-gold" id="heroDownload" href="phone_tracker/download_app.php" download><?= $icon["download"] ?>Download for Android</a>
                <a class="btn btn-ghost" href="#how">How it works</a>
            </div>
            <ul class="chips" aria-label="About the app">
                <li><?= $icon["check"] ?>Free</li>
                <li><?= $icon["check"] ?>Android 8 or newer</li>
                <li><?= $icon["check"] ?><?= $h($size) ?></li>
                <li><?= $icon["check"] ?>Version <?= $h($version) ?></li>
            </ul>
<?php if ($whatsNew !== ""): ?>
            <p class="news"><b>New</b><span><?= $h($whatsNew) ?></span></p>
<?php endif; ?>
<?php else: ?>
            <p class="soon"><b>The app will be here soon.</b> Until then, bring a valid ID: the guard at the gate registers your visit.</p>
            <div class="hero-cta">
                <a class="btn btn-ghost" href="#how">How a visit works</a>
            </div>
<?php endif; ?>
            <p class="no-android">iPhone, or no smartphone? <a href="#know">You can still visit</a>.</p>
        </div>
        <div class="hero-side" aria-hidden="true">
            <div class="phone"><img src="<?= $asset ?>get-app/app-home.png" alt="" width="250" height="556" loading="lazy" decoding="async"></div>
<?php if ($release): ?>
            <div class="qr-card"><div class="qr-box" data-qr="<?= $h($siteUrl) ?>"></div><strong>On a computer?</strong><span>Scan with your phone's camera to get the app there.</span></div>
<?php endif; ?>
        </div>
    </div>
    <a class="scroll-cue" href="#how"><span>See how it works</span><?= $icon["down"] ?></a>
    <div class="hero-edge" aria-hidden="true"></div>
</section>

<main id="main">
    <section class="band" id="how" aria-labelledby="howTitle">
        <div class="wrap">
            <div class="head is-center" data-reveal>
                <p class="eyebrow">How it works</p>
                <h2 id="howTitle">Your visit, in four steps</h2>
                <p>From booking at home to finding the office on campus.</p>
            </div>
            <ol class="flow">
                <li data-reveal>
                    <span class="ico"><?= $icon["calendar"] ?></span>
                    <h3>Book</h3>
                    <p>Choose the office and a time. Coming with family? Add each person's name.</p>
                </li>
                <li data-reveal>
                    <span class="ico"><?= $icon["qr"] ?></span>
                    <h3>Get your pass</h3>
                    <p>Your pass is a QR code in the app, ready to show at the gate.</p>
                </li>
                <li data-reveal>
                    <span class="ico"><?= $icon["id"] ?></span>
                    <h3>Check in at the gate</h3>
                    <p>The guard scans your pass and checks your valid ID.</p>
                </li>
                <li data-reveal>
                    <span class="ico"><?= $icon["map"] ?></span>
                    <h3>Find the office</h3>
                    <p>The campus map guides you there, with a blue line and voice directions.</p>
                </li>
            </ol>
        </div>
    </section>

    <section class="band is-wash" id="install" aria-labelledby="installTitle">
        <div class="wrap">
            <div class="head" data-reveal>
                <p class="eyebrow">Install</p>
                <h2 id="installTitle">Install it in 4 steps</h2>
                <p>Four short steps, on any Android phone with Android 8 or newer.</p>
            </div>
            <p class="install-note" data-reveal><?= $icon["shield"] ?><span>The app isn't on the Play Store yet, so your phone asks a few extra questions. That's normal: the file comes straight from ISATU's own visitor system, the same place as this page.</span></p>
            <ol class="steps">
                <li class="step" data-reveal>
                    <div class="top-line"><span class="n">1</span><h3>Download the app</h3></div>
                    <p>Tap <b>Download for Android</b>. If your browser warns about the file, tap <b>Download anyway</b>.</p>
                    <div class="mini" aria-hidden="true">
                        <div class="dlg"><strong>File might be harmful</strong><span>Do you want to download ISATU-Visits.apk anyway?</span>
                            <div class="acts"><span class="dim">Cancel</span><span class="hl">Download anyway</span></div></div>
                    </div>
                </li>
                <li class="step" data-reveal>
                    <div class="top-line"><span class="n">2</span><h3>Open the file</h3></div>
                    <p>Tap <b>Open</b> when it finishes, or find <b>ISATU-Visits.apk</b> in your Downloads.</p>
                    <div class="mini" aria-hidden="true">
                        <div class="row"><span class="app"><img src="<?= $asset ?>isatu-seal-192.png" alt="" width="32" height="32" loading="lazy"><span><strong>ISATU-Visits.apk</strong><small>Download complete</small></span></span><span class="hl">Open</span></div>
                    </div>
                </li>
                <li class="step" data-reveal>
                    <div class="top-line"><span class="n">3</span><h3>Allow the install</h3></div>
                    <p>Your phone asks before installing an app from outside the Play Store. Tap <b>Settings</b>, turn on <b>Allow from this source</b>, then go back.</p>
                    <div class="mini" aria-hidden="true">
                        <div class="row"><span><strong>Allow from this source</strong><small>Chrome</small></span><span class="toggle"></span></div>
                    </div>
                </li>
                <li class="step" data-reveal>
                    <div class="top-line"><span class="n">4</span><h3>Install, then sign up</h3></div>
                    <p>Tap <b>Install</b>. If Google Play Protect asks, tap <b>More details</b>, then <b>Install anyway</b>. Open ISATU Visits and create your account with your email.</p>
                    <div class="mini" aria-hidden="true">
                        <div class="dlg"><span class="app"><img src="<?= $asset ?>isatu-seal-192.png" alt="" width="32" height="32" loading="lazy"><strong>ISATU Visits</strong></span><span style="margin-top:8px">Do you want to install this app?</span>
                            <div class="acts"><span class="dim">Cancel</span><span class="hl">Install</span></div></div>
                    </div>
                </li>
            </ol>
<?php if ($release): ?>
            <div class="install-more" data-reveal>
                <a class="btn btn-gold" href="phone_tracker/download_app.php" download><?= $icon["download"] ?>Download for Android</a>
                <p>Free · <?= $h($size) ?> · version <?= $h($version) ?></p>
            </div>
<?php endif; ?>
        </div>
    </section>

    <section class="band" id="know" aria-labelledby="knowTitle">
        <div class="wrap">
            <div class="head is-center" data-reveal>
                <p class="eyebrow">Before you come</p>
                <h2 id="knowTitle">Good to know</h2>
                <p>Everyone can visit, with the app or without it.</p>
            </div>
            <div class="cards">
                <article class="card" data-reveal>
                    <span class="ico is-gold"><?= $icon["phone"] ?></span>
                    <h3>iPhone, or no smartphone?</h3>
                    <p>You can still visit. Bring a valid ID to the guard at the gate. Security registers you there, and your location isn't tracked.</p>
                </article>
                <article class="card" data-reveal>
                    <span class="ico"><?= $icon["people"] ?></span>
                    <h3>Coming with family or a group?</h3>
                    <p>Only one of you needs the app. When you book, add each person's name. Adults with you show a valid ID at the gate too.</p>
                </article>
                <article class="card" data-reveal>
                    <span class="ico is-green"><?= $icon["id"] ?></span>
                    <h3>At the gate</h3>
                    <p>Show your pass and a valid ID. The guard checks that the name on it matches yours.</p>
                </article>
            </div>
        </div>
    </section>

    <section class="band is-navy" id="privacy" aria-labelledby="privacyTitle">
        <div class="wrap">
            <div class="head" data-reveal>
                <p class="eyebrow">Your privacy</p>
                <h2 id="privacyTitle">Your location, only during your visit</h2>
                <p>The app helps you find your way and keeps the campus safe. It doesn't follow you home.</p>
            </div>
            <ul class="promises">
                <li data-reveal>
                    <span class="ico"><?= $icon["pin"] ?></span>
                    <h3>Only while you're on campus</h3>
                    <p>Your location is shared from when the guard checks you in until your visit ends.</p>
                </li>
                <li data-reveal>
                    <span class="ico"><?= $icon["hand"] ?></span>
                    <h3>You can stop at any time</h3>
                    <p>Stop sharing your location in the app whenever you want. Your visit still goes on.</p>
                </li>
                <li data-reveal>
                    <span class="ico"><?= $icon["clock"] ?></span>
                    <h3>Kept for a year, then deleted</h3>
                    <p>Visit records are kept for one year, then deleted for good.</p>
                </li>
            </ul>
            <p class="fine" data-reveal>You'll read the full Terms and Privacy Notice in the app before you sign up.</p>
        </div>
    </section>

    <section class="band is-wash" id="questions" aria-labelledby="questionsTitle">
        <div class="wrap faq-grid">
            <div data-reveal>
                <div class="head">
                    <p class="eyebrow">Questions</p>
                    <h2 id="questionsTitle">Common questions</h2>
                    <p>Quick answers before you download.</p>
                </div>
                <div class="ask">
                    <strong>Still not sure?</strong>
                    <p>Ask the guard at the gate. They can register your visit even without the app.</p>
                </div>
            </div>
            <div class="faq" data-reveal>
                <details>
                    <summary>Do I need the app to visit?</summary>
                    <p>No. Without it, bring a valid ID and the guard registers you at the gate. With the app your pass is ready before you arrive, and the campus map guides you to the office.</p>
                </details>
                <details>
                    <summary>Why does my phone warn me about the file?</summary>
                    <p>Android asks about every app that doesn't come from the Play Store. This file comes straight from ISATU's own visitor system, the same place as this page.</p>
                </details>
                <details>
                    <summary>Which phones can use it?</summary>
                    <p>Android phones with Android 8 or newer. On an iPhone, or without a smartphone, bring a valid ID and register at the gate.</p>
                </details>
                <details>
                    <summary>Is the app free?</summary>
                    <p>Yes. There's nothing to pay.</p>
                </details>
                <details>
                    <summary>How do I update the app?</summary>
                    <p>When a new version is ready, the app tells you on its Home screen. Download it again from this page and install it over the old one. Your account and visits stay.</p>
                </details>
            </div>
        </div>
    </section>

    <section class="band" id="ready" aria-labelledby="readyTitle">
        <div class="wrap">
            <div class="ready" data-reveal>
                <div>
                    <h2 id="readyTitle">Ready for your visit?</h2>
<?php if ($release): ?>
                    <p>Get the app, book your visit, and come with your pass and a valid ID.</p>
                    <a class="btn btn-gold" href="phone_tracker/download_app.php" download><?= $icon["download"] ?>Download for Android</a>
                    <p class="meta">Free · Android 8 or newer · <?= $h($size) ?></p>
<?php else: ?>
                    <p>The app will be here soon. Until then, bring a valid ID: the guard at the gate registers your visit.</p>
<?php endif; ?>
                </div>
<?php if ($release): ?>
                <div class="ready-qr" aria-hidden="true"><div class="qr-box" data-qr="<?= $h($siteUrl) ?>"></div><span>Scan to get it on your phone</span></div>
<?php endif; ?>
            </div>
        </div>
    </section>
</main>

<footer class="foot">
    <div class="wrap">
        <a class="brand" href="./"><img src="<?= $asset ?>isatu-seal-192.png" alt="" width="40" height="40" loading="lazy"><span>ISATU Visits</span></a>
        <div>
            <p class="uni">Iloilo Science and Technology University</p>
            <p><span class="since">Since 1905</span> · © <?= $h($year) ?></p>
        </div>
        <a class="to-top" href="#top"><?= $icon["up"] ?>Back to top</a>
    </div>
</footer>

<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
<script>
(function () {
    "use strict";
    var root = document.documentElement;
    root.classList.remove("no-js");
    root.classList.add("js");

    // The top bar: see-through over the opening screen, solid once the page moves.
    var bar = document.getElementById("top");
    function paintBar() {
        bar.classList.toggle("is-solid", window.scrollY > 12);
    }
    paintBar();
    window.addEventListener("scroll", paintBar, { passive: true });

    var watch = "IntersectionObserver" in window;

    // "Get the app" joins the top bar once the opening screen's button is out of sight.
    var heroDownload = document.getElementById("heroDownload");
    if (heroDownload && watch) {
        new IntersectionObserver(function (entries) {
            bar.classList.toggle("show-cta", !entries[0].isIntersecting);
        }, { rootMargin: "-60px 0px 0px 0px" }).observe(heroDownload);
    }

    // The top bar's links light up for the section on screen.
    var links = Array.prototype.slice.call(document.querySelectorAll(".top nav a"));
    if (links.length && watch) {
        var byId = {};
        links.forEach(function (link) { byId[link.getAttribute("href").slice(1)] = link; });
        var spy = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting && byId[entry.target.id]) {
                    links.forEach(function (link) { link.classList.toggle("is-here", link === byId[entry.target.id]); });
                }
            });
        }, { rootMargin: "-45% 0px -50% 0px" });
        Object.keys(byId).forEach(function (id) {
            var section = document.getElementById(id);
            if (section) spy.observe(section);
        });
    }

    // Sections come into view gently; everything shows at once without the observer.
    var reveal = Array.prototype.slice.call(document.querySelectorAll("[data-reveal]"));
    if (watch) {
        var seen = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add("is-in");
                    seen.unobserve(entry.target);
                }
            });
        }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
        reveal.forEach(function (item) { seen.observe(item); });
    } else {
        reveal.forEach(function (item) { item.classList.add("is-in"); });
    }

    // On a computer: QR codes that open this page on the visitor's phone. Without the library
    // (offline), the boxes stay empty and the words beside them still say what to do.
    if (window.QRCode && window.matchMedia("(min-width: 960px)").matches) {
        Array.prototype.forEach.call(document.querySelectorAll("[data-qr]"), function (box) {
            new window.QRCode(box, { text: box.getAttribute("data-qr") || location.href, width: 300, height: 300, colorDark: "#0b1730", colorLight: "#ffffff", correctLevel: window.QRCode.CorrectLevel.M });
        });
    }
})();
</script>
</body>
</html>
