import type { Item, Occurrence } from './types';
import { expand } from './recurrence';
import { addMinutes, startOfDay } from './dates';
import { isDone } from './tasks';

export interface DueReminder {
  /** Stable id for de-duplicating: `${occurrenceKey}#${minutesBefore}`. */
  id: string;
  occurrence: Occurrence;
  minutesBefore: number;
  at: Date;
}

/** Hour of day used as the "start" of all-day items for reminder purposes. */
export const ALL_DAY_REMINDER_HOUR = 9;

/** Longest supported lead time (1 week), so we look that far ahead. */
const MAX_LEAD_MIN = 7 * 24 * 60;

/** Reminders whose fire time falls in (from, to]. */
export function dueReminders(items: Iterable<Item>, from: Date, to: Date): DueReminder[] {
  const out: DueReminder[] = [];
  // All-day tasks have no length and start at midnight, hours before their
  // reminder, so look back to the start of the day or they would be missed.
  const occs = expand(items, startOfDay(from), addMinutes(to, MAX_LEAD_MIN));
  for (const occ of occs) {
    if (isDone(occ.item, occ.date)) continue;
    const start = occ.allDay
      ? new Date(occ.start.getFullYear(), occ.start.getMonth(), occ.start.getDate(), ALL_DAY_REMINDER_HOUR)
      : occ.start;
    for (const m of occ.item.reminders ?? []) {
      const at = addMinutes(start, -m);
      if (at > from && at <= to) out.push({ id: `${occ.key}#${m}`, occurrence: occ, minutesBefore: m, at });
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export function describeLead(m: number): string {
  if (m === 0) return 'At time';
  if (m % 1440 === 0) return m === 1440 ? '1 day before' : `${m / 1440} days before`;
  if (m % 60 === 0) return m === 60 ? '1 hour before' : `${m / 60} hours before`;
  return `${m} min before`;
}
