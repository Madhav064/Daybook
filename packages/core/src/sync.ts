import type { Item } from './types';
import type { Repo } from './repo';

export interface SyncConfig {
  /** e.g. https://daybook-sync.<you>.workers.dev */
  url: string;
  token: string;
}

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'offline' | 'error';

interface SyncResponse {
  cursor: number;
  items: Item[];
  more: boolean;
}

const CURSOR_KEY = 'sync.cursor';
const PUSHED_KEY = 'sync.lastPushed';

/**
 * Swaps changes with the sync server. Safe to call as often as you like:
 * overlapping calls are folded into one follow-up run, and failures just leave
 * everything local until the next try. There is no "sync error" for the user
 * to deal with, only "not synced yet".
 */
export class SyncClient {
  status: SyncStatus = 'off';
  lastSyncedAt: Date | null = null;
  lastError = '';
  /** The server said this device's key is no longer valid (removed, or the account was deleted). */
  unauthorized = false;
  private running = false;
  /** Bumped by resetProgress, so a sync that started before a switch doesn't write over it. */
  private generation = 0;
  private again = false;
  private listeners = new Set<() => void>();

  constructor(
    private readonly repo: Repo,
    private readonly getConfig: () => Promise<SyncConfig | null>,
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private set(status: SyncStatus, error = '') {
    this.status = status;
    this.lastError = error;
    for (const fn of this.listeners) fn();
  }

  /** Forget what was sent and received, so the next sync swaps everything (after switching accounts). */
  async resetProgress(): Promise<void> {
    this.generation++;
    this.unauthorized = false;
    await this.repo.setMeta(CURSOR_KEY, '0');
    await this.repo.setMeta(PUSHED_KEY, '');
  }

  async syncNow(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    const cfg = await this.getConfig();
    if (!cfg?.url || !cfg.token) {
      this.unauthorized = false;
      return this.set('off');
    }
    if (!validServerUrl(cfg.url)) return this.set('error', 'Server address looks wrong');

    this.running = true;
    const gen = this.generation;
    this.set('syncing');
    try {
      let since = Number((await this.repo.getMeta(CURSOR_KEY)) ?? 0);
      const lastPushed = (await this.repo.getMeta(PUSHED_KEY)) ?? '';
      let changes = this.repo.changedSince(lastPushed);
      const pushedUpTo = changes.reduce((m, i) => (i.hlc > m ? i.hlc : m), lastPushed);

      for (let page = 0; page < 100; page++) {
        let res: Response;
        try {
          res = await this.fetchImpl(`${cfg.url.trim().replace(/\/+$/, '')}/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token.trim()}` },
            body: JSON.stringify({ since, changes, timezone: localTimezone() }),
          });
        } catch {
          // Only a failed request counts as "offline".
          throw new SyncError('offline', 'No connection');
        }
        if (res.status === 401) {
          this.unauthorized = true;
          throw new SyncError('error', 'Not connected any more · set up sync again');
        }
        if (!res.ok) throw new SyncError('error', `Server said ${res.status}`);
        const data = (await res.json()) as SyncResponse;
        this.repo.merge(data.items);
        // Switched to another account meanwhile: keep what came in, but don't record
        // this server's progress over the reset. The follow-up run starts afresh.
        if (gen !== this.generation) {
          this.again = true;
          break;
        }
        since = data.cursor;
        changes = []; // pushed with the first page
        await this.repo.setMeta(CURSOR_KEY, String(since));
        if (page === 0) await this.repo.setMeta(PUSHED_KEY, pushedUpTo);
        if (!data.more) break;
      }
      this.unauthorized = false;
      this.lastSyncedAt = new Date();
      this.set('idle');
    } catch (e) {
      if (e instanceof SyncError) this.set(e.status, e.message);
      else this.set('error', `Sync problem: ${e instanceof Error ? e.message : String(e)}`.slice(0, 120));
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        void this.syncNow();
      }
    }
  }
}

// ---- pairing -------------------------------------------------------------
// Older apps paired with a "setup code" bundling the server address and one
// shared key. New servers use one-time pairing codes instead (see cloud.ts).

const SETUP_PREFIX = 'daybook-setup:';

export function encodeSetup(cfg: SyncConfig): string {
  return SETUP_PREFIX + JSON.stringify({ u: cfg.url, k: cfg.token });
}

/** Finds a setup code anywhere in the text (e.g. pasted into a box that already had something in it). */
export function decodeSetup(text: string): SyncConfig | null {
  const i = text.indexOf(SETUP_PREFIX);
  if (i < 0) return null;
  const rest = text.slice(i + SETUP_PREFIX.length);
  const end = rest.indexOf('}');
  if (end < 0) return null;
  try {
    const { u, k } = JSON.parse(rest.slice(0, end + 1));
    return typeof u === 'string' && typeof k === 'string' && validServerUrl(u) && k ? { url: u, token: k } : null;
  } catch {
    return null;
  }
}

/** The device's IANA time zone, e.g. "Asia/Kolkata" (so Claude uses your local time). */
export function localTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** True for a plain http(s) address like https://daybook-sync.you.workers.dev */
export function validServerUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname && !/[{}"\s]/.test(url.trim());
  } catch {
    return false;
  }
}


class SyncError extends Error {
  constructor(
    readonly status: SyncStatus,
    message: string,
  ) {
    super(message);
  }
}
