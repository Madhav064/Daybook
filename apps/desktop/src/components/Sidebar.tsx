import { useMemo, useState } from 'react';
import {
  addDays,
  addMonths,
  expand,
  parseLocal,
  startOfDay,
  startOfMonth,
  startOfWeek,
  toDateKey,
  type Item,
} from '@daybook/core';
import { Chevron } from '../App';
import { fmtMonth, fmtTime, repo } from '../store';
import { useTheme, type ThemePref } from '../theme';
import { SyncSettings, SyncStatus } from './SyncSettings';

interface Props {
  cursor: Date;
  onPick: (d: Date) => void;
  hidden: Set<string>;
  onToggleCalendar: (id: string) => void;
  onOpen: (id: string, date: string) => void;
}

export function Sidebar({ cursor, onPick, hidden, onToggleCalendar, onOpen }: Props) {
  const [syncOpen, setSyncOpen] = useState(false);
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" aria-hidden />
        Daybook
      </div>
      <MiniMonth cursor={cursor} onPick={onPick} />
      <Tasks onOpen={onOpen} />
      <section className="side-section">
        <h2 className="side-heading">Calendars</h2>
        <ul className="cal-list">
          {repo.calendars.map((c) => (
            <li key={c.id}>
              <label className="cal-row">
                <input
                  type="checkbox"
                  checked={!hidden.has(c.id)}
                  onChange={() => onToggleCalendar(c.id)}
                />
                <span className="cal-swatch" style={{ '--c': c.color } as React.CSSProperties} />
                {c.name}
              </label>
            </li>
          ))}
        </ul>
      </section>
      <div className="sidebar-bottom">
        <SyncStatus onOpen={() => setSyncOpen(true)} />
        <ThemeSwitch />
      </div>
      {syncOpen && <SyncSettings onClose={() => setSyncOpen(false)} />}
    </aside>
  );
}

function ThemeSwitch() {
  const [pref, setPref] = useTheme();
  const options: { value: ThemePref; label: string; icon: React.ReactNode }[] = [
    {
      value: 'system',
      label: 'Match Windows',
      icon: (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <rect x="1.75" y="2.5" width="10.5" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
          <path d="M5 12h4M7 9.5V12" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      value: 'light',
      label: 'Light',
      icon: (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <circle cx="7" cy="7" r="2.6" stroke="currentColor" strokeWidth="1.3" />
          <path
            d="M7 1v1.4M7 11.6V13M1 7h1.4M11.6 7H13M2.75 2.75l1 1M10.25 10.25l1 1M2.75 11.25l1-1M10.25 3.75l1-1"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        </svg>
      ),
    },
    {
      value: 'dark',
      label: 'Dark',
      icon: (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path
            d="M11.8 8.6A5 5 0 0 1 5.4 2.2a5 5 0 1 0 6.4 6.4Z"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
  ];
  return (
    <div className="sidebar-foot">
      <span className="side-heading">Theme</span>
      <div className="segmented sm theme-switch" role="radiogroup" aria-label="Theme">
        {options.map((o) => (
          <button
            key={o.value}
            role="radio"
            aria-checked={pref === o.value}
            aria-label={o.label}
            title={o.label}
            className={pref === o.value ? 'is-active' : ''}
            onClick={() => setPref(o.value)}
          >
            {o.icon}
          </button>
        ))}
      </div>
    </div>
  );
}
