/**
 * Daybook sync service: many accounts, one Worker.
 *
 * Each account lives in its own Durable Object (see account.ts). This Worker
 * only reads the account id from the request and hands the request to that
 * object, which checks the device's key itself.
 *
 *   POST   /v1/accounts         create an account; returns the first device's token
 *   POST   /v1/pair             (device) one-time pairing ticket for a QR code
 *   POST   /v1/pair/claim       trade a ticket for a new device's token
 *   POST   /v1/sync             (device) { since, changes, timezone } → { cursor, items, more }
 *   GET    /v1/live             (device) WebSocket; the server sends {"type":"changed"} on new data
 *   GET    /v1/account          (device) devices, Claude status, time zone
 *   PATCH  /v1/devices/:id      (device) rename a device
 *   DELETE /v1/devices/:id      (device) remove a device (yourself = leave)
 *   DELETE /v1/account          (device) delete everything
 *   POST   /v1/claude           (device) make a new Claude connector link
 *   DELETE /v1/claude           (device) turn the connector off
 *   POST   /mcp/<account>.<key> the Claude connector (Model Context Protocol)
 *
 * "(device)" means `Authorization: Bearer <accountId>.<deviceId>.<secret>`.
 * POST /sync is kept as an alias of /v1/sync for older app versions.
 */
import type { Account, Reply } from './account';
import type { Limiter } from './limiter';
import { hash, parseAccountSecret, parseDeviceToken, randomId, type DeviceToken } from './util';

export { Account } from './account';
export { Limiter } from './limiter';

export interface Env {
  ACCOUNTS: DurableObjectNamespace<Account>;
  LIMITER: DurableObjectNamespace<Limiter>;
  /** If set, creating an account needs this key (for a private, self-hosted server). */
  SIGNUP_KEY?: string;
  /** New accounts allowed per IP address per hour. Default 10. */
  SIGNUPS_PER_HOUR?: string;
  /** New accounts allowed in total per day. Default 1000. */
  SIGNUPS_PER_DAY?: string;
}

const MAX_BODY = 8 * 1024 * 1024;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (path === '/') {
        return cors(
          new Response('Daybook sync service. https://github.com/Madhav064/Daybook\n', {
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          }),
        );
      }
      if (path === '/health') return json({ ok: true });
      // A stable address for the privacy policy (app stores ask for one).
      if (path === '/privacy') return Response.redirect('https://github.com/Madhav064/Daybook/blob/main/PRIVACY.md', 302);

      // Claude connector: the account and its key are in the link itself.
      if (path.startsWith('/mcp/')) {
        const key = parseAccountSecret(path.slice('/mcp/'.length));
        if (!key) return json({ error: 'not found' }, 404);
        return account(env, key.accountId).fetch(req);
      }

      // Live connection: browsers can't set headers on a WebSocket, so the
      // token travels as a subprotocol: new WebSocket(url, ['daybook', token]).
      if (path === '/v1/live') {
        const token = (req.headers.get('Sec-WebSocket-Protocol') ?? '')
          .split(',')
          .map((p) => parseDeviceToken(p))
          .find((t) => t !== null);
        if (!token) return json({ error: 'unauthorized' }, 401);
        return account(env, token.accountId).fetch(req);
      }

      if (req.method === 'POST' && path === '/v1/accounts') return await signup(req, env);
      if (req.method === 'POST' && path === '/v1/pair/claim') return await claim(req, env);

      const auth = req.headers.get('Authorization') ?? '';
      const token = parseDeviceToken(auth.startsWith('Bearer ') ? auth.slice(7) : '');
      if (!token) return json({ error: 'unauthorized' }, 401);
      return await deviceRoute(req, env, path, token, url.origin);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'server error' }, 500);
    }
  },
};

async function deviceRoute(req: Request, env: Env, path: string, t: DeviceToken, origin: string): Promise<Response> {
  const acct = account(env, t.accountId);
  const device = path.match(/^\/v1\/devices\/([A-Za-z0-9_-]{1,64})$/)?.[1];

  switch (`${req.method} ${device ? '/v1/devices/:id' : path}`) {
    case 'POST /sync':
    case 'POST /v1/sync':
      return reply(await acct.sync(t.deviceId, t.secret, await body(req)));

    case 'POST /v1/pair': {
      const r = await acct.pair(t.deviceId, t.secret);
      return reply(r.ok ? { ok: true, data: { ticket: `${t.accountId}.${r.data.secret}`, expiresAt: r.data.expiresAt } } : r);
    }

    case 'GET /v1/account':
      return reply(await acct.info(t.deviceId, t.secret));

    case 'DELETE /v1/account':
      return reply(await acct.deleteAccount(t.deviceId, t.secret));

    case 'PATCH /v1/devices/:id':
      return reply(await acct.renameDevice(t.deviceId, t.secret, device!, (await body(req))?.name));

    case 'DELETE /v1/devices/:id':
      return reply(await acct.removeDevice(t.deviceId, t.secret, device!));

    case 'POST /v1/claude': {
      const r = await acct.connectClaude(t.deviceId, t.secret);
      return reply(r.ok ? { ok: true, data: { url: `${origin}/mcp/${t.accountId}.${r.data.secret}` } } : r);
    }

    case 'DELETE /v1/claude':
      return reply(await acct.disconnectClaude(t.deviceId, t.secret));
  }
  return json({ error: 'not found' }, 404);
}

async function signup(req: Request, env: Env): Promise<Response> {
  const b = await body(req);
  if (env.SIGNUP_KEY && b?.signupKey !== env.SIGNUP_KEY) return json({ error: 'This server is private.' }, 403);

  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  const limiter = env.LIMITER.get(env.LIMITER.idFromName('signups'));
  const allowed = await limiter.allow(await hash(ip), num(env.SIGNUPS_PER_HOUR, 10), num(env.SIGNUPS_PER_DAY, 1000));
  if (!allowed) return json({ error: 'Too many new accounts right now. Try again later.' }, 429);

  const accountId = randomId(16);
  const r = await account(env, accountId).create(accountId, b?.timezone, b?.deviceName);
  if (!r.ok) return reply(r);
  return json({ token: `${accountId}.${r.data.deviceId}.${r.data.secret}`, accountId, deviceId: r.data.deviceId }, 201);
}

async function claim(req: Request, env: Env): Promise<Response> {
  const b = await body(req);
  const ticket = parseAccountSecret(typeof b?.ticket === 'string' ? b.ticket : '');
  if (!ticket) return json({ error: 'That code is not a Daybook pairing code.' }, 400);
  const r = await account(env, ticket.accountId).claim(ticket.secret, b?.deviceName);
  if (!r.ok) return reply(r);
  return json({ token: `${ticket.accountId}.${r.data.deviceId}.${r.data.secret}`, accountId: ticket.accountId, deviceId: r.data.deviceId });
}

function account(env: Env, accountId: string) {
  return env.ACCOUNTS.get(env.ACCOUNTS.idFromName(accountId));
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Reads a JSON object body (or nothing). */
async function body(req: Request): Promise<Record<string, any> | null> {
  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BODY) throw new HttpError(413, 'request too large');
  const text = await req.text();
  if (!text) return null;
  if (text.length > MAX_BODY) throw new HttpError(413, 'request too large');
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
}

function reply<T>(r: Reply<T>): Response {
  return r.ok ? json(r.data ?? { ok: true }) : json({ error: r.error }, r.status);
}

function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function json(data: unknown, status = 200): Response {
  return cors(
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

function cors(res: Response): Response {
  res.headers.set('Access-Control-Allow-Origin', '*');
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.headers.set('Access-Control-Max-Age', '86400');
  return res;
}
