import type { Item, Occurrence } from './types';
import { expandItem } from './recurrence';
import { addDays, parseLocal, startOfDay } from './dates';

/**
 * Whether a task is ticked off. A one-off task has a single `done` flag; a
 * repeating task is done per occurrence, listed by date in `doneDates`.
 */
export function isDone(item: Item, date?: string): boolean {
  if (item.kind !== 'task') return false;
  if (item.rrule) return date != null && (item.doneDates ?? []).includes(date);
  return !!item.done;
}

/** The fields to write to tick (or untick) a task; `date` picks the occurrence of a repeating one. */
export function donePatch(item: Item, done: boolean, date?: string): Partial<Item> {
  if (!item.rrule) return { done };
  if (!date) throw new Error('A repeating task needs the date of the occurrence to tick off.');
  const dates = new Set(item.doneDates ?? []);
  if (done) dates.add(date);
  else dates.delete(date);
  return { doneDates: [...dates].sort() };
}

/**
 * A one-off task that is still open and was due before `todayKey`. Repeating
 * tasks never roll over: each day's occurrence stands on its own.
 */
export function isOverdue(item: Item, todayKey: string): boolean {
  return item.kind === 'task' && !item.deleted && !item.rrule && !item.done && item.start.slice(0, 10) < todayKey;
}

/**
 * The occurrence a task list should show for a task: the task itself when it
 * is one-off, today's (or the next) occurrence when it repeats. Null when a
 * repeating task has no occurrence left.
 */
export function listOccurrence(item: Item, now: Date = new Date()): Occurrence | null {
  if (item.rrule) {
    const today = startOfDay(now);
    return expandItem(item, today, addDays(today, 400))[0] ?? null;
  }
  const d = parseLocal(item.start);
  return { item, key: item.id, date: item.start.slice(0, 10), start: d, end: d, allDay: item.allDay };
}
