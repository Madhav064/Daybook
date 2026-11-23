/**
 * Daybook sync server.
 *
 * One endpoint does everything: POST /sync with
 *   { since: number, changes: Item[] }
 * The server keeps each change only if it's newer than what it has (by the
 * item's clock stamp), then replies with every item changed after `since`:
 *   { cursor: number, items: Item[], more: boolean }
 *
 * Every device holds the full calendar locally; this is just the meeting point.
 */

import { handleMcp } from './mcp';

export interface Env {
  DB: D1Database;
  SYNC_TOKEN: string;
  /** Secret part of the Claude connector URL: /mcp/<MCP_SECRET> */
  MCP_SECRET: string;
  /** The user's IANA time zone, e.g. Asia/Kolkata */
  TIMEZONE: string;
}

interface SyncRequest {
  since?: number;
  changes?: unknown[];
}

const PAGE = 1000;
const MAX_CHANGES = 5000;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    const url = new URL(req.url);

    if (url.pathname === '/health') return json({ ok: true });

    // Claude connector. The secret lives in the path because Claude's custom
    // connectors are added by URL.
    if (url.pathname.startsWith('/mcp/')) {
      const given = url.pathname.slice('/mcp/'.length).replace(/\/+$/, '');
      if (!env.MCP_SECRET || !(await sameSecret(given, env.MCP_SECRET))) return json({ error: 'not found' }, 404);
      return handleMcp(req, env);
    }

    if (!env.SYNC_TOKEN || !(await authorized(req, env.SYNC_TOKEN))) {
      return json({ error: 'unauthorized' }, 401);
    }
    if (url.pathname === '/sync' && req.method === 'POST') return sync(req, env);
    return json({ error: 'not found' }, 404);
  },
};

async function sync(req: Request, env: Env): Promise<Response> {
  let body: SyncRequest;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid JSON' }, 400);
  }
  const since = Number.isFinite(body.since) ? Number(body.since) : 0;
  const changes = Array.isArray(body.changes) ? body.changes : [];
  if (changes.length > MAX_CHANGES) return json({ error: `at most ${MAX_CHANGES} changes per request` }, 413);

  const valid = changes.filter(isItem);
  if (valid.length) {
    // Each accepted write gets the next sequence number. Older stamps are ignored.
    const upsert = env.DB.prepare(
      `INSERT INTO items (id, hlc, data, seq)
       VALUES (?1, ?2, ?3, (SELECT COALESCE(MAX(seq), 0) + 1 FROM items))
       ON CONFLICT(id) DO UPDATE SET
         hlc = excluded.hlc,
         data = excluded.data,
         seq = (SELECT COALESCE(MAX(seq), 0) + 1 FROM items)
       WHERE excluded.hlc > items.hlc`,
    );
    await env.DB.batch(valid.map((c) => upsert.bind(c.id, c.hlc, JSON.stringify(c))));
  }

  const { results } = await env.DB.prepare(
    'SELECT data, seq FROM items WHERE seq > ?1 ORDER BY seq LIMIT ?2',
  )
    .bind(since, PAGE + 1)
    .all<{ data: string; seq: number }>();

  const more = results.length > PAGE;
  const page = more ? results.slice(0, PAGE) : results;
  return json({
    cursor: page.length ? page[page.length - 1].seq : since,
    items: page.map((r) => JSON.parse(r.data)),
    more,
    accepted: valid.length,
  });
}

function isItem(x: unknown): x is { id: string; hlc: string } {
  const o = x as { id?: unknown; hlc?: unknown };
  return (
    !!o &&
    typeof o.id === 'string' &&
    o.id.length > 0 &&
    o.id.length <= 64 &&
    typeof o.hlc === 'string' &&
    o.hlc.length <= 128
  );
}

/** Constant-time comparison of the bearer token. */
async function authorized(req: Request, secret: string): Promise<boolean> {
  const header = req.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return sameSecret(token, secret);
}

async function sameSecret(given: string, secret: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(secret)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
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
  res.headers.set('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.headers.set('Access-Control-Max-Age', '86400');
  return res;
}
