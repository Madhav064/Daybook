# Microsoft Store listing: Daybook Calendar

Text and answers for Partner Center, ready to paste. Store ID `9NV2RZ31BTSV`,
https://apps.microsoft.com/detail/9NV2RZ31BTSV (works once the app is published).

Images (not in git; `dist/store-listing/`): four 2880×1800 screenshots, a
1080×1080 box art and a 300×300 app tile icon.

---

## Pricing and availability

- **Markets:** all markets
- **Visibility:** Public audience, discoverable in the Store
- **Pricing:** Free
- **Release:** as soon as it passes certification

## Properties

- **Category:** Productivity (no subcategory)
- **Privacy policy URL:** https://daybook.madhav70.live/privacy
- **Website:** https://daybook.madhav70.live
- **Support contact info:** https://github.com/Madhav064/Daybook/issues
- **Product declarations:** leave all unticked. Daybook doesn't depend on
  non-Microsoft drivers or services, and it doesn't need a game controller,
  pen, touch or a camera.
- **System requirements:** Minimum: 4 GB memory. Leave the rest at the defaults.

## Age ratings (IARC questionnaire)

These are answers to *your* questionnaire, so read each question yourself. For
Daybook as it is:

- Category: **Productivity / utility** ("All other app types" if that's offered)
- Violence, fear, sexuality, gambling, drugs, crude humour, bad language: **No**
- Lets users interact or exchange content with other users: **No** (sync is
  only between your own devices)
- Shares the user's current physical location with other users: **No**
- Lets users buy digital goods: **No**
- Unrestricted internet access (a web browser or search): **No**

Expected rating: 3+ / Everyone.

## Store listing (English)

**Product name:** Daybook Calendar

**Description:**

```
Daybook is a calm, offline-first calendar for your laptop and your phone that you can fill in just by asking Claude.

Your calendar lives on your own devices, so it opens instantly and keeps working with no internet. When you're online, your laptop and phone quietly sync, and a change on one shows up on the other in about a second.

EVERYTHING A CALENDAR NEEDS
• Day, week and month views with colour-coded calendars: Personal, Work, Health and Study
• Tasks with due dates; overdue ones stand out
• Repeating events: daily, weekdays, weekly on chosen days, monthly or yearly
• Reminders two minutes before by default, even when you're offline
• Light and dark mode

ON YOUR DESKTOP
A small widget sits on your wallpaper and shows today and what's next. It stays behind your windows and is still there after "Show desktop". Daybook starts with Windows and keeps running in the tray, so reminders always arrive.

SYNC IN ONE SCAN
Open Sync, press Set up sync, and scan the code with the Daybook Android app. There's no account to create and no password, and it's free. The Android app is available from github.com/Madhav064/Daybook.

ASK CLAUDE
Connect Claude once from the Sync screen, then just say "add the dentist on Friday at 4", "move my gym session to 7am" or "when am I free on Thursday afternoon?".

PRIVATE AND OPEN SOURCE
No ads, no analytics and no tracking. Sync is optional, and you can delete everything from Daybook Cloud at any time. Daybook is free and open source under the MIT license.
```

**What's new in this version:**

```
Daybook 1.0 is now in the Microsoft Store: one-scan sync with your phone, live updates in about a second, a Claude connector, and a widget on your desktop.
```

**Product features** (one per line in Partner Center):

```
Works offline: everything is stored on your PC
Syncs with the Android app in about a second
Set up sync by scanning one QR code, no account or password
Ask Claude to add, move or find events
Desktop widget that sits on your wallpaper
Reminders that arrive even when you're offline
Day, week and month views with colour-coded calendars
Tasks with due dates and repeating events
Light and dark mode
Free and open source, no ads or tracking
```

**Screenshots** (Desktop), in this order, with captions:

1. `1-week-view.png`: Your week at a glance
2. `2-month-view.png`: Month view with colour-coded calendars
3. `3-add-event.png`: Add events and tasks in seconds
4. `4-dark-mode.png`: Light or dark, your choice

**Store logos:** `box-art-1080x1080.png` as 1:1 box art and
`app-tile-icon-300x300.png` as the 1:1 app tile icon.

**Short description:**

```
A calm, offline-first calendar that syncs with your phone in a second and that Claude can fill in for you.
```

**Search terms** (up to 7):

```
calendar
planner
reminders
to-do
schedule
widget
Claude
```

**Copyright and trademark info:** `© 2026 Madhav Raj`

**Additional license terms:** `Free and open source under the MIT License: https://github.com/Madhav064/Daybook/blob/main/LICENSE`

**Developed by:** `Madhav Raj`

## Submission options

**Restricted capability (runFullTrust), "Why do you need it?":**

```
Daybook is a Win32 desktop app (built with Tauri and WebView2) packaged as MSIX. It needs runFullTrust to run as a full-trust desktop app: it shows a tray icon, keeps a desktop widget on the wallpaper, starts with Windows through the declared startup task, and stores its calendar in a local SQLite database.
```

**Notes for certification:**

```
Daybook works straight away with no sign-in: add events with the "+ New" button or the N key. Sync is optional (Sync, bottom left > Set up sync) and creates an anonymous account on our sync service; no email or password is needed. Closing the main window keeps Daybook running in the tray (right-click the tray icon > Quit Daybook to exit). The app starts with Windows through the declared startup task, which can be turned off from the tray menu or in Settings > Apps > Startup.
```

## Packages

Upload `dist/msix/1.0.0/Daybook-1.0.0-x64.msix`, built by
`scripts/msix.ps1` (unsigned; the Store signs it). Device families: Windows
10/11 Desktop only.
