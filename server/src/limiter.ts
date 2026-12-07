/**
 * Rate limit for creating accounts, so nobody can create millions of them.
 * One instance for the whole service; it only sees hashed IP addresses.
 */
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './index';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

export class Limiter extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS hits (key TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS hits_key ON hits (key, at);
    `);
  }

  /** Records a hit for `key` if it is under both limits; false means "slow down". */
  async allow(key: string, perHour: number, perDay: number): Promise<boolean> {
    const now = Date.now();
    this.sql.exec('DELETE FROM hits WHERE at <= ?', now - DAY);
    const mine = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM hits WHERE key = ? AND at > ?', key, now - HOUR).one().n;
    const all = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM hits').one().n;
    if (mine >= perHour || all >= perDay) return false;
    this.sql.exec('INSERT INTO hits (key, at) VALUES (?, ?)', key, now);
    return true;
  }
}
