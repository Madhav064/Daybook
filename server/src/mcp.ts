/**
 * Claude connector (Model Context Protocol, Streamable HTTP, stateless JSON).
 *
 * Claude calls tools like add_event / get_agenda here. Changes are written to
 * the same table the apps sync from, stamped with the hybrid clock, so the
 * laptop and phone pick them up on their next sync.
 *
 * Times are "floating" wall-clock times in the user's time zone, exactly like
 * the apps store them. The Worker runs in UTC, so Date objects here hold the
 * wall-clock values in their UTC fields — consistent with packages/core.
 */
import {
  addDays,
  addMinutes,
  DEFAULT_CALENDARS,
  DEFAULT_LEAD_MIN,
  describeLead,
  describeRecurrence,
  detachPatch,
  donePatch,
  expand,
  Hlc,
  isDone,
  isOverdue,
  newId,
  occurrenceCopy,
  parseLocal,
  toDateKey,
  toWallClock,
  type Freq,
  type Item,
  type Occurrence,
  type Recurrence,
} from '../../packages/core/src/index';
import type { Env } from './index';

const DEVICE = 'claude';
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

// ---------------------------------------------------------------------------
// JSON-RPC / MCP plumbing
// ---------------------------------------------------------------------------

interface RpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: any;
}

export async function handleMcp(req: Request, env: Env): Promise<Response> {
  if (req.method === 'GET') return new Response('Daybook MCP endpoint. Use POST.', { status: 405, headers: { Allow: 'POST' } });
  if (req.method === 'DELETE') return new Response(null, { status: 204 });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  let body: RpcRequest | RpcRequest[];
  try {
    body = await req.json();
  } catch {
    return json(rpcError(null, -32700, 'Parse error'));
  }

  const batch = Array.isArray(body) ? body : [body];
  const replies = [];
  for (const msg of batch) {
    const reply = await dispatch(msg, env);
    if (reply) replies.push(reply);
  }
  // Only notifications: nothing to say.
  if (!replies.length) return new Response(null, { status: 202 });
  return json(Array.isArray(body) ? replies : replies[0]);
}

async function dispatch(msg: RpcRequest, env: Env) {
  const isNotification = msg.id === undefined || msg.id === null;
  try {
    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params?.protocolVersion;
        return rpcResult(msg.id, {
          protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'daybook', title: 'Daybook calendar', version: '0.2.0' },
          instructions:
            "Daybook is the user's personal calendar and task list. Use get_agenda to see what's planned, " +
            'add_event for things at a time, add_task for to-dos, and the update/delete/complete tools with ids ' +
            'from get_agenda or search_items. Dates are YYYY-MM-DD and times are 24-hour HH:mm in the user\'s ' +
            'local time zone; every tool result starts with the current local date and time.',
        });
      }
      case 'ping':
        return rpcResult(msg.id, {});
      case 'tools/list':
        return rpcResult(msg.id, { tools: TOOLS.map(({ run: _run, ...t }) => t) });
      case 'tools/call': {
        const tool = TOOLS.find((t) => t.name === msg.params?.name);
        if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${msg.params?.name}`);
        try {
          const text = await tool.run(msg.params?.arguments ?? {}, env);
          return rpcResult(msg.id, { content: [{ type: 'text', text }] });
        } catch (e) {
          // Tool problems go back to the model so it can fix its call.
          return rpcResult(msg.id, { content: [{ type: 'text', text: `Error: ${(e as Error).message}` }], isError: true });
        }
      }
      default:
        if (isNotification) return null; // e.g. notifications/initialized
        return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
    }
  } catch (e) {
    return isNotification ? null : rpcError(msg.id, -32603, (e as Error).message);
  }
}

const rpcResult = (id: RpcRequest['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: RpcRequest['id'] | null, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------

async function loadAll(env: Env): Promise<Item[]> {
  const { results } = await env.DB.prepare('SELECT data FROM items').all<{ data: string }>();
  return results.map((r) => JSON.parse(r.data) as Item);
}

async function live(env: Env): Promise<Item[]> {
  return (await loadAll(env)).filter((i) => !i.deleted);
}

/** A clock that is guaranteed to stamp newer than anything already stored. */
async function clock(env: Env): Promise<Hlc> {
  const row = await env.DB.prepare('SELECT MAX(hlc) AS m FROM items').first<{ m: string | null }>();
  const h = new Hlc(DEVICE);
  if (row?.m) h.observe(row.m);
  return h;
}

async function save(env: Env, items: Item[]): Promise<void> {
  const upsert = env.DB.prepare(
    `INSERT INTO items (id, hlc, data, seq)
     VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(seq), 0) + 1 FROM items))
     ON CONFLICT(id) DO UPDATE SET
       hlc = excluded.hlc, data = excluded.data,
       seq = (SELECT COALESCE(MAX(seq), 0) + 1 FROM items)
     WHERE excluded.hlc > items.hlc`,
  );
  await env.DB.batch(items.map((i) => upsert.bind(i.id, i.hlc, JSON.stringify(i))));
}

async function findItem(env: Env, idOrPrefix: unknown): Promise<Item> {
  const id = String(idOrPrefix ?? '').trim().toLowerCase();
  if (id.length < 4) throw new Error('Give the item id (at least the first 4 characters) from get_agenda or search_items.');
  const matches = (await live(env)).filter((i) => i.id.toLowerCase().startsWith(id));
  if (!matches.length) throw new Error(`No item with id ${id}. Use search_items to find it.`);
  if (matches.length > 1) throw new Error(`Id ${id} matches several items; use more characters.`);
  return matches[0];
}

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------

function tz(env: Env): string {
  return env.TIMEZONE || 'UTC';
}

/** Current wall-clock time in the user's zone, as a floating Date. */
function nowLocal(env: Env): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz(env),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  return parseLocal(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`);
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const longDate = (d: Date) => `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

function header(env: Env): string {
  const n = nowLocal(env);
  return `Now: ${longDate(n)}, ${hhmm(n)} (${tz(env)}).`;
}

function date(v: unknown, field: string): string {
  const s = String(v ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(parseLocal(s).getTime())) throw new Error(`${field} must be a date like 2026-12-04.`);
  return s;
}

function time(v: unknown, field: string): string {
  const m = String(v ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`${field} must be a 24-hour time like 09:30 or 16:00.`);
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function calendarId(name: unknown): string {
  if (name === undefined || name === null || name === '') return DEFAULT_CALENDARS[0].id;
  const n = String(name).trim().toLowerCase();
  const c = DEFAULT_CALENDARS.find((c) => c.id === n || c.name.toLowerCase() === n);
  if (!c) throw new Error(`Unknown calendar "${name}". Choose one of: ${DEFAULT_CALENDARS.map((c) => c.name).join(', ')}.`);
  return c.id;
}

const calendarName = (id: string) => DEFAULT_CALENDARS.find((c) => c.id === id)?.name ?? id;

function reminders(v: unknown, fallback: number[]): number[] {
  if (v === undefined || v === null) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < -1 || n > 10080) throw new Error('reminder_minutes_before must be minutes (0 = at the time, -1 = no reminder).');
  return n < 0 ? [] : [Math.round(n)];
}

function recurrence(v: any, start: Date): Recurrence | null {
  if (!v) return null;
  const freq = String(v.frequency ?? '').toLowerCase() as Freq;
  if (!['daily', 'weekly', 'monthly', 'yearly'].includes(freq)) throw new Error('repeat.frequency must be daily, weekly, monthly or yearly.');
  const rule: Recurrence = { freq, interval: Math.max(1, Math.round(Number(v.interval) || 1)) };
  if (freq === 'weekly') {
    const days: number[] = Array.isArray(v.weekdays) && v.weekdays.length
      ? v.weekdays.map((d: unknown) => {
          const i = WEEKDAYS.findIndex((w) => w.toLowerCase().startsWith(String(d).toLowerCase().slice(0, 3)));
          if (i < 0) throw new Error(`Unknown weekday "${d}".`);
          return i;
        })
      : [start.getDay()];
    rule.byWeekday = [...new Set(days)];
  }
  if (v.until) rule.until = date(v.until, 'repeat.until');
  if (v.count) rule.count = Math.max(1, Math.round(Number(v.count)));
  return rule;
}

function describeOcc(o: Occurrence): string {
  const i = o.item;
  const when = i.kind === 'task'
    ? o.allDay ? 'any time' : `due ${hhmm(o.start)}`
    : o.allDay ? 'all day' : `${hhmm(o.start)}–${hhmm(o.end)}`;
  const bits = [
    i.kind === 'task' ? `[${isDone(i, o.date) ? 'x' : ' '}] ${i.title}` : i.title,
    when,
    calendarName(i.calendarId),
    i.rrule ? describeRecurrence(i.rrule, parseLocal(i.start)).toLowerCase() : '',
    `id ${i.id.slice(0, 8)}`,
  ];
  return '- ' + bits.filter(Boolean).join(' · ') + (i.notes ? `\n  notes: ${i.notes}` : '');
}

function summary(i: Item): string {
  const s = parseLocal(i.start);
  const e = parseLocal(i.end || i.start);
  const when = i.kind === 'task'
    ? `due ${longDate(s)}${i.allDay ? '' : ` at ${hhmm(s)}`}`
    : i.allDay
      ? `${longDate(s)}${toDateKey(addDays(e, -1)) !== toDateKey(s) ? ` to ${longDate(addDays(e, -1))}` : ''}, all day`
      : `${longDate(s)}, ${hhmm(s)}–${hhmm(e)}`;
  const rem = i.reminders.length ? `reminder ${describeLead(i.reminders[0]).toLowerCase()}` : 'no reminder';
  const rep = i.rrule ? `, ${describeRecurrence(i.rrule, s).toLowerCase()}` : '';
  return `"${i.title}" (${i.kind}) — ${when}${rep} — ${calendarName(i.calendarId)} calendar, ${rem}. id ${i.id.slice(0, 8)}`;
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  run: (args: any, env: Env) => Promise<string>;
}

const CAL_PROP = {
  type: 'string',
  enum: DEFAULT_CALENDARS.map((c) => c.name),
  description: 'Which calendar (colour). Default Personal.',
};
const REMINDER_PROP = {
  type: 'integer',
  description: 'Minutes before to remind (0 = at the time, -1 = none). Default 2 (two minutes before); all-day items default to none for events, 09:00 for tasks.',
};
const REPEAT_PROP = {
  type: 'object',
  description: 'Make it repeat.',
  properties: {
    frequency: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
    interval: { type: 'integer', description: 'Every N days/weeks/… Default 1.' },
    weekdays: { type: 'array', items: { type: 'string' }, description: 'For weekly: e.g. ["Monday","Wednesday"].' },
    until: { type: 'string', description: 'Last date YYYY-MM-DD (inclusive).' },
    count: { type: 'integer', description: 'Number of times.' },
  },
  required: ['frequency'],
};

const TOOLS: Tool[] = [
  {
    name: 'get_agenda',
    title: 'Get agenda',
    description: "Show events and tasks for a range of days (default: today and the next 6 days). Includes overdue tasks when the range starts today. Use this to answer 'what's on my calendar' and to get item ids.",
    inputSchema: {
      type: 'object',
      properties: {
        start_date: { type: 'string', description: 'YYYY-MM-DD. Default today.' },
        days: { type: 'integer', description: 'How many days, 1–62. Default 7.' },
      },
    },
    annotations: { readOnlyHint: true },
    run: async (a, env) => {
      const today = toDateKey(nowLocal(env));
      const start = a.start_date ? date(a.start_date, 'start_date') : today;
      const days = Math.min(62, Math.max(1, Math.round(Number(a.days) || 7)));
      const from = parseLocal(start);
      const to = addDays(from, days);
      const items = await live(env);
      const occs = expand(items, from, to);
      const lines = [header(env), `Agenda ${longDate(from)} → ${longDate(addDays(to, -1))}:`];
      if (start === today) {
        const overdue = items.filter((i) => isOverdue(i, today));
        if (overdue.length) {
          lines.push('', 'Overdue tasks:');
          for (const i of overdue) lines.push(`- [ ] ${i.title} · was due ${i.start.slice(0, 10)} · id ${i.id.slice(0, 8)}`);
        }
      }
      for (let d = 0; d < days; d++) {
        const day = addDays(from, d);
        const key = toDateKey(day);
        const next = addDays(day, 1);
        const list = occs.filter((o) => (o.allDay && o.item.kind === 'event' ? o.start < next && o.end > day : o.date === key));
        if (!list.length) continue;
        lines.push('', `${longDate(day)}:`, ...list.map(describeOcc));
      }
      if (lines.length === 2) lines.push('Nothing planned.');
      return lines.join('\n');
    },
  },
  {
    name: 'add_event',
    title: 'Add event',
    description: 'Add a calendar event. Give start_time for a timed event (with end_time or duration_minutes, default 60), or all_day. Optionally make it repeat.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD (start date).' },
        start_time: { type: 'string', description: '24-hour HH:mm, e.g. 16:00.' },
        end_time: { type: 'string', description: '24-hour HH:mm. If earlier than start, it ends the next day.' },
        duration_minutes: { type: 'integer', description: 'Used when end_time is not given. Default 60.' },
        all_day: { type: 'boolean', description: 'All-day event (ignore times).' },
        end_date: { type: 'string', description: 'For multi-day all-day events: last day YYYY-MM-DD (inclusive).' },
        calendar: CAL_PROP,
        notes: { type: 'string' },
        reminder_minutes_before: REMINDER_PROP,
        repeat: REPEAT_PROP,
      },
      required: ['title', 'date'],
    },
    run: async (a, env) => {
      const title = String(a.title ?? '').trim();
      if (!title) throw new Error('title is required.');
      const day = date(a.date, 'date');
      const allDay = !!a.all_day || !a.start_time;
      let start: string;
      let end: string;
      if (allDay) {
        const last = a.end_date ? date(a.end_date, 'end_date') : day;
        if (last < day) throw new Error('end_date is before date.');
        start = day;
        end = toDateKey(addDays(parseLocal(last), 1));
      } else {
        const s = parseLocal(`${day}T${time(a.start_time, 'start_time')}`);
        let e: Date;
        if (a.end_time) {
          e = parseLocal(`${day}T${time(a.end_time, 'end_time')}`);
          if (e <= s) e = addDays(e, 1);
        } else {
          const mins = Math.round(Number(a.duration_minutes) || 60);
          if (mins <= 0 || mins > 7 * 1440) throw new Error('duration_minutes must be between 1 and 10080.');
          e = addMinutes(s, mins);
        }
        start = toWallClock(s);
        end = toWallClock(e);
      }
      const h = await clock(env);
      const item: Item = {
        id: newId(),
        kind: 'event',
        title,
        notes: a.notes ? String(a.notes) : undefined,
        calendarId: calendarId(a.calendar),
        start,
        end,
        allDay,
        tz: tz(env),
        rrule: recurrence(a.repeat, parseLocal(start)),
        reminders: reminders(a.reminder_minutes_before, allDay ? [] : [DEFAULT_LEAD_MIN]),
        createdAt: toWallClock(nowLocal(env)),
        hlc: h.now(),
        deleted: false,
      };
      await save(env, [item]);
      return `${header(env)}\nAdded ${summary(item)}`;
    },
  },
  {
    name: 'add_task',
    title: 'Add task',
    description: 'Add a to-do. Without a due date it is due today. Give due_time to be reminded at a specific time.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        due_date: { type: 'string', description: 'YYYY-MM-DD. Default today.' },
        due_time: { type: 'string', description: '24-hour HH:mm (optional).' },
        calendar: CAL_PROP,
        notes: { type: 'string' },
        reminder_minutes_before: REMINDER_PROP,
      },
      required: ['title'],
    },
    run: async (a, env) => {
      const title = String(a.title ?? '').trim();
      if (!title) throw new Error('title is required.');
      const day = a.due_date ? date(a.due_date, 'due_date') : toDateKey(nowLocal(env));
      const allDay = !a.due_time;
      const start = allDay ? day : `${day}T${time(a.due_time, 'due_time')}`;
      const h = await clock(env);
      const item: Item = {
        id: newId(),
        kind: 'task',
        title,
        notes: a.notes ? String(a.notes) : undefined,
        calendarId: calendarId(a.calendar),
        start,
        end: start,
        allDay,
        tz: tz(env),
        reminders: reminders(a.reminder_minutes_before, allDay ? [0] : [DEFAULT_LEAD_MIN]),
        done: false,
        createdAt: toWallClock(nowLocal(env)),
        hlc: h.now(),
        deleted: false,
      };
      await save(env, [item]);
      return `${header(env)}\nAdded ${summary(item)}`;
    },
  },
  {
    name: 'update_item',
    title: 'Update event or task',
    description: 'Change an existing event or task (id from get_agenda/search_items). Only the fields you pass change. Moving the start keeps the same length unless end_time is given. For a repeating event or task, pass only_date to change just that one day (it becomes its own item with a new id; the rest of the series stays); without only_date the whole series changes.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Item id (first 8 characters are enough).' },
        only_date: { type: 'string', description: 'YYYY-MM-DD of the single occurrence to change (repeating items). date then moves just that day.' },
        title: { type: 'string' },
        date: { type: 'string', description: 'New date YYYY-MM-DD.' },
        start_time: { type: 'string', description: 'New start/due time HH:mm.' },
        end_time: { type: 'string', description: 'New end time HH:mm (events).' },
        all_day: { type: 'boolean' },
        calendar: CAL_PROP,
        notes: { type: 'string' },
        reminder_minutes_before: REMINDER_PROP,
        repeat: { ...REPEAT_PROP, description: 'New repeat rule, or {"frequency":"none"} to stop repeating.' },
      },
      required: ['id'],
    },
    run: async (a, env) => {
      const found = await findItem(env, a.id);
      // One day of a series: edit a standalone copy of that day and skip the day in the series.
      const day1 = a.only_date && found.rrule ? date(a.only_date, 'only_date') : null;
      if (day1 && a.repeat !== undefined) throw new Error('repeat changes the whole series; leave out only_date to change it.');
      const cur = day1 ? occurrenceCopy(found, day1) : found;
      const next: Item = { ...cur };
      if (a.title !== undefined) next.title = String(a.title).trim() || cur.title;
      if (a.notes !== undefined) next.notes = String(a.notes) || undefined;
      if (a.calendar !== undefined) next.calendarId = calendarId(a.calendar);
      if (a.reminder_minutes_before !== undefined) next.reminders = reminders(a.reminder_minutes_before, cur.reminders);

      const oldStart = parseLocal(cur.start);
      const oldEnd = parseLocal(cur.end || cur.start);
      const length = oldEnd.getTime() - oldStart.getTime();
      const day = a.date !== undefined ? date(a.date, 'date') : cur.start.slice(0, 10);
      const allDay = a.all_day !== undefined ? !!a.all_day : a.start_time ? false : cur.allDay;

      if (cur.kind === 'task') {
        const t = a.start_time ? time(a.start_time, 'start_time') : cur.allDay ? null : cur.start.slice(11, 16);
        next.allDay = allDay || !t;
        next.start = next.allDay ? day : `${day}T${t}`;
        next.end = next.start;
      } else if (allDay) {
        const span = Math.max(1, Math.round(length / 86_400_000));
        next.allDay = true;
        next.start = day;
        next.end = toDateKey(addDays(parseLocal(day), cur.allDay ? span : 1));
      } else {
        const t = a.start_time ? time(a.start_time, 'start_time') : cur.allDay ? '09:00' : cur.start.slice(11, 16);
        const s = parseLocal(`${day}T${t}`);
        let e: Date;
        if (a.end_time) {
          e = parseLocal(`${day}T${time(a.end_time, 'end_time')}`);
          if (e <= s) e = addDays(e, 1);
        } else e = new Date(s.getTime() + (cur.allDay ? 3_600_000 : length || 3_600_000));
        next.allDay = false;
        next.start = toWallClock(s);
        next.end = toWallClock(e);
      }
      if (a.repeat !== undefined) {
        next.rrule = String(a.repeat?.frequency ?? '').toLowerCase() === 'none' ? null : recurrence(a.repeat, parseLocal(next.start));
      }
      const h = await clock(env);
      next.hlc = h.now();
      if (day1) {
        await save(env, [{ ...found, ...detachPatch(found, day1), hlc: h.now() }, next]);
        return `${header(env)}\nChanged only the ${longDate(parseLocal(day1))} occurrence; the rest of the series stays. Now ${summary(next)}`;
      }
      await save(env, [next]);
      return `${header(env)}\nUpdated ${summary(next)}`;
    },
  },
  {
    name: 'complete_task',
    title: 'Complete task',
    description: 'Tick off a task (or untick it with done=false). A repeating task is ticked off one day at a time: pass date, or it defaults to today.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        done: { type: 'boolean', description: 'Default true.' },
        date: { type: 'string', description: 'YYYY-MM-DD of the occurrence, for repeating tasks. Default today.' },
      },
      required: ['id'],
    },
    run: async (a, env) => {
      const cur = await findItem(env, a.id);
      if (cur.kind !== 'task') throw new Error(`"${cur.title}" is an event, not a task.`);
      const done = a.done === undefined ? true : !!a.done;
      const day = cur.rrule ? (a.date ? date(a.date, 'date') : toDateKey(nowLocal(env))) : undefined;
      const next: Item = { ...cur, ...donePatch(cur, done, day), hlc: (await clock(env)).now() };
      await save(env, [next]);
      const when = day ? ` for ${longDate(parseLocal(day))}` : '';
      return `${header(env)}\n${done ? 'Completed' : 'Reopened'} "${next.title}"${when}.`;
    },
  },
  {
    name: 'delete_item',
    title: 'Delete event or task',
    description: 'Delete an event or task. For a repeating event, pass only_date to remove just that one occurrence; otherwise the whole series is deleted, including any days of it that were changed on their own.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        only_date: { type: 'string', description: 'YYYY-MM-DD of the single occurrence to remove (repeating events).' },
      },
      required: ['id'],
    },
    annotations: { destructiveHint: true },
    run: async (a, env) => {
      const cur = await findItem(env, a.id);
      const h = await clock(env);
      if (a.only_date && cur.rrule) {
        const d = date(a.only_date, 'only_date');
        const next: Item = { ...cur, exdates: [...new Set([...(cur.exdates ?? []), d])], hlc: h.now() };
        await save(env, [next]);
        return `${header(env)}\nRemoved the ${longDate(parseLocal(d))} occurrence of "${cur.title}". The rest of the series stays.`;
      }
      // A whole series goes together with the days of it that were edited on their own.
      const copies = (await live(env)).filter((i) => i.seriesId === cur.id);
      await save(env, [cur, ...copies].map((i) => ({ ...i, deleted: true, hlc: h.now() })));
      return `${header(env)}\nDeleted "${cur.title}"${cur.rrule ? ' (whole series)' : ''}.`;
    },
  },
  {
    name: 'search_items',
    title: 'Search',
    description: 'Find events and tasks whose title or notes contain the text. Returns ids for update/delete.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        include_done: { type: 'boolean', description: 'Include completed tasks. Default false.' },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true },
    run: async (a, env) => {
      const q = String(a.query ?? '').trim().toLowerCase();
      if (!q) throw new Error('query is required.');
      const found = (await live(env))
        .filter((i) => (a.include_done || i.rrule || !isDone(i)))
        .filter((i) => i.title.toLowerCase().includes(q) || (i.notes ?? '').toLowerCase().includes(q))
        .sort((x, y) => x.start.localeCompare(y.start))
        .slice(0, 25);
      if (!found.length) return `${header(env)}\nNothing matches "${a.query}".`;
      return [header(env), `Matches for "${a.query}":`, ...found.map((i) => `- ${summary(i)}`)].join('\n');
    },
  },
  {
    name: 'find_free_time',
    title: 'Find free time',
    description: 'Find free slots of at least duration_minutes on a day, between from_time and to_time (default 09:00–21:00), avoiding timed events.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD.' },
        duration_minutes: { type: 'integer', description: 'Default 60.' },
        from_time: { type: 'string', description: 'HH:mm, default 09:00.' },
        to_time: { type: 'string', description: 'HH:mm, default 21:00.' },
      },
      required: ['date'],
    },
    annotations: { readOnlyHint: true },
    run: async (a, env) => {
      const day = date(a.date, 'date');
      const need = Math.max(5, Math.round(Number(a.duration_minutes) || 60)) * 60_000;
      let from = parseLocal(`${day}T${a.from_time ? time(a.from_time, 'from_time') : '09:00'}`);
      const to = parseLocal(`${day}T${a.to_time ? time(a.to_time, 'to_time') : '21:00'}`);
      const now = nowLocal(env);
      if (toDateKey(now) === day && now > from) from = new Date(Math.ceil(now.getTime() / 900_000) * 900_000);
      const busy = expand(await live(env), parseLocal(day), addDays(parseLocal(day), 1))
        .filter((o) => !o.allDay && o.item.kind === 'event')
        .map((o) => [o.start.getTime(), o.end.getTime()] as const)
        .sort((x, y) => x[0] - y[0]);
      const free: string[] = [];
      let cursor = from.getTime();
      for (const [s, e] of busy) {
        if (s - cursor >= need && s > cursor) free.push(`${hhmm(new Date(cursor))}–${hhmm(new Date(Math.min(s, to.getTime())))}`);
        cursor = Math.max(cursor, e);
        if (cursor >= to.getTime()) break;
      }
      if (to.getTime() - cursor >= need) free.push(`${hhmm(new Date(cursor))}–${hhmm(to)}`);
      return `${header(env)}\nFree on ${longDate(parseLocal(day))}: ${free.length ? free.join(', ') : 'no slot that long'}.`;
    },
  },
];
