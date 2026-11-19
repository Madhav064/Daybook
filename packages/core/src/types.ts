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

  /** Tasks only. */
  done?: boolean;
