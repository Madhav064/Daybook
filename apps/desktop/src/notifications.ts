import { describeLead, dueReminders, type DueReminder } from '@daybook/core';
import { isTauri } from './storage';
import { fmtTime, repo } from './store';

const CHECK_EVERY_MS = 15_000;
const LAST_CHECK_KEY = 'daybook.reminders.lastCheck';
/** After the app was closed, catch up on reminders missed in the last 30 min only. */
const CATCH_UP_MS = 30 * 60_000;

async function ensurePermission(): Promise<boolean> {
  if (isTauri) {
    const n = await import('@tauri-apps/plugin-notification');
    if (await n.isPermissionGranted()) return true;
    return (await n.requestPermission()) === 'granted';
  }
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  return (await Notification.requestPermission()) === 'granted';
}

async function show(r: DueReminder): Promise<void> {
  const { item, start, allDay } = r.occurrence;
  const when = allDay ? 'Today' : fmtTime(start);
  const body =
    item.kind === 'task'
      ? `Task due ${allDay ? 'today' : `at ${when}`}`
      : r.minutesBefore === 0
        ? `Starting now · ${when}`
        : `${describeLead(r.minutesBefore).replace(' before', '')} · ${when}`;
  if (isTauri) {
    // Through Rust, so the Store (MSIX) build can send it under its own app ID.
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('notify', { title: item.title || 'Untitled', body });
  } else {
    new Notification(item.title || 'Untitled', { body, tag: r.id });
  }
}

/**
 * Checks every few seconds for reminders that came due since the last check.
 * Runs while the app is open (the desktop app keeps running in the tray).
 */
export function startReminderLoop(): () => void {
  let granted = false;
  void ensurePermission().then((g) => (granted = g));

  const tick = () => {
    const now = new Date();
    const stored = Number(localStorage.getItem(LAST_CHECK_KEY));
    const from = new Date(Math.max(stored || 0, now.getTime() - CATCH_UP_MS));
    localStorage.setItem(LAST_CHECK_KEY, String(now.getTime()));
    if (!granted) return;
    for (const r of dueReminders(repo.all(), from, now)) void show(r).catch((e) => console.warn('reminder not shown', e));
  };

  tick();
  const id = window.setInterval(tick, CHECK_EVERY_MS);
  return () => window.clearInterval(id);
}
