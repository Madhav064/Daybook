import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudApi, CloudError, decodeCode, encodePairing, encodeSetup, isAccountToken, LiveLink, Repo, SyncClient, type Item } from './index';

const TOKEN = 'acct1234acct1234.dev12345.secretsecretsecret';

describe('pairing codes', () => {
  it('round-trips a pairing code, even inside other text', () => {
    const code = encodePairing('https://daybook.example.com/', 'acct1234acct1234.ticketticket');
    expect(decodeCode(code)).toEqual({ kind: 'pair', server: 'https://daybook.example.com', ticket: 'acct1234acct1234.ticketticket' });
    expect(decodeCode(`scan this: ${code} thanks`)?.kind).toBe('pair');
  });

  it('still reads the older setup codes', () => {
    expect(decodeCode(encodeSetup({ url: 'https://old.example.workers.dev', token: 'k' }))).toEqual({
      kind: 'key',
      config: { url: 'https://old.example.workers.dev', token: 'k' },
    });
  });

  it('only follows codes that point at https or a local server', () => {
    expect(decodeCode('daybook-pair:{"s":"http://evil.example.com","t":"acct1234acct1234.ticketticket"}')).toBeNull();
    expect(decodeCode('daybook-pair:{"s":"http://localhost:8787","t":"acct1234acct1234.ticketticket"}')?.kind).toBe('pair');
    expect(decodeCode('daybook-pair:{"s":"http://192.168.1.20:8787","t":"acct1234acct1234.ticketticket"}')?.kind).toBe('pair');
  });

  it('rejects junk', () => {
    expect(decodeCode('hello')).toBeNull();
    expect(decodeCode('daybook-pair:{"s":"ftp://x","t":"acct1234.ticket"}')).toBeNull();
    expect(decodeCode('daybook-pair:{"s":"https://x.com","t":"no spaces allowed"}')).toBeNull();
  });

  it('tells account tokens from old shared keys', () => {
    expect(isAccountToken(TOKEN)).toBe(true);
    expect(isAccountToken('just-one-long-shared-key-without-dots')).toBe(false);
  });
});

describe('CloudApi', () => {
  it('sends the token and turns errors into readable messages', async () => {
    const calls: [string, RequestInit][] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      if (url.endsWith('/v1/pair')) return new Response(JSON.stringify({ ticket: 'acct1234acct1234.tickettt', expiresAt: 5 }));
      return new Response(JSON.stringify({ error: 'nope' }), { status: 401 });
    }) as unknown as typeof fetch;
    const api = new CloudApi(fake);
    const cfg = { url: 'https://d.example.com/', token: TOKEN };

    const p = await api.pair(cfg);
    expect(calls[0][0]).toBe('https://d.example.com/v1/pair');
    expect((calls[0][1].headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(decodeCode(p.code)).toMatchObject({ kind: 'pair', server: 'https://d.example.com' });

    await expect(api.account(cfg)).rejects.toMatchObject({ status: 401, message: 'This device is not connected any more.' });
  });

  it('reports no connection as status 0', async () => {
    const api = new CloudApi((async () => {
      throw new TypeError('failed to fetch');
    }) as unknown as typeof fetch);
    const err = await api.createAccount('https://d.example.com', 'Laptop').catch((e) => e);
    expect(err).toBeInstanceOf(CloudError);
    expect(err.status).toBe(0);
  });
});

/** A WebSocket stand-in the tests drive by hand. */
class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  closedWith: number | null = null;
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.all.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close(code = 1000) {
    this.closedWith = code;
  }
  // test helpers
  open() {
    this.onopen?.();
  }
  say(d: string) {
    this.onmessage?.({ data: d });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

describe('LiveLink', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
  });
  afterEach(() => vi.useRealTimers());

  const link = (token = TOKEN, extra: Partial<ConstructorParameters<typeof LiveLink>[0]> = {}) => {
    const onChange = vi.fn();
    const l = new LiveLink({
      getConfig: async () => ({ url: 'https://d.example.com', token }),
      onChange,
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
      ...extra,
    });
    return { l, onChange };
  };

  it('connects with the token as a subprotocol and reacts to hello and changed', async () => {
    const { l, onChange } = link();
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    const ws = FakeSocket.all[0];
    expect(ws.url).toBe('wss://d.example.com/v1/live');
    expect(ws.protocols).toEqual(['daybook', TOKEN]);
    ws.open();
    expect(l.connected).toBe(true);
    ws.say('{"type":"hello","cursor":3}');
    ws.say('{"type":"changed","cursor":4}');
    ws.say('pong');
    expect(onChange).toHaveBeenCalledTimes(2);
    l.stop();
    expect(ws.closedWith).toBe(1000);
  });

  it('pings, and reconnects when the server stops answering', async () => {
    const { l } = link();
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    const ws = FakeSocket.all[0];
    ws.open();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(ws.sent).toEqual(['ping']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ws.closedWith).toBe(4000);
    ws.drop(4000);
    expect(l.connected).toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(FakeSocket.all).toHaveLength(2);
    l.stop();
  });

  it('stops for good when this device is removed', async () => {
    const onRemoved = vi.fn();
    const { l } = link(TOKEN, { onRemoved });
    l.start();
    await vi.advanceTimersByTimeAsync(0);
    FakeSocket.all[0].open();
    FakeSocket.all[0].drop(4001);
    expect(onRemoved).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('does nothing for an older shared-key server', async () => {
    const { l } = link('one-shared-key');
    l.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(0);
  });
});

describe('SyncClient across an account switch', () => {
  class Mem {
    items = new Map<string, Item>();
    meta = new Map<string, string>();
    async loadItems() { return [...this.items.values()]; }
    async saveItems(items: Item[]) { items.forEach((i) => this.items.set(i.id, i)); }
    async getMeta(k: string) { return this.meta.get(k) ?? null; }
    async setMeta(k: string, v: string) { this.meta.set(k, v); }
  }

  it('uploads everything to the new account even if an old sync was still running', async () => {
    const repo = new Repo(new Mem());
    await repo.init();
    repo.create({ kind: 'event', title: 'Dentist', start: '2026-12-10T16:00' });

    let cfg = { url: 'https://old.example.com', token: 'old-shared-key' };
    let releaseOld!: () => void;
    const sentToNew: unknown[][] = [];
    const fake = (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (url.startsWith('https://old.')) {
        // The old server answers only after the switch has happened.
        await new Promise<void>((r) => (releaseOld = r));
        return new Response(JSON.stringify({ cursor: 120, items: [], more: false }));
      }
      sentToNew.push(body.changes);
      return new Response(JSON.stringify({ cursor: 1, items: [], more: false }));
    }) as unknown as typeof fetch;
    const sync = new SyncClient(repo, async () => cfg, fake);

    const first = sync.syncNow(); // in flight against the old server
    await new Promise((r) => setTimeout(r, 0));
    cfg = { url: 'https://new.example.com', token: TOKEN };
    await sync.resetProgress();
    void sync.syncNow(); // queued behind the running one
    releaseOld();
    await first;
    for (let i = 0; i < 20 && !sentToNew.length; i++) await new Promise((r) => setTimeout(r, 0));

    expect(sentToNew[0]?.map((i) => (i as Item).title)).toEqual(['Dentist']);
    expect(await repo.getMeta('sync.cursor')).toBe('1');
  });

  it('remembers when the server no longer accepts this device', async () => {
    const repo = new Repo(new Mem());
    await repo.init();
    const sync = new SyncClient(repo, async () => ({ url: 'https://d.example.com', token: TOKEN }), (async () =>
      new Response('{"error":"unauthorized"}', { status: 401 })) as unknown as typeof fetch);
    await sync.syncNow();
    expect(sync.unauthorized).toBe(true);
    await sync.resetProgress();
    expect(sync.unauthorized).toBe(false);
  });
});
