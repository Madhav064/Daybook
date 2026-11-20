import { useSyncExternalStore } from 'react';
import { Repo, type Item } from '@daybook/core';
import { createStorage } from './storage';

export const repo = new Repo(createStorage());

// Everyone who wants to know about saved changes (other window, sync) listens here.
type WriteListener = (items: Item[], source: 'local' | 'remote') => void;
const writeListeners = new Set<WriteListener>();
export function onWrite(fn: WriteListener): () => void {
  writeListeners.add(fn);
  return () => writeListeners.delete(fn);
}
export function emitWrite(items: Item[], source: 'local' | 'remote'): void {
  for (const fn of writeListeners) fn(items, source);
}
repo.onWrite = emitWrite;

/** Re-renders the calling component whenever calendar data changes. */
export function useRepo(): number {
  return useSyncExternalStore(repo.subscribe, repo.getVersion);
}

// ---- formatting ----------------------------------------------------------

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

export const fmtTime = (d: Date) => {
  const s = timeFmt.format(d);
  // "9:00 AM" → "9 AM" (12-hour locales only; "10:00" stays as is in 24-hour ones)
  return (/[ap]\.?\s?m/i.test(s) ? s.replace(':00', '') : s).replace(' ', ' ');
};
/** Hour labels: "9 AM" in 12-hour locales, "09:00" in 24-hour ones. */
export const fmtHour = (d: Date) => fmtTime(d);
export const fmtMonth = (d: Date) => d.toLocaleDateString(undefined, { month: 'long' });
export const fmtWeekday = (d: Date, style: 'short' | 'long' = 'short') =>
  d.toLocaleDateString(undefined, { weekday: style });
export const fmtLongDate = (d: Date) =>
  d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
