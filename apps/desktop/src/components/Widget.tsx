import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  addDays,
  expand,
  parseLocal,
  startOfDay,
  toDateKey,
  type Occurrence,
} from '@daybook/core';
import { fmtTime, repo, useRepo } from '../store';
import { requestOpen } from '../bridge';
import { isTauri } from '../storage';
import { Check, MiniMonth } from './Sidebar';

const DAYS_AHEAD = 14;
const HIDDEN_KEY = 'daybook.hiddenCalendars';

type Size = 'compact' | 'normal' | 'wide';

/** The desktop widget: today at a glance, adapts to whatever size you drag it to. */
export function Widget() {
  useRepo();
  const now = useNow();
  const ref = useRef<HTMLDivElement>(null);
  const size = useSize(ref);
  const hidden = useHiddenCalendars();

  const today = startOfDay(now);
  const todayKey = toDateKey(today);
  const occs = expand(repo.all(), today, addDays(today, DAYS_AHEAD)).filter(
    (o) => !hidden.has(o.item.calendarId),
  );

  // Open tasks from earlier days roll into today as overdue.
  const overdue = repo
    .all()
    .filter((i) => i.kind === 'task' && !i.done && i.start.slice(0, 10) < todayKey && !hidden.has(i.calendarId))
    .map<Occurrence>((item) => {
      const d = parseLocal(item.start);
      return { item, key: `${item.id}@overdue`, date: item.start.slice(0, 10), start: d, end: d, allDay: item.allDay };
    });

  // Group by day; multi-day all-day events appear on each day they cover.
  const groups: { day: Date; items: Occurrence[] }[] = [];
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const day = addDays(today, i);
    const key = toDateKey(day);
    const next = addDays(day, 1);
    const items = occs.filter((o) =>
      o.allDay && o.item.kind === 'event' ? o.start < next && o.end > day : o.date === key,
    );
    if (i === 0) items.unshift(...overdue);
    if (i === 0 || items.length) groups.push({ day, items });
  }

  const upcoming = groups
    .flatMap((g) => g.items)
    .find((o) => (o.item.kind === 'task' ? !o.item.done : !o.allDay && o.end > now));

  return (
    <div className={`widget is-${size}`} ref={ref}>
      <header className="w-head" data-tauri-drag-region>
        <div className="w-date" data-tauri-drag-region>
          <span className="w-dow" data-tauri-drag-region>
            {now.toLocaleDateString(undefined, { weekday: 'long' })}
          </span>
          <span className="w-day" data-tauri-drag-region>
            {now.getDate()}{' '}
            <span className="w-month" data-tauri-drag-region>
              {now.toLocaleDateString(undefined, { month: 'long' })}
            </span>
          </span>
        </div>
        <div className="w-actions">
          <button className="icon-btn sm" title="New event" aria-label="New event" onClick={() => requestOpen({ type: 'new' })}>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
              <path d="M7 2.5v9M2.5 7h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
          <button
            className="icon-btn sm"
            title="Open Daybook"
            aria-label="Open Daybook"
            onClick={() => requestOpen({ type: 'day', date: todayKey })}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
              <path d="M5.5 3H3.5A1 1 0 0 0 2.5 4v6.5a1 1 0 0 0 1 1H10a1 1 0 0 0 1-1V8.5M8 2.5h3.5V6M11.5 2.5 6.5 7.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </header>
