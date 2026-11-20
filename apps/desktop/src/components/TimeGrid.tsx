import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { addDays, addMinutes, expand, toDateKey, type Occurrence } from '@daybook/core';
import { fmtHour, fmtTime, fmtWeekday, repo, useRepo } from '../store';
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
