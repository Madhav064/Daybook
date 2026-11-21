/**
 * Talks between the main window and the desktop widget.
 * Both run their own copy of the calendar on the same SQLite file;
 * after a save, the window that made the change tells the other one.
 */
import { useEffect } from 'react';
import type { Item } from '@daybook/core';
import { isTauri } from './storage';
import { onWrite, repo } from './store';

export const isWidget =
  new URLSearchParams(location.search).has('widget') ||
  (isTauri && (window as any).__TAURI_INTERNALS__?.metadata?.currentWindow?.label === 'widget');

const CHANGED = 'daybook:changed';
const OPEN = 'daybook:open';

export type OpenRequest =
  | { type: 'edit'; id: string; date: string }
  | { type: 'new' }
  | { type: 'day'; date: string };

const widgetChangeListeners = new Set<() => void>();
export function onWidgetChange(fn: () => void): void {
  widgetChangeListeners.add(fn);
}

export async function startBridge(): Promise<void> {
  if (!isTauri) return;
  const { emit, listen } = await import('@tauri-apps/api/event');
  const me = isWidget ? 'widget' : 'main';

  onWrite((items: Item[]) => void emit(CHANGED, { from: me, items }));

  await listen<{ from: string; items: Item[] }>(CHANGED, (e) => {
    if (e.payload.from === me) return;
    // Already saved by the other window: just show it here.
    if (repo.merge(e.payload.items, { persist: false }) && !isWidget) {
      // A change made in the widget still needs to go to the sync server from here.
      for (const fn of widgetChangeListeners) fn();
    }
  });
}

/** Widget → main window: open the app at something. */
export async function requestOpen(req: OpenRequest): Promise<void> {
  if (!isTauri) {
    console.info('open in app', req);
    return;
  }
  const { emit } = await import('@tauri-apps/api/event');
  await emit(OPEN, req);
}

/** Main window: bring itself forward and handle open requests from the widget. */
export function useOpenRequests(handler: (req: OpenRequest) => void): void {
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const off = await listen<OpenRequest>(OPEN, async (e) => {
        const w = getCurrentWindow();
        await w.unminimize();
        await w.show();
        await w.setFocus();
        handler(e.payload);
      });
      if (cancelled) off();
      else unlisten = off;
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [handler]);
}
