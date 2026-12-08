import { useEffect, useState } from 'react';
import { isTauri } from './storage';

export type ThemePref = 'system' | 'light' | 'dark';

const KEY = 'daybook.theme';
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

export function getThemePref(): ThemePref {
  const v = localStorage.getItem(KEY);
  // First run looks light; System only once the user picks it.
  return v === 'system' || v === 'dark' ? v : 'light';
}

function apply(pref: ThemePref) {
  const dark = pref === 'dark' || (pref === 'system' && systemDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

/** Re-apply when another window (the widget or the app) changes the theme. */
window.addEventListener('storage', (e) => {
  if (e.key === KEY) apply(getThemePref());
});

/** Current preference plus a setter that applies and remembers it. */
export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState<ThemePref>(getThemePref);

  useEffect(() => {
    localStorage.setItem(KEY, pref);
    apply(pref);
    if (isTauri) {
      // Match the native title bar too. `null` hands control back to Windows.
      void import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
        getCurrentWindow()
          .setTheme(pref === 'system' ? null : pref)
          .catch(() => {}),
      );
    }
    if (pref !== 'system') return;
    const onChange = () => apply('system');
    systemDark.addEventListener('change', onChange);
    return () => systemDark.removeEventListener('change', onChange);
  }, [pref]);

  return [pref, setPref];
}
