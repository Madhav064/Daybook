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
