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
  expand,
  Hlc,
  newId,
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
          serverInfo: { name: 'daybook', title: 'Daybook calendar', version: '0.1.0' },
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
    i.kind === 'task' ? `[${i.done ? 'x' : ' '}] ${i.title}` : i.title,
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
