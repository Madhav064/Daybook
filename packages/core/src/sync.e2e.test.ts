/**
 * End-to-end sync test against a running server.
 * Run with: SYNC_URL=http://localhost:8787 npx vitest run sync.e2e
 * (creates a fresh account, or uses SYNC_TOKEN if you give one)
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Repo, SyncClient, type Item, type StorageAdapter } from './index';

const URL_ = process.env.SYNC_URL;
let TOKEN = process.env.SYNC_TOKEN ?? '';

beforeAll(async () => {
  if (!URL_ || TOKEN) return;
  const res = await fetch(`${URL_}/v1/accounts`, { method: 'POST', body: JSON.stringify({ deviceName: 'sync e2e' }) });
  TOKEN = ((await res.json()) as { token: string }).token;
});

class MemStore implements StorageAdapter {
  items = new Map<string, Item>();
  meta = new Map<string, string>();
  async loadItems() { return [...this.items.values()]; }
  async saveItems(items: Item[]) { items.forEach((i) => this.items.set(i.id, i)); }
  async getMeta(k: string) { return this.meta.get(k) ?? null; }
  async setMeta(k: string, v: string) { this.meta.set(k, v); }
}

async function device(token = TOKEN) {
  const repo = new Repo(new MemStore());
  await repo.init();
  const sync = new SyncClient(repo, async () => ({ url: URL_!, token }));
  return { repo, sync };
}

describe.skipIf(!URL_)('sync against server', () => {
  it('laptop and phone converge, newest edit wins, deletes sync', async () => {
    const laptop = await device();
    const phone = await device();
    const tag = Math.random().toString(36).slice(2, 8);

    const ev = laptop.repo.create({ kind: 'event', title: `Gym ${tag}`, start: '2026-12-01T18:00', end: '2026-12-01T19:00' });
    await laptop.sync.syncNow();
    expect(laptop.sync.status).toBe('idle');

    await phone.sync.syncNow();
    expect(phone.repo.get(ev.id)?.title).toBe(`Gym ${tag}`);

    // Both edit while "offline"; the phone's edit is later.
    laptop.repo.update(ev.id, { title: `Gym legs ${tag}` });
    await new Promise((r) => setTimeout(r, 5));
    phone.repo.update(ev.id, { title: `Gym back ${tag}` });

    await laptop.sync.syncNow();
    await phone.sync.syncNow();
    await laptop.sync.syncNow();
    expect(laptop.repo.get(ev.id)?.title).toBe(`Gym back ${tag}`);
    expect(phone.repo.get(ev.id)?.title).toBe(`Gym back ${tag}`);

    phone.repo.remove(ev.id);
    await phone.sync.syncNow();
    await laptop.sync.syncNow();
    expect(laptop.repo.get(ev.id)).toBeUndefined();
  });

  it('a wrong key is rejected and nothing is lost locally', async () => {
    const d = await device('wrong-key');
    const ev = d.repo.create({ kind: 'task', title: 'kept locally', start: '2026-12-01', allDay: true });
    await d.sync.syncNow();
    expect(d.sync.status).toBe('error');
    expect(d.repo.get(ev.id)?.title).toBe('kept locally');
  });

  it('an unreachable server just means offline', async () => {
    const repo = new Repo(new MemStore());
    await repo.init();
    const sync = new SyncClient(repo, async () => ({ url: 'http://127.0.0.1:9', token: 'x' }));
    await sync.syncNow();
    expect(sync.status).toBe('offline');
  });
});
