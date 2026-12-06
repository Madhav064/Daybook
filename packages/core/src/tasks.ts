import type { Item, Occurrence, Recurrence } from './types';
import { expandItem } from './recurrence';
import { addDays, diffDays, parseLocal, startOfDay, toDateKey, toWallClock } from './dates';
import { newId } from './hlc';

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

/** Start and end of one occurrence of an item, as wall-clock strings (the series' times moved to `date`). */
export function occurrenceTimes(item: Item, date: string): { start: string; end: string } {
  const shift = diffDays(parseLocal(item.start.slice(0, 10)), parseLocal(date));
  const move = (s: string) => toDateKey(addDays(parseLocal(s.slice(0, 10)), shift)) + s.slice(10);
  const start = move(item.start);
  return { start, end: item.kind === 'task' ? start : move(item.end || item.start) };
}

/**
 * One day of a repeating item as a standalone item with no repeat rule: what
 * gets saved when that day is edited on its own. It keeps whether the day
 * was ticked off and points back to its series.
 */
export function occurrenceCopy(series: Item, date: string): Item {
  const { rrule: _r, exdates: _e, doneDates: _d, done: _done, ...rest } = series;
  const copy: Item = {
    ...rest,
    ...occurrenceTimes(series, date),
    id: newId(),
    rrule: null,
    seriesId: series.id,
    originalDate: date,
    createdAt: toWallClock(new Date()),
  };
  if (series.kind === 'task') copy.done = isDone(series, date);
  return copy;
}

/** The change to a series that hands `date` over to an edited copy: skip that day and forget its tick. */
export function detachPatch(series: Item, date: string): Partial<Item> {
  const patch: Partial<Item> = { exdates: [...new Set([...(series.exdates ?? []), date])].sort() };
  if (series.doneDates?.includes(date)) patch.doneDates = series.doneDates.filter((d) => d !== date);
  return patch;
}

/**
 * Applies an edit made on one day of a series to the whole series: the series
 * moves by the same number of days the user moved that day, and takes the new
 * times. A weekly rule's weekdays move along unless the rule itself changed.
 */
export function shiftSeries(
  series: Item,
  date: string,
  fields: { start: string; end: string; rrule?: Recurrence | null },
): { start: string; end: string; rrule: Recurrence | null } {
  const newDay = fields.start.slice(0, 10);
  const rrule = fields.rrule === undefined ? series.rrule ?? null : fields.rrule;
  // Stopping the repeat keeps the item on the day the user is looking at.
  if (!rrule) return { start: fields.start, end: fields.end, rrule: null };
  const shift = diffDays(parseLocal(date), parseLocal(newDay));
  const startDay = toDateKey(addDays(parseLocal(series.start.slice(0, 10)), shift));
  const endSpan = diffDays(parseLocal(newDay), parseLocal((fields.end || fields.start).slice(0, 10)));
  const start = startDay + fields.start.slice(10);
  const end = toDateKey(addDays(parseLocal(startDay), endSpan)) + (fields.end || fields.start).slice(10);
  let rule = rrule;
  const sameRule = JSON.stringify(rrule) === JSON.stringify(series.rrule ?? null);
  if (sameRule && shift % 7 !== 0 && rule.freq === 'weekly' && rule.byWeekday?.length) {
    rule = { ...rule, byWeekday: rule.byWeekday.map((d) => (((d + shift) % 7) + 7) % 7) };
  }
  return { start, end, rrule: rule };
}
