import { describe, expect, it } from 'vitest';
import { addDays, decodeSetup, dueReminders, encodeSetup, expand, isDone, isOverdue, listOccurrence, moveWeekday, occurrenceTimes, occursOn, parseLocal, Repo, shiftSeries, toDateKey, toWallClock, validServerUrl, type Item, type StorageAdapter } from './index';

const base = (over: Partial<Item>): Item => ({
  id: 'x',
  kind: 'event',
  title: 'T',
  calendarId: 'personal',
  start: '2026-01-05T09:00',
  end: '2026-01-05T10:00',
  allDay: false,
  tz: 'UTC',
  reminders: [],
  createdAt: '',
  hlc: '0',
  deleted: false,
  ...over,
});

const dates = (items: Item[], from: string, to: string) =>
  expand(items, parseLocal(from), parseLocal(to)).map((o) => o.date);

describe('recurrence', () => {
  it('single event inside range', () => {
    expect(dates([base({})], '2026-01-01', '2026-02-01')).toEqual(['2026-01-05']);
  });

  it('daily with interval and exdate', () => {
    const it = base({ rrule: { freq: 'daily', interval: 2 }, exdates: ['2026-01-09'] });
    expect(dates([it], '2026-01-05', '2026-01-13')).toEqual(['2026-01-05', '2026-01-07', '2026-01-11']);
  });

  it('weekly on Mon/Wed/Fri', () => {
    const it = base({ rrule: { freq: 'weekly', interval: 1, byWeekday: [1, 3, 5] } });
    expect(dates([it], '2026-01-05', '2026-01-12')).toEqual(['2026-01-05', '2026-01-07', '2026-01-09']);
  });

  it('every 2 weeks, count limit', () => {
    const it = base({ rrule: { freq: 'weekly', interval: 2, count: 3 } });
    expect(dates([it], '2026-01-01', '2026-06-01')).toEqual(['2026-01-05', '2026-01-19', '2026-02-02']);
  });

  it('a weekly rule follows its item to another weekday', () => {
    const mon = parseLocal('2026-01-05');
    const tue = parseLocal('2026-01-06');
    const weekly = { freq: 'weekly', interval: 1, byWeekday: [1] } as const;
    const moved = moveWeekday({ ...weekly, byWeekday: [1] }, mon, tue);
    expect(moved?.byWeekday).toEqual([2]);
    expect(dates([base({ start: '2026-01-06T09:00', end: '2026-01-06T10:00', rrule: moved })], '2026-01-05', '2026-01-15')).toEqual(['2026-01-06', '2026-01-13']);
    // Hand-picked weekdays and other kinds of rule are left alone.
    expect(moveWeekday({ ...weekly, byWeekday: [1, 3] }, mon, tue)?.byWeekday).toEqual([1, 3]);
    expect(moveWeekday({ ...weekly, byWeekday: [4] }, mon, tue)?.byWeekday).toEqual([4]);
    expect(moveWeekday({ freq: 'daily', interval: 1 }, mon, tue)).toEqual({ freq: 'daily', interval: 1 });
    expect(moveWeekday(null, mon, tue)).toBeNull();
  });

  it('monthly clamps day 31', () => {
    const it = base({ start: '2026-01-31T09:00', end: '2026-01-31T10:00', rrule: { freq: 'monthly', interval: 1 } });
    expect(dates([it], '2026-01-01', '2026-04-01')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });

  it('until is inclusive', () => {
    const it = base({ rrule: { freq: 'daily', interval: 1, until: '2026-01-07' } });
    expect(dates([it], '2026-01-01', '2026-02-01')).toEqual(['2026-01-05', '2026-01-06', '2026-01-07']);
  });

  it('old daily series still shows years later', () => {
    const it = base({ start: '2000-01-01T08:00', end: '2000-01-01T08:30', rrule: { freq: 'daily', interval: 1 } });
    expect(dates([it], '2026-03-10', '2026-03-12')).toEqual(['2026-03-10', '2026-03-11']);
  });

  it('lists an occurrence on every day it covers', () => {
    const on = (it: Item) => {
      const occs = expand([it], parseLocal('2026-01-01'), parseLocal('2026-02-01'));
      const days = Array.from({ length: 7 }, (_, i) => addDays(parseLocal('2026-01-05'), i));
      return days.filter((d) => occs.some((o) => occursOn(o, d))).map(toDateKey);
    };
    expect(on(base({ start: '2026-01-09T20:00', end: '2026-01-11T10:00' }))).toEqual(['2026-01-09', '2026-01-10', '2026-01-11']);
    // Ending exactly at midnight does not spill onto the next day.
    expect(on(base({ start: '2026-01-09T20:00', end: '2026-01-10T00:00' }))).toEqual(['2026-01-09']);
    expect(on(base({ start: '2026-01-09', end: '2026-01-11', allDay: true }))).toEqual(['2026-01-09', '2026-01-10']);
    expect(on(base({ kind: 'task', start: '2026-01-09', end: '2026-01-09', allDay: true }))).toEqual(['2026-01-09']);
  });

  it('multi-day all-day event overlaps later days', () => {
    const it = base({ allDay: true, start: '2026-01-05', end: '2026-01-08' });
    expect(dates([it], '2026-01-07', '2026-01-08')).toEqual(['2026-01-05']);
  });
});

describe('reminders', () => {
  it('fires lead-time reminders inside the window only', () => {
    const it = base({ start: '2026-01-05T09:00', end: '2026-01-05T10:00', reminders: [10, 0] });
    const ids = (from: string, to: string) =>
      dueReminders([it], parseLocal(from), parseLocal(to)).map((r) => r.minutesBefore);
    expect(ids('2026-01-05T08:45', '2026-01-05T08:55')).toEqual([10]);
    expect(ids('2026-01-05T08:50', '2026-01-05T09:00')).toEqual([0]);
    expect(ids('2026-01-05T09:00', '2026-01-05T09:30')).toEqual([]);
  });

  it('fires the 9:00 reminder of an all-day task', () => {
    const task = base({ kind: 'task', start: '2026-01-05', end: '2026-01-05', allDay: true, reminders: [0] });
    const event = base({ start: '2026-01-05', end: '2026-01-06', allDay: true, reminders: [0] });
    const at = (item: Item, from: string, to: string) =>
      dueReminders([item], parseLocal(from), parseLocal(to)).map((r) => toWallClock(r.at));
    for (const item of [task, event]) {
      expect(at(item, '2026-01-05T08:59', '2026-01-05T09:00')).toEqual(['2026-01-05T09:00']);
      // The phone schedules a week ahead, starting from whenever it last ran.
      expect(at(item, '2026-01-05T07:45', '2026-01-12T08:00')).toEqual(['2026-01-05T09:00']);
      expect(at(item, '2026-01-05T09:00', '2026-01-05T09:01')).toEqual([]);
    }
  });

  it('skips completed tasks', () => {
    const t = base({ kind: 'task', start: '2026-01-05T09:00', end: '2026-01-05T09:00', reminders: [0], done: true });
    expect(dueReminders([t], parseLocal('2026-01-05T08:00'), parseLocal('2026-01-05T10:00'))).toEqual([]);
  });
});

class MemStore implements StorageAdapter {
  items = new Map<string, Item>();
  meta = new Map<string, string>();
  async loadItems() { return [...this.items.values()]; }
  async saveItems(items: Item[]) { items.forEach((i) => this.items.set(i.id, i)); }
  async getMeta(k: string) { return this.meta.get(k) ?? null; }
  async setMeta(k: string, v: string) { this.meta.set(k, v); }
}

describe('repo sync', () => {
  it('newer edit wins in both directions', async () => {
    const a = new Repo(new MemStore());
    const b = new Repo(new MemStore());
    await a.init();
    await b.init();

    const item = a.create({ kind: 'event', title: 'Gym', start: toDateKey(new Date()) + 'T18:00' });
    b.merge(a.changedSince(''));
    expect(b.get(item.id)?.title).toBe('Gym');

    a.update(item.id, { title: 'Gym (legs)' });
    await new Promise((r) => setTimeout(r, 2));
    b.update(item.id, { title: 'Gym (back)' }); // later edit
    a.merge(b.changedSince(''));
    b.merge(a.changedSince(''));
    expect(a.get(item.id)?.title).toBe('Gym (back)');
    expect(b.get(item.id)?.title).toBe('Gym (back)');

    b.remove(item.id);
    a.merge(b.changedSince(''));
    expect(a.get(item.id)).toBeUndefined();
  });
});

describe('repeating tasks', () => {
  it('ticking one day leaves the other days open', async () => {
    const repo = new Repo(new MemStore());
    await repo.init();
    const t = repo.create({ kind: 'task', title: 'Daily LeetCode question', start: '2026-01-05', end: '2026-01-05', allDay: true, rrule: { freq: 'daily', interval: 1 } });

    repo.toggleDone(t.id, '2026-01-06');
    const occs = expand(repo.all(), parseLocal('2026-01-05'), parseLocal('2026-01-09'));
    expect(occs.filter((o) => isDone(o.item, o.date)).map((o) => o.date)).toEqual(['2026-01-06']);

    repo.toggleDone(t.id, '2026-01-06');
    expect(isDone(repo.get(t.id)!, '2026-01-06')).toBe(false);
  });

  it('ignores a series-wide done flag and never shows as overdue', () => {
    const t = base({ kind: 'task', start: '2026-01-05', end: '2026-01-05', allDay: true, rrule: { freq: 'daily', interval: 1 }, done: true });
    expect(isDone(t, '2026-01-07')).toBe(false);
    expect(isOverdue(t, '2026-02-01')).toBe(false);
    expect(isOverdue(base({ kind: 'task', start: '2026-01-05' }), '2026-02-01')).toBe(true);
  });

  it('task list shows the occurrence for today', () => {
    const t = base({ kind: 'task', start: '2026-01-05', end: '2026-01-05', allDay: true, rrule: { freq: 'daily', interval: 1 } });
    expect(listOccurrence(t, parseLocal('2026-03-10T15:00'))?.date).toBe('2026-03-10');
  });

  it('skips reminders only for the ticked day', () => {
    const t = base({ kind: 'task', start: '2026-01-05T09:00', end: '2026-01-05T09:00', reminders: [0], rrule: { freq: 'daily', interval: 1 }, doneDates: ['2026-01-06'] });
    const due = dueReminders([t], parseLocal('2026-01-05T08:00'), parseLocal('2026-01-07T10:00'));
    expect(due.map((r) => r.occurrence.date)).toEqual(['2026-01-05', '2026-01-07']);
  });
});

describe('editing one day of a repeating item', () => {
  const week = (repo: Repo) =>
    expand(repo.all(), parseLocal('2026-01-05'), parseLocal('2026-01-10')).map((o) => `${o.date} ${o.item.title} ${o.start.getHours()}`);

  async function setup() {
    const repo = new Repo(new MemStore());
    await repo.init();
    const ev = repo.create({ kind: 'event', title: 'Standup', start: '2026-01-05T09:00', end: '2026-01-05T09:15', rrule: { freq: 'daily', interval: 1 } });
    return { repo, ev };
  }

  it('changes only that day and leaves the others alone', async () => {
    const { repo, ev } = await setup();
    const copy = repo.editOccurrence(ev.id, '2026-01-07', { title: 'Standup (late)', start: '2026-01-07T11:00', end: '2026-01-07T11:15' })!;
    expect(week(repo)).toEqual([
      '2026-01-05 Standup 9',
      '2026-01-06 Standup 9',
      '2026-01-07 Standup (late) 11',
      '2026-01-08 Standup 9',
      '2026-01-09 Standup 9',
    ]);
    expect(copy).toMatchObject({ seriesId: ev.id, originalDate: '2026-01-07', rrule: null });
    expect(repo.get(ev.id)?.exdates).toEqual(['2026-01-07']);

    // Opening the edited day again is a plain edit of the copy.
    repo.editOccurrence(copy.id, '2026-01-07', { title: 'Standup (later)' });
    expect(repo.all()).toHaveLength(2);
    expect(repo.get(copy.id)?.title).toBe('Standup (later)');
  });

  it('keeps the series times when only the title changes', async () => {
    const { repo, ev } = await setup();
    const copy = repo.editOccurrence(ev.id, '2026-01-08', { title: 'Retro' })!;
    expect([copy.start, copy.end]).toEqual(['2026-01-08T09:00', '2026-01-08T09:15']);
    expect(occurrenceTimes(repo.get(ev.id)!, '2026-01-08')).toEqual({ start: '2026-01-08T09:00', end: '2026-01-08T09:15' });
  });

  it('carries over whether a repeating task was done that day', async () => {
    const repo = new Repo(new MemStore());
    await repo.init();
    const t = repo.create({ kind: 'task', title: 'Read', start: '2026-01-05', end: '2026-01-05', allDay: true, rrule: { freq: 'daily', interval: 1 } });
    repo.toggleDone(t.id, '2026-01-06');
    const copy = repo.editOccurrence(t.id, '2026-01-06', { title: 'Read ch. 3' })!;
    expect(copy.done).toBe(true);
    expect(repo.get(t.id)?.doneDates).toEqual([]);
    expect(repo.editOccurrence(t.id, '2026-01-07', { title: 'Read ch. 4' })!.done).toBe(false);
  });

  it('deleting the series deletes its edited days', async () => {
    const { repo, ev } = await setup();
    const copy = repo.editOccurrence(ev.id, '2026-01-07', { title: 'Moved' })!;
    const other = repo.create({ kind: 'event', title: 'Other', start: '2026-01-07T15:00', end: '2026-01-07T16:00' });
    repo.remove(ev.id);
    expect(repo.get(copy.id)).toBeUndefined();
    expect(repo.all().map((i) => i.id)).toEqual([other.id]);
  });

  it('cleans up edited days when a deleted series arrives from sync', async () => {
    const laptop = new Repo(new MemStore());
    await laptop.init();
    const ev = laptop.create({ kind: 'event', title: 'Standup', start: '2026-01-05T09:00', end: '2026-01-05T09:15', rrule: { freq: 'daily', interval: 1 } });
    const copy = laptop.editOccurrence(ev.id, '2026-01-07', { title: 'Moved' })!;

    // An older phone app only knows to mark the series deleted.
    const oldPhone = new Repo(new MemStore());
    await oldPhone.init();
    oldPhone.merge(laptop.changedSince(''));
    await new Promise((r) => setTimeout(r, 2));
    const before = oldPhone.changedSince('').length;
    oldPhone.update(ev.id, { deleted: true });
    expect(oldPhone.changedSince('').filter((i) => !i.deleted)).toHaveLength(before - 1);

    const mark = laptop.changedSince('').reduce((m, i) => (i.hlc > m ? i.hlc : m), '');
    laptop.merge(oldPhone.changedSince(''));
    expect(laptop.get(copy.id)).toBeUndefined();
    // The copy's delete is a new local change, so it goes back out to the phone.
    oldPhone.merge(laptop.changedSince(mark));
    expect(oldPhone.all()).toEqual([]);
  });

  it('two repos stay in step', async () => {
    const a = new Repo(new MemStore());
    const b = new Repo(new MemStore());
    await a.init();
    await b.init();
    const ev = a.create({ kind: 'event', title: 'Standup', start: '2026-01-05T09:00', end: '2026-01-05T09:15', rrule: { freq: 'daily', interval: 1 } });
    b.merge(a.changedSince(''));
    b.editOccurrence(ev.id, '2026-01-06', { title: 'Standup (remote)', start: '2026-01-06T10:00', end: '2026-01-06T10:15' });
    a.merge(b.changedSince(''));
    expect(week(a)).toEqual(week(b));
    expect(week(a)[1]).toBe('2026-01-06 Standup (remote) 10');

    a.remove(ev.id);
    b.merge(a.changedSince(''));
    expect(a.all()).toEqual([]);
    expect(b.all()).toEqual([]);
  });

  it('moving one day of a series with "all" shifts the whole series by the same amount', () => {
    const s = base({ start: '2026-01-05T09:00', end: '2026-01-05T10:00', rrule: { freq: 'weekly', interval: 1, byWeekday: [1, 3] } });
    // The Wednesday 7 Jan occurrence is moved to Thursday 8 Jan, 14:00–15:30.
    expect(shiftSeries(s, '2026-01-07', { start: '2026-01-08T14:00', end: '2026-01-08T15:30', rrule: s.rrule })).toEqual({
      start: '2026-01-06T14:00',
      end: '2026-01-06T15:30',
      rrule: { freq: 'weekly', interval: 1, byWeekday: [2, 4] },
    });
    // Only the time changes: the series keeps its first day.
    expect(shiftSeries(s, '2026-01-07', { start: '2026-01-07T08:00', end: '2026-01-07T08:30' }).start).toBe('2026-01-05T08:00');
  });
});

describe('setup codes', () => {
  const code = encodeSetup({ url: 'https://daybook-sync.example.workers.dev', token: 'abc123' });

  it('decodes a clean code', () => {
    expect(decodeSetup(code)).toEqual({ url: 'https://daybook-sync.example.workers.dev', token: 'abc123' });
  });

  it('finds a code pasted into the middle of an existing address', () => {
    const messy = `https://daybook-sync.example-${code}server.workers.dev`;
    expect(decodeSetup(messy)).toEqual({ url: 'https://daybook-sync.example.workers.dev', token: 'abc123' });
  });

  it('rejects garbage and broken addresses', () => {
    expect(decodeSetup('hello')).toBeNull();
    expect(validServerUrl('https://daybook-sync.daybook-daybook-setup:{"u":"x"}server.workers.dev')).toBe(false);
    expect(validServerUrl('https://daybook-sync.example.workers.dev')).toBe(true);
  });
});
