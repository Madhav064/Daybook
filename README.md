# Daybook

**A calm, offline-first calendar for your laptop and your phone — that Claude can fill in for you.**

Daybook keeps your whole calendar on your own devices, so it opens instantly and works without internet. When you're online, your laptop and phone quietly sync. It lives on your desktop wallpaper and your phone's home screen as a widget, reminds you two minutes before things start, and you can just *tell* Claude: "add dentist on Friday at 4".

https://github.com/user-attachments/assets/9f6a136e-c046-49ab-9923-c92817073f79

---

## Download

Get the latest version from the **[Releases page](https://github.com/Madhav064/Daybook/releases/latest)**:

- 🖥️ **Windows 10/11:** [`Daybook-…-windows-x64-setup.exe`](https://github.com/Madhav064/Daybook/releases/latest). Run it. If Windows says "Windows protected your PC", click **More info → Run anyway**.
- 📱 **Android:** [`Daybook-…-android.apk`](https://github.com/Madhav064/Daybook/releases/latest). Open it on your phone and allow installing from your browser or Files app.

Both apps share one version number, and each release has both files. Coming from Android 0.1.x? Uninstall the old app once before installing 0.2.0 or later (it was signed with a different key), then pair it with your laptop again; your events come back from your sync server.

Both work on their own straight away. Sync and the Claude connector are optional and need your own small server (see [Run it yourself](#run-it-yourself)).

---

## Why I built it

Google Calendar kept showing sync errors and didn't work well offline. I wanted something that:

- **Always works**, even with no internet
- **Syncs by itself** between laptop and phone — never a "sync error"
- **Looks good** — quiet, minimal, no clutter
- **Sits on my desktop and home screen** as a widget
- **Talks to Claude**, so I can add things by voice

---

## Features

| | |
|---|---|
| 🗓️ **Day, week and month views** | Clean, colour-coded calendars (Personal, Work, Health, Study) |
| ✅ **Tasks** | To-dos with due dates; tick them off anywhere, overdue ones stand out |
| 🔁 **Repeating events** | Daily, weekdays, weekly on chosen days, monthly, yearly |
| ⏰ **On-time reminders** | Two minutes before by default; ring even with no internet |
| 📴 **Works offline** | Everything is stored on the device; changes sync later |
| 🔄 **Automatic sync** | Laptop ↔ phone through your own small server; newest edit wins |
| 🖥️ **Desktop widget** | Lives on the wallpaper, stays behind your windows, survives "Show desktop" |
| 📱 **Home-screen widget** | Today and what's next on your Android home screen |
| 🤖 **Claude connector** | Ask Claude (even by voice) to add, move, find or delete things |
| 🌗 **Light & dark mode** | Follows your system, or pick one |

---

## Screenshots

### Laptop (Windows)

| Week view | Dark mode |
|---|---|
| ![Week view](docs/screenshots/desktop-week-light.png) | ![Dark mode](docs/screenshots/desktop-week-dark.png) |

| Month view | Adding an event |
|---|---|
| ![Month view](docs/screenshots/desktop-month-light.png) | ![Editor](docs/screenshots/desktop-editor.png) |

**Desktop widget** — sits on your wallpaper; resize it and it adapts:

| Agenda | Wide (month + agenda), dark |
|---|---|
| <img src="docs/screenshots/widget-light.png" width="260" alt="Desktop widget"> | <img src="docs/screenshots/widget-wide-dark.png" width="480" alt="Wide desktop widget in dark mode"> |

### Phone (Android)

| Day | Month | Tasks | Editor | Dark |
|---|---|---|---|---|
| <img src="docs/screenshots/phone-day-light.png" width="170" alt="Day view"> | <img src="docs/screenshots/phone-month-light.png" width="170" alt="Month view"> | <img src="docs/screenshots/phone-tasks-light.png" width="170" alt="Tasks"> | <img src="docs/screenshots/phone-editor-light.png" width="170" alt="Editor"> | <img src="docs/screenshots/phone-day-dark.png" width="170" alt="Dark mode"> |

---

## How it works (in plain words)

```
   Laptop app  ─┐                         ┌─  Phone app
  (works offline)│   ←  sync when online → │ (works offline)
                 └──►  Your sync server  ◄─┘
                        (Cloudflare, free)
                              ▲
                              │  "add dentist Friday 4pm"
                            Claude
```

1. **Each device keeps the full calendar** in a small local database. Nothing waits on the network.
2. **When there's internet**, each device sends its changes to your own tiny server and picks up changes from the others.
3. **If two devices change the same thing offline**, the most recent change wins — no conflicts to resolve.
4. **Claude talks to the same server**, so anything you ask Claude to add shows up on your laptop and phone.

Your data stays yours: the server is a private one you deploy to your own free Cloudflare account, protected by a secret key.

---

## Using it

- **Add something:** press **N** (laptop) or the **+** button (phone).
- **Move around:** **←/→** to change week, **T** for today, **D / W / M** for day/week/month.
- **Pair your phone:** on the laptop click the sync status (bottom-left) → scan the QR code from the phone's *Settings → Scan code from laptop*.
- **Ask Claude:** add the Daybook connector in Claude's *Settings → Connectors*, then say things like:
  - "What's on my calendar this week?"
  - "Add gym every Monday, Wednesday and Friday at 7am"
  - "Move my dentist appointment to 5pm"
  - "When am I free on Thursday afternoon?"

---

## Built with

- **React + TypeScript** for the laptop app, wrapped as a native Windows app with **Tauri (Rust)**
- **React Native (Expo)** for the Android app and its home-screen widget
- **SQLite** on every device for offline storage
- **Cloudflare Workers + Durable Objects** for the sync server and the Claude connector (**Model Context Protocol**)
- One shared TypeScript package for the calendar logic (repeats, reminders, sync), with tests

```
packages/core   shared calendar logic (events, repeats, reminders, sync) + tests
apps/desktop    Windows app (React + Tauri) and the desktop widget
apps/mobile     Android app (React Native / Expo) and the home-screen widget
server          sync server + Claude connector (Cloudflare Worker)
```

---

## Run it yourself

You'll need **Node.js 22+**, **Rust** (for the Windows app) and **Android Studio** (for the phone app).

```bash
npm install
npm test               # run the tests
npm run dev            # open the laptop app in a browser (http://localhost:1420)
npm run tauri build    # build the Windows installer
```

**Phone app** (from `apps/mobile`):

```bash
npm install
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
```

Without a signing key of your own the APK is signed with the standard debug key, which is fine for your own phone. To sign with a real key, put `DAYBOOK_UPLOAD_STORE_FILE`, `DAYBOOK_UPLOAD_KEY_ALIAS`, `DAYBOOK_UPLOAD_STORE_PASSWORD` and `DAYBOOK_UPLOAD_KEY_PASSWORD` in `~/.gradle/gradle.properties` (see `apps/mobile/plugins/withReleaseSigning.js`).

**Making a release:** set the new version in both apps (and raise `expo.android.versionCode` in `apps/mobile/app.json`), write the notes in `docs/releases/v<version>.md`, commit, then run `scripts/release.ps1`. It builds the installer and the APK from that commit and puts them in a draft GitHub release.

**Sync server** (from `server`, needs a free Cloudflare account):

```bash
npx wrangler login
npx wrangler secret put SIGNUP_KEY      # optional: makes the server private to you
npm run deploy
```

Each account gets its own small database (a Durable Object), so one server can hold many people's calendars, or just yours. Create your account and a Claude connector link:

```bash
curl -X POST https://<your-worker>.workers.dev/v1/accounts \
  -d '{"deviceName":"Laptop","timezone":"Asia/Kolkata","signupKey":"<SIGNUP_KEY>"}'
# → {"token":"…"}: paste the server address and this token into Daybook → Sync

curl -X POST https://<your-worker>.workers.dev/v1/claude -H "Authorization: Bearer <token>"
# → {"url":"…/mcp/…"}: add it in Claude under Settings → Connectors → Add custom connector
```

Run `npm run dev` for a local server, then `SYNC_URL=http://localhost:8787 npm test` to run the end-to-end tests against it. The full API is described at the top of [server/src/index.ts](server/src/index.ts).

---

## Roadmap

- [x] Video demo
- [x] Edit a single occurrence of a repeating event
- [ ] Import from Google Calendar

---

Made by **Madhav Raj**.

Released under the [MIT License](LICENSE).
