/**
 * Everything in Daybook is an `Item`: either a calendar event or a task.
 *
 * Times are stored as *wall-clock* strings ("2026-11-29T14:30") plus the IANA
 * zone they were created in, the same way iCalendar does it. That keeps
 * recurring events stable across daylight-saving changes.
 *
 * Every item carries an `hlc` (hybrid logical clock) stamp. When two devices
 * edit the same item offline, the higher stamp wins. Deletes are soft
 * (`deleted: true`) so they can sync too.
 */

export type ItemKind = 'event' | 'task';

export type Freq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Recurrence {
  freq: Freq;
  /** Every N days/weeks/months/years. */
  interval: number;
  /** For weekly rules: 0 = Sunday … 6 = Saturday. */
  byWeekday?: number[];
  /** Last date (inclusive) an occurrence may start on, "YYYY-MM-DD". */
  until?: string;
  /** Stop after this many occurrences. */
  count?: number;
}

export interface Item {
  id: string;
  kind: ItemKind;
  title: string;
  notes?: string;
  calendarId: string;

  /** Event: start. Task: due. "YYYY-MM-DD" when allDay, else "YYYY-MM-DDTHH:mm". */
  start: string;
  /** Event end (exclusive for all-day). Ignored for tasks. */
  end: string;
  allDay: boolean;
  tz: string;

  rrule?: Recurrence | null;
  /** Occurrence dates ("YYYY-MM-DD") removed from a recurring series. */
  exdates?: string[];

  /** Minutes before start to remind. */
  reminders: number[];

  /** One-off tasks only. Repeating tasks use `doneDates`. */
  done?: boolean;
  /** Repeating tasks: occurrence dates ("YYYY-MM-DD") that are ticked off. */
  doneDates?: string[];

  /**
   * Set on a single day of a repeating item that was edited on its own: the
   * series it came from and the date it replaced (that date is in the
   * series' `exdates`). Deleting the series deletes these copies too.
   */
  seriesId?: string;
  originalDate?: string;

  createdAt: string;
  hlc: string;
  deleted: boolean;
}

export interface Calendar {
  id: string;
  name: string;
  color: string;
}

/** One concrete appearance of an item on the calendar. */
export interface Occurrence {
  item: Item;
  /** Unique per occurrence: `${item.id}@${date}`. */
  key: string;
  /** Date the occurrence starts on, "YYYY-MM-DD". */
  date: string;
  start: Date;
  end: Date;
  allDay: boolean;
}

/** Default reminder: this many minutes before an event or timed task. */
export const DEFAULT_LEAD_MIN = 2;

export const DEFAULT_CALENDARS: Calendar[] = [
  { id: 'personal', name: 'Personal', color: '#C2410C' },
  { id: 'work', name: 'Work', color: '#1D4ED8' },
  { id: 'health', name: 'Health', color: '#15803D' },
  { id: 'study', name: 'Study', color: '#7E22CE' },
];
