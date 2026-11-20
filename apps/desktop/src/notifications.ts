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
    const n = await import('@tauri-apps/plugin-notification');
    n.sendNotification({ title: item.title || 'Untitled', body });
  } else {
    new Notification(item.title || 'Untitled', { body, tag: r.id });
  }
}
