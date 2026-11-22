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
