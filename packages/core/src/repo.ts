import { Hlc, newId } from './hlc';
import type { Calendar, Item } from './types';
import { DEFAULT_CALENDARS, DEFAULT_LEAD_MIN } from './types';
import { localTimeZone, toWallClock } from './dates';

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
