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
