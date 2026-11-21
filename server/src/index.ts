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
