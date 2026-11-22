import { useSyncExternalStore } from 'react';
import { Repo, SyncClient, type Item, type SyncConfig } from '@daybook/core';
import { SqliteStorage } from './storage';
import { applyThemePref, type ThemePref } from './theme';

export const repo = new Repo(new SqliteStorage());

let ready: Promise<void> | null = null;
/**
 * Loads the calendar once per JS runtime. The app, the widget and background
 * sync can each be the first to start, so they all go through here.
 */
export function ensureReady(): Promise<void> {
  ready ??= repo.init().then(async () => {
    const t = await repo.getMeta(THEME_KEY);
    if (t === 'light' || t === 'dark') applyThemePref(t);
  });
  return ready;
}

// ---- appearance ----------------------------------------------------------------

const THEME_KEY = 'ui.theme';

export async function saveThemePref(p: ThemePref): Promise<void> {
  applyThemePref(p);
  await repo.setMeta(THEME_KEY, p);
}

export function useRepo(): number {
  return useSyncExternalStore(repo.subscribe, repo.getVersion);
}

// ---- sync ------------------------------------------------------------------

const SYNC_KEY = 'sync.config';

export async function loadSyncConfig(): Promise<SyncConfig | null> {
  try {
    const raw = await repo.getMeta(SYNC_KEY);
    const cfg = raw ? JSON.parse(raw) : null;
    return cfg?.url && cfg?.token ? cfg : null;
  } catch {
    return null;
  }
}

export async function saveSyncConfig(cfg: SyncConfig | null): Promise<void> {
  await repo.setMeta(SYNC_KEY, cfg ? JSON.stringify(cfg) : '');
}

export const sync = new SyncClient(repo, loadSyncConfig);

let syncVersion = 0;
sync.subscribe(() => syncVersion++);
export function useSync(): SyncClient {
  useSyncExternalStore(sync.subscribe, () => syncVersion);
  return sync;
}

// ---- change hooks ------------------------------------------------------------
// After any saved change: refresh reminders and the home-screen widget, and
// push local edits to the server shortly after.

type Listener = (items: Item[], source: 'local' | 'remote') => void;
const listeners = new Set<Listener>();
export function onWrite(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
repo.onWrite = (items, source) => listeners.forEach((fn) => fn(items, source));

// ---- formatting --------------------------------------------------------------

export function fmtTime(d: Date): string {
  const s = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return /[ap]\.?\s?m/i.test(s) ? s.replace(':00', '') : s;
}

export function dayLabel(day: Date, today: Date): string {
  const a = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const b = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const diff = Math.round((a - b) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return day.toLocaleDateString(undefined, { weekday: 'long' });
  return day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
