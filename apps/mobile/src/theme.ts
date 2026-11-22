import { useSyncExternalStore } from 'react';
import { Appearance, useColorScheme } from 'react-native';

// ---- Light / Dark / System choice --------------------------------------------
// Saved with the calendar (see store.ts); applied app-wide via Appearance so
// date pickers and pop-ups match too.

export type ThemePref = 'system' | 'light' | 'dark';
let themePref: ThemePref = 'system';
const themeListeners = new Set<() => void>();

export function getThemePref(): ThemePref {
  return themePref;
}

export function applyThemePref(p: ThemePref): void {
  themePref = p;
  try {
    Appearance.setColorScheme(p === 'system' ? 'unspecified' : p);
  } catch {
    // Not available in this context (e.g. widget background task).
  }
  themeListeners.forEach((fn) => fn());
}

export function useThemePref(): ThemePref {
  return useSyncExternalStore(
    (fn) => {
      themeListeners.add(fn);
      return () => themeListeners.delete(fn);
    },
    () => themePref,
  );
}

type Hex = `#${string}`;
export interface Palette {
  bg: Hex;
  surface: Hex;
  sunken: Hex;
  ink: Hex;
  ink2: Hex;
  ink3: Hex;
  line: Hex;
  line2: Hex;
  accent: Hex;
  accentInk: Hex;
  eventMix: number;
  eventInkMix: number;
}
