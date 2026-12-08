# Daybook privacy policy

_Last updated: 8 December 2026_

Daybook is a calendar app for Windows and Android. This page explains what happens to your data, in plain words.

## Short version

- Your calendar is stored **on your own devices** and works without internet.
- If you turn on sync, a copy goes to **Daybook Cloud**, a free service run by the developer of Daybook. It is **not end-to-end encrypted**: it is encrypted on the way and on the server's disks, but the server can read it.
- There are **no ads, no analytics and no tracking**, and your data is never sold or shared.
- You can **delete everything** on Daybook Cloud from the app at any time.

## On your devices

The Windows and Android apps keep your whole calendar in a small database on the device. They don't send anything anywhere unless you turn on sync. The apps contain no analytics, crash reporting or advertising code.

## Daybook Cloud (only if you turn on sync)

When you press **Set up sync**, Daybook creates an account for you on Daybook Cloud (`daybook.madhav70.live`). There is no email address and no password: each device gets its own secret key.

**What is stored**

- Your events and tasks, with everything you put in them (titles, times, notes, locations, reminders, repeat rules, calendars). Deleted items are kept as small markers that say "this was deleted", so your other devices delete them too.
- The name of each device (for example "Laptop" or "Phone"), when it was added and when it last synced.
- Your time zone, so the Claude connector understands "tomorrow at 4".
- Fingerprints (hashes) of your device keys, never the keys themselves.

**Where it is stored**

Daybook Cloud runs on [Cloudflare](https://www.cloudflare.com/privacypolicy/) (Workers and Durable Objects). Each account has its own small database. Data travels over HTTPS and Cloudflare encrypts it on disk.

**Not end-to-end encrypted.** The server needs to read your calendar so that the Claude connector can answer questions about it. This means the service operator could technically see your data. I don't look at people's calendars, and I don't sell, share or analyse them.

**Your IP address.** When an account is created, a one-way fingerprint of your IP address is kept for 24 hours to stop people from creating accounts in bulk, then deleted. Cloudflare also processes IP addresses to deliver and protect the service, as described in its own privacy policy.

## The Claude connector (optional)

If you press **Connect Claude**, Daybook gives you a private link that you add to Claude. Claude then uses that link to read and change your calendar when you ask it to. What Anthropic does with your conversations is covered by [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy). You can turn the link off in Daybook at any time.

## Deleting your data

- **Delete account** (in Sync settings on the laptop) erases your account and everything in it from Daybook Cloud straight away, and disconnects all your devices. Each device keeps its own copy of the calendar.
- **Remove** next to a device stops that device from syncing at once.
- **Leave sync** on a device stops it syncing; its own calendar stays on it.
- Accounts that never hold any events or tasks are deleted automatically after 30 days.
- To delete Daybook from a device, uninstall the app.

## Running your own server

You can also sync through a server you run yourself (see the README). Then your data goes only to your server, and this policy's Daybook Cloud section doesn't apply.

## Children

Daybook is not directed at children under 13.

## Changes

If this policy changes, the new version will be posted here with a new date. The full history is in this repository.

## Contact

Questions or requests: open an issue at [github.com/Madhav064/Daybook/issues](https://github.com/Madhav064/Daybook/issues).
