import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { describeLead, dueReminders } from '@daybook/core';
import { fmtTime, repo } from './store';

/**
 * Reminders are scheduled on the phone itself, so they ring even with no
 * internet. Every time the calendar changes we rebuild the next two weeks.
 */

const CHANNEL = 'reminders';
const HORIZON_DAYS = 14;
const MAX_SCHEDULED = 60; // stay well under Android's alarm limits
const LOOKBACK_MS = 10 * 60_000;
/** Reminder ids already scheduled or shown, so nothing rings twice. */
const HANDLED_KEY = 'reminders.handled';
export const EXACT_KEY = 'reminders.exact';

export async function getExactReminders(): Promise<boolean> {
  return (await repo.getMeta(EXACT_KEY)) !== 'false';
}

export async function setExactReminders(on: boolean): Promise<void> {
  await repo.setMeta(EXACT_KEY, on ? 'true' : 'false');
  await rescheduleReminders();
}

function reminderId(base: string, content: string): string {
  let h = 0;
  for (let i = 0; i < content.length; i++) h = (Math.imul(31, h) + content.charCodeAt(i)) | 0;
  return `${base}_${(h >>> 0).toString(36)}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function setupNotifications(): Promise<boolean> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Reminders',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
      lightColor: '#C2410C',
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Android 12+: precise alarms, so a 9:00 reminder rings at 9:00 and not 9:07. */
export async function ensureExactAlarms(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    const p = await Notifications.getExactAlarmPermissionsAsync();
    if (p.granted) return true;
    return (await Notifications.requestExactAlarmPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

let pending: Promise<void> | null = null;
let again = false;

export function rescheduleReminders(): Promise<void> {
  if (pending) {
    again = true;
    return pending;
  }
  pending = (async () => {
    try {
      const { granted } = await Notifications.getPermissionsAsync();
      if (!granted) return;
      const now = new Date();
      const until = new Date(now.getTime() + HORIZON_DAYS * 86_400_000);
      // Look a little into the past too: phones (OnePlus especially) deliver
      // alarms up to a few minutes late, and those must not be thrown away.
      const due = dueReminders(repo.all(), new Date(now.getTime() - LOOKBACK_MS), until).slice(0, MAX_SCHEDULED);

      // "Alarm clock" delivery is never delayed by battery saving (OnePlus otherwise
      // holds reminders back by a minute or two). Can be turned off in Settings.
      const exact = (await repo.getMeta(EXACT_KEY)) !== 'false';
      const delivery = exact ? 'alarmClock' : 'bestEffort';

      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      const scheduledIds = new Set(scheduled.map((n) => n.identifier));
      const handled: Record<string, number> = JSON.parse((await repo.getMeta(HANDLED_KEY)) || '{}');
      const wanted = new Set<string>();

      for (const r of due) {
        const { item, start, end, allDay } = r.occurrence;
        // The id changes when the title/time changes, so edits replace the old reminder.
        const id = reminderId(r.id, `${item.title}|${start.getTime()}|${r.minutesBefore}|${delivery}`);
        wanted.add(id);
        if (scheduledIds.has(id)) continue; // already set: leave it alone

        const when = allDay ? 'today' : fmtTime(start);
        const body =
          item.kind === 'task'
            ? `Task due ${allDay ? 'today' : `at ${when}`}`
            : r.minutesBefore === 0
              ? `Starting now · ${when}`
              : `${describeLead(r.minutesBefore).replace(' before', '')} · ${when}`;
        const content = { title: item.title || 'Untitled', body, data: { id: item.id, date: r.occurrence.date } };

        if (r.at > now) {
          await Notifications.scheduleNotificationAsync({
            identifier: id,
            content,
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: r.at, channelId: CHANNEL, delivery },
          });
          handled[id] = r.at.getTime();
        } else if (!handled[id] && (item.kind === 'task' || end > now)) {
          // Arrived after its time (e.g. added from the laptop or Claude moments before):
          // show it now rather than never.
          await Notifications.scheduleNotificationAsync({ identifier: id, content: { ...content }, trigger: null });
          handled[id] = r.at.getTime();
        }
      }

      // Remove reminders for things that were deleted, moved or renamed.
      for (const n of scheduled) {
        if (!wanted.has(n.identifier)) await Notifications.cancelScheduledNotificationAsync(n.identifier);
      }

      // Forget handled reminders after two days.
      const cutoff = now.getTime() - 2 * 86_400_000;
      for (const [k, at] of Object.entries(handled)) if (at < cutoff) delete handled[k];
      await repo.setMeta(HANDLED_KEY, JSON.stringify(handled));
    } catch (e) {
      console.warn('reminders', e);
    } finally {
      pending = null;
      if (again) {
        again = false;
        void rescheduleReminders();
      }
    }
  })();
  return pending;
}
