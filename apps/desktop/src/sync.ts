import { useSyncExternalStore } from 'react';
import { CloudApi, LiveLink, SyncClient, type SyncConfig } from '@daybook/core';
import { onWrite, repo } from './store';
import { onWidgetChange } from './bridge';

const KEY = 'daybook.sync';
const EVERY_MS = 60_000;
/** With a live connection the server tells us about changes, so a slow check-in is enough. */
const EVERY_MS_LIVE = 60 * 60_000;
const AFTER_EDIT_MS = 1_500;

export function loadSyncConfig(): SyncConfig | null {
  try {
    const cfg = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return cfg?.url && cfg?.token ? cfg : null;
  } catch {
    return null;
  }
}

function saveSyncConfig(cfg: SyncConfig | null): void {
  if (cfg) localStorage.setItem(KEY, JSON.stringify(cfg));
  else localStorage.removeItem(KEY);
}

export const sync = new SyncClient(repo, async () => loadSyncConfig());
export const cloud = new CloudApi();
export const live = new LiveLink({
  getConfig: async () => loadSyncConfig(),
  onChange: () => void sync.syncNow(),
  // Removed from another device: the next sync shows "not connected any more".
  onRemoved: () => void sync.syncNow(),
});
// A key the server no longer accepts can't open a live link either; stop retrying.
sync.subscribe(() => sync.unauthorized && live.stop());

/**
 * Switches this laptop to a new sync config (or none). A different account
 * means starting the swap from scratch, so everything here is uploaded to it.
 */
export async function switchSyncConfig(cfg: SyncConfig | null): Promise<void> {
  const prev = loadSyncConfig();
  saveSyncConfig(cfg);
  if (prev?.url !== cfg?.url || prev?.token !== cfg?.token) await sync.resetProgress();
  live.restart();
  await sync.syncNow();
}

/** Main window only: sync on start, when the server says so, after edits, and now and then. */
export function startSyncLoop(): void {
  let timer: number | undefined;
  const soon = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void sync.syncNow(), AFTER_EDIT_MS);
  };
  const stale = (ms: number) => !sync.lastSyncedAt || Date.now() - sync.lastSyncedAt.getTime() > ms;
  onWrite((_items, source) => source === 'local' && soon());
  onWidgetChange(soon);
  window.addEventListener('online', () => {
    live.restart();
    void sync.syncNow();
  });
  window.addEventListener('focus', () => !live.connected && void sync.syncNow());
  window.setInterval(() => stale(live.connected ? EVERY_MS_LIVE : EVERY_MS) && void sync.syncNow(), EVERY_MS);
  live.start();
  void sync.syncNow();
}

let version = 0;
sync.subscribe(() => version++);
export function useSync(): SyncClient {
  useSyncExternalStore(sync.subscribe, () => version);
  return sync;
}
