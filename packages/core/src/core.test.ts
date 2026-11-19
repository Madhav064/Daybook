import { describe, expect, it } from 'vitest';
import { decodeSetup, dueReminders, encodeSetup, expand, parseLocal, Repo, toDateKey, validServerUrl, type Item, type StorageAdapter } from './index';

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
