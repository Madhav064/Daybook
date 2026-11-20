import { useSyncExternalStore } from 'react';
import { Repo, type Item } from '@daybook/core';
import { createStorage } from './storage';

export const repo = new Repo(createStorage());

// Everyone who wants to know about saved changes (other window, sync) listens here.
type WriteListener = (items: Item[], source: 'local' | 'remote') => void;
const writeListeners = new Set<WriteListener>();
export function onWrite(fn: WriteListener): () => void {
  writeListeners.add(fn);
  return () => writeListeners.delete(fn);
}
export function emitWrite(items: Item[], source: 'local' | 'remote'): void {
  for (const fn of writeListeners) fn(items, source);
}
repo.onWrite = emitWrite;

/** Re-renders the calling component whenever calendar data changes. */
export function useRepo(): number {
  return useSyncExternalStore(repo.subscribe, repo.getVersion);
}
