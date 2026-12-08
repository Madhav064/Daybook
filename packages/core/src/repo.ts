import { Hlc, newId } from './hlc';
import type { Calendar, Item } from './types';
import { DEFAULT_CALENDARS, DEFAULT_LEAD_MIN } from './types';
import { localTimeZone, toWallClock } from './dates';
import { detachPatch, donePatch, isDone, occurrenceCopy } from './tasks';

/**
 * Where items are persisted. Each app supplies one:
 *  - desktop (Tauri): SQLite file
 *  - browser dev:     localStorage
 *  - mobile (later):  expo-sqlite
 */
export interface StorageAdapter {
  loadItems(): Promise<Item[]>;
  saveItems(items: Item[]): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
}

type Listener = () => void;

/**
 * In-memory view of all items, backed by a StorageAdapter.
 * The UI reads from it synchronously; writes are stamped with the clock,
 * applied immediately, then persisted in the background.
 */
export class Repo {
  private items = new Map<string, Item>();
  private listeners = new Set<Listener>();
  private version = 0;
  private hlc!: Hlc;
  deviceId = '';
  calendars: Calendar[] = DEFAULT_CALENDARS;

  constructor(private readonly storage: StorageAdapter) {}

  async init(): Promise<void> {
    let deviceId = await this.storage.getMeta('deviceId');
    if (!deviceId) {
      deviceId = newId().slice(0, 8);
      await this.storage.setMeta('deviceId', deviceId);
    }
    this.deviceId = deviceId;
    this.hlc = new Hlc(deviceId);
    for (const item of await this.storage.loadItems()) {
      this.items.set(item.id, item);
      this.hlc.observe(item.hlc);
    }
    this.emit();
  }

  // ---- reading -----------------------------------------------------------

  /** Live (non-deleted) items. */
  all(): Item[] {
    return [...this.items.values()].filter((i) => !i.deleted);
  }

  get(id: string): Item | undefined {
    const i = this.items.get(id);
    return i && !i.deleted ? i : undefined;
  }

  calendar(id: string): Calendar {
    return this.calendars.find((c) => c.id === id) ?? this.calendars[0];
  }

  /** Changes every time data changes; handy for React's useSyncExternalStore. */
  getVersion = () => this.version;

  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  // ---- writing -----------------------------------------------------------

  create(fields: Partial<Item> & Pick<Item, 'kind' | 'title' | 'start'>): Item {
    const item: Item = {
      id: newId(),
      calendarId: this.calendars[0].id,
      end: fields.start,
      allDay: false,
      tz: localTimeZone(),
      // Default: 2 minutes before; all-day tasks remind at 9:00 on the day.
      reminders: fields.kind === 'task' && fields.allDay ? [0] : [DEFAULT_LEAD_MIN],
      createdAt: toWallClock(new Date()),
      deleted: false,
      ...fields,
      hlc: this.hlc.now(),
    };
    if (item.kind === 'task' && item.done == null) item.done = false;
    this.write([item]);
    return item;
  }

  update(id: string, patch: Partial<Item>): Item | undefined {
    const cur = this.items.get(id);
    if (!cur) return;
    const next: Item = { ...cur, ...patch, id, hlc: this.hlc.now() };
    this.write([next]);
    return next;
  }

  /** Delete an item. Deleting a repeating series also deletes the days of it that were edited on their own. */
  remove(id: string): void {
    const cur = this.items.get(id);
    if (!cur) return;
    const stamp = () => this.hlc.now();
    this.write([{ ...cur, deleted: true, hlc: stamp() }, ...this.copiesOf([id]).map((c) => ({ ...c, deleted: true, hlc: stamp() }))]);
  }

  /**
   * Change one day of a repeating item: that date is skipped in the series and
   * a standalone copy (no repeat rule) takes its place, carrying `fields`.
   * For an item that doesn't repeat, such as a day edited before, this is a plain update.
   */
  editOccurrence(id: string, date: string, fields: Partial<Item>): Item | undefined {
    const cur = this.items.get(id);
    if (!cur || cur.deleted) return;
    const { id: _id, rrule: _r, exdates: _e, doneDates: _d, seriesId: _s, originalDate: _o, hlc: _h, ...changes } = fields;
    if (!cur.rrule) return this.update(id, changes);
    const series: Item = { ...cur, ...detachPatch(cur, date), hlc: this.hlc.now() };
    const copy: Item = { ...occurrenceCopy(cur, date), ...changes, rrule: null, hlc: this.hlc.now() };
    this.write([series, copy]);
    return copy;
  }

  /** Live items that are edited days of any of these series. */
  private copiesOf(seriesIds: string[]): Item[] {
    const ids = new Set(seriesIds);
    return [...this.items.values()].filter((i) => !i.deleted && i.seriesId != null && ids.has(i.seriesId));
  }

  /** Remove a single occurrence of a recurring item. */
  skipOccurrence(id: string, date: string): void {
    const cur = this.items.get(id);
    if (!cur) return;
    this.update(id, { exdates: [...new Set([...(cur.exdates ?? []), date])] });
  }

  /** Tick or untick a task. For a repeating task, `date` is the occurrence to toggle. */
  toggleDone(id: string, date?: string): void {
    const cur = this.items.get(id);
    if (cur?.kind !== 'task') return;
    if (cur.rrule && !date) return;
    this.update(id, donePatch(cur, !isDone(cur, date), date));
  }

  // ---- sync --------------------------------------------------------------

  getMeta(key: string): Promise<string | null> {
    return this.storage.getMeta(key);
  }

  setMeta(key: string, value: string): Promise<void> {
    return this.storage.setMeta(key, value);
  }

  /** Items changed after the given clock stamp (for pushing to the server). */
  changedSince(stamp: string): Item[] {
    return [...this.items.values()].filter((i) => i.hlc > stamp);
  }

  /**
   * Merge items from elsewhere: the newer stamp wins.
   * `persist: false` is for changes another window of this app already saved.
   */
  merge(incoming: Item[], opts: { persist?: boolean } = {}): number {
    const persist = opts.persist ?? true;
    const accepted: Item[] = [];
    for (const item of incoming) {
      this.hlc.observe(item.hlc);
      const cur = this.items.get(item.id);
      if (!cur || item.hlc > cur.hlc) accepted.push(item);
    }
    if (accepted.length) this.write(accepted, { persist, broadcast: persist, source: 'remote' });
    // A series deleted elsewhere (maybe by an older app that doesn't know about
    // edited days) takes its edited days with it; those deletes sync back out.
    // With persist off another window of this app has already done this.
    if (persist) {
      const gone = accepted.filter((i) => i.deleted).map((i) => i.id);
      const orphans = [
        ...this.copiesOf(gone),
        ...accepted.filter((i) => !i.deleted && i.seriesId && this.items.get(i.seriesId)?.deleted),
      ];
      const unique = [...new Map(orphans.map((o) => [o.id, this.items.get(o.id)!])).values()];
      if (unique.length) this.write(unique.map((o) => ({ ...o, deleted: true, hlc: this.hlc.now() })));
    }
    return accepted.length;
  }

  /** Called after every change saved here. `source` says whether it was made on this device. */
  onWrite?: (items: Item[], source: 'local' | 'remote') => void;

  private write(
    items: Item[],
    opts: { persist: boolean; broadcast: boolean; source?: 'local' | 'remote' } = { persist: true, broadcast: true },
  ): void {
    for (const i of items) this.items.set(i.id, i);
    this.emit();
    if (!opts.persist) return;
    void this.storage
      .saveItems(items)
      .then(() => opts.broadcast && this.onWrite?.(items, opts.source ?? 'local'))
      .catch((e) => console.error('save failed', e));
  }

  private emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }
}
