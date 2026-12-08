/**
 * The hosted, many-account service, end to end against a running server:
 *   SYNC_URL=http://localhost:8787 npx vitest run cloud.e2e
 * Covers accounts, QR pairing, live "changed" pings, devices, the Claude link,
 * account isolation and deletion.
 */
import { describe, expect, it } from 'vitest';
import { CloudApi, decodeCode, LiveLink, Repo, SyncClient, type Item, type StorageAdapter } from './index';

const URL_ = process.env.SYNC_URL;

class MemStore implements StorageAdapter {
  items = new Map<string, Item>();
  meta = new Map<string, string>();
  async loadItems() { return [...this.items.values()]; }
  async saveItems(items: Item[]) { items.forEach((i) => this.items.set(i.id, i)); }
  async getMeta(k: string) { return this.meta.get(k) ?? null; }
  async setMeta(k: string, v: string) { this.meta.set(k, v); }
}

async function api(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${URL_}${path}`, {
    method: opts.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : null) as any };
}

async function newAccount(deviceName = 'Laptop', timezone = 'Asia/Kolkata') {
  const r = await api('/v1/accounts', { method: 'POST', body: { deviceName, timezone } });
  expect(r.status).toBe(201);
  return r.data.token as string;
}

async function pairPhone(laptopToken: string, deviceName = 'Phone') {
  const pair = await api('/v1/pair', { method: 'POST', token: laptopToken });
  expect(pair.status).toBe(200);
  const claim = await api('/v1/pair/claim', { method: 'POST', body: { ticket: pair.data.ticket, deviceName } });
  expect(claim.status).toBe(200);
  return { token: claim.data.token as string, ticket: pair.data.ticket as string, deviceId: claim.data.deviceId as string };
}

async function device(token: string) {
  const repo = new Repo(new MemStore());
  await repo.init();
  return { repo, sync: new SyncClient(repo, async () => ({ url: URL_!, token })) };
}

/** Opens a live connection and collects what the server sends. */
function live(token: string) {
  const messages: any[] = [];
  let closeCode = 0;
  const ws = new WebSocket(`${URL_!.replace(/^http/, 'ws')}/v1/live`, ['daybook', token]);
  ws.onmessage = (e) => messages.push(JSON.parse(String(e.data)));
  ws.onclose = (e) => (closeCode = e.code);
  const opened = new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error('websocket failed'));
  });
  return { ws, messages, opened, closeCode: () => closeCode };
}

const until = async (ok: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
  return ok();
};

describe.skipIf(!URL_)('hosted service', () => {
  it('creates an account and pairs a phone with a one-time code', async () => {
    const laptop = await newAccount();
    const info = await api('/v1/account', { token: laptop });
    expect(info.status).toBe(200);
    expect(info.data.devices).toHaveLength(1);
    expect(info.data.devices[0]).toMatchObject({ name: 'Laptop', current: true });
    expect(info.data.timezone).toBe('Asia/Kolkata');

    const phone = await pairPhone(laptop);
    const after = await api('/v1/account', { token: phone.token });
    expect(after.data.devices.map((d: any) => d.name)).toEqual(['Laptop', 'Phone']);
    expect(after.data.devices.find((d: any) => d.current).name).toBe('Phone');

    // A code works once.
    const again = await api('/v1/pair/claim', { method: 'POST', body: { ticket: phone.ticket } });
    expect(again.status).toBe(410);
    // Junk is not a code.
    expect((await api('/v1/pair/claim', { method: 'POST', body: { ticket: 'hello' } })).status).toBe(400);
  });

  it('syncs between paired devices and pings the other one live', async () => {
    const laptopToken = await newAccount();
    const phoneToken = (await pairPhone(laptopToken)).token;
    const laptop = await device(laptopToken);
    const phone = await device(phoneToken);

    const laptopLive = live(laptopToken);
    const phoneLive = live(phoneToken);
    await Promise.all([laptopLive.opened, phoneLive.opened]);
    expect(await until(() => laptopLive.messages.some((m) => m.type === 'hello'))).toBe(true);

    // Phone adds something: the laptop hears about it, the phone does not.
    const ev = phone.repo.create({ kind: 'event', title: 'Dentist', start: '2026-12-10T16:00', end: '2026-12-10T16:45' });
    await phone.sync.syncNow();
    expect(phone.sync.status).toBe('idle');
    expect(await until(() => laptopLive.messages.some((m) => m.type === 'changed'))).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(phoneLive.messages.some((m) => m.type === 'changed')).toBe(false);

    await laptop.sync.syncNow();
    expect(laptop.repo.get(ev.id)?.title).toBe('Dentist');

    laptopLive.ws.close();
    phoneLive.ws.close();
  });

  it('keeps accounts apart', async () => {
    const a = await device(await newAccount());
    const b = await device(await newAccount());
    const secret = a.repo.create({ kind: 'task', title: 'only in A', start: '2026-12-10', allDay: true });
    await a.sync.syncNow();
    await b.sync.syncNow();
    expect(b.sync.status).toBe('idle');
    expect(b.repo.get(secret.id)).toBeUndefined();
  });

  it('accepts the old /sync path and remembers the time zone', async () => {
    const token = await newAccount('Laptop', 'UTC');
    const r = await api('/sync', { method: 'POST', token, body: { since: 0, changes: [], timezone: 'Europe/London' } });
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ cursor: 0, items: [], more: false });
    expect((await api('/v1/account', { token })).data.timezone).toBe('Europe/London');
    // A made-up zone is ignored.
    await api('/v1/sync', { method: 'POST', token, body: { timezone: 'Mars/Olympus' } });
    expect((await api('/v1/account', { token })).data.timezone).toBe('Europe/London');
  });

  it('ignores malformed and oversized items', async () => {
    const token = await newAccount();
    const big = { id: 'big1', hlc: '0000000000001-0000-x', title: 'x'.repeat(40_000) };
    const r = await api('/v1/sync', {
      method: 'POST',
      token,
      body: { since: 0, changes: [{ nope: true }, big, { id: 'ok1', hlc: '0000000000001-0000-x', title: 'fine' }] },
    });
    expect(r.data.accepted).toBe(1);
    expect(r.data.items.map((i: any) => i.id)).toEqual(['ok1']);
  });

  it('renames and removes devices; a removed device is locked out at once', async () => {
    const laptop = await newAccount();
    const phone = await pairPhone(laptop);
    const phoneLive = live(phone.token);
    await phoneLive.opened;

    expect((await api(`/v1/devices/${phone.deviceId}`, { method: 'PATCH', token: laptop, body: { name: 'Pixel' } })).status).toBe(200);
    expect((await api('/v1/account', { token: laptop })).data.devices.map((d: any) => d.name)).toContain('Pixel');

    const removed = await api(`/v1/devices/${phone.deviceId}`, { method: 'DELETE', token: laptop });
    expect(removed.data).toEqual({ accountDeleted: false });
    // The server closes the phone's live connection straight away. (The local dev
    // server is slow to finish the close handshake, so look for "closing".)
    expect(await until(() => phoneLive.closeCode() === 4001 || phoneLive.ws.readyState === WebSocket.CLOSING)).toBe(true);
    expect((await api('/v1/sync', { method: 'POST', token: phone.token, body: {} })).status).toBe(401);
    expect((await api('/v1/sync', { method: 'POST', token: laptop, body: {} })).status).toBe(200);
  });

  it('rejects bad tokens everywhere', async () => {
    const token = await newAccount();
    const [acct, dev] = token.split('.');
    const forged = `${acct}.${dev}.${'A'.repeat(43)}`;
    expect((await api('/v1/sync', { method: 'POST', token: forged, body: {} })).status).toBe(401);
    expect((await api('/v1/account', { token: 'nonsense' })).status).toBe(401);
    expect((await api('/v1/account')).status).toBe(401);
    const ws = live(forged);
    await expect(ws.opened).rejects.toThrow();
  });

  it('makes, replaces and turns off the Claude link', async () => {
    const token = await newAccount();
    const rpc = (url: string) =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });

    const first = (await api('/v1/claude', { method: 'POST', token })).data.url as string;
    expect(first).toMatch(/\/mcp\/[\w-]+\.[\w-]+$/);
    expect((await rpc(first)).status).toBe(200);
    expect((await api('/v1/account', { token })).data.claudeConnected).toBe(true);

    // Wrong key for a real account.
    expect((await rpc(first.replace(/\.[\w-]+$/, '.wrongwrongwrong'))).status).toBe(404);

    // A new link replaces the old one.
    const second = (await api('/v1/claude', { method: 'POST', token })).data.url as string;
    expect((await rpc(first)).status).toBe(404);
    expect((await rpc(second)).status).toBe(200);

    // What Claude adds pings the devices.
    const laptopLive = live(token);
    await laptopLive.opened;
    await fetch(second, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'add_task', arguments: { title: 'From Claude', due_date: '2026-12-10' } },
      }),
    });
    expect(await until(() => laptopLive.messages.some((m) => m.type === 'changed'))).toBe(true);
    laptopLive.ws.close();

    expect((await api('/v1/claude', { method: 'DELETE', token })).status).toBe(200);
    expect((await rpc(second)).status).toBe(404);
  });

  it('deletes an account and everything in it', async () => {
    const laptop = await newAccount();
    const phone = await pairPhone(laptop);
    const d = await device(laptop);
    d.repo.create({ kind: 'task', title: 'gone soon', start: '2026-12-10', allDay: true });
    await d.sync.syncNow();

    expect((await api('/v1/account', { method: 'DELETE', token: laptop })).status).toBe(200);
    expect((await api('/v1/sync', { method: 'POST', token: laptop, body: {} })).status).toBe(401);
    expect((await api('/v1/sync', { method: 'POST', token: phone.token, body: {} })).status).toBe(401);
  });

  it('the last device leaving deletes the account', async () => {
    const laptop = await newAccount();
    const me = (await api('/v1/account', { token: laptop })).data.deviceId;
    const r = await api(`/v1/devices/${me}`, { method: 'DELETE', token: laptop });
    expect(r.data).toEqual({ accountDeleted: true });
    expect((await api('/v1/account', { token: laptop })).status).toBe(401);
  });

  it('works end to end through the app-side client: set up, scan, live update, leave', async () => {
    const api = new CloudApi();
    const laptopCfg = await api.createAccount(URL_!, 'Laptop');
    const { code } = await api.pair(laptopCfg);
    const scanned = decodeCode(code);
    expect(scanned?.kind).toBe('pair');
    if (scanned?.kind !== 'pair') return;
    const phoneCfg = await api.claim(scanned.server, scanned.ticket, 'Pixel 8');
    expect((await api.account(laptopCfg)).devices.map((d) => d.name)).toEqual(['Laptop', 'Pixel 8']);

    const laptop = await device(laptopCfg.token);
    const phone = await device(phoneCfg.token);
    let pings = 0;
    const link = new LiveLink({ getConfig: async () => laptopCfg, onChange: () => pings++ });
    link.start();
    expect(await until(() => link.connected && pings === 1)).toBe(true); // "hello" on connect

    const ev = phone.repo.create({ kind: 'event', title: 'Movie night', start: '2026-12-10T20:00', end: '2026-12-10T21:00' });
    await phone.sync.syncNow();
    expect(await until(() => pings === 2)).toBe(true);
    await laptop.sync.syncNow();
    expect(laptop.repo.get(ev.id)?.title).toBe('Movie night');
    link.stop();

    // The phone leaves; the laptop carries on.
    const me = (await api.account(phoneCfg)).deviceId;
    expect(await api.removeDevice(phoneCfg, me)).toEqual({ accountDeleted: false });
    await expect(api.account(phoneCfg)).rejects.toMatchObject({ status: 401 });
    expect((await api.account(laptopCfg)).devices).toHaveLength(1);
  });
});
