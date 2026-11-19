import type { Item, Occurrence, Recurrence } from './types';
import {
  addDays,
  addMonths,
  diffDays,
  parseLocal,
  startOfDay,
  startOfWeek,
  toDateKey,
} from './dates';

const MAX_ITERATIONS = 5000;

/**
 * Expands every item into concrete occurrences overlapping [from, to).
 * Deleted items are skipped. Tasks appear once on their due date.
 */
export function expand(items: Iterable<Item>, from: Date, to: Date): Occurrence[] {
  const out: Occurrence[] = [];
  for (const item of items) {
    if (item.deleted) continue;
    out.push(...expandItem(item, from, to));
  }
  return out.sort(compareOccurrences);
}

export function expandItem(item: Item, from: Date, to: Date): Occurrence[] {
  const baseStart = parseLocal(item.start);
  const baseEnd =
    item.kind === 'task' ? baseStart : parseLocal(item.end || item.start);
  const durationMs = Math.max(0, baseEnd.getTime() - baseStart.getTime());
  const exdates = new Set(item.exdates ?? []);
  const out: Occurrence[] = [];

  const emit = (start: Date) => {
    const date = toDateKey(start);
    if (exdates.has(date)) return;
    const end = new Date(start.getTime() + durationMs);
    // Overlap test. Zero-length items (tasks) count if they start inside.
    const overlaps =
      durationMs === 0 ? start >= from && start < to : start < to && end > from;
    if (overlaps) {
      out.push({ item, key: `${item.id}@${date}`, date, start, end, allDay: item.allDay });
    }
  };

  if (!item.rrule) {
    emit(baseStart);
    return out;
  }

  // Look back by the event's length so long occurrences that began earlier still show.
  const lookFrom = new Date(from.getTime() - durationMs - 86_400_000);
  for (const start of iterate(baseStart, item.rrule, lookFrom, to)) emit(start);
  return out;
}

/** Yields occurrence start times in order until `to`. */
function* iterate(base: Date, rule: Recurrence, from: Date, to: Date): Generator<Date> {
  const interval = Math.max(1, rule.interval || 1);
  const until = rule.until ? addDays(parseLocal(rule.until), 1) : null; // inclusive date
  const limit = until && until < to ? until : to;
  let produced = 0;
  const done = () => rule.count != null && produced >= rule.count;
  // Without a count we can jump straight to the visible range instead of
  // walking from the series start (matters for old daily/weekly series).
  const skipPeriods = (periodDays: number) =>
    rule.count == null && from > base
      ? Math.max(0, Math.floor(diffDays(base, from) / (periodDays * interval)) - 1)
      : 0;

  const atBaseTime = (day: Date) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate(), base.getHours(), base.getMinutes());

  if (rule.freq === 'weekly') {
    const days = rule.byWeekday?.length ? [...rule.byWeekday].sort() : [base.getDay()];
    const week0 = startOfWeek(base, 0); // Sunday-based so weekday indexes line up
    for (let w = skipPeriods(7) * interval, i = 0; i < MAX_ITERATIONS; w += interval, i++) {
      const weekStart = addDays(week0, w * 7);
      if (weekStart >= limit) return;
      for (const wd of days) {
        const occ = atBaseTime(addDays(weekStart, wd));
        if (occ < base) continue;
        if (occ >= limit || done()) return;
        produced++;
        yield occ;
      }
    }
    return;
  }
