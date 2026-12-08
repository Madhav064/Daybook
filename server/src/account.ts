/**
 * One Durable Object per Daybook account. It owns a small SQLite database with
 * that account's calendar items, its paired devices and pairing tickets, and
 * keeps a live WebSocket to each open app so it can say "something changed"
 * the moment another device (or Claude) writes. Accounts never share storage.
 *
 * The sync rule is unchanged from the single-user server: each item carries a
 * hybrid-clock stamp, a change is kept only if its stamp is newer, and every
 * accepted change gets the next sequence number so a device can ask for
 * "everything after N". The server never looks inside an item beyond id + hlc.
 */
import { DurableObject } from 'cloudflare:workers';
import type { Item } from '../../packages/core/src/index';
import type { Env } from './index';
import { handleMcp, type McpEnv } from './mcp';
import { cleanName, hash, parseDeviceToken, randomId, sameHash, validZone } from './util';

export const LIMITS = {
  changesPerRequest: 5000,
  items: 50_000,
  itemBytes: 32_768,
  devices: 20,
  openTickets: 5,
  sockets: 40,
};
const PAGE = 1000;
const TICKET_MS = 10 * 60_000;
/** last_seen is refreshed at most this often, to keep writes down. */
const SEEN_EVERY_MS = 10 * 60_000;
/** An account that never stored anything is removed after this long unused. */
const UNUSED_MS = 30 * 24 * 60 * 60_000;

export type Reply<T> = { ok: true; data: T } | { ok: false; status: number; error: string };
const ok = <T>(data: T): Reply<T> => ({ ok: true, data });
const fail = (status: number, error: string): { ok: false; status: number; error: string } => ({ ok: false, status, error });

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number;
  current: boolean;
}

export interface AccountInfo {
  accountId: string;
  deviceId: string;
  timezone: string;
  claudeConnected: boolean;
  devices: DeviceInfo[];
}

export interface SyncReply {
  cursor: number;
  items: unknown[];
  more: boolean;
  accepted: number;
}

interface Change {
  id: string;
  hlc: string;
}

export class Account extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.migrate();
    // Keep-alive pings are answered without waking the object (free while idle).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private migrate(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS items (
        id   TEXT PRIMARY KEY,
        hlc  TEXT NOT NULL,
        data TEXT NOT NULL,
        seq  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS items_seq ON items (seq);
      CREATE TABLE IF NOT EXISTS devices (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        token_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen  INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tickets (
        hash       TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  // ---- account lifecycle ---------------------------------------------------

  /** Sets up a brand-new account with its first device. */
  async create(accountId: string, timezone: unknown, deviceName: unknown): Promise<Reply<{ deviceId: string; secret: string }>> {
    if (this.meta('accountId')) return fail(409, 'account exists');
    this.setMeta('accountId', accountId);
    this.setMeta('createdAt', String(Date.now()));
    this.setMeta('timezone', validZone(timezone) ? timezone : 'UTC');
    const device = await this.addDevice(cleanName(deviceName, 'Laptop'));
    await this.ctx.storage.setAlarm(Date.now() + UNUSED_MS);
    return ok(device);
  }

  /** What the settings screen shows: devices, Claude, time zone. */
  async info(deviceId: string, secret: string): Promise<Reply<AccountInfo>> {
    if (!(await this.auth(deviceId, secret))) return fail(401, 'unauthorized');
    const devices = this.sql
      .exec<{ id: string; name: string; created_at: number; last_seen: number }>(
        'SELECT id, name, created_at, last_seen FROM devices ORDER BY created_at',
      )
      .toArray()
      .map((d) => ({ id: d.id, name: d.name, createdAt: d.created_at, lastSeen: d.last_seen, current: d.id === deviceId }));
    return ok({
      accountId: this.meta('accountId') ?? '',
      deviceId,
      timezone: this.meta('timezone') ?? 'UTC',
      claudeConnected: !!this.meta('mcpHash'),
      devices,
    });
  }

  /** Deletes the account and everything in it. */
  async deleteAccount(deviceId: string, secret: string): Promise<Reply<null>> {
    if (!(await this.auth(deviceId, secret))) return fail(401, 'unauthorized');
    await this.wipe();
    return ok(null);
  }

  /** Cleans up accounts that were created but never used. */
  async alarm(): Promise<void> {
    if (!this.meta('accountId') || this.itemCount() > 0) return;
    const last = this.sql.exec<{ m: number | null }>('SELECT MAX(last_seen) AS m FROM devices').one().m ?? 0;
    if (Date.now() - last >= UNUSED_MS) await this.wipe();
    else await this.ctx.storage.setAlarm(last + UNUSED_MS);
  }

  private async wipe(): Promise<void> {
    // 4001 tells the apps to stop reconnecting: no key of this account works any more.
    for (const ws of this.ctx.getWebSockets()) safeClose(ws, 4001, 'account deleted');
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.migrate();
  }

  // ---- sync ----------------------------------------------------------------

  async sync(
    deviceId: string,
    secret: string,
    body: { since?: unknown; changes?: unknown; timezone?: unknown } | null,
  ): Promise<Reply<SyncReply>> {
    if (!(await this.auth(deviceId, secret))) return fail(401, 'unauthorized');
    const since = typeof body?.since === 'number' && Number.isFinite(body.since) ? body.since : 0;
    const changes = Array.isArray(body?.changes) ? body.changes : [];
    if (changes.length > LIMITS.changesPerRequest) return fail(413, `at most ${LIMITS.changesPerRequest} changes per request`);
    if (validZone(body?.timezone) && body.timezone !== this.meta('timezone')) this.setMeta('timezone', body.timezone);

    const applied = this.apply(changes, deviceId);
    if (!applied.ok) return applied;

    const rows = this.sql
      .exec<{ data: string; seq: number }>('SELECT data, seq FROM items WHERE seq > ? ORDER BY seq LIMIT ?', since, PAGE + 1)
      .toArray();
    const more = rows.length > PAGE;
    const page = more ? rows.slice(0, PAGE) : rows;
    return ok({
      cursor: page.length ? page[page.length - 1].seq : since,
      items: page.map((r) => JSON.parse(r.data)),
      more,
      accepted: applied.data,
    });
  }

  /**
   * Stores every change that is newer than what we have. Runs without awaiting,
   * so no other request can interleave. Tells the other devices if anything
   * was accepted.
   */
  private apply(changes: unknown[], from: string): Reply<number> {
    const rows = changes
      .filter(isChange)
      .map((c) => ({ c, json: JSON.stringify(c) }))
      .filter((r) => r.json.length <= LIMITS.itemBytes);
    if (!rows.length) return ok(0);

    const known = new Map<string, string>();
    for (const { c } of rows) {
      if (known.has(c.id)) continue;
      const cur = this.sql.exec<{ hlc: string }>('SELECT hlc FROM items WHERE id = ?', c.id).toArray()[0];
      if (cur) known.set(c.id, cur.hlc);
    }
    const added = new Set(rows.filter((r) => !known.has(r.c.id)).map((r) => r.c.id)).size;
    const count = this.itemCount();
    if (count + added > LIMITS.items) return fail(413, 'This calendar is full');

    let seq = Number(this.meta('seq') ?? 0);
    let accepted = 0;
    this.ctx.storage.transactionSync(() => {
      for (const { c, json } of rows) {
        const cur = known.get(c.id);
        if (cur !== undefined && !(c.hlc > cur)) continue;
        seq++;
        this.sql.exec(
          `INSERT INTO items (id, hlc, data, seq) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET hlc = excluded.hlc, data = excluded.data, seq = excluded.seq`,
          c.id,
          c.hlc,
          json,
          seq,
        );
        known.set(c.id, c.hlc);
        accepted++;
      }
      if (accepted) {
        this.setMeta('seq', String(seq));
        if (added) this.setMeta('items', String(count + added));
      }
    });
    if (accepted) this.broadcast(from, seq);
    return ok(accepted);
  }

  private itemCount(): number {
    return Number(this.meta('items') ?? 0);
  }

  // ---- pairing and devices -------------------------------------------------

  /** A one-time, 10-minute ticket another device can trade for its own key. */
  async pair(deviceId: string, secret: string): Promise<Reply<{ secret: string; expiresAt: number }>> {
    if (!(await this.auth(deviceId, secret))) return fail(401, 'unauthorized');
    const now = Date.now();
    this.sql.exec('DELETE FROM tickets WHERE expires_at <= ?', now);
    const open = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM tickets').one().n;
    if (open >= LIMITS.openTickets) {
      // Drop the oldest rather than refuse: the user just wants a fresh code.
      this.sql.exec('DELETE FROM tickets WHERE hash = (SELECT hash FROM tickets ORDER BY expires_at LIMIT 1)');
    }
    const ticket = randomId(32);
    const expiresAt = now + TICKET_MS;
    this.sql.exec('INSERT INTO tickets (hash, expires_at) VALUES (?, ?)', await hash(ticket), expiresAt);
    return ok({ secret: ticket, expiresAt });
  }

  async claim(ticket: string, deviceName: unknown): Promise<Reply<{ deviceId: string; secret: string }>> {
    const h = await hash(ticket);
    const row = this.sql.exec<{ expires_at: number }>('SELECT expires_at FROM tickets WHERE hash = ?', h).toArray()[0];
    if (!row || row.expires_at <= Date.now()) {
      if (row) this.sql.exec('DELETE FROM tickets WHERE hash = ?', h);
      return fail(410, 'This code has expired. Show a new one on your laptop.');
    }
    const devices = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM devices').one().n;
    if (devices >= LIMITS.devices) return fail(409, `At most ${LIMITS.devices} devices. Remove one first.`);
    this.sql.exec('DELETE FROM tickets WHERE hash = ?', h);
    return ok(await this.addDevice(cleanName(deviceName, 'Phone')));
  }

  async renameDevice(deviceId: string, secret: string, target: string, name: unknown): Promise<Reply<null>> {
    if (!(await this.auth(deviceId, secret))) return fail(401, 'unauthorized');
    const n = cleanName(name, '');
    if (!n) return fail(400, 'name is required');
    this.sql.exec('UPDATE devices SET name = ? WHERE id = ?', n, target);
    return ok(null);
  }

  /** Removes a device (or this one, to leave). The last device leaving deletes the account. */
  async removeDevice(deviceId: string, secret: string, target: string): Promise<Reply<{ accountDeleted: boolean }>> {
    if (!(await this.auth(deviceId, secret))) return fail(401, 'unauthorized');
    const found = this.sql.exec<{ id: string }>('SELECT id FROM devices WHERE id = ?', target).toArray()[0];
    if (!found) return fail(404, 'no such device');
    this.sql.exec('DELETE FROM devices WHERE id = ?', target);
    for (const ws of this.ctx.getWebSockets(target)) safeClose(ws, 4001, 'device removed');
    if (this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM devices').one().n === 0) {
      await this.wipe();
      return ok({ accountDeleted: true });
    }
    return ok({ accountDeleted: false });
  }

  private async addDevice(name: string): Promise<{ deviceId: string; secret: string }> {
    const deviceId = randomId(9);
    const secret = randomId(32);
    const now = Date.now();
    this.sql.exec(
      'INSERT INTO devices (id, name, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?)',
      deviceId,
      name,
      await hash(secret),
      now,
      now,
    );
    return { deviceId, secret };
  }

  private async auth(deviceId: string, secret: string): Promise<boolean> {
    const row = this.sql
      .exec<{ token_hash: string; last_seen: number }>('SELECT token_hash, last_seen FROM devices WHERE id = ?', deviceId)
      .toArray()[0];
    if (!row || !sameHash(await hash(secret), row.token_hash)) return false;
    const now = Date.now();
    if (now - row.last_seen > SEEN_EVERY_MS) this.sql.exec('UPDATE devices SET last_seen = ? WHERE id = ?', now, deviceId);
    return true;
  }

  // ---- Claude connector ----------------------------------------------------

  /** Makes a new connector key (replacing any old one) and returns it once. */
  async connectClaude(deviceId: string, secret: string): Promise<Reply<{ secret: string }>> {
    if (!(await this.auth(deviceId, secret))) return fail(401, 'unauthorized');
    const key = randomId(32);
    this.setMeta('mcpHash', await hash(key));
    return ok({ secret: key });
  }

  async disconnectClaude(deviceId: string, secret: string): Promise<Reply<null>> {
    if (!(await this.auth(deviceId, secret))) return fail(401, 'unauthorized');
    this.sql.exec("DELETE FROM meta WHERE key = 'mcpHash'");
    return ok(null);
  }

  private mcpEnv(): McpEnv {
    return {
      timezone: this.meta('timezone') ?? 'UTC',
      all: () => this.sql.exec<{ data: string }>('SELECT data FROM items').toArray().map((r) => JSON.parse(r.data) as Item),
      maxHlc: () => this.sql.exec<{ m: string | null }>('SELECT MAX(hlc) AS m FROM items').one().m,
      save: (items) => {
        const r = this.apply(items, 'claude');
        if (!r.ok) throw new Error(r.error);
      },
    };
  }

  // ---- HTTP: Claude connector and live connections -------------------------

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname.startsWith('/mcp/')) {
      const key = url.pathname.slice('/mcp/'.length).replace(/\/+$/, '').split('.')[1] ?? '';
      const stored = this.meta('mcpHash');
      if (!stored || !sameHash(await hash(key), stored)) return jsonError(404, 'not found');
      return handleMcp(req, this.mcpEnv());
    }

    if (url.pathname === '/v1/live') {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return jsonError(426, 'expected a WebSocket');
      const token = (req.headers.get('Sec-WebSocket-Protocol') ?? '')
        .split(',')
        .map((p) => parseDeviceToken(p))
        .find((t) => t !== null);
      if (!token || !(await this.auth(token.deviceId, token.secret))) return jsonError(401, 'unauthorized');

      const open = this.ctx.getWebSockets();
      if (open.length >= LIMITS.sockets) safeClose(open[0], 1013, 'too many connections');
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server, [token.deviceId]);
      // Lets the app catch up straight away if it missed something.
      server.send(JSON.stringify({ type: 'hello', cursor: Number(this.meta('seq') ?? 0) }));
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'daybook' } });
    }

    return jsonError(404, 'not found');
  }

  async webSocketMessage(): Promise<void> {
    // Apps only send "ping", which the auto-response handles. Nothing else to do.
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    safeClose(ws, code === 1005 || code === 1006 ? 1000 : code, 'bye');
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    safeClose(ws, 1011, 'error');
  }

  /** Tells every connected device except the writer that there is something new. */
  private broadcast(from: string, cursor: number): void {
    const msg = JSON.stringify({ type: 'changed', cursor });
    for (const ws of this.ctx.getWebSockets()) {
      if (this.ctx.getTags(ws).includes(from)) continue;
      try {
        ws.send(msg);
      } catch {
        // A socket that is going away; it will reconnect and catch up.
      }
    }
  }

  // ---- meta ----------------------------------------------------------------

  private meta(key: string): string | null {
    return this.sql.exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0]?.value ?? null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }
}

function isChange(x: unknown): x is Change {
  const o = x as { id?: unknown; hlc?: unknown };
  return (
    !!o &&
    typeof o.id === 'string' &&
    o.id.length > 0 &&
    o.id.length <= 64 &&
    typeof o.hlc === 'string' &&
    o.hlc.length > 0 &&
    o.hlc.length <= 128
  );
}

function safeClose(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // already closed
  }
}

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });
}
