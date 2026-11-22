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
