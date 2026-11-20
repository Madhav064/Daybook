import type { Item, StorageAdapter } from '@daybook/core';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Inside the desktop app: a SQLite file in the app's data folder. */
class SqliteStorage implements StorageAdapter {
  private db = (async () => {
    const { default: Database } = await import('@tauri-apps/plugin-sql');
    const db = await Database.load('sqlite:daybook.db');
    await db.execute(
      'CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, hlc TEXT NOT NULL, data TEXT NOT NULL)',
    );
    await db.execute('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    return db;
  })();

  async loadItems(): Promise<Item[]> {
    const rows = await (await this.db).select<{ data: string }[]>('SELECT data FROM items');
    return rows.map((r) => JSON.parse(r.data));
  }

  async saveItems(items: Item[]): Promise<void> {
    const db = await this.db;
    for (const i of items) {
      await db.execute(
        `INSERT INTO items (id, hlc, data) VALUES ($1, $2, $3)
         ON CONFLICT(id) DO UPDATE SET hlc = excluded.hlc, data = excluded.data`,
        [i.id, i.hlc, JSON.stringify(i)],
      );
    }
  }

  async getMeta(key: string): Promise<string | null> {
    const rows = await (await this.db).select<{ value: string }[]>(
      'SELECT value FROM meta WHERE key = $1',
      [key],
    );
    return rows[0]?.value ?? null;
  }
