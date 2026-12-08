/**
 * Daybook Cloud: accounts, QR pairing, devices, the Claude link, and the live
 * "something changed" connection. The same calls work against a self-hosted
 * copy of the server; only the address differs.
 */
import { decodeSetup, localTimezone, validServerUrl, type SyncConfig } from './sync';

/** The public sync service. */
export const DEFAULT_SERVER = 'https://daybook.madhav70.live';

export interface CloudDevice {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number;
  current: boolean;
}

export interface CloudAccount {
  accountId: string;
  deviceId: string;
  timezone: string;
  claudeConnected: boolean;
  devices: CloudDevice[];
}

/** A server answered with an error. `status` is the HTTP status (0 = no connection). */
export class CloudError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Account-style device tokens look like `<account>.<device>.<secret>`. Older
 * self-hosted servers used one shared key instead, and have none of the
 * account features (pairing codes, devices, live updates).
 */
export function isAccountToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{8,64}\.[A-Za-z0-9_-]{8,64}\.[A-Za-z0-9_-]{8,64}$/.test(token.trim());
}

/** This device's id, the middle part of its token (null for an older shared key). */
export function deviceIdOf(token: string): string | null {
  return isAccountToken(token) ? token.trim().split('.')[1] : null;
}

const base = (url: string) => url.trim().replace(/\/+$/, '');

export class CloudApi {
  constructor(private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {}

  private async call<T>(server: string, path: string, opts: { method?: string; token?: string; body?: unknown } = {}): Promise<T> {
    if (!validServerUrl(server)) throw new CloudError(0, 'Server address looks wrong');
    let res: Response;
    try {
      res = await this.fetchImpl(base(server) + path, {
        method: opts.method ?? 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(opts.token ? { Authorization: `Bearer ${opts.token.trim()}` } : {}),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      });
    } catch {
      throw new CloudError(0, 'No connection. Check your internet and try again.');
    }
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // not JSON: an older server, or something in between
    }
    if (!res.ok) {
      const msg = typeof data?.error === 'string' ? data.error : `Server said ${res.status}`;
      throw new CloudError(res.status, res.status === 401 ? 'This device is not connected any more.' : msg);
    }
    return data as T;
  }

  /** Creates an account; the returned config is this device's way in. */
  async createAccount(server: string, deviceName: string, signupKey?: string): Promise<SyncConfig> {
    const r = await this.call<{ token: string }>(server, '/v1/accounts', {
      method: 'POST',
      body: { deviceName, timezone: localTimezone(), ...(signupKey ? { signupKey } : {}) },
    });
    return { url: base(server), token: r.token };
  }

  /** A one-time pairing code (valid for 10 minutes) to show as a QR code. */
  async pair(cfg: SyncConfig): Promise<{ code: string; expiresAt: number }> {
    const r = await this.call<{ ticket: string; expiresAt: number }>(cfg.url, '/v1/pair', { method: 'POST', token: cfg.token });
    return { code: encodePairing(cfg.url, r.ticket), expiresAt: r.expiresAt };
  }

  /** Trades a scanned pairing code for this device's own config. */
  async claim(server: string, ticket: string, deviceName: string): Promise<SyncConfig> {
    const r = await this.call<{ token: string }>(server, '/v1/pair/claim', { method: 'POST', body: { ticket, deviceName } });
    return { url: base(server), token: r.token };
  }

  account(cfg: SyncConfig): Promise<CloudAccount> {
    return this.call(cfg.url, '/v1/account', { token: cfg.token });
  }

  async renameDevice(cfg: SyncConfig, deviceId: string, name: string): Promise<void> {
    await this.call(cfg.url, `/v1/devices/${encodeURIComponent(deviceId)}`, { method: 'PATCH', token: cfg.token, body: { name } });
  }

  /** Removes a device (yourself = leave). The last device leaving deletes the account. */
  removeDevice(cfg: SyncConfig, deviceId: string): Promise<{ accountDeleted: boolean }> {
    return this.call(cfg.url, `/v1/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE', token: cfg.token });
  }

  async deleteAccount(cfg: SyncConfig): Promise<void> {
    await this.call(cfg.url, '/v1/account', { method: 'DELETE', token: cfg.token });
  }

  /** Makes a new Claude connector link (the old one stops working). */
  async connectClaude(cfg: SyncConfig): Promise<string> {
    return (await this.call<{ url: string }>(cfg.url, '/v1/claude', { method: 'POST', token: cfg.token })).url;
  }

  async disconnectClaude(cfg: SyncConfig): Promise<void> {
    await this.call(cfg.url, '/v1/claude', { method: 'DELETE', token: cfg.token });
  }
}

// ---- pairing codes ---------------------------------------------------------
// The laptop shows `daybook-pair:{"s":"<server>","t":"<ticket>"}` as a QR code.
// Older apps used `daybook-setup:{"u":"<server>","k":"<key>"}` (a shared key).

const PAIR_PREFIX = 'daybook-pair:';

export function encodePairing(server: string, ticket: string): string {
  return PAIR_PREFIX + JSON.stringify({ s: base(server), t: ticket });
}

/**
 * A scanned code decides where this device sends its calendar, so it must name
 * an https server. Plain http is only allowed for this computer or the local
 * network (development and home servers).
 */
export function safeCodeServer(url: string): boolean {
  if (!validServerUrl(url)) return false;
  const u = new URL(url.trim());
  if (u.protocol === 'https:') return true;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  return (
    h === 'localhost' ||
    h === '::1' ||
    h.endsWith('.local') ||
    /^127\./.test(h) ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  );
}

export type ScannedCode =
  | { kind: 'pair'; server: string; ticket: string }
  | { kind: 'key'; config: SyncConfig };

/** Reads a pairing code (or an older setup code) found anywhere in the text. */
export function decodeCode(text: string): ScannedCode | null {
  const i = text.indexOf(PAIR_PREFIX);
  if (i >= 0) {
    const rest = text.slice(i + PAIR_PREFIX.length);
    const end = rest.indexOf('}');
    try {
      const p = end < 0 ? null : JSON.parse(rest.slice(0, end + 1));
      if (p && typeof p.s === 'string' && typeof p.t === 'string' && safeCodeServer(p.s) && /^[A-Za-z0-9_.-]{8,200}$/.test(p.t)) {
        return { kind: 'pair', server: base(p.s), ticket: p.t };
      }
    } catch {
      // not a pairing code after all
    }
  }
  const config = decodeSetup(text);
  return config ? { kind: 'key', config } : null;
}

// ---- live link ---------------------------------------------------------------

export interface LiveOptions {
  getConfig: () => Promise<SyncConfig | null>;
  /** Something changed on the server (also called once on every (re)connect, to catch up). */
  onChange: () => void;
  /** The server closed the connection because this device was removed. */
  onRemoved?: () => void;
  WebSocketImpl?: LiveSocketCtor;
}

/** Just the WebSocket parts the live link uses (browser, React Native and tests all fit). */
interface LiveSocket {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  onopen: ((e: any) => void) | null;
  onmessage: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onclose: ((e: any) => void) | null;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
type LiveSocketCtor = new (url: string, protocols: string[]) => LiveSocket;
type Timer = ReturnType<typeof setTimeout>;
const stopTimer = (t: Timer | undefined) => t !== undefined && clearTimeout(t);

const PING_MS = 45_000;
const PONG_WAIT_MS = 10_000;
const MAX_RETRY_MS = 5 * 60_000;

/**
 * Keeps a WebSocket open to the server, which says "changed" whenever another
 * device (or Claude) saves something. Reconnects by itself with back-off.
 * Only account-style configs have a live link; older servers keep polling.
 */
export class LiveLink {
  connected = false;
  private ws: LiveSocket | null = null;
  private stopped = true;
  private gen = 0;
  private attempt = 0;
  private retryTimer: Timer | undefined;
  private pingTimer: Timer | undefined;
  private pongTimer: Timer | undefined;
  private listeners = new Set<() => void>();

  constructor(private readonly opts: LiveOptions) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempt = 0;
    void this.open();
  }

  stop(): void {
    this.stopped = true;
    this.gen++;
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = ws.onmessage = ws.onerror = ws.onopen = null;
      try {
        ws.close(1000);
      } catch {
        // already closing
      }
    }
    this.setConnected(false);
  }

  /** After the config changes (set up, switched account, left). */
  restart(): void {
    this.stop();
    this.start();
  }

  private setConnected(v: boolean) {
    if (this.connected === v) return;
    this.connected = v;
    for (const fn of this.listeners) fn();
  }

  private clearTimers() {
    stopTimer(this.retryTimer);
    if (this.pingTimer !== undefined) clearInterval(this.pingTimer);
    stopTimer(this.pongTimer);
  }

  private async open(): Promise<void> {
    const gen = ++this.gen;
    const cfg = await this.opts.getConfig();
    if (this.stopped || gen !== this.gen) return;
    if (!cfg || !isAccountToken(cfg.token) || !validServerUrl(cfg.url)) return;
    const WS = this.opts.WebSocketImpl ?? (globalThis as unknown as { WebSocket?: LiveSocketCtor }).WebSocket;
    if (!WS) return;

    let ws: LiveSocket;
    try {
      ws = new WS(`${base(cfg.url).replace(/^http/, 'ws')}/v1/live`, ['daybook', cfg.token.trim()]);
    } catch {
      return this.retry(gen);
    }
    this.ws = ws;
    ws.onopen = () => {
      if (gen !== this.gen) return;
      this.attempt = 0;
      this.setConnected(true);
      this.pingTimer = setInterval(() => {
        try {
          ws.send('ping');
        } catch {
          return;
        }
        stopTimer(this.pongTimer);
        this.pongTimer = setTimeout(() => ws.close(4000, 'no answer'), PONG_WAIT_MS);
      }, PING_MS);
    };
    ws.onmessage = (e: { data: unknown }) => {
      if (gen !== this.gen) return;
      const data = String(e.data);
      if (data === 'pong') return void stopTimer(this.pongTimer);
      try {
        const m = JSON.parse(data);
        if (m?.type === 'changed' || m?.type === 'hello') this.opts.onChange();
      } catch {
        // ignore anything else
      }
    };
    ws.onerror = () => {
      // onclose follows
    };
    ws.onclose = (e: { code: number }) => {
      if (gen !== this.gen) return;
      this.ws = null;
      this.clearTimers();
      this.setConnected(false);
      if (e.code === 4001) {
        this.stopped = true;
        this.opts.onRemoved?.();
        return;
      }
      this.retry(gen);
    };
  }

  private retry(gen: number) {
    if (this.stopped || gen !== this.gen) return;
    const delay = Math.min(MAX_RETRY_MS, 2000 * 2 ** this.attempt) * (0.8 + Math.random() * 0.4);
    this.attempt++;
    this.retryTimer = setTimeout(() => void this.open(), delay);
  }
}
