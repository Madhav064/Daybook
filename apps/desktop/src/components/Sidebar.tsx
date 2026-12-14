import { useMemo, useState } from 'react';
import {
  addDays,
  addMonths,
  expand,
  isDone,
  listOccurrence,
  occursOn,
  parseLocal,
  startOfDay,
  startOfMonth,
  startOfWeek,
  toDateKey,
  type Occurrence,
} from '@daybook/core';
import { Chevron } from '../App';
import { fmtMonth, fmtTime, repo } from '../store';
import { useTheme, type ThemePref } from '../theme';
import { SyncSettings, SyncStatus } from './SyncSettings';

interface Props {
  cursor: Date;
  onPick: (d: Date) => void;
  hidden: Set<string>;
  onToggleCalendar: (id: string) => void;
  onOpen: (id: string, date: string) => void;
}

export function Sidebar({ cursor, onPick, hidden, onToggleCalendar, onOpen }: Props) {
  const [syncOpen, setSyncOpen] = useState(false);
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" aria-hidden />
        Daybook
      </div>
      <MiniMonth cursor={cursor} onPick={onPick} hidden={hidden} />
      <Tasks onOpen={onOpen} />
      <section className="side-section">
        <h2 className="side-heading">Calendars</h2>
        <ul className="cal-list">
          {repo.calendars.map((c) => (
            <li key={c.id}>
              <label className="cal-row">
                <input
                  type="checkbox"
                  checked={!hidden.has(c.id)}
                  onChange={() => onToggleCalendar(c.id)}
                />
                <span className="cal-swatch" style={{ '--c': c.color } as React.CSSProperties} />
                {c.name}
              </label>
            </li>
          ))}
        </ul>
      </section>
      <div className="sidebar-bottom">
        <SyncStatus onOpen={() => setSyncOpen(true)} />
        <ThemeSwitch />
      </div>
      {syncOpen && <SyncSettings onClose={() => setSyncOpen(false)} />}
    </aside>
  );
}

function ThemeSwitch() {
  const [pref, setPref] = useTheme();
  const options: { value: ThemePref; label: string; icon: React.ReactNode }[] = [
    {
      value: 'system',
      label: 'Match Windows',
      icon: (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <rect x="1.75" y="2.5" width="10.5" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
          <path d="M5 12h4M7 9.5V12" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      value: 'light',
      label: 'Light',
      icon: (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <circle cx="7" cy="7" r="2.6" stroke="currentColor" strokeWidth="1.3" />
          <path
            d="M7 1v1.4M7 11.6V13M1 7h1.4M11.6 7H13M2.75 2.75l1 1M10.25 10.25l1 1M2.75 11.25l1-1M10.25 3.75l1-1"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
    {
      value: 'dark',
      label: 'Dark',
      icon: (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path
            d="M11.8 8.6A5 5 0 0 1 5.4 2.2a5 5 0 1 0 6.4 6.4Z"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
  ];
  return (
    <div className="sidebar-foot">
      <span className="side-heading">Theme</span>
      <div className="segmented sm theme-switch" role="radiogroup" aria-label="Theme">
        {options.map((o) => (
          <button
            key={o.value}
            role="radio"
            aria-checked={pref === o.value}
            aria-label={o.label}
            title={o.label}
            className={pref === o.value ? 'is-active' : ''}
            onClick={() => setPref(o.value)}
          >
            {o.icon}
          </button>
        ))}
      </div>
    </div>
  );
}

export function MiniMonth({ cursor, onPick, hidden }: { cursor: Date; onPick: (d: Date) => void; hidden: Set<string> }) {
  const [month, setMonth] = useState(() => startOfMonth(cursor));
  // Follow the main view when it moves to another month.
  const cursorMonth = startOfMonth(cursor).getTime();
  const [lastCursorMonth, setLastCursorMonth] = useState(cursorMonth);
  if (cursorMonth !== lastCursorMonth) {
    setLastCursorMonth(cursorMonth);
    setMonth(new Date(cursorMonth));
  }

  const gridStart = startOfWeek(month);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const today = toDateKey(new Date());
  const selected = toDateKey(cursor);

  const busy = useMemo(() => {
    const occs = expand(repo.all(), days[0], addDays(days[41], 1)).filter((o) => !hidden.has(o.item.calendarId));
    return new Set(days.filter((d) => occs.some((o) => occursOn(o, d))).map(toDateKey));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, hidden, repo.getVersion()]);

  return (
    <section className="mini">
      <div className="mini-head">
        <span className="mini-title">
          {fmtMonth(month)} <span className="muted">{month.getFullYear()}</span>
        </span>
        <div className="mini-nav">
          <button className="icon-btn sm" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">
            <Chevron dir="left" />
          </button>
          <button className="icon-btn sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">
            <Chevron dir="right" />
          </button>
        </div>
      </div>
      <div className="mini-grid">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={i} className="mini-dow">{d}</span>
        ))}
        {days.map((d) => {
          const key = toDateKey(d);
          const cls = [
            'mini-day',
            d.getMonth() !== month.getMonth() && 'is-outside',
            key === today && 'is-today',
            key === selected && 'is-selected',
            busy.has(key) && 'is-busy',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button key={key} className={cls} onClick={() => onPick(startOfDay(d))}>
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Tasks({ onOpen }: { onOpen: (id: string, date: string) => void }) {
  const [draft, setDraft] = useState('');
  const [showDone, setShowDone] = useState(false);
  const today = toDateKey(new Date());

  // A repeating task shows as today's (or its next) occurrence.
  const tasks = repo
    .all()
    .filter((i) => i.kind === 'task')
    .map((i) => listOccurrence(i))
    .filter((o): o is Occurrence => o != null);
  const open = tasks.filter((o) => !isDone(o.item, o.date)).sort((a, b) => a.start.getTime() - b.start.getTime());
  const done = tasks.filter((o) => isDone(o.item, o.date));

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    repo.create({ kind: 'task', title, start: today, end: today, allDay: true });
    setDraft('');
  };

  return (
    <section className="side-section tasks">
      <h2 className="side-heading">
        Tasks {open.length > 0 && <span className="count">{open.length}</span>}
      </h2>
      <input
        className="task-input"
        placeholder="Add a task for today…"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && add()}
      />
      <ul className="task-list">
        {open.map((o) => (
          <TaskRow key={o.key} occ={o} today={today} onOpen={onOpen} />
        ))}
      </ul>
      {done.length > 0 && (
        <>
          <button className="link-btn" onClick={() => setShowDone(!showDone)}>
            {showDone ? 'Hide' : 'Show'} completed ({done.length})
          </button>
          {showDone && (
            <ul className="task-list is-done">
              {done.map((o) => (
                <TaskRow key={o.key} occ={o} today={today} onOpen={onOpen} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function TaskRow({ occ, today, onOpen }: { occ: Occurrence; today: string; onOpen: (id: string, date: string) => void }) {
  const task = occ.item;
  const date = occ.date;
  const done = isDone(task, date);
  const overdue = !done && date < today;
  const d = occ.start;
  const label =
    date === today
      ? task.allDay ? 'Today' : fmtTime(d)
      : date === toDateKey(addDays(new Date(), 1))
        ? 'Tomorrow'
        : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return (
    <li className={`task-row ${done ? 'is-done' : ''}`}>
      <Check checked={done} onChange={() => repo.toggleDone(task.id, date)} color={repo.calendar(task.calendarId).color} />
      <button className="task-title" onClick={() => onOpen(task.id, date)}>
        {task.title}
      </button>
      <span className={`task-due ${overdue ? 'is-overdue' : ''}`}>{label}</span>
    </li>
  );
}

export function Check({ checked, onChange, color }: { checked: boolean; onChange: () => void; color: string }) {
  return (
    <button
      className={`check ${checked ? 'is-checked' : ''}`}
      style={{ '--c': color } as React.CSSProperties}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      role="checkbox"
      aria-checked={checked}
      aria-label={checked ? 'Mark not done' : 'Mark done'}
    >
      <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden>
        <path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
