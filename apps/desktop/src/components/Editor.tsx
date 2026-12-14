import { useEffect, useRef, useState } from 'react';
import {
  addDays,
  DEFAULT_LEAD_MIN,
  describeLead,
  describeRecurrence,
  diffDays,
  moveWeekday,
  occurrenceTimes,
  parseLocal,
  shiftSeries,
  toDateKey,
  type Freq,
  type Item,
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
  // A day of a repeating item opens on that day, not on the series' first date.
  const init = existing
    ? state.mode === 'edit' && existing.rrule
      ? { ...existing, ...occurrenceTimes(existing, state.date) }
      : existing
    : (state as Extract<EditorState, { mode: 'new' }>);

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
  const [pendingSave, setPendingSave] = useState<Partial<Item> & { start: string; end: string } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => titleRef.current?.focus(), []);
  // Changing anything after Save asked "only this one or all?" asks again on the next Save.
  useEffect(() => setPendingSave(null), [kind, title, notes, allDay, date, startTime, endDate, endTime, calendarId, lead, rule]);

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
    if (!existing) repo.create(fields);
    else if (!existing.rrule) repo.update(existing.id, fields);
    // A changed repeat rule can only mean the whole series.
    else if (JSON.stringify(rule) !== JSON.stringify(existing.rrule)) return saveSeries(fields);
    else return setPendingSave(fields);
    onClose();
  }

  /** "All in series": move the series by as much as this day was moved. */
  function saveSeries(fields: Partial<Item> & { start: string; end: string }) {
    repo.update(existing!.id, { ...fields, ...shiftSeries(existing!, occurrenceDate, fields) });
    onClose();
  }

  function saveOnlyThis(fields: Partial<Item>) {
    repo.editOccurrence(existing!.id, occurrenceDate, fields);
    onClose();
  }

  const onDateChange = (v: string) => {
    if (!v) return;
    // Move the end date along with the start date.
    const shift = diffDays(parseLocal(date), parseLocal(v));
    setEndDate(toDateKey(addDays(parseLocal(endDate), shift)));
    // A saved series keeps its rule here; saving moves its weekdays if the whole series moves.
    if (JSON.stringify(rule) !== JSON.stringify(existing?.rrule ?? null)) setRule(moveWeekday(rule, parseLocal(date), parseLocal(v)));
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

        <input
          ref={titleRef}
          className="editor-title"
          placeholder={kind === 'event' ? 'Add title' : 'What needs doing?'}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.ctrlKey && save()}
        />

        <div className="field">
          <span className="field-label">{kind === 'task' ? 'Due' : 'When'}</span>
          <div className="field-body">
            <div className="when-row">
              <input type="date" value={date} onChange={(e) => onDateChange(e.target.value)} />
              {!allDay && <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />}
              {kind === 'event' && (
                <>
                  <span className="muted">–</span>
                  {(allDay || endDate !== date) && (
                    <input type="date" value={endDate} min={date} onChange={(e) => e.target.value && setEndDate(e.target.value)} />
                  )}
                  {!allDay && <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />}
                </>
              )}
            </div>
            <label className="toggle">
              <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
              <span className="toggle-track" />
              {kind === 'task' ? 'No specific time' : 'All day'}
            </label>
            {!existing && !allDay && parseLocal(`${date}T${startTime}`) < new Date() && (
              <span className="form-error" style={{ margin: 0 }}>
                That time has already passed
                {Number(startTime.slice(0, 2)) < 12 && parseLocal(`${date}T${startTime}`).getTime() + 12 * 3_600_000 > Date.now()
                  ? ' — did you mean PM?'
                  : '.'}{' '}
                No reminder will ring.
              </span>
            )}
          </div>
        </div>

        <div className="field">
          <span className="field-label">Repeat</span>
          <div className="field-body">
            <select value={preset} onChange={(e) => setPreset(e.target.value as RepeatPreset)}>
              <option value="none">Does not repeat</option>
              <option value="daily">Every day</option>
              <option value="weekdays">Every weekday (Mon–Fri)</option>
              <option value="weekly">Every week on {startDate.toLocaleDateString(undefined, { weekday: 'long' })}</option>
              <option value="monthly">Every month on day {startDate.getDate()}</option>
              <option value="yearly">Every year</option>
              <option value="custom">Custom…</option>
            </select>
            {preset === 'custom' && rule && <CustomRule rule={rule} onChange={setRule} />}
            {rule && preset === 'custom' && <span className="hint">{describeRecurrence(rule, startDate)}</span>}
          </div>
        </div>

        <div className="field">
          <span className="field-label">Remind</span>
          <div className="field-body">
            <select value={lead} onChange={(e) => setLead(Number(e.target.value))}>
              {LEADS.map((m) => (
                <option key={m} value={m}>
                  {m < 0 ? 'No reminder' : describeLead(m)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <span className="field-label">Calendar</span>
          <div className="field-body swatches">
            {repo.calendars.map((c) => (
              <button
                key={c.id}
                className={`swatch ${calendarId === c.id ? 'is-active' : ''}`}
                style={{ '--c': c.color } as React.CSSProperties}
                onClick={() => setCalendarId(c.id)}
                title={c.name}
              >
                <span className="cal-swatch" />
                {c.name}
              </button>
            ))}
          </div>
        </div>

        <textarea
          className="editor-notes"
          placeholder="Notes"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />

        <div className="editor-foot">
          {existing && !confirmDelete && (
            <button className="btn-danger-ghost" onClick={() => (isRecurring ? setConfirmDelete(true) : (repo.remove(existing.id), onClose()))}>
              Delete
            </button>
          )}
          {existing && confirmDelete && (
            <div className="delete-choice">
              <button
                className="btn-danger-ghost"
                onClick={() => {
                  repo.skipOccurrence(existing.id, occurrenceDate);
                  onClose();
                }}
              >
                Only this one
              </button>
              <button
                className="btn-danger-ghost"
                onClick={() => {
                  repo.remove(existing.id);
                  onClose();
                }}
              >
                All in series
              </button>
            </div>
          )}
          <span className="spacer" />
          {pendingSave ? (
            <div className="delete-choice">
              <button className="btn-ghost" onClick={() => saveSeries(pendingSave)}>
                All in series
              </button>
              <button className="btn-primary" onClick={() => saveOnlyThis(pendingSave)}>
                Only this one
              </button>
            </div>
          ) : (
            <>
              <span className="kbd-hint">Ctrl ↵</span>
              <button className="btn-primary" onClick={save}>
                Save
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function CustomRule({ rule, onChange }: { rule: Recurrence; onChange: (r: Recurrence) => void }) {
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' };
  const ends = rule.until ? 'until' : rule.count ? 'count' : 'never';
  return (
    <div className="custom-rule">
      <div className="row">
        <span>Every</span>
        <input
          type="number"
          min={1}
          max={99}
          value={rule.interval}
          onChange={(e) => onChange({ ...rule, interval: Math.max(1, Number(e.target.value) || 1) })}
          className="num"
        />
        <select value={rule.freq} onChange={(e) => onChange({ ...rule, freq: e.target.value as Freq })}>
          {(Object.keys(unit) as Freq[]).map((f) => (
            <option key={f} value={f}>
              {unit[f]}
              {rule.interval > 1 ? 's' : ''}
            </option>
          ))}
        </select>
      </div>
      {rule.freq === 'weekly' && (
        <div className="row weekdays">
          {WEEKDAYS.map((d) => {
            const on = rule.byWeekday?.includes(d);
            return (
              <button
                key={d}
                className={`wd ${on ? 'is-active' : ''}`}
                onClick={() => {
                  const set = new Set(rule.byWeekday ?? []);
                  on ? set.delete(d) : set.add(d);
                  if (set.size) onChange({ ...rule, byWeekday: [...set] });
                }}
              >
                {WD_LETTER[d]}
              </button>
            );
          })}
        </div>
      )}
      <div className="row">
        <span>Ends</span>
        <select
          value={ends}
          onChange={(e) => {
            const v = e.target.value;
            const { until: _u, count: _c, ...rest } = rule;
            if (v === 'never') onChange(rest);
            else if (v === 'until') onChange({ ...rest, until: toDateKey(addDays(new Date(), 30)) });
            else onChange({ ...rest, count: 10 });
          }}
        >
          <option value="never">Never</option>
          <option value="until">On date</option>
          <option value="count">After</option>
        </select>
        {ends === 'until' && (
          <input type="date" value={rule.until} onChange={(e) => e.target.value && onChange({ ...rule, until: e.target.value })} />
        )}
        {ends === 'count' && (
          <>
            <input
              type="number"
              min={1}
              className="num"
              value={rule.count}
              onChange={(e) => onChange({ ...rule, count: Math.max(1, Number(e.target.value) || 1) })}
            />
            <span>times</span>
          </>
        )}
      </div>
    </div>
  );
}
