import { useSyncExternalStore } from 'react';
import { Appearance, useColorScheme } from 'react-native';

// ---- Light / Dark / System choice --------------------------------------------
// Saved with the calendar (see store.ts); applied app-wide via Appearance so
// date pickers and pop-ups match too.

export type ThemePref = 'system' | 'light' | 'dark';
// First run looks light; System only once the user picks it.
let themePref: ThemePref = 'light';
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

/** Same palette as the desktop app. */
export const palettes: Record<'light' | 'dark', Palette> = {
  light: {
    bg: '#F8F7F4',
    surface: '#FDFCFA',
    sunken: '#F1EFEA',
    ink: '#1B1A17',
    ink2: '#5D5A53',
    ink3: '#9A968D',
    line: '#E9E6DF',
    line2: '#DCD8CF',
    accent: '#C2410C',
    accentInk: '#FFFFFF',
    eventMix: 0.13,
    eventInkMix: 0.62,
  },
  dark: {
    bg: '#131312',
    surface: '#191917',
    sunken: '#1F1F1D',
    ink: '#ECEBE6',
    ink2: '#A8A59D',
    ink3: '#6F6C66',
    line: '#262624',
    line2: '#34332F',
    accent: '#EA6A35',
    accentInk: '#160C06',
    eventMix: 0.24,
    eventInkMix: 0.38,
  },
};


export function useIsDark(): boolean {
  const system = useColorScheme();
  const pref = useThemePref();
  return pref === 'dark' || (pref === 'system' && system === 'dark');
}

export function usePalette(): Palette {
  return useIsDark() ? palettes.dark : palettes.light;
}

export const fonts = {
  serif: 'InstrumentSerif',
  regular: 'Inter',
  medium: 'InterMedium',
  semibold: 'InterSemiBold',
};

/** Blend two #rrggbb colours; t = share of `a`. */
export function mix(a: string, b: string, t: number): `#${string}` {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ch = (shift: number) =>
    Math.round(((pa >> shift) & 255) * t + ((pb >> shift) & 255) * (1 - t));
  const v = (ch(16) << 16) | (ch(8) << 8) | ch(0);
  return `#${v.toString(16).padStart(6, '0')}`;
}

export const eventBg = (color: string, p: Palette) => mix(color, p.surface, p.eventMix);
export const eventInk = (color: string, p: Palette) => mix(color, p.ink, p.eventInkMix);
