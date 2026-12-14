import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  addDays,
  expand,
  isDone,
  isOverdue,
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
    .filter((i) => isOverdue(i, todayKey) && !hidden.has(i.calendarId))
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
    .find((o) => (o.item.kind === 'task' ? !isDone(o.item, o.date) : !o.allDay && o.end > now));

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

      {size === 'compact' ? (
        <div className="w-next" data-tauri-drag-region>
          {upcoming ? (
            <Row occ={upcoming} now={now} todayKey={todayKey} showDay />
          ) : (
            <span className="w-empty">Nothing coming up</span>
          )}
        </div>
      ) : (
        <div className="w-body">
          {size === 'wide' && (
            <div className="w-month-pane">
              <MiniMonth cursor={today} hidden={hidden} onPick={(d) => requestOpen({ type: 'day', date: toDateKey(d) })} />
            </div>
          )}
          <div className="w-agenda">
            {groups.map(({ day, items }) => (
              <section key={day.toISOString()} className="w-group">
                <h3 className="w-group-title">
                  <button onClick={() => requestOpen({ type: 'day', date: toDateKey(day) })}>{dayLabel(day, today)}</button>
                </h3>
                {items.length === 0 ? (
                  <p className="w-empty">Nothing planned</p>
                ) : (
                  <ul>
                    {items.map((o) => (
                      <Row key={o.key} occ={o} now={now} todayKey={todayKey} />
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        </div>
      )}

      {isTauri && <ResizeGrip />}
    </div>
  );
}

function Row({ occ, now, todayKey, showDay }: { occ: Occurrence; now: Date; todayKey: string; showDay?: boolean }) {
  const { item } = occ;
  const cal = repo.calendar(item.calendarId);
  const style = { '--c': cal.color } as React.CSSProperties;
  const open = () => requestOpen({ type: 'edit', id: item.id, date: occ.date });
  const isTask = item.kind === 'task';
  const live = !isTask && !occ.allDay && occ.start <= now && occ.end > now;
  const past = !isTask && !occ.allDay && occ.end <= now;
  const done = isDone(item, occ.date);
  const overdue = isTask && !done && occ.date < todayKey;
  const prefix = showDay && occ.date !== todayKey ? `${dayLabel(occ.start, startOfDay(now))} · ` : '';

  return (
    <li
      className={`w-row ${isTask ? 'is-task' : occ.allDay ? 'is-allday' : 'is-timed'} ${live ? 'is-live' : ''} ${past ? 'is-past' : ''} ${done ? 'is-done' : ''}`}
      style={style}
    >
      {isTask ? (
        <Check checked={done} onChange={() => repo.toggleDone(item.id, occ.date)} color={cal.color} />
      ) : (
        <span className="w-bar" />
      )}
      <button className="w-title" onClick={open}>
        {item.title || 'Untitled'}
      </button>
      <span className={`w-meta ${overdue ? 'is-overdue' : ''}`}>
        {live
          ? 'Now'
          : overdue
            ? 'Overdue'
            : prefix + (occ.allDay ? (isTask ? '' : 'All day') : fmtTime(occ.start))}
      </span>
    </li>
  );
}

function ResizeGrip() {
  return (
    <div
      className="w-grip"
      title="Drag to resize"
      onPointerDown={(e) => {
        e.preventDefault();
        // Must start immediately, while the mouse button is still down.
        void getCurrentWindow().startResizeDragging('SouthEast');
      }}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
        <path d="M9 3 3 9M9 6.5 6.5 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function dayLabel(day: Date, today: Date): string {
  const diff = Math.round((startOfDay(day).getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff < 7) return day.toLocaleDateString(undefined, { weekday: 'long' });
  return day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function useSize(ref: React.RefObject<HTMLDivElement | null>): Size {
  const [size, setSize] = useState<Size>('normal');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize(height < 170 ? 'compact' : width >= 520 ? 'wide' : 'normal');
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function useHiddenCalendars(): Set<string> {
  const read = () => new Set<string>(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]'));
  const [hidden, setHidden] = useState(read);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === HIDDEN_KEY && setHidden(read());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return hidden;
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
