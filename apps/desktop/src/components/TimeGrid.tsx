import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addDays, addMinutes, expand, isDone, toDateKey, type Occurrence } from '@daybook/core';
import { fmtHour, fmtTime, fmtWeekday, repo, useRepo } from '../store';
import { onActivate } from '../keyboard';
import { Check } from './Sidebar';

const HOUR = 52; // px per hour
const SNAP = 15; // minutes

interface Props {
  days: Date[];
  hidden: Set<string>;
  onOpen: (id: string, date: string) => void;
  onNew: (start: Date, end: Date) => void;
  onShowDay: (d: Date) => void;
}

export function TimeGrid({ days, hidden, onOpen, onNew, onShowDay }: Props) {
  useRepo();
  const now = useNow();
  const scrollRef = useRef<HTMLDivElement>(null);
  const from = days[0];
  const to = addDays(days[days.length - 1], 1);
  const occs = expand(repo.all(), from, to).filter((o) => !hidden.has(o.item.calendarId));
  const todayKey = toDateKey(now);

  // Scroll so the morning (or the current time) is in view on first render.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const h = days.some((d) => toDateKey(d) === todayKey) ? Math.max(0, now.getHours() - 2) : 7;
    el.scrollTop = h * HOUR;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days.length]);

  const allDayFor = (d: Date) => {
    const key = toDateKey(d);
    const next = addDays(d, 1);
    return occs.filter((o) =>
      o.item.kind === 'task' ? o.date === key : o.allDay && o.start < next && o.end > d,
    );
  };

  const cols = `56px repeat(${days.length}, minmax(0, 1fr))`;

  return (
    <div className={`timegrid ${days.length === 1 ? 'is-day' : ''}`}>
      <div className="tg-head" style={{ gridTemplateColumns: cols }}>
        <div className="tg-gutter-head" />
        {days.map((d) => {
          const isToday = toDateKey(d) === todayKey;
          return (
            <button key={d.toISOString()} className={`tg-day-head ${isToday ? 'is-today' : ''}`} onClick={() => onShowDay(d)}>
              <span className="tg-dow">{fmtWeekday(d, days.length === 1 ? 'long' : 'short')}</span>
              <span className="tg-date">{d.getDate()}</span>
            </button>
          );
        })}
      </div>

      <div className="tg-allday" style={{ gridTemplateColumns: cols }}>
        <div className="tg-gutter-label">all-day</div>
        {days.map((d) => (
          <div key={d.toISOString()} className="tg-allday-cell">
            {allDayFor(d).map((o) => (
              <Chip key={o.key} occ={o} onOpen={onOpen} />
            ))}
          </div>
        ))}
      </div>

      <div className="tg-scroll" ref={scrollRef}>
        <div className="tg-body" style={{ gridTemplateColumns: cols, height: HOUR * 24 }}>
          <div className="tg-gutter">
            {Array.from({ length: 23 }, (_, i) => (
              <span key={i} className="tg-hour" style={{ top: (i + 1) * HOUR }}>
                {fmtHour(new Date(2000, 0, 1, i + 1))}
              </span>
            ))}
          </div>
          {days.map((d) => (
            <DayColumn
              key={d.toISOString()}
              day={d}
              occs={occs.filter((o) => !o.allDay && o.item.kind !== 'task')}
              now={toDateKey(d) === todayKey ? now : null}
              onOpen={onOpen}
              onNew={onNew}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function DayColumn({
  day,
  occs,
  now,
  onOpen,
  onNew,
}: {
  day: Date;
  occs: Occurrence[];
  now: Date | null;
  onOpen: (id: string, date: string) => void;
  onNew: (start: Date, end: Date) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null);
  const dayEnd = addDays(day, 1);

  // Timed occurrences touching this day, clipped to it.
  const mine = occs
    .filter((o) => o.start < dayEnd && o.end > day)
    .map((o) => ({
      occ: o,
      top: Math.max(0, (o.start.getTime() - day.getTime()) / 60_000),
      bottom: Math.min(1440, (o.end.getTime() - day.getTime()) / 60_000),
    }));
  const placed = layout(mine);

  const minuteAt = (clientY: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const m = ((clientY - rect.top) / HOUR) * 60;
    return Math.max(0, Math.min(1440, Math.floor(m / SNAP) * SNAP));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.event')) return;
    const a = minuteAt(e.clientY);
    setDrag({ a, b: a });
    const move = (ev: PointerEvent) => setDrag({ a, b: minuteAt(ev.clientY) });
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      let s = a;
      let t = minuteAt(ev.clientY);
      if (t < s) [s, t] = [t, s];
      if (t - s < SNAP) {
        // Plain click: one hour starting at the half hour clicked.
        s = Math.floor(s / 30) * 30;
        t = Math.min(1440, s + 60);
      }
      onNew(addMinutes(day, s), addMinutes(day, t));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="tg-col" ref={ref} onPointerDown={onPointerDown}>
      {placed.map(({ occ, top, bottom, col, cols }) => {
        const height = Math.max(20, ((bottom - top) / 60) * HOUR - 2);
        const cal = repo.calendar(occ.item.calendarId);
        const compact = height < 38;
        return (
          <button
            key={occ.key}
            className={`event ${compact ? 'is-compact' : ''} ${occ.end < new Date() ? 'is-past' : ''}`}
            style={
              {
                '--c': cal.color,
                top: (top / 60) * HOUR + 1,
                height,
                left: `calc(${(col / cols) * 100}% + 2px)`,
                width: `calc(${(1 / cols) * 100}% - 4px)`,
              } as React.CSSProperties
            }
            onClick={() => onOpen(occ.item.id, occ.date)}
          >
            <span className="event-title">{occ.item.title || 'Untitled'}</span>
            <span className="event-time">
              {fmtTime(occ.start)}
              {!compact && ` – ${fmtTime(occ.end)}`}
            </span>
          </button>
        );
      })}

      {drag && drag.a !== drag.b && (
        <div
          className="drag-preview"
          style={{
            top: (Math.min(drag.a, drag.b) / 60) * HOUR,
            height: (Math.abs(drag.b - drag.a) / 60) * HOUR,
          }}
        >
          {fmtTime(addMinutes(day, Math.min(drag.a, drag.b)))} – {fmtTime(addMinutes(day, Math.max(drag.a, drag.b)))}
        </div>
      )}

      {now && (
        <div className="now-line" style={{ top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR }} />
      )}
    </div>
  );
}

function Chip({ occ, onOpen }: { occ: Occurrence; onOpen: (id: string, date: string) => void }) {
  const cal = repo.calendar(occ.item.calendarId);
  const isTask = occ.item.kind === 'task';
  const open = () => onOpen(occ.item.id, occ.date);
  return (
    <div
      className={`chip ${isTask ? 'is-task' : ''} ${isDone(occ.item, occ.date) ? 'is-done' : ''}`}
      style={{ '--c': cal.color } as React.CSSProperties}
      onClick={open}
      onKeyDown={onActivate(open)}
      role="button"
      tabIndex={0}
    >
      {isTask && <Check checked={isDone(occ.item, occ.date)} onChange={() => repo.toggleDone(occ.item.id, occ.date)} color={cal.color} />}
      <span className="chip-title">{occ.item.title || 'Untitled'}</span>
      {isTask && !occ.allDay && <span className="chip-time">{fmtTime(occ.start)}</span>}
    </div>
  );
}

/** Side-by-side columns for overlapping events. */
function layout<T extends { top: number; bottom: number }>(list: T[]) {
  const sorted = [...list].sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  const out: (T & { col: number; cols: number })[] = [];
  let cluster: (T & { col: number; cols: number })[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -1;

  const flush = () => {
    for (const p of cluster) p.cols = colEnds.length;
    out.push(...cluster);
    cluster = [];
    colEnds = [];
  };

  for (const ev of sorted) {
    if (ev.top >= clusterEnd) flush();
    let col = colEnds.findIndex((end) => end <= ev.top);
    if (col === -1) {
      col = colEnds.length;
      colEnds.push(ev.bottom);
    } else colEnds[col] = ev.bottom;
    cluster.push({ ...ev, col, cols: 1 });
    clusterEnd = Math.max(clusterEnd, ev.bottom);
  }
  flush();
  return out;
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
