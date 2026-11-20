import { useEffect, useRef, useState } from 'react';
import {
  addDays,
  DEFAULT_LEAD_MIN,
  describeLead,
  describeRecurrence,
  diffDays,
  parseLocal,
  toDateKey,
  type Freq,
  type ItemKind,
  type Recurrence,
} from '@daybook/core';
import { repo } from '../store';

export type EditorState =
  | { mode: 'new'; kind: ItemKind; start: string; end: string; allDay: boolean }
  | { mode: 'edit'; id: string; date: string };

const LEADS = [-1, 0, 2, 5, 10, 30, 60, 1440];
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
const WD_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

type RepeatPreset = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export function Editor({ state, onClose }: { state: EditorState; onClose: () => void }) {
  const existing = state.mode === 'edit' ? repo.get(state.id) : undefined;
  const init = existing ?? (state.mode === 'new' ? state : null)!;

  const [kind, setKind] = useState<ItemKind>(existing?.kind ?? (state.mode === 'new' ? state.kind : 'event'));
  const [title, setTitle] = useState(existing?.title ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [allDay, setAllDay] = useState(init.allDay);
  const [date, setDate] = useState(init.start.slice(0, 10));
  const [startTime, setStartTime] = useState(init.start.slice(11, 16) || '09:00');
  const [endDate, setEndDate] = useState(() =>
    // All-day ends are exclusive in storage; show the inclusive last day.
    init.allDay ? toDateKey(addDays(parseLocal(init.end || init.start), -1)) : (init.end || init.start).slice(0, 10),
  );
  const [endTime, setEndTime] = useState((init.end || '').slice(11, 16) || '10:00');
  const [calendarId, setCalendarId] = useState(existing?.calendarId ?? repo.calendars[0].id);
  const [lead, setLead] = useState<number>(existing ? (existing.reminders[0] ?? -1) : DEFAULT_LEAD_MIN);
  const [rule, setRule] = useState<Recurrence | null>(existing?.rrule ?? null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => titleRef.current?.focus(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (state.mode === 'edit' && !existing) return null;

  const startDate = parseLocal(date);
  const preset: RepeatPreset = !rule
    ? 'none'
    : rule.interval !== 1 || rule.until || rule.count
      ? 'custom'
      : rule.freq === 'weekly' && rule.byWeekday?.join() === '1,2,3,4,5'
        ? 'weekdays'
        : rule.freq === 'weekly' && (rule.byWeekday?.length ?? 0) > 1
          ? 'custom'
          : rule.freq;

  const setPreset = (p: RepeatPreset) => {
    if (p === 'none') setRule(null);
    else if (p === 'weekdays') setRule({ freq: 'weekly', interval: 1, byWeekday: [1, 2, 3, 4, 5] });
    else if (p === 'weekly') setRule({ freq: 'weekly', interval: 1, byWeekday: [startDate.getDay()] });
    else if (p === 'custom') setRule(rule ?? { freq: 'weekly', interval: 1, byWeekday: [startDate.getDay()] });
    else setRule({ freq: p as Freq, interval: 1 });
  };

  function save() {
    const t = title.trim();
    if (!t) {
      titleRef.current?.focus();
      return;
    }
    let start: string;
    let end: string;
    if (kind === 'task') {
      start = allDay ? date : `${date}T${startTime}`;
      end = start;
    } else if (allDay) {
      start = date;
      const last = endDate < date ? date : endDate;
      end = toDateKey(addDays(parseLocal(last), 1));
    } else {
      start = `${date}T${startTime}`;
      end = `${endDate}T${endTime}`;
      if (end <= start) {
        // End before start: keep the same length on the start day instead.
        end = `${date}T${endTime}`;
        if (end <= start) end = `${toDateKey(addDays(startDate, 1))}T${endTime}`;
      }
    }
    const fields = {
      kind,
      title: t,
      notes: notes.trim() || undefined,
      allDay,
      start,
      end,
      calendarId,
      reminders: lead < 0 ? [] : [lead],
      rrule: rule,
    };
    if (existing) repo.update(existing.id, fields);
    else repo.create(fields);
    onClose();
  }

  const onDateChange = (v: string) => {
    if (!v) return;
    // Move the end date along with the start date.
    const shift = diffDays(parseLocal(date), parseLocal(v));
    setEndDate(toDateKey(addDays(parseLocal(endDate), shift)));
    setDate(v);
  };

  const isRecurring = !!existing?.rrule;
  const occurrenceDate = state.mode === 'edit' ? state.date : date;

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="editor" role="dialog" aria-modal="true" aria-label={existing ? 'Edit' : 'New'}>
        <div className="editor-top">
          <div className="segmented sm">
            {(['event', 'task'] as ItemKind[]).map((k) => (
              <button
                key={k}
                className={kind === k ? 'is-active' : ''}
                onClick={() => {
                  setKind(k);
                  if (!existing) setLead(k === 'task' && allDay ? 0 : DEFAULT_LEAD_MIN);
                }}
              >
                {k === 'event' ? 'Event' : 'Task'}
              </button>
            ))}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
              <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
