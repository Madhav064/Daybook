import { describe, expect, it } from 'vitest';
import { decodeSetup, dueReminders, encodeSetup, expand, isDone, isOverdue, listOccurrence, parseLocal, Repo, toDateKey, validServerUrl, type Item, type StorageAdapter } from './index';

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
