import * as SQLite from 'expo-sqlite';
import type { Item, StorageAdapter } from '@daybook/core';

/** Same layout as the desktop app: one JSON row per item, plus a key/value table. */
export class SqliteStorage implements StorageAdapter {
  private db = (async () => {
    const db = await SQLite.openDatabaseAsync('daybook.db');
    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, hlc TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    return db;
  })();

  async loadItems(): Promise<Item[]> {
    const rows = await (await this.db).getAllAsync<{ data: string }>('SELECT data FROM items');
    return rows.map((r) => JSON.parse(r.data));
  }

  async saveItems(items: Item[]): Promise<void> {
    const db = await this.db;
    await db.withTransactionAsync(async () => {
      for (const i of items) {
        await db.runAsync(
          `INSERT INTO items (id, hlc, data) VALUES (?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET hlc = excluded.hlc, data = excluded.data`,
          i.id,
          i.hlc,
          JSON.stringify(i),
        );
      }
    });
  }

  async getMeta(key: string): Promise<string | null> {
    const row = await (await this.db).getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', key);
    return row?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await (await this.db).runAsync(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }
}
