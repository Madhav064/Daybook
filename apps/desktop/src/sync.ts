import { useSyncExternalStore } from 'react';
import { SyncClient, type SyncConfig } from '@daybook/core';
import { onWrite, repo } from './store';
import { onWidgetChange } from './bridge';

const KEY = 'daybook.sync';
const EVERY_MS = 60_000;
const AFTER_EDIT_MS = 1_500;

export function loadSyncConfig(): SyncConfig | null {
  try {
    const cfg = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return cfg?.url && cfg?.token ? cfg : null;
  } catch {
    return null;
  }
}

export function saveSyncConfig(cfg: SyncConfig | null): void {
  if (cfg) localStorage.setItem(KEY, JSON.stringify(cfg));
  else localStorage.removeItem(KEY);
}

export const sync = new SyncClient(repo, async () => loadSyncConfig());

/** Main window only: sync on start, every minute, when back online, and shortly after edits. */
export function startSyncLoop(): void {
  let timer: number | undefined;
  const soon = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void sync.syncNow(), AFTER_EDIT_MS);
  };
  onWrite((_items, source) => source === 'local' && soon());
  onWidgetChange(soon);
  window.addEventListener('online', () => void sync.syncNow());
  window.addEventListener('focus', () => void sync.syncNow());
  window.setInterval(() => void sync.syncNow(), EVERY_MS);
  void sync.syncNow();
}

let version = 0;
sync.subscribe(() => version++);
export function useSync(): SyncClient {
  useSyncExternalStore(sync.subscribe, () => version);
  return sync;
}
