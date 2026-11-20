import { useCallback, useEffect, useState } from 'react';
import {
  addDays,
  addMinutes,
  addMonths,
  parseLocal,
  startOfDay,
  startOfMonth,
  startOfWeek,
  toDateKey,
  toWallClock,
} from '@daybook/core';
import { Sidebar } from './components/Sidebar';
import { TimeGrid } from './components/TimeGrid';
import { MonthView } from './components/MonthView';
import { Editor, type EditorState } from './components/Editor';
import { fmtMonth, useRepo } from './store';
import { useOpenRequests, type OpenRequest } from './bridge';

export type View = 'day' | 'week' | 'month';

const HIDDEN_KEY = 'daybook.hiddenCalendars';
const VIEW_KEY = 'daybook.view';

export function App() {
  useRepo();
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) as View) || 'week');
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(
    () => new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]')),
  );

  useEffect(() => localStorage.setItem(VIEW_KEY, view), [view]);
  useEffect(() => localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden])), [hidden]);

  const step = useCallback(
    (dir: 1 | -1) =>
      setCursor((c) =>
        view === 'month' ? addMonths(startOfMonth(c), dir) : addDays(c, dir * (view === 'week' ? 7 : 1)),
      ),
    [view],
  );

  const newEvent = useCallback((start?: Date, end?: Date, allDay = false) => {
    const now = new Date();
    const s =
      start ??
      new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), now.getHours() + 1, 0);
    setEditor({
      mode: 'new',
      kind: 'event',
      start: allDay ? toDateKey(s) : toWallClock(s),
      end: allDay ? toDateKey(addDays(s, 1)) : toWallClock(end ?? addMinutes(s, 60)),
      allDay,
    });
  }, [cursor]);

  // Clicks in the desktop widget open things here.
  useOpenRequests(
    useCallback(
      (req: OpenRequest) => {
        if (req.type === 'edit') {
          setCursor(startOfDay(parseLocal(req.date)));
          setEditor({ mode: 'edit', id: req.id, date: req.date });
        } else if (req.type === 'day') {
          setCursor(startOfDay(parseLocal(req.date)));
          setView('day');
        } else {
          setCursor(startOfDay(new Date()));
          newEvent(new Date(new Date().setHours(new Date().getHours() + 1, 0, 0, 0)));
        }
      },
      [newEvent],
    ),
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (editor || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t.closest('input, textarea, select, [contenteditable]')) return;
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'j') step(-1);
      else if (k === 'arrowright' || k === 'k') step(1);
      else if (k === 't') setCursor(startOfDay(new Date()));
      else if (k === 'd') setView('day');
      else if (k === 'w') setView('week');
      else if (k === 'm') setView('month');
      else if (k === 'n' || k === 'c') newEvent();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editor, step, newEvent]);

  const days =
    view === 'day'
      ? [cursor]
      : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(cursor), i));

  // Title: the month(s) on screen
  const first = view === 'month' ? cursor : days[0];
  const last = view === 'month' ? cursor : days[days.length - 1];
  const sameMonth = first.getMonth() === last.getMonth();
  const title = sameMonth
    ? fmtMonth(first)
    : `${fmtMonth(first).slice(0, 3)} – ${fmtMonth(last).slice(0, 3)}`;

  const isCurrent =
    view === 'month'
      ? startOfMonth(new Date()).getTime() === startOfMonth(cursor).getTime()
      : days.some((d) => toDateKey(d) === toDateKey(new Date()));

  const toggleCalendar = (id: string) =>
    setHidden((h) => {
      const n = new Set(h);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  return (
    <div className="app">
      <Sidebar
        cursor={cursor}
        onPick={(d) => setCursor(d)}
        hidden={hidden}
        onToggleCalendar={toggleCalendar}
        onOpen={(id, date) => setEditor({ mode: 'edit', id, date })}
      />

      <main className="main">
        <header className="toolbar">
          <div className="toolbar-left">
            <h1 className="title">
              {title} <span className="title-year">{last.getFullYear()}</span>
            </h1>
          </div>
          <div className="toolbar-right">
            <div className="nav">
              <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous" title="Previous (←)">
                <Chevron dir="left" />
              </button>
              <button
                className={`btn-ghost ${isCurrent ? 'is-muted' : ''}`}
                onClick={() => setCursor(startOfDay(new Date()))}
                title="Today (T)"
              >
                Today
              </button>
              <button className="icon-btn" onClick={() => step(1)} aria-label="Next" title="Next (→)">
                <Chevron dir="right" />
              </button>
            </div>
            <div className="segmented" role="tablist">
              {(['day', 'week', 'month'] as View[]).map((v) => (
                <button
                  key={v}
                  role="tab"
                  aria-selected={view === v}
                  className={view === v ? 'is-active' : ''}
                  onClick={() => setView(v)}
                  title={`${v[0].toUpperCase()}${v.slice(1)} (${v[0].toUpperCase()})`}
                >
                  {v[0].toUpperCase() + v.slice(1)}
                </button>
              ))}
            </div>
            <button className="btn-primary" onClick={() => newEvent()} title="New event (N)">
              <Plus /> New
            </button>
          </div>
        </header>

        {view === 'month' ? (
          <MonthView
            cursor={cursor}
            hidden={hidden}
            onOpen={(id, date) => setEditor({ mode: 'edit', id, date })}
            onNew={(d) => newEvent(d, undefined, true)}
            onShowDay={(d) => {
              setCursor(d);
              setView('day');
            }}
          />
        ) : (
          <TimeGrid
            days={days}
            hidden={hidden}
            onOpen={(id, date) => setEditor({ mode: 'edit', id, date })}
            onNew={newEvent}
            onShowDay={(d) => {
              setCursor(d);
              setView('day');
            }}
          />
        )}
      </main>

      {editor && <Editor state={editor} onClose={() => setEditor(null)} />}
    </div>
  );
}

export function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d={dir === 'left' ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Plus() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path d="M7 2.5v9M2.5 7h9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
