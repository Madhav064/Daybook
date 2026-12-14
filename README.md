# Daybook

**A calm, offline-first calendar for your laptop and your phone — that Claude can fill in for you.**

Daybook keeps your whole calendar on your own devices, so it opens instantly and works without internet. When you're online, your laptop and phone quietly sync. It lives on your desktop wallpaper and your phone's home screen as a widget, reminds you two minutes before things start, and you can just *tell* Claude: "add dentist on Friday at 4".

https://github.com/user-attachments/assets/9f6a136e-c046-49ab-9923-c92817073f79

▶️ **[Watch the demo on YouTube](https://youtu.be/BZPmlYLTYJU)**

---

## Download

- 🖥️ **Windows 10/11:** **[Get it from the Microsoft Store](https://apps.microsoft.com/detail/9NV2RZ31BTSV)**. It installs in one click and keeps itself up to date.
  Prefer an installer? [`Daybook-…-windows-x64-setup.exe`](https://github.com/Madhav064/Daybook/releases/latest) is on the Releases page. If Windows says "Windows protected your PC", click **More info → Run anyway**.
  Switching from the installer to the Store? Uninstall the old one in *Settings → Apps* first. Your calendar stays on your PC and the Store version picks it up.
- 📱 **Android:** [`Daybook-…-android.apk`](https://github.com/Madhav064/Daybook/releases/latest) from the **[Releases page](https://github.com/Madhav064/Daybook/releases/latest)**. Open it on your phone and allow installing from your browser or Files app.

Both apps share one version number, and each release has both files. Coming from Android 0.1.x? Uninstall the old app once first (it was signed with a different key).

Both work on their own straight away. To sync them, open **Sync** on the laptop, press **Set up sync** and scan the code with your phone. That's it: no account, no password, and it's free.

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
| 🔄 **One-scan sync** | Set up on the laptop, scan a QR code with the phone; changes show up on the other device within a second |
| 🖥️ **Desktop widget** | Lives on the wallpaper, stays behind your windows, survives "Show desktop" |
| 📱 **Home-screen widget** | Today and what's next on your Android home screen |
| 🤖 **Claude connector** | Ask Claude (even by voice) to add, move, find or delete things |
| 🌗 **Light & dark mode** | Light by default; switch to dark or follow your system |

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
                 └──►  Daybook Cloud  ◄────┘
                    (or your own server)
                              ▲
                              │  "add dentist Friday 4pm"
                            Claude
```

1. **Each device keeps the full calendar** in a small local database. Nothing waits on the network.
2. **When there's internet**, each device sends its changes to the sync server, which tells your other devices straight away so they pick them up.
3. **If two devices change the same thing offline**, the most recent change wins — no conflicts to resolve.
4. **Claude talks to the same server**, so anything you ask Claude to add shows up on your laptop and phone.

**Privacy:** each device has its own secret key, there are no ads or analytics, and **Delete account** erases everything from the server at once. Daybook Cloud is **not end-to-end encrypted** (the Claude connector needs to read your calendar), so if you'd rather nobody else could, [run your own server](#your-own-sync-server). Details in the [privacy policy](PRIVACY.md).

---

## Using it

- **Add something:** press **N** (laptop) or the **+** button (phone).
- **Move around:** **←/→** to change week, **T** for today, **D / W / M** for day/week/month.
- **Sync your phone:** on the laptop click **Sync is off** (bottom-left) → **Set up sync**, then on the phone open *Settings → Scan code from laptop*. Add more devices later with **+ Add a phone**.
- **Ask Claude:** on the laptop open Sync → **Connect Claude**, then paste the link in Claude under *Settings → Connectors → Add custom connector*. Now say things like:
  - "What's on my calendar this week?"
  - "Add gym every Monday, Wednesday and Friday at 7am"
  - "Move my dentist appointment to 5pm"
  - "When am I free on Thursday afternoon?"

---

## Built with

- **React + TypeScript** for the laptop app, wrapped as a native Windows app with **Tauri (Rust)**
- **React Native (Expo)** for the Android app and its home-screen widget
- **SQLite** on every device for offline storage
- **Cloudflare Workers + Durable Objects** for the sync service (one small database per account, live updates over WebSockets) and the Claude connector (**Model Context Protocol**)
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

**Microsoft Store package (MSIX):** `scripts/msix.ps1` builds the package to upload to Partner Center (unsigned; the Store signs it). `scripts/msix.ps1 -DevCert` builds a test version under a separate name that you can install on your own PC.

**Phone app** (from `apps/mobile`):

```bash
npm install
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
```

Without a signing key of your own the APK is signed with the standard debug key, which is fine for your own phone. To sign with a real key, put `DAYBOOK_UPLOAD_STORE_FILE`, `DAYBOOK_UPLOAD_KEY_ALIAS`, `DAYBOOK_UPLOAD_STORE_PASSWORD` and `DAYBOOK_UPLOAD_KEY_PASSWORD` in `~/.gradle/gradle.properties` (see `apps/mobile/plugins/withReleaseSigning.js`).

**Making a release:** set the new version in both apps (and raise `expo.android.versionCode` in `apps/mobile/app.json`), write the notes in `docs/releases/v<version>.md`, commit, then run `scripts/release.ps1`. It builds the installer and the APK from that commit and puts them in a draft GitHub release.

### Your own sync server

Daybook Cloud runs the same code as the `server` folder. To keep your calendar on a server only you control (needs a free Cloudflare account), from `server`:

```bash
npx wrangler login
npx wrangler secret put SIGNUP_KEY      # optional: only people with this key can create accounts
npm run deploy                          # prints your server's address
```

Then in the laptop app open **Sync → Other options → Own server**, paste the address (and the signup key, if you set one) and press **Create an account there**. Pairing your phone and connecting Claude work the same as on Daybook Cloud. Each account gets its own small database (a Durable Object), so one server can hold just your calendar or your whole family's.

Run `npm run dev` for a local server, then `SYNC_URL=http://localhost:8787 npm test` to run the end-to-end tests against it. The full API is described at the top of [server/src/index.ts](server/src/index.ts).

---

## Roadmap

- [x] Video demo
- [x] Edit a single occurrence of a repeating event
- [x] One-scan sync with live updates (Daybook Cloud)
- [x] Microsoft Store listing
- [ ] Import from Google Calendar

---

Made by **Madhav Raj**.

Released under the [MIT License](LICENSE).
