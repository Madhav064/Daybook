/**
 * Claude connector end-to-end, against a running server:
 *   SYNC_URL=http://localhost:8787 npx vitest run mcp.e2e
 * (creates a fresh account and connector link, or uses MCP_URL + SYNC_TOKEN)
 * Plays Claude (MCP calls) and a phone (Repo + SyncClient) at the same time.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_LEAD_MIN, Repo, SyncClient, type Item, type StorageAdapter } from './index';

let MCP = process.env.MCP_URL;
const SYNC = process.env.SYNC_URL;
let TOKEN = process.env.SYNC_TOKEN ?? '';

beforeAll(async () => {
  if (!SYNC || (MCP && TOKEN)) return;
  const res = await fetch(`${SYNC}/v1/accounts`, { method: 'POST', body: JSON.stringify({ deviceName: 'mcp e2e', timezone: 'Asia/Kolkata' }) });
  TOKEN = ((await res.json()) as { token: string }).token;
  const link = await fetch(`${SYNC}/v1/claude`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } });
  MCP = ((await link.json()) as { url: string }).url;
});

let rpcId = 0;
async function rpc(method: string, params?: unknown) {
  const res = await fetch(MCP!, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as any;
}
async function call(name: string, args: Record<string, unknown>) {
  const r = await rpc('tools/call', { name, arguments: args });
  return { text: r.result.content[0].text as string, isError: !!r.result.isError };
}
const idIn = (text: string) => text.match(/id ([0-9a-f]{8})/)![1];

class MemStore implements StorageAdapter {
  items = new Map<string, Item>();
  meta = new Map<string, string>();
  async loadItems() { return [...this.items.values()]; }
  async saveItems(items: Item[]) { items.forEach((i) => this.items.set(i.id, i)); }
  async getMeta(k: string) { return this.meta.get(k) ?? null; }
  async setMeta(k: string, v: string) { this.meta.set(k, v); }
}

describe.skipIf(!SYNC)('Claude connector', () => {
  it('speaks MCP: initialize, notifications, tools/list', async () => {
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.result.protocolVersion).toBe('2025-06-18');
    expect(init.result.capabilities.tools).toBeTruthy();

    const note = await fetch(MCP!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(note.status).toBe(202);

    const list = await rpc('tools/list');
    const names = list.result.tools.map((t: any) => t.name);
    expect(names).toEqual(expect.arrayContaining(['get_agenda', 'add_event', 'add_task', 'update_item', 'delete_item', 'complete_task', 'search_items', 'find_free_time']));
  });

  it('rejects a wrong connector link', async () => {
    const res = await fetch(MCP!.replace(/[^/]+$/, 'wrong-secret'), { method: 'POST', body: '{}' });
    expect(res.status).toBe(404);
  });

  it('Claude adds/edits/deletes and the phone sees each change after syncing', async () => {
    const phone = new Repo(new MemStore());
    await phone.init();
    const sync = new SyncClient(phone, async () => ({ url: SYNC!, token: TOKEN }));
    const tag = Math.random().toString(36).slice(2, 7);

    // "Add dentist on 4 December at 4pm for 45 minutes"
    const added = await call('add_event', { title: `Dentist ${tag}`, date: '2026-12-04', start_time: '16:00', duration_minutes: 45, calendar: 'Health' });
    expect(added.isError).toBe(false);
    expect(added.text).toContain('16:00–16:45');
    const id = idIn(added.text);

    await sync.syncNow();
    const onPhone = phone.all().find((i) => i.id.startsWith(id))!;
    expect(onPhone.title).toBe(`Dentist ${tag}`);
    expect(onPhone.start).toBe('2026-12-04T16:00');
    expect(onPhone.calendarId).toBe('health');
    expect(onPhone.reminders).toEqual([DEFAULT_LEAD_MIN]);

    // Agenda and search show it
    expect((await call('get_agenda', { start_date: '2026-12-04', days: 1 })).text).toContain(`Dentist ${tag}`);
    expect((await call('search_items', { query: tag })).text).toContain(id);

    // "Move it to 5pm" keeps the 45 minutes
    const moved = await call('update_item', { id, start_time: '17:00' });
    expect(moved.text).toContain('17:00–17:45');
    await sync.syncNow();
    expect(phone.get(onPhone.id)!.start).toBe('2026-12-04T17:00');

    // A task, ticked off from Claude
    const task = await call('add_task', { title: `Buy milk ${tag}`, due_date: '2026-12-04' });
    const taskId = idIn(task.text);
    await call('complete_task', { id: taskId });
    await sync.syncNow();
    expect(phone.all().find((i) => i.id.startsWith(taskId))!.done).toBe(true);

    // Free time avoids the dentist
    const free = await call('find_free_time', { date: '2026-12-04', duration_minutes: 60, from_time: '16:00', to_time: '19:00' });
    expect(free.text).toContain('17:45–19:00');

    // A phone edit wins over the older server copy, then Claude sees it
    phone.update(onPhone.id, { notes: 'bring x-rays' });
    await sync.syncNow();
    expect((await call('search_items', { query: 'x-rays' })).text).toContain(id);

    // Clean up through Claude; deletes reach the phone
    await call('delete_item', { id });
    await call('delete_item', { id: taskId });
    await sync.syncNow();
    expect(phone.get(onPhone.id)).toBeUndefined();

    // Bad input comes back as a tool error Claude can read
    const bad = await call('add_event', { title: 'x', date: '4 Dec' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('YYYY-MM-DD'.slice(0, 0) || 'date like');
  });

  it('weekly repeats and removing one occurrence', async () => {
    const tag = Math.random().toString(36).slice(2, 7);
    const r = await call('add_event', {
      title: `Gym ${tag}`, date: '2026-12-07', start_time: '07:00', duration_minutes: 60,
      repeat: { frequency: 'weekly', weekdays: ['Monday', 'Wednesday', 'Friday'] },
    });
    const id = idIn(r.text);
    const week = (await call('get_agenda', { start_date: '2026-12-07', days: 7 })).text;
    expect(week.split(`Gym ${tag}`).length - 1).toBe(3);
    await call('delete_item', { id, only_date: '2026-12-09' });
    const after = (await call('get_agenda', { start_date: '2026-12-07', days: 7 })).text;
    expect(after.split(`Gym ${tag}`).length - 1).toBe(2);
    await call('delete_item', { id });
  });

  it('changes one day of a series, and deleting the series takes that day too', async () => {
    const phone = new Repo(new MemStore());
    await phone.init();
    const sync = new SyncClient(phone, async () => ({ url: SYNC!, token: TOKEN }));
    const tag = Math.random().toString(36).slice(2, 7);
    const r = await call('add_event', {
      title: `Swim ${tag}`, date: '2026-12-07', start_time: '07:00', duration_minutes: 60,
      repeat: { frequency: 'daily' },
    });
    const id = idIn(r.text);

    // "Move Wednesday's swim to 8am"
    const moved = await call('update_item', { id, only_date: '2026-12-09', start_time: '08:00', title: `Swim late ${tag}` });
    expect(moved.isError).toBe(false);
    expect(moved.text).toContain('08:00–09:00');
    const copyId = idIn(moved.text.split('Now ')[1]);
    expect(copyId).not.toBe(id);

    const week = (await call('get_agenda', { start_date: '2026-12-07', days: 5 })).text;
    expect(week.split(`Swim ${tag}`).length - 1).toBe(4);
    expect(week.split(`Swim late ${tag}`).length - 1).toBe(1);

    await sync.syncNow();
    const copy = phone.all().find((i) => i.id.startsWith(copyId))!;
    expect(copy).toMatchObject({ start: '2026-12-09T08:00', rrule: null, originalDate: '2026-12-09' });

    await call('delete_item', { id });
    expect((await call('search_items', { query: tag })).text).toContain('Nothing matches');
    await sync.syncNow();
    expect(phone.all().filter((i) => i.title.includes(tag))).toEqual([]);
  });
});
