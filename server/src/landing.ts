/**
 * The front page of the public service (https://daybook.madhav70.live):
 * what Daybook is and where to get it. Self-hosted servers show it too.
 * Images load from the GitHub repo, so this file stays small.
 */
const REPO = 'https://github.com/Madhav064/Daybook';
const RAW = 'https://raw.githubusercontent.com/Madhav064/Daybook/main/docs';
const RELEASES = `${REPO}/releases/latest`;

export function landingPage(): Response {
  return new Response(HTML, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
      'Content-Security-Policy':
        "default-src 'none'; img-src https://raw.githubusercontent.com; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const HTML = /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Daybook: a calm calendar for your laptop and phone</title>
<meta name="description" content="An offline-first calendar for Windows and Android that syncs in a second, lives on your desktop and home screen, and that Claude can fill in for you. Free and open source.">
<meta property="og:title" content="Daybook: a calm calendar for your laptop and phone">
<meta property="og:description" content="Offline-first, syncs in a second, and Claude can fill it in for you. Free and open source.">
<meta property="og:image" content="${RAW}/social-preview.png">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<meta name="color-scheme" content="light dark">
<style>
  :root {
    --bg: #f8f7f4; --surface: #fdfcfa; --sunken: #f1efea;
    --ink: #1b1a17; --ink-2: #5d5a53; --ink-3: #9a968d;
    --line: #e9e6df; --accent: #c2410c; --accent-ink: #fff;
    --shadow: 0 1px 2px rgba(27,26,23,.04), 0 8px 24px rgba(27,26,23,.08), 0 24px 64px rgba(27,26,23,.1);
    --serif: 'Instrument Serif', 'Iowan Old Style', 'Palatino Linotype', Georgia, serif;
    --sans: 'Inter Variable', Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #131312; --surface: #191917; --sunken: #1f1f1d;
      --ink: #ecebe6; --ink-2: #a8a59d; --ink-3: #6f6c66;
      --line: #262624; --accent: #ea6a35; --accent-ink: #160c06;
      --shadow: 0 1px 2px rgba(0,0,0,.3), 0 12px 40px rgba(0,0,0,.45);
    }
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.6 var(--sans); }
  a { color: inherit; }
  img { display: block; max-width: 100%; height: auto; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 0 24px; }

  header { display: flex; align-items: center; justify-content: space-between; padding: 22px 0; }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 600; text-decoration: none; }
  .mark { width: 14px; height: 14px; border-radius: 4px; background: var(--accent); }
  nav a { margin-left: 22px; color: var(--ink-2); text-decoration: none; font-size: 15px; }
  nav a:hover { color: var(--ink); }

  .hero { text-align: center; padding: 56px 0 40px; }
  h1 { font: 400 clamp(40px, 7vw, 68px)/1.05 var(--serif); letter-spacing: -0.01em; margin: 0 auto 20px; max-width: 14em; }
  h1 em { color: var(--accent); }
  .lede { color: var(--ink-2); font-size: 18px; max-width: 36em; margin: 0 auto 32px; }
  .buttons { display: flex; flex-wrap: wrap; gap: 12px; justify-content: center; }
  .btn { display: inline-flex; align-items: center; gap: 8px; padding: 12px 20px; border-radius: 10px; font-weight: 600; text-decoration: none; border: 1px solid var(--line); background: var(--surface); }
  .btn.primary { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
  .btn:hover { filter: brightness(1.05); }
  .fine { color: var(--ink-3); font-size: 14px; margin-top: 16px; }

  .shot { margin: 32px auto 0; border-radius: 12px; overflow: hidden; box-shadow: var(--shadow); border: 1px solid var(--line); }

  section { padding: 72px 0 0; }
  h2 { font: 400 clamp(30px, 4.5vw, 42px)/1.1 var(--serif); margin: 0 0 28px; text-align: center; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; }
  .card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 20px 22px; }
  .card h3 { margin: 0 0 6px; font-size: 16px; }
  .card p { margin: 0; color: var(--ink-2); font-size: 15px; }

  .steps { counter-reset: s; display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; list-style: none; padding: 0; margin: 0; }
  .steps li { counter-increment: s; background: var(--sunken); border-radius: 12px; padding: 20px 22px; color: var(--ink-2); font-size: 15px; }
  .steps li::before { content: counter(s); display: block; font: 400 34px/1 var(--serif); color: var(--accent); margin-bottom: 8px; }
  .steps strong { color: var(--ink); }

  .phones { display: flex; gap: 20px; justify-content: center; align-items: flex-start; flex-wrap: wrap; }
  @media (prefers-color-scheme: dark) { .light-only { display: none; } }
  .phones img { width: 240px; border-radius: 16px; box-shadow: var(--shadow); border: 1px solid var(--line); }

  .claude { text-align: center; max-width: 40em; margin: 0 auto; color: var(--ink-2); }
  .quote { font: 400 clamp(24px, 3.4vw, 32px)/1.25 var(--serif); color: var(--ink); margin: 0 0 12px; }

  footer { margin-top: 88px; padding: 28px 0 40px; border-top: 1px solid var(--line); color: var(--ink-3); font-size: 14px; display: flex; flex-wrap: wrap; gap: 8px 24px; justify-content: space-between; }
  footer a { color: var(--ink-2); }
  @media (max-width: 560px) { nav a:first-child { display: none; } .hero { padding-top: 32px; } }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <a class="brand" href="/"><span class="mark"></span>Daybook</a>
    <nav><a href="#features">Features</a><a href="/privacy">Privacy</a><a href="${REPO}">GitHub</a></nav>
  </header>

  <main>
    <div class="hero">
      <h1>A calm calendar for your laptop and <em>your phone</em></h1>
      <p class="lede">Daybook works offline, syncs between your devices in about a second, lives on your desktop and home screen, and you can just tell Claude to add things. Free and open source.</p>
      <div class="buttons">
        <a class="btn primary" href="${RELEASES}">Download for Windows</a>
        <a class="btn" href="${RELEASES}">Download for Android</a>
      </div>
      <p class="fine">Windows 10/11 and 64-bit Android phones. No account, no password.<br>Windows may say "Windows protected your PC": click <strong>More info</strong>, then <strong>Run anyway</strong>.</p>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="${RAW}/screenshots/desktop-week-dark.png">
        <img class="shot" src="${RAW}/screenshots/desktop-week-light.png" width="2880" height="1800" alt="Daybook on Windows, showing a week of events and tasks">
      </picture>
    </div>

    <section id="features">
      <h2>Everything a calendar needs, nothing more</h2>
      <div class="grid">
        <div class="card"><h3>Works offline</h3><p>Your calendar is stored on each device, so it opens instantly and works with no internet. Changes sync later.</p></div>
        <div class="card"><h3>Syncs in a second</h3><p>A change on your laptop shows up on your phone almost at once, and the other way round.</p></div>
        <div class="card"><h3>Ask Claude</h3><p>Connect Claude once, then add, move, find or delete things by asking, even by voice.</p></div>
        <div class="card"><h3>On your desktop and home screen</h3><p>A widget on the Windows wallpaper and on your Android home screen shows today and what's next.</p></div>
        <div class="card"><h3>Reminders on time</h3><p>Two minutes before by default, and they ring even when you're offline.</p></div>
        <div class="card"><h3>Events and tasks</h3><p>Day, week and month views, repeating events, and to-dos with due dates.</p></div>
      </div>
    </section>

    <section>
      <h2>Set up sync in one scan</h2>
      <ol class="steps">
        <li><strong>Install both apps.</strong> Each works on its own straight away.</li>
        <li><strong>On the laptop</strong>, open Sync and press Set up sync. A code appears.</li>
        <li><strong>On the phone</strong>, open Settings and scan the code. That's it.</li>
      </ol>
    </section>

    <section>
      <div class="phones">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="${RAW}/screenshots/phone-day-dark.png">
          <img src="${RAW}/screenshots/phone-day-light.png" width="1080" height="2230" alt="Daybook on Android, showing today's events" loading="lazy">
        </picture>
        <img class="light-only" src="${RAW}/screenshots/phone-tasks-light.png" width="1080" height="2230" alt="Tasks on Android" loading="lazy">
      </div>
    </section>

    <section class="claude">
      <p class="quote">"Add the dentist on Friday at 4."</p>
      <p>Daybook comes with a Claude connector. In the laptop app open Sync, press Connect Claude, and paste the private link into Claude's settings. You can turn it off again at any time.</p>
    </section>
  </main>

  <footer>
    <span>Daybook is free and open source (MIT).</span>
    <span><a href="/privacy">Privacy</a> · <a href="${REPO}">Source on GitHub</a> · <a href="${REPO}/issues">Report a problem</a></span>
  </footer>
</div>
</body>
</html>
`;
