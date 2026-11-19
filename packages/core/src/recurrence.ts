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
